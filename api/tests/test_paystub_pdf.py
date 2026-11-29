"""Paystub PDF rendering (A-12). Pure function: no DB, no storage."""

import hashlib
import re
import uuid
from datetime import date

import pytest

from app.models.enums import PayType, RunType
from app.paystubs import templates
from app.paystubs.pdf import FOOTER_TEXT, render_paystub_pdf
from app.schemas.paystubs import PaystubDetail, PaystubLine

HEADLINE = (
    "You earned $1,960.00 for 80.0 hours at $24.50 an hour. $489.02 went to taxes and the "
    "disability fund. You take home $1,470.98."
)


def _line(code: str, cents: int) -> PaystubLine:
    label, explanation = templates.LINES[code]
    return PaystubLine(code=code, label=label, amount_cents=cents, explanation=explanation)


def make_detail(**overrides) -> PaystubDetail:
    values = dict(
        id=uuid.UUID(int=1),
        run_id=uuid.UUID(int=2),
        run_type=RunType.REGULAR,
        pay_date=date(2026, 11, 13),
        is_preview=False,
        gross_cents=196_000,
        net_cents=147_098,
        corrections=[],
        corrects_item_id=None,
        pdf_available=False,
        period_start=date(2026, 10, 26),
        period_end=date(2026, 11, 8),
        employer_name="Larkspur Bakery, Inc.",
        employer_address="1180 Alder Street, San Jose, CA 95112",
        employee_name="Devon Park",
        employee_number=4,
        ssn_last4="4821",
        pay_type=PayType.HOURLY,
        minutes=4800,
        rate_cents=2450,
        memo=None,
        headline=HEADLINE,
        earnings=[_line("gross", 196_000)],
        taxes=[
            _line("fed_income_tax", 20_000),
            _line("social_security", 12_152),
            _line("medicare", 2_842),
            _line("ca_pit", 11_360),
            _line("ca_sdi", 2_548),
        ],
        employee_taxes_cents=48_902,
        deposit_account_last4="3347",
    )
    values.update(overrides)
    return PaystubDetail(**values)


def page_text(pdf: bytes) -> str:
    """Text shown in an uncompressed PDF: the `(...) Tj` strings, joined by spaces."""
    parts = re.findall(rb"\((.*?)\) Tj", pdf, flags=re.S)
    return " ".join(_unescape(p) for p in parts)


def _unescape(raw: bytes) -> str:
    """PDF string escapes: octal `\\351` (WinAnsi byte) and `\\(`, `\\)`, `\\\\`."""
    raw = re.sub(rb"\\([0-7]{3})", lambda m: bytes([int(m.group(1), 8)]), raw)
    raw = re.sub(rb"\\([()\\])", rb"\1", raw)
    return raw.decode("cp1252")


def test_is_a_pdf():
    assert render_paystub_pdf(make_detail()).startswith(b"%PDF")


def test_deterministic_byte_identical():
    a = render_paystub_pdf(make_detail())
    b = render_paystub_pdf(make_detail())
    assert hashlib.sha256(a).hexdigest() == hashlib.sha256(b).hexdigest()
    assert render_paystub_pdf(make_detail(), compress=False) == render_paystub_pdf(
        make_detail(), compress=False
    )


def test_different_input_gives_different_output():
    assert render_paystub_pdf(make_detail()) != render_paystub_pdf(make_detail(net_cents=1))


def test_contains_headline_and_take_home():
    text = page_text(render_paystub_pdf(make_detail(), compress=False))
    assert HEADLINE in text
    assert "$1,470.98" in text


def test_contains_all_sections():
    text = page_text(render_paystub_pdf(make_detail(), compress=False))
    for expected in (
        "Larkspur Bakery, Inc.",
        "1180 Alder Street, San Jose, CA 95112",
        "Devon Park",
        "Ending 4821",
        "Oct 26 to Nov 8, 2026",
        "Nov 13, 2026",
        "Gross pay",
        "$1,960.00",
        "Take-home pay",
        "Total taken out",
        "$489.02",
        "ending 3347",
        "Friday, Nov 13",
    ):
        assert expected in text, expected
    for code in templates.TAX_CODES:
        label, explanation = templates.LINES[code]
        assert label in text
        assert explanation in text


def test_footer_present():
    pdf = render_paystub_pdf(make_detail(), compress=False)
    assert FOOTER_TEXT in page_text(pdf)


def test_memo_rendered():
    memo = "Final paycheck: includes prorated salary through Nov 4 & vacation."
    text = page_text(render_paystub_pdf(make_detail(memo=memo), compress=False))
    assert "&amp;" not in text
    assert "Final paycheck: includes prorated salary through Nov 4 & vacation." in text


def test_missing_optional_fields():
    pdf = render_paystub_pdf(
        make_detail(ssn_last4=None, deposit_account_last4=None, period_start=None, period_end=None),
        compress=False,
    )
    text = page_text(pdf)
    assert "Not on file" in text
    assert "Off-cycle" in text
    assert "Pay date: Friday, Nov 13." in text


def test_markup_in_names_is_escaped():
    pdf = render_paystub_pdf(make_detail(employer_name="Tom & Jerry <Bakers>"), compress=False)
    assert pdf.startswith(b"%PDF")
    assert "Tom & Jerry <Bakers>" in page_text(pdf)


def test_long_content_paginates():
    pdf = render_paystub_pdf(make_detail(memo="word " * 2000), compress=False)
    assert len(re.findall(rb"/Type /Page\b(?!s)", pdf)) >= 2


def test_preview_raises():
    with pytest.raises(ValueError):
        render_paystub_pdf(make_detail(is_preview=True))
