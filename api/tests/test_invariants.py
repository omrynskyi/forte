"""A-10: payroll invariants (PRD success metrics: accuracy to the cent, 100% state machine).

Three parts:

1. Money invariants (NFR-2), checked by Hypothesis over random teams and hours, through the real
   run builder and the mock tax provider: every item has net = gross - the five withheld lines,
   employer cost = gross + the five employer lines, integer cents, nothing negative, withholding
   never above gross; every run's six totals equal the sums of its items; and every item's tax
   lines equal what the tax provider returns for the same request, to the cent.
   `assert_run_invariants` is shared with test_e2e_journeys.py, which applies it to the regular,
   correction and final runs of the full lifecycle.

2. State-machine coverage. Every (state, action) pair in TRANSITIONS has a DRIVER below that fires
   it through the path the app really uses (HTTP endpoint for human actions, approve hand-off and
   signed webhook for system actions). Which pairs were exercised is read back from the audit log
   (every transition writes RUN_TRANSITIONED with before/after state and the action), so the test
   fails if a pair is added to TRANSITIONS without a driver, or if a driver stops reaching it.

3. Every pair NOT in TRANSITIONS is rejected (409 illegal_transition, state and audit untouched),
   and every legal pair rejects the wrong kind of actor (403).
"""

import dataclasses
import json
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.adapters import get_payments_provider
from app.adapters.mock.payments import MockPaymentsProvider
from app.adapters.mock.tax import MockTaxProvider
from app.adapters.payments import SIGNATURE_HEADER, sign
from app.adapters.tax import TaxRequest
from app.auth.deps import Actor
from app.config import get_settings
from app.errors import Conflict, Forbidden
from app.main import app
from app.models import AuditLog, PayrollItem, PayrollRun, TimeEntry, Timesheet, Withholding
from app.models.enums import (
    CaFilingStatus,
    FedFilingStatus,
    MembershipStatus,
    PayType,
    Role,
    RunState,
    RunType,
    TimesheetStatus,
)
from app.money import PERIODS_PER_YEAR
from app.payroll.builder import apply_tax_result, build_regular_run
from app.payroll.state_machine import transition
from app.payroll.states import TERMINAL_STATES, TRANSITIONS, RunAction, actions_from
from app.paystubs.pdf_store import get_pdf_session_factory
from tests import factories as f

# Pay Fri Dec 11 2026 -> period Mon Nov 23 .. Sun Dec 6 (10 workdays). Built on Mon Dec 7.
PAY_DATE = date(2026, 12, 11)
AS_OF = date(2026, 12, 7)
FIXED_NOW = datetime(2026, 12, 7, 18, 0, tzinfo=UTC)

EMPLOYEE_LINES = (
    "fed_income_tax_cents",
    "social_security_cents",
    "medicare_cents",
    "ca_pit_cents",
    "ca_sdi_cents",
)
EMPLOYER_LINES = (
    "employer_social_security_cents",
    "employer_medicare_cents",
    "futa_cents",
    "ca_sui_cents",
    "ca_ett_cents",
)
ITEM_MONEY = (
    "rate_cents",
    "gross_cents",
    *EMPLOYEE_LINES,
    "deductions_cents",
    "net_cents",
    *EMPLOYER_LINES,
    "employer_cost_cents",
)
RUN_TOTALS = (
    "total_gross_cents",
    "total_employee_taxes_cents",
    "total_deductions_cents",
    "total_net_cents",
    "total_employer_taxes_cents",
    "total_company_cost_cents",
)


def _is_cents(value: object) -> bool:
    return type(value) is int  # not float, not Decimal, not bool


