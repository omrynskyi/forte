"""A-05: mock payments, signed webhook, approved -> processing -> paid/failed, retry (D8, NFR-3)."""

import json
import uuid
from datetime import date

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters import get_payments_provider
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.payments import (
    SIGNATURE_HEADER,
    PaymentsProviderError,
    PayoutLine,
    PayoutReceipt,
    PayoutRequest,
    sign,
)
from app.config import get_settings
from app.main import app
from app.models import AuditLog, Membership, MockPayout, Paystub, WebhookEvent
from app.models.enums import MembershipStatus, PayoutStatus, Role, RunState, RunType
from tests import factories as f


class Outbox:
    """Collects the mock's signed webhooks so the test can deliver them through the TestClient."""

    def __init__(self) -> None:
        self.sent: list[tuple[bytes, str]] = []

    def __call__(self, body: bytes, signature: str) -> None:
        self.sent.append((body, signature))

    def deliver(self, client, index: int = -1):
        body, sig = self.sent[index]
        return client.post(
            "/api/webhooks/payments",
            content=body,
            headers={SIGNATURE_HEADER: sig, "Content-Type": "application/json"},
        )


@pytest.fixture
def webhooks() -> Outbox:
    return Outbox()


@pytest.fixture
def provider(db: Session, webhooks: Outbox):
    """The real mock, but its 'own session' joins the test transaction (rolled back afterwards)."""

    def session_factory() -> Session:
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    mock = MockPaymentsProvider(session_factory=session_factory, dispatch=webhooks, delay_seconds=0)
    app.dependency_overrides[get_payments_provider] = lambda: mock
    yield mock
    app.dependency_overrides.pop(get_payments_provider, None)


@pytest.fixture
def setup(db, as_actor):
    company = f.make_company(db)
    employee = f.make_employee(db, company)
    manager = f.make_member(db, company, Role.PAYROLL_MANAGER)
    admin = f.make_member(db, company, Role.ADMIN, email="admin@larkspur.example")
    run = f.make_run(
        db, company, state=RunState.SUBMITTED, employees=[employee], submitted_by=manager
    )
    as_actor(admin)
    return company, employee, manager, admin, run


def payouts_for(db: Session, key: uuid.UUID) -> int:
    return db.scalar(select(func.count()).where(MockPayout.idempotency_key == key))


def transitions(db: Session, run_id: uuid.UUID) -> list[str]:
    rows = db.scalars(
        select(AuditLog)
        .where(AuditLog.entity_id == str(run_id), AuditLog.action == "run.transitioned")
        .order_by(AuditLog.id)
    )
    return [row.after["action"] for row in rows]


def signed_post(client, payload: dict, secret: str | None = None):
    body = json.dumps(payload).encode()
    sig = sign(secret or get_settings().payments_webhook_secret, body)
    return client.post("/api/webhooks/payments", content=body, headers={SIGNATURE_HEADER: sig})


# --- happy path ----------------------------------------------------------------------------


def test_approve_processing_webhook_paid(client, db, setup, provider, webhooks):
    company, employee, manager, admin, run = setup
    response = client.post(f"/api/runs/{run.id}/approve", json={})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "processing"
    db.refresh(run)
    assert run.state == RunState.PROCESSING
    assert run.provider_payout_id and run.provider_payout_id.startswith("po_")

    payout = db.scalar(select(MockPayout).where(MockPayout.idempotency_key == run.idempotency_key))
    assert payout.amount_cents == 196_000  # make_item: one no-tax item, net = gross
    assert payout.status == PayoutStatus.PAID
    assert payout.callback_sent_at is not None

    assert len(webhooks.sent) == 1
    event = json.loads(webhooks.sent[0][0])
    assert event["type"] == "payout.paid"
    assert event["run_id"] == str(run.id)
    assert event["idempotency_key"] == str(run.idempotency_key)
    assert event["payout_id"] == run.provider_payout_id

    delivered = webhooks.deliver(client)
    assert delivered.status_code == 200, delivered.text
    assert delivered.json() == {"status": "processed"}

    db.refresh(run)
    assert run.state == RunState.PAID
    assert run.paid_at is not None
    stubs = db.scalars(select(Paystub).where(Paystub.run_id == run.id)).all()
    assert len(stubs) == 1
    assert stubs[0].employee_id == employee.id
    assert stubs[0].pay_date == run.pay_date
    assert stubs[0].issued_at is not None
    assert stubs[0].pdf_object_key is None  # A-13
    assert transitions(db, run.id) == ["approve", "start_processing", "mark_paid"]
    system_rows = db.scalars(
        select(AuditLog).where(
            AuditLog.entity_id == str(run.id), AuditLog.actor_membership_id.is_(None)
        )
    ).all()
    assert len(system_rows) == 2  # start_processing + mark_paid are system actions

    evt = db.scalar(select(WebhookEvent).where(WebhookEvent.event_id == event["event_id"]))
    assert evt.processed_at is not None


