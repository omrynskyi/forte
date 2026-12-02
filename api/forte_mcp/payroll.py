from uuid import UUID


def register(server, call):
    @server.tool()
    def get_payroll_readiness() -> dict:
        """Staff: check the upcoming cutoff, run status, timesheet counts and employee setup blockers."""
        dashboard = call("GET", "/api/dashboard")
        return {
            key: dashboard[key]
            for key in (
                "company_name",
                "current_run",
                "next_period",
                "cutoff_at",
                "at_risk",
                "timesheets",
                "not_ready",
                "setup",
            )
        }

    @server.tool()
    def get_run_review(run_id: UUID) -> dict:
        """Staff: review a specific run's totals, blockers, state and permitted next actions."""
        run = call("GET", f"/api/runs/{run_id}")
        return {
            key: run[key]
            for key in (
                "id",
                "state",
                "pay_date",
                "employee_count",
                "totals",
                "blockers",
                "timesheets_unapproved",
                "allowed_actions",
            )
        }

    @server.tool()
    def get_run_activity(run_id: UUID) -> dict:
        """Staff: list visible audit summaries for one payroll run, newest first (up to 100)."""
        call("GET", f"/api/runs/{run_id}")
        rows = call(
            "GET", "/api/audit", params={"entity_type": "payroll_run", "entity_id": str(run_id)}
        )
        return {
            "activity": [
                {key: row[key] for key in ("created_at", "actor_name", "action", "summary")}
                for row in rows
            ]
        }

    @server.tool()
    def submit_run_for_review(run_id: UUID) -> dict:
        """Submit a draft for approval once. If the outcome is unknown, check get_run_review before retrying."""
        run = call("POST", f"/api/runs/{run_id}/submit", json={})
        return {key: run[key] for key in ("id", "state", "submitted_at", "allowed_actions")}
