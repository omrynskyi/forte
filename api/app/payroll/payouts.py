"""Payouts: the bridge between a run and the PaymentsProvider (D8, NFR-3, NFR-14). Task A-05.

    start_processing(db, run, payments)        APPROVED -> PROCESSING (system) + submit_payout
    retry(db, run, payments, actor, note)      FAILED -> PROCESSING (Admin) + submit_payout
    apply_payout_event(db, event)              PROCESSING -> PAID / FAILED (webhook only)

Provider failures (NFR-14): the transition and the submit run inside a SAVEPOINT. If the provider
raises PaymentsProviderError the savepoint is rolled back, so the run stays where it was (APPROVED
or FAILED) together with anything committed earlier in the request (e.g. the APPROVE and its audit
row), and PaymentsUnavailable (503 `payments_unavailable`) is raised. The router turns that into a
503 *response* rather than an exception so `get_db` still commits the APPROVE.

Every submit uses run.idempotency_key, generated once at run creation, so a retry can never pay
twice (NFR-3). Nothing here commits (the webhook router commits before A-13's PDF step).
"""

import uuid
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.adapters.payments import (
    PaymentsProvider,
    PaymentsProviderError,
    PayoutLine,
    PayoutRequest,
)
from app.auth.deps import Actor
from app.errors import AppError, NotFound
from app.models import Membership, PayrollItem, PayrollRun, Paystub
from app.models.enums import MembershipStatus, RunType
from app.payroll.state_machine import transition
from app.payroll.states import RunAction


class PaymentsUnavailable(AppError):
    status_code = 503
    code = "payments_unavailable"


@dataclass(frozen=True)
class PayoutEvent:
    """The webhook wire format (see app/adapters/payments.py)."""

    event_id: str
    type: Literal["payout.paid", "payout.failed"]
    payout_id: str
    idempotency_key: uuid.UUID
    run_id: uuid.UUID
    failure_reason: str | None = None


def build_payout_request(db: Session, run: PayrollRun) -> PayoutRequest:
    items = db.scalars(
        select(PayrollItem).where(PayrollItem.run_id == run.id).order_by(PayrollItem.id)
    ).all()
    lines = [
        PayoutLine(
            employee_id=i.employee_id, bank_account_id=i.bank_account_id, net_cents=i.net_cents
        )
        for i in items
    ]
    return PayoutRequest(
        run_id=run.id,
        company_id=run.company_id,
        idempotency_key=run.idempotency_key,
        pay_date=run.pay_date,
        total_net_cents=sum(line.net_cents for line in lines),
        lines=lines,
    )


def start_processing(db: Session, run: PayrollRun, payments: PaymentsProvider) -> PayrollRun:
    """APPROVED -> PROCESSING and hand the payout to the provider, in the caller's request."""
    return _submit(db, run.id, payments, RunAction.START_PROCESSING, actor=None, note=None)


def retry(
    db: Session,
    run: PayrollRun,
    payments: PaymentsProvider,
    actor: Actor,
    note: str | None = None,
) -> PayrollRun:
    """FAILED -> PROCESSING (Admin) and re-submit with the SAME idempotency key."""
    return _submit(db, run.id, payments, RunAction.RETRY, actor=actor, note=note)


def _submit(
    db: Session,
    run_id: uuid.UUID,
    payments: PaymentsProvider,
    action: RunAction,
    *,
    actor: Actor | None,
    note: str | None,
) -> PayrollRun:
    try:
        with db.begin_nested():
            run = transition(db, run_id, action, actor=actor, note=note)
            receipt = payments.submit_payout(build_payout_request(db, run))
            run.provider_payout_id = receipt.provider_payout_id
            db.flush()
    except PaymentsProviderError as exc:
        db.expire_all()  # drop in-memory state from the rolled-back savepoint
        raise PaymentsUnavailable(
            "The payments provider is unavailable right now. Nothing was paid; try again shortly.",
            reason=str(exc) or None,
        ) from exc
    return run


def apply_payout_event(db: Session, event: PayoutEvent) -> PayrollRun:
    """The ONLY path to PAID / FAILED. Matches the run by id AND idempotency key (a stray or forged
    event for another run's key finds nothing). The caller dedupes event_id and commits."""
    run = db.scalar(
        select(PayrollRun).where(
            PayrollRun.id == event.run_id,
            PayrollRun.idempotency_key == event.idempotency_key,
        )
    )
    if run is None:
        raise NotFound("No payroll run matches this payout.")

    if event.type == "payout.failed":
        reason = event.failure_reason or "The payout failed."
        return transition(db, run.id, RunAction.MARK_FAILED, actor=None, note=reason)

    run = transition(db, run.id, RunAction.MARK_PAID, actor=None)
    _issue_paystubs(db, run)
    if run.run_type == RunType.FINAL:
        _mark_former(db, run)
    db.flush()
    return run


def _issue_paystubs(db: Session, run: PayrollRun) -> None:
    now = clock.now()
    items = db.scalars(select(PayrollItem).where(PayrollItem.run_id == run.id)).all()
    for item in items:
        db.add(
            Paystub(
                company_id=run.company_id,
                payroll_item_id=item.id,
                employee_id=item.employee_id,
                run_id=run.id,
                pay_date=run.pay_date,
                issued_at=now,
            )
        )


def _mark_former(db: Session, run: PayrollRun) -> None:
    """Final paycheck paid: the employee keeps read-only access to their documents (TERM-2, D21)."""
    employee_ids = select(PayrollItem.employee_id).where(PayrollItem.run_id == run.id)
    members = db.scalars(
        select(Membership).where(
            Membership.company_id == run.company_id,
            Membership.employee_id.in_(employee_ids),
            Membership.status != MembershipStatus.REMOVED,
        )
    ).all()
    for member in members:
        member.status = MembershipStatus.FORMER
