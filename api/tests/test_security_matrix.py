"""B-11 / AUTH-3 / NFR-5..8: explicit API security contract, using real sessions.

Each method/path has a declared result for Admin, PM, Employee, Former and anonymous.
Public auth/health/docs and HMAC webhooks have explicit exceptions, not a blanket
401 expectation. Fixtures make authorized requests valid, so 422/409 cannot hide
missing permissions. Cross-tenant ids are compared with genuinely missing ids;
self-service also rejects another employee within the SAME company.

A module-level fake dataset and per-test savepoints keep the suite below 30 seconds.
Even webhook commits stay inside the test's savepoint. Never touches development
DB data; only conftest's forte_test engine. No Actor/auth dependency overrides.
"""

import json
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit, clock
from app.adapters import get_payments_provider, get_tax_provider
from app.adapters.payments import SIGNATURE_HEADER, PayoutReceipt, sign
from app.adapters.storage import PAYSTUB_CONTENT_TYPE, paystub_object_key
from app.auth.deps import get_actor, get_session_user
from app.auth.tokens import hash_token, issue_magic_link
from app.config import get_settings
from app.main import app
from app.models import (
    AuthSession,
    BankAccount,
    Employee,
    Membership,
    PayrollItem,
    PayrollRun,
    Paystub,
    TimeEntry,
    Timesheet,
    User,
)
from app.models.enums import (
    MagicLinkPurpose,
    MembershipStatus,
    Role,
    RunState,
    TimesheetStatus,
)
from app.payroll.builder import recompute_totals
from app.payroll.corrections import create_correction
from app.paystubs.pdf_store import get_pdf_session_factory
from app.schemas.corrections import CorrectionIn
from tests import factories as f

NOW = datetime(2026, 11, 30, 18, tzinfo=UTC)
CALLERS = ("admin", "pm", "employee", "former", "anonymous")
SSN = "900-12-8437"
ACCOUNT = "000987658432"
SECRETS = (SSN, SSN.replace("-", ""), ACCOUNT)
ADDRESS = {"line1": "100 Fake Lane", "city": "San Jose", "state": "CA", "zip": "95112"}
BANK = {"routing_number": "110000000", "account_number": ACCOUNT, "account_type": "checking"}
PUBLIC = (200, 200, 200, 200, 200)
STAFF = (200, 200, 403, 403, 401)
ADMIN = (200, 403, 403, 403, 401)
SELF = (200, 200, 200, 403, 401)
READ_SELF = (200, 200, 200, 200, 401)


@dataclass(frozen=True)
class Case:
    method: str
    path: str
    statuses: tuple[int, ...]
    body: str | None = None
    run: str = "draft"

    @property
    def key(self):
        return self.method, self.path


def result(policy, success):
    return tuple(success if code == 200 else code for code in policy)


