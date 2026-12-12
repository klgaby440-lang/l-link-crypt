"""ChatInk: conversations privées, profils publics et relais de pièces jointes temporaires.

Les messages et métadonnées restent dans Firestore. Les fichiers eux-mêmes sont
déposés dans Firebase Storage/GCS, puis effacés dès l'accusé de réception du
destinataire. Les envois abandonnés sont purgés après 24 heures.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
import time
import uuid
import jwt
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import firebase_admin
from firebase_admin import storage
from google.api_core.exceptions import AlreadyExists

from llink_api.config import get_settings
from llink_api.database import get_db
from llink_api.security import require_authenticated_user
from llink_api.services.security_limits import enforce_endpoint_quota

logger = logging.getLogger(__name__)
_bucket_policies_ready = False
router = APIRouter(prefix="/api/chatink", tags=["ChatInk"])

USERNAME_RE = re.compile(r"^[a-z0-9_\.]{3,30}$")
ALLOWED_MIME_PREFIXES = ("image/", "application/", "text/", "audio/", "video/")
MAX_OBJECT_BYTES = 5_000_000_000_000  # limite GCS d'objet (5 To), pas une limite applicative basse
UPLOAD_TTL = timedelta(hours=24)


class StandaloneRegister(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    password: str = Field(min_length=10, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)


class StandaloneLogin(BaseModel):
    identifier: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=128)


class ProfileUpdate(BaseModel):
    username: str = Field(min_length=3, max_length=30)
    display_name: str = Field(min_length=1, max_length=80)
    bio: str = Field(default="", max_length=240)
    about: str = Field(default="", max_length=500)
    location: str = Field(default="", max_length=100)
    website: str = Field(default="", max_length=180)
    avatar_path: str | None = Field(default=None, max_length=512)
    languages: list[str] | None = Field(default=None, max_length=12)


class ProfileAvatarUploadSession(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    content_type: str = Field(min_length=9, max_length=80)
    size: int = Field(gt=0, le=5_000_000)


class ConversationCreate(BaseModel):
    username: str = Field(min_length=3, max_length=30)


class MessageCreate(BaseModel):
    text: str = Field(default="", max_length=10000)
    attachments: list[str] = Field(default_factory=list, max_length=20)


class UploadSessionCreate(BaseModel):
    conversation_id: str = Field(min_length=20, max_length=64)
    filename: str = Field(min_length=1, max_length=180)
    content_type: str = Field(min_length=3, max_length=150)
    size: int = Field(gt=0, le=MAX_OBJECT_BYTES)


def _require_db(db: Any | None):
    if db is None:
        raise HTTPException(status_code=503, detail="Le stockage ChatInk est indisponible.")
    return db


def _uid(user: dict) -> str:
    uid = str(user.get("uid") or "").strip()
    if not uid or uid == "anonymous":
        raise HTTPException(status_code=401, detail="Connectez-vous pour utiliser ChatInk.")
    return uid


def _profile_privacy(db: Any, owner_uid: str) -> str:
    settings = db.collection("chatink_settings").document(owner_uid).get().to_dict() or {}
    value = str(settings.get("priv") or "all")
    return value if value in {"all", "fol", "me"} else "all"


def _profile_is_visible(db: Any, owner_uid: str, viewer_uid: str) -> bool:
    if not owner_uid or owner_uid == viewer_uid:
        return True
    owner_ref = db.collection("chatink_profiles").document(owner_uid)
    viewer_ref = db.collection("chatink_profiles").document(viewer_uid)
    owner_profile = owner_ref.get().to_dict() or {}
    viewer_profile = viewer_ref.get().to_dict() or {}
    owner_settings = db.collection("chatink_settings").document(owner_uid).get().to_dict() or {}
    viewer_settings = db.collection("chatink_settings").document(viewer_uid).get().to_dict() or {}
    owner_username = str(owner_profile.get("username") or "").lower()
    viewer_username = str(viewer_profile.get("username") or "").lower()
    owner_blocked = {str(x).strip().lower() for x in owner_settings.get("blocked") or []}
    viewer_blocked = {str(x).strip().lower() for x in viewer_settings.get("blocked") or []}
    if (viewer_username and viewer_username in owner_blocked) or (owner_username and owner_username in viewer_blocked):
        return False
    # Followers-only profiles stay discoverable so members can follow them.
    # Their posts and DMs remain protected until the follow relationship exists.
    return str(owner_settings.get("priv") or "all") != "me"


def _safe_filename(value: str) -> str:
    value = value.replace("\\", "/").split("/")[-1].strip()
    value = re.sub(r"[^A-Za-z0-9._() -]", "_", value)
    return value[:120] or "fichier"


def _bucket():
    global _bucket_policies_ready
    settings = get_settings()
    if not settings.firebase_storage_bucket:
        raise HTTPException(
            status_code=503,
            detail="Le bucket Firebase Storage de ChatInk doit être configuré avant les transferts.",
        )
    try:
        bucket = storage.bucket(settings.firebase_storage_bucket)
        if not _bucket_policies_ready:
            bucket.reload()
            rules = list(bucket.lifecycle_rules or [])
            has_chatink_rule = any(
                rule.get("action", {}).get("type") == "Delete"
                and "chatink-temp/" in (rule.get("condition", {}).get("matchesPrefix") or [])
                for rule in rules
            )
            if not has_chatink_rule:
                rules.append({
                    "action": {"type": "Delete"},
                    "condition": {"age": 1, "matchesPrefix": ["chatink-temp/"]},
                })
                bucket.lifecycle_rules = rules
                bucket.patch()
                bucket.reload()
                rules = list(bucket.lifecycle_rules or [])
                has_chatink_rule = any(
                    rule.get("action", {}).get("type") == "Delete"
                    and "chatink-temp/" in (rule.get("condition", {}).get("matchesPrefix") or [])
                    for rule in rules
                )
            if not has_chatink_rule:
                raise RuntimeError("La règle de suppression automatique des fichiers temporaires est absente.")
            _bucket_policies_ready = True
        return bucket
    except Exception as exc:
        logger.exception("Initialisation du stockage temporaire ChatInk impossible.")
        raise HTTPException(status_code=503, detail="Le stockage de fichiers ChatInk est indisponible.") from exc


def _ensure_bucket_cors(bucket: Any, origin: str | None) -> None:
    if not origin:
        return
    try:
        bucket.reload()
        rules = list(bucket.cors or [])
        if any(origin in (rule.get("origin") or []) for rule in rules):
            return
        rules.append({
            "origin": [origin],
            "method": ["GET", "PUT", "HEAD"],
            "responseHeader": ["Content-Type", "Content-Range", "Range"],
            "maxAgeSeconds": 3600,
        })
        bucket.cors = rules
        bucket.patch()
    except Exception as exc:
        logger.exception("Impossible de configurer CORS sur le bucket ChatInk.")
        raise HTTPException(
            status_code=503,
            detail="Le bucket doit autoriser les transferts depuis l'application ChatInk avant tout envoi.",
        ) from exc


def _ensure_profile(db: Any, user: dict) -> dict:
    uid = _uid(user)
    ref = db.collection("chatink_profiles").document(uid)
    snap = ref.get()
    if snap.exists:
        profile = snap.to_dict() or {}
        if not profile.get("display_name_lower"):
            profile["display_name_lower"] = str(profile.get("display_name") or "").lower()
            ref.set({"display_name_lower": profile["display_name_lower"]}, merge=True)
        return profile
    display_name = str(user.get("full_name") or user.get("name") or user.get("email") or "Utilisateur").strip()[:80]
    suffix = hashlib.sha256(uid.encode()).hexdigest()[:8]
    base = re.sub(r"[^a-z0-9_.]", "", display_name.lower().replace(" ", "_"))[:18] or "user"
    username = f"{base}_{suffix}"
    profile = {
        "uid": uid, "username": username, "display_name": display_name,
        "display_name_lower": display_name.lower(),
        "email": str(user.get("email") or "")[:320],
        "crypt_id": str(user.get("crypt_id") or ""),
        "auth_source": str(user.get("auth_source") or "crypt"),
        "bio": "", "about": "", "location": "", "website": "", "languages": [],
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    db.collection("chatink_usernames").document(username).create({"uid": uid})
    ref.set(profile)
    return profile


def _profile_avatar_url(profile: dict) -> str | None:
    path = str(profile.get("avatar_path") or "")
    uid = str(profile.get("uid") or "")
    if (
        not uid
        or not path.startswith(f"chatink-profile/{uid}/")
        or not get_settings().firebase_storage_bucket
    ):
        return None
    try:
        return _bucket().blob(path).generate_signed_url(
            version="v4", expiration=timedelta(hours=1), method="GET"
        )
    except Exception:
        logger.info("Photo de profil indisponible pour %s.", uid)
        return None


def _public_profile(profile: dict) -> dict:
    expiry = profile.get("online_until")
    if isinstance(expiry, datetime) and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    is_online = bool(profile.get("show_online") and isinstance(expiry, datetime) and expiry > datetime.now(timezone.utc))
    return {
        "username": profile.get("username", ""),
        "display_name": profile.get("display_name", ""),
        "bio": profile.get("bio", ""),
        "about": profile.get("about", ""),
        "location": profile.get("location", ""),
        "website": profile.get("website", ""),
        "languages": profile.get("languages", []),
        "is_online": is_online,
        "avatar_url": _profile_avatar_url(profile),
    }


def _conversation_ref(db: Any, conversation_id: str, uid: str):
    ref = db.collection("chatink_conversations").document(conversation_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Conversation introuvable.")
    data = snap.to_dict() or {}
    participants = data.get("participants") or []
    if uid not in participants:
        raise HTTPException(status_code=403, detail="Vous n'êtes pas membre de cette conversation.")
    return ref, data


def _cleanup_expired(db: Any) -> None:
    """Purge opportuniste des fichiers dont le destinataire n'a jamais accusé réception."""
    try:
        bucket = _bucket()
    except HTTPException:
        return
    now = datetime.now(timezone.utc)
    try:
        expired = db.collection("chatink_temp_attachments").where("expires_at", "<=", now).limit(50).stream()
        for item in expired:
            info = item.to_dict() or {}
            path = str(info.get("storage_path") or "")
            if path.startswith("chatink-temp/"):
                try:
                    bucket.blob(path).delete()
                except Exception:
                    logger.info("Fichier temporaire déjà absent ou non supprimé : %s", item.id)
            message_id = str(info.get("message_id") or "")
            conversation_id = str(info.get("conversation_id") or "")
            if message_id and conversation_id:
                try:
                    message_ref = db.collection("chatink_conversations").document(conversation_id).collection("messages").document(message_id)
                    message_snap = message_ref.get()
                    if message_snap.exists:
                        message_data = message_snap.to_dict() or {}
                        attachments = []
                        for attachment in message_data.get("attachments") or []:
                            current = dict(attachment)
                            if current.get("id") == item.id:
                                current["deleted"] = True
                                current["expired_at"] = now
                            attachments.append(current)
                        message_ref.update({"attachments": attachments})
                except Exception:
                    logger.exception("Impossible de marquer une pièce jointe expirée dans le message.")
            item.reference.delete()
    except Exception:
        logger.exception("Nettoyage des pièces jointes ChatInk impossible.")


