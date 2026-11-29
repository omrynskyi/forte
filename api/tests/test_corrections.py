"""Corrections API (A-07: COR-1, COR-2, Journey 4)."""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.adapters import get_payments_provider, get_tax_provider
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.mock.tax import MockTaxProvider
from app.adapters.tax import TaxProviderError
from app.main import app
from app.models import AuditLog, Company, Correction, Employee, Membership, PayrollItem, PayrollRun
from app.models.enums import PayType, Role, RunState, RunType
from app.payroll.state_machine import transition
from app.payroll.states import RunAction
from tests import factories as f

# Friday Nov 27, 2026, 10:00 Pacific -> the next business day is Monday Nov 30.
NOW = datetime(2026, 11, 27, 18, tzinfo=UTC)
NEXT_BUSINESS_DAY = date(2026, 11, 30)
ORIGINAL_PAY_DATE = date(2026, 10, 30)


@dataclass
class Scene:
    company: Company
    tomas: Employee
    tomas_member: Membership
    manager: Membership
    admin: Membership
    original_run: PayrollRun
    original_item: PayrollItem


def paid_item(
    db,
    company,
    emp,
    *,
    state=RunState.PAID,
    pay_type=PayType.HOURLY,
    rate=2200,
    minutes=4410,
):
    """A run on Oct 30 with one item for `emp`, put straight into `state` (test setup only)."""
    run = f.make_run(db, company)
    run.pay_date = ORIGINAL_PAY_DATE
    gross = rate * minutes // 60 if pay_type == PayType.HOURLY else rate
    item = PayrollItem(
        company_id=company.id,
        run_id=run.id,
        employee_id=emp.id,
        pay_type=pay_type,
        minutes=minutes if pay_type == PayType.HOURLY else None,
        rate_cents=rate,
        gross_cents=gross,
        net_cents=gross,
        employer_cost_cents=gross,
    )
    db.add(item)
    db.flush()
    run.state = state
    db.flush()
    return run, item


@pytest.fixture
def scene(db, as_actor, monkeypatch) -> Scene:
    monkeypatch.setattr(clock, "now", lambda: NOW)
    company = f.make_company(db)
    tomas = f.make_employee(db, company, "Tomas", "Reyes", amount_cents=2200)
    tomas_member = f.make_member(db, company, Role.EMPLOYEE, employee=tomas)
    manager = f.make_member(db, company, Role.PAYROLL_MANAGER, email="pm@larkspur.example")
    admin = f.make_member(db, company, Role.ADMIN, email="owner@larkspur.example")
    run, item = paid_item(db, company, tomas)
    as_actor(manager)
    return Scene(company, tomas, tomas_member, manager, admin, run, item)


def body(item_id, minutes=390, **kw):
    return {"original_item_id": str(item_id), "missed_minutes": minutes, **kw}


