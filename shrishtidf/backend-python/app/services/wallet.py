"""Reading and moving wallet money. The row is locked before the balance is
checked, so two requests at the same moment can't both spend it."""
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m


def lock_wallet(db: Session, customer_id) -> "m.customer_wallets":
    """The customer's wallet, re-read and locked until the caller commits."""
    stmt = (
        select(m.customer_wallets)
        .where(m.customer_wallets.customer_id == customer_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    wallet = db.scalar(stmt)
    if wallet is None:
        now = m.utcnow()
        wallet = m.customer_wallets(id=str(uuid.uuid4()), customer_id=customer_id, balance=0, created_at=now, updated_at=now)
        db.add(wallet)
        db.flush()
    return wallet


def move_money(db: Session, wallet, delta: int, *, reference_type: str, reference_id, notes: str | None = None) -> int:
    """Adds `delta` (negative = spend) to a wallet from `lock_wallet`, with its
    history line. Returns the new balance. Flushes but does not commit."""
    now = m.utcnow()
    balance = int(wallet.balance) + int(delta)
    wallet.balance = balance
    wallet.updated_at = now
    db.add(m.wallet_transactions(
        id=str(uuid.uuid4()),
        customer_id=wallet.customer_id,
        type="credit" if delta > 0 else "debit",
        amount=int(abs(delta)),
        balance_after=balance,
        reference_type=reference_type,
        reference_id=str(reference_id),
        notes=notes,
        created_at=now,
        updated_at=now,
    ))
    db.flush()
    return balance
