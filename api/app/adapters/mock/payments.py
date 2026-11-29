"""Mock PaymentsProvider (D8). Task A-05.

submit_payout(request):
  - Opens its OWN session (SessionLocal) and commits, like an external system would.
  - If a MockPayout with request.idempotency_key exists, return its receipt unchanged (NFR-3).
  - Else insert MockPayout(status=pending, provider_payout_id="po_<short uuid>").
  - Schedule a callback after settings.mock_payout_delay_seconds (default 5) on a daemon
    threading.Timer: POST settings.api_base_url + "/api/webhooks/payments" with a signed body
    (app.adapters.payments.sign), type "payout.paid" or "payout.failed" per
    settings.mock_payout_outcome. Mark callback_sent_at.
  - Tests: set mock_payout_delay_seconds=0 and inject a `dispatch` callable so the test can
    deliver the webhook through the TestClient instead of real HTTP.

Retry semantics (one idempotency key = at most one transfer, ever):
  - existing payout PENDING: return it; its callback is already scheduled.
  - existing payout FAILED: the app retried (FAILED -> PROCESSING). Re-attempt the SAME row
    (back to pending) and schedule a new callback. Still one MockPayout row per key.
  - existing payout PAID: no money moves again; re-send a "payout.paid" event so the app converges.

With delay <= 0 the callback runs inline (no thread), so tests are deterministic. The callback
updates the payout's status and callback_sent_at in its own session BEFORE dispatching, the way a
real provider settles first and notifies second.
"""

import json
import logging
import threading
import uuid
from collections.abc import Callable
from typing import Literal

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.adapters.payments import SIGNATURE_HEADER, PayoutReceipt, PayoutRequest, sign
from app.config import get_settings
from app.db import SessionLocal
from app.models import MockPayout
from app.models.enums import PayoutStatus

log = logging.getLogger(__name__)

WEBHOOK_PATH = "/api/webhooks/payments"

# dispatch(body, signature): deliver one signed webhook. Default = real HTTP POST.
Dispatch = Callable[[bytes, str], None]
Outcome = Literal["paid", "failed"]


def http_dispatch(body: bytes, signature: str) -> None:
    url = get_settings().api_base_url.rstrip("/") + WEBHOOK_PATH
    try:
        httpx.post(
            url,
            content=body,
            headers={SIGNATURE_HEADER: signature, "Content-Type": "application/json"},
            timeout=10,
        )
    except httpx.HTTPError:
        # A real provider would retry; the run stays PROCESSING and is visible in the UI.
        log.exception("mock payments: webhook delivery to %s failed", url)


class MockPaymentsProvider:
    def __init__(
        self,
        *,
        session_factory: Callable[[], Session] = SessionLocal,
        dispatch: Dispatch | None = None,
        delay_seconds: float | None = None,
        outcome: Outcome | None = None,
    ) -> None:
        self.session_factory = session_factory
        self.dispatch: Dispatch = dispatch or http_dispatch
        self.delay_seconds = delay_seconds
        self.outcome = outcome

    def submit_payout(self, request: PayoutRequest) -> PayoutReceipt:
        settings = get_settings()
        outcome: Outcome = self.outcome or settings.mock_payout_outcome
        delay = (
            self.delay_seconds
            if self.delay_seconds is not None
            else settings.mock_payout_delay_seconds
        )

        with self.session_factory() as s:
            payout = s.scalar(
                select(MockPayout)
                .where(MockPayout.idempotency_key == request.idempotency_key)
                .with_for_update()
            )
            if payout is not None and payout.status == PayoutStatus.PENDING:
                s.commit()
                return _receipt(payout)
            if payout is None:
                payout = MockPayout(
                    idempotency_key=request.idempotency_key,
                    provider_payout_id=f"po_{uuid.uuid4().hex[:16]}",
                    run_id=request.run_id,
                    amount_cents=request.total_net_cents,
                    status=PayoutStatus.PENDING,
                )
                s.add(payout)
            elif payout.status == PayoutStatus.FAILED:
                payout.status = PayoutStatus.PENDING  # re-attempt the same transfer
            else:  # PAID: never pay twice; just tell the app again.
                outcome = "paid"
            s.commit()
            receipt = _receipt(payout)
            payout_id = payout.id

        self._schedule(delay, payout_id, request, receipt.provider_payout_id, outcome)
        return receipt

    # --- callback -------------------------------------------------------------------------

    def _schedule(
        self,
        delay: float,
        payout_id: uuid.UUID,
        request: PayoutRequest,
        provider_payout_id: str,
        outcome: Outcome,
    ) -> None:
        args = (payout_id, request, provider_payout_id, outcome)
        if delay <= 0:
            self._fire(*args)
            return
        timer = threading.Timer(delay, self._fire, args=args)
        timer.daemon = True
        timer.start()

    def _fire(
        self,
        payout_id: uuid.UUID,
        request: PayoutRequest,
        provider_payout_id: str,
        outcome: Outcome,
    ) -> None:
        with self.session_factory() as s:
            payout = s.get(MockPayout, payout_id, with_for_update=True)
            if payout is None:
                return
            payout.status = PayoutStatus.PAID if outcome == "paid" else PayoutStatus.FAILED
            payout.callback_sent_at = clock.now()
            s.commit()

        event = {
            "event_id": f"evt_{uuid.uuid4().hex}",
            "type": f"payout.{outcome}",
            "payout_id": provider_payout_id,
            "idempotency_key": str(request.idempotency_key),
            "run_id": str(request.run_id),
            "failure_reason": None if outcome == "paid" else "Sandbox bank rejected the payout.",
        }
        body = json.dumps(event).encode()
        self.dispatch(body, sign(get_settings().payments_webhook_secret, body))


def _receipt(payout: MockPayout) -> PayoutReceipt:
    status: Literal["pending", "paid", "failed"] = payout.status.value  # type: ignore[assignment]
    return PayoutReceipt(provider_payout_id=payout.provider_payout_id, status=status)