# Expected permissions come from the PRD + DECISIONS, never endpoint dependencies.
CASES = (
    Case("GET", "/api/health", PUBLIC),
    Case("POST", "/api/auth/magic-link", result(PUBLIC, 202), "magic"),
    Case("POST", "/api/auth/verify", PUBLIC, "verify"),
    Case("POST", "/api/auth/logout", result(PUBLIC, 204)),
    Case("GET", "/api/auth/me", READ_SELF),
    Case("GET", "/api/auth/dev/users", PUBLIC),
    Case("POST", "/api/auth/dev/login", PUBLIC, "dev_login"),
    # Existing memberships cannot create a second company (D22), regardless of role.
    Case("POST", "/api/companies", (409, 409, 409, 409, 401), "company"),
    Case("GET", "/api/company", STAFF),
    Case("PATCH", "/api/company", ADMIN, "company_update"),
    Case("PUT", "/api/company/funding-account", ADMIN, "bank"),
    Case("PUT", "/api/company/pay-schedule", ADMIN, "schedule"),
    Case("GET", "/api/pay-periods", STAFF),
    Case("GET", "/api/members", STAFF),
    Case("POST", "/api/members/invite", result(ADMIN, 201), "invite"),
    Case("PATCH", "/api/members/{membership_id}", ADMIN, "role"),
    Case("DELETE", "/api/members/{membership_id}", result(ADMIN, 204)),
    Case("GET", "/api/employees", STAFF),
    Case("POST", "/api/employees", result(STAFF, 201), "employee"),
    Case("GET", "/api/employees/{employee_id}", STAFF),
    Case("PATCH", "/api/employees/{employee_id}", STAFF, "employee_update"),
    Case("GET", "/api/employees/{employee_id}/compensations", STAFF),
    Case("POST", "/api/employees/{employee_id}/compensations", result(STAFF, 201), "compensation"),
    Case("POST", "/api/employees/{employee_id}/reveal", STAFF, "reveal"),
    Case("POST", "/api/employees/{employee_id}/terminate", STAFF, "terminate"),
    Case("GET", "/api/me/profile", READ_SELF),
    Case("PUT", "/api/me/personal", SELF, "personal"),
    Case("PUT", "/api/me/withholding", SELF, "withholding"),
    Case("PUT", "/api/me/bank-account", SELF, "bank"),
    Case("GET", "/api/me/timesheet", SELF),
    Case("PUT", "/api/me/timesheet/entries", SELF, "entries"),
    Case("GET", "/api/timesheets", STAFF),
    Case("GET", "/api/reports/team-hours", STAFF),
    Case("GET", "/api/reports/timesheet-queue", STAFF),
    Case("GET", "/api/reports/my-hours", SELF),
    Case("POST", "/api/timesheets/{timesheet_id}/approve", STAFF, "review"),
    Case("POST", "/api/timesheets/{timesheet_id}/reject", STAFF, "review"),
    Case("GET", "/api/runs", STAFF),
    Case("POST", "/api/runs", result(STAFF, 201), "run"),
    Case("GET", "/api/runs/{run_id}", STAFF),
    Case("POST", "/api/runs/{run_id}/recalculate", STAFF),
    Case("POST", "/api/runs/{run_id}/submit", STAFF, "review"),
    Case("POST", "/api/runs/{run_id}/return-to-draft", STAFF, "review", "submitted"),
    Case("POST", "/api/runs/{run_id}/cancel", ADMIN, "review"),
    Case("POST", "/api/runs/{run_id}/approve", ADMIN, "review", "submitted"),
    Case("POST", "/api/runs/{run_id}/retry", ADMIN, "review", "failed"),
    Case("POST", "/api/webhooks/payments", PUBLIC, "webhook"),
    Case("GET", "/api/me/home", SELF),
    Case("GET", "/api/me/paystubs", READ_SELF),
    Case("GET", "/api/me/paystubs/{item_id}", READ_SELF),
    Case("GET", "/api/paystubs/{item_id}", STAFF),
    Case("GET", "/api/me/paystubs/{item_id}/pdf", READ_SELF),
    Case("GET", "/api/me/paystubs/{item_id}/pdf/file", READ_SELF),
    Case("POST", "/api/corrections/preview", STAFF, "correction"),
    Case("POST", "/api/corrections", result(STAFF, 201), "correction"),
    Case("GET", "/api/corrections", STAFF),
    Case("GET", "/api/dashboard", STAFF),
    Case("GET", "/api/audit", STAFF),
    *(
        Case(method, path, PUBLIC)
        for path in ("/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc")
        for method in ("GET", "HEAD")
    ),
)


