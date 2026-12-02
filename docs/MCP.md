# Present the local hours demo

Install Docker Compose, uv, Node/npm, make and Claude Desktop. In a disposable local Forte checkout, run `make setup`, then `make seed scene=demo`. Seeding replaces the local database. Copy the printed rehearsal Monday. Start `make api` and `make web` in separate terminals.

In Claude Desktop open Settings → Developer → Edit Config. Add the following server to your configuration, substituting the absolute path from `command -v uv` and the absolute path to the checkout's api directory.

```json
{"mcpServers":{"forte":{"command":"/absolute/path/to/uv","args":["--directory","/absolute/path/to/forte/api","run","python","-m","forte_mcp"],"env":{"FORTE_MCP_API_URL":"http://127.0.0.1:8000","FORTE_MCP_DEMO_EMAIL":"tomas@larkspur.example"}}}}
```

1. Fully quit and reopen Claude Desktop. Start a fresh chat. Ask “Set my total logged time for Monday, YYYY-MM-DD, to 7 hours 30 minutes.” Use the printed date. Expect 450 minutes.
2. At http://localhost:3000/dev select Tomas Weber, then open http://localhost:3000/me/hours. Refresh. Show 7.5 hours for Monday and 71.5 hours for the period.
3. Edit the desktop configuration email to `ana@larkspur.example`. Fully quit, reopen and start a fresh chat. The browser session is independent. Ask “Show the team's logged hours by employee for YYYY-MM-DD, including open and approved hours.” Expect Tomas 7h 30m, Devon and Jun 8h each, total 23h 30m.
4. Quit the client, reseed with `make seed scene=demo`, restore Tomas's email, and sign back into the browser. The Monday baseline is 24h again.

For automated verification on a freshly seeded local API, from the api directory run `uv run python -m forte_mcp.rehearse`. This performs the write twice, verifies the saved entry through a separate API login, checks an employee denial and queries the manager report through a new stdio process. Reseed afterward before presenting.

## Verified protocol flow

Run `cd api && uv run pytest -s tests/test_mcp_protocol.py` on Linux or macOS with local PostgreSQL running. The suite provisions, migrates, seeds and drops a temporary database using the test database credentials (requires CREATEDB). It starts an HTTP API on loopback, then starts employee and manager MCP subprocesses. It covers all ten tools, duplicate writes, role and tenant boundaries, expired sessions and the previous paid run. The regular CI API test job includes this suite.

[Watch the local protocol and Forte browser rehearsal](media/local-mcp-demo.mp4). The recording uses the Python SDK as the MCP client and Chromium for the independent employee UI check. At 0:03 Tomas sets Monday, at 0:08 Forte shows the saved hours, at 0:16 Ana sees the team total, and at 0:26 the submitted run appears in the audit feed. A separate teammate should repeat the desktop-client steps above on their laptop before signing off on presenter readiness.

If the demo seed reports `NoSuchBucket`, check the output of `docker compose logs minio-init`. For this hours rehearsal you can run `FORTE_STORAGE_BACKEND=memory make seed scene=demo` and `FORTE_STORAGE_BACKEND=memory make api` on the disposable demo database. This exercises the same payroll API and Postgres writes. Stored PDF downloads require the versioned MinIO bucket.
