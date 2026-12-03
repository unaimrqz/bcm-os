"""Lectura de `epigrafes` y escritura idempotente en `preguntas` y `fsrs_cards` (Supabase)."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence

from .models import (
    EpigrafeRecord,
    ValidatedFlashcard,
    ValidatedPregunta,
    normalize_flashcard_key,
)


def parse_temas_arg(raw: str) -> list[int]:
    """Parsea `--temas`: `'all'`, `'4,5,6'`, `'1-9'`."""
    value = raw.strip().lower()
    if value == "all":
        return list(range(1, 36))

    selected: set[int] = set()
    for token in value.split(","):
        tok = token.strip()
        if not tok:
            continue
        if "-" in tok:
            parts = tok.split("-", 1)
            start, end = int(parts[0]), int(parts[1])
            if start > end or start < 1 or end > 35:
                raise argparse.ArgumentTypeError(
                    f"Rango de temas inválido: '{tok}' (válido: 1..35)"
                )
            selected.update(range(start, end + 1))
        else:
            num = int(tok)
            if not (1 <= num <= 35):
                raise argparse.ArgumentTypeError(
                    f"Número de tema fuera de rango: {num} (válido: 1..35)"
                )
            selected.add(num)

    if not selected:
        raise argparse.ArgumentTypeError("Debes indicar al menos un tema o 'all'.")

    return sorted(selected)


def create_supabase_client() -> Any:
    """Crea cliente Supabase usando `SUPABASE_URL` (o `VITE_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE_KEY`."""
    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    if not supabase_url or not service_key:
        raise RuntimeError(
            "Faltan credenciales de Supabase. Define `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` "
            "como variables de entorno."
        )

    try:
        from supabase import create_client
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "El paquete `supabase` no está instalado. Ejecuta `pip install -r pipelines/requirements.txt`."
        ) from exc

    return create_client(supabase_url, service_key)


def fetch_epigrafes(
    client: Any,
    temas: Optional[Sequence[int]] = None,
    page_size: int = 1000,
) -> list[EpigrafeRecord]:
    """Lee de Supabase los `epigrafes` reales (incluyendo `contenido_md` y `correccion_oficial`)."""
    rows: list[dict[str, Any]] = []
    start = 0

    while True:
        query = (
            client.table("epigrafes")
            .select(
                "id, tema_id, orden, codigo_jerarquico, titulo, contenido_md, pagina_pdf, correccion_oficial"
            )
            .order("tema_id", desc=False)
            .order("orden", desc=False)
        )
        if temas:
            query = query.in_("tema_id", [int(t) for t in temas])

        response = query.range(start, start + page_size - 1).execute()
        batch = response.data or []
        rows.extend(batch)
        if len(batch) < page_size:
            break
        start += page_size

    return [EpigrafeRecord.from_row(r) for r in rows]


def save_epigrafes_to_json(epigrafes: Iterable[EpigrafeRecord], path: Path) -> int:
    """Guarda los epígrafes descargados en un archivo JSON local."""
    items = [e.to_dict() for e in epigrafes]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    return len(items)


def load_epigrafes_from_json(path: Path) -> list[EpigrafeRecord]:
    """Carga epígrafes desde un archivo JSON previamente exportado."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise ValueError(f"El archivo de epígrafes {path} debe contener una lista JSON.")
    return [EpigrafeRecord.from_row(item) for item in raw]


def fetch_active_question_counts_by_epigrafe(
    client: Any,
    temas: Sequence[int],
    page_size: int = 1000,
) -> dict[str, int]:
    """Devuelve el número actual de preguntas activas por `epigrafe_id` para los temas indicados."""
    counts: dict[str, int] = {}
    if not temas:
        return counts

    start = 0
    while True:
        response = (
            client.table("preguntas")
            .select("epigrafe_id")
            .in_("tema_id", [int(t) for t in temas])
            .eq("estado", "activa")
            .range(start, start + page_size - 1)
            .execute()
        )
        batch = response.data or []
        for row in batch:
            ep_id = row.get("epigrafe_id")
            if ep_id:
                counts[ep_id] = counts.get(ep_id, 0) + 1
        if len(batch) < page_size:
            break
        start += page_size

    return counts


def upsert_preguntas(
    client: Any,
    preguntas: Sequence[ValidatedPregunta],
    batch_size: int = 50,
    ignore_duplicates: bool = False,
) -> tuple[int, int]:
    """Upsert idempotente en `preguntas` usando `on_conflict='hash_dedup'`.

    Devuelve `(upserted_or_inserted, skipped_duplicates)`.
    """
    if not preguntas:
        return 0, 0

    rows = [p.to_supabase_dict() for p in preguntas]
    processed = 0

    for start in range(0, len(rows), batch_size):
        chunk = rows[start : start + batch_size]
        response = (
            client.table("preguntas")
            .upsert(
                chunk,
                on_conflict="hash_dedup",
                ignore_duplicates=ignore_duplicates,
            )
            .execute()
        )
        processed += len(response.data or [])

    skipped = max(0, len(rows) - processed) if ignore_duplicates else 0
    return processed, skipped


def _fetch_existing_cloze_keys(client: Any, page_size: int = 1000) -> tuple[set[str], set[str]]:
    """Lee las claves normalizadas e IDs de `flashcard_cloze` ya existentes en `fsrs_cards`."""
    existing_keys: set[str] = set()
    existing_ids: set[str] = set()
    start = 0

    while True:
        response = (
            client.table("fsrs_cards")
            .select("id, anverso, reverso")
            .eq("tipo", "flashcard_cloze")
            .range(start, start + page_size - 1)
            .execute()
        )
        batch = response.data or []
        for row in batch:
            cid = row.get("id")
            if cid:
                existing_ids.add(str(cid))
            anv = row.get("anverso")
            rev = row.get("reverso")
            if isinstance(anv, str) and isinstance(rev, str) and anv.strip() and rev.strip():
                existing_keys.add(normalize_flashcard_key(anv, rev))
        if len(batch) < page_size:
            break
        start += page_size

    return existing_keys, existing_ids


def upsert_flashcards_cloze(
    client: Any,
    flashcards: Sequence[ValidatedFlashcard],
    batch_size: int = 100,
) -> tuple[int, int]:
    """Upsert idempotente en `fsrs_cards` para `tipo='flashcard_cloze'`.

    - Deduplica contra tarjetas manuales/previas por `(anverso, reverso)` normalizado.
    - Usa UUIDv5 determinista en `id` con `ignore_duplicates=True` para no pisar el
      progreso de repaso FSRS (`due`, `stability`, `difficulty`, `reps`, `lapses`, `state`).

    Devuelve `(inserted, skipped_duplicates)`.
    """
    if not flashcards:
        return 0, 0

    existing_keys, existing_ids = _fetch_existing_cloze_keys(client)
    now_iso = datetime.now(timezone.utc).isoformat()

    to_insert: list[dict[str, Any]] = []
    skipped_precheck = 0

    for card in flashcards:
        norm_key = normalize_flashcard_key(card.anverso, card.reverso)
        if card.id in existing_ids or norm_key in existing_keys:
            skipped_precheck += 1
            continue
        existing_ids.add(card.id)
        existing_keys.add(norm_key)
        to_insert.append(card.to_supabase_dict(now_iso))

    inserted = 0
    for start in range(0, len(to_insert), batch_size):
        chunk = to_insert[start : start + batch_size]
        response = (
            client.table("fsrs_cards")
            .upsert(
                chunk,
                on_conflict="id",
                ignore_duplicates=True,
            )
            .execute()
        )
        inserted += len(response.data or [])

    skipped = skipped_precheck + max(0, len(to_insert) - inserted)
    return inserted, skipped
