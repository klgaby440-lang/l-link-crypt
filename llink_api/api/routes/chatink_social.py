"""Fonctions sociales et de communication temps réel de Chat Ink.

Les médias de publication sont stockés dans Firebase Storage ; les données et
métadonnées restent dans Firestore. Le média des messages privés reste géré par
chatink.py avec suppression après accusé de réception.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from google.api_core.exceptions import AlreadyExists
from firebase_admin import auth as firebase_auth

from llink_api.database import get_db
from llink_api.security import require_authenticated_user
from llink_api.services.security_limits import enforce_endpoint_quota
from llink_api.api.routes.chatink import (
    USERNAME_RE,
    _bucket,
    _conversation_ref,
    _ensure_bucket_cors,
    _ensure_profile,
    _profile_is_visible,
    _profile_privacy,
    _require_db,
    _uid,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chatink", tags=["ChatInk social"])

MAX_POST_MEDIA_BYTES = 200 * 1024 * 1024


class GroupCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=500)
    usernames: list[str] = Field(min_length=1, max_length=99)


class ContactNote(BaseModel):
    note: str = Field(default="", max_length=120)


class PostMediaSession(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    content_type: str = Field(min_length=9, max_length=100)
    size: int = Field(gt=0, le=MAX_POST_MEDIA_BYTES)


class PostCreate(BaseModel):
    caption: str = Field(default="", max_length=2200)
    media_paths: list[str] = Field(default_factory=list, max_length=10)
    visibility: str = Field(default="public", pattern="^(public|followers)$")
    community_id: str | None = Field(default=None, max_length=64)
    place_id: str | None = Field(default=None, max_length=64)
    category: str = Field(default="all", pattern="^(all|learning|laugh|inspiration|relax)$")
    content_rating: str = Field(default="normal", pattern="^(normal|sensitive)$")


class PlaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=140)
    address: str = Field(default="", max_length=350)
    category: str = Field(default="place", max_length=60)
    city: str = Field(default="", max_length=100)
    country: str = Field(default="", max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    external_id: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=500)


class ChatInkSettingsUpdate(BaseModel):
    lang: str | None = Field(default=None, pattern="^(fr|en|es|sw)$")
    country: int | None = Field(default=None, ge=0, le=1000)
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")
    notif: str | None = Field(default=None, pattern="^(all|msg|off)$")
    priv: str | None = Field(default=None, pattern="^(all|fol|me)$")
    online: bool | None = None
    voice: str | None = Field(default=None, pattern="^(ok|no)$")
    loc: str | None = Field(default=None, pattern="^(sel|none)$")
    flt: str | None = Field(default=None, pattern="^(strict|std|off)$")
    blocked: list[str] | None = Field(default=None, max_length=300)
    alert: bool | None = None


class ContentReportCreate(BaseModel):
    reason: str = Field(min_length=2, max_length=80)
    target_type: str = Field(pattern="^(post|user|comment|place)$")
    target_id: str = Field(min_length=1, max_length=128)
    details: str = Field(default="", max_length=1000)


class CommentCreate(BaseModel):
    text: str = Field(min_length=1, max_length=1200)


class CommunityCreate(BaseModel):
    name: str = Field(min_length=3, max_length=80)
    description: str = Field(default="", max_length=700)
    visibility: str = Field(default="public", pattern="^(public|private)$")


class CallCreate(BaseModel):
    conversation_id: str = Field(min_length=20, max_length=64)
    mode: str = Field(default="video", pattern="^(audio|video)$")


class CallSignalCreate(BaseModel):
    kind: str = Field(pattern="^(offer|answer|ice-candidate|ringing|accepted|rejected|ended)$")
    payload: dict[str, Any] = Field(default_factory=dict)


class CallStateUpdate(BaseModel):
    state: str = Field(pattern="^(accepted|rejected|ended)$")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _profile_by_username(db: Any, username: str) -> dict:
    key = username.strip().lower()
    if not USERNAME_RE.fullmatch(key):
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    index = db.collection("chatink_usernames").document(key).get()
    if not index.exists:
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    uid = str((index.to_dict() or {}).get("uid") or "")
    snap = db.collection("chatink_profiles").document(uid).get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    return snap.to_dict() or {}


def _follow_ref(db: Any, owner_uid: str, follower_uid: str):
    return db.collection("chatink_profiles").document(owner_uid).collection("followers").document(follower_uid)


def _following_ref(db: Any, follower_uid: str, owner_uid: str):
    return db.collection("chatink_profiles").document(follower_uid).collection("following").document(owner_uid)


def _is_following(db: Any, viewer_uid: str, target_uid: str) -> bool:
    return _following_ref(db, viewer_uid, target_uid).get().exists


def _count_subcollection(reference: Any, name: str) -> int:
    return sum(1 for _ in reference.collection(name).stream())


def _public_profile(db: Any, profile: dict, viewer_uid: str | None = None) -> dict:
    uid = str(profile.get("uid") or "")
    ref = db.collection("chatink_profiles").document(uid)
    return {
        "username": profile.get("username", ""),
        "display_name": profile.get("display_name", ""),
        "bio": profile.get("bio", ""),
        "about": profile.get("about", ""),
        "location": profile.get("location", ""),
        "website": profile.get("website", ""),
        "avatar_url": _avatar_url(profile),
        "followers_count": _count_subcollection(ref, "followers"),
        "following_count": _count_subcollection(ref, "following"),
        "posts_count": _count_user_posts(db, uid),
        "is_following": bool(viewer_uid and viewer_uid != uid and _is_following(db, viewer_uid, uid)),
        "endorsements_count": _count_subcollection(ref, "endorsements"),
        "is_self": bool(viewer_uid and viewer_uid == uid),
    }


def _avatar_url(profile: dict) -> str | None:
    from llink_api.api.routes.chatink import _profile_avatar_url
    return _profile_avatar_url(profile)


def _count_user_posts(db: Any, uid: str) -> int:
    return sum(1 for _ in db.collection("chatink_posts").where("author_uid", "==", uid).limit(500).stream())


def _post_visible_to(
    db: Any,
    post: dict,
    viewer_uid: str,
    viewer_settings: dict | None = None,
) -> bool:
    # Le filtre sensible s'applique côté serveur à tous les écrans et points d'entrée.
    if str(post.get("content_rating") or "normal") == "sensitive":
        if viewer_settings is None:
            viewer_settings = (
                db.collection("chatink_settings").document(viewer_uid).get().to_dict() or {}
                if db is not None else {}
            )
        if str(viewer_settings.get("flt") or "std") == "strict":
            return False

    author_uid = str(post.get("author_uid") or "")
    visibility = str(post.get("visibility") or "public")
    if author_uid != viewer_uid:
        if visibility == "followers" and not _is_following(db, viewer_uid, author_uid):
            return False
        if visibility not in {"public", "followers"}:
            return False
        if not _profile_is_visible(db, author_uid, viewer_uid):
            return False
        privacy = _profile_privacy(db, author_uid)
        if privacy == "me" or (privacy == "fol" and not _is_following(db, viewer_uid, author_uid)):
            return False
    community_id = post.get("community_id")
    if community_id:
        community_ref = db.collection("chatink_communities").document(str(community_id))
        community = community_ref.get()
        if not community.exists:
            return False
        community_data = community.to_dict() or {}
        if community_data.get("visibility") == "private":
            member = community_ref.collection("members").document(viewer_uid).get().exists
            if not member and community_data.get("owner_uid") != viewer_uid:
                return False
    return True


def _safe_media_type(content_type: str) -> bool:
    return content_type.lower().startswith(("image/", "video/"))


def _post_view(db: Any, row: Any, viewer_uid: str) -> dict:
    post = row.to_dict() or {}
    author = db.collection("chatink_profiles").document(str(post.get("author_uid") or "")).get()
    profile = author.to_dict() or {}
    media = []
    try:
        bucket = _bucket()
    except HTTPException:
        bucket = None
    for entry in post.get("media") or []:
        item = dict(entry)
        item["url"] = None
        path = str(item.get("storage_path") or "")
        if bucket and path.startswith("chatink-media/"):
            try:
                item["url"] = bucket.blob(path).generate_signed_url(
                    version="v4", expiration=timedelta(minutes=30), method="GET"
                )
            except Exception:
                logger.exception("URL média Chat Ink indisponible.")
        media.append(item)
    likes_ref = db.collection("chatink_posts").document(row.id).collection("likes")
    comments_ref = db.collection("chatink_posts").document(row.id).collection("comments")
    return {
        "id": row.id,
        "caption": post.get("caption", ""),
        "media": media,
        "visibility": post.get("visibility", "public"),
        "community_id": post.get("community_id"),
        "place_id": post.get("place_id"),
        "category": post.get("category", "all"),
        "content_rating": post.get("content_rating", "normal"),
        "created_at": post.get("created_at"),
        "author": {
            "uid": str(post.get("author_uid") or ""),
            "username": profile.get("username", ""),
            "display_name": profile.get("display_name", ""),
            "avatar_url": _avatar_url(profile),
        },
        "likes_count": _count_subcollection(db.collection("chatink_posts").document(row.id), "likes"),
        "comments_count": _count_subcollection(db.collection("chatink_posts").document(row.id), "comments"),
        "liked_by_me": likes_ref.document(viewer_uid).get().exists,
        "saved_by_me": db.collection("chatink_profiles").document(viewer_uid).collection("saved_posts").document(row.id).get().exists,
    }


@router.post("/users/{username}/follow", status_code=200)
async def follow_chatink_user(
    username: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_follow")
    me = _uid(user)
    target = _profile_by_username(db, username)
    target_uid = str(target.get("uid") or "")
    if not target_uid or target_uid == me:
        raise HTTPException(status_code=422, detail="Tu ne peux pas te suivre toi-même.")
    if not _profile_is_visible(db, target_uid, me):
        raise HTTPException(status_code=403, detail="Ce membre n’accepte pas les abonnements de ce compte.")
    now = _now()
    try:
        _follow_ref(db, target_uid, me).create({"uid": me, "created_at": now})
    except AlreadyExists:
        pass
    try:
        _following_ref(db, me, target_uid).create({"uid": target_uid, "created_at": now})
    except AlreadyExists:
        pass
    return {"following": True, "followers_count": _count_subcollection(db.collection("chatink_profiles").document(target_uid), "followers")}


@router.delete("/users/{username}/follow")
async def unfollow_chatink_user(
    username: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_follow")
    me = _uid(user)
    target = _profile_by_username(db, username)
    target_uid = str(target.get("uid") or "")
    _follow_ref(db, target_uid, me).delete()
    _following_ref(db, me, target_uid).delete()
    return {"following": False, "followers_count": _count_subcollection(db.collection("chatink_profiles").document(target_uid), "followers")}


@router.get("/users/{username}/followers")
async def get_chatink_followers(
    username: str,
    request: Request,
    limit: int = 50,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_followers")
    target = _profile_by_username(db, username)
    ref = db.collection("chatink_profiles").document(str(target.get("uid"))).collection("followers").limit(max(1, min(limit, 100)))
    profiles = []
    for row in ref.stream():
        snap = db.collection("chatink_profiles").document(row.id).get()
        if snap.exists:
            profiles.append(_public_profile(db, snap.to_dict() or {}, _uid(user)))
    return {"users": profiles}


@router.get("/users/{username}/following")
async def get_chatink_following(
    username: str,
    request: Request,
    limit: int = 50,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_followers")
    target = _profile_by_username(db, username)
    ref = db.collection("chatink_profiles").document(str(target.get("uid"))).collection("following").limit(max(1, min(limit, 100)))
    profiles = []
    for row in ref.stream():
        snap = db.collection("chatink_profiles").document(row.id).get()
        if snap.exists:
            profiles.append(_public_profile(db, snap.to_dict() or {}, _uid(user)))
    return {"users": profiles}


@router.get("/contacts")
async def list_chatink_contacts(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_contacts")
    uid = _uid(user)
    rows = db.collection("chatink_profiles").document(uid).collection("contacts").limit(100).stream()
    contacts = []
    for row in rows:
        snap = db.collection("chatink_profiles").document(row.id).get()
        if snap.exists:
            contacts.append(_public_profile(db, snap.to_dict() or {}, uid))
    return {"contacts": contacts}


@router.post("/contacts/{username}")
async def add_chatink_contact(
    username: str,
    payload: ContactNote,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_contacts")
    uid = _uid(user)
    target = _profile_by_username(db, username)
    target_uid = str(target.get("uid") or "")
    if not target_uid or uid == target_uid:
        raise HTTPException(status_code=422, detail="Contact invalide.")
    db.collection("chatink_profiles").document(uid).collection("contacts").document(target_uid).set({
        "uid": target_uid, "note": payload.note.strip(), "created_at": _now(),
    }, merge=True)
    return {"saved": True}


@router.delete("/contacts/{username}")
async def remove_chatink_contact(
    username: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_contacts")
    uid = _uid(user)
    target = _profile_by_username(db, username)
    db.collection("chatink_profiles").document(uid).collection("contacts").document(str(target.get("uid"))).delete()
    return {"saved": False}


@router.post("/groups", status_code=201)
async def create_chatink_group(
    payload: GroupCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_groups")
    me = _ensure_profile(db, user)
    member_ids = {str(me["uid"])}
    profiles = {str(me["uid"]): {"username": me.get("username"), "display_name": me.get("display_name")}}
    for raw in payload.usernames:
        item = _profile_by_username(db, raw)
        uid = str(item.get("uid") or "")
        if uid and uid != str(me["uid"]):
            member_ids.add(uid)
            profiles[uid] = {"username": item.get("username"), "display_name": item.get("display_name")}
    if len(member_ids) < 2:
        raise HTTPException(status_code=422, detail="Ajoute au moins une autre personne au groupe.")
    ref = db.collection("chatink_conversations").document()
    now = _now()
    ref.create({
        "id": ref.id, "type": "group", "group_name": payload.name.strip(),
        "description": payload.description.strip(), "owner_uid": str(me["uid"]),
        "participants": sorted(member_ids), "participant_profiles": profiles,
        "created_at": now, "updated_at": now, "last_message": "Groupe créé",
    })
    return {"group_id": ref.id, "conversation_id": ref.id, "name": payload.name.strip()}


@router.get("/groups")
async def list_chatink_groups(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_groups")
    rows = db.collection("chatink_conversations").where("participants", "array_contains", _uid(user)).limit(100).stream()
    groups = [row.to_dict() or {} for row in rows if (row.to_dict() or {}).get("type") == "group"]
    groups.sort(key=lambda item: item.get("updated_at") or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    return {"groups": groups}


@router.post("/posts/media-upload-session", status_code=201)
async def create_chatink_post_media_session(
    payload: PostMediaSession,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_post_upload")
    uid = _uid(user)
    if not _safe_media_type(payload.content_type):
        raise HTTPException(status_code=415, detail="Les publications acceptent les photos et les vidéos.")
    extensions = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov"}
    ext = extensions.get(payload.content_type.lower())
    if not ext:
        raise HTTPException(status_code=415, detail="Format non pris en charge. Utilise JPG, PNG, WebP, GIF, MP4 ou WebM.")
    origin = request.headers.get("origin") or None
    storage_path = f"chatink-media/{uid}/{uuid.uuid4().hex}.{ext}"
    try:
        bucket = _bucket()
        _ensure_bucket_cors(bucket, origin)
        url = bucket.blob(storage_path).create_resumable_upload_session(
            content_type=payload.content_type, size=payload.size, origin=origin, timeout=60,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Création de session média Chat Ink impossible.")
        raise HTTPException(status_code=503, detail="Impossible de préparer le téléversement du média.") from exc
    return {"storage_path": storage_path, "upload_url": url, "expires_in": 3600}


@router.post("/posts", status_code=201)
async def create_chatink_post(
    payload: PostCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    uid = _uid(user)
    if not payload.caption.strip() and not payload.media_paths:
        raise HTTPException(status_code=422, detail="Ajoute une légende ou un média.")
    media = []
    bucket = _bucket() if payload.media_paths else None
    for path in payload.media_paths:
        if not path.startswith(f"chatink-media/{uid}/") or not bucket.blob(path).exists():
            raise HTTPException(status_code=403, detail="Un média n’appartient pas à ton compte ou n’a pas été envoyé.")
        blob = bucket.blob(path)
        media.append({"storage_path": path, "content_type": blob.content_type or "application/octet-stream", "size": int(blob.size or 0)})
    community_id = payload.community_id
    if payload.place_id:
        place = db.collection("chatink_places").document(payload.place_id).get()
        if not place.exists:
            raise HTTPException(status_code=404, detail="Lieu introuvable.")
        place_data = place.to_dict() or {}
        if place_data.get("visibility") == "private" and place_data.get("owner_uid") != uid:
            raise HTTPException(status_code=403, detail="Ce lieu n’est pas accessible.")
    if community_id:
        community = db.collection("chatink_communities").document(community_id).get()
        if not community.exists:
            raise HTTPException(status_code=404, detail="Communauté introuvable.")
        membership = db.collection("chatink_communities").document(community_id).collection("members").document(uid).get()
        if not membership.exists:
            raise HTTPException(status_code=403, detail="Rejoins cette communauté avant de publier.")
    ref = db.collection("chatink_posts").document()
    post = {
        "id": ref.id, "author_uid": uid, "caption": payload.caption.strip(),
        "media": media, "visibility": payload.visibility, "community_id": community_id,
        "place_id": payload.place_id, "category": payload.category,
        "content_rating": payload.content_rating,
        "created_at": _now(), "updated_at": _now(),
    }
    ref.set(post)
    return {"post": _post_view(db, ref.get(), uid)}


@router.get("/posts/feed")
async def get_chatink_feed(
    request: Request,
    limit: int = 30,
    category: str | None = None,
    feed: str = "for_you",
    cursor: str | None = None,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    uid = _uid(user)
    if feed not in {"for_you", "following"}:
        raise HTTPException(status_code=422, detail="Type de fil invalide.")
    page_size = max(1, min(limit, 60))
    posts_ref = db.collection("chatink_posts")
    query = posts_ref.order_by("created_at", direction="DESCENDING")
    if cursor:
        if len(cursor) > 128:
            raise HTTPException(status_code=422, detail="Curseur de pagination invalide.")
        cursor_snapshot = posts_ref.document(cursor).get()
        if not cursor_snapshot.exists:
            raise HTTPException(status_code=400, detail="Curseur de pagination expiré. Actualise le fil.")
        query = query.start_after(cursor_snapshot)

    # On parcourt un lot borné, puis on applique les règles d'accès avant de
    # construire la page. La pagination repart du dernier élément livré, ou du
    # dernier document parcouru si le lot ne contient pas assez de publications visibles.
    scanned_rows = list(query.limit(300).stream())
    viewer_settings = db.collection("chatink_settings").document(uid).get().to_dict() or {}
    following_rows = db.collection("chatink_profiles").document(uid).collection("following").limit(500).stream()
    following = {row.id for row in following_rows}
    visible_rows = []
    for row in scanned_rows:
        post = row.to_dict() or {}
        if category and category != "all" and str(post.get("category") or "all") != category:
            continue
        author_uid = str(post.get("author_uid") or "")
        if feed == "following":
            in_feed = author_uid == uid or author_uid in following
        else:
            in_feed = post.get("visibility", "public") == "public" or author_uid == uid or author_uid in following
        if in_feed and _post_visible_to(db, post, uid, viewer_settings):
            visible_rows.append(row)

    page_rows = visible_rows[:page_size]
    if len(visible_rows) > page_size:
        next_cursor = page_rows[-1].id
        has_more = True
    elif len(scanned_rows) == 300:
        next_cursor = scanned_rows[-1].id
        has_more = True
    else:
        next_cursor = None
        has_more = False

    return {
        "posts": [_post_view(db, row, uid) for row in page_rows],
        "next_cursor": next_cursor,
        "has_more": has_more,
    }


@router.get("/users/{username}/posts")
async def get_chatink_user_posts(
    username: str,
    request: Request,
    limit: int = 30,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    uid = _uid(user)
    target = _profile_by_username(db, username)
    author_uid = str(target.get("uid") or "")
    if target.get("visibility") == "private" and author_uid != uid and not _is_following(db, uid, author_uid):
        raise HTTPException(status_code=403, detail="Suis ce membre pour voir ses publications.")
    rows = db.collection("chatink_posts").where("author_uid", "==", author_uid).limit(100).stream()
    rows = list(rows)
    rows.sort(key=lambda row: (row.to_dict() or {}).get("created_at") or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    visible_rows = [row for row in rows if _post_visible_to(db, row.to_dict() or {}, uid)]
    return {"posts": [_post_view(db, row, uid) for row in visible_rows[:max(1, min(limit, 60))]]}


@router.post("/posts/{post_id}/likes")
async def like_chatink_post(
    post_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    ref = db.collection("chatink_posts").document(post_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Publication introuvable.")
    if not _post_visible_to(db, snap.to_dict() or {}, _uid(user)):
        raise HTTPException(status_code=403, detail="Tu ne peux pas voir cette publication.")
    ref.collection("likes").document(_uid(user)).set({"uid": _uid(user), "created_at": _now()}, merge=True)
    return {"liked": True, "likes_count": _count_subcollection(ref, "likes")}


@router.delete("/posts/{post_id}/likes")
async def unlike_chatink_post(
    post_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    ref = db.collection("chatink_posts").document(post_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Publication introuvable.")
    if not _post_visible_to(db, snap.to_dict() or {}, _uid(user)):
        raise HTTPException(status_code=403, detail="Tu ne peux pas voir cette publication.")
    ref.collection("likes").document(_uid(user)).delete()
    return {"liked": False, "likes_count": _count_subcollection(ref, "likes")}


@router.get("/posts/{post_id}/comments")
async def list_chatink_post_comments(
    post_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    ref = db.collection("chatink_posts").document(post_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Publication introuvable.")
    if not _post_visible_to(db, snap.to_dict() or {}, _uid(user)):
        raise HTTPException(status_code=403, detail="Tu ne peux pas voir cette publication.")
    rows = list(ref.collection("comments").order_by("created_at", direction="DESCENDING").limit(100).stream())
    rows.reverse()  # afficher chronologiquement les 100 commentaires les plus récents
    result = []
    for row in rows:
        item = row.to_dict() or {}
        profile_doc = db.collection("chatink_profiles").document(str(item.get("uid") or "")).get()
        profile = profile_doc.to_dict() or {}
        result.append({"id": row.id, "text": item.get("text", ""), "created_at": item.get("created_at"), "author": {"username": profile.get("username", ""), "display_name": profile.get("display_name", ""), "avatar_url": _avatar_url(profile)}})
    result.sort(key=lambda item: item.get("created_at") or datetime.min.replace(tzinfo=timezone.utc))
    return {"comments": result}


@router.post("/posts/{post_id}/comments", status_code=201)
async def create_chatink_post_comment(
    post_id: str,
    payload: CommentCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    uid = _uid(user)
    ref = db.collection("chatink_posts").document(post_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Publication introuvable.")
    if not _post_visible_to(db, snap.to_dict() or {}, uid):
        raise HTTPException(status_code=403, detail="Tu ne peux pas voir cette publication.")
    comment = {"uid": uid, "text": payload.text.strip(), "created_at": _now()}
    doc = ref.collection("comments").document()
    doc.set(comment)
    return {"comment": {"id": doc.id, **comment}}


@router.post("/communities", status_code=201)
async def create_chatink_community(
    payload: CommunityCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_communities")
    uid = _uid(user)
    ref = db.collection("chatink_communities").document()
    now = _now()
    ref.set({"id": ref.id, "name": payload.name.strip(), "description": payload.description.strip(), "visibility": payload.visibility, "owner_uid": uid, "created_at": now, "member_count": 1})
    ref.collection("members").document(uid).set({"uid": uid, "role": "owner", "joined_at": now})
    return {"community": {"id": ref.id, "name": payload.name.strip(), "description": payload.description.strip(), "visibility": payload.visibility, "member_count": 1, "is_member": True}}


@router.get("/communities")
async def list_chatink_communities(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_communities")
    uid = _uid(user)
    rows = db.collection("chatink_communities").limit(100).stream()
    communities = []
    for row in rows:
        item = row.to_dict() or {}
        private = item.get("visibility") == "private"
        member = row.reference.collection("members").document(uid).get().exists
        if not private or member or item.get("owner_uid") == uid:
            communities.append({"id": row.id, "name": item.get("name", ""), "description": item.get("description", ""), "visibility": item.get("visibility", "public"), "member_count": int(item.get("member_count", 0)), "is_member": member or item.get("owner_uid") == uid})
    return {"communities": communities}


@router.post("/communities/{community_id}/join")
async def join_chatink_community(
    community_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_communities")
    uid = _uid(user)
    ref = db.collection("chatink_communities").document(community_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Communauté introuvable.")
    data = snap.to_dict() or {}
    member = ref.collection("members").document(uid)
    if data.get("visibility") == "private" and not member.get().exists:
        # Les communautés privées sont volontairement sur invitation seulement.
        raise HTTPException(status_code=403, detail="Cette communauté est privée et nécessite une invitation.")
    try:
        member.create({"uid": uid, "role": "member", "joined_at": _now()})
        ref.update({"member_count": int(data.get("member_count", 0)) + 1})
    except AlreadyExists:
        pass
    return {"joined": True}


@router.delete("/communities/{community_id}/join")
async def leave_chatink_community(
    community_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_communities")
    uid = _uid(user)
    ref = db.collection("chatink_communities").document(community_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Communauté introuvable.")
    data = snap.to_dict() or {}
    if data.get("owner_uid") == uid:
        raise HTTPException(status_code=409, detail="Le propriétaire doit transférer ou supprimer la communauté avant de la quitter.")
    member = ref.collection("members").document(uid)
    if member.get().exists:
        member.delete()
        ref.update({"member_count": max(0, int(data.get("member_count", 0)) - 1)})
    return {"joined": False}


@router.get("/communities/{community_id}/posts")
async def get_chatink_community_posts(
    community_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_posts")
    uid = _uid(user)
    ref = db.collection("chatink_communities").document(community_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Communauté introuvable.")
    data = snap.to_dict() or {}
    member = ref.collection("members").document(uid).get().exists
    if data.get("visibility") == "private" and not member:
        raise HTTPException(status_code=403, detail="Cette communauté est privée.")
    rows = db.collection("chatink_posts").where("community_id", "==", community_id).limit(100).stream()
    rows = [row for row in rows if _post_visible_to(db, row.to_dict() or {}, uid)]
    rows.sort(key=lambda row: (row.to_dict() or {}).get("created_at") or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    return {"posts": [_post_view(db, row, uid) for row in rows[:60]]}


@router.post("/calls", status_code=201)
async def create_chatink_call(
    payload: CallCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_calls")
    uid = _uid(user)
    _, conversation = _conversation_ref(db, payload.conversation_id, uid)
    call_ref = db.collection("chatink_calls").document()
    now = _now()
    call_ref.set({"id": call_ref.id, "conversation_id": payload.conversation_id, "participants": conversation.get("participants", []), "caller_uid": uid, "mode": payload.mode, "state": "ringing", "created_at": now, "updated_at": now})
    call_ref.collection("signals").document().set({"from_uid": uid, "kind": "ringing", "payload": {}, "created_at": now})
    return {"call": {"id": call_ref.id, "mode": payload.mode, "state": "ringing"}}


@router.get("/calls/active")
async def list_chatink_active_calls(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_calls")
    uid = _uid(user)
    rows = db.collection("chatink_calls").where("participants", "array_contains", uid).limit(50).stream()
    active = []
    cutoff = _now() - timedelta(minutes=3)
    for row in rows:
        item = row.to_dict() or {}
        if item.get("state") in {"ringing", "accepted"} and item.get("created_at") and item["created_at"] >= cutoff:
            active.append(item)
    return {"calls": active}


@router.post("/calls/{call_id}/signals", status_code=201)
async def create_chatink_call_signal(
    call_id: str,
    payload: CallSignalCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_calls")
    uid = _uid(user)
    ref = db.collection("chatink_calls").document(call_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Appel introuvable.")
    call = snap.to_dict() or {}
    if uid not in (call.get("participants") or []):
        raise HTTPException(status_code=403, detail="Tu ne participes pas à cet appel.")
    if call.get("state") not in {"ringing", "accepted"}:
        raise HTTPException(status_code=409, detail="Cet appel est terminé.")
    if len(str(payload.payload)) > 100_000:
        raise HTTPException(status_code=413, detail="Signal trop volumineux.")
    ref.collection("signals").document().set({"from_uid": uid, "kind": payload.kind, "payload": payload.payload, "created_at": _now()})
    if payload.kind in {"accepted", "rejected", "ended"}:
        ref.update({"state": payload.kind, "updated_at": _now()})
    return {"sent": True}


@router.get("/calls/{call_id}/signals")
async def get_chatink_call_signals(
    call_id: str,
    request: Request,
    after: float = 0,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_calls")
    uid = _uid(user)
    ref = db.collection("chatink_calls").document(call_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Appel introuvable.")
    call = snap.to_dict() or {}
    if uid not in (call.get("participants") or []):
        raise HTTPException(status_code=403, detail="Tu ne participes pas à cet appel.")
    rows = list(ref.collection("signals").order_by("created_at", direction="DESCENDING").limit(100).stream())
    result = []
    for row in rows:
        item = row.to_dict() or {}
        created = item.get("created_at")
        stamp = created.timestamp() if hasattr(created, "timestamp") else 0
        if stamp > after and item.get("from_uid") != uid:
            result.append({"id": row.id, "from_uid": item.get("from_uid"), "kind": item.get("kind"), "payload": item.get("payload") or {}, "created_at": stamp})
    result.sort(key=lambda item: item["created_at"])
    return {"signals": result, "state": call.get("state", "ringing")}


@router.post("/calls/{call_id}/state")
async def update_chatink_call_state(
    call_id: str,
    payload: CallStateUpdate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_calls")
    uid = _uid(user)
    ref = db.collection("chatink_calls").document(call_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Appel introuvable.")
    call = snap.to_dict() or {}
    if uid not in (call.get("participants") or []):
        raise HTTPException(status_code=403, detail="Tu ne participes pas à cet appel.")
    if call.get("state") not in {"ringing", "accepted"}:
        raise HTTPException(status_code=409, detail="Cet appel est déjà terminé.")
    ref.update({"state": payload.state, "updated_at": _now()})
    ref.collection("signals").document().set({"from_uid": uid, "kind": payload.state, "payload": {}, "created_at": _now()})
    return {"state": payload.state}


# Préférences persistées dans le même Firestore que Llink/Chat Ink.
_SETTINGS_DEFAULTS = {
    "lang": "fr", "country": 1, "theme": "dark", "notif": "all",
    "priv": "all", "online": True, "voice": "no", "loc": "sel",
    "flt": "std", "blocked": [], "alert": True,
}


@router.get("/settings")
async def get_chatink_settings(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_settings")
    ref = db.collection("chatink_settings").document(_uid(user))
    snap = ref.get()
    saved = snap.to_dict() or {}
    return {"settings": {**_SETTINGS_DEFAULTS, **saved}, "configured": snap.exists}


@router.put("/settings")
async def update_chatink_settings(
    payload: ChatInkSettingsUpdate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_settings")
    changes = payload.model_dump(exclude_unset=True)
    if "blocked" in changes:
        changes["blocked"] = sorted({str(x).strip().lower() for x in changes["blocked"] if str(x).strip()})[:300]
    ref = db.collection("chatink_settings").document(_uid(user))
    ref.set({**changes, "updated_at": _now()}, merge=True)
    if "online" in changes:
        profile = _ensure_profile(db, user)
        online = bool(changes["online"])
        db.collection("chatink_profiles").document(_uid(user)).set({
            "show_online": online,
            "online_until": _now() + timedelta(seconds=90) if online else _now(),
        }, merge=True)
    current = ref.get().to_dict() or {}
    return {"settings": {**_SETTINGS_DEFAULTS, **current}}


@router.post("/presence/ping")
async def ping_chatink_presence(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_settings")
    uid = _uid(user)
    settings = db.collection("chatink_settings").document(uid).get().to_dict() or {}
    enabled = bool(settings.get("online", _SETTINGS_DEFAULTS["online"]))
    now = _now()
    db.collection("chatink_profiles").document(uid).set({
        "show_online": enabled,
        "online_until": now + timedelta(seconds=90) if enabled else now,
    }, merge=True)
    return {"online": enabled, "expires_at": (now + timedelta(seconds=90) if enabled else now)}


@router.post("/presence/offline")
async def set_chatink_presence_offline(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_settings")
    now = _now()
    db.collection("chatink_profiles").document(_uid(user)).set({
        "show_online": False, "online_until": now,
    }, merge=True)
    return {"online": False}


@router.get("/saved")
async def list_chatink_saved_posts(
    request: Request,
    limit: int = 60,
    category: str | None = None,
    cursor: str | None = None,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_saved")
    uid = _uid(user)
    saved_ref = db.collection("chatink_profiles").document(uid).collection("saved_posts")
    query = saved_ref.order_by("created_at", direction="DESCENDING")
    if cursor:
        if len(cursor) > 128:
            raise HTTPException(status_code=422, detail="Curseur de pagination invalide.")
        cursor_snapshot = saved_ref.document(cursor).get()
        if not cursor_snapshot.exists:
            raise HTTPException(status_code=400, detail="Curseur de pagination expiré. Actualise les enregistrements.")
        query = query.start_after(cursor_snapshot)

    page_size = max(1, min(limit, 60))
    scanned_rows = list(query.limit(300).stream())
    viewer_settings = db.collection("chatink_settings").document(uid).get().to_dict() or {}
    posts = []
    last_delivered_cursor = None
    for saved in scanned_rows:
        row = db.collection("chatink_posts").document(saved.id).get()
        if not row.exists:
            continue
        post = row.to_dict() or {}
        if category and category != "all" and str(post.get("category") or "all") != category:
            continue
        if not _post_visible_to(db, post, uid, viewer_settings):
            continue
        posts.append(_post_view(db, row, uid))
        last_delivered_cursor = saved.id
        if len(posts) > page_size:
            break

    has_more = len(posts) > page_size or len(scanned_rows) == 300
    if len(posts) > page_size:
        posts = posts[:page_size]
        next_cursor = posts[-1]["id"] if posts else None
    elif len(scanned_rows) == 300:
        next_cursor = scanned_rows[-1].id
    else:
        next_cursor = None

    return {"posts": posts, "next_cursor": next_cursor, "has_more": has_more}


@router.post("/posts/{post_id}/save")
async def save_chatink_post(
    post_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_saved")
    uid = _uid(user)
    ref = db.collection("chatink_posts").document(post_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Publication introuvable.")
    if not _post_visible_to(db, snap.to_dict() or {}, uid):
        raise HTTPException(status_code=403, detail="Tu ne peux pas enregistrer cette publication.")
    db.collection("chatink_profiles").document(uid).collection("saved_posts").document(post_id).set({"post_id": post_id, "created_at": _now()}, merge=True)
    return {"saved": True}


@router.delete("/posts/{post_id}/save")
async def unsave_chatink_post(
    post_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_saved")
    db.collection("chatink_profiles").document(_uid(user)).collection("saved_posts").document(post_id).delete()
    return {"saved": False}


@router.post("/places", status_code=201)
async def save_chatink_place(
    payload: PlaceCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_places")
    uid = _uid(user)
    existing = None
    if payload.external_id:
        rows = db.collection("chatink_places").where("external_id", "==", payload.external_id).limit(1).stream()
        existing = next(iter(rows), None)
    ref = existing.reference if existing is not None else db.collection("chatink_places").document()
    current = (existing.to_dict() or {}) if existing is not None else {}
    data = {
        **current,
        "id": ref.id, "name": payload.name.strip(), "address": payload.address.strip(),
        "category": payload.category.strip(), "city": payload.city.strip(),
        "country": payload.country.strip(), "latitude": float(payload.latitude),
        "longitude": float(payload.longitude), "external_id": payload.external_id.strip(),
        "description": payload.description.strip(), "owner_uid": current.get("owner_uid") or uid,
        "visibility": "public", "updated_at": _now(), "created_at": current.get("created_at") or _now(),
    }
    ref.set(data, merge=True)
    db.collection("chatink_profiles").document(uid).collection("saved_places").document(ref.id).set({"place_id": ref.id, "created_at": _now()}, merge=True)
    return {"place": {k: data[k] for k in ("id", "name", "address", "category", "city", "country", "latitude", "longitude", "external_id", "description")}}


@router.get("/places")
async def list_chatink_places(
    request: Request,
    limit: int = 80,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_places")
    uid = _uid(user)
    rows = list(db.collection("chatink_places").limit(max(1, min(limit, 150))).stream())
    result = []
    for row in rows:
        item = row.to_dict() or {}
        if item.get("visibility") == "private" and item.get("owner_uid") != uid:
            continue
        result.append({
            "id": row.id, "name": item.get("name", ""), "address": item.get("address", ""),
            "category": item.get("category", ""), "city": item.get("city", ""),
            "country": item.get("country", ""), "latitude": item.get("latitude"),
            "longitude": item.get("longitude"), "external_id": item.get("external_id", ""),
            "description": item.get("description", ""),
            "memories_count": sum(1 for _ in db.collection("chatink_posts").where("place_id", "==", row.id).limit(500).stream()),
            "saved_by_me": db.collection("chatink_profiles").document(uid).collection("saved_places").document(row.id).get().exists,
        })
    result.sort(key=lambda item: item["name"].lower())
    return {"places": result}


@router.get("/places/{place_id}/posts")
async def get_chatink_place_posts(
    place_id: str,
    request: Request,
    limit: int = 60,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_memories")
    uid = _uid(user)
    place = db.collection("chatink_places").document(place_id).get()
    if not place.exists:
        raise HTTPException(status_code=404, detail="Lieu introuvable.")
    rows = list(db.collection("chatink_posts").where("place_id", "==", place_id).limit(150).stream())
    rows = [row for row in rows if _post_visible_to(db, row.to_dict() or {}, uid)]
    rows.sort(key=lambda row: (row.to_dict() or {}).get("created_at") or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    return {"posts": [_post_view(db, row, uid) for row in rows[:max(1, min(limit, 100))]]}


@router.post("/places/{place_id}/save")
async def save_chatink_place_to_profile(
    place_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_places")
    if not db.collection("chatink_places").document(place_id).get().exists:
        raise HTTPException(status_code=404, detail="Lieu introuvable.")
    db.collection("chatink_profiles").document(_uid(user)).collection("saved_places").document(place_id).set({"place_id": place_id, "created_at": _now()}, merge=True)
    return {"saved": True}


@router.delete("/places/{place_id}/save")
async def remove_chatink_saved_place(
    place_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_places")
    db.collection("chatink_profiles").document(_uid(user)).collection("saved_places").document(place_id).delete()
    return {"saved": False}


@router.post("/users/{username}/endorsements")
async def endorse_chatink_user(
    username: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_endorse")
    uid = _uid(user)
    target = _profile_by_username(db, username)
    target_uid = str(target.get("uid") or "")
    if not target_uid or target_uid == uid:
        raise HTTPException(status_code=422, detail="Recommandation invalide.")
    ref = db.collection("chatink_profiles").document(target_uid).collection("endorsements").document(uid)
    ref.set({"uid": uid, "created_at": _now()}, merge=True)
    return {"endorsed": True, "count": sum(1 for _ in db.collection("chatink_profiles").document(target_uid).collection("endorsements").limit(500).stream())}


@router.post("/reports", status_code=201)
async def create_chatink_report(
    payload: ContentReportCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_reports")
    ref = db.collection("chatink_reports").document()
    ref.set({
        "id": ref.id, "reporter_uid": _uid(user), "target_type": payload.target_type,
        "target_id": payload.target_id.strip(), "reason": payload.reason.strip(),
        "details": payload.details.strip(), "status": "received", "created_at": _now(),
    })
    return {"report_id": ref.id, "status": "received"}


@router.post("/account/deletion-request", status_code=201)
async def request_chatink_account_deletion(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_settings")
    ref = db.collection("chatink_account_deletion_requests").document(_uid(user))
    ref.set({"uid": _uid(user), "status": "requested", "created_at": _now()}, merge=True)
    return {"status": "requested", "message": "Demande de suppression enregistrée. Le compte est conservé jusqu’à validation sécurisée."}
