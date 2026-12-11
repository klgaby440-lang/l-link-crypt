"""Entrée ASGI de Llink : la commande de démarrage reste uvicorn main:app."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from llink_api.api.routes import agent, attachment, chat, chatink, chatink_social, crypt_console, data, health, history, internal, library, live, media, planner, usage, users, work, work_tools
from llink_api.config import get_settings
from llink_api.middleware import RequestBodyLimitMiddleware


def create_app() -> FastAPI:
    """Construit l'application, ses routes et les protections HTTP communes."""
    settings = get_settings()
    application = FastAPI(
        title="Llink API Server - CRYPT ENGINE",
        version="1.2.0",
        description="API de Llink, le produit IA de CRYPT.",
    )
    application.add_middleware(
        RequestBodyLimitMiddleware,
        max_bytes=settings.max_request_body_bytes,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        # Autorise aussi les URL de prévisualisation Vercel du seul projet PrimeInk.
        allow_origin_regex=r"https://(?:(?:class-net-p(?:-[a-z0-9-]+)?)|(?:chat-ink-crypt(?:-[a-z0-9-]+)?))\.vercel\.app",
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
        expose_headers=["Retry-After"],
    )

    application.include_router(health.router)
    application.include_router(internal.router)
    application.include_router(users.router)
    application.include_router(chatink.router)
    application.include_router(chatink_social.router)
    application.include_router(crypt_console.router)
    application.include_router(chat.router)
    application.include_router(agent.router)
    application.include_router(media.router)
    application.include_router(attachment.router)
    application.include_router(live.router)
    application.include_router(history.router)
    application.include_router(planner.router)
    application.include_router(library.router)
    application.include_router(data.router)
    application.include_router(usage.router)
    application.include_router(work.router)
    application.include_router(work_tools.router)

    # Chat Ink est servi depuis le même processus Render que Llink.
    # Les morceaux HTML sont des assets applicatifs versionnés, pas des fichiers utilisateurs.
    chatink_dir = Path(__file__).resolve().parent / "chatink_web"

    @application.get("/chatink", include_in_schema=False)
    async def chatink_root_redirect():
        return RedirectResponse(url="/chatink/", status_code=307)

    @application.get("/chatink/", response_class=HTMLResponse, include_in_schema=False)
    async def chatink_web_app():
        try:
            parts = sorted(chatink_dir.glob("index.html.part*"))
            if not parts:
                raise FileNotFoundError("ChatInk web assets are missing.")
            html = "".join(part.read_text(encoding="utf-8") for part in parts)
        except Exception:
            return HTMLResponse(
                content="<!doctype html><html lang='fr'><meta charset='utf-8'><title>Chat Ink</title><h1>Chat Ink est temporairement indisponible.</h1></html>",
                status_code=503,
                headers={"Cache-Control": "no-store"},
            )
        return HTMLResponse(content=html, headers={"Cache-Control": "no-cache"})

    application.mount(
        "/chatink",
        StaticFiles(directory=str(chatink_dir), html=False),
        name="chatink-pwa-assets",
    )

    return application


# Compatibilité Render / Uvicorn : la cible reste main:app.
app = create_app()
