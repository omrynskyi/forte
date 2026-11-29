"""B-09/B-10: repeatable scenes, real paid history/PDFs and bounded dev cleanup.

Database-reset tests use conftest's rollback-only forte_test transaction, never the
local development DB. No test invokes the CLI against the user's development data.
"""

from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from time import perf_counter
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
    MockPayout,
    Notification,
    PayPeriod,
    PayrollItem,
    PayrollRun,
    Paystub,
    TimeEntry,
    Timesheet,
    User,
    WebhookEvent,
)
from app.models.enums import BankOwnerType, MembershipStatus, Role, RunState, TimesheetStatus
from app.seed import history, scenes
from app.seed.__main__ import main
from app.seed.history import store_seed_pdfs
from app.seed.scenes import cleanup_seed_objects, demo_pay_date, format_summary, seed_scene
from app.services.pay_periods import calculate_cutoff
from app.services.readiness import readiness
from app.services.timesheets import approved_minutes, open_period
from tests import factories as f

NOW = datetime(2026, 11, 28, 18, tzinfo=UTC)


@pytest.fixture(autouse=True)
def frozen(monkeypatch, request):
    monkeypatch.setattr(clock, "now", lambda: NOW)

    # CLI PDF work must join the rollback-only test DB, never open a real dev session.
    def sessions():
        db = request.getfixturevalue("db")
        db.flush()
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    monkeypatch.setattr("app.paystubs.pdf_store.SessionLocal", sessions)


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


def test_previous_run_paid_current_period_open_and_devon_golden_amount(db):
    data = seed_scene(db, "demo").data
    assert data.previous_period.pay_date == data.current_period.pay_date - timedelta(days=14)
    assert data.previous_run.state == RunState.PAID
    assert data.previous_period.cutoff_at == calculate_cutoff(data.previous_period.pay_date, 2)
    assert count(db, PayrollRun) == 1
    assert count(db, Paystub) == 6
    assert count(db, MockPayout) == count(db, WebhookEvent) == 1
    assert data.previous_run.submitted_by_membership_id == data.members["ana@larkspur.example"].id
    assert data.previous_run.approved_by_membership_id == data.members["isabel@larkspur.example"].id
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
    assert {
        entry.after["action"]
        for entry in db.scalars(select(AuditLog).where(AuditLog.action == "run.transitioned"))
    } == {"submit", "approve", "start_processing", "mark_paid"}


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
    with pytest.raises(ValueError, match="Choose"):
        seed_scene(db, "unknown")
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
    stub = db.scalars(select(Paystub).where(Paystub.run_id == data.previous_run.id)).first()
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


@pytest.mark.parametrize("scene,expected_stubs", [("demo", 6), ("demo_paid", 14)])
def test_paid_scenes_totals_pdf_integrity_and_repeated_reset(db, storage, scene, expected_stubs):
    import hashlib

    from app.payroll.builder import employee_taxes_cents, employer_taxes_cents

    def sessions():
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    previous_keys = set()
    for _attempt in range(2):
        started = perf_counter()
        result = seed_scene(db, scene)
        assert set(result.old_pdf_keys) == previous_keys
        storage.reset_seed_objects(result.old_pdf_keys)
        assert store_seed_pdfs(result, session_factory=sessions, storage=storage) == expected_stubs
        db.expire_all()
        assert perf_counter() - started < 10
        assert count(db, PayrollRun) == (1 if scene == "demo" else 2)
        assert count(db, Paystub) == expected_stubs
        for run in db.scalars(select(PayrollRun)):
            assert run.state == RunState.PAID
            items = list(db.scalars(select(PayrollItem).where(PayrollItem.run_id == run.id)))
            assert run.total_gross_cents == sum(i.gross_cents for i in items)
            assert run.total_net_cents == sum(i.net_cents for i in items)
            assert run.total_deductions_cents == sum(i.deductions_cents for i in items)
            assert run.total_company_cost_cents == sum(i.employer_cost_cents for i in items)
            assert run.total_employee_taxes_cents == sum(employee_taxes_cents(i) for i in items)
            assert run.total_employer_taxes_cents == sum(employer_taxes_cents(i) for i in items)
            payout = db.scalars(select(MockPayout).where(MockPayout.run_id == run.id)).one()
            assert payout.status.value == "paid" and payout.amount_cents == run.total_net_cents
            assert payout.provider_payout_id == run.provider_payout_id
            assert payout.callback_sent_at == NOW
        previous_keys = set()
        for stub in db.scalars(select(Paystub)):
            assert stub.pdf_object_key and stub.pdf_version_id and stub.pdf_rendered_at == NOW
            pdf = storage.get_object(stub.pdf_object_key)
            assert pdf.startswith(b"%PDF-")
            assert hashlib.sha256(pdf).hexdigest() == stub.pdf_sha256
            previous_keys.add(stub.pdf_object_key)
        assert set(storage.objects) == previous_keys
        assert store_seed_pdfs(result, session_factory=sessions, storage=storage) == 0
        assert all(len(versions) == 1 for versions in storage.objects.values())


