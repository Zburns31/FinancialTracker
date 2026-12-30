"""Price lookups. This is the only code that talks to the internet, and it only sends ticker symbols."""
import yfinance as yf

from . import db


def fetch_quote(symbol: str) -> tuple[float, str] | None:
    """(last price, currency) from Yahoo Finance. Canadian tickers need a suffix, e.g. XEQT.TO."""
    try:
        info = yf.Ticker(symbol).fast_info
        price = float(info["last_price"])
        return (price, info["currency"]) if price > 0 else None
    except Exception:
        return None


def refresh_prices() -> dict:
    with db.connect() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT id, account_id, symbol, currency FROM holdings WHERE auto_price = 1 AND symbol != ''")]
        has_usd = conn.execute("SELECT 1 FROM holdings WHERE currency = 'USD'").fetchone()

    # Fetch before opening the write transaction so slow lookups don't lock the database.
    quotes = {sym: fetch_quote(sym) for sym in {r["symbol"] for r in rows}}
    fx = fetch_quote("USDCAD=X") if has_usd else None

    updated, failed = set(), set()
    with db.connect() as conn:
        if fx:
            db.set_fx(conn, fx[0])
        elif has_usd:
            failed.add("USD/CAD rate")
        for r in rows:
            quote = quotes[r["symbol"]]
            if quote is None:
                failed.add(r["symbol"])
            elif quote[1] != r["currency"]:
                failed.add(f"{r['symbol']} (quoted in {quote[1]}, but entered as {r['currency']})")
            else:
                conn.execute("UPDATE holdings SET price = ?, price_updated = ? WHERE id = ?",
                             (quote[0], db.now(), r["id"]))
                db.touch_account(conn, r["account_id"])
                updated.add(r["symbol"])
        db.save_snapshot(conn)
    return {"updated": sorted(updated), "failed": sorted(failed)}
