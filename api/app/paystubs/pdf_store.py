"""Paystub PDF storage (A-13, PAY-3, D16). Render ONCE, store, never regenerate.

    store_pdfs_for_run(run_id)     called by the payments webhook right AFTER the PAID commit.
    store_missing_pdfs()           backfill: every Paystub whose PDF is still missing.
    python -m app.paystubs.pdf_store   (or `make paystub-pdfs`) runs the backfill.

Per paystub, in its own transaction:
  1. lock the row: SELECT ... WHERE pdf_object_key IS NULL FOR UPDATE SKIP LOCKED, so the webhook
     and a concurrent backfill never both render + upload the same stub (no stray S3 version);
  2. build the detail (A-06) -> render (A-12) -> put_object(paystub_object_key(company, paystub));
  3. UPDATE ... SET key, sha256, version_id, rendered_at WHERE pdf_object_key IS NULL; commit.
A stub that already has a key is never touched, so a stored PDF is never re-rendered, even after a
template or tax change. The DB trigger from migration 0001 makes the key set-once as a backstop.

Like the mock payments provider, this behaves like an external system: it owns its session and
commits per stub (the documented exception to "services never commit"). A failure on one stub is
logged, rolled back (pdf_object_key stays NULL) and the next stub is still tried. It never raises
for a storage/render failure, so it can never undo PAID.

`session_factory` returns a context manager that yields a Session (default: `SessionLocal`, which
closes on exit); tests pass one that yields the test session. `storage` defaults to get_storage().
"""

import argparse
import logging
import sys
import uuid
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, field

from sqlalchemy import ColumnElement, select, update
from sqlalchemy.orm import Session

from app import clock
from app.adapters import get_storage
from app.adapters.storage import PAYSTUB_CONTENT_TYPE, StorageAdapter, paystub_object_key
from app.db import SessionLocal
from app.models import PayrollItem, Paystub
from app.paystubs.detail import build_paystub_detail
from app.paystubs.pdf import render_paystub_pdf

log = logging.getLogger("forte.paystubs.pdf_store")

SessionFactory = Callable[[], AbstractContextManager[Session]]


def get_pdf_session_factory() -> SessionFactory:
    """FastAPI dependency (webhook), so tests can make the PDF step join the test transaction."""
    return SessionLocal


@dataclass
class StoreResult:
    stored: list[uuid.UUID] = field(default_factory=list)  # paystub ids stored by this call
    failed: list[uuid.UUID] = field(default_factory=list)  # left NULL; retry with the backfill


def store_pdfs_for_run(
    run_id: uuid.UUID,
    *,
    session_factory: SessionFactory | None = None,
    storage: StorageAdapter | None = None,
) -> StoreResult:
    """Render + store the PDF of every paystub of this run that doesn't have one yet."""
    return _store(Paystub.run_id == run_id, session_factory, storage)


def store_missing_pdfs(
    *,
    session_factory: SessionFactory | None = None,
    storage: StorageAdapter | None = None,
) -> StoreResult:
    """Backfill across all companies (system job, no actor): only stubs with no PDF yet."""
    return _store(None, session_factory, storage)


def _store(
    where: ColumnElement[bool] | None,
    session_factory: SessionFactory | None,
    storage: StorageAdapter | None,
) -> StoreResult:
    factory = session_factory or SessionLocal
    store = storage if storage is not None else get_storage()
    result = StoreResult()
    with factory() as session:
        query = select(Paystub.id).where(Paystub.pdf_object_key.is_(None))
        if where is not None:
            query = query.where(where)
        ids = session.scalars(query.order_by(Paystub.issued_at, Paystub.id)).all()
        for paystub_id in ids:
            try:
                if _store_one(session, store, paystub_id):
                    result.stored.append(paystub_id)
            except Exception:  # storage down, render bug, DB hiccup: leave NULL, keep going
                session.rollback()
                log.exception("Paystub PDF not stored for paystub %s; will retry later", paystub_id)
                result.failed.append(paystub_id)
    return result


def _store_one(session: Session, storage: StorageAdapter, paystub_id: uuid.UUID) -> bool:
    paystub = session.scalars(
        select(Paystub)
        .where(Paystub.id == paystub_id, Paystub.pdf_object_key.is_(None))
        .with_for_update(skip_locked=True)
    ).first()
    if paystub is None:  # already stored, or another worker holds it right now
        session.commit()
        return False
    item = session.get(PayrollItem, paystub.payroll_item_id)
    assert item is not None
    pdf = render_paystub_pdf(build_paystub_detail(session, item))
    key = paystub_object_key(paystub.company_id, paystub.id)
    obj = storage.put_object(key, pdf, PAYSTUB_CONTENT_TYPE)
    updated = session.execute(
        update(Paystub)
        .where(Paystub.id == paystub.id, Paystub.pdf_object_key.is_(None))
        .values(
            pdf_object_key=obj.key,
            pdf_sha256=obj.sha256,
            pdf_version_id=obj.version_id,
            pdf_rendered_at=clock.now(),
        )
    ).rowcount
    session.commit()
    return bool(updated)


def main(argv: Sequence[str] | None = None) -> int:
    argparse.ArgumentParser(
        description="Render + store paystub PDFs that are missing. Never re-renders a stored PDF."
    ).parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    result = store_missing_pdfs()
    print(f"Stored {len(result.stored)} paystub PDF(s); {len(result.failed)} failed.")
    return 1 if result.failed else 0


if __name__ == "__main__":
    sys.exit(main())