@pytest.fixture(scope="module")
def world(engine):
    connection = engine.connect()
    outer = connection.begin()
    setup = Session(
        bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    )
    try:

        def tenant(label):
            company = f.make_company(setup, f"{label} fake company")
            f.make_bank_account(setup, company, account_number=ACCOUNT)
            people = {}
            for name, role, status in (
                ("admin", Role.ADMIN, MembershipStatus.ACTIVE),
                ("pm", Role.PAYROLL_MANAGER, MembershipStatus.ACTIVE),
                ("employee", Role.EMPLOYEE, MembershipStatus.ACTIVE),
                ("former", Role.EMPLOYEE, MembershipStatus.FORMER),
                ("target", Role.EMPLOYEE, MembershipStatus.ACTIVE),
            ):
                emp = f.make_employee(setup, company, first_name=f"{label}{name}")
                emp.ssn, emp.ssn_last4 = SSN, "8437"
                account = setup.scalars(
                    select(BankAccount).where(BankAccount.employee_id == emp.id)
                ).one()
                account.account_number, account.account_last4 = ACCOUNT, "8432"
                member = f.make_member(setup, company, role, employee=emp, status=status)
                people[name] = SimpleNamespace(
                    employee=emp.id, member=member.id, user=member.user_id, email=emp.email
                )
            period = f.make_pay_period(
                setup, company, date(2026, 12, 11), cutoff_at=NOW + timedelta(hours=3)
            )
            sheet = Timesheet(
                company_id=company.id,
                employee_id=people["target"].employee,
                pay_period_id=period.id,
                status=TimesheetStatus.APPROVED,
            )
            setup.add(sheet)
            setup.flush()
            setup.add(
                TimeEntry(
                    company_id=company.id,
                    timesheet_id=sheet.id,
                    work_date=date(2026, 11, 30),
                    minutes=480,
                )
            )
            employees = [setup.get(Employee, p.employee) for p in people.values()]
            paid = f.make_run(
                setup,
                company,
                employees=employees,
                period=f.make_pay_period(
                    setup, company, date(2026, 11, 27), cutoff_at=NOW + timedelta(hours=3)
                ),
            )
            items = list(setup.scalars(select(PayrollItem).where(PayrollItem.run_id == paid.id)))
            recompute_totals(paid, items)
            paid.state, paid.paid_at = RunState.PAID, NOW
            keys, item_ids = [], {}
            for name, person in people.items():
                item = next(i for i in items if i.employee_id == person.employee)
                stub = Paystub(
                    company_id=company.id,
                    employee_id=person.employee,
                    payroll_item_id=item.id,
                    run_id=paid.id,
                    pay_date=paid.pay_date,
                    issued_at=NOW,
                )
                setup.add(stub)
                setup.flush()
                stub.pdf_object_key = paystub_object_key(company.id, stub.id)
                keys.append(stub.pdf_object_key)
                item_ids[name] = item.id
            runs = {}
            for offset, (name, state) in enumerate(
                (
                    ("draft", RunState.DRAFT),
                    ("submitted", RunState.SUBMITTED),
                    ("failed", RunState.FAILED),
                    ("processing", RunState.PROCESSING),
                )
            ):
                run = f.make_run(
                    setup,
                    company,
                    state=state,
                    employees=[employees[-1]],
                    submitted_by=setup.get(Membership, people["pm"].member),
                    period=f.make_pay_period(
                        setup,
                        company,
                        date(2026, 12, 25) + timedelta(days=14 * offset),
                        cutoff_at=NOW + timedelta(hours=3),
                    ),
                )
                runs[name] = run.id
            for name in ("admin", "pm"):
                audit.record(
                    setup,
                    actor=f.actor_for(setup, setup.get(Membership, people[name].member)),
                    action=audit.EMPLOYEE_UPDATED,
                    entity_type="employee",
                    entity_id=people["target"].employee,
                    after={"marker": f"{label}-{name}"},
                )
            setup.flush()
            create_correction(
                setup,
                f.actor_for(setup, setup.get(Membership, people["admin"].member)),
                get_tax_provider(),
                CorrectionIn(original_item_id=item_ids["target"], missed_minutes=60),
            )
            return SimpleNamespace(
                company=company.id,
                people=people,
                period=period.id,
                sheet=sheet.id,
                runs=runs,
                items=item_ids,
                pdf_keys=keys,
            )

        own, other = tenant("Own"), tenant("Other")
        setup.flush()
        yield SimpleNamespace(connection=connection, own=own, other=other)
    finally:
        setup.close()
        outer.rollback()
        connection.close()


@pytest.fixture
def db(world):
    # Extra savepoint survives db.commit() in the real webhook handler.
    transaction = world.connection.begin_nested()
    session = Session(
        bind=world.connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    )
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()


@pytest.fixture(autouse=True)
def security_environment(monkeypatch, world, db, storage, client):
    monkeypatch.setattr(clock, "now", lambda: NOW)
    for key in world.own.pdf_keys + world.other.pdf_keys:
        storage.put_object(key, b"%PDF-1.4\nFake security fixture", PAYSTUB_CONTENT_TYPE)

    class Payments:
        def submit_payout(self, request):
            return PayoutReceipt(provider_payout_id="po_security_fixture", status="pending")

    app.dependency_overrides[get_payments_provider] = Payments
    app.dependency_overrides[get_pdf_session_factory] = lambda: (
        lambda: Session(bind=db.connection(), join_transaction_mode="create_savepoint")
    )
    assert get_actor not in app.dependency_overrides
    assert get_session_user not in app.dependency_overrides
    yield


