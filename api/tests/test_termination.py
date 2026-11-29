"""Termination + final paycheck (A-08: TERM-1, Journey 5, D15, D18, D21)."""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.adapters import get_payments_provider, get_tax_provider
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.mock.tax import MockTaxProvider
from app.adapters.payments import SIGNATURE_HEADER
from app.adapters.tax import TaxProviderError, TaxRequest
from app.main import app
from app.models import (
    AuditLog,
    Company,
    Employee,
    Membership,
    PayPeriod,
    PayrollItem,
    PayrollRun,
    TimeEntry,
    Timesheet,
)
from app.models.enums import (
    CaFilingStatus,
    EmploymentStatus,
    FedFilingStatus,
    MembershipStatus,
    PayType,
    Role,
    RunState,
    RunType,
    SeparationType,
    TimesheetStatus,
)
from app.payroll.builder import build_regular_run
from app.services.readiness import readiness
from tests import factories as f

# Wednesday Dec 2, 2026, 10:00 Pacific.
NOW = datetime(2026, 12, 2, 18, tzinfo=UTC)
LAST_DAY = date(2026, 12, 2)  # a Wednesday
# The live period: Mon Nov 23 - Sun Dec 6, paid Fri Dec 11. 10 workdays; 8 of them up to Dec 2.
LIVE_PAY_DATE = date(2026, 12, 11)
ANNUAL = 7_200_000  # $72,000 -> $2,769.23 a period (half-up), 8/10 of it -> $2,215.38
PERIOD_SALARY = 276_923
EIGHTY_PERCENT = 221_538


@dataclass
class Scene:
    company: Company
    manager: Membership
    admin: Membership
    live: PayPeriod


@pytest.fixture
def scene(db, as_actor, monkeypatch) -> Scene:
    monkeypatch.setattr(clock, "now", lambda: NOW)
    company = f.make_company(db)
    manager = f.make_member(db, company, Role.PAYROLL_MANAGER, email="pm@larkspur.example")
    admin = f.make_member(db, company, Role.ADMIN, email="owner@larkspur.example")
    live = f.make_pay_period(db, company, LIVE_PAY_DATE)
    as_actor(manager)
    return Scene(company, manager, admin, live)


def salaried(db, company, first="Maya", last="Chen", **kw) -> Employee:
    return f.make_employee(
        db, company, first, last, pay_type=PayType.SALARY, amount_cents=ANNUAL, **kw
    )


def hours(db, emp, period, entries: dict[date, int], status=TimesheetStatus.OPEN) -> Timesheet:
    sheet = Timesheet(
        company_id=emp.company_id, employee_id=emp.id, pay_period_id=period.id, status=status
    )
    db.add(sheet)
    db.flush()
    for day, minutes in entries.items():
        db.add(
            TimeEntry(
                company_id=emp.company_id, timesheet_id=sheet.id, work_date=day, minutes=minutes
            )
        )
    db.flush()
    return sheet


def terminate(client, emp, end_date=LAST_DAY, separation="involuntary", **kw):
    return client.post(
        f"/api/employees/{emp.id}/terminate",
        json={"end_date": end_date.isoformat(), "separation_type": separation, **kw},
    )


def final_item(db, run_id) -> PayrollItem:
    [item] = db.scalars(select(PayrollItem).where(PayrollItem.run_id == uuid.UUID(run_id))).all()
    return item


def expected_taxes(emp_id, gross, pay_date=LAST_DAY) -> int:
    """What the mock provider withholds on `gross` for a single filer (factory withholding)."""
    [r] = MockTaxProvider().calculate(
        [
            TaxRequest(
                employee_id=emp_id,
                pay_date=pay_date,
                gross_cents=gross,
                pay_periods_per_year=26,
                fed_filing_status=FedFilingStatus.SINGLE,
                fed_multiple_jobs=False,
                fed_dependents_cents=0,
                fed_extra_cents=0,
                ca_filing_status=CaFilingStatus.SINGLE,
                ca_allowances=0,
                ca_extra_cents=0,
            )
        ]
    )
    return r.employee_taxes_cents


