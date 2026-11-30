"""A-10: the five core journeys end to end over HTTP (PRD demo script + success metrics).

One test walks the whole demo in order, because each journey builds on the last:

  1. Company setup: magic-link sign-up, company, funding account, pay schedule, invite a PM
  2. Employees + onboarding: an hourly and a salaried employee accept their invites and complete
     personal info, W-4/DE 4 and direct deposit from the employee side
  3. Hours: the hourly employee logs hours, the Payroll Manager approves them
  4. Regular run: PM creates it (preview), submits (employees see a preview stub, timesheets
     lock), Admin approves -> mock payout -> signed webhook -> PAID; zero double payment
  5. Paystub: final stub, presigned PDF link and the stored PDF bytes
  6. Correction: missed hours -> off-cycle run -> submit -> approve -> webhook -> PAID
  7. Termination: final paycheck run -> PAID -> Former Employee, read-only
  8. Audit log: every step above, in plain language, with no full SSN or account number

Every request goes through the TestClient. People are signed in with real magic links where the
journey needs it (sign-up, invite acceptance); after that `as_actor` picks who is calling.
Payments use the real MockPaymentsProvider, but its own session joins the test transaction and its
signed webhooks are collected and delivered through the TestClient (never POSTed to :8000).
PDFs go to the in-memory storage from conftest. Every run is checked with the NFR-2 invariants.
"""

import hashlib
import json
import re
import uuid
from datetime import UTC, date, datetime

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import clock
from app.adapters import get_payments_provider
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.payments import SIGNATURE_HEADER
from app.adapters.storage import paystub_object_key
from app.main import app
from app.models import Membership, MockPayout, PayrollRun, Paystub, User
from app.models.enums import MembershipStatus, RunState
from app.money import hourly_gross, prorate_salary, salary_per_period
from app.names import name_from_email
from app.paystubs.pdf_store import get_pdf_session_factory
from tests.test_invariants import assert_run_invariants

# Tue Dec 1 2026, 10:00 Pacific. The first period is Mon Nov 23 .. Sun Dec 6, paid Fri Dec 11,
# approval cutoff Wed Dec 9 17:00 Pacific.
DAY_ONE = datetime(2026, 12, 1, 18, 0, tzinfo=UTC)
# Wed Dec 9 2026, 10:00 Pacific: the second period (Dec 7 .. Dec 20) is under way.
TERMINATION_DAY = datetime(2026, 12, 9, 18, 0, tzinfo=UTC)

FIRST_PAY_DATE = date(2026, 12, 11)
DEVON_RATE = 2450  # $24.50 an hour
MAYA_ANNUAL = 7_200_000  # $72,000 a year
DEVON_ACCOUNT = "000123453347"
MAYA_ACCOUNT = "000987651122"
FUNDING_ACCOUNT = "000555512345"
# Logged Nov 23-27 and Nov 30 (8 h each) and Dec 1 (7.5 h) = 55.5 h.
DEVON_HOURS = {
    "2026-11-23": 480,
    "2026-11-24": 480,
    "2026-11-25": 480,
    "2026-11-26": 480,
    "2026-11-27": 480,
    "2026-11-30": 480,
    "2026-12-01": 450,
}
MISSED_MINUTES = 390  # 6.5 h left off the first paycheck

ADDRESS = {"line1": "1180 Alder Street", "city": "San Jose", "state": "CA", "zip": "95112"}


# --- plumbing ------------------------------------------------------------------------------


class Clock:
    def __init__(self, now: datetime) -> None:
        self.now = now


@pytest.fixture
def frozen(monkeypatch) -> Clock:
    c = Clock(DAY_ONE)
    monkeypatch.setattr(clock, "now", lambda: c.now)
    return c