def _standalone_password_hash(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=64).hex()


def _standalone_token(uid: str, email: str, display_name: str) -> str:
    secret = get_settings().chatink_auth_secret
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="Les comptes indépendants ChatInk ne sont pas configurés.")
    now = int(time.time())
    claims = {
        "iss": "chatink-auth", "aud": "llink-api",
        "sub": uid, "uid": uid, "email": email, "full_name": display_name,
        "scope": "chatink:local", "iat": now, "nbf": now,
        "exp": now + 30 * 24 * 60 * 60, "jti": secrets.token_urlsafe(24),
    }
    return jwt.encode(claims, secret, algorithm="HS256")


@router.post("/auth/register", status_code=201)
async def register_standalone_chatink(
    payload: StandaloneRegister,
    request: Request,
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user={"uid": "anonymous"}, db=db, scope="chatink_register")
    email = payload.email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise HTTPException(status_code=422, detail="Adresse e-mail invalide.")
    email_key = hashlib.sha256(email.encode("utf-8")).hexdigest()
    uid = "chatink_local_" + uuid.uuid4().hex
    salt = secrets.token_bytes(16)
    password_hash = _standalone_password_hash(payload.password, salt)
    index_ref = db.collection("chatink_email_index").document(email_key)
    try:
        index_ref.create({"uid": uid, "email": email, "created_at": datetime.now(timezone.utc)})
    except AlreadyExists:
        raise HTTPException(status_code=409, detail="Un compte ChatInk utilise déjà cette adresse e-mail.") from None
    try:
        db.collection("chatink_accounts").document(uid).create({
            "uid": uid, "email": email,
            "display_name": payload.display_name.strip(),
            "password_salt": salt.hex(), "password_hash": password_hash,
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        })
    except Exception:
        index_ref.delete()
        logger.exception("Création d'un compte indépendant ChatInk impossible.")
        raise HTTPException(status_code=503, detail="Impossible de créer le compte ChatInk.") from None
    token = _standalone_token(uid, email, payload.display_name.strip())
    return {
        "access_token": token, "token_type": "bearer",
        "user": {"uid": uid, "email": email, "full_name": payload.display_name.strip()},
    }


