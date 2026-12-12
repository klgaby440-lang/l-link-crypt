from fastapi.testclient import TestClient

from llink_api.api.routes.chatink import _public_profile, _safe_filename, _standalone_password_hash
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


def test_chatink_pwa_is_served_from_llink():
    client = TestClient(app)
    page = client.get("/chatink/")
    assert page.status_code == 200
    assert "Chat Ink" in page.text
    manifest = client.get("/chatink/manifest.webmanifest")
    assert manifest.status_code == 200
    assert manifest.json()["display"] == "standalone"
    service_worker = client.get("/chatink/sw.js")
    assert service_worker.status_code == 200


def test_chatink_public_profile_does_not_expose_private_account_fields():
    profile = _public_profile({
        "uid": "internal-user-id",
        "username": "gaby_01",
        "display_name": "Gaby",
        "bio": "Bonjour",
        "about": "Centres d’intérêt",
        "location": "Bukavu",
        "website": "https://example.com",
        "email": "private@example.com",
        "crypt_id": "private-crypt-id",
        "avatar_path": "chatink-profile/internal-user-id/avatar.jpg",
    })
    assert profile["username"] == "gaby_01"
    assert profile["display_name"] == "Gaby"
    assert profile["about"] == "Centres d’intérêt"
    assert profile["location"] == "Bukavu"
    assert "email" not in profile
    assert "uid" not in profile
    assert "crypt_id" not in profile
    assert "avatar_path" not in profile


def test_chatink_uses_main_messages_and_home_search_without_floating_duplicate():
    response = TestClient(app).get("/chatink/")
    assert response.status_code == 200
    page = response.text
    assert 'id="ciLiveLaunch"' not in page
    assert 'id="ciLive"' not in page
    assert 'id="ciText"' not in page
    assert "ciHomeSearch" in page
    assert 'id="profAvatarFile"' in page
    assert "data-ci-start-chat" in page


def test_chatink_social_routes_are_registered_and_require_authentication():
    client = TestClient(app)
    for path in (
        "/api/chatink/contacts",
        "/api/chatink/groups",
        "/api/chatink/posts/feed",
        "/api/chatink/communities",
        "/api/chatink/calls/active",
    ):
        response = client.get(path)
        assert response.status_code == 401, (path, response.status_code)


def test_chatink_social_quota_policies_are_defined():
    from llink_api.services.security_limits import DEFAULT_POLICIES

    expected = {
        "chatink_follow",
        "chatink_followers",
        "chatink_contacts",
        "chatink_groups",
        "chatink_post_upload",
        "chatink_posts",
        "chatink_communities",
        "chatink_calls",
    }
    configured = {
        scope for scope, authenticated in DEFAULT_POLICIES
        if authenticated and scope.startswith("chatink_")
    }
    assert expected <= configured


def test_chatink_hybrid_asset_is_served_with_social_features():
    client = TestClient(app)
    response = client.get("/chatink/hybrid.js")
    assert response.status_code == 200
    source = response.text
    for feature in (
        "/follow",
        "/api/chatink/groups",
        "/api/chatink/posts/feed",
        "/api/chatink/communities",
        "/api/chatink/calls",
        "data-hi-tab",
        "data-hi-relations",
        "data-hi-open-community",
        "openCommunity",
        "showRelations",
        "ci-hybrid-bubble",
        "appMountFeed",
        "appMountPlaces",
        "appMountMap",
        "appMountProfile",
        "sendAppAiMessage",
        "chatInkStudioHandleAction",
        "appSubmitReport",
        "appLoadSettings",
        "data-hi-map-result",
    ):
        assert feature in source
    assert "ensureFirebaseAuth" not in source
    assert "Continuer avec Google" not in source
    assert "Connexion CRYPT requise" in source


def test_chatink_feed_and_saved_routes_require_authentication_with_pagination():
    client = TestClient(app)
    assert client.get("/api/chatink/posts/feed?feed=following&limit=40&cursor=next").status_code == 401
    assert client.get("/api/chatink/saved?limit=40&cursor=next").status_code == 401


def test_chatink_feed_client_uses_server_side_tabs_and_pagination():
    source = TestClient(app).get("/chatink/hybrid.js").text
    assert 'feed="+(appFeedTab==="abos"?"following":"for_you")' in source
    assert '"/api/chatink/saved"' in source
    assert "next_cursor" in source
    assert "data-app-load-more" in source


