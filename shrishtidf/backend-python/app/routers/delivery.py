"""/api/v1/delivery-boy — the delivery app."""
from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from .. import models as m
from ..core.dates import india_today, parse_date_only
from ..core.deps import DB, Body
from ..core.http import fail, guard, js_number, ok, query, respond, truthy
from ..core.security import (
    authenticate_delivery_boy,
    check_password,
    delivery_login_limiter,
    revoke_token,
    sign_delivery_boy_token,
)
from ..core.serialize import to_dict
from ..services.daily_delivery import due_subscriptions, packet_size, save_delivery

router = APIRouter(prefix="/delivery-boy")
DeliveryBoy = Depends(authenticate_delivery_boy)


def _profile(boy) -> dict:
    return {"id": boy.id, "name": boy.name, "phone": boy.phone, "hub": boy.hubs.name if boy.hubs else None}


@router.post("/login")
@guard()
def login(request: Request, body: Body, db: DB):
    phone, password = body.get("phone"), body.get("password")
    if not truthy(phone) or not truthy(password):
        return fail(400, "Phone and password are required")

    delivery_login_limiter.check(request, str(phone))

    # Phone or username both work as the login id.
    boy = db.scalar(
        select(m.delivery_boys)
        .options(selectinload(m.delivery_boys.hubs))
        .where(or_(m.delivery_boys.phone == phone, m.delivery_boys.username == phone))
        .limit(1)
    )
    if boy is None or not boy.is_active:
        delivery_login_limiter.failed(request, str(phone))
        return fail(401, "Invalid credentials or inactive account")
    if not boy.password:
        return fail(401, "Password not set. Please contact admin.")
    if not check_password(str(password), boy.password):
        delivery_login_limiter.failed(request, str(phone))
        return fail(401, "Invalid credentials")

    token = sign_delivery_boy_token(boy.id, boy.phone or "")
    return ok({"token": token, "deliveryBoy": _profile(boy)})


@router.get("/me")
@guard()
def me(db: DB, auth: dict = DeliveryBoy):
    boy = db.scalar(select(m.delivery_boys).options(selectinload(m.delivery_boys.hubs)).where(m.delivery_boys.id == auth["id"]))
    if boy is None or not boy.is_active:
        return fail(401, "Account is inactive or deleted")
    return ok({"deliveryBoy": _profile(boy)})


@router.post("/logout")
@guard()
def logout(db: DB, auth: dict = DeliveryBoy):
    # Shares the revoked_admin_tokens table with admin/staff logout.
    revoke_token(db, auth.get("jti"))
    return respond({"success": True, "message": "Logged out successfully"})


CUSTOMER_FIELDS = [
    # No phone: delivery boys must not see customers' numbers.
    "id", "name", "address", "flat_no", "society_name", "landmark",
    "latitude", "longitude", "delivery_sequence",
]


def _run_row(row, extra: dict) -> dict:
    """`row` is a delivery record or a due subscription; both have the same relations."""
    variant = row.product_variants
    return {
        **extra,
        "customers": to_dict(row.customers, select=CUSTOMER_FIELDS),
        "products": to_dict(row.products, select=["id", "name", "image_url"]),
        "product_variants": {
            "id": variant.id,
            "size_label": variant.size_label,
            # A 1 L pack made of two 500 ml packets is counted, and can be part-delivered, by packet.
            "packets": variant.packets or 1,
            "packet_size": packet_size(variant, variant.size_label),
        } if variant else None,
    }


def _due_subscriptions(db, boy_id, day, subscription_id=None) -> list:
    """This boy's active subscriptions that should be delivered on `day` (today)."""
    s = m.subscriptions
    conditions = [s.customer_id.in_(select(m.customers.id).where(m.customers.delivery_boy_id == boy_id))]
    if subscription_id is not None:
        conditions.append(s.id == subscription_id)
    return due_subscriptions(
        db, day, conditions, [selectinload(s.customers), selectinload(s.products), selectinload(s.product_variants)]
    )


