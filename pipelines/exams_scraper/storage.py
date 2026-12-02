"""Capa de lectura (`temas`, `epigrafes`) y persistencia idempotente (`preguntas`) en Supabase.

Respeta estrictamente `docs/DATABASE.sql` sin realizar migraciones SQL.
Usa únicamente `SUPABASE_URL` (o `VITE_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE_KEY`.
"""

from __future__ import annotations

import os
from typing import Any, Iterable, Optional

from .models import EpigrafeIndexEntry, PreguntaRecord, TEMAS_CATALOG

PAGE_SIZE = 1000


def create_supabase_client(optional: bool = False) -> Optional[Any]:
    """Crea un cliente Supabase desde variables de entorno."""
    supabase_url = (os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL") or "").strip()
    service_key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()

    if not supabase_url or not service_key:
        if optional:
            return None
        raise RuntimeError(
            "Faltan credenciales de Supabase. Define `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` "
            "en el entorno o ejecuta con `--dry-run`."
        )

    try:
        from supabase import create_client
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "El paquete `supabase` no está instalado. Ejecuta `pip install -r pipelines/requirements.txt`."
        ) from exc

    return create_client(supabase_url, service_key)


def fetch_temas_and_epigrafes(client: Any) -> tuple[dict[int, str], list[EpigrafeIndexEntry]]:
    """Descarga el catálogo real de `temas` y todos los `epigrafes` de Supabase paginados."""
    temas_resp = client.table("temas").select("id,titulo").order("id").execute()
    temas_by_id: dict[int, str] = {
        int(row["id"]): str(row["titulo"]) for row in (temas_resp.data or [])
    }
    if not temas_by_id:
        temas_by_id = dict(TEMAS_CATALOG)

    epigrafes: list[EpigrafeIndexEntry] = []
    offset = 0
    while True:
        resp = (
            client.table("epigrafes")
            .select("id,tema_id,codigo_jerarquico,titulo,contenido_md")
            .order("tema_id")
            .order("orden")
            .range(offset, offset + PAGE_SIZE - 1)
            .execute()
        )
        rows = resp.data or []
        if not rows:
            break
        for row in rows:
            tid = int(row["tema_id"])
            epigrafes.append(
                EpigrafeIndexEntry(
                    id=str(row["id"]),
                    tema_id=tid,
                    codigo_jerarquico=str(row.get("codigo_jerarquico") or ""),
                    titulo=str(row.get("titulo") or ""),
                    contenido_md=str(row.get("contenido_md") or ""),
                    tema_titulo=temas_by_id.get(tid, TEMAS_CATALOG.get(tid, "")),
                )
            )
        if len(rows) < PAGE_SIZE:
            break
        offset += PAGE_SIZE

    return temas_by_id, epigrafes


def fetch_existing_question_hashes(
    client: Any,
    hashes: Iterable[str],
    chunk_size: int = 150,
) -> set[str]:
    """Consulta qué `hash_dedup` ya existen en `preguntas` para deduplicación previa."""
    unique_hashes = sorted({h for h in hashes if h})
    if not unique_hashes:
        return set()

    existing: set[str] = set()
    for start in range(0, len(unique_hashes), chunk_size):
        chunk = unique_hashes[start : start + chunk_size]
        resp = (
            client.table("preguntas")
            .select("hash_dedup")
            .in_("hash_dedup", chunk)
            .execute()
        )
        for row in resp.data or []:
            h = row.get("hash_dedup")
            if h:
                existing.add(str(h))
    return existing


def upsert_preguntas(
    client: Any,
    records: Iterable[PreguntaRecord],
    batch_size: int = 100,
) -> int:
    """Inserta preguntas nuevas en `preguntas` deduplicando por `hash_dedup` sin sobrescribir existentes."""
    payloads = [rec.to_supabase_dict() for rec in records]
    if not payloads:
        return 0

    inserted = 0
    for start in range(0, len(payloads), batch_size):
        chunk = payloads[start : start + batch_size]
        resp = (
            client.table("preguntas")
            .upsert(chunk, on_conflict="hash_dedup", ignore_duplicates=True)
            .execute()
        )
        inserted += len(resp.data or [])
    return inserted
