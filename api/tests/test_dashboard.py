"""A-09: Admin home dashboard API: next period, countdown/at-risk, counts, setup, activity."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest

from app import audit, clock
from app.models import AuditLog, Timesheet
from app.models.enums import MembershipStatus, PayType, Role, RunState, TimesheetStatus
from tests import factories as f

NOW = datetime(2026, 12, 7, 18, tzinfo=UTC)
PAY_DATE = date(2026, 12, 11)


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    monkeypatch.setattr(clock, "now", lambda: NOW)


@pytest.fixture
def world(db, as_actor):
    """Company with an Admin, a PM, one hourly employee and one pending period (cutoff in 3 h)."""
    co = f.make_company(db)
    admin = f.make_member(db, co, Role.ADMIN, email="admin@larkspur.example")
    pm = f.make_member(db, co, Role.PAYROLL_MANAGER, email="pm@larkspur.example")
    emp = f.make_employee(db, co, "Devon", "Park")
    period = f.make_pay_period(db, co, PAY_DATE, cutoff_at=NOW + timedelta(hours=3))
    as_actor(admin)
    return co, admin, pm, emp, period


def _sheet(db, co, emp, period, status):
    db.add(Timesheet(company_id=co.id, employee_id=emp.id, pay_period_id=period.id, status=status))
    db.flush()


def _log(db, co, member, action, entity_type="employee", entity_id=None, **kw):
    entry = AuditLog(
        company_id=co.id,
        actor_user_id=member.user_id if member else None,
        actor_membership_id=member.id if member else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id or uuid.uuid4()),
        **kw,
    )
    db.add(entry)
    db.flush()
    return entry


def test_requires_staff(client, db, as_actor, world):
    co, *_ = world
    employee_only = f.make_member(db, co, Role.EMPLOYEE, email="e@larkspur.example")
    as_actor(employee_only)
    assert client.get("/api/dashboard").status_code == 403


def test_no_run_yet_before_cutoff(client, world):
    co, admin, pm, emp, period = world
    body = client.get("/api/dashboard").json()
    assert body["company_name"] == "Larkspur Bakery, Inc."
    assert datetime.fromisoformat(body["server_time"]) == NOW
    assert body["next_period"]["id"] == str(period.id)
    assert body["next_period"]["regular_run_id"] is None
    assert body["current_run"] is None
    assert datetime.fromisoformat(body["cutoff_at"]) == NOW + timedelta(hours=3)
    assert body["at_risk"] is False


def test_no_run_past_cutoff_is_at_risk(client, db, as_actor, world):
    co, admin, pm, emp, period = world
    period.cutoff_at = NOW - timedelta(minutes=1)
    db.flush()
    body = client.get("/api/dashboard").json()
    assert body["current_run"] is None
    assert body["at_risk"] is True


def test_draft_run_before_cutoff(client, db, world):
    co, admin, pm, emp, period = world
    run = f.make_run(db, co, state=RunState.DRAFT, period=period, employees=[emp])
    body = client.get("/api/dashboard").json()
    assert body["current_run"]["id"] == str(run.id)
    assert body["current_run"]["state"] == "draft"
    assert body["next_period"]["regular_run_state"] == "draft"
    assert body["at_risk"] is False


def test_submitted_past_cutoff_is_at_risk(client, db, world):
    co, admin, pm, emp, period = world
    period.cutoff_at = NOW - timedelta(hours=1)
    f.make_run(db, co, state=RunState.SUBMITTED, period=period, employees=[emp])
    body = client.get("/api/dashboard").json()
    assert body["current_run"]["state"] == "submitted"
    assert body["at_risk"] is True


def test_approved_past_cutoff_not_at_risk_and_period_advances(client, db, world):
    co, admin, pm, emp, period = world
    period.cutoff_at = NOW - timedelta(hours=1)
    f.make_run(db, co, state=RunState.APPROVED, period=period, employees=[emp])
    nxt = f.make_pay_period(
        db, co, PAY_DATE + timedelta(days=14), cutoff_at=NOW + timedelta(days=13)
    )
    body = client.get("/api/dashboard").json()
    # An approved period is handled, so the countdown moves on to the following period.
    assert body["next_period"]["id"] == str(nxt.id)
    assert body["current_run"] is None
    assert body["at_risk"] is False


def test_approved_with_no_later_period(client, db, world):
    co, admin, pm, emp, period = world
    period.cutoff_at = NOW - timedelta(hours=1)
    f.make_run(db, co, state=RunState.APPROVED, period=period, employees=[emp])
    body = client.get("/api/dashboard").json()
    assert body["next_period"] is None
    assert body["cutoff_at"] is None
    assert body["at_risk"] is False
    assert body["timesheets"]["hourly_employees"] == 0


@pytest.mark.parametrize("state", [RunState.PROCESSING, RunState.PAID])
def test_processing_and_paid_periods_are_skipped(client, db, world, state):
    co, admin, pm, emp, period = world
    f.make_run(db, co, state=state, period=period, employees=[emp])
    assert client.get("/api/dashboard").json()["next_period"] is None


def test_failed_and_cancelled_runs_do_not_complete_a_period(client, db, world):
    co, admin, pm, emp, period = world
    f.make_run(db, co, state=RunState.CANCELLED, period=period)
    body = client.get("/api/dashboard").json()
    assert body["next_period"]["id"] == str(period.id)
    assert body["current_run"] is None  # a cancelled run is not "the current run"
    f.make_run(db, co, state=RunState.FAILED, period=period, employees=[emp])
    body = client.get("/api/dashboard").json()
    assert body["next_period"]["id"] == str(period.id)
    assert body["current_run"]["state"] == "failed"


def test_earliest_pending_period_wins(client, db, world):
    co, admin, pm, emp, period = world
    earlier = f.make_pay_period(
        db, co, PAY_DATE - timedelta(days=14), cutoff_at=NOW - timedelta(days=10)
    )
    body = client.get("/api/dashboard").json()
    assert body["next_period"]["id"] == str(earlier.id)
    assert body["at_risk"] is True  # its cutoff has long passed with no run


def test_timesheet_counts_by_status(client, db, world):
    co, admin, pm, emp, period = world
    approved = f.make_employee(db, co, "Ana", "Approved")
    locked = f.make_employee(db, co, "Lou", "Locked")
    rejected = f.make_employee(db, co, "Rex", "Rejected")
    salaried = f.make_employee(
        db, co, "Sal", "Salaried", pay_type=PayType.SALARY, amount_cents=9_000_000
    )
    _sheet(db, co, approved, period, TimesheetStatus.APPROVED)
    _sheet(db, co, locked, period, TimesheetStatus.LOCKED)
    _sheet(db, co, rejected, period, TimesheetStatus.REJECTED)
    _sheet(db, co, salaried, period, TimesheetStatus.APPROVED)  # not hourly: ignored
    _sheet(db, co, emp, period, TimesheetStatus.OPEN)
    f.make_employee(db, co, "No", "Sheet")  # hourly, never opened a sheet: counts as open
    assert client.get("/api/dashboard").json()["timesheets"] == {
        "hourly_employees": 5,
        "approved": 2,
        "open": 2,
        "rejected": 1,
    }


def test_not_ready_list(client, db, world):
    co, admin, pm, emp, period = world
    f.make_employee(db, co, "Nora", "Newhire", onboarded=False)
    body = client.get("/api/dashboard").json()
    assert [b["employee_name"] for b in body["not_ready"]] == ["Nora Newhire"]
    assert set(body["not_ready"][0]["missing"]) == {"personal_info", "withholding", "bank_account"}
    # Ready employees (Devon) are not listed; employees hired after the period ends are ignored.
    f.make_employee(db, co, "Late", "Hire", onboarded=False, hire_date=date(2027, 1, 4))
    assert len(client.get("/api/dashboard").json()["not_ready"]) == 1


def test_setup_checklist(client, db, as_actor):
    co = f.make_company(db)
    admin = f.make_member(db, co, Role.ADMIN)
    as_actor(admin)
    body = client.get("/api/dashboard").json()
    assert body["setup"] == {
        "company_profile": True,
        "funding_account": False,
        "pay_schedule": True,
        "team_invited": False,
        "complete": False,
    }
    assert body["setup_complete"] is False
    assert body["next_period"] is None

    f.make_bank_account(db, co)  # company funding account (no employee)
    f.make_member(db, co, Role.PAYROLL_MANAGER, email="pm@larkspur.example")
    body = client.get("/api/dashboard").json()
    assert body["setup"] == {
        "company_profile": True,
        "funding_account": True,
        "pay_schedule": True,
        "team_invited": True,
        "complete": True,
    }
    assert body["setup_complete"] is True


def test_removed_members_do_not_count_as_invited(client, db, as_actor):
    co = f.make_company(db)
    admin = f.make_member(db, co, Role.ADMIN)
    f.make_member(db, co, Role.PAYROLL_MANAGER, status=MembershipStatus.REMOVED)
    as_actor(admin)
    assert client.get("/api/dashboard").json()["setup"]["team_invited"] is False


def test_get_has_no_side_effects(client, db, world):
    co, admin, *_ = world
    f.make_bank_account(db, co)
    before = db.query(AuditLog).count()
    client.get("/api/dashboard")
    assert db.query(AuditLog).count() == before
    assert co.setup_completed_at is None


def test_recent_activity_admin_sees_latest_five_newest_first(client, db, world):
    co, admin, pm, emp, period = world
    for i in range(7):
        _log(
            db,
            co,
            admin if i % 2 else pm,
            audit.EMPLOYEE_UPDATED,
            entity_id=emp.id,
            created_at=NOW - timedelta(minutes=10 - i),
        )
    rows = client.get("/api/dashboard").json()["recent_activity"]
    assert len(rows) == 5
    stamps = [r["created_at"] for r in rows]
    assert stamps == sorted(stamps, reverse=True)
    assert {r["actor_role"] for r in rows} == {"admin", "payroll_manager"}
    assert rows[0]["summary"].endswith("updated the record for Devon Park.")


def test_recent_activity_payroll_manager_sees_only_own(client, db, as_actor, world):
    co, admin, pm, emp, period = world
    _log(db, co, admin, audit.COMPANY_UPDATED, "company")
    mine = _log(db, co, pm, audit.EMPLOYEE_CREATED, entity_id=emp.id)
    _log(db, co, None, audit.USER_SIGNED_IN, "user")
    as_actor(pm)
    rows = client.get("/api/dashboard").json()["recent_activity"]
    assert [r["id"] for r in rows] == [mine.id]
    assert rows[0]["actor_role"] == "payroll_manager"
    assert "added Devon Park as an employee" in rows[0]["summary"]


def test_cross_tenant_isolation(client, db, as_actor, world):
    co, admin, pm, emp, period = world
    other, other_admin = f.other_company_setup(db)
    other_emp = f.make_employee(db, other, "Zed", "Other", onboarded=False)
    other_period = f.make_pay_period(
        db, other, date(2026, 12, 4), cutoff_at=NOW - timedelta(days=1)
    )
    f.make_run(db, other, state=RunState.SUBMITTED, period=other_period, employees=[other_emp])
    _sheet(db, other, other_emp, other_period, TimesheetStatus.OPEN)
    _log(db, other, other_admin, audit.COMPANY_UPDATED, "company")

    body = client.get("/api/dashboard").json()
    assert body["next_period"]["id"] == str(period.id)
    assert body["current_run"] is None
    assert body["at_risk"] is False
    assert body["timesheets"]["hourly_employees"] == 1
    assert body["not_ready"] == []
    assert all("Other" not in r["summary"] for r in body["recent_activity"])
    assert len(body["recent_activity"]) == 0

    as_actor(other_admin)
    theirs = client.get("/api/dashboard").json()
    assert theirs["company_name"].startswith("Other Co")
    assert theirs["next_period"]["id"] == str(other_period.id)
    assert theirs["at_risk"] is True
    assert [b["employee_name"] for b in theirs["not_ready"]] == ["Zed Other"]
    assert len(theirs["recent_activity"]) == 1