@router.post("/auth/login")
async def login_standalone_chatink(
    payload: StandaloneLogin,
    request: Request,
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user={"uid": "anonymous"}, db=db, scope="chatink_login")
    identifier = payload.identifier.strip().lower()
    email = identifier
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", identifier):
        username_ref = db.collection("chatink_usernames").document(identifier)
        username_doc = username_ref.get()
        if not username_doc.exists:
            raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect.")
        target_uid = str((username_doc.to_dict() or {}).get("uid") or "")
        account_doc = db.collection("chatink_accounts").document(target_uid).get()
        if not account_doc.exists:
            raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect.")
        account = account_doc.to_dict() or {}
        email = str(account.get("email") or "")
    else:
        email_key = hashlib.sha256(email.encode("utf-8")).hexdigest()
        index_doc = db.collection("chatink_email_index").document(email_key).get()
        if not index_doc.exists:
            raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect.")
        target_uid = str((index_doc.to_dict() or {}).get("uid") or "")
        account_doc = db.collection("chatink_accounts").document(target_uid).get()
        if not account_doc.exists:
            raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect.")
        account = account_doc.to_dict() or {}
    try:
        salt = bytes.fromhex(str(account.get("password_salt") or ""))
        expected = str(account.get("password_hash") or "")
        actual = _standalone_password_hash(payload.password, salt)
        valid = bool(expected) and hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        valid = False
    if not valid:
        raise HTTPException(status_code=401, detail="Identifiant ou mot de passe incorrect.")
    display_name = str(account.get("display_name") or "Utilisateur")
    token = _standalone_token(str(account["uid"]), email, display_name)
    return {
        "access_token": token, "token_type": "bearer",
        "user": {"uid": str(account["uid"]), "email": email, "full_name": display_name},
    }


