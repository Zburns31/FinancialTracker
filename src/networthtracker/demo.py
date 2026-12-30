"""Made-up sample data for `networthtracker --demo`. Never writes to the real database."""
import random
from datetime import date, timedelta

from . import db

DEMO_DB_PATH = db.DEFAULT_DB_PATH.with_name("demo.db")
DAYS = 365

# (name, type, value a year ago as a share of today's, daily noise, holdings)
# holding: (symbol, description, quantity, average cost, price, currency)
ACCOUNTS = [
    ("Wealthsimple TFSA", "TFSA", 0.70, 0.006, [
        ("XEQT.TO", "iShares Core Equity ETF", 820, 31.40, 44.30, "CAD"),
        ("CASH", "Balance", 1250, 1, 1, "CAD")]),
    ("Questrade RRSP", "RRSP", 0.76, 0.007, [
        ("XEQT.TO", "iShares Core Equity ETF", 400, 33.10, 44.30, "CAD"),
        ("AAPL", "Apple", 60, 172.00, 255.00, "USD")]),
    ("First Home Savings", "FHSA", 0.45, 0.006, [("VFV.TO", "Vanguard S&P 500 ETF", 110, 128.00, 168.00, "CAD")]),
    ("Employer share plan", "Company Shares", 0.65, 0.009, [("ACME", "Employee share plan", 500, 12.00, 19.00, "CAD")]),
    ("Everyday chequing", "Chequing", 0.90, 0.09, [("", "Balance", 4210.55, 1, 1, "CAD")]),
    ("Emergency fund", "Savings", 0.72, 0.001, [("", "Balance", 18000, 1, 1, "CAD")]),
    ("Condo", "Real Estate", 0.97, 0, [("", "Value", 1, 410000, 455000, "CAD")]),
    ("Car", "Vehicle", 1.14, 0, [("", "Value", 1, 27500, 18500, "CAD")]),
    ("Visa", "Credit Card", 1.10, 0.12, [("", "Amount owed", 1820.40, 1, 1, "CAD")]),
    ("Condo mortgage", "Mortgage", 1.03, 0, [("", "Amount owed", 318000, 1, 1, "CAD")]),
]


def seed():
    """Rebuild the demo database, with history ending today."""
    if db.DB_PATH != DEMO_DB_PATH.resolve():
        raise RuntimeError(f"Refusing to add sample data to {db.DB_PATH}")
    db.DB_PATH.unlink(missing_ok=True)
    db.init_db()
    rng = random.Random(7)
    with db.connect() as conn:
        db.set_fx(conn, 1.38)
        for name, type_, _, _, holdings in ACCOUNTS:
            account_id = conn.execute(
                "INSERT INTO accounts (name, type, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (name, type_, db.now(), db.now())).lastrowid
            conn.executemany(
                "INSERT INTO holdings (account_id, symbol, name, quantity, avg_cost, price, currency, price_updated) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [(account_id, *h, db.now()) for h in holdings])
        db.save_snapshot(conn)

        accounts = db.build_summary(conn)["accounts"]
        drift = [0.0] * len(accounts)
        for ago in range(1, DAYS + 1):
            day, rows = (date.today() - timedelta(days=ago)).isoformat(), []
            for i, (a, (_, _, start, noise, _)) in enumerate(zip(accounts, ACCOUNTS)):
                drift[i] = drift[i] * 0.93 + rng.gauss(0, noise)
                share = 1 - (1 - start) * ago / DAYS
                # Contributions raise the cost of growing investment accounts over the year.
                cost_share = 1 - (1 - start) * 0.6 * ago / DAYS if a["kind"] == "security" else 1
                value = a["value"] * share * (1 + drift[i])
                cost = value if a["kind"] == "balance" else a["cost"] * cost_share
                rows.append((day, a["id"], a["name"], a["type"], value, cost))
            conn.execute("INSERT INTO snapshots (date, total_value, total_cost, taken_at) VALUES (?, ?, ?, ?)",
                         (day, sum(r[4] for r in rows), sum(r[5] for r in rows), day))
            conn.executemany(
                "INSERT INTO snapshot_accounts (date, account_id, account_name, account_type, value, cost) "
                "VALUES (?, ?, ?, ?, ?, ?)", rows)
