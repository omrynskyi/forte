"""B-10: paid demo history through the real mock provider, payout handler and PDF store.

The issue assignee approved one seed-only exception to D9/D23: temporarily extend
an expired historical cutoff while approving, then restore it BEFORE committing.
No clock patching or state/guard bypasses; production seeding remains forbidden.

The mock provider uses savepoint sessions on the seed connection. Its normal own-
session commits therefore cannot publish half a seed or block on TRUNCATE locks.
Callbacks are captured inline and delivered to apply_payout_event AFTER the provider
receipt is attached to the run. No HTTP server, background timers or sleeps needed.
PDF storage runs separately, only after the CLI has committed PAID (D16/A-13).
"""

import json
import uuid
from datetime import date, timedelta
from typing import TYPE_CHECKING

from sqlalchemy.orm import Session
from starlette.requests import Request

from app import clock
from app.adapters import get_bank_verifier
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.payments import verify_signature
from app.adapters.storage import StorageAdapter
from app.auth.deps import Actor
from app.auth.sessions import create_session, revoke_session
from app.config import get_settings
from app.models import PayPeriod, PayrollRun, User, WebhookEvent
from app.payroll.payouts import PayoutEvent, apply_payout_event, start_processing
from app.payroll.state_machine import transition
from app.payroll.states import RunAction
from app.paystubs.pdf_store import SessionFactory, store_pdfs_for_run
from app.routers.me import set_bank_account, set_personal_info, set_withholding
from app.schemas.common import AddressIn, BankAccountIn
from app.schemas.me import PersonalInfoIn, WithholdingIn

if TYPE_CHECKING:
    from app.seed.scenes import DemoData, SeedResult


def pay_seed_run(db: Session, run: PayrollRun, period: PayPeriod, approver: Actor) -> None:
    """Approve an already-submitted demo run, then process its signed paid event."""
    from app.seed.scenes import guard_seed_environment

    guard_seed_environment()
    original_cutoff = period.cutoff_at
    extended = original_cutoff <= clock.now()
    try:
        if extended:
            period.cutoff_at = clock.now() + timedelta(hours=3)
        transition(
            db,
            run.id,
            RunAction.APPROVE,
            actor=approver,
            note=(
                f"Demo seed; historical cutoff {original_cutoff.isoformat()} temporarily extended and restored"
                if extended
                else "Demo payroll approved by Isabel"
            ),
        )
    finally:
        period.cutoff_at = original_cutoff
    db.flush()

    def sessions() -> Session:
        db.flush()
        return Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        )

    events: list[tuple[bytes, str]] = []
    provider = MockPaymentsProvider(
        session_factory=sessions,
        dispatch=lambda body, signature: events.append((body, signature)),
        delay_seconds=0,
        outcome="paid",
    )
    start_processing(db, run, provider)
    if len(events) != 1:
        raise RuntimeError("The seed provider did not deliver exactly one payment event.")
    body, signature = events[0]
    if not verify_signature(get_settings().payments_webhook_secret, body, signature):
        raise RuntimeError("The seed provider delivered an invalid payment signature.")
    payload = json.loads(body)
    event = WebhookEvent(provider="mock", event_id=payload["event_id"], payload=payload)
    db.add(event)
    apply_payout_event(db, PayoutEvent(**payload))
    event.processed_at = clock.now()
    db.flush()


def prepare_recovery_people(db: Session, data: "DemoData") -> None:
    """Reproduce Act 2 for Rosa/Sam so recovery at Act 6 includes Rosa's PDF."""
    from app.seed.scenes import _actor, guard_seed_environment

    guard_seed_environment()
    for number, name in ((7, "rosa"), (8, "sam")):
        member = data.members[f"{name}@larkspur.example"]
        user = db.get(User, member.user_id)
        assert user is not None
        token = create_session(db, user, Request({"type": "http", "headers": []}))
        revoke_session(db, token)  # seed activation needs no usable browser session
        actor = _actor(user, member)
        employee = data.employees[user.email]
        set_personal_info(
            PersonalInfoIn(
                first_name=employee.first_name,
                last_name=employee.last_name,
                dob=date(1990 + number, 6, 1),
                ssn=f"90000{number:04d}",
                address=AddressIn(
                    line1=f"{400 + number} Demo Lane", city="San Jose", state="CA", zip="95125"
                ),
            ),
            actor=actor,
            db=db,
        )
        set_withholding(
            WithholdingIn(fed_filing_status="single", ca_filing_status="single"),
            actor=actor,
            db=db,
        )
        set_bank_account(
            BankAccountIn(
                routing_number="110000000",
                account_number=f"00012345{3300 + number:04d}",
                account_type="checking",
            ),
            actor=actor,
            db=db,
            verifier=get_bank_verifier(),
        )


def store_seed_pdfs(
    result: "SeedResult",
    *,
    session_factory: SessionFactory | None = None,
    storage: StorageAdapter | None = None,
) -> int:
    """Post-commit PDF phase. Report failures; PAID survives and backfill can retry."""
    from app.seed.scenes import guard_seed_environment

    guard_seed_environment()
    if result.data is None:
        return 0
    runs: list[uuid.UUID] = [result.data.previous_run.id]
    if result.data.current_run is not None:
        runs.append(result.data.current_run.id)
    stored, failed = 0, 0
    for run_id in runs:
        outcome = store_pdfs_for_run(run_id, session_factory=session_factory, storage=storage)
        stored += len(outcome.stored)
        failed += len(outcome.failed)
    if failed:
        raise RuntimeError(f"{failed} paystub PDF(s) missing; retry with make paystub-pdfs.")
    return stored