@router.get("/run")
@guard()
def daily_run(request: Request, db: DB, auth: dict = DeliveryBoy):
    """The delivery boy's round for a date (default today): what is already marked,
    plus — for today — every subscription still due. An unmarked delivery has no
    record yet, so its `id` is the subscription's; /mark accepts either."""
    today = india_today()
    date_param = query(request, "date")
    day = parse_date_only(date_param) if date_param else today

    records = db.scalars(
        select(m.delivery_records)
        .where(m.delivery_records.delivery_boy_id == auth["id"], m.delivery_records.delivery_date == day)
        .options(
            selectinload(m.delivery_records.customers),
            selectinload(m.delivery_records.products),
            selectinload(m.delivery_records.product_variants),
        )
    ).all()
    rows = [_run_row(r, to_dict(r)) for r in records]

    if day == today:
        due = _due_subscriptions(db, auth["id"], day)
        # Looked up by subscription, not by boy: admin may have marked it without one.
        marked = set(db.scalars(select(m.delivery_records.subscription_id).where(
            m.delivery_records.delivery_date == day,
            m.delivery_records.subscription_id.in_([s.id for s in due]),
        )))
        rows += [
            _run_row(s, {
                "id": s.id,
                "subscription_id": s.id,
                "customer_id": s.customer_id,
                "delivery_date": day,
                "quantity_ordered": s.due_quantity,
                "quantity_delivered": 0,
                "status": "pending",
                "remark": None,
            })
            for s in due if s.id not in marked
        ]
        db.commit()  # any change request that took effect today

    rows.sort(key=lambda r: (r["customers"]["delivery_sequence"], r["customers"]["name"] or "", str(r["customer_id"])))
    return ok(rows)


@router.patch("/run/{record_id}/mark")
@guard()
def mark_delivery(record_id: str, body: Body, db: DB, auth: dict = DeliveryBoy):
    """Marks a delivery delivered / skipped / damaged. `record_id` is a delivery
    record, or the subscription id for one not marked yet today."""
    status = body.get("status")
    if status not in ("delivered", "skipped", "damaged"):
        return fail(400, "Invalid status")

    record = db.get(m.delivery_records, record_id)
    if record is not None:
        if str(record.delivery_boy_id) != str(auth["id"]):
            return fail(403, "Record does not belong to you")
        sub, day, ordered = record.subscriptions, record.delivery_date, float(record.quantity_ordered)
    else:
        day = india_today()
        due = _due_subscriptions(db, auth["id"], day, record_id)
        if not due:
            already = db.scalar(select(m.delivery_records.id).where(
                m.delivery_records.subscription_id == record_id, m.delivery_records.delivery_date == day,
            ).limit(1))
            if already is not None:
                return fail(409, "This delivery is already marked")
            return fail(404, "This delivery is not on your list for today")
        sub = due[0]
        ordered = float(sub.due_quantity)

    delivered = 0.0
    if status == "delivered":
        delivered = js_number(body["quantityDelivered"]) if body.get("quantityDelivered") is not None else ordered
        if not 0 < delivered < 10000:  # also rejects NaN
            return fail(400, "Enter the quantity delivered, or use Skip")

    changes = {
        column: body[key] or None
        for key, column in (("remark", "remark"), ("leakPhotoUrl", "leak_photo_url"), ("deliveryPhotoUrl", "delivery_photo_url"))
        if key in body
    }
    if changes.get("remark"):
        changes["remark"] = str(changes["remark"])[:255]

    record = save_delivery(
        db, sub, day,
        quantity_ordered=ordered,
        quantity_delivered=delivered,
        status=status,
        new_record={
            "customer_id": sub.customer_id,
            "delivery_boy_id": auth["id"],
            "product_id": sub.product_id,
            "variant_id": sub.variant_id,
        },
        changes=changes,
    )
    db.commit()
    db.refresh(record)
    return ok(record)


@router.get("/upload-url")
def upload_url(auth: dict = DeliveryBoy):
    # Presigned-URL generation (S3/R2) isn't implemented yet.
    return ok({"uploadUrl": "", "fileUrl": ""})