def assert_run_invariants(db: Session, run: PayrollRun) -> list[PayrollItem]:
    """NFR-2 for one run, read back from the database. Returns the run's items.

    The sums are spelled out line by line here on purpose (not via builder helpers), so a bug in
    the builder's own helpers can't make this check agree with it."""
    db.flush()
    db.refresh(run)
    items = list(db.scalars(select(PayrollItem).where(PayrollItem.run_id == run.id)))
    for item in items:
        db.refresh(item)
        for col in ITEM_MONEY:
            value = getattr(item, col)
            assert _is_cents(value), f"{col}={value!r} is not integer cents"
            assert value >= 0, f"{col}={value} is negative"
        assert item.minutes is None or (_is_cents(item.minutes) and item.minutes >= 0)
        withheld = sum(getattr(item, col) for col in EMPLOYEE_LINES)
        employer = sum(getattr(item, col) for col in EMPLOYER_LINES)
        assert item.deductions_cents == 0  # no deductions in the MVP
        assert withheld <= item.gross_cents, "withholding exceeds gross"
        assert item.net_cents == item.gross_cents - withheld - item.deductions_cents
        assert item.employer_cost_cents == item.gross_cents + employer

    expected = {
        "total_gross_cents": sum(i.gross_cents for i in items),
        "total_employee_taxes_cents": sum(
            sum(getattr(i, col) for col in EMPLOYEE_LINES) for i in items
        ),
        "total_deductions_cents": sum(i.deductions_cents for i in items),
        "total_net_cents": sum(i.net_cents for i in items),
        "total_employer_taxes_cents": sum(
            sum(getattr(i, col) for col in EMPLOYER_LINES) for i in items
        ),
        "total_company_cost_cents": sum(i.employer_cost_cents for i in items),
    }
    actual = {col: getattr(run, col) for col in RUN_TOTALS}
    assert all(_is_cents(v) and v >= 0 for v in actual.values()), actual
    assert actual == expected
    return items


# --- 1. money invariants -------------------------------------------------------------------

filing = st.fixed_dictionaries(
    {
        "fed_filing_status": st.sampled_from(list(FedFilingStatus)),
        "fed_multiple_jobs": st.booleans(),
        "fed_dependents_cents": st.sampled_from([0, 200_000, 400_000, 2_000_000]),
        # Extras big enough to hit the "take-home never below $0" floor now and then.
        "fed_extra_cents": st.one_of(st.just(0), st.integers(0, 400_000)),
        "ca_filing_status": st.sampled_from(list(CaFilingStatus)),
        "ca_allowances": st.integers(0, 20),
        "ca_extra_cents": st.one_of(st.just(0), st.integers(0, 150_000)),
    }
)

member_spec = st.fixed_dictionaries(
    {
        "pay_type": st.sampled_from([PayType.HOURLY, PayType.SALARY]),
        "hourly_cents": st.integers(1, 25_000),  # $0.01 .. $250.00 an hour
        "annual_cents": st.integers(100, 50_000_000),  # $1 .. $500k a year
        "minutes": st.integers(0, 14 * 480),  # up to 8 h a day for the whole period
        # Mostly long-tenured; sometimes hired mid-period (salary proration).
        "hire_offset_days": st.one_of(st.just(-200), st.integers(-30, 13)),
        "onboarded": st.sampled_from([True, True, True, False]),  # mostly ready, some blockers
        "withholding": filing,
    }
)


def _hours(db: Session, emp, period, minutes: int) -> None:
    sheet = Timesheet(
        company_id=emp.company_id,
        employee_id=emp.id,
        pay_period_id=period.id,
        status=TimesheetStatus.APPROVED,
    )
    db.add(sheet)
    db.flush()
    day = 0
    while minutes > 0:
        m = min(minutes, 480)
        db.add(
            TimeEntry(
                company_id=emp.company_id,
                timesheet_id=sheet.id,
                work_date=period.start_date + timedelta(days=day),
                minutes=m,
            )
        )
        minutes -= m
        day += 1
    db.flush()


@pytest.fixture
def frozen(monkeypatch):
    monkeypatch.setattr(clock, "now", lambda: FIXED_NOW)


