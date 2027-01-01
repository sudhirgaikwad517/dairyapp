"""Postpaid dues: the limit the admin sets, and stopping and restarting deliveries over them."""
from datetime import date

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import models as m
from .daily_delivery import billed_per_delivery
from .subscription_lifecycle import end_pause, start_pause

LIMIT_KEY = "postpaid_limit"
MAX_LIMIT = 1_000_000
STOPPED_MESSAGE = "Your deliveries are stopped because of a pending payment. Please pay your dues or contact us to start again."


def get_limit(db: Session) -> int | None:
    """Rupees a postpaid customer may owe before the admin is warned; None until it is set."""
    row = db.get(m.site_settings, LIMIT_KEY)
    return int(row.value) if row and row.value else None


def set_limit(db: Session, limit: int) -> None:
    """Does not commit."""
    now = m.utcnow()
    row = db.get(m.site_settings, LIMIT_KEY)
    if row:
        row.value, row.updated_at = limit, now
    else:
        db.add(m.site_settings(key=LIMIT_KEY, value=limit, created_at=now, updated_at=now))


def _held_plans(customer_id=None):
    s, h = m.subscriptions, m.payment_holds
    stmt = select(s).join(h, h.subscription_id == s.id).where(s.status == "paused")
    return stmt.where(s.customer_id == customer_id) if customer_id else stmt


def is_held(db: Session, customer_id, subscription_id=None) -> bool:
    """Whether the customer (or this one plan) was stopped for not paying."""
    stmt = _held_plans(customer_id)
    if subscription_id:
        stmt = stmt.where(m.subscriptions.id == subscription_id)
    return db.scalar(stmt.limit(1)) is not None


def release_hold(db: Session, subscription_id) -> None:
    db.execute(delete(m.payment_holds).where(m.payment_holds.subscription_id == subscription_id))


def dues(db: Session, today: date) -> list[dict]:
    """Postpaid customers who owe the limit or more, and everyone stopped for it
    (even once they have paid, so that they can be started again)."""
    limit = get_limit(db)
    c, w, s = m.customers, m.customer_wallets, m.subscriptions
    held = {sub.customer_id for sub in db.scalars(_held_plans())}
    over = db.scalars(
        select(w.customer_id).join(c, c.id == w.customer_id).where(c.customer_type == "postpaid", w.balance <= -limit)
    ).all() if limit else []
    ids = held | set(over)
    if not ids:
        return []
    running = {
        sub.customer_id for sub in db.scalars(select(s).where(
            s.customer_id.in_(ids), s.status == "active", s.wallet_auto_debit, s.expires_at.is_(None) | (s.expires_at >= today)
        ))
    }
    rows = db.execute(
        select(c, w.balance, m.delivery_boys.name)
        .outerjoin(w, w.customer_id == c.id)
        .outerjoin(m.delivery_boys, m.delivery_boys.id == c.delivery_boy_id)
        .where(c.id.in_(ids))
        .order_by(w.balance, c.code)
    ).all()
    return [
        {
            "customerId": customer.id,
            "code": customer.code,
            "name": customer.name,
            "mobile": customer.phone,
            "deliveryBoy": boy,
            "due": max(0, -int(balance or 0)),
            "overLimit": bool(limit) and int(balance or 0) <= -limit,
            "state": "stopped" if customer.id in held else "running" if customer.id in running else "none",
        }
        for customer, balance, boy in rows
    ]


def stop_for_payment(db: Session, customer: "m.customers", first_day: date) -> list:
    """Pauses every plan paid per delivery until the admin starts it again; plans
    already paid for carry on. Returns the plans stopped. Does not commit."""
    s = m.subscriptions
    held = {sub.id for sub in db.scalars(_held_plans(customer.id))}
    plans = db.scalars(
        select(s).where(s.customer_id == customer.id, s.status.in_(("active", "paused"))).with_for_update()
    ).all()
    stopped = [sub for sub in plans if sub.id not in held and billed_per_delivery(sub, customer)]
    for sub in stopped:
        start_pause(sub, first_day, None)
        release_hold(db, sub.id)
        db.add(m.payment_holds(subscription_id=sub.id, created_at=m.utcnow()))
    return stopped


def start_after_payment(db: Session, customer: "m.customers", first_day: date, today: date) -> list:
    """Restarts only what `stop_for_payment` stopped. Does not commit."""
    plans = db.scalars(_held_plans(customer.id).with_for_update(of=m.subscriptions)).all()
    for sub in plans:
        end_pause(sub, first_day, today)
        release_hold(db, sub.id)
    return plans
