"""B-09: repeatable fake demo scenes. Production is refused before any database access.

DEMO.md is the roster: nine users, eight employees (six onboarded, two invited).
The previous run is built and SUBMITTED, never paid: this keeps open_period on the
current period until B-10 adds paid history. No run state is assigned directly.
Services do not commit. The CLI commits the reset/build transaction, then removes
only old DB-referenced PDF keys through StorageAdapter's dev-only seed operation.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import audit, clock
from app.adapters import get_bank_verifier, get_email_sender, get_storage, get_tax_provider
from app.adapters.email import EmailSender
from app.auth.deps import Actor
from app.auth.tokens import issue_magic_link
from app.config import get_settings
from app.models import (
    BankAccount,
    Base,
    Company,
    Compensation,
    Employee,
    Membership,
    PayPeriod,
    PayrollRun,
    Paystub,
    TimeEntry,
    Timesheet,
    User,
    Withholding,
)
from app.models.enums import (
    AccountType,
    BankAccountStatus,
    BankOwnerType,
    CaFilingStatus,
    FedFilingStatus,
    MagicLinkPurpose,
    MembershipStatus,
    PaySchedule,
    PayType,
    Role,
    RunType,
)
from app.payroll.builder import build_regular_run
from app.payroll.state_machine import transition
from app.payroll.states import RunAction
from app.routers.timesheets import approve_timesheet
from app.schemas.timesheets import ReviewIn
from app.security.crypto import last4
from app.services.pay_periods import calculate_cutoff, ensure_future_periods
from app.services.timesheets import lock_for_period


@dataclass(frozen=True)
class Person:
    first: str
    last: str
    role: Role
    pay_type: PayType | None
    amount_cents: int
    onboarded: bool = True

    @property
    def email(self) -> str:
        return f"{self.first.lower()}@larkspur.example"


PEOPLE = (
    Person("Isabel", "Moreno", Role.ADMIN, None, 0),
    Person("Ana", "Lindqvist", Role.PAYROLL_MANAGER, PayType.SALARY, 7_072_000),
    Person("Marisol", "Vega", Role.EMPLOYEE, PayType.SALARY, 7_280_000),
    Person("Priya", "Raman", Role.EMPLOYEE, PayType.SALARY, 7_800_000),
    Person("Devon", "Park", Role.EMPLOYEE, PayType.HOURLY, 2450),
    Person("Tomas", "Weber", Role.EMPLOYEE, PayType.HOURLY, 2200),
    Person("Jun", "Okafor", Role.EMPLOYEE, PayType.HOURLY, 2000),
    Person("Rosa", "Delgado", Role.EMPLOYEE, PayType.HOURLY, 2100, False),
    Person("Sam", "Whitfield", Role.EMPLOYEE, PayType.SALARY, 6_240_000, False),
)


@dataclass
class DemoData:
    company: Company
    current_period: PayPeriod
    previous_period: PayPeriod
    previous_run: PayrollRun
    members: dict[str, Membership]
    employees: dict[str, Employee]


@dataclass
class SeedResult:
    scene: str
    data: DemoData | None
    old_pdf_keys: list[str]


def guard_seed_environment() -> None:
    if get_settings().is_prod:
        raise RuntimeError("Seeding is disabled in production.")


def _id(kind: str, name: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_URL, f"forte-demo:{kind}:{name}")


def demo_pay_date(today: date) -> date:
    earliest = today + timedelta(days=3)
    return earliest + timedelta(days=(4 - earliest.weekday()) % 7)


def reset_data(db: Session) -> list[str]:
    """TRUNCATE bypasses row-delete immutability triggers; never touch Alembic's version table."""
    guard_seed_environment()
    db.flush()
    keys = list(
        db.scalars(select(Paystub.pdf_object_key).where(Paystub.pdf_object_key.is_not(None)))
    )
    preparer = db.get_bind().dialect.identifier_preparer
    tables = ", ".join(preparer.format_table(table) for table in Base.metadata.sorted_tables)
    db.execute(text(f"TRUNCATE TABLE {tables} RESTART IDENTITY CASCADE"))
    db.expunge_all()
    return keys