class Webhooks:
    """The mock provider's signed webhooks, delivered by the test through the TestClient."""

    def __init__(self) -> None:
        self.sent: list[tuple[bytes, str]] = []

    def __call__(self, body: bytes, signature: str) -> None:
        self.sent.append((body, signature))

    def deliver(self, client, body: bytes, sig: str):
        return client.post(
            "/api/webhooks/payments",
            content=body,
            headers={SIGNATURE_HEADER: sig, "Content-Type": "application/json"},
        )


@pytest.fixture
def webhooks(db: Session):
    """Mock payments + PDF store whose 'own sessions' join the test transaction."""
    sent = Webhooks()

    def sessions() -> Session:
        db.flush()
        return Session(bind=db.connection(), join_transaction_mode="create_savepoint")

    provider = MockPaymentsProvider(session_factory=sessions, dispatch=sent, delay_seconds=0)
    app.dependency_overrides[get_payments_provider] = lambda: provider
    app.dependency_overrides[get_pdf_session_factory] = lambda: sessions
    yield sent
    app.dependency_overrides.pop(get_payments_provider, None)
    app.dependency_overrides.pop(get_pdf_session_factory, None)


def ok(response, status: int = 200) -> dict | list:
    assert response.status_code == status, f"{response.request.url}: {response.text}"
    return response.json() if response.content else {}


def magic_token(outbox, email: str) -> str:
    """The token from the newest email sent to `email` (login or invite)."""
    for to, _subject, body in reversed(outbox.outbox):
        if to == email:
            return re.search(r"token=([A-Za-z0-9_\-]+)", body).group(1)
    raise AssertionError(f"no email to {email}")


def sign_in(client, outbox, email: str, *, invited: bool = False) -> None:
    """Magic-link sign-in. An invite email is already in the outbox; otherwise request a link."""
    if not invited:
        ok(client.post("/api/auth/magic-link", json={"email": email}), 202)
    ok(client.post("/api/auth/verify", json={"token": magic_token(outbox, email)}))


def membership(db: Session, email: str) -> Membership:
    db.expire_all()
    return db.scalars(
        select(Membership).join(User, User.id == Membership.user_id).where(User.email == email)
    ).one()


def run_row(db: Session, run_id: str) -> PayrollRun:
    db.expire_all()
    return db.get(PayrollRun, uuid.UUID(run_id))


def payouts_for(db: Session, run: PayrollRun) -> list[MockPayout]:
    return list(
        db.scalars(select(MockPayout).where(MockPayout.idempotency_key == run.idempotency_key))
    )


def pay_through_webhook(client, db, webhooks: Webhooks, run_id: str) -> PayrollRun:
    """Deliver the webhook the mock sent for this run, then check PAID + the money invariants."""
    run = run_row(db, run_id)
    assert run.state == RunState.PROCESSING
    [(body, sig)] = [(b, s) for b, s in webhooks.sent if json.loads(b)["run_id"] == run_id]
    event = json.loads(body)
    assert event["type"] == "payout.paid"
    assert event["idempotency_key"] == str(run.idempotency_key)
    assert ok(webhooks.deliver(client, body, sig)) == {"status": "processed"}
    run = run_row(db, run_id)
    assert run.state == RunState.PAID
    assert_run_invariants(db, run)
    [payout] = payouts_for(db, run)
    assert payout.amount_cents == run.total_net_cents
    return run


def approve_and_pay(client, db, as_actor, webhooks, run_id: str, *, manager, admin) -> PayrollRun:
    """PM submits, a PM can't approve, the Admin approves, the payout webhook lands -> PAID."""
    as_actor(manager)
    assert ok(client.post(f"/api/runs/{run_id}/submit", json={}))["state"] == "submitted"
    assert client.post(f"/api/runs/{run_id}/approve", json={}).status_code == 403  # RUN-3
    as_actor(admin)
    detail = ok(client.post(f"/api/runs/{run_id}/approve", json={"note": "Looks right."}))
    assert detail["state"] == "processing"
    return pay_through_webhook(client, db, webhooks, run_id)


