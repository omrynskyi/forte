"""Corrections service (COR-1, COR-2, Journey 4). Task A-07.

    preview_correction(db, actor, tax, body) -> CorrectionPreview
    create_correction(db, actor, tax, body) -> Correction
    correction_out(db, correction) -> CorrectionOut

Reason "missed_hours" only (D11). A correction pays the difference only and never recovers (D19).

Rules:
- The original item is loaded with get_scoped (other company -> 404). It must be on a PAID run
  (409 "original_not_paid") and be hourly (409 "original_not_hourly"). Correcting the item of the
  caller's own employee record -> 403 "own_compensation" (same rule as EMP-3).
- gross = hourly_gross(original.rate_cents, missed_minutes). The rate always comes from the
  original item, never from the current compensation: the hours were owed at that rate.
- Taxes: ONE TaxProvider call with the employee's withholding as of today (Pacific) and the
  correction run's pay date. A provider outage -> 503 "tax_unavailable" and nothing is written.
  Missing withholding or deposit account -> 409 "employee_not_ready".
- Create: CORRECTION run in DRAFT, pay_date = next business day after today (Pacific),
  original_run_id = the original run, one item (memo "Correction: 6.5 missed hours on Oct 30") and
  a Correction row. Money goes through builder.apply_tax_result / recompute_totals so every run type
  computes pay the same way. Audit RUN_CREATED + CORRECTION_OPENED in the same transaction.
  From there the run uses the normal submit / approve / paid flow (runs router, state machine).
- Status is never stored: states.correction_status(correction_run.state).
- Never commits; get_db does.
"""

import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit, clock
from app.adapters.tax import TaxProvider, TaxRequest, TaxResult
from app.auth.deps import Actor
from app.auth.scoping import get_scoped, scoped
from app.errors import Conflict, Forbidden
from app.models import BankAccount, Company, Correction, Employee, PayrollItem, PayrollRun
from app.models.enums import CorrectionReason, PaySchedule, PayType, RunState, RunType
from app.money import PERIODS_PER_YEAR, format_hours, hourly_gross
from app.payroll.builder import apply_tax_result, calculate_taxes, recompute_totals
from app.payroll.states import correction_status
from app.paystubs.templates import short_date
from app.schemas.corrections import CorrectionIn, CorrectionOut, CorrectionPreview
from app.services.pay_periods import add_business_days
from app.services.readiness import current_deposit_account, current_withholding


@dataclass(frozen=True)
class _Plan:
    """Everything needed to show or create a correction, computed without writing anything."""

    employee: Employee
    original_item: PayrollItem
    original_run: PayrollRun
    pay_date: date  # of the correction run
    gross_cents: int
    tax_result: TaxResult
    bank_account: BankAccount


def _plan(db: Session, actor: Actor, tax: TaxProvider, body: CorrectionIn) -> _Plan:
    item = get_scoped(db, PayrollItem, body.original_item_id, actor)
    if item.employee_id == actor.employee_id:
        raise Forbidden("Someone else must correct your pay.", code="own_compensation")
    run = get_scoped(db, PayrollRun, item.run_id, actor)
    if run.state != RunState.PAID:
        raise Conflict(
            "Only a paycheck that has been paid can be corrected.",
            code="original_not_paid",
            state=run.state.value,
        )
    if item.pay_type != PayType.HOURLY:
        raise Conflict(
            "Missed hours can only be added to an hourly paycheck.", code="original_not_hourly"
        )
    employee = get_scoped(db, Employee, item.employee_id, actor)
    company = db.get(Company, actor.company_id)
    assert company is not None

    today = clock.today_pacific()
    pay_date = add_business_days(today, 1)
    wh = current_withholding(db, employee.id, today)
    bank = current_deposit_account(db, employee.id)
    if wh is None or bank is None:
        raise Conflict(
            "This employee needs tax withholding and a verified bank account before they can be "
            "paid.",
            code="employee_not_ready",
        )

    gross = hourly_gross(item.rate_cents, body.missed_minutes)
    [result] = calculate_taxes(
        tax,
        [
            TaxRequest(
                employee_id=employee.id,
                pay_date=pay_date,
                gross_cents=gross,
                pay_periods_per_year=PERIODS_PER_YEAR[company.pay_schedule or PaySchedule.BIWEEKLY],
                fed_filing_status=wh.fed_filing_status,
                fed_multiple_jobs=wh.fed_multiple_jobs,
                fed_dependents_cents=wh.fed_dependents_cents,
                fed_extra_cents=wh.fed_extra_cents,
                ca_filing_status=wh.ca_filing_status,
                ca_allowances=wh.ca_allowances,
                ca_extra_cents=wh.ca_extra_cents,
            )
        ],
    )
    return _Plan(employee, item, run, pay_date, gross, result, bank)


