from datetime import date, timedelta

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from .. import models as m
from ..core.http import js_int

# The canonical frequency values every client (admin panel + app) offers.
# 'weekly' is kept only for rows created before 'every_3_days'/'day_wise'
# existed — add_frequency_days still honors it, but nothing new should write it.
SUBSCRIPTION_FREQUENCIES = ("daily", "alternate_days", "every_3_days", "day_wise")

# wallet_transactions.reference_type for what a prepaid customer paid for a change:
# pending until the change starts (still refundable), then final.
CHANGE_CHARGE_PENDING = "subscription_change_pending"
CHANGE_CHARGE = "subscription_change"


def parse_day_wise_days(value: str | None) -> list[int]:
    """"1,3,5" -> [1, 3, 5] (ISO weekdays, 1=Mon..7=Sun). Invalid/out-of-range
    entries are dropped rather than raised, since this only ever feeds a
    best-effort "what's the next matching day" calculation."""
    if not value:
        return []
    days = set()
    for part in str(value).split(","):
        n = js_int(part.strip())
        if n is not None and 1 <= n <= 7:
            days.add(n)
    return sorted(days)


def day_wise_input(value) -> list[int]:
    """The request's `dayWiseDays` (array or comma string) as a clean list."""
    if isinstance(value, list):
        return parse_day_wise_days(",".join(str(v) for v in value))
    return parse_day_wise_days(str(value or ""))


def serialize_day_wise_days(days: list[int]) -> str:
    return ",".join(str(n) for n in sorted({d for d in days if isinstance(d, int) and 1 <= d <= 7}))


def add_frequency_days(current: date, frequency: str, day_wise_days: list[int] | None = None) -> date:
    """Advances `current` to the next occurrence per `frequency`. For 'day_wise' this
    walks forward (at most a week) to the next date whose weekday is in
    `day_wise_days` — falling back to +1 day if that list is somehow empty, so a
    bad data row never loops forever."""
    if frequency == "day_wise" and day_wise_days:
        wanted = set(day_wise_days)
        nxt = current
        for _ in range(7):
            nxt = nxt + timedelta(days=1)
            if nxt.isoweekday() in wanted:
                return nxt
        return nxt

    if frequency == "weekly":
        days = 7
    elif frequency == "every_3_days":
        days = 3
    elif frequency in ("alternate_days", "alternate"):
        days = 2
    else:
        days = 1
    return current + timedelta(days=days)


def count_occurrences(from_date: date, to_date: date, frequency: str, day_wise_days: list[int] | None = None) -> int:
    """How many deliveries a plan from `from_date` to `to_date` (inclusive) actually
    works out to. `from_date` is always the first delivery — that mirrors how
    `next_delivery_date` is seeded when a subscription is created — so a
    prepaid quote charges for exactly the deliveries that will really happen."""
    if to_date < from_date:
        return 0
    count = 1
    current = from_date
    for _ in range(2000):
        nxt = add_frequency_days(current, frequency, day_wise_days or [])
        if nxt > to_date:
            break
        count += 1
        current = nxt
    return count


def is_on_vacation(db: Session, customer_id: str, day: date) -> bool:
    count = db.scalar(
        select(func.count()).select_from(m.vacations).where(
            m.vacations.customer_id == customer_id,
            m.vacations.from_date <= day,
            m.vacations.to_date >= day,
        )
    )
    return (count or 0) > 0


def is_paused_on(sub: "m.subscriptions", day: date) -> bool:
    """A pause covers paused_from..paused_until (inclusive; open-ended without
    an until date). The status says "paused" from the moment it is requested, but
    deliveries before it starts and after it ends still happen."""
    if sub.status != "paused":
        return False
    if sub.paused_from and day < sub.paused_from:
        return False
    return not (sub.paused_until and day > sub.paused_until)


def delivers_on(day: date):
    """SQL condition: running, or paused but not on `day` (see is_paused_on)."""
    s = m.subscriptions
    return or_(s.status == "active", (s.status == "paused") & or_(s.paused_from > day, s.paused_until < day))


def start_pause(sub: "m.subscriptions", first_day: date, until: date | None) -> str | None:
    """Schedules a pause. Returns what is wrong with the request, or None."""
    if sub.status not in ("active", "paused"):
        return "Only a running subscription can be paused."
    if until and until < first_day:
        return f"The pause can start on {first_day.isoformat()} at the earliest, so it must end on or after that day."
    # Pausing again while already paused changes the end, never restarts deliveries.
    if sub.status != "paused" or (sub.paused_from and sub.paused_from > first_day):
        sub.paused_from = first_day
    sub.status = "paused"
    sub.paused_until = until
    sub.updated_at = m.utcnow()
    return None


