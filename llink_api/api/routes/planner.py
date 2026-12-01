"""Planification personnelle Llink, persistée par compte Firestore."""

from __future__ import annotations

import asyncio
import re
import time
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from llink_api.database import get_db
from llink_api.security import require_authenticated_user
from llink_api.services.security_limits import enforce_endpoint_quota

router = APIRouter()
_SAFE_ID = re.compile(r"^[a-f0-9]{32}$")
MAX_TASKS_PER_USER = 300


class PlannerTaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    title: str = Field(min_length=1, max_length=200)
    date: str = Field(default="À planifier", max_length=64)
    done: bool = False


class PlannerTaskUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    date: str | None = Field(default=None, max_length=64)
    done: bool | None = None


def _collection(db: Any, uid: str):
    if db is None:
        raise HTTPException(status_code=503, detail="La planification cloud est temporairement indisponible.")
    if not uid or uid == "anonymous":
        raise HTTPException(status_code=401, detail="Connecte-toi pour synchroniser tes tâches.")
    return db.collection("users").document(uid).collection("planner_tasks")


def _task_data(snapshot: Any) -> dict[str, Any]:
    data = snapshot.to_dict() or {}
    return {
        "id": snapshot.id,
        "title": str(data.get("title") or ""),
        "date": str(data.get("date") or "À planifier"),
        "done": bool(data.get("done", False)),
        "created_at": int(data.get("created_at") or 0),
        "updated_at": int(data.get("updated_at") or 0),
    }


@router.get("/api/planner/tasks")
async def list_tasks(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="planner_read")
    collection = _collection(db, str(user.get("uid") or ""))
    try:
        snapshots = await asyncio.to_thread(lambda: list(collection.stream()))
        tasks = [_task_data(item) for item in snapshots]
        tasks.sort(key=lambda item: (item["updated_at"], item["created_at"]), reverse=True)
        return {"tasks": tasks, "count": len(tasks), "storage": "cloud"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de charger les tâches pour le moment.") from exc


@router.post("/api/planner/tasks", status_code=201)
async def create_task(
    payload: PlannerTaskCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="planner_write")
    collection = _collection(db, str(user.get("uid") or ""))
    try:
        task_id = payload.id or uuid4().hex
        reference = collection.document(task_id)
        existing = await asyncio.to_thread(reference.get)
        if existing.exists:
            stored = _task_data(existing)
            if stored["title"] == payload.title.strip() and stored["date"] == (payload.date.strip() or "À planifier") and stored["done"] == bool(payload.done):
                return {"task": stored, "storage": "cloud"}
            raise HTTPException(status_code=409, detail="Cet identifiant de tâche existe déjà.")
        count = await asyncio.to_thread(lambda: sum(1 for _ in collection.stream()))
        if count >= MAX_TASKS_PER_USER:
            raise HTTPException(status_code=409, detail=f"Tu as atteint la limite de {MAX_TASKS_PER_USER} tâches.")
        now = int(time.time())
        data = {
            "title": payload.title.strip(),
            "date": payload.date.strip() or "À planifier",
            "done": bool(payload.done),
            "created_at": now,
            "updated_at": now,
        }
        await asyncio.to_thread(lambda: reference.create(data))
        return {"task": {"id": task_id, **data}, "storage": "cloud"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible d'enregistrer cette tâche.") from exc


@router.patch("/api/planner/tasks/{task_id}")
async def update_task(
    task_id: str,
    payload: PlannerTaskUpdate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized_id = (task_id or "").strip().lower()
    if not _SAFE_ID.fullmatch(normalized_id):
        raise HTTPException(status_code=404, detail="Tâche introuvable.")
    changes = payload.model_dump(exclude_unset=True)
    if not changes or any(value is None for value in changes.values()):
        raise HTTPException(status_code=422, detail="Indique au moins une valeur valide à modifier.")
    if "title" in changes:
        changes["title"] = str(changes["title"]).strip()
        if not changes["title"]:
            raise HTTPException(status_code=422, detail="Le titre ne peut pas être vide.")
    if "date" in changes:
        changes["date"] = str(changes["date"]).strip() or "À planifier"

    await enforce_endpoint_quota(request=request, user=user, db=db, scope="planner_write")
    collection = _collection(db, str(user.get("uid") or ""))
    reference = collection.document(normalized_id)
    try:
        snapshot = await asyncio.to_thread(reference.get)
        if not snapshot.exists:
            raise HTTPException(status_code=404, detail="Tâche introuvable.")
        changes["updated_at"] = int(time.time())
        await asyncio.to_thread(lambda: reference.update(changes))
        updated = await asyncio.to_thread(reference.get)
        return {"task": _task_data(updated), "storage": "cloud"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de mettre à jour cette tâche.") from exc


@router.delete("/api/planner/tasks/{task_id}")
async def delete_task(
    task_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized_id = (task_id or "").strip().lower()
    if not _SAFE_ID.fullmatch(normalized_id):
        raise HTTPException(status_code=404, detail="Tâche introuvable.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="planner_write")
    reference = _collection(db, str(user.get("uid") or "")).document(normalized_id)
    try:
        snapshot = await asyncio.to_thread(reference.get)
        if snapshot.exists:
            await asyncio.to_thread(reference.delete)
        return {"deleted": bool(snapshot.exists), "id": normalized_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de supprimer cette tâche.") from exc
