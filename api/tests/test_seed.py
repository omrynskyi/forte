"""B-09: transactional, repeatable fake scenes and bounded development PDF cleanup.

Database-reset tests use conftest's rollback-only forte_test transaction, never the
local development DB. No test invokes the CLI against the user's development data.
"""

from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from botocore.stub import Stubber
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import clock
from app.adapters.email import ConsoleEmailSender
from app.adapters.storage import MemoryStorage, S3Storage, StorageError, paystub_object_key
from app.config import Settings, get_settings
from app.models import (
    AuditLog,
    BankAccount,
    Base,
    Company,
    Compensation,
    Employee,
    Membership,
    Notification,
    PayPeriod,
    PayrollItem,
    PayrollRun,
    Paystub,
    TimeEntry,
    Timesheet,
    User,
)
from app.models.enums import BankOwnerType, MembershipStatus, Role, RunState, TimesheetStatus
from app.payroll.state_machine import transition
from app.payroll.states import RunAction
from app.seed import scenes
from app.seed.__main__ import main
from app.seed.scenes import cleanup_seed_objects, demo_pay_date, format_summary, seed_scene
from app.services.readiness import readiness
from app.services.timesheets import approved_minutes, open_period
from tests import factories as f

NOW = datetime(2026, 11, 28, 18, tzinfo=UTC)


@pytest.fixture(autouse=True)
def frozen(monkeypatch):
    monkeypatch.setattr(clock, "now", lambda: NOW)


def count(db, model):
    return db.scalar(select(func.count()).select_from(model))


def test_roster_pay_readiness_hours_and_funding(db):
    outbox = ConsoleEmailSender()
    result = seed_scene(db, "demo", email=outbox)
    data = result.data
    assert count(db, User) == count(db, Membership) == 9
    assert count(db, Employee) == count(db, Compensation) == 8
    assert data.company.legal_name == "Larkspur Bakery, Inc."
    assert data.company.ein == "123456789" and data.company.ein_last4 == "6789"
    assert data.company.address_line1 == "1180 Alder Street"
    assert data.company.setup_completed_at == NOW
    expected = {
        "ana": ("salary", 7072000, True),
        "marisol": ("salary", 7280000, True),
        "priya": ("salary", 7800000, True),
        "devon": ("hourly", 2450, True),
        "tomas": ("hourly", 2200, True),
        "jun": ("hourly", 2000, True),
        "rosa": ("hourly", 2100, False),
        "sam": ("salary", 6240000, False),
    }
    for name, (pay_type, amount, ready) in expected.items():
        employee = data.employees[f"{name}@larkspur.example"]
        member = data.members[employee.email]
        compensation = db.scalars(
            select(Compensation).where(Compensation.employee_id == employee.id)
        ).one()
        assert compensation.pay_type.value == pay_type and compensation.amount_cents == amount
        assert readiness(db, employee, clock.today_pacific()).ready is ready
        assert member.status == (MembershipStatus.ACTIVE if ready else MembershipStatus.INVITED)
    assert data.members["isabel@larkspur.example"].role == Role.ADMIN
    assert data.members["isabel@larkspur.example"].employee_id is None
    assert data.members["ana@larkspur.example"].role == Role.PAYROLL_MANAGER
    funding = db.scalars(
        select(BankAccount).where(BankAccount.owner_type == BankOwnerType.COMPANY)
    ).one()
    assert funding.account_last4 == "4410" and funding.routing_number == "110000000"
    assert funding.status.value == "verified"
    expected_sheets = {
        "devon": (4800, TimesheetStatus.APPROVED),
        "tomas": (4320, TimesheetStatus.OPEN),
        "jun": (3840, TimesheetStatus.APPROVED),
    }
    for name, (minutes, status) in expected_sheets.items():
        employee = data.employees[f"{name}@larkspur.example"]
        sheet = db.scalars(
            select(Timesheet).where(
                Timesheet.employee_id == employee.id,
                Timesheet.pay_period_id == data.current_period.id,
            )
        ).one()
        assert sheet.status == status
        total = db.scalar(
            select(func.sum(TimeEntry.minutes)).where(TimeEntry.timesheet_id == sheet.id)
        )
        assert total == minutes
    assert len(outbox.outbox) == 2
    assert {message[0] for message in outbox.outbox} == {
        "rosa@larkspur.example",
        "sam@larkspur.example",
    }
    assert count(db, Notification) == 2


