from datetime import datetime

import yfinance as yf


def fetch_price(symbol: str) -> float | None:
    """Last price from Yahoo Finance. Canadian tickers need a suffix, e.g. XEQT.TO, VFV.TO."""
    try:
        price = yf.Ticker(symbol).fast_info["last_price"]
        return float(price) if price else None
    except Exception:
        return None


def fetch_usdcad() -> float | None:
    return fetch_price("USDCAD=X")


def refresh_prices(conn) -> dict:
    from .db import set_fx

    now = datetime.now().isoformat(timespec="seconds")
    updated, failed = [], []

    fx = fetch_usdcad()
    if fx:
        set_fx(conn, fx)

    rows = conn.execute("SELECT id, symbol FROM holdings WHERE auto_price = 1 AND symbol != ''").fetchall()
    cache: dict[str, float | None] = {}
    for r in rows:
        sym = r["symbol"].strip().upper()
        if sym not in cache:
            cache[sym] = fetch_price(sym)
        price = cache[sym]
        if price is None:
            failed.append(sym)
            continue
        conn.execute("UPDATE holdings SET price = ?, price_updated = ? WHERE id = ?", (price, now, r["id"]))
        updated.append(sym)
    return {"updated": sorted(set(updated)), "failed": sorted(set(failed)), "usdcad": fx}