@router.get("/profile")
async def get_chatink_profile(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_profile")
    profile = _ensure_profile(db, user)
    uid = _uid(user)
    profile_ref = db.collection("chatink_profiles").document(uid)
    profile.update({
        "followers_count": sum(1 for _ in profile_ref.collection("followers").limit(500).stream()),
        "following_count": sum(1 for _ in profile_ref.collection("following").limit(500).stream()),
        "posts_count": sum(1 for _ in db.collection("chatink_posts").where("author_uid", "==", uid).limit(500).stream()),
    })
    return {"profile": {**profile, "avatar_url": _profile_avatar_url(profile)}}


@router.post("/profile/avatar-upload-session", status_code=201)
async def create_chatink_profile_avatar_session(
    payload: ProfileAvatarUploadSession,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_upload")
    uid = _uid(user)
    content_type = payload.content_type.lower().strip()
    extensions = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
    if content_type not in extensions:
        raise HTTPException(status_code=415, detail="Utilisez une photo JPG, PNG ou WebP.")
    origin = request.headers.get("origin") or None
    storage_path = f"chatink-profile/{uid}/{uuid.uuid4().hex}.{extensions[content_type]}"
    try:
        bucket = _bucket()
        _ensure_bucket_cors(bucket, origin)
        upload_url = bucket.blob(storage_path).create_resumable_upload_session(
            content_type=content_type, size=payload.size, origin=origin, timeout=60,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Création de la session photo de profil ChatInk impossible.")
        raise HTTPException(status_code=503, detail="Impossible de préparer l’envoi de la photo.") from exc
    return {
        "storage_path": storage_path,
        "upload_url": upload_url,
        "expires_in": 3600,
    }


@router.put("/profile")
async def update_chatink_profile(
    payload: ProfileUpdate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_profile")
    uid = _uid(user)
    username = payload.username.strip().lower()
    if not USERNAME_RE.fullmatch(username):
        raise HTTPException(status_code=422, detail="Le nom doit contenir 3 à 30 caractères (lettres, chiffres, _ ou .).")
    profile_ref = db.collection("chatink_profiles").document(uid)
    current = _ensure_profile(db, user)
    old_username = str(current.get("username") or "")
    if username != old_username:
        username_ref = db.collection("chatink_usernames").document(username)
        try:
            username_ref.create({"uid": uid})
        except AlreadyExists:
            raise HTTPException(status_code=409, detail="Ce nom d'utilisateur est déjà utilisé.") from None
        if old_username:
            old_ref = db.collection("chatink_usernames").document(old_username)
            old_doc = old_ref.get()
            if old_doc.exists and (old_doc.to_dict() or {}).get("uid") == uid:
                old_ref.delete()
    website = payload.website.strip()
    if website and not website.startswith(("https://", "http://")):
        raise HTTPException(status_code=422, detail="Le site web doit commencer par https:// ou http://.")
    old_avatar = str(current.get("avatar_path") or "")
    avatar_path = old_avatar
    if payload.avatar_path is not None:
        avatar_path = payload.avatar_path.strip()
        expected_prefix = f"chatink-profile/{uid}/"
        if not avatar_path.startswith(expected_prefix):
            raise HTTPException(status_code=403, detail="Cette photo n’appartient pas à votre compte.")
        try:
            if not _bucket().blob(avatar_path).exists():
                raise HTTPException(status_code=409, detail="La photo n’a pas encore été téléversée.")
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Vérification de la photo de profil impossible.")
            raise HTTPException(status_code=503, detail="Impossible de vérifier la photo de profil.") from exc
    profile = {
        **current,
        "uid": uid,
        "username": username,
        "display_name": payload.display_name.strip(),
        "display_name_lower": payload.display_name.strip().lower(),
        "bio": payload.bio.strip(),
        "about": payload.about.strip(),
        "location": payload.location.strip(),
        "website": website,
        "avatar_path": avatar_path,
        "languages": ([str(x).strip()[:40] for x in payload.languages if str(x).strip()][:12] if payload.languages is not None else current.get("languages", [])),
        "email": str(user.get("email") or current.get("email") or "")[:320],
        "crypt_id": str(user.get("crypt_id") or current.get("crypt_id") or ""),
        "auth_source": str(user.get("auth_source") or current.get("auth_source") or "firebase"),
        "updated_at": datetime.now(timezone.utc),
    }
    profile_ref.set(profile, merge=True)
    if old_avatar and old_avatar != avatar_path and old_avatar.startswith(f"chatink-profile/{uid}/"):
        try:
            _bucket().blob(old_avatar).delete()
        except Exception:
            logger.exception("Ancienne photo de profil non supprimée après remplacement.")
    return {"profile": {**profile, "avatar_url": _profile_avatar_url(profile)}}


@router.get("/users/{username}")
async def get_public_chatink_profile(
    username: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_search")
    key = username.strip().lower()
    if not USERNAME_RE.fullmatch(key):
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    username_doc = db.collection("chatink_usernames").document(key).get()
    if not username_doc.exists:
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    uid = str((username_doc.to_dict() or {}).get("uid") or "")
    profile_doc = db.collection("chatink_profiles").document(uid).get()
    if not profile_doc.exists:
        raise HTTPException(status_code=404, detail="Profil introuvable.")
    profile = profile_doc.to_dict() or {}
    viewer_uid = _uid(user)
    if not _profile_is_visible(db, uid, viewer_uid):
        raise HTTPException(status_code=403, detail="Ce profil est privé. Abonne-toi pour y accéder.")
    public = _public_profile(profile)
    target_ref = db.collection("chatink_profiles").document(uid)
    public.update({
        "followers_count": sum(1 for _ in target_ref.collection("followers").limit(500).stream()),
        "following_count": sum(1 for _ in target_ref.collection("following").limit(500).stream()),
        "posts_count": sum(1 for _ in db.collection("chatink_posts").where("author_uid", "==", uid).limit(500).stream()),
        "is_following": viewer_uid != uid and db.collection("chatink_profiles").document(viewer_uid).collection("following").document(uid).get().exists,
        "is_self": viewer_uid == uid,
    })
    return {"profile": public}


@router.get("/users")
async def search_chatink_users(
    q: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_search")
    query = q.strip().lower()
    if not 2 <= len(query) <= 30:
        raise HTTPException(status_code=422, detail="Saisissez au moins deux caractères.")
    matches: dict[str, dict] = {}
    username_rows = db.collection("chatink_profiles").where(
        "username", ">=", query
    ).where("username", "<=", query + "\uf8ff").limit(20).stream()
    for row in username_rows:
        item = row.to_dict() or {}
        if item.get("uid") != user["uid"] and _profile_is_visible(db, str(item.get("uid") or row.id), str(user["uid"])):
            matches[str(item.get("uid") or row.id)] = item
    name_rows = db.collection("chatink_profiles").where(
        "display_name_lower", ">=", query
    ).where("display_name_lower", "<=", query + "\uf8ff").limit(20).stream()
    for row in name_rows:
        item = row.to_dict() or {}
        if item.get("uid") != user["uid"] and _profile_is_visible(db, str(item.get("uid") or row.id), str(user["uid"])):
            matches[str(item.get("uid") or row.id)] = item
    results = [_public_profile(item) for item in matches.values()][:20]
    return {"users": results}


@router.post("/conversations", status_code=201)
async def create_chatink_conversation(
    payload: ConversationCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_conversation")
    me = _ensure_profile(db, user)
    username = payload.username.strip().lower()
    target_id_doc = db.collection("chatink_usernames").document(username).get()
    if not target_id_doc.exists:
        raise HTTPException(status_code=404, detail="Aucun compte ChatInk ne correspond à ce nom.")
    target_uid = str((target_id_doc.to_dict() or {}).get("uid") or "")
    if not target_uid or target_uid == user["uid"]:
        raise HTTPException(status_code=422, detail="Choisissez un autre utilisateur.")
    viewer_uid = str(user["uid"])
    if not _profile_is_visible(db, target_uid, viewer_uid):
        raise HTTPException(status_code=403, detail="Ce membre n’accepte pas les messages de ce compte.")
    if _profile_privacy(db, target_uid) == "fol" and not db.collection("chatink_profiles").document(target_uid).collection("followers").document(viewer_uid).get().exists:
        raise HTTPException(status_code=403, detail="Abonne-toi à ce membre avant de lui envoyer un message.")
    participants = sorted([str(user["uid"]), target_uid])
    conv_id = hashlib.sha256("|".join(participants).encode()).hexdigest()
    ref = db.collection("chatink_conversations").document(conv_id)
    snap = ref.get()
    if not snap.exists:
        other = db.collection("chatink_profiles").document(target_uid).get().to_dict() or {}
        ref.create({
            "id": conv_id, "participants": participants,
            "participant_profiles": {
                str(me.get("uid")): {"username": me.get("username"), "display_name": me.get("display_name")},
                target_uid: {"username": other.get("username"), "display_name": other.get("display_name")},
            },
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
            "last_message": "",
        })
    return {"conversation_id": conv_id}


@router.get("/conversations")
async def list_chatink_conversations(
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_conversation")
    rows = db.collection("chatink_conversations").where("participants", "array_contains", user["uid"]).limit(100).stream()
    items = [row.to_dict() or {} for row in rows]
    items.sort(key=lambda x: x.get("updated_at") or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    return {"conversations": items}


@router.post("/attachments/upload-session", status_code=201)
async def create_chatink_upload_session(
    payload: UploadSessionCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_upload")
    _cleanup_expired(db)
    uid = _uid(user)
    _conversation_ref(db, payload.conversation_id, uid)
    if payload.content_type.lower() != "application/octet-stream" and not payload.content_type.lower().startswith(ALLOWED_MIME_PREFIXES):
        raise HTTPException(status_code=415, detail="Type de fichier non pris en charge.")
    origin = request.headers.get("origin") or None
    attachment_id = str(uuid.uuid4())
    safe_name = _safe_filename(payload.filename)
    storage_path = f"chatink-temp/{payload.conversation_id}/{uid}/{attachment_id}_{safe_name}"
    expires = datetime.now(timezone.utc) + UPLOAD_TTL
    try:
        bucket = _bucket()
        _ensure_bucket_cors(bucket, origin)
        blob = bucket.blob(storage_path)
        upload_url = blob.create_resumable_upload_session(
            content_type=payload.content_type,
            size=payload.size,
            origin=origin,
            timeout=60,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Création d'une session d'upload ChatInk impossible.")
        raise HTTPException(status_code=503, detail="Impossible de préparer le transfert du fichier.") from exc
    db.collection("chatink_temp_attachments").document(attachment_id).set({
        "uid": uid, "conversation_id": payload.conversation_id,
        "storage_path": storage_path, "filename": safe_name,
        "content_type": payload.content_type, "size": payload.size,
        "expires_at": expires, "created_at": datetime.now(timezone.utc),
        "delivered": False,
    })
    return {
        "attachment_id": attachment_id, "storage_path": storage_path,
        "upload_url": upload_url, "expires_at": expires.isoformat(),
        "chunk_size": 8 * 1024 * 1024,
    }


@router.post("/conversations/{conversation_id}/messages", status_code=201)
async def create_chatink_message(
    conversation_id: str,
    payload: MessageCreate,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_send")
    conv_ref, conv = _conversation_ref(db, conversation_id, _uid(user))
    text = payload.text.strip()
    if not text and not payload.attachments:
        raise HTTPException(status_code=422, detail="Écrivez un message ou joignez un fichier.")
    attachments = []
    bucket = _bucket() if payload.attachments else None
    for attachment_id in payload.attachments:
        attachment_ref = db.collection("chatink_temp_attachments").document(attachment_id)
        attachment_doc = attachment_ref.get()
        if not attachment_doc.exists:
            raise HTTPException(status_code=404, detail="Une pièce jointe temporaire est introuvable.")
        info = attachment_doc.to_dict() or {}
        if info.get("uid") != user["uid"] or info.get("conversation_id") != conversation_id:
            raise HTTPException(status_code=403, detail="Cette pièce jointe n'appartient pas à votre transfert.")
        if info.get("expires_at") and info["expires_at"] < datetime.now(timezone.utc):
            raise HTTPException(status_code=410, detail="Le transfert du fichier a expiré.")
        blob = bucket.blob(str(info["storage_path"]))
        if not blob.exists():
            raise HTTPException(status_code=409, detail="Le téléversement n'est pas encore terminé.")
        attachments.append({
            "id": attachment_id, "storage_path": info["storage_path"],
            "filename": info["filename"], "content_type": info["content_type"],
            "size": int(info["size"]), "deleted": False,
        })
    message_ref = conv_ref.collection("messages").document()
    now = datetime.now(timezone.utc)
    message = {
        "id": message_ref.id, "sender_uid": user["uid"],
        "sender_name": str(user.get("full_name") or user.get("email") or "Utilisateur")[:80],
        "text": text, "attachments": attachments,
        "created_at": now, "delivered_at": None,
    }
    message_ref.set(message)
    conv_ref.update({"last_message": text[:180] or ("Fichier : " + attachments[0]["filename"]), "last_sender_uid": user["uid"], "updated_at": now})
    for item in attachments:
        db.collection("chatink_temp_attachments").document(item["id"]).update({"message_id": message_ref.id})
    return {"message": message}


@router.get("/conversations/{conversation_id}/messages")
async def list_chatink_messages(
    conversation_id: str,
    request: Request,
    limit: int = 60,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_receive")
    conv_ref, _ = _conversation_ref(db, conversation_id, _uid(user))
    _cleanup_expired(db)
    safe_limit = max(1, min(limit, 100))
    # Lire le dernier bloc de messages pour les longues conversations.
    rows = list(conv_ref.collection("messages").order_by("created_at", direction="DESCENDING").limit(safe_limit).stream())
    rows.reverse()  # l'interface affiche les messages du plus ancien au plus récent
    items = []
    try:
        bucket = _bucket()
    except HTTPException:
        bucket = None
    for row in rows:
        message = row.to_dict() or {}
        hydrated = []
        for attachment in message.get("attachments") or []:
            item = dict(attachment)
            path = str(item.get("storage_path") or "")
            item["download_url"] = None
            if not item.get("deleted") and path.startswith("chatink-temp/") and bucket:
                try:
                    item["download_url"] = bucket.blob(path).generate_signed_url(
                        version="v4", expiration=timedelta(minutes=15), method="GET"
                    )
                except Exception:
                    logger.exception("URL de téléchargement temporaire indisponible.")
            hydrated.append(item)
        message["attachments"] = hydrated
        items.append(message)
    return {"messages": items}


@router.post("/conversations/{conversation_id}/messages/{message_id}/delivered")
async def acknowledge_chatink_delivery(
    conversation_id: str,
    message_id: str,
    request: Request,
    user: dict = Depends(require_authenticated_user),
    db: Any | None = Depends(get_db),
):
    db = _require_db(db)
    await enforce_endpoint_quota(request=request, user=user, db=db, scope="chatink_delivery")
    conv_ref, conv = _conversation_ref(db, conversation_id, _uid(user))
    message_ref = conv_ref.collection("messages").document(message_id)
    snap = message_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Message introuvable.")
    message = snap.to_dict() or {}
    if message.get("sender_uid") == user["uid"]:
        raise HTTPException(status_code=403, detail="Seul le destinataire peut confirmer la réception.")
    bucket = _bucket()
    updated = []
    deleted_count = 0
    for attachment in message.get("attachments") or []:
        item = dict(attachment)
        path = str(item.get("storage_path") or "")
        if not item.get("deleted") and path.startswith("chatink-temp/"):
            try:
                bucket.blob(path).delete()
            except Exception:
                logger.exception("Suppression du fichier après livraison impossible.")
                raise HTTPException(status_code=503, detail="Fichier reçu, mais sa suppression doit être réessayée.")
            item["deleted"] = True
            item["deleted_at"] = datetime.now(timezone.utc)
            deleted_count += 1
            db.collection("chatink_temp_attachments").document(str(item.get("id"))).delete()
        updated.append(item)
    message_ref.update({"attachments": updated, "delivered_at": datetime.now(timezone.utc)})
    return {"delivered": True, "deleted_files": deleted_count}


@router.get("/health")
async def chatink_health():
    return {"service": "chatink", "status": "ok", "storage_ready": bool(get_settings().firebase_storage_bucket)}