# --- Termination + final run ------------------------------------------------------------------


def test_salaried_eight_of_ten_workdays_is_eighty_percent(client, db, scene):
    maya = salaried(db, scene.company)
    r = terminate(client, maya, reason="Role eliminated")
    assert r.status_code == 200, r.text
    out = r.json()

    db.refresh(maya)
    assert maya.status == EmploymentStatus.TERMINATED
    assert maya.end_date == LAST_DAY
    assert maya.separation_type == SeparationType.INVOLUNTARY
    assert maya.termination_reason == "Role eliminated"

    run = db.get(PayrollRun, uuid.UUID(out["final_run_id"]))
    assert run.run_type == RunType.FINAL
    assert run.state == RunState.DRAFT
    assert run.pay_date == LAST_DAY
    assert run.pay_period_id is None
    assert run.created_by_membership_id == scene.manager.id

    item = final_item(db, out["final_run_id"])
    assert item.employee_id == maya.id
    assert item.pay_type == PayType.SALARY
    assert item.rate_cents == PERIOD_SALARY
    assert item.gross_cents == EIGHTY_PERCENT  # 276,923 x 8 / 10 = 221,538.4 -> 221,538
    assert isinstance(item.gross_cents, int)
    assert item.memo == "Final pay: 8 of 10 workdays through Dec 2"
    taxes = expected_taxes(maya.id, EIGHTY_PERCENT)
    assert taxes > 0
    assert item.net_cents == EIGHTY_PERCENT - taxes
    assert item.bank_account_id is not None
    assert item.tax_calculation_ref
    # NFR-2: totals are the sums of the (single) item.
    assert run.total_gross_cents == item.gross_cents
    assert run.total_net_cents == item.net_cents
    assert run.total_company_cost_cents == item.employer_cost_cents


def test_salaried_hired_mid_period_counts_from_hire_date(client, db, scene):
    maya = salaried(db, scene.company, hire_date=date(2026, 11, 25))  # Wed: Nov 25 - Dec 2 = 6 days
    r = terminate(client, maya)
    assert r.status_code == 200, r.text
    assert final_item(db, r.json()["final_run_id"]).gross_cents == 166_154  # 276,923 x 6/10


def test_salaried_unpaid_earlier_period_is_included(client, db, scene):
    """A previous period whose regular run hasn't been submitted is still owed, in full."""
    f.make_pay_period(db, scene.company, LIVE_PAY_DATE - timedelta(days=14))  # Nov 9 - Nov 22
    maya = salaried(db, scene.company)
    r = terminate(client, maya)
    item = final_item(db, r.json()["final_run_id"])
    assert item.gross_cents == PERIOD_SALARY + EIGHTY_PERCENT
    assert item.memo == "Final pay: 18 unpaid workdays through Dec 2"


def test_hourly_open_and_approved_hours_are_both_counted(client, db, scene):
    company = scene.company
    devon = f.make_employee(db, company, "Devon", "Park", amount_cents=2450)  # $24.50/h
    paid_period = f.make_pay_period(db, company, LIVE_PAY_DATE - timedelta(days=28))  # Oct 26-Nov 8
    approved_period = f.make_pay_period(db, company, LIVE_PAY_DATE - timedelta(days=14))  # Nov 9-22

    # Already paid by a regular run: not counted again.
    hours(db, devon, paid_period, {date(2026, 11, 2): 480}, TimesheetStatus.LOCKED)
    f.make_run(db, company, state=RunState.PAID, period=paid_period, employees=[devon])
    # Approved, run not submitted yet: counted.
    hours(
        db,
        devon,
        approved_period,
        {date(2026, 11, 16): 480, date(2026, 11, 17): 300},
        TimesheetStatus.APPROVED,
    )
    # Open sheet in the live period: counted up to the last day only.
    hours(
        db,
        devon,
        scene.live,
        {
            date(2026, 11, 30): 480,
            date(2026, 12, 2): 270,
            date(2026, 12, 3): 480,
        },
    )

    r = terminate(client, devon, separation="voluntary_with_notice")
    assert r.status_code == 200, r.text
    item = final_item(db, r.json()["final_run_id"])
    minutes = 480 + 300 + 480 + 270  # 1,530 min = 25.5 h
    assert item.pay_type == PayType.HOURLY
    assert item.minutes == minutes
    assert item.rate_cents == 2450
    assert item.gross_cents == 62_475  # 2,450 x 1,530 / 60
    assert item.memo == "Final pay: 25.5 hours through Dec 2"
    assert item.net_cents == 62_475 - expected_taxes(devon.id, 62_475)


