from fastapi.testclient import TestClient

from llink_api.api.routes.chatink import _safe_filename, _standalone_password_hash
from main import app


def test_chatink_health_route_is_public():
    response = TestClient(app).get("/api/chatink/health")
    assert response.status_code == 200
    body = response.json()
    assert body["service"] == "chatink"
    assert body["status"] == "ok"
    assert isinstance(body["storage_ready"], bool)


def test_chatink_private_profile_requires_authentication():
    response = TestClient(app).get("/api/chatink/profile")
    assert response.status_code == 401


def test_chatink_filename_is_reduced_to_safe_basename():
    assert _safe_filename("../../hello world.png") == "hello world.png"
    assert "/" not in _safe_filename("folder/unsafe name.txt")


def test_chatink_password_hash_uses_salt():
    salt = b"0123456789abcdef"
    first = _standalone_password_hash("a-very-long-password", salt)
    second = _standalone_password_hash("a-very-long-password", salt)
    different = _standalone_password_hash("another-long-password", salt)
    assert first == second
    assert first != different