@settings(
    max_examples=15,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture, HealthCheck.too_slow],
)
@given(team=st.lists(member_spec, min_size=1, max_size=6))
def test_random_team_run_is_exact_to_the_cent(db, frozen, team):
    """Random team + hours -> real builder -> every invariant holds, and every item's tax lines
    are exactly what the provider returns for that request (PRD: accuracy to the cent)."""
    savepoint = db.begin_nested()  # each example starts clean; the test's outer tx stays open
    try:
        company = f.make_company(db)
        period = f.make_pay_period(db, company, PAY_DATE)
        specs = {}
        for n, spec in enumerate(team):
            emp = f.make_employee(
                db,
                company,
                f"Hypo{n}",
                "Tester",
                pay_type=spec["pay_type"],
                amount_cents=spec["hourly_cents"]
                if spec["pay_type"] == PayType.HOURLY
                else spec["annual_cents"],
                onboarded=spec["onboarded"],
                hire_date=period.start_date + timedelta(days=spec["hire_offset_days"]),
            )
            if spec["onboarded"]:
                wh = db.scalars(select(Withholding).where(Withholding.employee_id == emp.id)).one()
                for key, value in spec["withholding"].items():
                    setattr(wh, key, value)
            if spec["pay_type"] == PayType.HOURLY and spec["minutes"]:
                _hours(db, emp, period, spec["minutes"])
            specs[emp.id] = spec
        db.flush()
        run = PayrollRun(
            company_id=company.id,
            run_type=RunType.REGULAR,
            pay_period_id=period.id,
            pay_date=period.pay_date,
        )
        db.add(run)
        db.flush()

        blockers = build_regular_run(db, run, MockTaxProvider(), AS_OF)

        items = assert_run_invariants(db, run)
        assert {b.employee_id for b in blockers} == {
            e for e, s in specs.items() if not s["onboarded"]
        }
        assert {i.employee_id for i in items} <= {e for e, s in specs.items() if s["onboarded"]}
        # Accuracy to the cent: replay each item's request against the provider.
        for item in items:
            wh = specs[item.employee_id]["withholding"]
            [expected] = MockTaxProvider().calculate(
                [
                    TaxRequest(
                        employee_id=item.employee_id,
                        pay_date=run.pay_date,
                        gross_cents=item.gross_cents,
                        pay_periods_per_year=PERIODS_PER_YEAR["biweekly"],
                        **wh,
                    )
                ]
            )
            for col in (*EMPLOYEE_LINES, *EMPLOYER_LINES):
                assert getattr(item, col) == getattr(expected, col), col
            assert item.gross_cents > 0
    finally:
        savepoint.rollback()


@settings(max_examples=150, deadline=None)
@given(gross=st.integers(0, 10_000_000), wh=filing)
def test_tax_math_never_breaks_an_item(gross, wh):
    """No DB: the provider + apply_tax_result over a wide gross range (cheap, many examples)."""
    emp_id = uuid.uuid4()
    [result] = MockTaxProvider().calculate(
        [
            TaxRequest(
                employee_id=emp_id,
                pay_date=PAY_DATE,
                gross_cents=gross,
                pay_periods_per_year=26,
                **wh,
            )
        ]
    )
    item = PayrollItem(employee_id=emp_id, gross_cents=gross, deductions_cents=0)
    apply_tax_result(item, result)
    withheld = sum(getattr(item, col) for col in EMPLOYEE_LINES)
    employer = sum(getattr(item, col) for col in EMPLOYER_LINES)
    for col in (*EMPLOYEE_LINES, *EMPLOYER_LINES, "net_cents", "employer_cost_cents"):
        assert _is_cents(getattr(item, col)) and getattr(item, col) >= 0, col
    assert withheld <= gross
    assert item.net_cents == gross - withheld
    assert item.employer_cost_cents == gross + employer


# --- 2. state machine: every legal transition through its real path -------------------------


class Webhooks:
    """Collects the mock provider's signed webhooks instead of POSTing to localhost:8000."""

    def __init__(self) -> None:
        self.sent: list[tuple[bytes, str]] = []

    def __call__(self, body: bytes, signature: str) -> None:
        self.sent.append((body, signature))


@pytest.fixture
def wired(db: Session):
    """Mock payments and the PDF store, both joined to the test transaction."""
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


@dataclasses.dataclass
class Cast:
    company: object
    employee: object
    admin: object  # approves (never the submitter)
    manager: object  # submits