def login(db, client, person, **session_fields):
    client.cookies.clear()
    if person is None:
        return
    raw = secrets.token_urlsafe(32)
    session = AuthSession(
        user_id=person.user,
        token_hash=hash_token(raw),
        expires_at=NOW + timedelta(hours=1),
        **session_fields,
    )
    db.add(session)
    db.flush()
    client.cookies.set(get_settings().session_cookie_name, raw)
    return session


def request_for(case, tenant, caller="admin", foreign=None):
    person = tenant.people[caller if caller != "anonymous" else "employee"]
    target = foreign or tenant
    own_stub = case.path.startswith("/api/me/paystubs/")
    ids = dict(
        employee_id=target.people["target"].employee,
        membership_id=target.people["target"].member,
        timesheet_id=target.sheet,
        run_id=target.runs[case.run],
        item_id=target.items[
            caller if own_stub and caller != "anonymous" and foreign is None else "target"
        ],
    )
    path = case.path.format(**ids)
    bodies = {
        "magic": {"email": "new-security@fake.example"},
        "dev_login": {"email": person.email},
        "company": {"legal_name": "Security fake company", "ein": "123456789", "address": ADDRESS},
        "company_update": {"legal_name": "Updated fake company"},
        "bank": BANK,
        "schedule": {"first_pay_date": "2026-12-11", "cutoff_lead_days": 2},
        "invite": {"email": "invited-security@fake.example", "role": "payroll_manager"},
        "role": {"role": "payroll_manager"},
        "employee": {
            "first_name": "Fake",
            "last_name": "Invite",
            "email": "employee-security@fake.example",
            "job_title": "Baker",
            "hire_date": "2026-11-30",
            "compensation": {
                "pay_type": "hourly",
                "amount_cents": 2300,
                "effective_date": "2026-11-30",
            },
        },
        "employee_update": {"job_title": "Baker"},
        "compensation": {
            "pay_type": "hourly",
            "amount_cents": 2300,
            "effective_date": "2026-11-30",
        },
        "reveal": {"field": "ssn"},
        "terminate": {"end_date": "2026-11-30", "separation_type": "voluntary_with_notice"},
        "personal": {
            "first_name": "Fake",
            "last_name": "Self",
            "dob": "1990-01-01",
            "ssn": SSN,
            "address": ADDRESS,
        },
        "withholding": {"fed_filing_status": "single", "ca_filing_status": "single"},
        "entries": {"entries": [{"work_date": "2026-11-30", "minutes": 60}]},
        "review": {"note": "Checked by staff"},
        "run": {"run_type": "regular", "pay_period_id": str(target.period)},
        "correction": {"original_item_id": str(target.items["target"]), "missed_minutes": 60},
    }
    return path, ({"json": bodies[case.body]} if case.body in bodies else {})


def check_no_secrets(response):
    if "application/json" in response.headers.get("content-type", ""):
        for secret in SECRETS:
            assert secret not in response.text, (
                f"Secret leaked in {response.request.method} {response.request.url}"
            )


@pytest.mark.parametrize("case", CASES, ids=lambda c: " ".join(c.key))
@pytest.mark.parametrize("caller", CALLERS)
def test_permission_matrix(db, client, world, outbox, case, caller):
    person = world.own.people.get(caller)
    login(db, client, person)
    path, kwargs = request_for(case, world.own, caller)
    if case.path == "/api/timesheets/{timesheet_id}/approve":
        db.get(Timesheet, world.own.sheet).status = TimesheetStatus.OPEN
        db.flush()
    if case.body == "verify":
        user = db.get(User, (person or world.own.people["employee"]).user)
        issue_magic_link(db, user, MagicLinkPurpose.LOGIN, outbox)
        link = outbox.outbox[-1][2].split("Sign in to Forte: ", 1)[1].split()[0]
        token = parse_qs(urlparse(link).query)["token"][0]
        kwargs["json"] = {"token": token}
    if case.body == "webhook":
        run = db.get(PayrollRun, world.own.runs["processing"])
        body = json.dumps(
            {
                "event_id": "evt_security",
                "type": "payout.paid",
                "payout_id": "po_security",
                "idempotency_key": str(run.idempotency_key),
                "run_id": str(run.id),
            }
        ).encode()
        kwargs = {
            "content": body,
            "headers": {SIGNATURE_HEADER: sign(get_settings().payments_webhook_secret, body)},
        }
    response = client.request(case.method, path, **kwargs)
    assert response.status_code == case.statuses[CALLERS.index(caller)], response.text
    if case.body != "reveal":
        check_no_secrets(response)


