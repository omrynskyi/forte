from uuid import UUID


def register(server, call):
    summary = ("id", "pay_date", "is_preview", "gross_cents", "net_cents")

    @server.tool()
    def list_my_paystubs() -> dict:
        """List my own preview and final paystubs, including pay dates and check IDs."""
        rows = call("GET", "/api/me/paystubs")
        return {"paystubs": [{key: row[key] for key in summary} for row in rows]}

    @server.tool()
    def get_my_paystub(item_id: UUID) -> dict:
        """Explain my check using its gross, earnings, taxes and net amounts in cents."""
        row = call("GET", f"/api/me/paystubs/{item_id}")
        return {
            key: row[key]
            for key in (
                *summary,
                "period_start",
                "period_end",
                "employee_taxes_cents",
                "earnings",
                "taxes",
                "headline",
            )
        }
