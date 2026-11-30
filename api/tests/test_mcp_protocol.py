"""Full stdio → HTTP → Postgres tests. Create a private database for committed writes."""

# ruff: noqa: S603 -- child commands use this interpreter and fixed module names.
import asyncio
import os
import socket
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, func, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app import clock
from app.models import AuthSession, Membership, Timesheet, User
from app.models.enums import MembershipStatus
from forte_mcp.rehearse import call, connection, rehearse
from tests import factories
from tests.conftest import TEST_DB

ROOT = Path(__file__).resolve().parents[1]
TOOLS = {
    "get_team_hours",
    "set_my_daily_hours",
    "get_my_hours",
    "list_timesheets_to_review",
    "get_payroll_readiness",
    "get_run_review",
    "get_run_activity",
    "submit_run_for_review",
    "get_my_paystub",
    "list_my_paystubs",
}


@pytest.fixture
def live_api():
    # A private generated identifier makes creation and teardown independent of the user's seed.
    name = "forte_mcp_" + uuid4().hex
    source = make_url(TEST_DB)
    admin = create_engine(source.set(database="postgres"), isolation_level="AUTOCOMMIT")
    url = source.set(database=name)
    env = {
        **os.environ,
        "FORTE_DATABASE_URL": url.render_as_string(hide_password=False),
        "FORTE_ENV": "test",
        "FORTE_STORAGE_BACKEND": "memory",
        "FORTE_EMAIL_SENDER": "console",
        "FORTE_DEV_LOGIN_ENABLED": "true",
    }
    with admin.connect() as conn:
        conn.exec_driver_sql(f'CREATE DATABASE "{name}"')
    engine = create_engine(url)
    try:
        for args in (["alembic", "upgrade", "head"], ["app.seed", "demo"]):
            subprocess.run(
                [sys.executable, "-m", *args], env=env, cwd=ROOT, check=True, capture_output=True
            )
        with closing(socket.socket()) as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            sock.listen()
            with subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "app.main:app", "--fd", str(sock.fileno())],
                env=env,
                cwd=ROOT,
                pass_fds=(sock.fileno(),),
                stdout=subprocess.DEVNULL,
            ) as proc:
                try:
                    api = f"http://127.0.0.1:{port}"
                    deadline = time.monotonic() + 15
                    while time.monotonic() < deadline:
                        try:
                            if httpx.get(api + "/api/health", timeout=0.5).is_success:
                                break
                        except httpx.TransportError:
                            pass
                        time.sleep(0.1)
                    else:
                        pytest.fail("Seeded API did not start")
                    yield api, engine
                finally:
                    proc.terminate()
                    proc.wait(timeout=10)
    finally:
        engine.dispose()
        with admin.connect() as conn:
            conn.exec_driver_sql(f'DROP DATABASE "{name}" WITH (FORCE)')
        admin.dispose()


async def denied(session, tool, status, **arguments):
    result = await session.call_tool(tool, arguments)
    assert result.isError and str(status) in str(result.content), result


