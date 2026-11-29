"""Paystub PDF download (PAY-3, TERM-2, D16). Task A-13.

Authorization FIRST, before touching storage:
- caller is the employee on that stub (actor.employee_id == item.employee_id), ACTIVE or FORMER;
- and the stub's company_id == actor.company_id (else 404, never reveal existence);
- the stub is final (a Paystub row exists) and pdf_object_key is set, else 409 "pdf_not_ready".
Then:
- GET .../pdf       -> PaystubPdfLink: presigned GET URL, valid settings.paystub_url_ttl_seconds (60),
                       signed against settings.s3_public_endpoint, Content-Disposition attachment.
- GET .../pdf/file  -> streams the bytes through the API (fallback if presigning misbehaves, e.g.
                       a phone that can't reach MinIO directly). Same authorization.
Both write nothing; no audit entry needed for an employee reading their own stub.
"""

import logging
import uuid

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters import get_storage
from app.adapters.storage import PAYSTUB_CONTENT_TYPE, StorageAdapter, StorageError
from app.auth.deps import Actor, require_employee_self
from app.config import get_settings
from app.db import get_db
from app.errors import AppError, Conflict
from app.models import Paystub
from app.models.enums import RunState
from app.paystubs.detail import visible_item_or_404
from app.schemas.paystubs import PaystubPdfLink

router = APIRouter(prefix="/api/me/paystubs", tags=["paystubs"])
log = logging.getLogger("forte.paystubs.download")


class StorageUnavailable(AppError):
    status_code = 503
    code = "storage_unavailable"


def _stored_paystub(db: Session, item_id: uuid.UUID, actor: Actor) -> Paystub:
    """Authorization FIRST (404 for anyone but this employee, in this company), then readiness."""
    item, run = visible_item_or_404(db, item_id, actor, employee_id=actor.employee_id)
    paystub = None
    if run.state == RunState.PAID:
        paystub = db.scalar(
            select(Paystub).where(
                Paystub.payroll_item_id == item.id,
                Paystub.company_id == actor.company_id,
                Paystub.employee_id == actor.employee_id,
            )
        )
    if paystub is None or paystub.pdf_object_key is None:
        raise Conflict(
            "The PDF for this paystub isn't ready yet. Check back in a few minutes.",
            code="pdf_not_ready",
        )
    return paystub


def _filename(paystub: Paystub) -> str:
    return f"Forte-paystub-{paystub.pay_date.isoformat()}.pdf"


@router.get("/{item_id}/pdf", response_model=PaystubPdfLink)
def paystub_pdf_link(
    item_id: uuid.UUID,
    actor: Actor = Depends(require_employee_self(allow_former=True)),
    db: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
) -> PaystubPdfLink:
    paystub = _stored_paystub(db, item_id, actor)
    assert paystub.pdf_object_key is not None
    filename = _filename(paystub)
    try:
        link = storage.presigned_get_url(
            paystub.pdf_object_key,
            ttl_seconds=get_settings().paystub_url_ttl_seconds,
            download_filename=filename,
        )
    except StorageError as exc:
        log.warning("Presigning failed for paystub %s: %s", paystub.id, exc)
        raise StorageUnavailable("Downloads are unavailable right now. Try again shortly.") from exc
    return PaystubPdfLink(url=link.url, expires_at=link.expires_at, filename=filename)


@router.get(
    "/{item_id}/pdf/file",
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
def paystub_pdf_file(
    item_id: uuid.UUID,
    actor: Actor = Depends(require_employee_self(allow_former=True)),
    db: Session = Depends(get_db),
    storage: StorageAdapter = Depends(get_storage),
) -> Response:
    paystub = _stored_paystub(db, item_id, actor)
    assert paystub.pdf_object_key is not None
    try:
        data = storage.get_object(paystub.pdf_object_key)
    except StorageError as exc:
        log.warning("Reading the PDF failed for paystub %s: %s", paystub.id, exc)
        raise StorageUnavailable("Downloads are unavailable right now. Try again shortly.") from exc
    return Response(
        content=data,
        media_type=PAYSTUB_CONTENT_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{_filename(paystub)}"',
            "Cache-Control": "private, no-store",
        },
    )
