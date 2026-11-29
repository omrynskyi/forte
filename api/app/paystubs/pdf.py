"""Paystub PDF rendering (A-12, PAY-3, D16). A pure function: `PaystubDetail` in, PDF bytes out.

No DB, no network, no storage. A-13 (`pdf_store.py`) calls this exactly once per paystub right
after the run is PAID and stores the result; a stored PDF is never regenerated (D16), so the bytes
only need to be reproducible, not re-derivable.

Choices:
- US Letter, built-in Helvetica (no font files, so nothing to ship or license).
- Deterministic: ReportLab's `invariant=1` pins the creation date, the document ID and the
  /Producer, so the same `PaystubDetail` always gives byte-identical output.
- Money is integer cents formatted with `app.money.format_cents`; no float math.
- Previews are never rendered (`ValueError`): only final paystubs become legal records.
- `compress=False` writes readable page streams. Tests use it to look for text; storage keeps
  the default (compressed).
"""

import io
from datetime import date
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.money import format_cents
from app.schemas.paystubs import PaystubDetail, PaystubLine

FOOTER_TEXT = "Forté sandbox · illustrative tax rates · not a real paystub"
TAKE_HOME_LABEL = "Take-home pay"

_INK = colors.HexColor("#1f2933")
_SOFT = colors.HexColor("#52606d")
_MUTED = colors.HexColor("#7b8794")
_LINE = colors.HexColor("#d9dee3")

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

_MARGIN = 0.9 * inch
_CONTENT_WIDTH = LETTER[0] - 2 * _MARGIN


def _style(name: str, **kw) -> ParagraphStyle:
    base = {"fontName": "Helvetica", "fontSize": 10, "leading": 14, "textColor": _INK}
    return ParagraphStyle(name, **{**base, **kw})


_TITLE = _style("title", fontName="Helvetica-Bold", fontSize=22, leading=28)
_H2 = _style("h2", fontName="Helvetica-Bold", fontSize=11, leading=15, spaceBefore=14)
_BODY = _style("body")
_HEADLINE = _style("headline", fontSize=12, leading=18)
_SOFT_TEXT = _style("soft", fontSize=9, leading=13, textColor=_SOFT)
_MEMO = _style("memo", fontSize=10, leading=14, textColor=_SOFT)
_KEY = _style("key", fontSize=9, leading=13, textColor=_SOFT)
_AMOUNT = _style("amount", alignment=TA_RIGHT)
_TOTAL_LABEL = _style("total_label", fontName="Helvetica-Bold", fontSize=12, leading=16)
_TOTAL_AMOUNT = _style(
    "total_amount", fontName="Helvetica-Bold", fontSize=12, leading=16, alignment=TA_RIGHT
)


def _p(text: str, style: ParagraphStyle) -> Paragraph:
    return Paragraph(escape(text), style)


def _short(d: date) -> str:
    return f"{_MONTHS[d.month - 1]} {d.day}"


def _long(d: date) -> str:
    return f"{_short(d)}, {d.year}"


def _period(detail: PaystubDetail) -> str:
    if detail.period_start is None or detail.period_end is None:
        return "Off-cycle"  # final/correction runs may have no pay period
    return f"{_short(detail.period_start)} to {_long(detail.period_end)}"


def _kv_table(rows: list[tuple[str, str]]) -> Table:
    table = Table(
        [[_p(k, _KEY), _p(v, _BODY)] for k, v in rows],
        colWidths=[1.5 * inch, _CONTENT_WIDTH - 1.5 * inch],
    )
    table.setStyle(
        TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 1)])
    )
    return table


def _lines_table(lines: list[PaystubLine]) -> Table:
    """Label + explanation on the left, amount on the right."""
    rows = [
        [
            [_p(line.label, _BODY), _p(line.explanation, _SOFT_TEXT)],
            _p(format_cents(line.amount_cents), _AMOUNT),
        ]
        for line in lines
    ]
    table = Table(rows, colWidths=[_CONTENT_WIDTH - 1.4 * inch, 1.4 * inch])
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, _LINE),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    return table


def _total_row(label: str, cents: int, *, strong: bool = False) -> Table:
    label_style, amount_style = (_TOTAL_LABEL, _TOTAL_AMOUNT) if strong else (_BODY, _AMOUNT)
    table = Table(
        [[_p(label, label_style), _p(format_cents(cents), amount_style)]],
        colWidths=[_CONTENT_WIDTH - 1.4 * inch, 1.4 * inch],
    )
    table.setStyle(
        TableStyle([("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)])
    )
    return table


def _deposit_sentence(detail: PaystubDetail) -> str:
    when = f"{_WEEKDAYS[detail.pay_date.weekday()]}, {_short(detail.pay_date)}"
    if detail.deposit_account_last4:
        return f"Sent to the account ending {detail.deposit_account_last4} on {when}."
    return f"Pay date: {when}."


def _footer(canvas, doc) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(_MUTED)
    canvas.drawCentredString(LETTER[0] / 2, 0.55 * inch, FOOTER_TEXT)
    canvas.restoreState()


def render_paystub_pdf(detail: PaystubDetail, *, compress: bool = True) -> bytes:
    """Render a final paystub as a PDF. Same input, same bytes.

    Raises `ValueError` for a preview: only paid (final) paystubs may be rendered and stored.
    """
    if detail.is_preview:
        raise ValueError("Preview paystubs are never rendered to PDF.")

    story: list = [
        _p("Paystub", _TITLE),
        _p(
            detail.employer_name,
            _style("employer", fontName="Helvetica-Bold", fontSize=12, leading=16),
        ),
        _p(detail.employer_address, _SOFT_TEXT),
        Spacer(1, 10),
        HRFlowable(width="100%", thickness=0.75, color=_LINE, spaceAfter=8),
        _kv_table(
            [
                ("Employee", detail.employee_name),
                ("Employee number", str(detail.employee_number)),
                (
                    "Social Security",
                    f"Ending {detail.ssn_last4}" if detail.ssn_last4 else "Not on file",
                ),
                ("Pay period", _period(detail)),
                ("Pay date", _long(detail.pay_date)),
            ]
        ),
        Spacer(1, 6),
        HRFlowable(width="100%", thickness=0.75, color=_LINE, spaceBefore=6, spaceAfter=12),
        _p(detail.headline, _HEADLINE),
        KeepTogether(
            [
                _p("Earnings", _H2),
                _lines_table(detail.earnings),
            ]
        ),
        KeepTogether(
            [
                _p("Taxes and deductions", _H2),
                _lines_table(detail.taxes),
                _total_row("Total taken out", detail.employee_taxes_cents),
            ]
        ),
        Spacer(1, 8),
        HRFlowable(width="100%", thickness=1.5, color=_INK, spaceAfter=2),
        _total_row(TAKE_HOME_LABEL, detail.net_cents, strong=True),
        _p(_deposit_sentence(detail), _SOFT_TEXT),
    ]
    if detail.memo:
        story += [_p("Note", _H2), _p(detail.memo, _MEMO)]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=LETTER,
        leftMargin=_MARGIN,
        rightMargin=_MARGIN,
        topMargin=_MARGIN,
        bottomMargin=1 * inch,
        title=f"Paystub {detail.pay_date.isoformat()}",
        author=detail.employer_name,
        invariant=1,  # fixed dates, document ID and producer: byte-identical output
        pageCompression=1 if compress else 0,
    )
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buf.getvalue()
