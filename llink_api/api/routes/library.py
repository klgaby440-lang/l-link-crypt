"""Bibliothèque Llink : conversations favorites, dossiers et pièces jointes."""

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
_SAFE_SYNC_ID = re.compile(r"^[^/\\]{1,120}$")
_SAFE_FOLDER_ID = re.compile(r"^[a-f0-9]{32}$")
MAX_FOLDERS_PER_USER = 100


class FavoriteUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    favorite: bool


class LibraryFolderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    name: str = Field(min_length=1, max_length=80)


class LibraryFolderConversation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sync_id: str = Field(min_length=1, max_length=120, pattern=r"^[^/\\]{1,120}$")


def _user_ref(db: Any, uid: str):
    if db is None:
        raise HTTPException(status_code=503, detail="La bibliothèque cloud est temporairement indisponible.")
    if not uid or uid == "anonymous":
        raise HTTPException(status_code=401, detail="Connecte-toi pour synchroniser ta bibliothèque.")
    return db.collection("users").document(uid)


def _chat_summary(snapshot: Any) -> dict[str, Any]:
    data = snapshot.to_dict() or {}
    return {
        "syncId": str(data.get("syncId") or snapshot.id),
        "title": str(data.get("title") or "Discussion Llink")[:200],
        "mode": str(data.get("mode") or "chat")[:32],
        "time": int(data.get("time") or 0),
        "favorite": bool(data.get("favorite", False)),
    }


def _image_attachments(chats: list[Any]) -> list[dict[str, Any]]:
    images: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for snapshot in chats:
        data = snapshot.to_dict() or {}
        sync_id = str(data.get("syncId") or snapshot.id)
        title = str(data.get("title") or "Discussion Llink")[:200]
        for message in data.get("messages") or []:
            if not isinstance(message, dict):
                continue
            for item in message.get("attachments") or []:
                if not isinstance(item, dict):
                    continue
                name = str(item.get("name") or item.get("filename") or "Image jointe")[:180]
                mime = str(item.get("type") or item.get("mimeType") or "").lower()
                is_image = mime.startswith("image/") or bool(re.search(r"\.(png|jpe?g|gif|webp|svg|bmp|heic)$", name, re.I))
                if not is_image:
                    continue
                key = (sync_id, name)
                if key in seen:
                    continue
                seen.add(key)
                images.append({"syncId": sync_id, "conversation_title": title, "name": name, "type": mime or "image"})
    return images[:200]


