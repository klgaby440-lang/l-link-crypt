"""Internal trusted notifications relayed by ManageInk."""
from __future__ import annotations

import hmac
import logging
import os
import smtplib
from email.message import EmailMessage

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/internal", tags=["internal"])


class CryptDVNotice(BaseModel):
    request_code: str = Field(min_length=4, max_length=24)
    name: str = Field(min_length=1, max_length=120)
    company: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=5, max_length=320)
    phone: str = Field(default="", max_length=40)
    kind: str = Field(min_length=1, max_length=80)
    purpose: str = Field(min_length=1, max_length=1000)
    features: list[str] = Field(default_factory=list, max_length=20)
    details: str = Field(default="", max_length=3000)
    deadline: str = Field(default="", max_length=20)
    budget: str = Field(default="", max_length=80)
    created_at: str = Field(default="", max_length=40)


@router.post("/crypt-dv/notify")
def send_crypt_dv_notice(
    payload: CryptDVNotice,
    authorization: str | None = Header(default=None),
):
    expected = os.getenv("CRYPT_DV_INTERNAL_TOKEN", "").strip()
    if len(expected) < 32 or not authorization or not hmac.compare_digest(
        authorization, "Bearer " + expected
    ):
        raise HTTPException(status_code=401, detail="Authentification de service invalide.")

    smtp_user = os.getenv("SMTP_EMAIL", "").strip()
    smtp_password = os.getenv("SMTP_PASSWORD", "")
    if not smtp_user or not smtp_password:
        raise HTTPException(status_code=503, detail="Le service e-mail n'est pas configuré.")

    lines = [
        f"Nouvelle demande CRYPT Design and Vision — {payload.request_code}",
        "",
        f"Nom : {payload.name}",
        f"Entreprise : {payload.company}",
        f"E-mail : {payload.email}",
        f"Téléphone : {payload.phone or 'Non communiqué'}",
        f"Type de projet : {payload.kind}",
        f"Objectif : {payload.purpose}",
        f"Fonctions : {', '.join(payload.features) or 'Aucune sélection'}",
        f"Détails : {payload.details or 'Aucun'}",
        f"Date souhaitée : {payload.deadline or 'Non précisée'}",
        f"Budget : {payload.budget or 'Non précisé'}",
        f"Reçue le : {payload.created_at or 'Non précisé'}",
        "",
        "La demande complète est enregistrée dans la base ManageInk.",
    ]
    message = EmailMessage()
    message["Subject"] = f"[CRYPT D&V] Nouvelle demande {payload.request_code} — {payload.company}"
    message["From"] = smtp_user
    message["To"] = "klgaby440@gmail.com"
    message["Reply-To"] = payload.email
    message.set_content("\n".join(lines))
    host = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
    try:
        port = int(os.getenv("SMTP_PORT", "587"))
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=20) as smtp:
                smtp.login(smtp_user, smtp_password)
                smtp.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=20) as smtp:
                smtp.ehlo()
                smtp.starttls()
                smtp.ehlo()
                smtp.login(smtp_user, smtp_password)
                smtp.send_message(message)
    except Exception as exc:
        logger.exception("Échec d'envoi d'une notification CRYPT Design and Vision.")
        raise HTTPException(status_code=502, detail="Notification e-mail temporairement indisponible.") from exc
    return {"sent": True}
