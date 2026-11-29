"""A-13: paystub PDFs rendered once at PAID, stored, never regenerated; presigned download (D16,
PAY-3, TERM-2). Storage is MemoryStorage (keeps every version, like the versioned bucket). The MinIO
round trip runs only when a local MinIO is reachable (`make up`); CI skips it."""

import hashlib
import json
import os
import uuid
from datetime import UTC, datetime
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters import get_storage
from app.adapters.payments import SIGNATURE_HEADER, sign
from app.adapters.storage import (
    MemoryStorage,
    S3Storage,
    StorageError,
    StoredObject,
    paystub_object_key,
)
from app.config import Settings, get_settings
from app.main import app
from app.models import PayrollItem, PayrollRun, Paystub
from app.models.enums import MembershipStatus, Role, RunState, RunType
from app.paystubs import pdf_store, templates
from app.paystubs.detail import build_paystub_detail
from app.paystubs.pdf import render_paystub_pdf
from app.paystubs.pdf_store import get_pdf_session_factory, store_missing_pdfs, store_pdfs_for_run
from tests import factories as f


@pytest.fixture
def pdf_sessions(db: Session):
    """The store's 'own session' joins the test transaction (rolled back after the test)."""

    def factory() -> Session:
        db.flush()
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    app.dependency_overrides[get_pdf_session_factory] = lambda: factory
    yield factory
    app.dependency_overrides.pop(get_pdf_session_factory, None)


class FailingStorage(MemoryStorage):
    """Storage that is down for the first `failures` puts, then works."""

    def __init__(self, failures: int = 10**6) -> None:
        super().__init__()
        self.failures = failures

    def put_object(self, key: str, data: bytes, content_type: str) -> StoredObject:
        if self.failures > 0:
            self.failures -= 1
            raise StorageError("connection refused")
        return super().put_object(key, data, content_type)


def pay(client, run: PayrollRun):
    """Deliver a signed payout.paid webhook for a PROCESSING run (the only path to PAID)."""
    body = json.dumps(
        {
            "event_id": f"evt_{uuid.uuid4().hex}",
            "type": "payout.paid",
            "payout_id": f"po_{uuid.uuid4().hex[:12]}",
            "idempotency_key": str(run.idempotency_key),
            "run_id": str(run.id),
        }
    ).encode()
    sig = sign(get_settings().payments_webhook_secret, body)
    return client.post("/api/webhooks/payments", content=body, headers={SIGNATURE_HEADER: sig})


def employee_with_login(db, company, first_name: str = "Devon"):
    emp = f.make_employee(db, company, first_name)
    return emp, f.make_member(db, company, Role.EMPLOYEE, employee=emp)


def stubs_of(db: Session, run: PayrollRun) -> list[Paystub]:
    db.expire_all()
    return list(db.scalars(select(Paystub).where(Paystub.run_id == run.id)).all())


def item_of(db: Session, run: PayrollRun, emp) -> PayrollItem:
    return db.scalars(
        select(PayrollItem).where(PayrollItem.run_id == run.id, PayrollItem.employee_id == emp.id)
    ).one()


@pytest.fixture
def paid(client, db, storage, pdf_sessions):
    """A company with two employees whose regular run was just PAID through the webhook."""
    company = f.make_company(db)
    devon, devon_login = employee_with_login(db, company, "Devon")
    jun, jun_login = employee_with_login(db, company, "Jun")
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[devon, jun])
    response = pay(client, run)
    assert response.status_code == 200, response.text
    assert response.json() == {"status": "processed"}
    return company, run, (devon, devon_login), (jun, jun_login)


# --- store once, never regenerate ----------------------------------------------------------


