"""Capa de persistencia en Supabase para `radar_fuentes` y `radar_items`.

Invariante de ingeniería (ARCHITECTURE.md):
Este módulo NUNCA escribe en `temas`, `epigrafes` ni `preguntas`.
Todo ítem aterriza en `radar_items` con `status = 'pending'`.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Iterable, Optional

from .models import RadarItemRecord, RadarSource
from .sources import OnlyFilter, get_initial_sources


def create_supabase_client() -> Any:
    """Crea un cliente Supabase usando `SUPABASE_URL` (o `VITE_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE_KEY`."""
    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    if not supabase_url or not service_key:
        raise RuntimeError(
            "Faltan credenciales de Supabase. Define `SUPABASE_URL` (o `VITE_SUPABASE_URL`) "
            "y `SUPABASE_SERVICE_ROLE_KEY` en el entorno / `.env`, o ejecuta con `--dry-run`."
        )

    try:
        from supabase import create_client
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "El paquete `supabase` no está instalado. Ejecuta `pip install -r pipelines/requirements.txt`."
        ) from exc

    return create_client(supabase_url, service_key)


def seed_sources(client: Any, only: OnlyFilter = "all") -> list[RadarSource]:
    """Inserta o actualiza de forma idempotente el catálogo inicial en `radar_fuentes`.

    Respeta `ultimo_hash_o_id` y `ultima_revision` existentes al no incluirlos en el upsert.
    """
    initial = get_initial_sources(only=only)
    if not initial:
        return []

    rows = [src.to_seed_dict() for src in initial]
    response = (
        client.table("radar_fuentes")
        .upsert(rows, on_conflict="url_o_channel_id")
        .execute()
    )
    data = response.data or []
    return [RadarSource.from_supabase_row(row) for row in data]


def fetch_active_sources(client: Any, only: OnlyFilter = "all") -> list[RadarSource]:
    """Lee fuentes activas desde `radar_fuentes` filtradas por tipo."""
    query = client.table("radar_fuentes").select("*").eq("activo", True)
    if only == "official":
        query = query.in_("tipo", ["web_oficial", "bocm"])
    elif only == "youtube":
        query = query.eq("tipo", "youtube_channel")

    response = query.order("tipo").order("nombre").execute()
    rows = response.data or []
    return [RadarSource.from_supabase_row(row) for row in rows]


def fetch_existing_external_ids(
    client: Any,
    external_ids: Iterable[str],
    chunk_size: int = 100,
) -> set[str]:
    """Consulta qué `external_id` ya existen en `radar_items` para deduplicar antes de llamar a Gemini."""
    unique_ids = sorted({eid for eid in external_ids if eid})
    if not unique_ids:
        return set()

    existing: set[str] = set()
    for start in range(0, len(unique_ids), chunk_size):
        chunk = unique_ids[start : start + chunk_size]
        response = (
            client.table("radar_items")
            .select("external_id")
            .in_("external_id", chunk)
            .execute()
        )
        for row in response.data or []:
            ext_id = row.get("external_id")
            if ext_id:
                existing.add(ext_id)
    return existing


def insert_new_radar_items(
    client: Any,
    items: Iterable[RadarItemRecord],
    batch_size: int = 50,
) -> int:
    """Inserta ítems nuevos en `radar_items` ignorando duplicados por `external_id`.

    Usa `ignore_duplicates=True` para no sobrescribir ítems ya revisados (`approved` / `archived`).
    """
    records = [item.to_supabase_dict() for item in items]
    if not records:
        return 0

    inserted_total = 0
    for start in range(0, len(records), batch_size):
        chunk = records[start : start + batch_size]
        response = (
            client.table("radar_items")
            .upsert(chunk, on_conflict="external_id", ignore_duplicates=True)
            .execute()
        )
        inserted_total += len(response.data or [])

    return inserted_total


def update_source_state(
    client: Any,
    source_id: Optional[str],
    ultimo_hash_o_id: Optional[str],
    ultima_revision: Optional[str] = None,
) -> None:
    """Actualiza `ultimo_hash_o_id` y `ultima_revision` en `radar_fuentes` tras revisar la fuente."""
    if not source_id:
        return

    now_iso = ultima_revision or datetime.now(timezone.utc).isoformat()
    payload: dict[str, Any] = {"ultima_revision": now_iso}
    if ultimo_hash_o_id is not None:
        payload["ultimo_hash_o_id"] = ultimo_hash_o_id

    client.table("radar_fuentes").update(payload).eq("id", source_id).execute()
