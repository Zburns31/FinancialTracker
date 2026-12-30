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
