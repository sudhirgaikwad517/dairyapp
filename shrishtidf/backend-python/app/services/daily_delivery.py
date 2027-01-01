"""What is due on a day, and marking it — shared by the admin panel's Mark Daily
Delivery and the delivery app, so both bill and move the schedule on identically."""
import uuid
from datetime import date, timedelta

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from .. import models as m
from .subscription_lifecycle import (
    add_frequency_days,
    delivers_on,
    is_paused_on,
    parse_day_wise_days,
    promote_pending_if_due,
)
from .wallet import lock_wallet, move_money

CHANGE_DAYS_AHEAD = 60  # how far ahead a few days' quantity can be changed
DELIVERY_CHARGE = "subscription_delivery"  # wallet_transactions.reference_type; reference_id is the delivery record


def packet_size(variant, packaging):
    """What one physical packet is: a 1 L line made of 2 packets is "500 ml"
    pouches, so the planner and delivery app count pouches of one size, not mixed units."""
    packets = (variant.packets if variant else None) or 1
    if packets <= 1 or not variant or not variant.ltrs:
        return packaging
    per = float(variant.ltrs) / packets
    return f"{round(per * 1000)} ml" if per < 1 else f"{per:g} L"


def is_due_on(sub: "m.subscriptions", target: date, vacations: list[tuple[date, date]]) -> bool:
    """Whether the subscription's schedule lands on `target`.

    next_delivery_date only moves when a delivery is marked, so after unmarked
    days it sits in the past. Walk forward from it instead of requiring it to
    equal `target`; nothing is written, so missed days still show as pending."""
    current = sub.next_delivery_date
    if current is None or current > target:
        return False
    if sub.expires_at and sub.expires_at < target:
        return False
    if is_paused_on(sub, target):
        return False
    if any(start <= target <= end for start, end in vacations):
        return False
    days = parse_day_wise_days(sub.day_wise_days)
    while current < target:
        current = add_frequency_days(current, sub.frequency, days)
    return current == target


def day_quantities(db: Session, subscription_ids: list, start: date, end: date) -> dict:
    """{(subscription_id, date): quantity} for the days on which the customer wants
    a different quantity from the plan's."""
    d = m.subscription_day_quantities
    return {
        (r.subscription_id, r.delivery_date): plain_number(r.quantity)
        for r in db.scalars(select(d).where(d.subscription_id.in_(subscription_ids), d.delivery_date.between(start, end)))
    }


def billed_per_delivery(sub: "m.subscriptions", customer: "m.customers") -> bool:
    """Whether the wallet pays as each delivery is marked. False for prepaid customers,
    and for a plan a customer had already paid for before becoming postpaid."""
    return bool(sub.wallet_auto_debit and customer and customer.customer_type == "postpaid")


def deliveries_between(db: Session, sub: "m.subscriptions", start: date, end: date):
    """Yields (day, quantity) for each delivery from `start` to `end`. Changes waiting
    to start are applied to `sub` as their day is reached, so the caller must roll back."""
    v = m.vacations
    holidays = db.execute(
        select(v.from_date, v.to_date).where(v.customer_id == sub.customer_id, v.from_date <= end, v.to_date >= start)
    ).tuples().all()
    own = day_quantities(db, [sub.id], start, end)
    for day in (start + timedelta(days=i) for i in range((end - start).days + 1)):
        promote_pending_if_due(db, sub, day)
        if sub.status in ("active", "paused") and is_due_on(sub, day, holidays):
            yield day, own.get((sub.id, day), sub.quantity)


def last_day_to_change(sub: "m.subscriptions", today: date) -> date:
    last = today + timedelta(days=CHANGE_DAYS_AHEAD)
    return min(last, sub.expires_at) if sub.expires_at else last