@pytest.fixture
def cast(db) -> Cast:
    company = f.make_company(db)
    return Cast(
        company=company,
        employee=f.make_employee(db, company),
        admin=f.make_member(db, company, Role.ADMIN),
        manager=f.make_member(db, company, Role.PAYROLL_MANAGER),
    )


def _run_in(db, cast: Cast, state: RunState) -> PayrollRun:
    submitted = state not in (RunState.DRAFT,)
    return f.make_run(
        db,
        cast.company,
        state=state,
        employees=[cast.employee],
        submitted_by=cast.manager if submitted else None,
    )


def _webhook(client, run: PayrollRun, kind: str):
    payload = {
        "event_id": f"evt_{uuid.uuid4().hex}",
        "type": kind,
        "payout_id": f"po_{uuid.uuid4().hex[:12]}",
        "idempotency_key": str(run.idempotency_key),
        "run_id": str(run.id),
    }
    if kind == "payout.failed":
        payload["failure_reason"] = "Account closed (R02)."
    body = json.dumps(payload).encode()
    sig = sign(get_settings().payments_webhook_secret, body)
    return client.post("/api/webhooks/payments", content=body, headers={SIGNATURE_HEADER: sig})


def _post(path: str, who: str) -> Callable:
    def drive(client, as_actor, cast, run):
        as_actor(getattr(cast, who))
        return client.post(f"/api/runs/{run.id}/{path}", json={"note": "A-10 coverage"})

    return drive


def _hook(kind: str) -> Callable:
    def drive(client, as_actor, cast, run):
        as_actor(None)  # the provider calls the webhook; nobody is signed in
        return _webhook(client, run, kind)

    return drive


S, A = RunState, RunAction
# One driver per TRANSITIONS key: the real way the app fires it.
DRIVERS: dict[tuple[RunState, RunAction], Callable] = {
    (S.DRAFT, A.SUBMIT): _post("submit", "manager"),
    (S.SUBMITTED, A.RETURN_TO_DRAFT): _post("return-to-draft", "manager"),
    (S.DRAFT, A.CANCEL): _post("cancel", "admin"),
    (S.SUBMITTED, A.CANCEL): _post("cancel", "admin"),
    # Approve = APPROVE + the system's START_PROCESSING hand-off in one request.
    (S.SUBMITTED, A.APPROVE): _post("approve", "admin"),
    # An APPROVED run (left by a payments outage) is handed off again by re-POSTing approve.
    (S.APPROVED, A.START_PROCESSING): _post("approve", "admin"),
    (S.PROCESSING, A.MARK_PAID): _hook("payout.paid"),
    (S.PROCESSING, A.MARK_FAILED): _hook("payout.failed"),
    (S.FAILED, A.RETRY): _post("retry", "admin"),
}


def _transitions_logged(db: Session, company_id) -> set[tuple[RunState, RunAction]]:
    """Read back which (from_state, action) pairs fired, and check each landed where the table
    says. The audit log is the recorder: transition() writes one row per state change."""
    rows = db.scalars(
        select(AuditLog).where(
            AuditLog.company_id == company_id, AuditLog.action == "run.transitioned"
        )
    ).all()
    seen = set()
    for row in rows:
        pair = (RunState(row.before["state"]), RunAction(row.after["action"]))
        assert pair in TRANSITIONS, f"audit shows an illegal transition {pair}"
        assert RunState(row.after["state"]) == TRANSITIONS[pair][0], pair
        seen.add(pair)
    return seen


def test_drivers_cover_the_table_exactly():
    """Adding a transition to states.py without a driver here fails this test."""
    assert set(DRIVERS) == set(TRANSITIONS)


def test_every_transition_is_exercised_through_the_app(client, db, as_actor, cast, wired):
    for (state, action), drive in DRIVERS.items():
        run = _run_in(db, cast, state)
        response = drive(client, as_actor, cast, run)
        assert response.status_code == 200, (state, action, response.text)
        db.expire_all()
        run = db.get(PayrollRun, run.id)
        expected = TRANSITIONS[(state, action)][0]
        if (state, action) in {(S.SUBMITTED, A.APPROVE), (S.APPROVED, A.START_PROCESSING)}:
            # The mock accepted the payout, so the run moved on to PROCESSING; its webhook is
            # collected, not delivered (delivering it is the MARK_PAID driver's job).
            assert run.state == RunState.PROCESSING
        else:
            assert run.state == expected, (state, action)

    exercised = _transitions_logged(db, cast.company.id)
    missing = set(TRANSITIONS) - exercised
    assert not missing, f"transitions never exercised: {sorted(missing)}"
    assert exercised == set(TRANSITIONS)