def assert_api_totals_match(detail: dict, run: PayrollRun) -> None:
    assert detail["totals"] == {
        "gross_cents": run.total_gross_cents,
        "employee_taxes_cents": run.total_employee_taxes_cents,
        "deductions_cents": run.total_deductions_cents,
        "net_cents": run.total_net_cents,
        "employer_taxes_cents": run.total_employer_taxes_cents,
        "company_cost_cents": run.total_company_cost_cents,
    }
    for item in detail["items"]:
        assert item["net_cents"] == item["gross_cents"] - item["employee_taxes_cents"]
        assert item["employer_cost_cents"] == item["gross_cents"] + sum(
            item["employer_taxes"].values()
        )
        assert item["employee_taxes_cents"] == sum(item["taxes"].values())


def assert_pdf_download(client, db, storage, item_id: str) -> None:
    """PAY-3: a presigned link to the stored PDF, and the same bytes through the API."""
    stub = db.scalars(select(Paystub).where(Paystub.payroll_item_id == uuid.UUID(item_id))).one()
    assert stub.pdf_object_key == paystub_object_key(stub.company_id, stub.id)
    [(stored, content_type)] = storage.objects[stub.pdf_object_key]  # written exactly once
    assert content_type == "application/pdf"
    link = ok(client.get(f"/api/me/paystubs/{item_id}/pdf"))
    assert link["url"] and link["filename"].endswith(".pdf")
    file = client.get(f"/api/me/paystubs/{item_id}/pdf/file")
    assert file.status_code == 200, file.text
    assert file.headers["content-type"] == "application/pdf"
    assert file.content == stored and file.content.startswith(b"%PDF")
    assert hashlib.sha256(file.content).hexdigest() == stub.pdf_sha256


# --- the whole demo ------------------------------------------------------------------------