def day_change_options(db: Session, sub: "m.subscriptions", earliest: date, today: date) -> dict | None:
    """What the "change for some days" screens need, or None without a delivery to
    change. Looks ahead like `deliveries_between`, so the caller must roll back."""
    last = last_day_to_change(sub, today)
    first = next(deliveries_between(db, sub, earliest, last), None)
    if first is None:
        return None
    changes: list[dict] = []
    for (_, day), quantity in sorted(day_quantities(db, [sub.id], today, last).items(), key=lambda c: c[0][1]):
        if changes and changes[-1]["quantity"] == quantity and changes[-1]["to"] == day - timedelta(days=1):
            changes[-1]["to"] = day
        else:
            changes.append({"from": day, "to": day, "quantity": quantity})
    return {
        "earliest": first[0].isoformat(),
        "latest": last.isoformat(),
        "nextQuantity": first[1],
        "planQuantity": sub.quantity,
        # Quantities go in whole packets: a 1 L pack of two can be halved.
        "packets": (sub.product_variants.packets if sub.product_variants else None) or 1,
        "changes": [{**c, "from": c["from"].isoformat(), "to": c["to"].isoformat()} for c in changes],
    }


def set_days_quantity(db: Session, sub: "m.subscriptions", start: date, end: date, quantity: float) -> str | None:
    """`set_day_quantity` for every day from `start` to `end`. Lock `sub` first.
    Returns what is wrong (then roll back), or None. Does not commit."""
    look_ahead = db.begin_nested()
    delivers = next(deliveries_between(db, sub, start, end), None) is not None
    look_ahead.rollback()
    if not delivers:
        return "There is no delivery on the chosen days."
    for i in range((end - start).days + 1):
        problem = set_day_quantity(db, sub, start + timedelta(days=i), quantity)
        if problem:
            return problem
    return None


def set_day_quantity(db: Session, sub: "m.subscriptions", day: date, quantity: float) -> str | None:
    """Delivers `quantity` on `day` only; the plan's own quantity removes the change.
    Lock `sub` first. Returns what is wrong, or None. Does not commit."""
    if db.scalar(select(m.delivery_records.id).where(
        m.delivery_records.subscription_id == sub.id, m.delivery_records.delivery_date == day,
    ).limit(1)) is not None:
        return "This delivery is already marked, so its quantity can't be changed here."

    changes_by_then = bool(sub.change_effective_date and sub.change_effective_date <= day)
    variant_id = (changes_by_then and sub.pending_variant_id) or sub.variant_id
    variant = db.get(m.product_variants, variant_id) if variant_id else None
    packets = (variant.packets if variant else None) or 1
    # A 1 L pack of two pouches can be halved; a single pouch can't.
    if not 0 < quantity <= 1000 or not float(quantity * packets).is_integer():
        examples = "1, 2, 3" if packets == 1 else "0.5, 1, 1.5" if packets == 2 else f"steps of 1/{packets}"
        return f"Please enter a quantity in whole packets ({examples}…)"

    d = m.subscription_day_quantities
    row = db.scalar(select(d).where(d.subscription_id == sub.id, d.delivery_date == day))
    plan_quantity = sub.pending_quantity if changes_by_then and sub.pending_quantity is not None else sub.quantity
    if quantity == plan_quantity:
        if row is not None:
            db.delete(row)
    elif row is None:
        db.add(d(subscription_id=sub.id, delivery_date=day, quantity=quantity, updated_at=m.utcnow()))
    else:
        row.quantity = quantity
        row.updated_at = m.utcnow()
    db.flush()
    return None


def plain_number(value) -> int | float:
    """2.0 -> 2, 0.5 -> 0.5"""
    number = float(value)
    return int(number) if number.is_integer() else number


def due_subscriptions(db: Session, target: date, conditions: list, options: list) -> list:
    """Running subscriptions matching `conditions` that should be delivered on `target`,
    with any change request effective by then applied. The caller commits — but only
    for today or earlier: for a future date the changes must be left to roll back.

    Each one gets a `due_quantity`: what to deliver on `target`, which can differ
    from the plan's quantity for that one day."""
    s = m.subscriptions
    subs = db.scalars(
        select(s).where(delivers_on(target), s.next_delivery_date <= target, *conditions).options(*options)
    ).all()

    vacations: dict = {}
    for v in db.scalars(select(m.vacations).where(m.vacations.from_date <= target, m.vacations.to_date >= target)):
        vacations.setdefault(v.customer_id, []).append((v.from_date, v.to_date))

    due = []
    for sub in subs:
        promote_pending_if_due(db, sub, target)
        if is_due_on(sub, target, vacations.get(sub.customer_id, [])):
            due.append(sub)

    one_day = day_quantities(db, [s.id for s in due], target, target)
    for sub in due:
        sub.due_quantity = one_day.get((sub.id, target), sub.quantity)
    return due