def test_chatink_posts_can_be_text_only_or_include_media():
    from llink_api.api.routes.chatink_social import PostCreate

    assert PostCreate(caption="Une publication sans média").media_paths == []
    assert PostCreate(caption="Avec photo", media_paths=["chatink-media/u/photo.jpg"]).media_paths


def test_chatink_post_visibility_respects_followers(monkeypatch):
    from llink_api.api.routes import chatink_social

    monkeypatch.setattr(chatink_social, "_is_following", lambda *_: False)
    monkeypatch.setattr(chatink_social, "_profile_is_visible", lambda *_: True)
    monkeypatch.setattr(chatink_social, "_profile_privacy", lambda *_: "all")
    assert chatink_social._post_visible_to(None, {"author_uid": "a", "visibility": "public"}, "b")
    assert not chatink_social._post_visible_to(None, {"author_uid": "a", "visibility": "followers"}, "b")
    assert not chatink_social._post_visible_to(None, {"author_uid": "a", "visibility": "private"}, "b")

    monkeypatch.setattr(chatink_social, "_is_following", lambda *_: True)
    assert chatink_social._post_visible_to(None, {"author_uid": "a", "visibility": "followers"}, "b")

    # Le filtre strict doit être appliqué par l'API pour toutes les surfaces.
    sensitive = {"author_uid": "a", "visibility": "public", "content_rating": "sensitive"}
    assert not chatink_social._post_visible_to(None, sensitive, "b", {"flt": "strict"})
    assert chatink_social._post_visible_to(None, sensitive, "b", {"flt": "std"})


def test_chatink_preferences_and_place_routes_require_authentication():
    client = TestClient(app)
    for path in (
        "/api/chatink/settings",
        "/api/chatink/saved",
        "/api/chatink/places",
    ):
        response = client.get(path)
        assert response.status_code == 401, (path, response.status_code)


def test_chatink_social_mutations_require_authentication():
    client = TestClient(app)
    response = client.post(
        "/api/chatink/reports",
        json={
            "target_type": "post",
            "target_id": "post-id",
            "reason": "Spam",
            "details": "",
        },
    )
    assert response.status_code == 401


def test_chatink_profile_page_keeps_the_original_form_and_all_profile_fields(client):
    page = client.get("/chatink/").text
    for field in ("profUsername", "profName", "profBio", "profAbout", "profLocation", "profWebsite", "profAvatarFile"):
        assert f'id="{field}"' in page
    assert "data-profile-save" in page


def test_chatink_settings_schema_persists_connection_alert_preference():
    from llink_api.api.routes.chatink_social import ChatInkSettingsUpdate

    payload = ChatInkSettingsUpdate(alert=True, online=False, lang="fr")
    assert payload.model_dump(exclude_unset=True) == {"alert": True, "online": False, "lang": "fr"}


def test_chatink_hybrid_uses_one_profile_mount_without_duplicate_profile_panels():
    source = TestClient(app).get("/chatink/hybrid.js").text
    assert source.count("async function appMountProfile(){") == 1
    assert "hiProfileExtra" not in source
    assert "hiProfilePhoto" not in source
    assert "function renderMyProfileEditor()" not in TestClient(app).get("/chatink/").text


def test_chatink_public_profile_hides_expired_or_disabled_presence():
    from datetime import datetime, timedelta, timezone
    from llink_api.api.routes.chatink import _public_profile

    assert _public_profile({"username":"alice","show_online":False,"online_until":datetime.now(timezone.utc)+timedelta(minutes=1)})["is_online"] is False
    assert _public_profile({"username":"alice","show_online":True,"online_until":datetime.now(timezone.utc)-timedelta(minutes=1)})["is_online"] is False
    assert _public_profile({"username":"alice","show_online":True,"online_until":datetime.now(timezone.utc)+timedelta(minutes=1)})["is_online"] is True


def test_chatink_presence_and_saved_place_removal_routes_require_authentication():
    client = TestClient(app)
    assert client.post("/api/chatink/presence/ping").status_code == 401
    assert client.post("/api/chatink/presence/offline").status_code == 401
    assert client.delete("/api/chatink/places/place-id/save").status_code == 401


def test_chatink_place_remove_route_requires_authentication():
    client = TestClient(app)
    assert client.delete("/api/chatink/places/test-place/save").status_code == 401


def test_chatink_post_content_rating_is_validated_and_exposed():
    from llink_api.api.routes.chatink_social import PostCreate

    assert PostCreate(caption="Normal").content_rating == "normal"
    assert PostCreate(caption="Avertissement", content_rating="sensitive").content_rating == "sensitive"
    import pytest
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        PostCreate(caption="Bad", content_rating="unrated")
