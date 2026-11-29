"""Termination + final paycheck (TERM-1, Journey 5). Task A-08.

    terminate(db, actor, tax, employee_id, body) -> TerminateOut
    due_date(end_date, separation_type) -> (date, rule)          D18, display only

What "owed" means (D15). Pay is owed for every pay period that starts on or before the last day and
ends on or after the hire date, unless the period is already COVERED for this employee: they have
an item on a live regular run for it (any state but DRAFT or CANCELLED; a FAILED run will be
retried with the same idempotency key, so it still counts as covering the period).
- Hourly: minutes on OPEN, APPROVED or LOCKED timesheets of the owed periods, on work dates up to
  and including the last day (rejected sheets don't count: the manager sent them back). Rate = the
  compensation effective on the last day. gross = money.hourly_gross(rate, minutes).
- Salary: per owed period, money.prorate_salary(period salary, workdays from max(period start,
  hire date) to min(period end, last day), workdays in the period), summed. rate_cents = the period
  salary effective on the last day. Example: last day Wed, 8 of 10 workdays -> 80%, half-up.
- Nothing owed -> one $0.00 item with a memo saying so (no tax call, no bank account needed).
Days outside every generated pay period (none exist yet) are not counted.

Order of work: every read and the single TaxProvider call happen BEFORE anything is written, so a
tax outage (503 "tax_unavailable") or a missing withholding / deposit account (409
"employee_not_ready") leaves the employee active and creates nothing. Then, in the request's
transaction: the employee is marked TERMINATED (audit EMPLOYEE_TERMINATED), the FINAL run is created
in DRAFT with pay_date = the D18 due date and one item whose money goes through builder's
apply_tax_result / recompute_totals (audit RUN_CREATED), and any DRAFT regular run that still has
an item for this employee is rebuilt with build_regular_run, which drops terminated employees, so
the final run and a regular run can never both pay the same days. That rebuild calls the
TaxProvider again; if it fails, the 503 rolls back the whole request (termination included).

The membership flips to FORMER when the final run is PAID (payouts._mark_former, A-05).
Never commits; get_db does.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit, clock
from app.adapters.tax import TaxProvider, TaxRequest
from app.auth.deps import Actor
from app.auth.scoping import get_scoped
from app.errors import AppError, Conflict, Forbidden
from app.models import (
    BankAccount,
    Company,
    Employee,
    PayPeriod,
    PayrollItem,
    PayrollRun,
    TimeEntry,
    Timesheet,
)
from app.models.enums import (
    EmploymentStatus,
    PaySchedule,
    PayType,
    RunState,
    RunType,
    SeparationType,
    TimesheetStatus,
)
from app.money import (
    PERIODS_PER_YEAR,
    format_hours,
    hourly_gross,
    prorate_salary,
    salary_per_period,
    workdays_between,
)
from app.payroll.builder import (
    apply_tax_result,
    build_regular_run,
    calculate_taxes,
    recompute_totals,
)
from app.paystubs.templates import short_date
from app.schemas.employees import TerminateIn, TerminateOut
from app.services.readiness import (
    current_compensation,
    current_deposit_account,
    current_withholding,
)

# Timesheet statuses whose minutes count toward the final paycheck ("approved or open").
FINAL_PAY_SHEETS = (TimesheetStatus.OPEN, TimesheetStatus.APPROVED, TimesheetStatus.LOCKED)

DUE_DATE_RULES: dict[SeparationType, tuple[int, str]] = {
    SeparationType.INVOLUNTARY: (
        0,
        "California requires final pay on the employee's last day when they are let go.",
    ),
    SeparationType.VOLUNTARY_WITH_NOTICE: (
        0,
        "The employee gave at least 72 hours' notice, so California requires final pay on "
        "their last day.",
    ),
    SeparationType.VOLUNTARY_WITHOUT_NOTICE: (
        3,
        "The employee quit without 72 hours' notice, so California requires final pay within "
        "72 hours of their last day.",
    ),
}


_ZERO_ON_NOTHING_OWED = (
    "fed_income_tax_cents",
    "social_security_cents",
    "medicare_cents",
    "ca_pit_cents",
    "ca_sdi_cents",
    "deductions_cents",
    "net_cents",
    "employer_social_security_cents",
    "employer_medicare_cents",
    "futa_cents",
    "ca_sui_cents",
    "ca_ett_cents",
    "employer_cost_cents",
)


class InvalidEndDate(AppError):
    status_code = 422
    code = "end_date_before_hire_date"


def due_date(end_date: date, separation_type: SeparationType) -> tuple[date, str]:
    """D18 (display only): the CA final-pay due date and the plain-language rule behind it."""
    days, rule = DUE_DATE_RULES[separation_type]
    return end_date + timedelta(days=days), rule


@dataclass(frozen=True)
class FinalPay:
    """What the final paycheck pays, computed without writing anything."""

    pay_type: PayType
    minutes: int | None
    rate_cents: int
    gross_cents: int
    memo: str


def owed_periods(db: Session, employee: Employee, end_date: date) -> list[PayPeriod]:
    """Pay periods between the hire date and the last day not yet covered by a live regular run
    that pays this employee. Oldest first."""
    covered = (
        select(PayrollRun.pay_period_id)
        .join(PayrollItem, PayrollItem.run_id == PayrollRun.id)
        .where(
            PayrollRun.company_id == employee.company_id,
            PayrollRun.run_type == RunType.REGULAR,
            PayrollRun.state.not_in([RunState.DRAFT, RunState.CANCELLED]),
            PayrollItem.employee_id == employee.id,
        )
    )
    return list(
        db.scalars(
            select(PayPeriod)
            .where(
                PayPeriod.company_id == employee.company_id,
                PayPeriod.start_date <= end_date,
                PayPeriod.end_date >= employee.hire_date,
                PayPeriod.id.not_in(covered),
            )
            .order_by(PayPeriod.start_date)
        ).all()
    )


def final_minutes(db: Session, employee: Employee, periods: list[PayPeriod], end_date: date) -> int:
    """Approved-or-open minutes in the owed periods, on work dates up to the last day."""
    if not periods:
        return 0
    total = db.scalar(
        select(func.coalesce(func.sum(TimeEntry.minutes), 0))
        .join(Timesheet, TimeEntry.timesheet_id == Timesheet.id)
        .where(
            Timesheet.company_id == employee.company_id,
            Timesheet.employee_id == employee.id,
            Timesheet.pay_period_id.in_([p.id for p in periods]),
            Timesheet.status.in_(FINAL_PAY_SHEETS),
            TimeEntry.work_date <= end_date,
        )
    )
    return int(total or 0)


def compute_final_pay(db: Session, employee: Employee, end_date: date) -> FinalPay:
    comp = current_compensation(db, employee.id, end_date)
    if comp is None:
        raise Conflict(
            "This employee has no pay rate on their last day, so their final pay can't be "
            "worked out.",
            code="employee_not_ready",
            missing=["compensation"],
        )
    periods = owed_periods(db, employee, end_date)
    through = short_date(end_date)

    if comp.pay_type == PayType.HOURLY:
        minutes = final_minutes(db, employee, periods, end_date)
        gross = hourly_gross(comp.amount_cents, minutes)
        memo = f"Final pay: {format_hours(minutes)} hours through {through}"
        return FinalPay(PayType.HOURLY, minutes, comp.amount_cents, gross, _memo(gross, memo))

    period_salary = salary_per_period(comp.amount_cents)
    gross = 0
    worked_total = 0
    for p in periods:
        worked = workdays_between(max(p.start_date, employee.hire_date), min(p.end_date, end_date))
        gross += prorate_salary(period_salary, worked, workdays_between(p.start_date, p.end_date))
        worked_total += worked
    if len(periods) == 1:
        in_period = workdays_between(periods[0].start_date, periods[0].end_date)
        memo = f"Final pay: {worked_total} of {in_period} workdays through {through}"
    else:
        memo = f"Final pay: {worked_total} unpaid workdays through {through}"
    return FinalPay(PayType.SALARY, None, period_salary, gross, _memo(gross, memo))


def _memo(gross: int, memo: str) -> str:
    if gross == 0:
        return "Final pay: nothing owed. Everything earned through the last day was already paid."
    return memo


def terminate(
    db: Session, actor: Actor, tax: TaxProvider, employee_id: uuid.UUID, body: TerminateIn
) -> TerminateOut:
    employee = get_scoped(db, Employee, employee_id, actor)
    db.refresh(employee, with_for_update=True)  # two managers can't terminate the same person twice
    if employee.status == EmploymentStatus.TERMINATED:
        raise Conflict(
            "This employee's employment has already ended.",
            code="already_terminated",
            end_date=employee.end_date.isoformat() if employee.end_date else None,
        )
    if employee.id == actor.employee_id:
        raise Forbidden("Someone else must end your employment.", code="own_employment")
    if body.end_date < employee.hire_date:
        raise InvalidEndDate(
            "The last day can't be before the hire date "
            f"({short_date(employee.hire_date)}, {employee.hire_date.year}).",
            hire_date=employee.hire_date.isoformat(),
        )

    pay_date, rule = due_date(body.end_date, body.separation_type)
    pay = compute_final_pay(db, employee, body.end_date)

    # The tax call (and anything else that can fail) happens before the first write.
    bank: BankAccount | None = None
    tax_result = None
    if pay.gross_cents > 0:
        wh = current_withholding(db, employee.id, clock.today_pacific())
        bank = current_deposit_account(db, employee.id)
        if wh is None or bank is None:
            raise Conflict(
                "This employee needs tax withholding and a verified bank account before their "
                "final pay can be sent.",
                code="employee_not_ready",
                missing=[k for k, v in (("withholding", wh), ("bank_account", bank)) if v is None],
            )
        company = db.get(Company, actor.company_id)
        assert company is not None
        [tax_result] = calculate_taxes(
            tax,
            [
                TaxRequest(
                    employee_id=employee.id,
                    pay_date=pay_date,
                    gross_cents=pay.gross_cents,
                    pay_periods_per_year=PERIODS_PER_YEAR[
                        company.pay_schedule or PaySchedule.BIWEEKLY
                    ],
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

    # --- writes ---
    before = {
        "status": employee.status.value,
        "end_date": None,
        "separation_type": None,
    }
    employee.status = EmploymentStatus.TERMINATED
    employee.end_date = body.end_date
    employee.separation_type = body.separation_type
    employee.termination_reason = body.reason
    audit.record(
        db,
        actor=actor,
        action=audit.EMPLOYEE_TERMINATED,
        entity_type="employee",
        entity_id=employee.id,
        before=before,
        after={
            "status": employee.status.value,
            "end_date": body.end_date.isoformat(),
            "separation_type": body.separation_type.value,
            "reason": body.reason,
            "final_pay_due_date": pay_date.isoformat(),
        },
    )

    run = PayrollRun(
        company_id=actor.company_id,
        run_type=RunType.FINAL,
        state=RunState.DRAFT,
        pay_date=pay_date,
        created_by_membership_id=actor.membership_id,
    )
    db.add(run)
    db.flush()

    item = PayrollItem(
        company_id=actor.company_id,
        run_id=run.id,
        employee_id=employee.id,
        pay_type=pay.pay_type,
        minutes=pay.minutes,
        rate_cents=pay.rate_cents,
        gross_cents=pay.gross_cents,
        bank_account_id=bank.id if bank else None,
        memo=pay.memo,
    )
    if tax_result is not None:
        apply_tax_result(item, tax_result)
    else:  # nothing owed: no tax call, every amount is 0 (column defaults only apply on INSERT)
        for column in _ZERO_ON_NOTHING_OWED:
            setattr(item, column, 0)
    db.add(item)
    recompute_totals(run, [item])
    run.calculated_at = clock.now()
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
            "employee_id": str(employee.id),
            "total_gross_cents": run.total_gross_cents,
            "total_net_cents": run.total_net_cents,
        },
    )

    _drop_from_draft_regular_runs(db, actor, tax, employee)
    db.flush()
    return TerminateOut(
        employee_id=employee.id,
        final_run_id=run.id,
        final_pay_due_date=pay_date,
        due_date_rule=rule,
    )


def _drop_from_draft_regular_runs(
    db: Session, actor: Actor, tax: TaxProvider, employee: Employee
) -> None:
    """A DRAFT regular run built before the termination may still pay this employee. Rebuild it
    (the builder only includes ACTIVE employees) so the final run is the only one that pays them."""
    drafts = db.scalars(
        select(PayrollRun)
        .join(PayrollItem, PayrollItem.run_id == PayrollRun.id)
        .where(
            PayrollRun.company_id == actor.company_id,
            PayrollRun.run_type == RunType.REGULAR,
            PayrollRun.state == RunState.DRAFT,
            PayrollItem.employee_id == employee.id,
        )
        .order_by(PayrollRun.pay_date)
    ).all()
    for run in drafts:
        build_regular_run(db, run, tax, clock.today_pacific(), actor=actor)