def test_hourly_rejected_sheet_is_not_counted(client, db, scene):
    devon = f.make_employee(db, scene.company)
    hours(db, devon, scene.live, {date(2026, 11, 30): 480}, TimesheetStatus.REJECTED)
    item = final_item(db, terminate(client, devon).json()["final_run_id"])
    assert item.gross_cents == 0


def test_nothing_owed_is_a_zero_item_with_memo(client, db, scene):
    maya = salaried(db, scene.company)
    # The live period is already covered by a submitted regular run that pays her.
    f.make_run(db, scene.company, state=RunState.SUBMITTED, period=scene.live, employees=[maya])
    r = terminate(client, maya)
    assert r.status_code == 200, r.text
    run = db.get(PayrollRun, uuid.UUID(r.json()["final_run_id"]))
    item = final_item(db, r.json()["final_run_id"])
    assert item.gross_cents == 0
    assert item.net_cents == 0
    assert item.employer_cost_cents == 0
    assert item.fed_income_tax_cents == 0
    assert item.memo == (
        "Final pay: nothing owed. Everything earned through the last day was already paid."
    )
    assert run.total_gross_cents == run.total_net_cents == run.total_company_cost_cents == 0


def test_nothing_owed_needs_no_tax_call_or_onboarding(client, db, scene):
    """Someone who never finished onboarding and logged no hours can still be terminated."""
    devon = f.make_employee(db, scene.company, onboarded=False)
    app.dependency_overrides[get_tax_provider] = DownTax
    try:
        r = terminate(client, devon)
    finally:
        app.dependency_overrides.pop(get_tax_provider, None)
    assert r.status_code == 200, r.text
    item = final_item(db, r.json()["final_run_id"])
    assert item.gross_cents == 0
    assert item.bank_account_id is None


@pytest.mark.parametrize(
    ("separation", "due", "rule_bit"),
    [
        ("involuntary", date(2026, 12, 2), "on the employee's last day when they are let go"),
        ("voluntary_with_notice", date(2026, 12, 2), "at least 72 hours' notice"),
        ("voluntary_without_notice", date(2026, 12, 5), "within 72 hours of their last day"),
    ],
)
def test_due_date_per_separation_type(client, db, scene, separation, due, rule_bit):
    maya = salaried(db, scene.company)
    r = terminate(client, maya, separation=separation)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["employee_id"] == str(maya.id)
    assert out["final_pay_due_date"] == due.isoformat()
    assert rule_bit in out["due_date_rule"]
    assert out["due_date_rule"].startswith(("California", "The employee"))
    assert db.get(PayrollRun, uuid.UUID(out["final_run_id"])).pay_date == due


def test_audit_rows_in_the_same_transaction(client, db, scene):
    maya = salaried(db, scene.company)
    out = terminate(client, maya, reason="Moving away", separation="voluntary_with_notice").json()
    terminated = db.scalar(
        select(AuditLog).where(
            AuditLog.action == "employee.terminated", AuditLog.entity_id == str(maya.id)
        )
    )
    assert terminated.actor_membership_id == scene.manager.id
    assert terminated.before["status"] == "active"
    assert terminated.after["status"] == "terminated"
    assert terminated.after["end_date"] == "2026-12-02"
    assert terminated.after["separation_type"] == "voluntary_with_notice"
    created = db.scalar(
        select(AuditLog).where(
            AuditLog.action == "run.created", AuditLog.entity_id == out["final_run_id"]
        )
    )
    assert created.after["run_type"] == "final"
    assert created.after["total_gross_cents"] == EIGHTY_PERCENT