def test_five_journeys_end_to_end(client, db, as_actor, outbox, storage, frozen, webhooks):
    # ---- Journey 1: company setup -------------------------------------------------------
    admin_email = "ana.lindqvist@larkspur.example"
    as_actor(None)  # the sign-up uses the real session cookie
    sign_in(client, outbox, admin_email)
    company = ok(
        client.post(
            "/api/companies",
            json={"legal_name": "Larkspur Bakery, Inc.", "ein": "12-3456789", "address": ADDRESS},
        ),
        201,
    )
    admin = membership(db, admin_email)
    assert admin.role == "admin" and admin.status == MembershipStatus.ACTIVE
    assert str(admin.company_id) == company["id"]
    as_actor(admin)

    funding = ok(
        client.put(
            "/api/company/funding-account",
            json={"routing_number": "110000000", "account_number": FUNDING_ACCOUNT},
        )
    )
    assert funding["status"] == "verified" and funding["account_last4"] == FUNDING_ACCOUNT[-4:]
    periods = ok(
        client.put(
            "/api/company/pay-schedule",
            json={"first_pay_date": FIRST_PAY_DATE.isoformat(), "cutoff_lead_days": 2},
        )
    )
    first_period = periods[0]
    assert first_period["pay_date"] == "2026-12-11"
    assert (first_period["start_date"], first_period["end_date"]) == ("2026-11-23", "2026-12-06")

    pm_email = "jordan.reyes@larkspur.example"
    ok(client.post("/api/members/invite", json={"email": pm_email, "role": "payroll_manager"}), 201)
    sign_in(client, outbox, pm_email, invited=True)  # accepting the invite activates it
    manager = membership(db, pm_email)
    assert manager.status == MembershipStatus.ACTIVE
    setup = ok(client.get("/api/company"))["setup"]
    assert setup == {
        "company_profile": True,
        "funding_account": True,
        "pay_schedule": True,
        "team_invited": True,
        "complete": True,
    }

    # ---- Journey 2: employees + onboarding -----------------------------------------------
    as_actor(manager)
    hire = "2026-11-02"
    devon_out = ok(
        client.post(
            "/api/employees",
            json={
                "first_name": "Devon",
                "last_name": "Park",
                "email": "devon.park@larkspur.example",
                "job_title": "Counter lead",
                "hire_date": hire,
                "compensation": {
                    "pay_type": "hourly",
                    "amount_cents": DEVON_RATE,
                    "effective_date": hire,
                },
            },
        ),
        201,
    )
    maya_out = ok(
        client.post(
            "/api/employees",
            json={
                "first_name": "Maya",
                "last_name": "Chen",
                "email": "maya.chen@larkspur.example",
                "job_title": "Head baker",
                "hire_date": hire,
                "compensation": {
                    "pay_type": "salary",
                    "amount_cents": MAYA_ANNUAL,
                    "effective_date": hire,
                },
            },
        ),
        201,
    )
    assert devon_out["ready"] is False  # nothing filled in yet (EMP-5)

    def onboard(email: str, first: str, last: str, ssn: str, account: str, **wh) -> Membership:
        sign_in(client, outbox, email, invited=True)
        member = membership(db, email)
        assert member.status == MembershipStatus.ACTIVE
        as_actor(member)
        ok(
            client.put(
                "/api/me/personal",
                json={
                    "first_name": first,
                    "last_name": last,
                    "dob": "1995-06-01",
                    "ssn": ssn,
                    "address": {**ADDRESS, "line1": "411 Willow Glen Way", "zip": "95125"},
                },
            )
        )
        ok(
            client.put(
                "/api/me/withholding",
                json={
                    "fed_filing_status": "single",
                    "ca_filing_status": "single",
                    **wh,
                },
            )
        )
        bank = ok(
            client.put(
                "/api/me/bank-account",
                json={"routing_number": "110000000", "account_number": account},
            )
        )
        assert bank["status"] == "verified"
        profile = ok(client.get("/api/me/profile"))
        assert profile["ssn_last4"] == ssn[-4:] and profile["is_former"] is False
        return member

    devon = onboard("devon.park@larkspur.example", "Devon", "Park", "123-45-4821", DEVON_ACCOUNT)
    maya = onboard(
        "maya.chen@larkspur.example",
        "Maya",
        "Chen",
        "123-45-7310",
        MAYA_ACCOUNT,
        ca_allowances=1,
        fed_dependents_cents=200_000,
    )
    as_actor(manager)
    roster = {e["id"]: e for e in ok(client.get("/api/employees"))}
    assert roster[devon_out["id"]]["ready"] and roster[maya_out["id"]]["ready"]

    # ---- Journey 3: hours logged + approved ----------------------------------------------
    as_actor(devon)
    sheet = ok(client.get("/api/me/timesheet"))
    assert sheet["pay_period"]["id"] == first_period["id"]
    sheet = ok(
        client.put(
            "/api/me/timesheet/entries",
            json={"entries": [{"work_date": d, "minutes": m} for d, m in DEVON_HOURS.items()]},
        )
    )
    assert sheet["total_minutes"] == sum(DEVON_HOURS.values()) == 3330
    as_actor(manager)
    [listed] = ok(client.get("/api/timesheets"))
    assert listed["id"] == sheet["id"] and listed["status"] == "open"
    approved = ok(client.post(f"/api/timesheets/{sheet['id']}/approve", json={}))
    assert approved["status"] == "approved"

    # ---- Journey 4: regular run -> preview -> submit -> approve -> webhook -> PAID ----------
    run = ok(
        client.post("/api/runs", json={"run_type": "regular", "pay_period_id": first_period["id"]}),
        201,
    )
    run_id = run["id"]
    assert run["state"] == "draft" and run["blockers"] == [] and run["timesheets_unapproved"] == 0
    items = {i["employee_id"]: i for i in run["items"]}
    assert items[devon_out["id"]]["minutes"] == 3330
    assert items[devon_out["id"]]["gross_cents"] == hourly_gross(DEVON_RATE, 3330) == 135_975
    assert items[maya_out["id"]]["gross_cents"] == salary_per_period(MAYA_ANNUAL) == 276_923
    assert_run_invariants(db, run_row(db, run_id))
    assert_api_totals_match(run, run_row(db, run_id))
    devon_item = items[devon_out["id"]]["id"]
    maya_item = items[maya_out["id"]]["id"]

    as_actor(devon)  # a draft is not visible to employees yet
    assert devon_item not in [s["id"] for s in ok(client.get("/api/me/paystubs"))]

    as_actor(manager)
    submitted = ok(client.post(f"/api/runs/{run_id}/submit", json={}))
    assert submitted["state"] == "submitted"
    assert "approve" not in submitted["allowed_actions"]  # a PM can't approve (RUN-3)

    as_actor(devon)  # PAY-2: preview, not final; no PDF yet; hours are locked
    [preview] = [s for s in ok(client.get("/api/me/paystubs")) if s["id"] == devon_item]
    assert preview["is_preview"] is True and preview["pdf_available"] is False
    assert preview["net_cents"] == items[devon_out["id"]]["net_cents"]
    r = client.get(f"/api/me/paystubs/{devon_item}/pdf")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "pdf_not_ready"
    r = client.put(
        "/api/me/timesheet/entries",
        json={"entries": [{"work_date": "2026-12-01", "minutes": 480}]},
    )
    assert r.status_code == 409

    as_actor(admin)
    assert "approve" in ok(client.get(f"/api/runs/{run_id}"))["allowed_actions"]
    detail = ok(client.post(f"/api/runs/{run_id}/approve", json={}))
    assert detail["state"] == "processing"
    regular = pay_through_webhook(client, db, webhooks, run_id)
    assert regular.paid_at == DAY_ONE

    # Zero double payments: a replayed webhook, a second approve and a retry all pay nothing.
    [(body, sig)] = [(b, s) for b, s in webhooks.sent if json.loads(b)["run_id"] == run_id]
    assert ok(webhooks.deliver(client, body, sig)) == {"status": "duplicate"}
    assert client.post(f"/api/runs/{run_id}/approve", json={}).status_code == 409
    assert client.post(f"/api/runs/{run_id}/retry", json={}).status_code == 409
    regular = run_row(db, run_id)
    assert regular.state == RunState.PAID
    assert len(payouts_for(db, regular)) == 1
    assert len([b for b, _ in webhooks.sent if json.loads(b)["run_id"] == run_id]) == 1
    stubs = db.scalars(select(Paystub).where(Paystub.run_id == regular.id)).all()
    assert len(stubs) == 2  # one per item, not one per webhook delivery

    # ---- Journey 5: paystub + stored PDF -------------------------------------------------
    as_actor(devon)
    [final] = [s for s in ok(client.get("/api/me/paystubs")) if s["id"] == devon_item]
    assert final["is_preview"] is False and final["pdf_available"] is True
    stub = ok(client.get(f"/api/me/paystubs/{devon_item}"))
    assert stub["gross_cents"] == 135_975 and stub["minutes"] == 3330
    assert stub["employee_taxes_cents"] == sum(t["amount_cents"] for t in stub["taxes"])
    assert stub["net_cents"] == stub["gross_cents"] - stub["employee_taxes_cents"]
    assert stub["deposit_account_last4"] == DEVON_ACCOUNT[-4:]
    assert stub["ssn_last4"] == "4821" and "123-45-4821" not in json.dumps(stub)
    assert stub["headline"]
    assert_pdf_download(client, db, storage, devon_item)
    # Someone else's paystub doesn't exist as far as Maya can tell.
    as_actor(maya)
    assert client.get(f"/api/me/paystubs/{devon_item}").status_code == 404
    assert client.get(f"/api/me/paystubs/{devon_item}/pdf").status_code == 404

    # ---- Journey 6: correction (missed hours -> off-cycle run -> PAID) ----------------------
    as_actor(manager)
    body = {"original_item_id": devon_item, "missed_minutes": MISSED_MINUTES, "note": "Dec 1 close"}
    preview = ok(client.post("/api/corrections/preview", json=body))
    assert preview["rate_cents"] == DEVON_RATE
    assert preview["gross_cents"] == hourly_gross(DEVON_RATE, MISSED_MINUTES) == 15_925
    assert preview["net_cents"] == preview["gross_cents"] - preview["employee_taxes_cents"]
    correction = ok(client.post("/api/corrections", json=body), 201)
    assert correction["status"] == "opened"
    assert correction["original_run_id"] == run_id
    fix_id = correction["correction_run_id"]
    fix = ok(client.get(f"/api/runs/{fix_id}"))
    assert fix["run_type"] == "correction" and fix["state"] == "draft"
    assert fix["original_run_id"] == run_id
    [fix_item] = fix["items"]
    assert fix_item["gross_cents"] == 15_925 and fix_item["net_cents"] == preview["net_cents"]
    assert_api_totals_match(fix, run_row(db, fix_id))

    approve_and_pay(client, db, as_actor, webhooks, fix_id, manager=manager, admin=admin)
    as_actor(manager)
    [listed] = ok(client.get("/api/corrections", params={"employee_id": devon_out["id"]}))
    assert listed["status"] == "paid"
    as_actor(devon)
    mine = {s["id"]: s for s in ok(client.get("/api/me/paystubs"))}
    assert mine[fix_item["id"]]["corrects_item_id"] == devon_item
    assert mine[fix_item["id"]]["run_type"] == "correction"
    assert [c["status"] for c in mine[devon_item]["corrections"]] == ["paid"]
    assert_pdf_download(client, db, storage, fix_item["id"])

    # ---- Journey 7: termination + final paycheck -> Former Employee ------------------------
    frozen.now = TERMINATION_DAY
    as_actor(manager)
    out = ok(
        client.post(
            f"/api/employees/{maya_out['id']}/terminate",
            json={
                "end_date": "2026-12-09",
                "separation_type": "involuntary",
                "reason": "Position eliminated.",
            },
        )
    )
    assert out["final_pay_due_date"] == "2026-12-09"  # involuntary: due on the last day
    final_id = out["final_run_id"]
    final_run = ok(client.get(f"/api/runs/{final_id}"))
    assert final_run["run_type"] == "final" and final_run["state"] == "draft"
    [final_item] = final_run["items"]
    # Dec 7-9 = 3 of the 10 workdays in the second period; the first period was already paid.
    owed = prorate_salary(salary_per_period(MAYA_ANNUAL), 3, 10)
    assert final_item["gross_cents"] == owed == 83_077
    assert membership(db, "maya.chen@larkspur.example").status == MembershipStatus.ACTIVE

    approve_and_pay(client, db, as_actor, webhooks, final_id, manager=manager, admin=admin)
    maya = membership(db, "maya.chen@larkspur.example")
    assert maya.status == MembershipStatus.FORMER  # flipped when the money landed

    as_actor(maya)  # D21: read-only access to their own documents
    profile = ok(client.get("/api/me/profile"))
    assert profile["is_former"] is True and profile["end_date"] == "2026-12-09"
    stubs = {s["id"]: s for s in ok(client.get("/api/me/paystubs"))}
    assert {maya_item, final_item["id"]} <= set(stubs)
    for item_id in (maya_item, final_item["id"]):
        assert (
            ok(client.get(f"/api/me/paystubs/{item_id}"))["net_cents"]
            == stubs[item_id]["net_cents"]
        )
        assert_pdf_download(client, db, storage, item_id)
    mutations = [
        client.put(
            "/api/me/withholding",
            json={"fed_filing_status": "single", "ca_filing_status": "single"},
        ),
        client.put(
            "/api/me/bank-account",
            json={"routing_number": "110000000", "account_number": "000222233334"},
        ),
        client.put(
            "/api/me/personal",
            json={
                "first_name": "Maya",
                "last_name": "Chen",
                "dob": "1995-06-01",
                "ssn": "123-45-7310",
                "address": ADDRESS,
            },
        ),
        client.get("/api/me/timesheet"),
        client.get("/api/runs"),
        client.get("/api/employees"),
    ]
    assert [r.status_code for r in mutations] == [403] * len(mutations)

    # Every run in the demo paid exactly once, for exactly its net total.
    for rid in (run_id, fix_id, final_id):
        paid = run_row(db, rid)
        assert paid.state == RunState.PAID
        [payout] = payouts_for(db, paid)
        assert payout.amount_cents == paid.total_net_cents
    company_keys = select(PayrollRun.idempotency_key).where(
        PayrollRun.company_id == admin.company_id
    )
    payout_count = select(func.count()).where(MockPayout.idempotency_key.in_(company_keys))
    assert db.scalar(payout_count) == 3  # three runs, three payouts, nothing else

    # ---- Journey 8: the audit log shows every step, in plain language ----------------------
    as_actor(admin)
    log = ok(client.get("/api/audit", params={"limit": 500}))
    actions = {e["action"] for e in log}
    assert {
        "user.signed_in",
        "company.created",
        "funding_account.connected",
        "pay_schedule.set",
        "member.invited",
        "company.updated",  # setup completed
        "employee.created",
        "compensation.set",
        "employee.personal_info_set",
        "withholding.set",
        "bank_account.set",
        "timesheet.approved",
        "timesheets.locked",
        "run.recalculated",
        "run.transitioned",
        "correction.opened",
        "run.created",
        "employee.terminated",
    } <= actions

    for entry in log:
        assert entry["summary"].endswith("."), entry
        assert "made a change (" not in entry["summary"], entry  # no fallback sentence
    summaries = [e["summary"] for e in log]

    def logged(text: str) -> None:
        assert any(text in s for s in summaries), f"{text!r} not in audit log:\n" + "\n".join(
            summaries
        )

    logged(f"{name_from_email(admin_email)} created the company.")
    logged("connected the company funding account.")
    logged("set the pay schedule.")
    logged("added Devon Park as an employee.")
    logged("Devon Park saved personal information for Devon Park.")
    logged("Maya Chen changed tax withholding for Maya Chen.")
    logged("Devon Park changed the bank account for Devon Park.")
    logged("approved a timesheet for Devon Park.")
    logged(f"{name_from_email(pm_email)} submitted payroll for Dec 11.")
    logged(f"{name_from_email(admin_email)} approved payroll for Dec 11.")
    logged("Forte started sending payroll for Dec 11.")
    logged("Forte marked payroll for Dec 11 as paid.")
    logged("opened a correction for ")
    assert not any("for someone" in x for x in summaries)
    logged(f"{name_from_email(pm_email)} ended employment for Maya Chen.")
    logged("Forte marked payroll for Dec 9 as paid.")  # the final paycheck

    # Each run's full path is in the log: submit -> approve -> start_processing -> mark_paid.
    for rid in (run_id, fix_id, final_id):
        path = [
            e["after"]["action"]
            for e in reversed(log)
            if e["action"] == "run.transitioned" and e["entity_id"] == rid
        ]
        assert path == ["submit", "approve", "start_processing", "mark_paid"], (rid, path)

    # Never a full SSN or account number in the audit trail (CLAUDE.md rule 5).
    dump = json.dumps(log)
    for secret in ("123454821", "123-45-4821", "123457310", DEVON_ACCOUNT, MAYA_ACCOUNT):
        assert secret not in dump
    assert FUNDING_ACCOUNT not in dump
