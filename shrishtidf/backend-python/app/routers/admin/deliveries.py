"""Delivery boys (full management) and Mark Daily Delivery."""
import uuid
from datetime import timedelta

from fastapi import APIRouter, Request
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from ... import models as m
from ...core.dates import format_date_only, india_today, js_date_to_date, parse_date_only
from ...core.deps import DB, Body
from ...core.http import fail, guard, js_number, ok, query, respond, truthy
from ...core.security import hash_password
from ...services.daily_delivery import DELIVERY_CHARGE, charged_for, due_subscriptions, save_delivery
from ...services.wallet import lock_wallet, move_money
from .common import coalesce, csv_response, num0, paginate, perm, total_pages

router = APIRouter()


# ---- delivery boys ----------------------------------------------------------------

def _map_boy(d) -> dict:
    # Never include `password` — login credentials must never round-trip through any API response.
    return {
        "id": d.id,
        "name": d.name,
        "firstName": d.first_name or d.name,
        "middleName": d.middle_name or "",
        "lastName": d.last_name or "",
        "phone": d.phone,
        "dateOfBirth": d.date_of_birth,
        "address": d.address,
        "city": d.city,
        "hubId": d.hub_id,
        "hub": d.hubs.name if d.hubs else None,
        "photoUrl": d.photo_url,
        "aadharUrl": d.aadhar_url,
        "username": d.username,
        "isActive": d.is_active,
        "createdAt": d.created_at,
    }


def _boy_filters(request: Request) -> list:
    q = lambda name: query(request, name)  # noqa: E731
    b = m.delivery_boys
    conditions = []
    if q("name"):
        conditions.append(b.name.ilike(f"%{q('name')}%"))
    if q("phone"):
        conditions.append(b.phone.like(f"%{q('phone')}%"))
    if q("address"):
        conditions.append(b.address.ilike(f"%{q('address')}%"))
    if q("city"):
        conditions.append(b.city.ilike(f"%{q('city')}%"))
    if q("hubId"):
        conditions.append(b.hub_id == q("hubId"))
    if q("status"):
        conditions.append(b.is_active.is_(q("status") == "active"))
    if q("dob"):
        conditions.append(b.date_of_birth == js_date_to_date(q("dob")))
    return conditions


@router.get("/logistics/delivery-boys/export")
@guard("Server Error")
def boys_export(request: Request, db: DB, user: dict = perm("delivery_boy", "excel")):
    rows = db.scalars(
        select(m.delivery_boys)
        .where(*_boy_filters(request))
        .options(selectinload(m.delivery_boys.hubs))
        .order_by(m.delivery_boys.name)
    ).all()
    return csv_response(
        ["Name", "Date of Birth", "Mobile", "Address", "City", "Hub", "Username", "Status"],
        [
            [
                b.name, format_date_only(b.date_of_birth) if b.date_of_birth else "", b.phone or "",
                b.address or "", b.city or "", b.hubs.name if b.hubs else "", b.username or "",
                "Activated" if b.is_active else "Deactivated",
            ]
            for b in rows
        ],
        "delivery-boys",
    )


@router.get("/logistics/delivery-boys/{id}")
@guard("Server Error")
def boys_show(id: str, db: DB, user: dict = perm("delivery_boy", "view")):
    boy = db.get(m.delivery_boys, id)
    if boy is None:
        return fail(404, "Delivery boy not found")
    return ok(_map_boy(boy))