# --- Validation, permissions, tenant isolation ------------------------------------------------


def test_end_date_before_hire_date_is_rejected(client, db, scene):
    maya = salaried(db, scene.company, hire_date=date(2026, 6, 1))
    r = terminate(client, maya, end_date=date(2026, 5, 29))
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "end_date_before_hire_date"
    db.refresh(maya)
    assert maya.status == EmploymentStatus.ACTIVE
    assert db.scalar(select(PayrollRun).where(PayrollRun.run_type == RunType.FINAL)) is None


def test_end_date_on_hire_date_is_allowed(client, db, scene):
    maya = salaried(db, scene.company, hire_date=LAST_DAY)
    r = terminate(client, maya)
    assert r.status_code == 200, r.text
    assert final_item(db, r.json()["final_run_id"]).gross_cents == 27_692  # 1 of 10 workdays


def test_already_terminated_is_409(client, db, scene):
    maya = salaried(db, scene.company)
    assert terminate(client, maya).status_code == 200
    r = terminate(client, maya, end_date=LAST_DAY + timedelta(days=1))
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "already_terminated"
    runs = db.scalars(select(PayrollRun).where(PayrollRun.run_type == RunType.FINAL)).all()
    assert len(runs) == 1


def test_other_company_is_404(client, db, scene, as_actor):
    maya = salaried(db, scene.company)
    _, other_admin = f.other_company_setup(db)
    as_actor(other_admin)
    r = terminate(client, maya)
    assert r.status_code == 404
    db.refresh(maya)
    assert maya.status == EmploymentStatus.ACTIVE


def test_unknown_employee_is_404(client, scene):
    r = client.post(
        f"/api/employees/{uuid.uuid4()}/terminate",
        json={"end_date": "2026-12-02", "separation_type": "involuntary"},
    )
    assert r.status_code == 404


def test_employees_cannot_terminate(client, db, scene, as_actor):
    maya = salaried(db, scene.company)
    devon = f.make_employee(db, scene.company)
    as_actor(f.make_member(db, scene.company, Role.EMPLOYEE, employee=devon))
    assert terminate(client, maya).status_code == 403


def test_cannot_end_your_own_employment(client, db, scene, as_actor):
    maya = salaried(db, scene.company)
    as_actor(f.make_member(db, scene.company, Role.PAYROLL_MANAGER, employee=maya))
    r = terminate(client, maya)
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "own_employment"


class DownTax:
    def calculate(self, requests):
        raise TaxProviderError("down")


def test_tax_outage_writes_nothing(client, db, scene):
    maya = salaried(db, scene.company)
    app.dependency_overrides[get_tax_provider] = DownTax
    try:
        r = terminate(client, maya)
    finally:
        app.dependency_overrides.pop(get_tax_provider, None)
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "tax_unavailable"
    db.refresh(maya)
    assert maya.status == EmploymentStatus.ACTIVE
    assert db.scalar(select(PayrollRun).where(PayrollRun.run_type == RunType.FINAL)) is None


def test_owed_pay_without_bank_account_is_409(client, db, scene):
    maya = salaried(db, scene.company, onboarded=False)
    r = terminate(client, maya)
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "employee_not_ready"
    db.refresh(maya)
    assert maya.status == EmploymentStatus.ACTIVE


# --- Later regular runs -----------------------------------------------------------------------


def test_terminated_employee_is_left_out_of_later_regular_runs(client, db, scene):
    maya = salaried(db, scene.company)
    kai = salaried(db, scene.company, "Kai", "Ito")
    terminate(client, maya)
    db.refresh(maya)
    assert "inactive" in readiness(db, maya, LAST_DAY).missing

    later = f.make_pay_period(db, scene.company, LIVE_PAY_DATE + timedelta(days=14))
    run = f.make_run(db, scene.company, period=later)
    blockers = build_regular_run(db, run, MockTaxProvider(), LAST_DAY)
    paid = db.scalars(select(PayrollItem.employee_id).where(PayrollItem.run_id == run.id)).all()
    assert paid == [kai.id]
    assert maya.id not in [b.employee_id for b in blockers]