def test_tomas_previous_stub_is_short_six_and_half_hours(db):
    data = seed_scene(db, "demo").data
    tomas = data.employees["tomas@larkspur.example"]
    item = db.scalars(
        select(PayrollItem).where(
            PayrollItem.run_id == data.previous_run.id, PayrollItem.employee_id == tomas.id
        )
    ).one()
    assert item.minutes == 80 * 60 - 390
    assert item.gross_cents == 161700
    assert db.scalars(select(Paystub).where(Paystub.payroll_item_id == item.id)).one()
    sheets = list(
        db.scalars(select(Timesheet).where(Timesheet.pay_period_id == data.previous_period.id))
    )
    assert len(sheets) == 3 and all(s.status == TimesheetStatus.LOCKED for s in sheets)


def test_recovery_has_rosa_pdf_and_preserves_previous_history(db, client, as_actor, storage):
    result = seed_scene(db, "demo_paid")
    assert store_seed_pdfs(result, storage=storage) == 14
    data = result.data
    assert data.current_run.state == RunState.PAID
    assert data.current_period.cutoff_at == NOW + timedelta(hours=3)
    assert data.previous_period.cutoff_at == calculate_cutoff(data.previous_period.pay_date, 2)
    assert "recovery at Act 6" in format_summary(result)
    for name in ("rosa", "sam"):
        employee = data.employees[f"{name}@larkspur.example"]
        assert data.members[employee.email].status == MembershipStatus.ACTIVE
        assert readiness(db, employee, clock.today_pacific()).ready
        item = db.scalars(
            select(PayrollItem).where(
                PayrollItem.run_id == data.current_run.id, PayrollItem.employee_id == employee.id
            )
        ).one()
        if name == "rosa":
            assert item.minutes == 3 * 8 * 60 and item.gross_cents == 50400
            as_actor(data.members[employee.email])
            response = client.get(f"/api/me/paystubs/{item.id}/pdf/file")
            assert response.status_code == 200 and response.content.startswith(b"%PDF-")
    for sheet in db.scalars(select(Timesheet)):
        assert sheet.status == TimesheetStatus.LOCKED


def test_historical_exception_restores_cutoff_when_real_approval_rejects(db):
    from app.errors import Conflict

    data = scenes.build_demo(db)
    original = data.previous_period.cutoff_at
    ana = replace(f.actor_for(db, data.members["ana@larkspur.example"]), role=Role.ADMIN)
    with pytest.raises(Conflict) as exc:
        history.pay_seed_run(db, data.previous_run, data.previous_period, ana)
    assert exc.value.code == "separation_of_duties"
    assert data.previous_period.cutoff_at == original
    assert data.previous_run.state == RunState.SUBMITTED
    db.flush()
    db.refresh(data.previous_period)
    assert data.previous_period.cutoff_at == original