def expected_taxes(db, emp_id, gross):
    """What the mock provider withholds on `gross` for a single filer (factory withholding)."""
    from app.adapters.tax import TaxRequest
    from app.models.enums import CaFilingStatus, FedFilingStatus

    [r] = MockTaxProvider().calculate(
        [
            TaxRequest(
                employee_id=emp_id,
                pay_date=NEXT_BUSINESS_DAY,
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


# --- Preview ---------------------------------------------------------------------------------


def test_preview_design_example(client, db, scene):
    """Mgr-Correction: Tomas, 6.5 missed hours at $22.00 -> $143.00 gross."""
    r = client.post("/api/corrections/preview", json=body(scene.original_item.id))
    assert r.status_code == 200, r.text
    data = r.json()
    taxes = expected_taxes(db, scene.tomas.id, 14_300)
    assert data == {
        "employee_name": "Tomas Reyes",
        "original_pay_date": "2026-10-30",
        "original_minutes": 4410,
        "rate_cents": 2200,
        "gross_cents": 14_300,
        "employee_taxes_cents": taxes,
        "net_cents": 14_300 - taxes,
    }
    assert taxes > 0
    # A preview writes nothing.
    assert db.scalar(select(Correction.id)) is None
    assert db.scalar(select(PayrollRun.id).where(PayrollRun.run_type == RunType.CORRECTION)) is None


def test_rate_comes_from_the_original_item_not_current_pay(client, db, scene):
    from app.models import Compensation

    db.add(
        Compensation(
            company_id=scene.company.id,
            employee_id=scene.tomas.id,
            pay_type=PayType.HOURLY,
            amount_cents=3000,
            effective_date=date(2026, 11, 1),
        )
    )
    db.flush()
    r = client.post("/api/corrections/preview", json=body(scene.original_item.id))
    assert r.json()["rate_cents"] == 2200
    assert r.json()["gross_cents"] == 14_300


def test_preview_uses_current_withholding(client, db, scene):
    from app.models import Withholding
    from app.models.enums import CaFilingStatus, FedFilingStatus

    before = client.post("/api/corrections/preview", json=body(scene.original_item.id)).json()
    db.add(
        Withholding(
            company_id=scene.company.id,
            employee_id=scene.tomas.id,
            effective_date=date(2026, 11, 2),
            fed_filing_status=FedFilingStatus.SINGLE,
            ca_filing_status=CaFilingStatus.SINGLE,
            fed_extra_cents=2_000,  # $20 extra federal per paycheck, set after the original run
        )
    )
    db.flush()
    after = client.post("/api/corrections/preview", json=body(scene.original_item.id)).json()
    assert after["employee_taxes_cents"] == before["employee_taxes_cents"] + 2_000


# --- Create ----------------------------------------------------------------------------------


def test_create_builds_linked_off_cycle_run(client, db, scene):
    r = client.post("/api/corrections", json=body(scene.original_item.id, note="Oct 28 shift"))
    assert r.status_code == 201, r.text
    data = r.json()
    taxes = expected_taxes(db, scene.tomas.id, 14_300)
    assert data["employee_id"] == str(scene.tomas.id)
    assert data["employee_name"] == "Tomas Reyes"
    assert data["original_item_id"] == str(scene.original_item.id)
    assert data["original_run_id"] == str(scene.original_run.id)
    assert data["original_pay_date"] == "2026-10-30"
    assert data["reason"] == "missed_hours"
    assert data["missed_minutes"] == 390
    assert data["rate_cents"] == 2200
    assert data["gross_cents"] == 14_300
    assert data["net_cents"] == 14_300 - taxes
    assert data["status"] == "opened"
    assert data["note"] == "Oct 28 shift"

    run = db.get(PayrollRun, uuid.UUID(data["correction_run_id"]))
    assert run.run_type == RunType.CORRECTION
    assert run.state == RunState.DRAFT
    assert run.pay_date == NEXT_BUSINESS_DAY
    assert run.original_run_id == scene.original_run.id
    assert run.pay_period_id is None
    assert run.created_by_membership_id == scene.manager.id
    assert run.calculated_at is not None

    [item] = db.scalars(select(PayrollItem).where(PayrollItem.run_id == run.id)).all()
    assert item.employee_id == scene.tomas.id
    assert item.memo == "Correction: 6.5 missed hours on Oct 30"
    assert item.minutes == 390
    assert item.gross_cents == 14_300
    assert item.net_cents == 14_300 - taxes
    assert item.bank_account_id is not None
    assert item.tax_calculation_ref
    # NFR-2: totals are the sums of the (single) item.
    assert run.total_gross_cents == item.gross_cents
    assert run.total_net_cents == item.net_cents
    assert run.total_employee_taxes_cents == taxes
    assert run.total_company_cost_cents == item.employer_cost_cents

    corr = db.get(Correction, uuid.UUID(data["id"]))
    assert corr.correction_run_id == run.id
    assert corr.created_by_membership_id == scene.manager.id

    actions = db.scalars(
        select(AuditLog.action).where(AuditLog.company_id == scene.company.id)
    ).all()
    assert "run.created" in actions
    assert "correction.opened" in actions
    opened = db.scalar(select(AuditLog).where(AuditLog.action == "correction.opened"))
    assert opened.entity_id == str(corr.id)
    assert opened.actor_membership_id == scene.manager.id
    assert opened.after["gross_cents"] == 14_300


def test_tax_outage_writes_nothing(client, db, scene):
    class DownTax:
        def calculate(self, requests):
            raise TaxProviderError("offline")

    app.dependency_overrides[get_tax_provider] = DownTax
    r = client.post("/api/corrections", json=body(scene.original_item.id))
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "tax_unavailable"
    assert db.scalar(select(Correction.id)) is None
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "correction.opened")) is None


# --- Guards ----------------------------------------------------------------------------------


@pytest.mark.parametrize("path", ["/api/corrections/preview", "/api/corrections"])
@pytest.mark.parametrize(
    "state", [RunState.DRAFT, RunState.SUBMITTED, RunState.APPROVED, RunState.CANCELLED]
)
def test_original_not_paid_is_409(client, db, scene, path, state):
    _, item = paid_item(db, scene.company, scene.tomas, state=state)
    r = client.post(path, json=body(item.id))
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "original_not_paid"


@pytest.mark.parametrize("path", ["/api/corrections/preview", "/api/corrections"])
def test_salaried_original_is_409(client, db, scene, path):
    sam = f.make_employee(db, scene.company, "Sam", "Okafor", pay_type=PayType.SALARY)
    _, item = paid_item(db, scene.company, sam, pay_type=PayType.SALARY, rate=250_000)
    r = client.post(path, json=body(item.id))
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "original_not_hourly"


@pytest.mark.parametrize("path", ["/api/corrections/preview", "/api/corrections"])
def test_other_company_is_404(client, db, scene, as_actor, path):
    _, other_admin = f.other_company_setup(db)
    as_actor(other_admin)
    r = client.post(path, json=body(scene.original_item.id))
    assert r.status_code == 404
    as_actor(scene.manager)
    r = client.post(path, json=body(uuid.uuid4()))
    assert r.status_code == 404


@pytest.mark.parametrize("path", ["/api/corrections/preview", "/api/corrections"])
def test_own_compensation_is_403(client, db, scene, as_actor, path):
    scene.tomas_member.role = Role.PAYROLL_MANAGER  # Tomas is also on staff
    db.flush()
    as_actor(scene.tomas_member)
    r = client.post(path, json=body(scene.original_item.id))
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "own_compensation"
    assert db.scalar(select(Correction.id)) is None


def test_employees_cannot_open_corrections(client, scene, as_actor):
    as_actor(scene.tomas_member)
    assert client.post("/api/corrections", json=body(scene.original_item.id)).status_code == 403
    assert client.get("/api/corrections").status_code == 403


@pytest.mark.parametrize("minutes", [0, -30, 14 * 1440 + 1])
def test_missed_minutes_must_be_sane(client, scene, minutes):
    r = client.post("/api/corrections", json=body(scene.original_item.id, minutes=minutes))
    assert r.status_code == 422


# --- Lifecycle + list ------------------------------------------------------------------------


def status_of(client, correction_id):
    [row] = [c for c in client.get("/api/corrections").json() if c["id"] == correction_id]
    return row["status"]


def test_status_follows_the_run(client, db, scene, as_actor, monkeypatch):
    # Since A-05, approve hands the run to payments (APPROVED -> PROCESSING) in the same request.
    # Use the real mock with the test's connection and no webhook delivery; mark it paid by hand.
    def session_factory() -> Session:
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    mock = MockPaymentsProvider(
        session_factory=session_factory, dispatch=lambda body, sig: None, delay_seconds=0
    )
    monkeypatch.setitem(app.dependency_overrides, get_payments_provider, lambda: mock)
    created = client.post("/api/corrections", json=body(scene.original_item.id)).json()
    run_id = created["correction_run_id"]
    assert status_of(client, created["id"]) == "opened"

    r = client.post(f"/api/runs/{run_id}/submit", json={})
    assert r.status_code == 200, r.text
    assert status_of(client, created["id"]) == "in_review"

    as_actor(scene.admin)
    r = client.post(f"/api/runs/{run_id}/approve", json={})
    assert r.status_code == 200, r.text
    assert r.json()["state"] == "processing"
    assert status_of(client, created["id"]) == "approved"

    # The payments webhook (A-05) drives MARK_PAID; do it directly here.
    transition(db, uuid.UUID(run_id), RunAction.MARK_PAID, actor=None)
    db.flush()
    assert status_of(client, created["id"]) == "paid"


def test_cancelled_run_shows_cancelled(client, scene, as_actor):
    created = client.post("/api/corrections", json=body(scene.original_item.id)).json()
    as_actor(scene.admin)
    r = client.post(f"/api/runs/{created['correction_run_id']}/cancel", json={})
    assert r.status_code == 200, r.text
    assert status_of(client, created["id"]) == "cancelled"


def test_list_is_scoped_and_filterable(client, db, scene, as_actor):
    devon = f.make_employee(db, scene.company, "Devon", "Park")
    _, devon_item = paid_item(db, scene.company, devon, rate=2450)
    a = client.post("/api/corrections", json=body(scene.original_item.id)).json()
    b = client.post("/api/corrections", json=body(devon_item.id, minutes=60)).json()

    ids = {c["id"] for c in client.get("/api/corrections").json()}
    assert ids == {a["id"], b["id"]}
    only_devon = client.get(f"/api/corrections?employee_id={devon.id}").json()
    assert [c["id"] for c in only_devon] == [b["id"]]
    assert only_devon[0]["gross_cents"] == 2450

    _, other_admin = f.other_company_setup(db)
    as_actor(other_admin)
    assert client.get("/api/corrections").json() == []
    assert client.get(f"/api/corrections?employee_id={devon.id}").json() == []