async def exercise(api, engine):
    await rehearse(api)
    with Session(engine) as db, db.begin():
        company = factories.make_company(db, "Second bakery")
        foreign_run = str(factories.make_run(db, company).id)
    with httpx.Client(base_url=api) as staff:
        staff.post("/api/auth/dev/login", json={"email": "ana@larkspur.example"}).raise_for_status()
        async with connection(api, "tomas") as employee, connection(api, "ana") as manager:
            assert {t.name for t in (await employee.list_tools()).tools} == TOOLS
            own = await call(employee, "get_my_hours")
            assert own["total_minutes"] == 4290
            monday = own["start_date"]
            for group, expected in (
                ("day", {monday: 1410}),
                ("status", {"approved": 960, "open": 450}),
            ):
                report = await call(
                    manager, "get_team_hours", start_date=monday, end_date=monday, group_by=group
                )
                assert {r["label"]: r["minutes"] for r in report["groups"]} == expected
            await denied(manager, "get_team_hours", 422, start_date="2000-01-01")
            with Session(engine) as db:
                initial_sheets = db.scalar(select(func.count()).select_from(Timesheet))
            async with connection(api, "devon") as approved:
                await denied(approved, "set_my_daily_hours", 409, work_date=monday, minutes=90)
            queue = await call(manager, "list_timesheets_to_review")
            assert [r["employee_name"] for r in queue["timesheets"]] == ["Tomas Weber"]
            assert not (await call(manager, "list_timesheets_to_review", view="rejected"))[
                "timesheets"
            ]
            assert "Rosa Delgado" in [
                r["employee_name"]
                for r in (await call(manager, "list_timesheets_to_review", view="zero_hours"))[
                    "timesheets"
                ]
            ]
            with Session(engine) as db:
                assert db.scalar(select(func.count()).select_from(Timesheet)) == initial_sheets
            ready = await call(manager, "get_payroll_readiness")
            assert ready["current_run"] is None
            period = ready["next_period"]["id"]
            own_stub = (await call(employee, "list_my_paystubs"))["paystubs"][0]
            detail = await call(employee, "get_my_paystub", item_id=own_stub["id"])
            assert detail["net_cents"] == own_stub["net_cents"] and not detail["is_preview"]
            other_stub = staff.get("/api/me/paystubs").json()[0]
            await denied(employee, "get_my_paystub", 404, item_id=other_stub["id"])
            print(
                "PASS  personal hours, review queue, readiness and personal paystub access",
                flush=True,
            )
            run = (
                staff.post("/api/runs", json={"run_type": "regular", "pay_period_id": period})
                .raise_for_status()
                .json()
            )
            rid = run["id"]
            review = await call(manager, "get_run_review", run_id=rid)
            assert review["totals"] == run["totals"] and review["state"] == "draft"
            for name in ("get_run_review", "get_run_activity", "submit_run_for_review"):
                await denied(employee, name, 403, run_id=rid)
                await denied(manager, name, 404, run_id=foreign_run)
            for name in ("get_payroll_readiness", "list_timesheets_to_review"):
                await denied(employee, name, 403)
            assert (await call(manager, "submit_run_for_review", run_id=rid))[
                "state"
            ] == "submitted"
            await denied(manager, "submit_run_for_review", 409, run_id=rid)
            assert staff.get(f"/api/runs/{rid}").json()["state"] == "submitted"
            activity = (await call(manager, "get_run_activity", run_id=rid))["activity"]
            assert sum(e["action"] == "run.transitioned" for e in activity) == 1
            assert all(e["actor_name"] == "Ana Lindqvist" for e in activity)
            statuses = {
                r["employee_name"]: r["status"]
                for r in staff.get("/api/timesheets", params={"pay_period_id": period}).json()
            }
            assert statuses["Devon Park"] == statuses["Jun Okafor"] == "locked"
            print(
                "PASS  draft reviewed and submitted; duplicate denied; audit count 1; approved sheets locked",
                flush=True,
            )
            with Session(engine) as db, db.begin():
                member = db.scalar(
                    select(Membership)
                    .join(User, User.id == Membership.user_id)
                    .where(User.email == "tomas@larkspur.example")
                )
                member.status = MembershipStatus.FORMER
            assert (await call(employee, "get_my_paystub", item_id=own_stub["id"]))[
                "id"
            ] == own_stub["id"]
            await denied(employee, "get_my_hours", 403)
            with engine.begin() as conn:
                conn.execute(update(AuthSession).values(expires_at=clock.now()))
            await denied(employee, "list_my_paystubs", 401)
            print(
                "PASS  former employee retains own paystub; hours denied. All ten MCP tools exercised.",
                flush=True,
            )


def test_local_mcp_release(live_api):
    asyncio.run(exercise(*live_api))


def test_stdio_requires_local_api_and_known_identity(monkeypatch):
    from forte_mcp.__main__ import main

    monkeypatch.setenv("FORTE_MCP_API_URL", "https://example.com")
    with pytest.raises(SystemExit, match="loopback"):
        main()
    monkeypatch.setenv("FORTE_MCP_API_URL", "http://127.0.0.1:1")
    monkeypatch.delenv("FORTE_MCP_DEMO_EMAIL", raising=False)
    with pytest.raises(SystemExit, match="DEMO_EMAIL"):
        main()
    monkeypatch.setenv("FORTE_MCP_DEMO_EMAIL", "ana@larkspur.example")
    with pytest.raises(SystemExit, match="API connection"):
        main()