def test_paid_run_stores_one_pdf_per_paystub(db, storage, paid):
    company, run, *_ = paid
    stubs = stubs_of(db, run)
    assert len(stubs) == 2
    assert len(storage.objects) == 2
    for stub in stubs:
        assert stub.pdf_object_key == paystub_object_key(company.id, stub.id)
        versions = storage.objects[stub.pdf_object_key]
        assert len(versions) == 1
        data, content_type = versions[0]
        assert content_type == "application/pdf"
        assert data.startswith(b"%PDF")
        assert stub.pdf_sha256 == hashlib.sha256(data).hexdigest()
        assert stub.pdf_version_id == "v1"
        assert stub.pdf_rendered_at is not None


def test_storing_again_adds_no_new_version(db, storage, paid, pdf_sessions):
    _, run, *_ = paid
    before = {stub.id: stub.pdf_sha256 for stub in stubs_of(db, run)}

    again = store_pdfs_for_run(run.id, session_factory=pdf_sessions, storage=storage)
    backfill = store_missing_pdfs(session_factory=pdf_sessions, storage=storage)

    assert again.stored == [] and again.failed == []
    assert backfill.stored == [] and backfill.failed == []
    assert all(len(versions) == 1 for versions in storage.objects.values())
    assert {stub.id: stub.pdf_sha256 for stub in stubs_of(db, run)} == before


def test_template_change_does_not_change_stored_pdf(db, storage, paid, pdf_sessions, monkeypatch):
    _, run, (devon, _), _ = paid
    stub = next(s for s in stubs_of(db, run) if s.employee_id == devon.id)
    stored_sha = stub.pdf_sha256

    monkeypatch.setattr(templates, "hourly_headline", lambda *a: "A brand new headline.")
    fresh = render_paystub_pdf(build_paystub_detail(db, item_of(db, run, devon)))
    assert hashlib.sha256(fresh).hexdigest() != stored_sha  # the template change is real

    store_pdfs_for_run(run.id, session_factory=pdf_sessions, storage=storage)
    store_missing_pdfs(session_factory=pdf_sessions, storage=storage)

    assert len(storage.objects[stub.pdf_object_key]) == 1
    assert hashlib.sha256(storage.get_object(stub.pdf_object_key)).hexdigest() == stored_sha
    assert next(s for s in stubs_of(db, run) if s.id == stub.id).pdf_sha256 == stored_sha


# --- storage failure never undoes PAID -----------------------------------------------------


def test_storage_failure_keeps_paid_and_backfill_cli_stores_it(
    client, db, pdf_sessions, monkeypatch
):
    down = FailingStorage()
    app.dependency_overrides[get_storage] = lambda: down
    company = f.make_company(db)
    emp, _ = employee_with_login(db, company)
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[emp])

    response = pay(client, run)

    assert response.status_code == 200, response.text
    assert response.json() == {"status": "processed"}
    db.expire_all()
    assert db.get(PayrollRun, run.id).state == RunState.PAID
    [stub] = stubs_of(db, run)
    assert stub.pdf_object_key is None and stub.pdf_sha256 is None
    assert down.objects == {}

    # `make paystub-pdfs` once storage is back: stores the missing PDF exactly once.
    healthy = MemoryStorage()
    monkeypatch.setattr(pdf_store, "SessionLocal", pdf_sessions)
    monkeypatch.setattr(pdf_store, "get_storage", lambda: healthy)
    assert pdf_store.main([]) == 0
    [stub] = stubs_of(db, run)
    assert stub.pdf_object_key == paystub_object_key(company.id, stub.id)
    assert stub.pdf_sha256 == hashlib.sha256(healthy.get_object(stub.pdf_object_key)).hexdigest()

    assert pdf_store.main([]) == 0  # second run: nothing missing, nothing re-rendered
    assert len(healthy.objects[stub.pdf_object_key]) == 1


