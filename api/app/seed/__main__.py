"""Demo data.   uv run python -m app.seed <scene>      (or: make seed scene=<scene>)

Every scene WIPES the database (and the in-bucket paystub PDFs it created), then builds from
scratch. Output is deterministic except for dates, which are computed relative to today so the
demo works on any day. The people and numbers are in docs/DEMO.md#seed-data.

  empty      schema only.
  demo       (B-09) Larkspur Bakery: Admin Isabel Moreno, PM Ana Lindqvist, funding account,
             biweekly schedule, 6 onboarded employees + 2 invited-not-onboarded (Rosa, Sam).
             Current period: pay date = the first Friday >= today + 3 days; cutoff_at = now + 3h
             (so the countdown is live on stage). Hours logged for Devon (approved), Tomas (open),
             Jun (approved). The PREVIOUS period's regular run is already PAID, with
             paystubs and stored PDFs, so corrections and history have something to show.
  demo_paid  `demo` + Rosa/Sam onboarded, Rosa's 3 shifts and Tomas's hours approved,
             and the current run created, submitted, approved and PAID. Recovery
             checkpoint: if the live run fails on stage, load this and continue at Act 6.

Build data through the real services (builder, state machine, paid handler, PDF store), not raw
inserts for runs, so seeded runs obey the same rules as live ones. Never call this in prod.
"""

import argparse
import sys
from collections.abc import Sequence

from sqlalchemy.exc import SQLAlchemyError

from app.adapters.storage import StorageError
from app.seed.history import store_seed_pdfs
from app.seed.scenes import cleanup_seed_objects, format_summary, guard_seed_environment, seed_scene


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Reset fake local data and load a demo scene (never production)."
    )
    parser.add_argument(
        "scene", choices=("empty", "demo", "demo_paid"), help="Fake demo starting point"
    )
    args = parser.parse_args(argv)
    try:
        guard_seed_environment()
    except RuntimeError as exc:
        parser.error(str(exc))
    # Validate the environment before opening a session or touching storage.
    from app.db import SessionLocal

    try:
        with SessionLocal.begin() as db:
            result = seed_scene(db, args.scene)
    except (SQLAlchemyError, RuntimeError, OSError) as exc:
        print(
            f"Seed failed ({type(exc).__name__}). Check database, email and storage services.",
            file=sys.stderr,
        )
        return 1
    # Object storage is external: only purge old referenced PDFs after the DB reset commits.
    failed = False
    try:
        cleanup_seed_objects(result.old_pdf_keys)
    except (StorageError, OSError) as exc:
        print(
            f"Scene committed, but old PDF cleanup failed ({type(exc).__name__}). "
            f"Retry cleanup for keys: {result.old_pdf_keys}",
            file=sys.stderr,
        )
        failed = True
    try:
        stored = store_seed_pdfs(result)
    except (RuntimeError, StorageError, OSError, SQLAlchemyError) as exc:
        print(
            f"Scene committed, but paystub PDF storage failed ({type(exc).__name__}). "
            "Paid runs are retained. Retry with make paystub-pdfs.",
            file=sys.stderr,
        )
        failed = True
    if failed:
        return 1
    print(format_summary(result))
    if result.data is not None:
        print(f"Stored {stored} paystub PDF(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