# --- webhook security + replay -------------------------------------------------------------


def test_bad_or_missing_signature_401(client, db, setup, provider, webhooks):
    _, _, _, _, run = setup
    client.post(f"/api/runs/{run.id}/approve", json={})
    body, _ = webhooks.sent[0]
    missing = client.post("/api/webhooks/payments", content=body)
    assert missing.status_code == 401
    assert missing.json()["detail"]["code"] == "bad_signature"
    bad = client.post(
        "/api/webhooks/payments", content=body, headers={SIGNATURE_HEADER: sign("wrong", body)}
    )
    assert bad.status_code == 401
    tampered = body.replace(b"payout.paid", b"payout.failed")
    assert (
        client.post(
            "/api/webhooks/payments",
            content=tampered,
            headers={SIGNATURE_HEADER: webhooks.sent[0][1]},
        ).status_code
        == 401
    )
    db.refresh(run)
    assert run.state == RunState.PROCESSING
    assert db.scalar(select(func.count()).select_from(WebhookEvent)) == 0


def test_same_event_twice_is_a_noop(client, db, setup, provider, webhooks):
    _, _, _, _, run = setup
    client.post(f"/api/runs/{run.id}/approve", json={})
    assert webhooks.deliver(client).json() == {"status": "processed"}
    again = webhooks.deliver(client)
    assert again.status_code == 200
    assert again.json() == {"status": "duplicate"}
    assert db.scalar(select(func.count()).where(Paystub.run_id == run.id)) == 1
    assert transitions(db, run.id) == ["approve", "start_processing", "mark_paid"]


def test_event_must_match_run_id_and_key(client, db, setup, provider, webhooks):
    _, _, _, _, run = setup
    client.post(f"/api/runs/{run.id}/approve", json={})
    event = json.loads(webhooks.sent[0][0])
    event["event_id"] = "evt_wrong_key"
    event["idempotency_key"] = str(uuid.uuid4())
    response = signed_post(client, event)
    assert response.status_code == 404
    db.refresh(run)
    assert run.state == RunState.PROCESSING


def test_invalid_payload_422(client, setup):
    response = signed_post(client, {"event_id": "evt_x", "type": "payout.refunded"})
    assert response.status_code == 422


# --- failure + retry: the double-payment metric --------------------------------------------


def test_submit_payout_twice_one_row(db, provider, setup):
    _, employee, _, _, run = setup
    request = PayoutRequest(
        run_id=run.id,
        company_id=run.company_id,
        idempotency_key=run.idempotency_key,
        pay_date=date(2026, 12, 11),
        total_net_cents=196_000,
        lines=[PayoutLine(employee_id=employee.id, bank_account_id=None, net_cents=196_000)],
    )
    provider.delay_seconds = 60  # keep the first payout pending: no callback during the test
    provider._schedule = lambda *a, **k: None  # type: ignore[method-assign]
    first = provider.submit_payout(request)
    second = provider.submit_payout(request)
    assert first == second
    assert first.status == "pending"
    assert payouts_for(db, run.idempotency_key) == 1


def test_failed_then_retry_same_key_ends_paid(client, db, setup, provider, webhooks):
    _, _, _, admin, run = setup
    provider.outcome = "failed"
    assert client.post(f"/api/runs/{run.id}/approve", json={}).status_code == 200
    assert json.loads(webhooks.sent[-1][0])["type"] == "payout.failed"
    assert webhooks.deliver(client).json() == {"status": "processed"}
    db.refresh(run)
    assert run.state == RunState.FAILED
    assert run.failure_reason
    detail = client.get(f"/api/runs/{run.id}").json()
    assert detail["allowed_actions"] == ["retry"]
    first_payout_id = run.provider_payout_id

    provider.outcome = "paid"
    retried = client.post(f"/api/runs/{run.id}/retry", json={"note": "Bank is back"})
    assert retried.status_code == 200, retried.text
    assert retried.json()["state"] == "processing"
    assert len(webhooks.sent) == 2
    assert json.loads(webhooks.sent[-1][0])["idempotency_key"] == str(run.idempotency_key)
    assert webhooks.deliver(client).json() == {"status": "processed"}

    db.refresh(run)
    assert run.state == RunState.PAID
    assert run.provider_payout_id == first_payout_id
    assert payouts_for(db, run.idempotency_key) == 1  # NFR-3: one transfer per key, ever
    assert (
        db.scalar(select(func.count()).select_from(MockPayout).where(MockPayout.run_id == run.id))
        == 1
    )
    assert transitions(db, run.id) == [
        "approve",
        "start_processing",
        "mark_failed",
        "retry",
        "mark_paid",
    ]
    assert db.scalar(select(func.count()).where(Paystub.run_id == run.id)) == 1