def bill_each_delivery(db: Session, customer_id) -> None:
    """For a customer who becomes postpaid: every plan is charged per delivery from
    now on, except one already paid for up front — that would be charged twice.
    Flushes but does not commit."""
    t = m.wallet_transactions
    paid = db.scalars(select(t).where(
        t.customer_id == customer_id,
        t.reference_type.in_(("subscription_prepaid", "subscription_prepaid_online")),
    )).all()
    paid_ids = {str(p.reference_id) for p in paid if p.reference_type == "subscription_prepaid"}
    # An online payment is filed under Razorpay's id, saved together with its plan.
    paid_at = {p.created_at for p in paid if p.reference_type == "subscription_prepaid_online"}
    for sub in db.scalars(select(m.subscriptions).where(m.subscriptions.customer_id == customer_id)):
        sub.wallet_auto_debit = str(sub.id) not in paid_ids and sub.created_at not in paid_at
    db.flush()


def charged_for(db: Session, record: "m.delivery_records") -> int:
    """What the wallet has paid for this delivery so far, corrections included."""
    t = m.wallet_transactions
    return int(db.scalar(
        select(func.coalesce(func.sum(case((t.type == "debit", t.amount), else_=-t.amount)), 0))
        .where(t.customer_id == record.customer_id, t.reference_type == DELIVERY_CHARGE, t.reference_id == str(record.id))
    ))


def save_delivery(
    db: Session,
    sub: "m.subscriptions",
    target: date,
    *,
    quantity_ordered: float,
    quantity_delivered: float,
    status: str,
    new_record: dict,
    changes: dict,
) -> "m.delivery_records":
    """Creates or updates the one record for this subscription and day, moves the
    schedule on, and bills postpaid customers. Flushes but does not commit.

    `new_record` is only used when the day has no record yet; `changes` always applies."""
    now = m.utcnow()
    # Serializes two people (or a double tap) marking the same delivery.
    db.execute(select(m.subscriptions.id).where(m.subscriptions.id == sub.id).with_for_update())
    db.refresh(sub, ["next_delivery_date"])

    record = db.scalar(
        select(m.delivery_records)
        .where(m.delivery_records.subscription_id == sub.id, m.delivery_records.delivery_date == target)
        .execution_options(populate_existing=True)
    )
    previously_delivered = float(record.quantity_delivered) if record else 0
    if record is None:
        record = m.delivery_records(
            id=str(uuid.uuid4()), subscription_id=sub.id, delivery_date=target, created_at=now, **new_record
        )
        db.add(record)
    record.quantity_ordered = quantity_ordered
    record.quantity_delivered = quantity_delivered
    record.pending_qty = quantity_ordered - quantity_delivered
    # Admin's save re-sends every row; keep the delivery boy's reason for a zero.
    if not (status == "not_delivered" and record.status in ("skipped", "damaged")):
        record.status = status
    record.delivered_at = now
    record.updated_at = now
    for column, value in changes.items():
        setattr(record, column, value)
    db.flush()

    # Advance only the first time this day is marked — re-saving an
    # already-marked day must not push the schedule forward twice.
    if sub.next_delivery_date and sub.next_delivery_date <= target:
        sub.next_delivery_date = add_frequency_days(target, sub.frequency, parse_day_wise_days(sub.day_wise_days))

    # Postpaid billing: the wallet pays for exactly what was delivered, the moment
    # it's marked, and a correction moves only the difference. Prepaid plans already
    # paid upfront. A day delivered before billing began stays unbilled when edited.
    charged = charged_for(db, record)
    bills_now = billed_per_delivery(sub, sub.customers)
    if quantity_delivered != previously_delivered and (charged or (bills_now and not previously_delivered)):
        extra = int(quantity_delivered * float(sub.rate or 0)) - charged
        if extra != 0:
            label = "Delivery charge" if extra > 0 else "Delivery correction"
            # Postpaid is allowed to go negative — that running due is the point.
            move_money(
                db, lock_wallet(db, sub.customer_id), -extra,
                reference_type=DELIVERY_CHARGE, reference_id=record.id,
                notes=f"{label}: {plain_number(quantity_delivered)} unit(s) on {target.isoformat()}",
            )
    return record