def test_previous_run_unpaid_current_period_open_and_devon_golden_amount(db):
    data = seed_scene(db, "demo").data
    assert data.previous_period.pay_date == data.current_period.pay_date - timedelta(days=14)
    assert data.previous_run.state == RunState.SUBMITTED
    assert count(db, PayrollRun) == 1
    assert count(db, Paystub) == 0
    assert open_period(db, data.company.id, clock.today_pacific()).id == data.current_period.id
    devon = data.employees["devon@larkspur.example"]
    assert approved_minutes(db, devon.id, data.current_period.id) == 4800
    previous_item = db.scalars(
        select(PayrollItem).where(
            PayrollItem.run_id == data.previous_run.id, PayrollItem.employee_id == devon.id
        )
    ).one()
    assert previous_item.gross_cents == 196000
    assert previous_item.net_cents == 147098
    assert (
        db.scalars(select(AuditLog).where(AuditLog.action == "run.transitioned"))
        .one()
        .after["action"]
        == "submit"
    )


@pytest.mark.parametrize("offset", range(7))
def test_relative_dates_work_every_weekday_without_future_hours(db, monkeypatch, offset):
    now = NOW + timedelta(days=offset)
    monkeypatch.setattr(clock, "now", lambda: now)
    data = seed_scene(db, "demo").data
    payday = data.current_period.pay_date
    assert payday.weekday() == 4
    assert now.date() + timedelta(days=3) <= payday < now.date() + timedelta(days=10)
    assert data.current_period.cutoff_at == now + timedelta(hours=3)
    assert data.current_period.end_date == payday - timedelta(days=5)
    assert data.current_period.start_date == payday - timedelta(days=18)
    assert open_period(db, data.company.id, clock.today_pacific()).id == data.current_period.id
    assert count(db, PayPeriod) == 7  # previous plus six future periods
    for sheet in db.scalars(select(Timesheet)):
        period = db.get(PayPeriod, sheet.pay_period_id)
        for entry in db.scalars(select(TimeEntry).where(TimeEntry.timesheet_id == sheet.id)):
            assert period.start_date <= entry.work_date <= period.end_date
            assert entry.work_date <= clock.today_pacific()
            assert 0 < entry.minutes <= 480


def test_payday_formula_uses_pacific_date(db, monkeypatch):
    # UTC Wednesday, still Tuesday in California: using UTC would choose Dec 11.
    now = datetime(2026, 12, 2, 1, tzinfo=UTC)
    monkeypatch.setattr(clock, "now", lambda: now)
    data = seed_scene(db, "demo").data
    assert data.current_period.pay_date == demo_pay_date(date(2026, 12, 1))


def test_seeding_twice_replaces_data_without_duplicates(db):
    first = seed_scene(db, "demo")
    summary = format_summary(first)
    totals = {
        table.name: db.scalar(select(func.count()).select_from(table))
        for table in Base.metadata.sorted_tables
    }
    first_company = first.data.company.id
    second = seed_scene(db, "demo")
    assert second.data.company.id == first_company
    assert summary == format_summary(second)
    assert {
        table.name: db.scalar(select(func.count()).select_from(table))
        for table in Base.metadata.sorted_tables
    } == totals
    assert (
        open_period(db, second.data.company.id, clock.today_pacific()).id
        == second.data.current_period.id
    )


def test_empty_scene_bypasses_audit_delete_trigger_and_preserves_migrations(db):
    seed_scene(db, "demo")
    assert count(db, AuditLog) > 0
    revision = db.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
    result = seed_scene(db, "empty")
    assert result.data is None
    for table in Base.metadata.sorted_tables:
        assert db.scalar(select(func.count()).select_from(table)) == 0
    assert db.execute(text("SELECT version_num FROM alembic_version")).scalar_one() == revision
    assert "schema retained" in format_summary(result)


def test_failed_seed_rolls_back_truncate_and_restores_old_data(db, monkeypatch):
    old = f.make_company(db, "Existing fake company")
    old_id = old.id

    class DownEmail:
        def send(self, *args):
            raise RuntimeError("mail unavailable")

    with pytest.raises(RuntimeError, match="mail unavailable"):
        with Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as nested:
            with nested.begin():
                seed_scene(nested, "demo", email=DownEmail())
    db.expire_all()
    assert count(db, Company) == 1
    assert db.get(Company, old_id).legal_name == "Existing fake company"
    assert count(db, User) == 0


def test_unknown_scene_does_not_reset_data(db):
    f.make_company(db)
    with pytest.raises(ValueError, match="B-10"):
        seed_scene(db, "demo_paid")
    assert count(db, Company) == 1


def test_prod_guard_blocks_service_cli_and_storage_before_access(monkeypatch, capsys):
    prod = get_settings().model_copy(update={"env": "prod"})
    monkeypatch.setattr(scenes, "get_settings", lambda: prod)

    class NoDatabase:
        def __getattr__(self, name):
            raise AssertionError("Production guard touched the database")

    with pytest.raises(RuntimeError, match="production"):
        seed_scene(NoDatabase(), "demo")
    with pytest.raises(RuntimeError, match="production"):
        cleanup_seed_objects(["companies/fake/paystubs/fake.pdf"])
    with pytest.raises(SystemExit) as exc:
        main(["demo"])
    assert exc.value.code == 2
    assert "production" in capsys.readouterr().err