@router.get("/api/library")
async def get_library(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_read")
    user_ref = _user_ref(db, str(user.get("uid") or ""))
    try:
        chats_ref = user_ref.collection("chats")
        folders_ref = user_ref.collection("library_folders")
        chats, folders = await asyncio.gather(
            asyncio.to_thread(lambda: list(chats_ref.stream())),
            asyncio.to_thread(lambda: list(folders_ref.stream())),
        )
        summaries = [_chat_summary(item) for item in chats]
        summaries.sort(key=lambda item: item["time"], reverse=True)
        favorites = [item for item in summaries if item["favorite"]]
        folder_items = []
        for item in folders:
            data = item.to_dict() or {}
            folder_items.append({
                "id": item.id,
                "name": str(data.get("name") or "")[:80],
                "created_at": int(data.get("created_at") or 0),
                "conversation_ids": [str(item) for item in (data.get("conversation_ids") or [])[:300]],
            })
        folder_items.sort(key=lambda item: item["created_at"], reverse=True)
        return {
            "recent_chats": summaries[:300],
            "favorite_chats": favorites,
            "folders": folder_items,
            "images": _image_attachments(chats),
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de charger la bibliothèque pour le moment.") from exc


@router.put("/api/library/favorites/{sync_id}")
async def set_conversation_favorite(
    sync_id: str,
    payload: FavoriteUpdate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized = (sync_id or "").strip()
    if not _SAFE_SYNC_ID.fullmatch(normalized):
        raise HTTPException(status_code=422, detail="Identifiant de conversation invalide.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_write")
    reference = _user_ref(db, str(user.get("uid") or "")).collection("chats").document(normalized)
    try:
        snapshot = await asyncio.to_thread(reference.get)
        if not snapshot.exists:
            raise HTTPException(status_code=404, detail="Cette conversation doit d'abord être synchronisée dans le cloud.")
        now = int(time.time())
        await asyncio.to_thread(lambda: reference.set({"favorite": payload.favorite, "updated_at_epoch": now}, merge=True))
        return {"syncId": normalized, "favorite": payload.favorite, "updated_at": now}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible d'enregistrer ce favori.") from exc


@router.post("/api/library/folders", status_code=201)
async def create_library_folder(
    payload: LibraryFolderCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Le nom du dossier ne peut pas être vide.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_write")
    collection = _user_ref(db, str(user.get("uid") or "")).collection("library_folders")
    try:
        folder_id = payload.id or uuid4().hex
        reference = collection.document(folder_id)
        existing = await asyncio.to_thread(reference.get)
        if existing.exists:
            stored = existing.to_dict() or {}
            if str(stored.get("name") or "") == name:
                return {"folder": {"id": folder_id, "name": name, "created_at": int(stored.get("created_at") or 0), "conversation_ids": stored.get("conversation_ids") or []}}
            raise HTTPException(status_code=409, detail="Cet identifiant de dossier existe déjà.")
        snapshots = await asyncio.to_thread(lambda: list(collection.stream()))
        if len(snapshots) >= MAX_FOLDERS_PER_USER:
            raise HTTPException(status_code=409, detail=f"Tu as atteint la limite de {MAX_FOLDERS_PER_USER} dossiers.")
        data = {"name": name, "name_lower": name.casefold(), "created_at": int(time.time()), "conversation_ids": []}
        await asyncio.to_thread(lambda: reference.create(data))
        return {"folder": {"id": folder_id, "name": name, "created_at": data["created_at"], "conversation_ids": []}}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible d'enregistrer ce dossier.") from exc


@router.post("/api/library/folders/{folder_id}/conversations")
async def add_conversation_to_folder(
    folder_id: str,
    payload: LibraryFolderConversation,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized_folder = (folder_id or "").strip().lower()
    sync_id = payload.sync_id.strip()
    if not _SAFE_FOLDER_ID.fullmatch(normalized_folder) or not _SAFE_SYNC_ID.fullmatch(sync_id):
        raise HTTPException(status_code=422, detail="Identifiant de dossier ou de conversation invalide.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_write")
    user_ref = _user_ref(db, str(user.get("uid") or ""))
    folder_ref = user_ref.collection("library_folders").document(normalized_folder)
    chat_ref = user_ref.collection("chats").document(sync_id)
    try:
        folder_snapshot, chat_snapshot = await asyncio.gather(
            asyncio.to_thread(folder_ref.get), asyncio.to_thread(chat_ref.get)
        )
        if not folder_snapshot.exists:
            raise HTTPException(status_code=404, detail="Dossier introuvable.")
        if not chat_snapshot.exists:
            raise HTTPException(status_code=404, detail="Cette conversation n'est pas encore synchronisée.")
        data = folder_snapshot.to_dict() or {}
        ids = [str(item) for item in (data.get("conversation_ids") or []) if str(item) != sync_id]
        ids.append(sync_id)
        await asyncio.to_thread(lambda: folder_ref.update({"conversation_ids": ids, "updated_at": int(time.time())}))
        return {"folder_id": normalized_folder, "sync_id": sync_id, "conversation_ids": ids}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible d'ajouter cette conversation au dossier.") from exc


@router.delete("/api/library/folders/{folder_id}/conversations/{sync_id}")
async def remove_conversation_from_folder(
    folder_id: str,
    sync_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized_folder = (folder_id or "").strip().lower()
    normalized_sync = (sync_id or "").strip()
    if not _SAFE_FOLDER_ID.fullmatch(normalized_folder) or not _SAFE_SYNC_ID.fullmatch(normalized_sync):
        raise HTTPException(status_code=422, detail="Identifiant de dossier ou de conversation invalide.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_write")
    reference = _user_ref(db, str(user.get("uid") or "")).collection("library_folders").document(normalized_folder)
    try:
        snapshot = await asyncio.to_thread(reference.get)
        if not snapshot.exists:
            raise HTTPException(status_code=404, detail="Dossier introuvable.")
        data = snapshot.to_dict() or {}
        ids = [str(item) for item in (data.get("conversation_ids") or []) if str(item) != normalized_sync]
        await asyncio.to_thread(lambda: reference.update({"conversation_ids": ids, "updated_at": int(time.time())}))
        return {"folder_id": normalized_folder, "conversation_ids": ids}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de retirer cette conversation du dossier.") from exc


@router.delete("/api/library/folders/{folder_id}")
async def delete_library_folder(
    folder_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    normalized = (folder_id or "").strip().lower()
    if not _SAFE_FOLDER_ID.fullmatch(normalized):
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="library_write")
    reference = _user_ref(db, str(user.get("uid") or "")).collection("library_folders").document(normalized)
    try:
        snapshot = await asyncio.to_thread(reference.get)
        if snapshot.exists:
            await asyncio.to_thread(reference.delete)
        return {"deleted": bool(snapshot.exists), "id": normalized}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Impossible de supprimer ce dossier.") from exc
