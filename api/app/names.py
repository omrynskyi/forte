"""What to call a person on screen when we only have their sign-in email (G11).

Admins and Payroll Managers often have no employee record, so the API used to show their email
("approved by isabel@larkspur.example"). Instead, use the part before the "@", split on dots,
dashes and underscores, each word capitalized: "isabel@larkspur.example" -> "Isabel",
"ana.lindqvist@x.example" -> "Ana Lindqvist". Display only; nothing is stored.
"""

import re


def name_from_email(email: str) -> str:
    local = email.split("@", 1)[0]
    words = [w for w in re.split(r"[._\-+]+", local) if w and not w.isdigit()]
    return " ".join(w[:1].upper() + w[1:] for w in words) or email