def test_every_registered_route_has_an_explicit_matrix_case():
    def operations(routes):
        for route in routes:
            if hasattr(route, "original_router"):
                yield from operations(route.original_router.routes)
            elif hasattr(route, "routes"):
                yield from operations(route.routes)
            else:
                for method in getattr(route, "methods", ()):
                    yield method, route.path

    declared = [case.key for case in CASES]
    assert len(declared) == len(set(declared))
    assert set(declared) == set(operations(app.routes))


ID_CASES = tuple(c for c in CASES if "{" in c.path) + tuple(
    c for c in CASES if c.body in {"run", "correction"}
)


@pytest.mark.parametrize("case", ID_CASES, ids=lambda c: " ".join(c.key))
@pytest.mark.parametrize("caller", ("admin", "pm", "employee", "former"))
def test_foreign_and_missing_ids_are_indistinguishable(db, client, world, case, caller):
    login(db, client, world.own.people[caller])
    path, kwargs = request_for(case, world.own, caller, foreign=world.other)
    response = client.request(case.method, path, **kwargs)
    missing = uuid.uuid4()
    for value in (
        world.other.people["target"].employee,
        world.other.people["target"].member,
        world.other.sheet,
        world.other.runs[case.run],
        world.other.items["target"],
        world.other.period,
    ):
        path = path.replace(str(value), str(missing))
        kwargs = json.loads(json.dumps(kwargs).replace(str(value), str(missing)))
    absent = client.request(case.method, path, **kwargs)
    expected = (
        404 if case.statuses[CALLERS.index(caller)] < 300 else case.statuses[CALLERS.index(caller)]
    )
    assert response.status_code == absent.status_code == expected, response.text
    assert response.json() == absent.json()
    check_no_secrets(response)


@pytest.mark.parametrize(
    "case", tuple(c for c in CASES if c.body and c.body != "webhook"), ids=lambda c: " ".join(c.key)
)
def test_invalid_request_json_never_echoes_sensitive_input(db, client, world, case):
    login(db, client, world.own.people["admin"])
    path, _ = request_for(case, world.own)
    response = client.request(case.method, path, json=[SSN, ACCOUNT])
    assert response.status_code == 422
    check_no_secrets(response)


@pytest.mark.parametrize(
    "path,field,bad_value",
    [
        ("/api/company/funding-account", "account_number", ACCOUNT + "x"),
        ("/api/me/bank-account", "account_number", ACCOUNT + "x"),
        ("/api/me/personal", "ssn", SSN + "x"),
    ],
)
def test_field_validation_masks_sensitive_values(db, client, world, path, field, bad_value):
    login(db, client, world.own.people["admin"])
    case = next(c for c in CASES if c.path == path)
    _, kwargs = request_for(case, world.own)
    kwargs["json"] = {**kwargs["json"], field: bad_value}
    response = client.put(path, **kwargs)
    assert response.status_code == 422
    check_no_secrets(response)


@pytest.mark.parametrize(
    "path",
    (
        "/api/company",
        "/api/pay-periods",
        "/api/members",
        "/api/employees",
        "/api/runs",
        "/api/timesheets",
        "/api/reports/team-hours",
        "/api/reports/timesheet-queue",
        "/api/corrections",
        "/api/dashboard",
        "/api/audit",
    ),
)
@pytest.mark.parametrize("caller", ("admin", "pm"))
def test_company_lists_and_summaries_never_include_other_tenant(db, client, world, path, caller):
    login(db, client, world.own.people[caller])
    response = client.get(path)
    assert response.status_code == 200, response.text
    for value in (
        world.other.company,
        world.other.period,
        world.other.sheet,
        *world.other.items.values(),
        *world.other.runs.values(),
    ):
        assert str(value) not in response.text
    for person in world.other.people.values():
        assert str(person.employee) not in response.text and person.email not in response.text
    assert "Other fake company" not in response.text
    check_no_secrets(response)


