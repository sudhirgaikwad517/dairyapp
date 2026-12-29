"""What is due on a day, and marking it — shared by the admin panel's Mark Daily
Delivery and the delivery app, so both bill and move the schedule on identically."""
import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .subscription_lifecycle import add_frequency_days, parse_day_wise_days, promote_pending_if_due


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
    if any(start <= target <= end for start, end in vacations):
        return False
    days = parse_day_wise_days(sub.day_wise_days)
    while current < target:
        current = add_frequency_days(current, sub.frequency, days)
    return current == target


def due_subscriptions(db: Session, target: date, conditions: list, options: list) -> list:
    """Active subscriptions matching `conditions` that should be delivered on `target`,
    with any change request effective by then applied. The caller commits — but only
    for today or earlier: for a future date the changes must be left to roll back."""
    s = m.subscriptions
    subs = db.scalars(
        select(s).where(s.status == "active", s.next_delivery_date <= target, *conditions).options(*options)
    ).all()

    vacations: dict = {}
    for v in db.scalars(select(m.vacations).where(m.vacations.from_date <= target, m.vacations.to_date >= target)):
        vacations.setdefault(v.customer_id, []).append((v.from_date, v.to_date))

    due = []
    for sub in subs:
        promote_pending_if_due(db, sub, target)
        if is_due_on(sub, target, vacations.get(sub.customer_id, [])):
            due.append(sub)
    return due


def _wallet_for_update(db: Session, customer_id, now):
    wallet = db.scalar(select(m.customer_wallets).where(m.customer_wallets.customer_id == customer_id).with_for_update())
    if wallet is None:
        wallet = m.customer_wallets(id=str(uuid.uuid4()), customer_id=customer_id, balance=0, created_at=now, updated_at=now)
        db.add(wallet)
        db.flush()
    return wallet


def _qty(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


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

    # Postpaid customers pay per delivery — the previously-billed quantity
    # makes re-saving a corrected delivery bill only the difference.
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

    # Postpaid billing: charge the wallet for exactly what was delivered, the
    # moment it's marked. Prepaid plans already paid upfront.
    if sub.wallet_auto_debit and sub.customers and sub.customers.customer_type == "postpaid":
        delta_amount = (quantity_delivered - previously_delivered) * float(sub.rate or 0)
        if delta_amount != 0:
            wallet = _wallet_for_update(db, sub.customer_id, now)
            # Postpaid is allowed to go negative — that running due is the point.
            new_balance = int(wallet.balance) - int(delta_amount)
            wallet.balance = new_balance
            wallet.updated_at = now
            label = "Delivery charge" if delta_amount > 0 else "Delivery correction"
            db.add(m.wallet_transactions(
                id=str(uuid.uuid4()),
                customer_id=sub.customer_id,
                type="debit" if delta_amount > 0 else "credit",
                amount=int(abs(delta_amount)),
                balance_after=new_balance,
                reference_type="subscription_delivery",
                reference_id=record.id,
                notes=f"{label}: {_qty(quantity_delivered)} unit(s) on {target.isoformat()}",
                created_at=now,
                updated_at=now,
            ))
            db.flush()
    return record
