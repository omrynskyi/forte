"""Run one local MCP connection as the configured Forte demo user."""

import os
from functools import partial
from urllib.parse import urlsplit

import httpx
from mcp.server.fastmcp import FastMCP

from forte_mcp import hours, payroll, paystubs


def request(client: httpx.Client, method: str, path: str, **kwargs):
    try:
        response = client.request(method, path, **kwargs)
    except httpx.RequestError as exc:
        message = "Check the local Forte API connection."
        if method != "GET":
            message += " The outcome may be unknown; verify before retrying."
        raise ValueError(message) from exc
    if not response.is_success:
        detail = (
            response.json().get("detail", {})
            if response.headers.get("content-type", "").startswith("application/json")
            else {}
        )
        message = detail.get("message") if isinstance(detail, dict) else None
        raise ValueError(f"Forte {response.status_code}: {message or 'Request rejected'}")
    return response.json()


def main():
    url = os.getenv("FORTE_MCP_API_URL", "http://127.0.0.1:8000")
    address = urlsplit(url)
    if (
        address.scheme not in {"http", "https"}
        or address.hostname not in {"localhost", "127.0.0.1", "::1"}
        or address.username
        or address.password
        or address.path.strip("/")
        or address.query
        or address.fragment
    ):
        raise SystemExit("FORTE_MCP_API_URL must be a loopback HTTP origin.")
    email = os.getenv("FORTE_MCP_DEMO_EMAIL")
    if not email:
        raise SystemExit("Set FORTE_MCP_DEMO_EMAIL to the seeded user's email.")
    with httpx.Client(base_url=url, trust_env=False, timeout=15) as client:
        try:
            request(client, "POST", "/api/auth/dev/login", json={"email": email})
        except ValueError as exc:
            raise SystemExit(
                f"Dev login failed. Check the seed and dev login setting. {exc}"
            ) from exc
        server = FastMCP("Forte")
        call = partial(request, client)
        hours.register(server, call)
        payroll.register(server, call)
        paystubs.register(server, call)
        server.run(transport="stdio")


if __name__ == "__main__":
    main()