def test_payment_failure_rolls_back_entire_seed_including_provider_commits(db, monkeypatch):
    old = f.make_company(db, "Keep on failure")
    old_id = old.id

    def fail_event(*args):
        raise RuntimeError("test paid handler failure")

    monkeypatch.setattr(history, "apply_payout_event", fail_event)
    with pytest.raises(RuntimeError, match="paid handler failure"):
        with Session(bind=db.connection(), join_transaction_mode="create_savepoint") as session:
            with session.begin():
                seed_scene(session, "demo")
    db.expire_all()
    assert db.get(Company, old_id).legal_name == "Keep on failure"
    assert count(db, Company) == 1
    assert count(db, MockPayout) == count(db, Paystub) == count(db, WebhookEvent) == 0


@pytest.mark.parametrize("scene,expected", [("demo", 6), ("demo_paid", 14)])
def test_cli_stores_pdfs_after_paid_commit(db, monkeypatch, capsys, scene, expected):
    committed = False

    @contextmanager
    def transaction():
        nonlocal committed
        with Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as session:
            with session.begin():
                yield session
        committed = True

    original = store_seed_pdfs

    def store(result):
        assert committed
        return original(result)

    monkeypatch.setattr("app.db.SessionLocal", SimpleNamespace(begin=transaction))
    monkeypatch.setattr("app.seed.__main__.store_seed_pdfs", store)
    assert main([scene]) == 0
    db.expire_all()
    assert count(db, Paystub) == expected
    assert all(stub.pdf_object_key for stub in db.scalars(select(Paystub)))
    assert f"Stored {expected} paystub PDF(s)." in capsys.readouterr().out


def test_pdf_failure_retains_paid_and_can_backfill(db, monkeypatch, capsys):
    from app.paystubs.pdf_store import store_missing_pdfs

    @contextmanager
    def transaction():
        with Session(
            bind=db.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as session:
            with session.begin():
                yield session

    class DownStorage(MemoryStorage):
        def put_object(self, *args):
            raise StorageError("storage unavailable")

    monkeypatch.setattr("app.db.SessionLocal", SimpleNamespace(begin=transaction))
    monkeypatch.setattr("app.paystubs.pdf_store.get_storage", lambda: DownStorage())
    assert main(["demo"]) == 1
    db.expire_all()
    assert count(db, Paystub) == 6
    assert db.scalars(select(PayrollRun)).one().state == RunState.PAID
    assert all(stub.pdf_object_key is None for stub in db.scalars(select(Paystub)))
    assert "Paid runs are retained" in capsys.readouterr().err
    recovered = store_missing_pdfs(storage=MemoryStorage())
    assert len(recovered.stored) == 6 and not recovered.failed


def test_history_entry_points_refuse_production_without_access(monkeypatch):
    monkeypatch.setattr(scenes, "get_settings", lambda: SimpleNamespace(is_prod=True))
    with pytest.raises(RuntimeError, match="production"):
        history.pay_seed_run(None, None, None, None)
    with pytest.raises(RuntimeError, match="production"):
        history.prepare_recovery_people(None, None)
    with pytest.raises(RuntimeError, match="production"):
        history.store_seed_pdfs(None)


@pytest.mark.parametrize("scene,expected", [("demo", 6), ("demo_paid", 14)])
def test_scene_real_minio_pdfs_and_elapsed_time_when_available(db, scene, expected):
    import os

    import httpx

    if os.environ.get("CI") == "true":
        pytest.skip("Local MinIO check")
    try:
        up = httpx.get("http://localhost:9100/minio/health/live", timeout=1).status_code == 200
    except httpx.HTTPError:
        up = False
    if not up:
        pytest.skip("Needs local MinIO")
    storage = S3Storage(Settings(storage_backend="s3"))

    def sessions():
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    started = perf_counter()
    result = seed_scene(db, scene)
    stubs = list(db.scalars(select(Paystub)))
    keys = [paystub_object_key(s.company_id, s.id) for s in stubs]
    try:
        assert store_seed_pdfs(result, session_factory=sessions, storage=storage) == expected
        elapsed = perf_counter() - started
        assert elapsed < 10
        db.expire_all()
        for stub in stubs:
            assert stub.pdf_object_key and stub.pdf_version_id
            assert storage.get_object(stub.pdf_object_key).startswith(b"%PDF-")
    finally:
        storage.reset_seed_objects(keys)  # only random paystub ids from this test
