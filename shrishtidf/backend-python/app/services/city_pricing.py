"""City-based pricing.

A product variant (size) can carry a `city` (e.g. "Pune", "Mumbai"). A variant
with a city is sold only to customers in that city; one without a city is sold
everywhere. The customer's city comes from their default delivery address, so
every price they see — catalog, cart, checkout, subscriptions — is the one for
the city we deliver to. Guests (not logged in) see DEFAULT_CITY prices.
"""
import os

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m

DEFAULT_CITY = os.getenv("DEFAULT_CITY", "Pune")


def normalize_city(value) -> str | None:
    text = " ".join(str(value or "").split()).lower()
    return text or None


def served_cities(db: Session) -> list[str]:
    """The cities a customer can pick: every city that has its own prices or a
    delivery zone. Adding either one adds the city to all the dropdowns."""
    names: dict[str, str] = {}
    for column in (m.product_variants.city, m.delivery_zones.city):
        for value in db.scalars(select(column).where(column.is_not(None)).distinct().order_by(column)):
            key = normalize_city(value)
            if key:
                names.setdefault(key, " ".join(value.split()))
    names.setdefault(normalize_city(DEFAULT_CITY), DEFAULT_CITY)
    return sorted(names.values())


def clean_city(db: Session, value) -> str | None:
    """City text as it should be stored: no stray spaces, and a served city in
    its own spelling (" pune " -> "Pune"). Other cities are kept as typed."""
    key = normalize_city(value)
    if key is None:
        return None
    return next((c for c in served_cities(db) if normalize_city(c) == key), " ".join(str(value).split()))


def city_matches(variant_city, city) -> bool:
    """A city-less variant is sold everywhere. A city-specific one matches when
    the customer's city names it ("Navi Mumbai" is served Mumbai prices)."""
    wanted = normalize_city(variant_city)
    if wanted is None:
        return True
    have = normalize_city(city)
    return have is not None and (have == wanted or wanted in have)


def variants_for_city(variants, city) -> list:
    """The variants sold in `city`. `city=None` means "no city filter"
    (admin screens and other internal callers see everything)."""
    rows = list(variants or [])
    if city is None:
        return rows
    return [v for v in rows if city_matches(v.city, city)]


def priced_variant(product, variant, city):
    """The variant a line should be charged at for `city`.

    - a variant sold in `city` is used as is;
    - a variant from another city is swapped for the same size in `city`
      (a cart filled as a guest, then delivered to Mumbai, is charged Mumbai rates);
    - no variant on a product that has variants -> the city's default variant.
    Returns None when nothing on the product is sold in `city` (or the product
    has no variants and is priced on the product itself)."""
    if city is None:
        return variant
    available = [v for v in variants_for_city(product.product_variants, city) if v.app_visibility is not False]
    if variant is not None:
        if city_matches(variant.city, city):
            return variant
        label = normalize_city(variant.size_label)
        return next((v for v in available if normalize_city(v.size_label) == label), None)
    if not product.product_variants:
        return None
    return next((v for v in available if v.is_default), None) or (available[0] if available else None)


def customer_city(db: Session, customer) -> str | None:
    """Default address city, else the latest address, else the profile city."""
    if customer is None:
        return None
    addresses = db.scalars(
        select(m.customer_addresses)
        .where(m.customer_addresses.customer_id == customer.id)
        .order_by(m.customer_addresses.is_default.desc(), m.customer_addresses.updated_at.desc())
    ).all()
    for address in addresses:
        city = _city_of_address(db, address.city, address.pincode)
        if city:
            return city
    return _city_of_address(db, customer.city, customer.pincode)


# First three digits of a PIN code -> the city we price for. Used when the PIN
# isn't a configured delivery zone, so a mistyped city ("Ahmedabad" with a
# Mumbai PIN) can't silently hide every city-priced product. 410 is left out on
# purpose: it covers both Navi Mumbai (410210) and the Pune outskirts (410501).
PIN_PREFIX_CITY = {"400": "Mumbai", "401": "Mumbai", "411": "Pune", "412": "Pune"}


def _city_of_address(db: Session, city, pincode) -> str | None:
    """The delivery zone's city for the PIN code wins, then the city the PIN
    belongs to, then the free-typed text."""
    pin = str(pincode or "").strip()
    if pin:
        zone = db.scalar(select(m.delivery_zones).where(m.delivery_zones.pincode == pin))
        if zone is not None and zone.city:
            return zone.city
        if len(pin) == 6 and pin[:3] in PIN_PREFIX_CITY:
            return PIN_PREFIX_CITY[pin[:3]]
    return city or None


def city_for_session(db: Session, session_id: str | None, explicit: str | None = None) -> str:
    """The pricing city for a request: an explicit city (delivery PIN code at
    checkout, or `?city=`), else the logged-in customer's, else DEFAULT_CITY."""
    if normalize_city(explicit):
        return explicit
    from .customer_auth import customer_for_session

    return customer_city(db, customer_for_session(db, session_id)) or DEFAULT_CITY
