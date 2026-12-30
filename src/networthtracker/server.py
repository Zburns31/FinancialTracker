from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field

from . import db, demo
from .prices import refresh_prices

STATIC = Path(__file__).resolve().parent / "static"

app = FastAPI(title="Net Worth Tracker", docs_url=None, redoc_url=None)
# Only answer to local names, so another website can't reach this API via DNS rebinding.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
db.init_db()


@app.middleware("http")
async def local_only_headers(request, call_next):
    """The browser refuses to load anything from, or send anything to, another site."""
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    )
    response.headers["Cache-Control"] = "no-cache"
    return response


class AccountIn(BaseModel):
    name: str = Field(min_length=1)
    type: str


class HoldingIn(BaseModel):
    account_id: int
    symbol: str = ""
    name: str = ""
    quantity: float = 0
    avg_cost: float = Field(default=0, ge=0)
    price: float | None = Field(default=None, ge=0)  # None: value at cost until a price is known
    currency: Literal["CAD", "USD"] = "CAD"
    auto_price: bool = False


class FxIn(BaseModel):
    usdcad: float = Field(gt=0)


@app.get("/api/meta")
def meta():
    return {
        "types": [
            {"type": t, "group": group, "kind": kind, "is_liability": t in db.LIABILITY_TYPES}
            for t, (group, kind) in db.TYPE_INFO.items()
        ],
        "db_path": str(db.DB_PATH),
        "demo": db.DB_PATH == demo.DEMO_DB_PATH.resolve(),
    }


@app.put("/api/fx")
def set_fx(fx: FxIn):
    with db.connect() as conn:
        db.set_fx(conn, fx.usdcad)
        db.save_snapshot(conn)
    return {"ok": True}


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
            "INSERT INTO accounts (name, type, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (a.name.strip(), a.type, db.now(), db.now()),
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
def _holding_args(h: HoldingIn, price_updated: str | None):
    price = h.avg_cost if h.price is None else h.price
    return (h.account_id, h.symbol.strip().upper(), h.name.strip(), h.quantity, h.avg_cost,
            price, h.currency, int(h.auto_price), price_updated)


def _require_account(conn, account_id: int):
    if not conn.execute("SELECT 1 FROM accounts WHERE id = ?", (account_id,)).fetchone():
        raise HTTPException(404, "Account not found")


def _require_holding(conn, holding_id: int):
    row = conn.execute("SELECT * FROM holdings WHERE id = ?", (holding_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Holding not found")
    return row


@app.post("/api/holdings")
def create_holding(h: HoldingIn):
    with db.connect() as conn:
        _require_account(conn, h.account_id)
        cur = conn.execute(
            "INSERT INTO holdings (account_id, symbol, name, quantity, avg_cost, price, currency, auto_price, "
            "price_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            _holding_args(h, None if h.price is None else db.now()))
        db.touch_account(conn, h.account_id)
        db.save_snapshot(conn)
        return {"id": cur.lastrowid}


@app.put("/api/holdings/{holding_id}")
def update_holding(holding_id: int, h: HoldingIn):
    with db.connect() as conn:
        old = _require_holding(conn, holding_id)
        _require_account(conn, h.account_id)
        if h.price is None:
            price_updated = None
        elif h.price == old["price"] and old["price_updated"]:
            price_updated = old["price_updated"]  # editing shares doesn't make the price newer
        else:
            price_updated = db.now()
        conn.execute(
            "UPDATE holdings SET account_id = ?, symbol = ?, name = ?, quantity = ?, avg_cost = ?, "
            "price = ?, currency = ?, auto_price = ?, price_updated = ? WHERE id = ?",
            (*_holding_args(h, price_updated), holding_id))
        db.touch_account(conn, h.account_id)
        db.save_snapshot(conn)
    return {"ok": True}


@app.delete("/api/holdings/{holding_id}")
def delete_holding(holding_id: int):
    with db.connect() as conn:
        old = _require_holding(conn, holding_id)
        conn.execute("DELETE FROM holdings WHERE id = ?", (holding_id,))
        db.touch_account(conn, old["account_id"])
        db.save_snapshot(conn)
    return {"ok": True}


# ---- prices & history ----
@app.post("/api/prices/refresh")
def refresh():
    return refresh_prices()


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