@router.patch("/logistics/delivery-boys/{id}")
@guard("Server Error")
def boys_update(id: str, body: Body, db: DB, user: dict = perm("delivery_boy", "update")):
    b = body
    boy = db.get(m.delivery_boys, id)
    if boy is None:
        return fail(404, "Delivery boy not found")
    if truthy(b.get("phone")) and b["phone"] != boy.phone and db.scalar(
        select(m.delivery_boys.id).where(m.delivery_boys.phone == b["phone"]).limit(1)
    ) is not None:
        return fail(422, "This mobile number is already in use")
    if truthy(b.get("username")) and b["username"] != boy.username and db.scalar(
        select(m.delivery_boys.id).where(m.delivery_boys.username == b["username"])
    ) is not None:
        return fail(422, "This username is already in use")
    if truthy(b.get("hubId")) and db.get(m.hubs, b["hubId"]) is None:
        return fail(422, "Selected hub does not exist")

    if "firstName" in b or "middleName" in b or "lastName" in b:
        parts = [
            b["firstName"] if "firstName" in b else boy.first_name,
            b["middleName"] if "middleName" in b else boy.middle_name,
            b["lastName"] if "lastName" in b else boy.last_name,
        ]
        boy.name = " ".join(str(p) for p in parts if p) or boy.name
    if "firstName" in b:
        boy.first_name = b["firstName"]
    if "middleName" in b:
        boy.middle_name = b["middleName"] or None
    if "lastName" in b:
        boy.last_name = b["lastName"]
    for key, column in (("phone", "phone"), ("address", "address"), ("city", "city"), ("username", "username")):
        if key in b:
            setattr(boy, column, b[key])
    if "dateOfBirth" in b:
        boy.date_of_birth = js_date_to_date(b["dateOfBirth"]) if truthy(b["dateOfBirth"]) else None
    for key, column in (("hubId", "hub_id"), ("photoUrl", "photo_url"), ("aadharUrl", "aadhar_url")):
        if key in b:
            setattr(boy, column, b[key] or None)
    if "status" in b:
        boy.is_active = truthy(b["status"])
    if truthy(b.get("password")):
        boy.password = hash_password(str(b["password"]))
    boy.updated_at = m.utcnow()
    db.commit()
    db.expire(boy, ["hubs"])
    return ok(_map_boy(boy))