def _name(emp: Employee) -> str:
    return f"{emp.first_name} {emp.last_name}"


def preview_correction(
    db: Session, actor: Actor, tax: TaxProvider, body: CorrectionIn
) -> CorrectionPreview:
    plan = _plan(db, actor, tax, body)
    taxes = plan.tax_result.employee_taxes_cents
    return CorrectionPreview(
        employee_name=_name(plan.employee),
        original_pay_date=plan.original_run.pay_date,
        original_minutes=plan.original_item.minutes,
        rate_cents=plan.original_item.rate_cents,
        gross_cents=plan.gross_cents,
        employee_taxes_cents=taxes,
        net_cents=plan.gross_cents - taxes,
    )


def create_correction(
    db: Session, actor: Actor, tax: TaxProvider, body: CorrectionIn
) -> Correction:
    plan = _plan(db, actor, tax, body)  # all reads + the tax call happen before any write

    run = PayrollRun(
        company_id=actor.company_id,
        run_type=RunType.CORRECTION,
        state=RunState.DRAFT,
        pay_date=plan.pay_date,
        original_run_id=plan.original_run.id,
        created_by_membership_id=actor.membership_id,
    )
    db.add(run)
    db.flush()

    item = PayrollItem(
        company_id=actor.company_id,
        run_id=run.id,
        employee_id=plan.employee.id,
        pay_type=PayType.HOURLY,
        minutes=body.missed_minutes,
        rate_cents=plan.original_item.rate_cents,
        gross_cents=plan.gross_cents,
        bank_account_id=plan.bank_account.id,
        memo=(
            f"Correction: {format_hours(body.missed_minutes)} missed hours on "
            f"{short_date(plan.original_run.pay_date)}"
        ),
    )
    apply_tax_result(item, plan.tax_result)
    db.add(item)
    recompute_totals(run, [item])
    run.calculated_at = clock.now()

    correction = Correction(
        company_id=actor.company_id,
        employee_id=plan.employee.id,
        original_item_id=plan.original_item.id,
        correction_run_id=run.id,
        reason=CorrectionReason(body.reason),
        missed_minutes=body.missed_minutes,
        note=body.note,
        created_by_membership_id=actor.membership_id,
    )
    db.add(correction)
    db.flush()

    audit.record(
        db,
        actor=actor,
        action=audit.RUN_CREATED,
        entity_type="payroll_run",
        entity_id=run.id,
        after={
            "run_type": run.run_type.value,
            "state": run.state.value,
            "pay_date": run.pay_date.isoformat(),
            "original_run_id": str(plan.original_run.id),
            "total_gross_cents": run.total_gross_cents,
            "total_net_cents": run.total_net_cents,
        },
    )
    audit.record(
        db,
        actor=actor,
        action=audit.CORRECTION_OPENED,
        entity_type="correction",
        entity_id=correction.id,
        after={
            "employee_id": str(plan.employee.id),
            "original_item_id": str(plan.original_item.id),
            "correction_run_id": str(run.id),
            "reason": correction.reason.value,
            "missed_minutes": body.missed_minutes,
            "rate_cents": item.rate_cents,
            "gross_cents": item.gross_cents,
            "net_cents": item.net_cents,
        },
    )
    db.flush()
    return correction


def list_corrections(
    db: Session, actor: Actor, employee_id: uuid.UUID | None = None
) -> list[CorrectionOut]:
    """Newest first. Optional filter by employee (still tenant-scoped)."""
    stmt = scoped(select(Correction), Correction, actor)
    if employee_id is not None:
        stmt = stmt.where(Correction.employee_id == employee_id)
    rows = db.scalars(stmt.order_by(Correction.created_at.desc(), Correction.id))
    return [correction_out(db, c) for c in rows]


def correction_out(db: Session, correction: Correction) -> CorrectionOut:
    run = db.get(PayrollRun, correction.correction_run_id)
    original = db.get(PayrollItem, correction.original_item_id)
    employee = db.get(Employee, correction.employee_id)
    assert run is not None and original is not None and employee is not None
    original_run = db.get(PayrollRun, original.run_id)
    assert original_run is not None
    item = db.scalar(
        select(PayrollItem).where(
            PayrollItem.run_id == run.id, PayrollItem.employee_id == correction.employee_id
        )
    )
    assert item is not None
    return CorrectionOut(
        id=correction.id,
        employee_id=employee.id,
        employee_name=_name(employee),
        original_item_id=original.id,
        original_run_id=original_run.id,
        original_pay_date=original_run.pay_date,
        correction_run_id=run.id,
        reason=correction.reason.value,
        missed_minutes=correction.missed_minutes,
        rate_cents=item.rate_cents,
        gross_cents=item.gross_cents,
        net_cents=item.net_cents,
        status=correction_status(run.state),
        note=correction.note,
        created_at=correction.created_at,
    )
