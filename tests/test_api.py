import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("NETWORTH_DB", str(tmp_path / "test.db"))
    from networthtracker import db, server

    monkeypatch.setattr(db, "DB_PATH", tmp_path / "test.db")
    db.init_db()
    return TestClient(server.app)


def test_summary_and_snapshot(client):
    tfsa = client.post("/api/accounts", json={"name": "TFSA", "type": "TFSA"}).json()["id"]
    chq = client.post("/api/accounts", json={"name": "Chequing", "type": "Chequing"}).json()["id"]
    card = client.post("/api/accounts", json={"name": "Visa", "type": "Credit Card"}).json()["id"]

    client.post("/api/holdings", json={"account_id": tfsa, "symbol": "xeqt.to", "quantity": 100, "avg_cost": 25, "price": 30})
    client.post("/api/holdings", json={"account_id": chq, "name": "Balance", "quantity": 5000, "avg_cost": 1, "price": 1})
    client.post("/api/holdings", json={"account_id": card, "name": "Balance", "quantity": 800, "avg_cost": 1, "price": 1})

    s = client.get("/api/summary").json()
    assert s["total_value"] == pytest.approx(3000 + 5000 - 800)
    assert s["total_cost"] == pytest.approx(2500 + 5000 - 800)
    assert {a["name"]: a["value"] for a in s["accounts"]}["Visa"] == -800

    snaps = client.get("/api/snapshots").json()
    assert len(snaps["totals"]) == 1  # one snapshot per day, upserted
    assert snaps["totals"][0]["total_value"] == pytest.approx(7200)


def test_usd_holding_converted_to_cad(client):
    from networthtracker import db

    acct = client.post("/api/accounts", json={"name": "Brokerage", "type": "Non-Registered"}).json()["id"]
    with db.connect() as conn:
        db.set_fx(conn, 1.4)
    client.post("/api/holdings", json={"account_id": acct, "symbol": "AAPL", "quantity": 10, "avg_cost": 100, "price": 200, "currency": "USD"})
    assert client.get("/api/summary").json()["total_value"] == pytest.approx(10 * 200 * 1.4)


def test_deleting_account_keeps_history(client):
    acct = client.post("/api/accounts", json={"name": "A", "type": "Savings"}).json()["id"]
    client.post("/api/holdings", json={"account_id": acct, "quantity": 100, "avg_cost": 1, "price": 1})
    client.delete(f"/api/accounts/{acct}")
    assert client.get("/api/summary").json()["accounts"] == []
    assert len(client.get("/api/snapshots").json()["totals"]) == 1


def test_default_database_is_outside_the_repo():
    from pathlib import Path

    from networthtracker import db

    repo = Path(__file__).resolve().parents[1]
    assert repo not in db.DEFAULT_DB_PATH.resolve().parents


def test_missing_price_is_valued_at_cost(client):
    acct = client.post("/api/accounts", json={"name": "Work", "type": "Company Shares"}).json()["id"]
    client.post("/api/holdings", json={"account_id": acct, "symbol": "ACME", "quantity": 10, "avg_cost": 12})
    client.post("/api/holdings", json={"account_id": acct, "symbol": "DEAD", "quantity": 10, "avg_cost": 5, "price": 0})
    s = client.get("/api/summary").json()
    assert s["total_value"] == pytest.approx(120)  # an explicit 0 is respected
    assert s["accounts"][0]["holdings"][0]["price_updated"] is None


def test_refresh_updates_prices_and_rejects_currency_mismatch(client, monkeypatch):
    from networthtracker import prices

    quotes = {"XEQT.TO": (40.0, "CAD"), "AAPL": (200.0, "USD"), "USDCAD=X": (1.5, "CAD")}
    monkeypatch.setattr(prices, "fetch_quote", quotes.get)
    acct = client.post("/api/accounts", json={"name": "TFSA", "type": "TFSA"}).json()["id"]
    base = {"account_id": acct, "quantity": 10, "avg_cost": 30, "auto_price": True}
    client.post("/api/holdings", json={**base, "symbol": "XEQT.TO"})
    client.post("/api/holdings", json={**base, "symbol": "AAPL"})  # defaults to CAD: wrong
    client.post("/api/holdings", json={**base, "symbol": "NOPE", "currency": "USD"})
    r = client.post("/api/prices/refresh").json()
    assert r["updated"] == ["XEQT.TO"]
    assert r["failed"] == ["AAPL (quoted in USD, but entered as CAD)", "NOPE"]
    s = client.get("/api/summary").json()
    assert s["usdcad"] == 1.5
    assert s["total_value"] == pytest.approx(400 + 300 + 300 * 1.5)


def test_foreign_host_and_external_content_blocked(client):
    assert client.get("/api/summary", headers={"host": "evil.example"}).status_code == 400
    assert "default-src 'self'" in client.get("/").headers["content-security-policy"]
    assert "//" not in client.get("/").text.replace("http://www.w3.org", "")


def test_demo_seeds_its_own_database_only(client, tmp_path, monkeypatch):
    from networthtracker import db, demo

    with pytest.raises(RuntimeError):
        demo.seed()  # pointed at a non-demo database
    assert client.get("/api/summary").json()["accounts"] == []
    assert client.get("/api/meta").json()["demo"] is False

    monkeypatch.setattr(demo, "DEMO_DB_PATH", tmp_path / "demo.db")
    monkeypatch.setattr(db, "DB_PATH", (tmp_path / "demo.db").resolve())
    demo.seed()
    demo.seed()  # rebuilding is safe
    assert client.get("/api/meta").json()["demo"] is True
    assert len(client.get("/api/snapshots").json()["totals"]) == demo.DAYS + 1