@router.get("/logistics/delivery-boys")
@guard("Server Error")
def boys_index(request: Request, db: DB, user: dict = perm("delivery_boy", "view")):
    conditions = _boy_filters(request)
    if not query(request, "page"):
        boys = db.scalars(
            select(m.delivery_boys)
            .where(m.delivery_boys.is_active.is_(True), *conditions)
            .order_by(m.delivery_boys.name)
        ).all()
        return ok([{"id": b.id, "name": b.name, "phone": b.phone} for b in boys])

    page, page_size = paginate(request)
    total = db.scalar(select(func.count()).select_from(m.delivery_boys).where(*conditions)) or 0
    rows = db.scalars(
        select(m.delivery_boys)
        .where(*conditions)
        .options(selectinload(m.delivery_boys.hubs))
        .order_by(m.delivery_boys.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ok({"rows": [_map_boy(b) for b in rows], "total": total, "page": page, "pageSize": page_size, "totalPages": total_pages(total, page_size)})


@router.post("/logistics/delivery-boys")
@guard("Server Error")
def boys_create(body: Body, db: DB, user: dict = perm("delivery_boy", "create")):
    b = body
    required = ("firstName", "lastName", "phone", "address", "city", "username", "password")
    if not all(truthy(b.get(k)) for k in required):
        return fail(422, "First name, last name, mobile, address, city, username and password are required")
    if db.scalar(select(m.delivery_boys.id).where(m.delivery_boys.phone == b["phone"]).limit(1)) is not None:
        return fail(422, "This mobile number is already in use")
    if db.scalar(select(m.delivery_boys.id).where(m.delivery_boys.username == b["username"])) is not None:
        return fail(422, "This username is already in use")
    if truthy(b.get("hubId")) and db.get(m.hubs, b["hubId"]) is None:
        return fail(422, "Selected hub does not exist")

    now = m.utcnow()
    boy = m.delivery_boys(
        id=str(uuid.uuid4()),
        name=" ".join(str(p) for p in (b["firstName"], b.get("middleName"), b["lastName"]) if p),
        first_name=b["firstName"],
        middle_name=b.get("middleName") or None,
        last_name=b["lastName"],
        phone=b["phone"],
        date_of_birth=js_date_to_date(b["dateOfBirth"]) if truthy(b.get("dateOfBirth")) else None,
        address=b["address"],
        city=b["city"],
        hub_id=b.get("hubId") or None,
        photo_url=b.get("photoUrl") or None,
        aadhar_url=b.get("aadharUrl") or None,
        username=b["username"],
        password=hash_password(str(b["password"])),
        is_active=b.get("status") is not False,
        created_at=now,
        updated_at=now,
    )
    db.add(boy)
    db.commit()
    return ok(_map_boy(boy), status=201)


# ---- mark daily delivery -------------------------------------------------------------

def _map_row(row: dict) -> dict:
    ordered = float(row["quantityOrdered"])
    delivered = row["quantityDelivered"]
    pending = row["pendingQty"]
    return {
        "recordId": row.get("recordId") or None,
        "subscriptionId": row["subscription_id"],
        "customerId": row["customer_id"],
        "customerName": row["customerName"],
        "address": row["address"],
        "hub": row["hub"],
        "city": row["city"],
        "deliveryBoyId": row["delivery_boy_id"],
        "deliveryBoy": row["deliveryBoy"],
        "deliveryMode": row["deliveryMode"],
        "productId": row["product_id"],
        "productName": row["productName"],
        "variantId": row["variant_id"],
        "planQuantity": row["planQuantity"],
        "packets": row["packets"],
        "customerType": row["customerType"],
        "quantityOrdered": ordered,
        "quantityDelivered": float(delivered) if delivered is not None else ordered,
        "pendingQty": float(pending) if pending is not None else 0,
        "remark": row["remark"] or "",
        "bottlesCollected": row["bottlesCollected"] or 0,
        "status": row["status"] or "pending",
        "deliveredAt": row["deliveredAt"] or None,
    }


def _product_label(product, variant) -> str:
    return f"{product.name if product else ''}{f' - {variant.size_label}' if variant else ''}"


@router.get("/logistics/daily-deliveries")
@guard("Server Error")
def daily_index(request: Request, db: DB, user: dict = perm("mark_daily_delivery", "view")):
    date_str = query(request, "date") or format_date_only(india_today())
    target = parse_date_only(date_str)

    customer_conditions = []
    if query(request, "deliveryBoyId"):
        customer_conditions.append(m.customers.delivery_boy_id == query(request, "deliveryBoyId"))
    if query(request, "hubId"):
        customer_conditions.append(m.customers.hub_id == query(request, "hubId"))
    if query(request, "city"):
        customer_conditions.append(m.customers.city.ilike(f"%{query(request, 'city')}%"))
    customer_ids = select(m.customers.id).where(*customer_conditions)

    def customer_options(rel):
        customer = selectinload(rel)
        return [customer, customer.selectinload(m.customers.hubs), customer.selectinload(m.customers.delivery_boys)]

    records = db.scalars(
        select(m.delivery_records)
        .where(m.delivery_records.delivery_date == target, m.delivery_records.customer_id.in_(customer_ids))
        .options(
            *customer_options(m.delivery_records.customers),
            selectinload(m.delivery_records.products),
            selectinload(m.delivery_records.product_variants),
        )
    ).all()

    resolved = due_subscriptions(
        db, target,
        [m.subscriptions.customer_id.in_(customer_ids)],
        [
            *customer_options(m.subscriptions.customers),
            selectinload(m.subscriptions.products),
            selectinload(m.subscriptions.product_variants),
        ],
    )

    rows = []
    for r in records:
        c = r.customers
        rows.append({
            "recordId": r.id,
            "subscription_id": r.subscription_id,
            "customer_id": r.customer_id,
            "customerName": c.name if c else None,
            "address": c.address if c else None,
            "hub": c.hubs.name if c and c.hubs else None,
            "city": c.city if c else None,
            "delivery_boy_id": r.delivery_boy_id,
            "deliveryBoy": c.delivery_boys.name if c and c.delivery_boys else None,
            "deliveryMode": c.delivery_mode if c else None,
            "product_id": r.product_id,
            "productName": _product_label(r.products, r.product_variants),
            "variant_id": r.variant_id,
            "quantityOrdered": r.quantity_ordered,
            "planQuantity": None,
            "quantityDelivered": r.quantity_delivered,
            "packets": (r.product_variants.packets if r.product_variants else None) or 1,
            "customerType": c.customer_type if c else None,
            "pendingQty": r.pending_qty,
            "remark": r.remark,
            "bottlesCollected": r.bottles_collected,
            "status": r.status,
            "deliveredAt": r.delivered_at,
        })

    marked = {r.subscription_id for r in records}
    for s in resolved:
        if s.id in marked:
            continue
        c = s.customers
        rows.append({
            "recordId": None,
            "subscription_id": s.id,
            "customer_id": s.customer_id,
            "customerName": c.name if c else None,
            "address": c.address if c else None,
            "hub": c.hubs.name if c and c.hubs else None,
            "city": c.city if c else None,
            "delivery_boy_id": (c.delivery_boy_id if c else None) or None,
            "deliveryBoy": c.delivery_boys.name if c and c.delivery_boys else None,
            "deliveryMode": c.delivery_mode if c else None,
            "product_id": s.product_id,
            "productName": _product_label(s.products, s.product_variants),
            "variant_id": s.variant_id,
            "quantityOrdered": s.due_quantity,
            "planQuantity": s.quantity,
            "quantityDelivered": None,
            "packets": (s.product_variants.packets if s.product_variants else None) or 1,
            "customerType": c.customer_type if c else None,
            "pendingQty": 0,
            "remark": "",
            "bottlesCollected": 0,
            "status": "pending",
            "deliveredAt": None,
        })

    balances = dict(db.execute(
        select(m.customer_wallets.customer_id, m.customer_wallets.balance)
        .where(m.customer_wallets.customer_id.in_({r["customer_id"] for r in rows}))
    ).tuples().all())
    data = [{**_map_row(r), "walletBalance": int(balances.get(r["customer_id"], 0))} for r in rows]
    if target <= india_today():
        db.commit()  # change requests that have taken effect
    return respond({"success": True, "data": data, "date": date_str})


@router.post("/logistics/daily-deliveries")
@guard("Server Error")
def daily_save(body: Body, db: DB, user: dict = perm("mark_daily_delivery", "create")):
    date_str, deliveries = body.get("date"), body.get("deliveries")
    if not truthy(date_str) or not isinstance(deliveries, list) or not deliveries:
        return fail(422, "Date and at least one delivery entry are required")
    target = parse_date_only(date_str)
    if target > india_today():
        return fail(422, "This day has not come yet, so it can't be marked. You can change its quantity instead.")

    for d in deliveries:
        for key in ("quantityOrdered", "quantityDelivered"):
            if d.get(key) is not None and not 0 <= js_number(d[key]) < 10000:  # also rejects NaN
                return fail(422, "Quantities must be 0 or more")

    saved = 0
    for d in deliveries:
        sub = db.scalar(
            select(m.subscriptions).where(m.subscriptions.id == d.get("subscriptionId")).options(selectinload(m.subscriptions.customers))
        )
        if sub is None:
            continue

        quantity_ordered = js_number(coalesce(d.get("quantityOrdered"), sub.quantity))
        quantity_delivered = js_number(coalesce(d.get("quantityDelivered"), quantity_ordered))
        save_delivery(
            db, sub, target,
            quantity_ordered=quantity_ordered,
            quantity_delivered=quantity_delivered,
            status="delivered" if quantity_delivered > 0 else "not_delivered",
            new_record={
                "customer_id": sub.customer_id,
                "delivery_boy_id": d.get("deliveryBoyId") or None,
                "product_id": d.get("productId") or sub.product_id,
                "variant_id": d.get("variantId") or sub.variant_id,
            },
            changes={"remark": d.get("remark") or None, "bottles_collected": int(num0(d.get("bottlesCollected")))},
        )
        db.commit()
        saved += 1

    return ok({"saved": saved})


@router.post("/logistics/daily-deliveries/day-quantity")
@guard("Server Error")
def day_quantity_save(body: Body, db: DB, user: dict = perm("mark_daily_delivery", "update")):
    """Sets how much one customer wants on one day only (half or double tomorrow, say).
    The plan keeps its own quantity, and sending that quantity removes the change."""
    if not truthy(body.get("date")) or not truthy(body.get("subscriptionId")):
        return fail(422, "Date and subscription are required")
    day, today = parse_date_only(body["date"]), india_today()
    if not today <= day <= today + timedelta(days=60):
        return fail(422, "Choose a day from today up to 60 days ahead")
    sub = db.scalar(select(m.subscriptions).where(m.subscriptions.id == body["subscriptionId"]).with_for_update())
    if sub is None or sub.status == "cancelled":
        return fail(404, "Subscription not found")
    if db.scalar(select(m.delivery_records.id).where(
        m.delivery_records.subscription_id == sub.id, m.delivery_records.delivery_date == day,
    ).limit(1)) is not None:
        return fail(409, "This delivery is already marked. Change its delivered quantity, or unmark it first.")

    quantity = js_number(body.get("quantity"))
    variant = db.get(m.product_variants, sub.variant_id) if sub.variant_id else None
    packets = (variant.packets if variant else None) or 1
    # A 1 L pack of two pouches can be halved; a single pouch can't.
    if not 0 < quantity <= 1000 or not float(quantity * packets).is_integer():
        smallest = "0.5, 1, 1.5, 2" if packets == 2 else "1, 2, 3" if packets == 1 else f"steps of 1/{packets}"
        return fail(422, f"Please enter a quantity in whole packets ({smallest}…)")

    d = m.subscription_day_quantities
    row = db.scalar(select(d).where(d.subscription_id == sub.id, d.delivery_date == day))
    if quantity == sub.quantity and not (sub.change_effective_date and sub.change_effective_date <= day):
        if row is not None:
            db.delete(row)
    elif row is None:
        db.add(d(subscription_id=sub.id, delivery_date=day, quantity=quantity, updated_at=m.utcnow()))
    else:
        row.quantity = quantity
        row.updated_at = m.utcnow()
    db.commit()
    return ok({"quantity": quantity})


@router.post("/logistics/daily-deliveries/{id}/unmark")
@guard("Server Error")
def daily_unmark(id: str, db: DB, user: dict = perm("mark_daily_delivery", "update")):
    record = db.scalar(
        select(m.delivery_records)
        .where(m.delivery_records.id == id)
        .options(selectinload(m.delivery_records.subscriptions).selectinload(m.subscriptions.customers))
    )
    if record is None:
        return fail(404, "Delivery record not found")

    record_date = record.delivery_date
    sub = record.subscriptions

    # Whatever was charged for this delivery goes back — unmarking means it never
    # happened. Locked first: a correction saved at the same moment is counted too.
    db.execute(select(m.subscriptions.id).where(m.subscriptions.id == sub.id).with_for_update())
    if db.scalar(select(m.delivery_records.id).where(m.delivery_records.id == id)) is None:
        return fail(404, "Delivery record not found")  # a double click already unmarked it
    charged = charged_for(db, record)
    if charged != 0:
        move_money(
            db, lock_wallet(db, sub.customer_id), charged,
            reference_type=DELIVERY_CHARGE, reference_id=record.id,
            notes=f"Delivery unmarked, charge reversed: {format_date_only(record_date)}",
        )

    db.delete(record)
    # Only roll next delivery back if it had actually advanced past this record's date.
    db.refresh(sub, ["next_delivery_date"])
    if sub.next_delivery_date and sub.next_delivery_date > record_date:
        sub.next_delivery_date = record_date
    db.commit()
    return respond({"success": True})