@pytest.mark.parametrize("caller", ("admin", "pm"))
@pytest.mark.parametrize(
    "path,param,kind,expected",
    (
        ("/api/timesheets", "pay_period_id", "period", 404),
        ("/api/corrections", "employee_id", "employee", 200),
        ("/api/audit", "entity_id", "employee", 200),
    ),
)
def test_id_query_filters_cannot_cross_tenants(
    db, client, world, caller, path, param, kind, expected
):
    login(db, client, world.own.people[caller])
    foreign = world.other.period if kind == "period" else world.other.people["target"].employee
    response = client.get(path, params={param: str(foreign)})
    missing = client.get(path, params={param: str(uuid.uuid4())})
    assert response.status_code == missing.status_code == expected
    assert response.json() == missing.json()
    if expected == 200:
        assert response.json() == []


@pytest.mark.parametrize("caller", ("admin", "pm", "employee", "former"))
@pytest.mark.parametrize("suffix", ("", "/pdf", "/pdf/file"))
def test_own_document_access_never_extends_to_colleagues(db, client, world, caller, suffix):
    login(db, client, world.own.people[caller])
    item = world.own.items["target"]
    response = client.get(f"/api/me/paystubs/{item}{suffix}")
    missing = client.get(f"/api/me/paystubs/{uuid.uuid4()}{suffix}")
    assert response.status_code == missing.status_code == 404
    assert response.json() == missing.json()


@pytest.mark.parametrize("caller", CALLERS)
@pytest.mark.parametrize("field,secret", (("ssn", SSN), ("bank_account_number", ACCOUNT)))
def test_reveal_is_authorized_and_audited_without_secret(db, client, world, caller, field, secret):
    from app.models import AuditLog

    login(db, client, world.own.people.get(caller))
    response = client.post(
        f"/api/employees/{world.own.people['target'].employee}/reveal", json={"field": field}
    )
    entries = list(
        db.scalars(select(AuditLog).where(AuditLog.action == audit.SENSITIVE_FIELD_REVEALED))
    )
    if caller in ("admin", "pm"):
        assert response.status_code == 200 and response.json()["value"] == secret
        assert len(entries) == 1
        assert entries[0].actor_membership_id == world.own.people[caller].member
        assert entries[0].company_id == world.own.company
        assert entries[0].after["last4"] == secret[-4:]
    else:
        assert response.status_code == (401 if caller == "anonymous" else 403)
        assert entries == []
    for entry in entries:
        assert all(secret not in json.dumps(value) for value in (entry.before, entry.after))
    login(db, client, world.own.people["admin"])
    check_no_secrets(client.get("/api/audit"))


@pytest.mark.parametrize("caller", ("admin", "pm"))
def test_self_compensation_and_title_cannot_be_changed(db, client, world, caller):
    login(db, client, world.own.people[caller])
    employee = world.own.people[caller].employee
    before = client.get(f"/api/employees/{employee}").json()
    body = {"pay_type": "hourly", "amount_cents": 9999, "effective_date": "2026-11-30"}
    assert client.post(f"/api/employees/{employee}/compensations", json=body).status_code == 403
    assert client.patch(f"/api/employees/{employee}", json={"job_title": "Boss"}).status_code == 403
    after = client.get(f"/api/employees/{employee}").json()
    assert before["compensation"] == after["compensation"]
    assert before["job_title"] == after["job_title"]


def test_pm_audit_and_dashboard_show_only_their_own_actions(db, client, world):
    login(db, client, world.own.people["pm"])
    entries = client.get("/api/audit").json()
    assert entries and all(e["after"] == {"marker": "Own-pm"} for e in entries)
    assert "Own-admin" not in client.get("/api/dashboard").text
    login(db, client, world.own.people["admin"])
    entries = client.get("/api/audit").json()
    assert any(e["after"] == {"marker": "Own-admin"} for e in entries)
    assert any(e["after"] == {"marker": "Own-pm"} for e in entries)