def test_draft_regular_run_is_rebuilt_without_them(client, db, scene):
    """A draft built before the termination must not pay the same days as the final run."""
    maya = salaried(db, scene.company)
    kai = salaried(db, scene.company, "Kai", "Ito")
    draft = f.make_run(db, scene.company, period=scene.live)
    build_regular_run(db, draft, MockTaxProvider(), LAST_DAY)
    assert len(db.scalars(select(PayrollItem).where(PayrollItem.run_id == draft.id)).all()) == 2

    r = terminate(client, maya)
    assert r.status_code == 200, r.text
    db.refresh(draft)
    items = db.scalars(select(PayrollItem).where(PayrollItem.run_id == draft.id)).all()
    assert [i.employee_id for i in items] == [kai.id]
    assert draft.total_gross_cents == items[0].gross_cents
    # The draft didn't cover her days, so the final run pays them.
    assert final_item(db, r.json()["final_run_id"]).gross_cents == EIGHTY_PERCENT


# --- End to end: final run -> PAID -> FORMER ---------------------------------------------------


class Webhooks:
    def __init__(self) -> None:
        self.sent: list[tuple[bytes, str]] = []

    def __call__(self, body: bytes, signature: str) -> None:
        self.sent.append((body, signature))


@pytest.fixture
def webhooks(db: Session):
    """The real mock payments provider; its own session joins the test transaction."""
    sent = Webhooks()

    def session_factory() -> Session:
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    app.dependency_overrides[get_payments_provider] = lambda: MockPaymentsProvider(
        session_factory=session_factory, dispatch=sent, delay_seconds=0
    )
    yield sent
    app.dependency_overrides.pop(get_payments_provider, None)


def test_final_run_paid_makes_them_a_former_employee(client, db, scene, as_actor, webhooks):
    maya = salaried(db, scene.company)
    member = f.make_member(db, scene.company, Role.EMPLOYEE, employee=maya)

    out = terminate(client, maya, separation="voluntary_without_notice").json()
    run_id = out["final_run_id"]
    db.refresh(member)
    assert member.status == MembershipStatus.ACTIVE  # still active until the money lands

    r = client.post(f"/api/runs/{run_id}/submit", json={})
    assert r.status_code == 200, r.text
    as_actor(scene.admin)
    r = client.post(f"/api/runs/{run_id}/approve", json={})
    assert r.status_code == 200, r.text
    assert r.json()["state"] == "processing"

    [(body, sig)] = webhooks.sent
    r = client.post(
        "/api/webhooks/payments",
        content=body,
        headers={SIGNATURE_HEADER: sig, "Content-Type": "application/json"},
    )
    assert r.status_code == 200, r.text
    run = db.get(PayrollRun, uuid.UUID(run_id))
    db.refresh(run)
    assert run.state == RunState.PAID
    db.refresh(member)
    assert member.status == MembershipStatus.FORMER

    # D21: read-only access to their paystubs, nothing else.
    as_actor(member)
    stubs = client.get("/api/me/paystubs")
    assert stubs.status_code == 200, stubs.text
    item = final_item(db, run_id)
    assert str(item.id) in [s["id"] for s in stubs.json()]
    assert client.get(f"/api/me/paystubs/{item.id}").status_code == 200
    r = client.put(
        "/api/me/withholding",
        json={
            "fed_filing_status": "single",
            "fed_multiple_jobs": False,
            "fed_dependents_cents": 0,
            "fed_extra_cents": 0,
            "ca_filing_status": "single",
            "ca_allowances": 0,
            "ca_extra_cents": 0,
        },
    )
    assert r.status_code == 403