def test_one_failed_stub_does_not_block_the_others(db, pdf_sessions, client):
    flaky = FailingStorage(failures=1)
    app.dependency_overrides[get_storage] = lambda: flaky
    company = f.make_company(db)
    a, _ = employee_with_login(db, company, "Devon")
    b, _ = employee_with_login(db, company, "Jun")
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[a, b])

    assert pay(client, run).status_code == 200

    keys = [s.pdf_object_key for s in stubs_of(db, run)]
    assert sorted(k is None for k in keys) == [False, True]
    result = store_pdfs_for_run(run.id, session_factory=pdf_sessions, storage=flaky)
    assert len(result.stored) == 1 and result.failed == []
    assert all(s.pdf_object_key for s in stubs_of(db, run))
    assert all(len(v) == 1 for v in flaky.objects.values())


def test_cli_reports_failure_with_exit_code(db, client, pdf_sessions, monkeypatch):
    app.dependency_overrides[get_storage] = lambda: FailingStorage()
    company = f.make_company(db)
    emp, _ = employee_with_login(db, company)
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[emp])
    assert pay(client, run).status_code == 200

    monkeypatch.setattr(pdf_store, "SessionLocal", pdf_sessions)
    monkeypatch.setattr(pdf_store, "get_storage", lambda: FailingStorage())
    assert pdf_store.main([]) == 1
    assert stubs_of(db, run)[0].pdf_object_key is None


# --- download: authorization first ---------------------------------------------------------


def test_owner_gets_link_and_file(client, db, storage, paid, as_actor):
    _, run, (devon, devon_login), _ = paid
    item = item_of(db, run, devon)
    stub = next(s for s in stubs_of(db, run) if s.employee_id == devon.id)
    as_actor(devon_login)

    link = client.get(f"/api/me/paystubs/{item.id}/pdf")
    assert link.status_code == 200, link.text
    body = link.json()
    assert body["filename"] == f"Forte-paystub-{run.pay_date.isoformat()}.pdf"
    assert body["url"].startswith("memory://")

    file = client.get(f"/api/me/paystubs/{item.id}/pdf/file")
    assert file.status_code == 200
    assert file.headers["content-type"] == "application/pdf"
    assert file.headers["content-disposition"] == (
        f'attachment; filename="Forte-paystub-{run.pay_date.isoformat()}.pdf"'
    )
    assert file.content == storage.get_object(stub.pdf_object_key)


def test_link_is_signed_for_public_endpoint_and_expires_in_60s(client, db, paid, as_actor):
    _, run, (devon, devon_login), _ = paid
    item = item_of(db, run, devon)
    signer = S3Storage(
        Settings(
            s3_endpoint="http://minio:9000",
            s3_public_endpoint="http://localhost:9100",
            storage_backend="s3",
        )
    )
    app.dependency_overrides[get_storage] = lambda: signer
    as_actor(devon_login)

    response = client.get(f"/api/me/paystubs/{item.id}/pdf")

    assert response.status_code == 200, response.text
    body = response.json()
    url = urlparse(body["url"])
    query = parse_qs(url.query)
    assert url.netloc == "localhost:9100"
    assert "minio" not in body["url"]
    assert query["X-Amz-Expires"] == ["60"]
    assert query["response-content-disposition"] == [
        f'attachment; filename="Forte-paystub-{run.pay_date.isoformat()}.pdf"'
    ]
    remaining = (datetime.fromisoformat(body["expires_at"]) - datetime.now(UTC)).total_seconds()
    assert 50 < remaining <= 60


def test_other_employee_and_other_company_get_404(client, db, paid, as_actor):
    _, run, (devon, _), (_, jun_login) = paid
    item = item_of(db, run, devon)
    other_company, _ = f.other_company_setup(db)
    _, outsider = employee_with_login(db, other_company)

    for who in (jun_login, outsider):
        as_actor(who)
        for path in ("pdf", "pdf/file"):
            response = client.get(f"/api/me/paystubs/{item.id}/{path}")
            assert response.status_code == 404, (who, path, response.text)
    as_actor(jun_login)
    assert client.get(f"/api/me/paystubs/{uuid.uuid4()}/pdf").status_code == 404