def end_pause(sub: "m.subscriptions", first_day: date, today: date) -> None:
    """Back to active (from paused, or inactive). Once deliveries had stopped, the schedule moves on to its first
    delivery from `first_day`, so the paused days don't come back as missed ones."""
    if not (sub.status == "paused" and sub.paused_from and sub.paused_from > today):
        days = parse_day_wise_days(sub.day_wise_days)
        while sub.next_delivery_date and sub.next_delivery_date < first_day:
            sub.next_delivery_date = add_frequency_days(sub.next_delivery_date, sub.frequency, days)
    sub.status = "active"
    sub.paused_from = None
    sub.paused_until = None
    sub.updated_at = m.utcnow()


def resume_ended_pauses(db: Session, today: date) -> int:
    """Turns every pause whose last day has passed back to active. Commits."""
    subs = db.scalars(
        select(m.subscriptions)
        .where(m.subscriptions.status == "paused", m.subscriptions.paused_until < today)
        .with_for_update(skip_locked=True)
    ).all()
    for sub in subs:
        end_pause(sub, sub.paused_until + timedelta(days=1), today)
        db.execute(delete(m.payment_holds).where(m.payment_holds.subscription_id == sub.id))
    db.commit()
    return len(subs)


def promote_pending_if_due(db: Session, sub: "m.subscriptions", target: date) -> bool:
    """Applies a previously-requested Change Request once its effective date is reached.
    Returns True if something was promoted (caller should re-read relations that may
    have changed, e.g. variant/delivery mode). Flushes but does not commit."""
    if not sub.change_effective_date:
        return False
    if sub.change_effective_date > target:
        return False

    if sub.pending_quantity is not None:
        sub.quantity = sub.pending_quantity
    if sub.pending_variant_id:
        if str(sub.pending_variant_id) != str(sub.variant_id):
            # A different size is billed at its own price.
            sub.rate = int(db.get(m.product_variants, sub.pending_variant_id).subscription)
        sub.variant_id = sub.pending_variant_id
    if sub.pending_frequency:
        # day_wise_days only makes sense alongside a 'day_wise' frequency —
        # clear it when switching away so a stale weekday list can't linger.
        # No new days sent for a plan that stays day wise means "same days".
        same = sub.day_wise_days if sub.frequency == "day_wise" else None
        sub.day_wise_days = (sub.pending_day_wise_days or same) if sub.pending_frequency == "day_wise" else None
        sub.frequency = sub.pending_frequency
    if sub.pending_delivery_slot_id is not None:
        sub.delivery_slot_id = sub.pending_delivery_slot_id
    if sub.pending_delivery_mode_id is not None:
        sub.delivery_mode_id = sub.pending_delivery_mode_id

    db.execute(
        update(m.wallet_transactions)
        .where(
            m.wallet_transactions.customer_id == sub.customer_id,
            m.wallet_transactions.reference_type == CHANGE_CHARGE_PENDING,
            m.wallet_transactions.reference_id == str(sub.id),
        )
        .values(reference_type=CHANGE_CHARGE)
    )

    sub.change_effective_date = None
    sub.pending_quantity = None
    sub.pending_variant_id = None
    sub.pending_frequency = None
    sub.pending_day_wise_days = None
    sub.pending_delivery_slot_id = None
    sub.pending_delivery_mode_id = None
    sub.updated_at = m.utcnow()
    db.flush()
    db.expire(sub, ["product_variants", "delivery_modes", "delivery_slots"])
    return True


def apply_due_changes(db: Session, today: date) -> int:
    """Applies every change whose day has come, so the plan shows its new quantity
    even when nobody has opened that day's deliveries yet. Commits."""
    subs = db.scalars(
        select(m.subscriptions)
        .where(m.subscriptions.change_effective_date <= today, m.subscriptions.status != "cancelled")
        .with_for_update(skip_locked=True)
    ).all()
    for sub in subs:
        promote_pending_if_due(db, sub, today)
    db.commit()
    return len(subs)


def skip_vacation_days(db: Session, sub: "m.subscriptions", target: date) -> date | None:
    """A vacation suppresses delivery for its date range without touching the subscription's
    own pause state, so once it ends deliveries must resume exactly where they left off —
    this fast-forwards next_delivery_date past any vacation-covered occurrences (capped to
    avoid a runaway loop on a data error). Flushes but does not commit."""
    if not sub.next_delivery_date:
        return None
    current = sub.next_delivery_date
    guard = 0
    while guard < 400:
        if current > target:
            break
        if not is_on_vacation(db, sub.customer_id, current):
            break
        current = add_frequency_days(current, sub.frequency, parse_day_wise_days(sub.day_wise_days))
        guard += 1
    if guard > 0:
        sub.next_delivery_date = current
        sub.updated_at = m.utcnow()
        db.flush()
    return current
