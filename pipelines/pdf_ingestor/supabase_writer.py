"""Escritura idempotente de epígrafes en Supabase (`upsert` por `tema_id,codigo_jerarquico`)."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Iterable

from .models import EpigrafeRecord


def upsert_epigrafes(epigrafes: Iterable[EpigrafeRecord], batch_size: int = 100) -> int:
    """Ejecuta upsert idempotente en `epigrafes` sin sobrescribir notas ni embeddings."""
    records = list(epigrafes)
    if not records:
        return 0

    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    if not supabase_url or not service_key:
        raise RuntimeError(
            "Faltan credenciales de Supabase. Define `VITE_SUPABASE_URL` (o `SUPABASE_URL`) "
            "y `SUPABASE_SERVICE_ROLE_KEY` en `.env` o ejecuta con `--dry-run`."
        )

    try:
        from supabase import create_client
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "El paquete `supabase` no está instalado. Ejecuta `pip install -r pipelines/requirements.txt`."
        ) from exc

    client = create_client(supabase_url, service_key)
    now_iso = datetime.now(timezone.utc).isoformat()
    total_upserted = 0

    for start in range(0, len(records), batch_size):
        chunk = [r.to_supabase_dict(now_iso) for r in records[start : start + batch_size]]
        client.table("epigrafes").upsert(
            chunk,
            on_conflict="tema_id,codigo_jerarquico",
        ).execute()
        total_upserted += len(chunk)

    return total_upserted