def cleanup_seed_objects(keys: list[str]) -> None:
    guard_seed_environment()
    if keys:
        get_storage().reset_seed_objects(keys)


def seed_scene(db: Session, scene: str, *, email: EmailSender | None = None) -> SeedResult:
    guard_seed_environment()
    if scene not in {"empty", "demo"}:
        raise ValueError("Choose empty or demo. Paid history/demo_paid belongs to B-10.")
    keys = reset_data(db)
    data = build_demo(db, email=email) if scene == "demo" else None
    db.flush()
    return SeedResult(scene, data, keys)


def _actor(user: User, member: Membership) -> Actor:
    return Actor(
        user_id=user.id,
        email=user.email,
        membership_id=member.id,
        company_id=member.company_id,
        role=member.role,
        status=member.status,
        employee_id=member.employee_id,
    )


def _bank(
    db: Session,
    company: Company,
    label: str,
    number: str,
    actor: Actor,
    employee: Employee | None = None,
) -> None:
    result = get_bank_verifier().verify("110000000", number)
    if result.status != "verified":
        raise RuntimeError("Fake seed bank account failed mock verification.")
    db.add(
        BankAccount(
            id=_id("bank", label),
            company_id=company.id,
            owner_type=BankOwnerType.EMPLOYEE if employee else BankOwnerType.COMPANY,
            employee_id=employee.id if employee else None,
            routing_number="110000000",
            account_number=number,
            account_last4=last4(number),
            account_type=AccountType.CHECKING,
            status=BankAccountStatus.VERIFIED,
            verified_at=clock.now(),
            provider_ref=result.provider_ref,
        )
    )

    audit.record(
        db,
        actor=actor,
        action=audit.BANK_ACCOUNT_SET if employee else audit.FUNDING_ACCOUNT_CONNECTED,
        entity_type="bank_account",
        entity_id=_id("bank", label),
        after={"account_last4": last4(number), "seed": True},
    )


def _hours(
    db: Session,
    employee: Employee,
    period: PayPeriod,
    minutes: int,
    reviewer: Actor,
    *,
    approve: bool,
) -> None:
    sheet = Timesheet(
        id=_id("sheet", f"{employee.email}:{period.pay_date}"),
        company_id=employee.company_id,
        employee_id=employee.id,
        pay_period_id=period.id,
    )
    db.add(sheet)
    db.flush()
    # Prefer weekdays, filling with bakery weekend shifts when the current period is
    # incomplete. All seeded work dates are <= today and each day is at most 8 hours.
    days = [
        period.start_date + timedelta(days=i)
        for i in range(14)
        if period.start_date + timedelta(days=i) <= clock.today_pacific()
    ]
    days.sort(key=lambda day: (day.weekday() >= 5, day))
    for day in days:
        if minutes <= 0:
            break
        amount = min(minutes, 480)
        db.add(
            TimeEntry(
                id=_id("entry", f"{sheet.id}:{day}"),
                company_id=employee.company_id,
                timesheet_id=sheet.id,
                work_date=day,
                minutes=amount,
            )
        )
        minutes -= amount
    if minutes:
        raise RuntimeError("The demo period cannot hold the requested hours before today.")
    db.flush()
    if approve:
        approve_timesheet(sheet.id, ReviewIn(note="Demo hours checked"), actor=reviewer, db=db)


