# Net Worth Tracker

Local web app for tracking net worth across Canadian account types (TFSA, FHSA, RRSP, chequing/savings, company shares, etc.).

## Run

```
uv sync
uv run networthtracker
```

Open http://127.0.0.1:8000. Data lives in `data/networth.db` (SQLite, git-ignored). Set `NETWORTH_DB=/path/to/file.db` to store it elsewhere.

## Test

```
uv run pytest
```

## Layout

```
src/networthtracker/
  server.py    FastAPI routes
  db.py        SQLite schema, net worth calculation, daily snapshots
  prices.py    Yahoo Finance price / FX lookups
  static/      Frontend (index.html, app.js, style.css)
tests/         API tests
data/          Local database (git-ignored)
```

## Usage

- **Data Entry**: add accounts, then holdings (ticker, shares, average cost per share). Chequing/Savings accounts take a plain balance. Credit Card/Loan/Mortgage accounts are subtracted from net worth.
- **Prices**: tick "Fetch price from Yahoo Finance" on a holding and click *Refresh prices*. Canadian tickers need `.TO` / `.V` (e.g. `XEQT.TO`). Untick it to enter prices manually (useful for company shares). USD holdings are converted to CAD using the USDCAD rate fetched on refresh.
- **History**: a snapshot for today is saved automatically on every change (one per day, overwritten as you edit). Overview and Accounts tabs chart it.

## Planned

- CSV upload for chequing/savings/credit card statements -> Spending tab.