def test_cli_summary_and_transaction_entry_point(db, monkeypatch, capsys):
    @contextmanager
    def transaction():
        with Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as session:
            with session.begin():
                yield session

    monkeypatch.setattr("app.db.SessionLocal", SimpleNamespace(begin=transaction))
    assert main(["demo"]) == 0
    output = capsys.readouterr().out
    assert "Person" in output and "Role" in output and "Email" in output
    for person in scenes.PEOPLE:
        assert f"{person.first} {person.last}" in output
        assert person.email in output
    assert "123456789" not in output and "000123454410" not in output
    assert main(["empty"]) == 0
    assert count(db, Company) == 0


def test_reset_collects_pdf_keys_and_cleanup_removes_only_referenced_objects(db, monkeypatch):
    data = seed_scene(db, "demo").data
    # Create a legitimate paid test record through the state machine; B-09 itself
    # never pays a run. This represents a local PDF from a prior developer session.
    data.previous_period.cutoff_at = NOW + timedelta(hours=3)
    db.flush()
    actor = f.actor_for(db, data.members["isabel@larkspur.example"])
    transition(db, data.previous_run.id, RunAction.APPROVE, actor=actor)
    transition(db, data.previous_run.id, RunAction.START_PROCESSING, actor=None)
    transition(db, data.previous_run.id, RunAction.MARK_PAID, actor=None)
    item = db.scalars(select(PayrollItem).where(PayrollItem.run_id == data.previous_run.id)).first()
    stub = Paystub(
        company_id=data.company.id,
        payroll_item_id=item.id,
        employee_id=item.employee_id,
        run_id=data.previous_run.id,
        pay_date=data.previous_run.pay_date,
        issued_at=NOW,
    )
    db.add(stub)
    db.flush()
    key = paystub_object_key(data.company.id, stub.id)
    stub.pdf_object_key = key
    db.flush()
    store = MemoryStorage()
    store.put_object(key, b"%PDF-v1", "application/pdf")
    store.put_object(key, b"%PDF-v2", "application/pdf")
    store.put_object("unrelated.pdf", b"keep", "application/pdf")
    result = seed_scene(db, "empty")
    assert result.old_pdf_keys == [key]
    monkeypatch.setattr(scenes, "get_storage", lambda: store)
    cleanup_seed_objects(result.old_pdf_keys)
    assert key not in store.objects
    assert store.get_object("unrelated.pdf") == b"keep"
    cleanup_seed_objects(result.old_pdf_keys)  # Idempotent after partial/retried cleanup.


def test_memory_cleanup_refuses_prod(monkeypatch):
    store = MemoryStorage()
    store.put_object("keep.pdf", b"keep", "application/pdf")
    monkeypatch.setattr("app.adapters.storage.get_settings", lambda: SimpleNamespace(is_prod=True))
    with pytest.raises(StorageError, match="production"):
        store.reset_seed_objects(["keep.pdf"])
    assert store.get_object("keep.pdf") == b"keep"


def test_s3_cleanup_purges_exact_key_versions_and_delete_markers():
    settings = Settings(storage_backend="s3")
    store = S3Storage(settings)
    key = "companies/fake/paystubs/one.pdf"
    versions = [{"Key": key, "VersionId": "v1"}, {"Key": key, "VersionId": "v2"}]
    marker = {"Key": key, "VersionId": "deleted"}
    with Stubber(store._client) as stubber:
        stubber.add_response(
            "list_object_versions",
            {
                "IsTruncated": False,
                "Versions": versions + [{"Key": key + ".other", "VersionId": "keep"}],
                "DeleteMarkers": [marker],
            },
            {"Bucket": settings.s3_bucket, "Prefix": key},
        )
        stubber.add_response(
            "delete_objects",
            {"Deleted": versions + [marker]},
            {"Bucket": settings.s3_bucket, "Delete": {"Objects": versions + [marker]}},
        )
        store.reset_seed_objects([key, key])
        stubber.assert_no_pending_responses()


def test_s3_cleanup_refuses_prod_without_network():
    settings = Settings(storage_backend="s3").model_copy(update={"env": "prod"})
    store = S3Storage(settings)
    with Stubber(store._client):
        with pytest.raises(StorageError, match="production"):
            store.reset_seed_objects(["companies/fake/paystubs/one.pdf"])


def test_cli_distinguishes_post_commit_storage_failure(db, monkeypatch, capsys):
    f.make_company(db)

    @contextmanager
    def transaction():
        with Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as session:
            with session.begin():
                yield session

    def fail_cleanup(keys):
        raise StorageError("unavailable")

    monkeypatch.setattr("app.db.SessionLocal", SimpleNamespace(begin=transaction))
    monkeypatch.setattr("app.seed.__main__.cleanup_seed_objects", fail_cleanup)
    assert main(["empty"]) == 1
    assert count(db, Company) == 0
    assert "Scene committed" in capsys.readouterr().err