@pytest.mark.parametrize("secure", (False, True))
def test_session_cookie_security_flags(db, client, world, monkeypatch, secure):
    settings = get_settings().model_copy(update={"session_cookie_secure": secure})
    monkeypatch.setattr("app.auth.sessions.get_settings", lambda: settings)
    response = client.post(
        "/api/auth/dev/login", json={"email": world.own.people["employee"].email}
    )
    assert response.status_code == 200
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie and "Path=/" in cookie
    assert f"Max-Age={settings.session_ttl_hours * 3600}" in cookie
    assert ("Secure" in cookie) is secure
    raw = response.cookies[settings.session_cookie_name]
    saved = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(raw)))
    assert saved is not None and saved.token_hash != raw
    logout = client.post("/api/auth/logout")
    assert "Max-Age=0" in logout.headers["set-cookie"]
    assert ("Secure" in logout.headers["set-cookie"]) is secure


def test_production_rejects_dev_defaults():
    from pydantic import ValidationError

    from app.config import Settings

    with pytest.raises(ValidationError):
        Settings(env="prod", _env_file=None)


@pytest.mark.parametrize(
    "setting,value",
    (
        ("encryption_key", "default"),
        ("dev_login_enabled", True),
        ("session_cookie_secure", False),
        ("storage_backend", "memory"),
    ),
)
def test_each_production_guard_fails_independently(setting, value):
    from cryptography.fernet import Fernet
    from pydantic import ValidationError

    from app.config import DEV_ENCRYPTION_KEY, Settings

    valid = {
        "env": "prod",
        "encryption_key": Fernet.generate_key().decode(),
        "dev_login_enabled": False,
        "session_cookie_secure": True,
        "storage_backend": "s3",
        "payments_webhook_secret": secrets.token_urlsafe(32),
    }
    assert Settings(**valid, _env_file=None).is_prod
    valid[setting] = DEV_ENCRYPTION_KEY if value == "default" else value
    with pytest.raises(ValidationError):
        Settings(**valid, _env_file=None)


@pytest.mark.parametrize(
    "path,method,body",
    (
        ("/api/auth/dev/users", "GET", None),
        ("/api/auth/dev/login", "POST", {"email": "any@fake.example"}),
    ),
)
@pytest.mark.parametrize("production,enabled", ((False, False), (True, False), (True, True)))
def test_dev_auth_is_hidden_when_disabled_or_in_production(
    client, monkeypatch, path, method, body, production, enabled
):
    settings = get_settings().model_copy(
        update={"env": "prod" if production else "test", "dev_login_enabled": enabled}
    )
    monkeypatch.setattr("app.routers.auth.get_settings", lambda: settings)
    response = client.request(method, path, **({"json": body} if body else {}))
    assert response.status_code == 404


@pytest.mark.parametrize("signature", (None, "incorrect"))
@pytest.mark.parametrize("caller", CALLERS)
def test_cookie_never_substitutes_for_webhook_signature(db, client, world, caller, signature):
    login(db, client, world.own.people.get(caller))
    headers = {SIGNATURE_HEADER: signature} if signature else {}
    response = client.post(
        "/api/webhooks/payments",
        json={"run_id": str(world.own.runs["processing"])},
        headers=headers,
    )
    assert response.status_code == 401 and response.json()["detail"]["code"] == "bad_signature"
    assert db.get(PayrollRun, world.own.runs["processing"]).state == RunState.PROCESSING


@pytest.mark.parametrize("webhook_secret", ("dev-webhook-secret", "", "   "))
def test_production_cannot_use_a_public_or_empty_payment_signing_secret(webhook_secret):
    from cryptography.fernet import Fernet
    from pydantic import ValidationError

    from app.config import Settings

    with pytest.raises(ValidationError, match="PAYMENTS_WEBHOOK_SECRET"):
        Settings(
            env="prod",
            encryption_key=Fernet.generate_key().decode(),
            dev_login_enabled=False,
            session_cookie_secure=True,
            storage_backend="s3",
            payments_webhook_secret=webhook_secret,
            _env_file=None,
        )


@pytest.mark.parametrize("caller", ("admin", "pm"))
def test_timesheet_self_approval_distinguishes_admin_from_pm(db, client, world, caller):
    login(db, client, world.own.people[caller])
    own = client.get("/api/me/timesheet")
    assert own.status_code == 200
    response = client.post(f"/api/timesheets/{own.json()['id']}/approve", json={})
    assert response.status_code == (200 if caller == "admin" else 403)