def test_member_without_employee_record_is_refused(client, db, paid, as_actor):
    company, run, (devon, _), _ = paid
    admin = f.make_member(db, company, Role.ADMIN)
    as_actor(admin)
    assert client.get(f"/api/me/paystubs/{item_of(db, run, devon).id}/pdf").status_code == 403


def test_former_employee_can_download_final_paystub(client, db, storage, pdf_sessions, as_actor):
    company = f.make_company(db)
    emp, login = employee_with_login(db, company)
    run = f.make_run(
        db, company, state=RunState.PROCESSING, run_type=RunType.FINAL, employees=[emp]
    )
    assert pay(client, run).status_code == 200
    db.refresh(login)
    assert login.status == MembershipStatus.FORMER
    as_actor(login)
    item = item_of(db, run, emp)

    assert client.get(f"/api/me/paystubs/{item.id}/pdf").status_code == 200
    file = client.get(f"/api/me/paystubs/{item.id}/pdf/file")
    assert file.status_code == 200 and file.content.startswith(b"%PDF")


def test_preview_is_409_not_ready(client, db, as_actor):
    company = f.make_company(db)
    emp, login = employee_with_login(db, company)
    run = f.make_run(db, company, state=RunState.APPROVED, employees=[emp])
    as_actor(login)
    for path in ("pdf", "pdf/file"):
        response = client.get(f"/api/me/paystubs/{item_of(db, run, emp).id}/{path}")
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "pdf_not_ready"


def test_paid_but_not_yet_stored_is_409(client, db, pdf_sessions, as_actor):
    app.dependency_overrides[get_storage] = lambda: FailingStorage()
    company = f.make_company(db)
    emp, login = employee_with_login(db, company)
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[emp])
    assert pay(client, run).status_code == 200
    as_actor(login)
    response = client.get(f"/api/me/paystubs/{item_of(db, run, emp).id}/pdf")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "pdf_not_ready"


def test_storage_down_on_download_is_503(client, db, paid, as_actor):
    _, run, (devon, devon_login), _ = paid
    app.dependency_overrides[get_storage] = lambda: MemoryStorage()  # object not there
    as_actor(devon_login)
    item = item_of(db, run, devon)
    for path in ("pdf", "pdf/file"):
        response = client.get(f"/api/me/paystubs/{item.id}/{path}")
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "storage_unavailable"


# --- optional: real MinIO ------------------------------------------------------------------


def _minio_up() -> bool:
    try:
        return httpx.get("http://localhost:9100/minio/health/live", timeout=1).status_code == 200
    except httpx.HTTPError:
        return False


@pytest.mark.skipif(os.environ.get("CI") == "true" or not _minio_up(), reason="needs local MinIO")
def test_minio_store_once_and_presigned_download(client, db, pdf_sessions, as_actor):
    minio = S3Storage(Settings(storage_backend="s3"))
    app.dependency_overrides[get_storage] = lambda: minio
    company = f.make_company(db)
    emp, login = employee_with_login(db, company)
    run = f.make_run(db, company, state=RunState.PROCESSING, employees=[emp])
    assert pay(client, run).status_code == 200
    [stub] = stubs_of(db, run)
    try:
        assert stub.pdf_object_key and stub.pdf_version_id, "bucket versioning must be on"
        assert store_pdfs_for_run(run.id, session_factory=pdf_sessions, storage=minio).stored == []

        as_actor(login)
        link = client.get(f"/api/me/paystubs/{item_of(db, run, emp).id}/pdf").json()
        r = httpx.get(link["url"], timeout=5)
        assert r.status_code == 200
        assert hashlib.sha256(r.content).hexdigest() == stub.pdf_sha256
        assert link["filename"] in r.headers["content-disposition"]
    finally:
        if stub.pdf_object_key:
            minio.reset_seed_objects([stub.pdf_object_key])  # fake test data only
