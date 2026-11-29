"""Payments webhook (D8). Task A-05. The ONLY code path that sets PAID or FAILED.

1. Read the raw body; verify X-Forte-Signature with settings.payments_webhook_secret
   (app.adapters.payments.verify_signature). Bad/missing -> 401.
2. Insert WebhookEvent(provider="mock", event_id). Duplicate event_id -> 200 {"status":"duplicate"}
   and do nothing else (replay safety).
3. Find the run by run_id AND idempotency_key. transition(MARK_PAID | MARK_FAILED, actor=None).
4. On PAID: create one Paystub per item (issued_at=now). FINAL runs: flip the employee's membership
   to FORMER. Commit.
5. AFTER the commit, render + store PDFs: app.paystubs.pdf_store.store_pdfs_for_run(run_id) (A-13).
   A storage failure must NOT undo PAID (money already moved); it leaves pdf_object_key NULL and is
   retried by `make paystub-pdfs` (A-13).
No auth cookie: this endpoint is called by the provider, not a browser.

If anything after step 2 fails (unknown run, illegal transition), the whole transaction rolls back,
including the WebhookEvent row, so the provider's redelivery of the same event is processed again.
"""

import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import clock
from app.adapters.payments import SIGNATURE_HEADER, verify_signature
from app.config import get_settings
from app.db import get_db
from app.errors import AppError, Unauthorized
from app.models import WebhookEvent
from app.payroll.payouts import PayoutEvent, apply_payout_event

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])

PROVIDER = "mock"


class _EventIn(BaseModel):
    event_id: str
    type: Literal["payout.paid", "payout.failed"]
    payout_id: str
    idempotency_key: uuid.UUID
    run_id: uuid.UUID
    failure_reason: str | None = None


class BadPayload(AppError):
    status_code = 422
    code = "bad_payload"


@router.post("/payments")
async def payments_webhook(request: Request, db: Session = Depends(get_db)) -> dict[str, str]:
    body = await request.body()
    secret = get_settings().payments_webhook_secret
    if not verify_signature(secret, body, request.headers.get(SIGNATURE_HEADER)):
        raise Unauthorized("Invalid webhook signature.", code="bad_signature")
    try:
        event_in = _EventIn.model_validate_json(body)
    except ValidationError as exc:
        raise BadPayload("The webhook body is not a valid payout event.") from exc
    # Sync DB work (row locks may wait on the approving request) off the event loop.
    return await run_in_threadpool(_process, db, event_in, json.loads(body))


def _process(db: Session, event_in: _EventIn, payload: dict) -> dict[str, str]:
    event = WebhookEvent(provider=PROVIDER, event_id=event_in.event_id, payload=payload)
    try:
        with db.begin_nested():
            db.add(event)
            db.flush()
    except IntegrityError:
        return {"status": "duplicate"}

    run = apply_payout_event(db, PayoutEvent(**event_in.model_dump()))
    event.processed_at = clock.now()
    db.commit()  # documented exception: PAID must be durable before the PDF step below.
    run_id = run.id  # noqa: F841 - used by A-13 below
    # A-13: store_pdfs_for_run(run_id)
    return {"status": "processed"}