def test_retry_only_from_failed_and_admin_only(client, db, setup, provider, as_actor):
    _, _, manager, _, run = setup
    client.post(f"/api/runs/{run.id}/approve", json={})
    response = client.post(f"/api/runs/{run.id}/retry", json={})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "illegal_transition"
    as_actor(manager)
    assert client.post(f"/api/runs/{run.id}/retry", json={}).status_code == 403


def test_retry_is_tenant_scoped(client, db, setup, provider, as_actor):
    _, _, _, _, run = setup
    _, other_admin = f.other_company_setup(db)
    as_actor(other_admin)
    assert client.post(f"/api/runs/{run.id}/retry", json={}).status_code == 404
    assert client.post(f"/api/runs/{run.id}/approve", json={}).status_code == 404


# --- provider outage (NFR-14) --------------------------------------------------------------


class DownProvider:
    def __init__(self) -> None:
        self.calls = 0

    def submit_payout(self, request: PayoutRequest) -> PayoutReceipt:
        self.calls += 1
        raise PaymentsProviderError("sandbox timeout")


def test_provider_down_stays_approved_then_approve_retry(client, db, setup, provider, webhooks):
    _, _, _, _, run = setup
    down = DownProvider()
    app.dependency_overrides[get_payments_provider] = lambda: down
    response = client.post(f"/api/runs/{run.id}/approve", json={})
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "payments_unavailable"
    assert down.calls == 1
    db.refresh(run)
    assert run.state == RunState.APPROVED
    assert run.processing_at is None
    assert transitions(db, run.id) == ["approve"]  # the START_PROCESSING was rolled back
    assert payouts_for(db, run.idempotency_key) == 0

    app.dependency_overrides[get_payments_provider] = lambda: provider
    again = client.post(f"/api/runs/{run.id}/approve", json={})
    assert again.status_code == 200, again.text
    assert again.json()["state"] == "processing"
    assert transitions(db, run.id) == ["approve", "start_processing"]
    assert webhooks.deliver(client).json() == {"status": "processed"}
    db.refresh(run)
    assert run.state == RunState.PAID


def test_provider_down_on_retry_stays_failed(client, db, setup, provider, webhooks):
    _, _, _, _, run = setup
    provider.outcome = "failed"
    client.post(f"/api/runs/{run.id}/approve", json={})
    webhooks.deliver(client)
    app.dependency_overrides[get_payments_provider] = lambda: DownProvider()
    response = client.post(f"/api/runs/{run.id}/retry", json={})
    assert response.status_code == 503
    db.refresh(run)
    assert run.state == RunState.FAILED


def test_approve_retry_respects_separation_of_duties(client, db, setup, provider, as_actor):
    company, _, _, admin, run = setup
    app.dependency_overrides[get_payments_provider] = lambda: DownProvider()
    run.submitted_by_membership_id = None
    db.flush()
    client.post(f"/api/runs/{run.id}/approve", json={})
    db.refresh(run)
    assert run.state == RunState.APPROVED
    run.submitted_by_membership_id = admin.id  # test setup only: pretend this Admin submitted it
    db.flush()
    response = client.post(f"/api/runs/{run.id}/approve", json={})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "separation_of_duties"


# --- final run -----------------------------------------------------------------------------


def test_final_run_paid_marks_membership_former(client, db, setup, provider, webhooks):
    company, _, manager, _, _ = setup
    leaving = f.make_employee(db, company, email="tomas@larkspur.example")
    member = f.make_member(db, company, Role.EMPLOYEE, employee=leaving)
    run = f.make_run(
        db,
        company,
        state=RunState.SUBMITTED,
        run_type=RunType.FINAL,
        employees=[leaving],
        submitted_by=manager,
    )
    assert client.post(f"/api/runs/{run.id}/approve", json={}).status_code == 200
    assert webhooks.deliver(client).status_code == 200
    db.refresh(run)
    db.refresh(member)
    assert run.state == RunState.PAID
    assert member.status == MembershipStatus.FORMER
    assert db.scalar(select(func.count()).where(Paystub.run_id == run.id)) == 1
    others = db.scalars(
        select(Membership).where(Membership.company_id == company.id, Membership.id != member.id)
    ).all()
    assert all(m.status != MembershipStatus.FORMER for m in others)


def test_regular_run_paid_keeps_membership_active(client, db, setup, provider, webhooks):
    company, employee, _, _, run = setup
    member = f.make_member(db, company, Role.EMPLOYEE, employee=employee)
    client.post(f"/api/runs/{run.id}/approve", json={})
    webhooks.deliver(client)
    db.refresh(member)
    assert member.status == MembershipStatus.ACTIVE
