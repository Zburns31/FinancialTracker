from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import db
from .prices import refresh_prices

STATIC = Path(__file__).resolve().parent / "static"

app = FastAPI(title="Net Worth Tracker")
db.init_db()


class AccountIn(BaseModel):
    name: str = Field(min_length=1)
    type: str


class HoldingIn(BaseModel):
    account_id: int
    symbol: str = ""
    name: str = ""
    quantity: float = 0
    avg_cost: float = 0
    price: float = 0
    currency: Literal["CAD", "USD"] = "CAD"
    auto_price: bool = False


@app.get("/api/meta")
def meta():
    return {"account_types": db.ACCOUNT_TYPES, "cash_types": sorted(db.CASH_TYPES)}


@app.get("/api/summary")
def summary():
    with db.connect() as conn:
        return db.build_summary(conn)


# ---- accounts ----
@app.post("/api/accounts")
def create_account(a: AccountIn):
    if a.type not in db.ACCOUNT_TYPES:
        raise HTTPException(400, "Unknown account type")
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO accounts (name, type, created_at) VALUES (?, ?, datetime('now'))",
            (a.name.strip(), a.type),
        )
        db.save_snapshot(conn)
        return {"id": cur.lastrowid}


@app.put("/api/accounts/{account_id}")
def update_account(account_id: int, a: AccountIn):
    if a.type not in db.ACCOUNT_TYPES:
        raise HTTPException(400, "Unknown account type")
    with db.connect() as conn:
        conn.execute("UPDATE accounts SET name = ?, type = ? WHERE id = ?", (a.name.strip(), a.type, account_id))
        db.save_snapshot(conn)
    return {"ok": True}


@app.delete("/api/accounts/{account_id}")
def delete_account(account_id: int):
    with db.connect() as conn:
        conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
        db.save_snapshot(conn)
    return {"ok": True}


# ---- holdings ----
def _holding_args(h: HoldingIn):
    return (h.account_id, h.symbol.strip().upper(), h.name.strip(), h.quantity, h.avg_cost,
            h.price, h.currency, int(h.auto_price))


@app.post("/api/holdings")
def create_holding(h: HoldingIn):
    with db.connect() as conn:
        if not conn.execute("SELECT 1 FROM accounts WHERE id = ?", (h.account_id,)).fetchone():
            raise HTTPException(404, "Account not found")
        cur = conn.execute(
            "INSERT INTO holdings (account_id, symbol, name, quantity, avg_cost, price, currency, auto_price) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", _holding_args(h))
        db.save_snapshot(conn)
        return {"id": cur.lastrowid}


@app.put("/api/holdings/{holding_id}")
def update_holding(holding_id: int, h: HoldingIn):
    with db.connect() as conn:
        conn.execute(
            "UPDATE holdings SET account_id = ?, symbol = ?, name = ?, quantity = ?, avg_cost = ?, "
            "price = ?, currency = ?, auto_price = ? WHERE id = ?", (*_holding_args(h), holding_id))
        db.save_snapshot(conn)
    return {"ok": True}


@app.delete("/api/holdings/{holding_id}")
def delete_holding(holding_id: int):
    with db.connect() as conn:
        conn.execute("DELETE FROM holdings WHERE id = ?", (holding_id,))
        db.save_snapshot(conn)
    return {"ok": True}


# ---- prices & history ----
@app.post("/api/prices/refresh")
def refresh():
    with db.connect() as conn:
        result = refresh_prices(conn)
        db.save_snapshot(conn)
    return result


@app.post("/api/snapshots")
def snapshot_now():
    with db.connect() as conn:
        db.save_snapshot(conn)
    return {"ok": True}


@app.get("/api/snapshots")
def snapshots():
    with db.connect() as conn:
        totals = [dict(r) for r in conn.execute("SELECT * FROM snapshots ORDER BY date")]
        per_account = [dict(r) for r in conn.execute("SELECT * FROM snapshot_accounts ORDER BY date")]
    return {"totals": totals, "accounts": per_account}


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")