def build_demo(db: Session, *, email: EmailSender | None = None) -> DemoData:
    guard_seed_environment()
    now = clock.now()
    payday = demo_pay_date(clock.today_pacific())
    company = Company(
        id=_id("company", "larkspur"),
        legal_name="Larkspur Bakery, Inc.",
        ein="123456789",
        ein_last4="6789",
        address_line1="1180 Alder Street",
        city="San Jose",
        state="CA",
        zip="95112",
        pay_schedule=PaySchedule.BIWEEKLY,
        first_pay_date=payday,
        cutoff_lead_days=2,
        setup_completed_at=now,
    )
    db.add(company)
    db.flush()
    # Dedicated seed transaction has exclusive table locks after TRUNCATE.
    users, members, employees = {}, {}, {}
    for number, person in enumerate(PEOPLE):
        user = User(id=_id("user", person.email), email=person.email)
        db.add(user)
        db.flush()
        employee = None
        if person.pay_type:
            hire_date = (
                payday
                - timedelta(days=18)
                - (timedelta(days=365) if person.onboarded else timedelta())
            )
            employee = Employee(
                id=_id("employee", person.email),
                company_id=company.id,
                employee_number=number,
                first_name=person.first,
                last_name=person.last,
                email=person.email,
                job_title="Payroll Manager"
                if person.role == Role.PAYROLL_MANAGER
                else "Bakery staff",
                hire_date=hire_date,
            )
            if person.onboarded:
                employee.dob = date(1990 + number, 6, 1)
                employee.ssn = f"90000{number:04d}"
                employee.ssn_last4 = last4(employee.ssn)
                employee.address_line1 = f"{400 + number} Demo Lane"
                employee.city, employee.state, employee.zip = "San Jose", "CA", "95125"
            db.add(employee)
            db.flush()
            employees[person.email] = employee
        member = Membership(
            id=_id("member", person.email),
            company_id=company.id,
            user_id=user.id,
            employee_id=employee.id if employee else None,
            role=person.role,
            status=MembershipStatus.ACTIVE if person.onboarded else MembershipStatus.INVITED,
            invited_by_membership_id=members[PEOPLE[0].email].id if number else None,
        )
        db.add(member)
        db.flush()
        users[person.email], members[person.email] = user, member
        actor = _actor(users[PEOPLE[0].email], members[PEOPLE[0].email])
        audit.record(
            db,
            actor=actor,
            action=audit.MEMBER_INVITED,
            entity_type="membership",
            entity_id=member.id,
            after={"role": member.role, "status": member.status, "seed": True},
        )
        if number == 0:
            audit.record(
                db,
                actor=actor,
                action=audit.COMPANY_CREATED,
                entity_type="company",
                entity_id=company.id,
                after={
                    "legal_name": company.legal_name,
                    "ein_last4": company.ein_last4,
                    "seed": True,
                },
            )
        if employee:
            audit.record(
                db,
                actor=actor,
                action=audit.EMPLOYEE_CREATED,
                entity_type="employee",
                entity_id=employee.id,
                after={"name": f"{person.first} {person.last}", "seed": True},
            )
            audit.record(
                db,
                actor=actor,
                action=audit.COMPENSATION_SET,
                entity_type="employee",
                entity_id=employee.id,
                after={
                    "pay_type": person.pay_type,
                    "amount_cents": person.amount_cents,
                    "effective_date": employee.hire_date,
                    "seed": True,
                },
            )
            db.add(
                Compensation(
                    id=_id("comp", person.email),
                    company_id=company.id,
                    employee_id=employee.id,
                    pay_type=person.pay_type,
                    amount_cents=person.amount_cents,
                    effective_date=employee.hire_date,
                    created_by_membership_id=actor.membership_id,
                )
            )
            if person.onboarded:
                audit.record(
                    db,
                    actor=actor,
                    action=audit.EMPLOYEE_PERSONAL_INFO_SET,
                    entity_type="employee",
                    entity_id=employee.id,
                    after={"ssn_last4": employee.ssn_last4, "seed": True},
                )
                audit.record(
                    db,
                    actor=actor,
                    action=audit.WITHHOLDING_SET,
                    entity_type="employee",
                    entity_id=employee.id,
                    after={
                        "fed_filing_status": "single",
                        "ca_filing_status": "single",
                        "seed": True,
                    },
                )
                db.add(
                    Withholding(
                        id=_id("withholding", person.email),
                        company_id=company.id,
                        employee_id=employee.id,
                        effective_date=employee.hire_date,
                        fed_filing_status=FedFilingStatus.SINGLE,
                        ca_filing_status=CaFilingStatus.SINGLE,
                    )
                )
                _bank(
                    db,
                    company,
                    person.email,
                    "000123453347" if person.first == "Devon" else f"00012345{3300 + number:04d}",
                    actor,
                    employee,
                )
    _bank(db, company, "funding", "000123454410", actor)
    db.flush()
    actor = _actor(users["ana@larkspur.example"], members["ana@larkspur.example"])
    ensure_future_periods(db, company, actor)
    current = db.scalars(
        select(PayPeriod).where(PayPeriod.company_id == company.id, PayPeriod.pay_date == payday)
    ).one()
    current.cutoff_at = now + timedelta(hours=3)
    audit.record(
        db,
        actor=actor,
        action=audit.PAY_SCHEDULE_SET,
        entity_type="company",
        entity_id=company.id,
        after={
            "schedule": "biweekly",
            "first_pay_date": payday,
            "cutoff_lead_days": 2,
            "seed": True,
        },
    )
    previous_payday = payday - timedelta(days=14)
    previous = PayPeriod(
        id=_id("period", previous_payday.isoformat()),
        company_id=company.id,
        pay_date=previous_payday,
        end_date=previous_payday - timedelta(days=5),
        start_date=previous_payday - timedelta(days=18),
        cutoff_at=calculate_cutoff(previous_payday, 2),
    )
    db.add(previous)
    db.flush()
    for name, minutes in (("devon", 4800), ("tomas", 4410), ("jun", 4800)):
        _hours(db, employees[f"{name}@larkspur.example"], previous, minutes, actor, approve=True)
    run = PayrollRun(
        id=_id("run", previous_payday.isoformat()),
        company_id=company.id,
        run_type=RunType.REGULAR,
        pay_period_id=previous.id,
        pay_date=previous.pay_date,
        created_by_membership_id=actor.membership_id,
        idempotency_key=_id("payout", previous_payday.isoformat()),
    )
    db.add(run)
    db.flush()
    build_regular_run(db, run, get_tax_provider(), clock.today_pacific(), actor=actor)
    transition(
        db,
        run.id,
        RunAction.SUBMIT,
        actor=actor,
        note="Unpaid previous-period placeholder; B-10 adds paid history",
    )
    lock_for_period(db, previous.id, actor)
    for name, minutes, approved in (
        ("devon", 4800, True),
        ("tomas", 4320, False),
        ("jun", 3840, True),
    ):
        _hours(db, employees[f"{name}@larkspur.example"], current, minutes, actor, approve=approved)
    sender = email or get_email_sender()
    for person in PEOPLE:
        if not person.onboarded:
            issue_magic_link(db, users[person.email], MagicLinkPurpose.INVITE, sender)
    db.flush()
    return DemoData(company, current, previous, run, members, employees)


def format_summary(result: SeedResult) -> str:
    if result.data is None:
        return "Scene empty: application data cleared; database schema retained."
    rows = [("Person", "Role", "Email")] + [
        (f"{person.first} {person.last}", person.role.value, person.email) for person in PEOPLE
    ]
    widths = [max(len(row[i]) for row in rows) for i in range(3)]
    table = "\n".join(
        "  ".join(value.ljust(widths[i]) for i, value in enumerate(row)) for row in rows
    )
    return (
        f"Scene demo: {result.data.company.legal_name}\n{table}\n"
        f"Current pay date: {result.data.current_period.pay_date}\n"
        f"Approval cutoff: {result.data.current_period.cutoff_at.isoformat()}\n"
        "Previous run: submitted, unpaid (B-10 adds paid history)."
    )