def test_every_state_is_reachable_and_terminal_states_are_final():
    reachable, frontier = {S.DRAFT}, [S.DRAFT]
    while frontier:
        state = frontier.pop()
        for action in actions_from(state):
            nxt = TRANSITIONS[(state, action)][0]
            if nxt not in reachable:
                reachable.add(nxt)
                frontier.append(nxt)
    assert reachable == set(RunState)
    for state in RunState:
        assert (actions_from(state) == []) == (state in TERMINAL_STATES), state


# --- 3. illegal pairs and wrong actors -----------------------------------------------------

ILLEGAL = [(s, a) for s in RunState for a in RunAction if (s, a) not in TRANSITIONS]


def test_every_illegal_pair_is_rejected_and_changes_nothing(db, cast):
    assert len(ILLEGAL) == len(RunState) * len(RunAction) - len(TRANSITIONS)
    admin = f.actor_for(db, cast.admin)
    for state, action in ILLEGAL:
        run = _run_in(db, cast, state)
        before = db.scalars(select(AuditLog.id).where(AuditLog.entity_id == str(run.id))).all()
        # The most privileged caller that could ever fire this action.
        who = None if action in (A.START_PROCESSING, A.MARK_PAID, A.MARK_FAILED) else admin
        with pytest.raises(Conflict) as err:
            transition(db, run.id, action, actor=who)
        assert err.value.code == "illegal_transition", (state, action)
        db.refresh(run)
        assert run.state == state
        after = db.scalars(select(AuditLog.id).where(AuditLog.entity_id == str(run.id))).all()
        assert after == before


HUMAN_ENDPOINTS = {
    A.SUBMIT: "submit",
    A.RETURN_TO_DRAFT: "return-to-draft",
    A.CANCEL: "cancel",
    A.APPROVE: "approve",
    A.RETRY: "retry",
}


def test_illegal_human_actions_are_409_over_http(client, db, as_actor, cast, wired):
    as_actor(cast.admin)
    for state, action in ILLEGAL:
        path = HUMAN_ENDPOINTS.get(action)
        if path is None or (state, action) == (S.APPROVED, A.APPROVE):
            continue  # system actions have no endpoint; approve on APPROVED is the hand-off retry
        run = _run_in(db, cast, state)
        r = client.post(f"/api/runs/{run.id}/{path}", json={})
        assert r.status_code == 409, (state, action, r.text)
        db.refresh(run)
        assert run.state == state


@pytest.mark.parametrize("pair", sorted(TRANSITIONS, key=str), ids=lambda p: f"{p[0]}-{p[1]}")
def test_wrong_actor_is_rejected(db, cast, pair):
    state, action = pair
    _, who = TRANSITIONS[pair]
    admin = f.actor_for(db, cast.admin)
    manager = f.actor_for(db, cast.manager)
    former = dataclasses.replace(admin, status=MembershipStatus.FORMER)
    wrong: list[Actor | None] = {
        "system": [admin, manager],
        "admin": [None, manager, former],
        "staff": [None, former],
    }[who]
    for actor in wrong:
        run = _run_in(db, cast, state)
        with pytest.raises(Forbidden):
            transition(db, run.id, action, actor=actor)
        db.refresh(run)
        assert run.state == state


def test_allowed_actions_never_offer_system_or_illegal_actions(client, db, as_actor, cast):
    as_actor(cast.admin)
    for state in RunState:
        run = _run_in(db, cast, state)
        allowed = client.get(f"/api/runs/{run.id}").json()["allowed_actions"]
        for action in allowed:
            pair = (state, RunAction(action))
            assert pair in TRANSITIONS and TRANSITIONS[pair][1] != "system", pair
