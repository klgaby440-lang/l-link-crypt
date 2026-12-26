import os

from fastapi.testclient import TestClient

import main
from llink_api.api.routes import crypt_console


def test_crypt_console_internal_routes_fail_closed_without_service_secret(monkeypatch):
    monkeypatch.delenv("CRYPT_CONSOLE_SERVICE_TOKEN", raising=False)
    with TestClient(main.app) as client:
        response = client.get("/api/internal/crypt-console/overview")
    assert response.status_code == 503


def test_crypt_console_internal_routes_reject_invalid_service_token(monkeypatch):
    monkeypatch.setenv("CRYPT_CONSOLE_SERVICE_TOKEN", "test-console-secret-" + ("x" * 40))
    with TestClient(main.app) as client:
        response = client.get(
            "/api/internal/crypt-console/overview",
            headers={"X-CRYPT-CONSOLE-TOKEN": "wrong-token"},
        )
    assert response.status_code == 401


def test_crypt_console_internal_routes_require_firestore(monkeypatch):
    monkeypatch.setenv("CRYPT_CONSOLE_SERVICE_TOKEN", "test-console-secret-" + ("x" * 40))
    monkeypatch.setattr(crypt_console, "get_db", lambda: None)
    with TestClient(main.app) as client:
        response = client.get(
            "/api/internal/crypt-console/overview",
            headers={"X-CRYPT-CONSOLE-TOKEN": os.environ["CRYPT_CONSOLE_SERVICE_TOKEN"]},
        )
    assert response.status_code == 503


def test_crypt_console_can_batch_check_linked_llink_accounts(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setenv("CRYPT_CONSOLE_SERVICE_TOKEN", "console-service-secret-" + ("x" * 40))

    class Snapshot:
        def __init__(self, uid):
            self.id = uid
            self.exists = True
        def to_dict(self):
            return {"online_balance": 12, "offline_balance": 3, "credit_debt": 0}

    class Document:
        def __init__(self, uid):
            self.uid = uid

    class Collection:
        def document(self, uid):
            assert uid == "think_thk-abcdef123456"
            return Document(uid)

    class FakeFirestore:
        def collection(self, name):
            assert name == "llink_credit_wallets"
            return Collection()
        def get_all(self, references):
            return [Snapshot(reference.uid) for reference in references]

    monkeypatch.setattr(crypt_console, "get_db", lambda: FakeFirestore())
    monkeypatch.setattr(
        crypt_console.firebase_auth, "get_users",
        lambda identifiers: SimpleNamespace(
            users=[SimpleNamespace(uid=identifiers[0].uid, disabled=False)],
            not_found=[],
        ),
    )
    with TestClient(main.app) as client:
        response = client.post(
            "/api/internal/crypt-console/users/status",
            headers={"X-CRYPT-CONSOLE-TOKEN": os.environ["CRYPT_CONSOLE_SERVICE_TOKEN"]},
            json={"think_ids": ["THK-ABCDEF123456"]},
        )
    assert response.status_code == 200, response.text
    account = response.json()["data"][0]
    assert account["firebase"] == {"exists": True, "disabled": False}
    assert account["wallet_exists"] is True
    assert account["wallet"]["online_balance"] == 12
    assert "password" not in str(account)


def test_crypt_console_batch_status_rejects_invalid_think_ids(monkeypatch):
    monkeypatch.setenv("CRYPT_CONSOLE_SERVICE_TOKEN", "console-service-secret-" + ("x" * 40))
    with TestClient(main.app) as client:
        response = client.post(
            "/api/internal/crypt-console/users/status",
            headers={"X-CRYPT-CONSOLE-TOKEN": os.environ["CRYPT_CONSOLE_SERVICE_TOKEN"]},
            json={"think_ids": ["not-a-think-id"]},
        )
    assert response.status_code == 422

    empty = client.post(
        "/api/internal/crypt-console/users/status",
        headers={"X-CRYPT-CONSOLE-TOKEN": os.environ["CRYPT_CONSOLE_SERVICE_TOKEN"]},
        json={"think_ids": []},
    )
    assert empty.status_code == 422
