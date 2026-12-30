import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path

# Deliberately outside the repo so financial data can never be committed, and outside
# ~/Documents so it isn't picked up by iCloud Drive. Override with NETWORTH_DB.
DEFAULT_DB_PATH = Path.home() / ".networthtracker" / "networth.db"
DB_PATH = Path(os.environ.get("NETWORTH_DB") or DEFAULT_DB_PATH).expanduser().resolve()

# type -> (group shown in the UI, how it is entered)
#   security: shares + average cost    balance: one amount    property: current value + price paid
TYPE_INFO = {
    "TFSA": ("Registered", "security"),
    "FHSA": ("Registered", "security"),
    "RRSP": ("Registered", "security"),
    "RESP": ("Registered", "security"),
    "LIRA": ("Registered", "security"),
    "Non-Registered": ("Investments", "security"),
    "Crypto": ("Investments", "security"),
    "Company Shares": ("Company Shares", "security"),
    "Chequing": ("Cash", "balance"),
    "Savings": ("Cash", "balance"),
    "Real Estate": ("Property", "property"),
    "Vehicle": ("Property", "property"),
    "Other": ("Other", "property"),
    "Credit Card": ("Credit Cards", "balance"),
    "Loan": ("Loans", "balance"),
    "Mortgage": ("Loans", "balance"),
}
ACCOUNT_TYPES = list(TYPE_INFO)
LIABILITY_TYPES = {"Credit Card", "Loan", "Mortgage"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS holdings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0,
    avg_cost REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'CAD',
    auto_price INTEGER NOT NULL DEFAULT 0,
    price_updated TEXT
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
    date TEXT PRIMARY KEY,
    total_value REAL NOT NULL,
    total_cost REAL NOT NULL,
    taken_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshot_accounts (
    date TEXT NOT NULL REFERENCES snapshots(date) ON DELETE CASCADE,
    account_id INTEGER NOT NULL,
    account_name TEXT NOT NULL,
    account_type TEXT NOT NULL,
    value REAL NOT NULL,
    cost REAL NOT NULL,
    PRIMARY KEY (date, account_id)
);
"""


@contextmanager
def connect():
    DB_PATH.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with connect() as conn:
        conn.executescript(SCHEMA)
        # Databases created before accounts.updated_at existed.
        if "updated_at" not in {r["name"] for r in conn.execute("PRAGMA table_info(accounts)")}:
            conn.execute("ALTER TABLE accounts ADD COLUMN updated_at TEXT")


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def touch_account(conn, account_id: int):
    conn.execute("UPDATE accounts SET updated_at = ? WHERE id = ?", (now(), account_id))


def get_fx(conn) -> float:
    """CAD per 1 USD."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'usdcad'").fetchone()
    return float(row["value"]) if row else 1.35


def set_fx(conn, rate: float):
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('usdcad', ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (str(rate),),
    )


def build_summary(conn) -> dict:
    fx = get_fx(conn)
    rate = lambda cur: fx if cur == "USD" else 1.0
    accounts = []
    for a in conn.execute("SELECT * FROM accounts ORDER BY id"):
        sign = -1 if a["type"] in LIABILITY_TYPES else 1
        holdings, value, cost = [], 0.0, 0.0
        for h in conn.execute("SELECT * FROM holdings WHERE account_id = ? ORDER BY id", (a["id"],)):
            r = rate(h["currency"])
            hv = h["quantity"] * h["price"] * r * sign
            hc = h["quantity"] * h["avg_cost"] * r * sign
            value += hv
            cost += hc
            holdings.append({**dict(h), "value": hv, "cost": hc, "gain": hv - hc})
        accounts.append({
            "id": a["id"], "name": a["name"], "type": a["type"],
            "group": TYPE_INFO[a["type"]][0], "kind": TYPE_INFO[a["type"]][1],
            "is_liability": a["type"] in LIABILITY_TYPES, "updated_at": a["updated_at"],
            "value": value, "cost": cost, "gain": value - cost, "holdings": holdings,
        })

    total_value = sum(a["value"] for a in accounts)
    total_cost = sum(a["cost"] for a in accounts)
    return {
        "total_value": total_value,
        "total_cost": total_cost,
        "gain": total_value - total_cost,
        "usdcad": fx,
        "accounts": accounts,
    }


def save_snapshot(conn):
    """Upsert today's snapshot so history builds up automatically."""
    s = build_summary(conn)
    today = date.today().isoformat()
    conn.execute(
        "INSERT INTO snapshots (date, total_value, total_cost, taken_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(date) DO UPDATE SET total_value = excluded.total_value, "
        "total_cost = excluded.total_cost, taken_at = excluded.taken_at",
        (today, s["total_value"], s["total_cost"], datetime.now().isoformat(timespec="seconds")),
    )
    conn.execute("DELETE FROM snapshot_accounts WHERE date = ?", (today,))
    conn.executemany(
        "INSERT INTO snapshot_accounts (date, account_id, account_name, account_type, value, cost) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        [(today, a["id"], a["name"], a["type"], a["value"], a["cost"]) for a in s["accounts"]],
    )
