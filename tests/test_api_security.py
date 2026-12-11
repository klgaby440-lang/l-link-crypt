"""Tests des autorisations, de l'anti-abus et des limites d'usage."""

import pytest
from fastapi import HTTPException

from llink_api import security
from llink_api.api.routes import users




def test_tauri_desktop_exchange_requires_a_verified_firebase_user_and_returns_custom_token(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setattr(security, "_decode_firebase_token", lambda _token: {
        "uid": "desktop-user",
        "firebase": {"sign_in_provider": "google.com"},
    })
    seen = {}

    def create_custom_token(uid, developer_claims):
        seen["uid"] = uid
        seen["developer_claims"] = developer_claims
        return b"firebase-custom-token"

    monkeypatch.setattr(users.firebase_auth, "create_custom_token", create_custom_token)
    response = client.post(
        "/api/auth/desktop-exchange",
        headers={"Authorization": "Bearer verified-firebase-id-token"},
    )
    assert response.status_code == 200
    assert response.json() == {"customToken": "firebase-custom-token"}
    assert seen == {
        "uid": "desktop-user",
        "developer_claims": {"llink_google_verified": True},
    }


def test_tauri_desktop_exchange_rejects_non_google_provider(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setattr(security, "_decode_firebase_token", lambda _token: {
        "uid": "desktop-user",
        "firebase": {"sign_in_provider": "password"},
    })
    response = client.post(
        "/api/auth/desktop-exchange",
        headers={"Authorization": "Bearer verified-firebase-id-token"},
    )
    assert response.status_code == 403


def test_tauri_desktop_exchange_rejects_anonymous_users(client):
    response = client.post("/api/auth/desktop-exchange")
    assert response.status_code == 401

def test_history_read_requires_authentication(client):
    response = client.get("/api/history")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_history_sync_requires_authentication(client):
    response = client.post(
        "/api/history/sync",
        json={"id": 1, "title": "Private", "messages": []},
    )
    assert response.status_code == 401


def test_payment_verification_requires_authentication(client):
    response = client.post(
        "/api/verify-payment",
        json={"transactionId": "TEST-REFERENCE"},
    )
    assert response.status_code == 401


def test_invalid_bearer_is_never_downgraded_to_anonymous(client, monkeypatch):
    def reject(_token):
        raise HTTPException(status_code=401, detail="Jeton Firebase invalide.")

    monkeypatch.setattr(security, "_decode_firebase_token", reject)
    response = client.post(
        "/api/chat",
        headers={"Authorization": "Bearer invalid-token"},
        json={"message": "Bonjour", "model": "gemini-1.5-flash"},
    )
    assert response.status_code == 401


def test_authenticated_private_route_fails_closed_without_firestore(client, monkeypatch):
    monkeypatch.setattr(
        security, "_decode_firebase_token", lambda _token: {"uid": "test-user"}
    )
    response = client.get(
        "/api/history",
        headers={"Authorization": "Bearer valid-token"},
    )
    assert response.status_code == 503
    assert "Stockage" in response.json()["detail"]


def test_invalid_authorization_scheme_is_rejected(client):
    response = client.post(
        "/api/chat",
        headers={"Authorization": "Basic abc123"},
        json={"message": "Bonjour", "model": "gemini-1.5-flash"},
    )
    assert response.status_code == 401


def test_anonymous_chat_quota_is_enforced_before_provider_configuration(client, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("APP_ENV", "test")
    payload = {"message": "Ping", "model": "gemini-1.5-flash", "level": "velora"}

    for _ in range(3):
        response = client.post("/api/chat", json=payload)
        assert response.status_code == 503

    limited = client.post("/api/chat", json=payload)
    assert limited.status_code == 429
    assert int(limited.headers["retry-after"]) >= 1


def test_production_fails_closed_when_firestore_quota_store_is_unavailable(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    response = client.post(
        "/api/chat",
        json={"message": "Ping", "model": "gemini-1.5-flash"},
    )
    assert response.status_code == 503
    assert "quotas" in response.json()["detail"]


def test_staging_fails_closed_when_firestore_quota_store_is_unavailable(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "staging")
    response = client.post(
        "/api/chat",
        json={"message": "Ping", "model": "gemini-1.5-flash"},
    )
    assert response.status_code == 503
    assert "quotas" in response.json()["detail"]


@pytest.mark.parametrize("origin", ["capacitor://localhost", "https://localhost"])
def test_capacitor_origins_are_allowed_for_preflight(client, origin):
    response = client.options(
        "/api/chat",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert "authorization" in response.headers["access-control-allow-headers"].lower()


def test_firebase_id_token_verification_checks_revocation(monkeypatch):
    monkeypatch.setattr(security.firebase_admin, "get_app", lambda: object())
    seen = {}

    def verify(token, check_revoked=False):
        seen["token"] = token
        seen["check_revoked"] = check_revoked
        return {"uid": "verified-user"}

    monkeypatch.setattr(security.firebase_auth, "verify_id_token", verify)
    claims = security._decode_firebase_token("valid-firebase-token")

    assert claims["uid"] == "verified-user"
    assert seen == {"token": "valid-firebase-token", "check_revoked": True}


def test_firebase_invalid_token_maps_to_401(monkeypatch):
    monkeypatch.setattr(security.firebase_admin, "get_app", lambda: object())

    def verify(_token, check_revoked=False):
        raise security.firebase_auth.InvalidIdTokenError("invalid")

    monkeypatch.setattr(security.firebase_auth, "verify_id_token", verify)
    try:
        security._decode_firebase_token("bad-token")
    except HTTPException as exc:
        assert exc.status_code == 401
    else:
        raise AssertionError("An invalid Firebase token must be rejected.")


def test_request_body_limit_middleware_rejects_oversized_body(monkeypatch):
    from fastapi import FastAPI
    from starlette.testclient import TestClient
    from llink_api.middleware import RequestBodyLimitMiddleware

    tiny_app = FastAPI()
    tiny_app.add_middleware(RequestBodyLimitMiddleware, max_bytes=10)

    @tiny_app.post("/echo")
    async def echo():
        return {"ok": True}

    with TestClient(tiny_app) as tiny_client:
        response = tiny_client.post("/echo", content=b"x" * 11)
    assert response.status_code == 413


@pytest.mark.parametrize(
    ("path", "payload"),
    [
        ("/api/work/tools/search", {"query": "Pinaceae reproduction", "max_results": 3}),
        ("/api/work/tools/python", {"code": "print(1 + 1)"}),
    ],
)
def test_paid_or_remote_work_tools_still_require_authentication(client, path, payload):
    response = client.post(path, json=payload)
    assert response.status_code == 401

def _manageink_sso_token(secret, **overrides):
    from datetime import datetime, timezone
    import jwt

    now = int(datetime.now(timezone.utc).timestamp())
    claims = {
        "iss": "manageink-api",
        "aud": "llink-api",
        "sub": "INK_23456789ABCDEFG",
        "uid": "manageink_ink_23456789abcdefg",
        "crypt_id": "INK_23456789ABCDEFG",
        "store_id": "1cbd2b0a-b927-46ab-9d69-312b1c9e4d22",
        "role": "cashier",
        "scope": "llink:chat",
        "iat": now,
        "nbf": now,
        "exp": now + 180,
        "jti": "manageink-test-once",
    }
    claims.update(overrides)
    return jwt.encode(claims, secret, algorithm="HS256")


def test_manageink_sso_token_is_accepted_only_for_chat(monkeypatch):
    from types import SimpleNamespace

    secret = "test-manageink-llink-sso-secret-0123456789"
    monkeypatch.setenv("MANAGEINK_LLINK_SSO_SECRET", secret)
    token = _manageink_sso_token(secret)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/chat"))

    claims = security._decode_manageink_sso_token(token, request)

    assert claims == {
        "uid": "manageink_ink_23456789abcdefg",
        "crypt_id": "INK_23456789ABCDEFG",
        "store_id": "1cbd2b0a-b927-46ab-9d69-312b1c9e4d22",
        "role": "cashier",
        "auth_source": "manageink",
    }


def test_manageink_sso_token_cannot_access_other_llink_routes(monkeypatch):
    from types import SimpleNamespace

    secret = "test-manageink-llink-sso-secret-0123456789"
    monkeypatch.setenv("MANAGEINK_LLINK_SSO_SECRET", secret)
    token = _manageink_sso_token(secret)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/history"))

    with pytest.raises(HTTPException) as exc:
        security._decode_manageink_sso_token(token, request)
    assert exc.value.status_code == 403


def test_manageink_sso_token_rejects_wrong_scope_and_invalid_role(monkeypatch):
    from types import SimpleNamespace

    secret = "test-manageink-llink-sso-secret-0123456789"
    monkeypatch.setenv("MANAGEINK_LLINK_SSO_SECRET", secret)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/chat"))

    for changes in ({"scope": "admin"}, {"role": "ownerless"}):
        token = _manageink_sso_token(secret, **changes)
        with pytest.raises(HTTPException) as exc:
            security._decode_manageink_sso_token(token, request)
        assert exc.value.status_code == 401



def _chatink_crypt_sso_token(secret, **overrides):
    from datetime import datetime, timezone
    import jwt

    now = int(datetime.now(timezone.utc).timestamp())
    claims = {
        "iss": "manageink-api",
        "aud": "llink-api",
        "sub": "INK_23456789ABCDEFG",
        "uid": "chatink_ink_23456789abcdefg",
        "crypt_id": "INK_23456789ABCDEFG",
        "email": "beta@example.com",
        "full_name": "Beta User",
        "auth_source": "crypt",
        "scope": "chatink",
        "iat": now,
        "nbf": now,
        "exp": now + 7200,
        "jti": "chatink-crypt-test",
    }
    claims.update(overrides)
    return jwt.encode(claims, secret, algorithm="HS256")


def test_chatink_crypt_token_can_access_its_required_llink_routes(monkeypatch):
    from types import SimpleNamespace

    secret = "test-manageink-llink-sso-secret-0123456789"
    monkeypatch.setenv("MANAGEINK_LLINK_SSO_SECRET", secret)
    token = _chatink_crypt_sso_token(secret)
    for path in (
        "/api/chatink/profile",
        "/api/chat",
        "/api/work/agent",
        "/api/work/agent/status",
        "/api/work/projects",
        "/api/audio",
        "/api/usage",
    ):
        request = SimpleNamespace(url=SimpleNamespace(path=path))
        claims = security._decode_manageink_sso_token(token, request)
        assert claims["uid"] == "chatink_ink_23456789abcdefg"
        assert claims["crypt_id"] == "INK_23456789ABCDEFG"
        assert claims["auth_source"] == "crypt"


def test_chatink_crypt_token_cannot_access_unrelated_llink_routes(monkeypatch):
    from types import SimpleNamespace

    secret = "test-manageink-llink-sso-secret-0123456789"
    monkeypatch.setenv("MANAGEINK_LLINK_SSO_SECRET", secret)
    token = _chatink_crypt_sso_token(secret)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/history/sync"))

    with pytest.raises(HTTPException) as exc:
        security._decode_manageink_sso_token(token, request)
    assert exc.value.status_code == 403


def test_manageink_sso_token_fails_closed_without_shared_secret(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.delenv("MANAGEINK_LLINK_SSO_SECRET", raising=False)
    request = SimpleNamespace(url=SimpleNamespace(path="/api/chat"))
    with pytest.raises(HTTPException) as exc:
        security._decode_manageink_sso_token("not-a-token", request)
    assert exc.value.status_code == 503




@pytest.mark.parametrize(
    ("scope", "authenticated", "minimum_per_minute", "minimum_per_day"),
    [
        ("chatink_register", False, 3, 10),
        ("chatink_login", False, 5, 30),
        ("chatink_profile", True, 30, 500),
        ("chatink_search", True, 20, 500),
        ("chatink_conversation", True, 60, 5000),
        ("chatink_upload", True, 8, 120),
        ("chatink_send", True, 30, 1500),
        ("chatink_receive", True, 90, 20000),
        ("chatink_delivery", True, 30, 1500),
        ("chatink_follow", True, 30, 500),
        ("chatink_followers", True, 30, 1000),
        ("chatink_contacts", True, 30, 1000),
        ("chatink_groups", True, 15, 300),
        ("chatink_post_upload", True, 8, 100),
        ("chatink_posts", True, 30, 1500),
        ("chatink_communities", True, 20, 500),
        ("chatink_calls", True, 90, 10000),
        ("chatink_settings", True, 30, 500),
        ("chatink_saved", True, 30, 1000),
        ("chatink_places", True, 30, 1000),
        ("chatink_memories", True, 30, 2000),
        ("chatink_endorse", True, 10, 100),
        ("chatink_reports", True, 5, 100),
    ],
)
def test_chatink_quota_policies_are_defined(
    scope, authenticated, minimum_per_minute, minimum_per_day
):
    from llink_api.services.security_limits import get_quota_policy

    policy = get_quota_policy(scope, authenticated)
    assert policy.per_minute >= minimum_per_minute
    assert policy.per_day >= minimum_per_day


def test_chatink_has_no_missing_quota_policy_for_authenticated_routes():
    from llink_api.services.security_limits import DEFAULT_POLICIES

    required = {
        "chatink_profile",
        "chatink_search",
        "chatink_conversation",
        "chatink_upload",
        "chatink_send",
        "chatink_receive",
        "chatink_delivery",
        "chatink_follow",
        "chatink_followers",
        "chatink_contacts",
        "chatink_groups",
        "chatink_post_upload",
        "chatink_posts",
        "chatink_communities",
        "chatink_calls",
        "chatink_settings",
        "chatink_saved",
        "chatink_places",
        "chatink_memories",
        "chatink_endorse",
        "chatink_reports",
    }
    configured = {
        scope
        for scope, authenticated in DEFAULT_POLICIES
        if authenticated and scope.startswith("chatink_")
    }
    assert configured == required


def test_chatink_registration_and_login_have_anonymous_quota_policies():
    from llink_api.services.security_limits import DEFAULT_POLICIES

    assert ("chatink_register", False) in DEFAULT_POLICIES
    assert ("chatink_login", False) in DEFAULT_POLICIES
    assert ("chatink_register", True) not in DEFAULT_POLICIES
    assert ("chatink_login", True) not in DEFAULT_POLICIES
