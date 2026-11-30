from datetime import date
from typing import Annotated, Literal

from pydantic import Field


def register(server, call):
    @server.tool()
    def set_my_daily_hours(work_date: date, minutes: Annotated[int, Field(ge=0, le=1440)]) -> dict:
        """Replace my logged minutes on one work date. Zero removes the day's entry."""
        day = work_date.isoformat()
        sheet = call(
            "PUT",
            "/api/me/timesheet/entries",
            json={"entries": [{"work_date": day, "minutes": minutes}]},
        )
        saved = next(
            (entry["minutes"] for entry in sheet["entries"] if entry["work_date"] == day), 0
        )
        return {"work_date": day, "minutes": saved, "period_minutes": sheet["total_minutes"]}

    @server.tool()
    def get_team_hours(
        start_date: date | None = None,
        end_date: date | None = None,
        group_by: Literal["employee", "day", "status"] = "employee",
    ) -> dict:
        """Staff: total logged minutes in the open period, including unapproved entries. Both dates are inclusive."""
        params = {"group_by": group_by}
        if start_date:
            params["start_date"] = start_date.isoformat()
        if end_date:
            params["end_date"] = end_date.isoformat()
        return call("GET", "/api/reports/team-hours", params=params)

    @server.tool()
    def get_my_hours() -> dict:
        """Show my dated entries and total logged minutes for the open pay period."""
        return call("GET", "/api/reports/my-hours")

    @server.tool()
    def list_timesheets_to_review(view: Literal["open", "rejected", "zero_hours"] = "open") -> dict:
        """Staff: list open timesheets with logged time, rejected sheets, or hourly employees with zero logged hours."""
        return {"timesheets": call("GET", "/api/reports/timesheet-queue", params={"view": view})}
