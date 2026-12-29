"""What a requested change costs a prepaid customer, and charging it.

A prepaid plan was paid for up front, so a bigger quantity, a dearer size or
more frequent deliveries must be paid for too — for the deliveries left, from
the day the change starts. The charge is tagged as pending until then, so
asking for something else (or cancelling) before that day gives it back."""
from datetime import date, timedelta

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from .. import models as m
from ..core.http import js_number
from .subscription_lifecycle import CHANGE_CHARGE_PENDING, add_frequency_days, count_occurrences, parse_day_wise_days
from .wallet import lock_wallet, move_money

MAX_QUANTITY = 1000


def whole_quantity(value) -> int | None:
    """A sensible quantity (1, 2, 3…), or None for zero, negatives, fractions and junk."""
    n = js_number(value)
    return int(n) if 1 <= n <= MAX_QUANTITY and n == int(n) else None


def extra_cost(db: Session, sub: "m.subscriptions", effective: date) -> int:
    """How much more the plan costs with its pending change than without it, from
    `effective` to its end. A plan with no end date is compared over 6 weeks (every
    schedule repeats within that), which tells whether it gets dearer, not by how much."""
    days = parse_day_wise_days(sub.day_wise_days)
    first = sub.next_delivery_date
    if first is None:
        return 0
    while first < effective:
        first = add_frequency_days(first, sub.frequency, days)
    end = sub.expires_at or first + timedelta(days=41)

    frequency = sub.pending_frequency or sub.frequency
    new_days = parse_day_wise_days(sub.pending_day_wise_days) or days
    rate = new_rate = int(sub.rate or 0)
    if sub.pending_variant_id and str(sub.pending_variant_id) != str(sub.variant_id):
        new_rate = int(db.get(m.product_variants, sub.pending_variant_id).subscription)
    quantity = sub.quantity if sub.pending_quantity is None else sub.pending_quantity

    now_costs = rate * sub.quantity * count_occurrences(first, end, sub.frequency, days)
    will_cost = new_rate * quantity * count_occurrences(first, end, frequency, new_days)
    return will_cost - now_costs


def pending_charge(db: Session, sub: "m.subscriptions") -> int:
    """What the customer has already paid for a change that hasn't started yet."""
    t = m.wallet_transactions
    return int(db.scalar(
        select(func.coalesce(func.sum(case((t.type == "debit", t.amount), else_=-t.amount)), 0))
        .where(t.customer_id == sub.customer_id, t.reference_type == CHANGE_CHARGE_PENDING, t.reference_id == str(sub.id))
    ))


def refund_pending_charge(db: Session, sub: "m.subscriptions", keep: int = 0) -> int:
    """Gives back what was paid for a change that won't happen, beyond `keep`."""
    refund = pending_charge(db, sub) - max(0, keep)
    if refund <= 0:
        return 0
    move_money(
        db, lock_wallet(db, sub.customer_id), refund,
        reference_type=CHANGE_CHARGE_PENDING, reference_id=sub.id, notes="Refund: subscription change withdrawn",
    )
    return refund
