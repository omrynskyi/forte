"""Run against a fresh local demo scene. Writes Tomas's Monday total through stdio."""

import asyncio
import json
import os
import sys
from contextlib import asynccontextmanager

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


@asynccontextmanager
async def connection(api, name):
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "forte_mcp"],
        env={"FORTE_MCP_API_URL": api, "FORTE_MCP_DEMO_EMAIL": f"{name}@larkspur.example"},
    )
    async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as session:
        await session.initialize()
        yield session


async def call(session, name, **arguments):
    result = await session.call_tool(name, arguments)
    if result.isError:
        raise RuntimeError(result.content)
    return (
        result.structuredContent
        if result.structuredContent is not None
        else json.loads(result.content[0].text)
    )


async def rehearse(api):
    with httpx.Client(base_url=api, trust_env=False) as browser:
        browser.post(
            "/api/auth/dev/login", json={"email": "tomas@larkspur.example"}
        ).raise_for_status()
        sheet = browser.get("/api/me/timesheet").raise_for_status().json()
        monday = sheet["pay_period"]["start_date"]
        dates = {"start_date": monday, "end_date": monday}
        async with connection(api, "ana") as manager:
            baseline = await call(manager, "get_team_hours", **dates)
            if baseline["total_minutes"] != 1440:
                raise ValueError("Start from a fresh demo scene.")
        print(f"{monday} | Ana | Monday baseline: 1440 minutes", flush=True)
        async with connection(api, "tomas") as employee:
            for _ in range(2):
                saved = await call(employee, "set_my_daily_hours", work_date=monday, minutes=450)
                if saved["period_minutes"] != 4290 or saved["minutes"] != 450:
                    raise ValueError(saved)
            denied = await employee.call_tool("get_team_hours", dates)
            if not denied.isError or "403" not in str(denied.content):
                raise ValueError("Expected employee role denial")
        verified = browser.get("/api/me/timesheet").raise_for_status().json()
        daily = [e["minutes"] for e in verified["entries"] if e["work_date"] == monday]
        if daily != [450] or verified["total_minutes"] != 4290:
            raise ValueError("Independent API verification failed")
        print(
            "Tomas | employee write repeated; one 450-minute entry, 4290 period minutes. Team report denied (403).",
            flush=True,
        )
        async with connection(api, "ana") as manager:
            report = await call(manager, "get_team_hours", **dates)
            people = {r["label"]: r["minutes"] for r in report["groups"]}
            if (
                people != {"Tomas Weber": 450, "Jun Okafor": 480, "Devon Park": 480}
                or report["total_minutes"] != 1410
            ):
                raise ValueError(report)
            print(f"Ana | {people} | Monday team total: 1410 minutes (23h 30m)", flush=True)


if __name__ == "__main__":
    asyncio.run(rehearse(os.getenv("FORTE_MCP_API_URL", "http://127.0.0.1:8000")))
