"""Authentification Firebase stricte pour les routes cloud."""

import logging
import re

import firebase_admin
import jwt
from firebase_admin import auth as firebase_auth
from firebase_admin import exceptions as firebase_exceptions
from fastapi import Depends, Header, HTTPException, Request, status

from llink_api.config import get_settings

logger = logging.getLogger(__name__)
ANONYMOUS_USER = {"uid": "anonymous"}


def _decode_firebase_token(token: str) -> dict:
    """Vérifie signature, expiration, projet Firebase, révocation et état du compte."""
    try:
        firebase_admin.get_app()
    except ValueError as exc:
        logger.error("Firebase Admin n'est pas initialisé ; authentification indisponible.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Service d'authentification temporairement indisponible.",
        ) from exc

    try:
        claims = firebase_auth.verify_id_token(token, check_revoked=True)
    except (
        firebase_auth.InvalidIdTokenError,
        firebase_auth.ExpiredIdTokenError,
        firebase_auth.RevokedIdTokenError,
        firebase_auth.UserDisabledError,
        ValueError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Jeton Firebase invalide ou expiré. Reconnectez-vous.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except firebase_exceptions.FirebaseError as exc:
        logger.warning("Le service Firebase n'a pas pu vérifier le jeton.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Vérification d'identité indisponible. Réessayez.",
        ) from exc
    except Exception as exc:
        logger.exception("Erreur inattendue pendant la vérification Firebase.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Vérification d'identité indisponible. Réessayez.",
        ) from exc

    if not isinstance(claims, dict) or not claims.get("uid"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Identité Firebase invalide.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return claims



def _decode_manageink_sso_token(token: str, request: Request) -> dict:
    """Vérifie un ticket serveur ManageInk pour l'API Llink et la messagerie ChatInk."""
    secret = get_settings().manageink_llink_sso_secret
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="La confiance ManageInk-Llink n'est pas configurée.")
    try:
        claims = jwt.decode(
            token, secret, algorithms=["HS256"],
            issuer="manageink-api", audience="llink-api",
            options={"require": ["sub", "uid", "crypt_id", "scope", "iat", "nbf", "exp", "jti"]},
        )
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=401,
            detail="Le ticket interne ManageInk est invalide ou expiré.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None

    crypt_id = str(claims.get("crypt_id") or "").strip().upper()
    if not re.fullmatch(r"INK_[A-HJ-NP-Z2-9]{15}", crypt_id) or claims.get("sub") != crypt_id:
        raise HTTPException(status_code=401, detail="L'identité du ticket ManageInk est invalide.")

    if claims.get("scope") == "llink:chat":
        expected_uid = "manageink_" + crypt_id.lower()
        if (
            claims.get("uid") != expected_uid
            or not str(claims.get("store_id") or "").strip()
            or claims.get("role") not in {"owner", "admin", "manager_stock", "cashier"}
        ):
            raise HTTPException(status_code=401, detail="Les autorisations du ticket ManageInk sont invalides.")
        if request.url.path != "/api/chat":
            raise HTTPException(status_code=403, detail="Ce ticket ManageInk est limité à l'API de chat.")
        return {
            "uid": expected_uid, "crypt_id": crypt_id,
            "store_id": str(claims["store_id"]), "role": str(claims["role"]),
            "auth_source": "manageink",
        }

    if claims.get("scope") == "chatink":
        expected_uid = "chatink_" + crypt_id.lower()
        if claims.get("uid") != expected_uid:
            raise HTTPException(status_code=401, detail="L'identité du ticket CRYPT est invalide.")
        allowed_paths = (
            request.url.path.startswith("/api/chatink/")
            or request.url.path in {"/api/chat", "/api/work/agent", "/api/work/agent/status", "/api/audio", "/api/usage"}
            or request.url.path.startswith("/api/work/")
        )
        if not allowed_paths:
            raise HTTPException(status_code=403, detail="Ce ticket CRYPT n’a pas accès à cette route L-Link.")
        return {
            "uid": expected_uid, "crypt_id": crypt_id,
            "email": str(claims.get("email") or ""),
            "full_name": str(claims.get("full_name") or ""),
            "auth_source": "crypt",
        }

    raise HTTPException(status_code=401, detail="La portée du ticket ManageInk est invalide.")


def _decode_chatink_local_token(token: str, request: Request) -> dict:
    """Vérifie un compte autonome ChatInk, strictement limité aux routes ChatInk."""
    secret = get_settings().chatink_auth_secret
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="Les comptes indépendants ChatInk ne sont pas configurés.")
    try:
        claims = jwt.decode(
            token, secret, algorithms=["HS256"],
            issuer="chatink-auth", audience="llink-api",
            options={"require": ["sub", "uid", "email", "full_name", "scope", "iat", "nbf", "exp", "jti"]},
        )
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Session ChatInk invalide ou expirée.") from None
    if (
        not request.url.path.startswith("/api/chatink/")
        or claims.get("scope") != "chatink:local"
        or claims.get("uid") != claims.get("sub")
        or not str(claims.get("uid") or "").startswith("chatink_local_")
    ):
        raise HTTPException(status_code=403, detail="Ce compte indépendant est limité à ChatInk.")
    return {
        "uid": str(claims["uid"]), "email": str(claims["email"]),
        "full_name": str(claims["full_name"]), "auth_source": "chatink",
    }


def get_optional_user(
    request: Request,
    authorization: str | None = Header(default=None),
) -> dict:
    """Accepte l'absence de jeton pour les fonctions anonymes, jamais un faux jeton."""
    if authorization is None or not authorization.strip():
        return ANONYMOUS_USER

    scheme, separator, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not separator or not token.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="En-tête Authorization invalide. Utilisez Bearer <Firebase ID token>.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token_value = token.strip()
    try:
        algorithm = jwt.get_unverified_header(token_value).get("alg")
    except jwt.PyJWTError:
        # Firebase Admin still validates malformed/legacy Firebase tokens cryptographically.
        # A malformed bearer token is never downgraded to an anonymous session.
        return _decode_firebase_token(token_value)
    if algorithm == "HS256":
        try:
            unverified = jwt.decode(token_value, options={"verify_signature": False, "verify_exp": False})
        except jwt.PyJWTError:
            raise HTTPException(status_code=401, detail="Jeton interne invalide.") from None
        issuer = unverified.get("iss")
        if issuer == "manageink-api":
            return _decode_manageink_sso_token(token_value, request)
        if issuer == "chatink-auth":
            return _decode_chatink_local_token(token_value, request)
        raise HTTPException(status_code=401, detail="Émetteur de jeton non autorisé.")
    if algorithm != "RS256":
        raise HTTPException(
            status_code=401,
            detail="Algorithme de jeton non autorisé.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _decode_firebase_token(token_value)


def require_authenticated_user(user: dict = Depends(get_optional_user)) -> dict:
    """Refuse explicitement les sessions anonymes sur les routes privées."""
    if user.get("uid") == "anonymous":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Connectez-vous pour accéder à cette fonction.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


# Alias temporaire pour les extensions internes qui importeraient encore l'ancien nom.
verify_token = get_optional_user