def test_admin_cannot_approve_the_run_they_submitted(db, client, world):
    login(db, client, world.own.people["admin"])
    path = f"/api/runs/{world.own.runs['draft']}"
    assert client.post(path + "/submit", json={}).status_code == 200
    response = client.post(path + "/approve", json={})
    assert (
        response.status_code == 409 and response.json()["detail"]["code"] == "separation_of_duties"
    )
    assert db.get(PayrollRun, world.own.runs["draft"]).state == RunState.SUBMITTED


@pytest.mark.parametrize("method", ("PATCH", "DELETE"))
def test_other_company_admin_does_not_satisfy_last_admin_rule(db, client, world, method):
    login(db, client, world.own.people["admin"])
    response = client.request(
        method,
        f"/api/members/{world.own.people['admin'].member}",
        **({"json": {"role": "employee"}} if method == "PATCH" else {}),
    )
    assert response.status_code == 409 and response.json()["detail"]["code"] == "last_admin"


@pytest.mark.parametrize("state", ("expired", "revoked", "removed", "invited", "unknown"))
def test_invalid_or_inactive_session_cannot_access_payroll(db, client, world, state):
    person = world.own.people["employee"]
    session = login(db, client, person)
    if state == "expired":
        session.expires_at = NOW
    elif state == "revoked":
        session.revoked_at = NOW
    elif state in {"removed", "invited"}:
        db.get(Membership, person.member).status = MembershipStatus(state)
    else:
        client.cookies.set(get_settings().session_cookie_name, "not-a-valid-session")
    db.flush()
    response = client.get("/api/runs")
    assert response.status_code == (403 if state in {"removed", "invited"} else 401)


def test_existing_cookie_obeys_role_changes(db, client, world):
    person = world.own.people["admin"]
    login(db, client, person)
    assert client.get("/api/employees").status_code == 200
    db.get(Membership, person.member).role = Role.EMPLOYEE
    db.flush()
    assert client.get("/api/employees").status_code == 403
    assert client.get("/api/me/paystubs").status_code == 200


def test_sensitive_columns_are_ciphertext_in_database(db, world):
    from sqlalchemy import text

    employee = world.own.people["employee"].employee
    stored_ssn = db.execute(
        text("SELECT ssn FROM employees WHERE id = :id"), {"id": employee}
    ).scalar_one()
    stored_account = db.execute(
        text("SELECT account_number FROM bank_accounts WHERE employee_id = :id"), {"id": employee}
    ).scalar_one()
    stored_ein = db.execute(
        text("SELECT ein FROM companies WHERE id = :id"), {"id": world.own.company}
    ).scalar_one()
    assert stored_ssn.startswith("gAAAA") and SSN not in stored_ssn
    assert stored_account.startswith("gAAAA") and ACCOUNT not in stored_account
    assert stored_ein.startswith("gAAAA") and "12-3456789" not in stored_ein


@pytest.mark.parametrize(
    "path",
    (
        "/api/me/personal",
        "/api/me/withholding",
        "/api/me/bank-account",
        "/api/me/timesheet/entries",
    ),
)
def test_self_service_ignores_injected_company_and_employee_ids(db, client, world, path):
    person = world.own.people["employee"]
    foreign = world.other.people["target"]
    login(db, client, person)
    case = next(c for c in CASES if c.path == path and c.method == "PUT")
    _, kwargs = request_for(case, world.own, "employee")
    kwargs["json"] = {
        **kwargs["json"],
        "company_id": str(world.other.company),
        "employee_id": str(foreign.employee),
    }
    response = client.put(path, **kwargs)
    assert response.status_code == 200, response.text
    output = response.json()
    if "employee_id" in output:
        assert output["employee_id"] == str(person.employee)
    else:
        from app.models import Withholding

        model = BankAccount if path.endswith("bank-account") else Withholding
        assert db.get(model, uuid.UUID(output["id"])).employee_id == person.employee
    db.expire_all()
    assert db.get(Employee, foreign.employee).first_name == "Othertarget"
    assert db.get(Timesheet, world.other.sheet).status == TimesheetStatus.APPROVED
    check_no_secrets(response)
