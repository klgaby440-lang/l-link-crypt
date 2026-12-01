"""Tests des contrats API de la planification et de la bibliothèque."""

import pytest
from pydantic import ValidationError

from llink_api.api.routes.library import LibraryFolderCreate, LibraryFolderConversation
from llink_api.api.routes.planner import PlannerTaskCreate, PlannerTaskUpdate
from llink_api.services.security_limits import get_quota_policy


def test_planner_and_library_routes_require_authenticated_account(client):
    assert client.get("/api/planner/tasks").status_code == 401
    assert client.post("/api/planner/tasks", json={"title": "Réviser"}).status_code == 401
    assert client.get("/api/library").status_code == 401
    assert client.post("/api/library/folders", json={"name": "Cours"}).status_code == 401


def test_planner_task_schema_accepts_stable_offline_ids():
    task = PlannerTaskCreate(id="a" * 32, title="Réviser", date="2026-12-02", done=False)
    assert task.id == "a" * 32
    assert task.title == "Réviser"


def test_planner_task_schema_rejects_unsafe_ids_and_empty_titles():
    with pytest.raises(ValidationError):
        PlannerTaskCreate(id="../outside", title="Réviser")
    with pytest.raises(ValidationError):
        PlannerTaskCreate(title="")


def test_planner_update_requires_valid_values():
    assert PlannerTaskUpdate(done=False).done is False
    with pytest.raises(ValidationError):
        PlannerTaskUpdate(title="")


def test_library_folder_schemas_validate_names_and_chat_ids():
    assert LibraryFolderCreate(name="Mathématiques").name == "Mathématiques"
    assert LibraryFolderConversation(sync_id="chat-001").sync_id == "chat-001"
    with pytest.raises(ValidationError):
        LibraryFolderCreate(name="")
    with pytest.raises(ValidationError):
        LibraryFolderConversation(sync_id="../private")


def test_planner_and_library_have_explicit_authenticated_quotas():
    assert get_quota_policy("planner_read", True).per_minute == 30
    assert get_quota_policy("planner_write", True).per_minute == 15
    assert get_quota_policy("library_read", True).per_minute == 30
    assert get_quota_policy("library_write", True).per_minute == 15
