# Net Worth Tracker

Local web app for tracking net worth across Canadian account types (TFSA, FHSA, RRSP, RESP, LIRA, chequing/savings, company shares, property, debts).

## Run

```
uv sync
uv run networthtracker
```

Open http://127.0.0.1:8000.

To look around with made-up accounts and a year of history, run `uv run networthtracker --demo`. It uses a separate file (`~/.networthtracker/demo.db`) that is rebuilt on every start, so your real data is never touched.

## Your data

- Everything is stored in one SQLite file, `~/.networthtracker/networth.db`. It is outside this repo, so git can't pick it up. Copy the file to back it up. Set `NETWORTH_DB=/path/to/file.db` to store it elsewhere.
- `.gitignore` also excludes databases, CSVs, spreadsheets and bank export formats in case one lands in the repo.
- The app only listens on this computer, and the page is blocked from loading or sending anything to other sites.
- The one outside connection is price look-up, which sends ticker symbols (and the USD/CAD pair) to Yahoo Finance. It is off for each holding until you turn it on.

## Use

- **Data entry**: add an account, then its holdings (ticker, shares, average cost) or its balance. Enter debts as positive amounts; they are subtracted.
- **Accounts**: net worth, assets or liabilities over time, with accounts grouped by kind. Click an account for its own history and holdings.
- **Holdings**: the same security combined across every account.
- **Prices**: Canadian tickers need a suffix (`XEQT.TO`, `.V`, `.NE`). A holding with no price is valued at cost.
- **USD**: both value and cost are converted at the current USD/CAD rate, so gains exclude currency movement. Don't use them as adjusted cost base for taxes.
- **History**: one snapshot per day, saved whenever you open the app or change something. It starts the day you add your first account.

## Test

```
uv run pytest
```

## Layout

```
src/networthtracker/
  server.py    FastAPI routes
  db.py        SQLite schema, account types, net worth calculation, daily snapshots
  prices.py    Yahoo Finance price / FX lookups
  demo.py      Sample data for --demo
  static/      Frontend (no build step or external libraries)
tests/         API tests
```

## Planned

- CSV upload for chequing, savings and credit card statements, with a Spending page.
