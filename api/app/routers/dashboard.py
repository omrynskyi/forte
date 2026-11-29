"""Admin home (RUN-6, Journey 3 step 6). Task A-09.

- next_period: earliest pay period whose regular run is not PAID/PROCESSING/APPROVED.
- at_risk: now >= cutoff_at and the current run isn't APPROVED or later (or doesn't exist).
- recent_activity: last 5 audit entries rendered with B-08's summarize(); PMs see only their own.

Read-only: a GET never creates pay periods, stamps setup completion, or writes audit rows.
The setup checklist mirrors B-03's definition (routers/company.py::_company_out) without its
side effects, and the activity feed reuses the audit endpoint's query + name resolution by
calling it directly, so the two can never disagree about who did what.
"""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.auth.deps import Actor, require_staff
from app.auth.scoping import scoped
from app.db import get_db
from app.models import BankAccount, Company, Employee, Membership, PayrollRun, Timesheet
from app.models.enums import (
    BankAccountStatus,
    BankOwnerType,
    EmploymentStatus,
    MembershipStatus,
    PayType,
    RunState,
    RunType,
    TimesheetStatus,
)
from app.payroll.serializers import build_run_summary
from app.routers.audit import list_audit
from app.schemas.common import PayPeriodOut
from app.schemas.company import SetupChecklist
from app.schemas.dashboard import DashboardOut, TimesheetCounts
from app.schemas.runs import RunBlocker
from app.services.pay_periods import list_periods
from app.services.readiness import current_compensation, readiness
from app.services.timesheets import PAYABLE

router = APIRouter(prefix="/api", tags=["dashboard"])

# A regular run in one of these states means the period is handled; the countdown moves on.
_DONE = (RunState.APPROVED, RunState.PROCESSING, RunState.PAID)


def _setup_checklist(db: Session, actor: Actor) -> SetupChecklist:
    company = db.get(Company, actor.company_id)
    profile = bool(
        company.legal_name
        and company.ein_last4
        and company.address_line1
        and company.city
        and company.state == "CA"
        and company.zip
    )
    funding = (
        db.scalar(
            scoped(select(BankAccount.id), BankAccount, actor)
            .where(
                BankAccount.owner_type == BankOwnerType.COMPANY,
                BankAccount.status == BankAccountStatus.VERIFIED,
            )
            .limit(1)
        )
        is not None
    )
    schedule = company.pay_schedule is not None and company.first_pay_date is not None
    members = db.scalars(
        scoped(select(Membership.id), Membership, actor).where(
            Membership.status != MembershipStatus.REMOVED
        )
    ).all()
    invited = len(members) >= 2
    return SetupChecklist(
        company_profile=profile,
        funding_account=funding,
        pay_schedule=schedule,
        team_invited=invited,
        complete=bool(profile and funding and schedule and invited),
    )


def _period_status(
    db: Session, actor: Actor, period: PayPeriodOut
) -> tuple[TimesheetCounts, list[RunBlocker]]:
    """Timesheet counts for hourly staff and who isn't ready to be paid, for one period.
    Same population and rules as the run detail (A-04): active, hired by period end; an hourly
    employee with no sheet counts as open."""
    employees = db.scalars(
        scoped(select(Employee), Employee, actor)
        .where(Employee.status == EmploymentStatus.ACTIVE, Employee.hire_date <= period.end_date)
        .order_by(Employee.last_name, Employee.first_name, Employee.employee_number)
    ).all()
    sheets = dict(
        db.execute(
            scoped(select(Timesheet.employee_id, Timesheet.status), Timesheet, actor).where(
                Timesheet.pay_period_id == period.id
            )
        ).all()
    )
    today = clock.today_pacific()
    hourly = approved = rejected = 0
    blockers: list[RunBlocker] = []
    for employee in employees:
        missing = list(readiness(db, employee, today).missing)
        comp = current_compensation(db, employee.id, period.end_date)
        if comp is None and "compensation" not in missing:
            missing.append("compensation")
        if missing:
            blockers.append(
                RunBlocker(
                    employee_id=employee.id,
                    employee_name=f"{employee.first_name} {employee.last_name}",
                    missing=missing,
                )
            )
        if comp and comp.pay_type == PayType.HOURLY:
            hourly += 1
            status = sheets.get(employee.id)
            if status in PAYABLE:
                approved += 1
            elif status == TimesheetStatus.REJECTED:
                rejected += 1
    counts = TimesheetCounts(
        hourly_employees=hourly,
        approved=approved,
        open=hourly - approved - rejected,
        rejected=rejected,
    )
    return counts, blockers


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(actor: Actor = Depends(require_staff), db: Session = Depends(get_db)):
    now = clock.now()
    company = db.get(Company, actor.company_id)
    setup = _setup_checklist(db, actor)

    # list_periods is ordered by pay_date, i.e. earliest first.
    period = next((p for p in list_periods(db, actor) if p.regular_run_state not in _DONE), None)

    run = None
    counts = TimesheetCounts(hourly_employees=0, approved=0, open=0, rejected=0)
    not_ready: list[RunBlocker] = []
    if period is not None:
        if period.regular_run_id and period.regular_run_state != RunState.CANCELLED:
            run = db.scalar(
                scoped(select(PayrollRun), PayrollRun, actor).where(
                    PayrollRun.id == period.regular_run_id, PayrollRun.run_type == RunType.REGULAR
                )
            )
        counts, not_ready = _period_status(db, actor, period)

    state = run.state if run else None
    return DashboardOut(
        company_name=company.legal_name,
        server_time=now,
        next_period=period,
        current_run=build_run_summary(db, run, actor) if run else None,
        cutoff_at=period.cutoff_at if period else None,
        at_risk=bool(period and now >= period.cutoff_at and state not in _DONE),
        timesheets=counts,
        not_ready=not_ready,
        setup_complete=setup.complete,
        setup=setup,
        recent_activity=list_audit(
            entity_type=None, entity_id=None, action=None, limit=5, actor=actor, db=db
        ),
    )
