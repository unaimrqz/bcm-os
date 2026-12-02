#!/usr/bin/env python3
"""CLI del Radar de Convocatorias y Academias (Sprint 2 — BCM-OS).

Uso:
    python3 pipelines/radar/run.py --dry-run
    python3 pipelines/radar/run.py --seed-sources --only all
    python3 pipelines/radar/run.py --only official
    python3 pipelines/radar/run.py --only youtube --max-videos 5
    python3 -m pipelines.radar --dry-run
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv

# Permitir ejecución directa (`python3 pipelines/radar/run.py`) o como módulo (`python3 -m pipelines.radar`)
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.radar.models import MonitorResult, RadarItemRecord, RadarSource
    from pipelines.radar.official_monitor import run_official_monitors
    from pipelines.radar.sources import OnlyFilter, get_initial_sources
    from pipelines.radar.storage import (
        create_supabase_client,
        fetch_active_sources,
        fetch_existing_external_ids,
        insert_new_radar_items,
        seed_sources,
        update_source_state,
    )
    from pipelines.radar.summarizer import RadarSummarizer
    from pipelines.radar.youtube_monitor import run_youtube_monitors
else:
    from .models import MonitorResult, RadarItemRecord, RadarSource
    from .official_monitor import run_official_monitors
    from .sources import OnlyFilter, get_initial_sources
    from .storage import (
        create_supabase_client,
        fetch_active_sources,
        fetch_existing_external_ids,
        insert_new_radar_items,
        seed_sources,
        update_source_state,
    )
    from .summarizer import RadarSummarizer
    from .youtube_monitor import run_youtube_monitors

logger = logging.getLogger("pipelines.radar")


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="radar",
        description="BCM-OS Radar de Convocatorias Oficiales y Academias YouTube.",
    )
    parser.add_argument(
        "--only",
        choices=("official", "youtube", "all"),
        default="all",
        help="Subconjunto de monitores a ejecutar (por defecto: all).",
    )
    parser.add_argument(
        "--seed-sources",
        action="store_true",
        help="Siembra/actualiza de forma idempotente el catálogo inicial en `radar_fuentes`.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Ejecuta los monitores y el resumidor sin escribir en Supabase.",
    )
    parser.add_argument(
        "--max-videos",
        type=int,
        default=5,
        help="Máximo de vídeos relevantes por canal YouTube en cada ejecución (por defecto: 5).",
    )
    parser.add_argument(
        "--max-age-days",
        type=int,
        default=60,
        help="Ventana máxima de antigüedad en días para vídeos de YouTube (por defecto: 60).",
    )
    parser.add_argument(
        "--no-yt-dlp",
        action="store_true",
        help="Omite la descarga de subtítulos con yt-dlp y usa solo el feed RSS.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emite el informe final en formato JSON (útil con --dry-run).",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Activa logs detallados (nivel DEBUG).",
    )
    return parser


def _print_human_report(
    only: OnlyFilter,
    dry_run: bool,
    seeded_count: int,
    gemini_available: bool,
    gemini_models: tuple[str, ...],
    monitor_results: list[MonitorResult],
    items: list[RadarItemRecord],
    persisted_count: int,
    skipped_duplicates: int,
    discarded_by_ai: int,
) -> None:
    mode_label = "DRY-RUN (sin escritura en Supabase)" if dry_run else "PRODUCCIÓN (Supabase)"
    chain_str = " -> ".join(gemini_models) if gemini_models else "gemini-4-hydrogen"
    ai_label = f"Gemini activo ({chain_str})" if gemini_available else "Fallback extractivo (sin GEMINI_API_KEY)"

    print("=" * 78)
    print(f"BCM-OS RADAR | Modo: {mode_label} | Alcance: {only}")
    print(f"Clasificador: {ai_label} | Sembradas: {seeded_count}")
    print("=" * 78)

    print("\n[1] Estado de fuentes monitorizadas:")
    for res in monitor_results:
        status_badge = "OK" if res.ok else "ERROR"
        http_info = f"HTTP {res.status_code}" if res.status_code else "sin HTTP"
        detail = res.message if res.ok else (res.error or "Error desconocido")
        print(
            f"  - [{status_badge:5}] ({res.source.tipo:15}) {res.source.nombre}\n"
            f"            {http_info} | {detail}"
        )

    print(
        f"\n[2] Resumen de ítems: {len(items)} listos | "
        f"{skipped_duplicates} duplicados omitidos | "
        f"{discarded_by_ai} descartados por IA | "
        f"{persisted_count} guardados en `radar_items`"
    )

    if items:
        print("\n[3] Ítems detectados:")
        for idx, item in enumerate(items, start=1):
            origin = "OFICIAL" if item.payload_json.get("es_oficial") else "ACADEMIA"
            summarizer_tag = item.payload_json.get("summarizer", "?")
            pub = (item.published_at or "sin fecha")[:10]
            tema = f"Tema {item.tema_sugerido_id}" if item.tema_sugerido_id else "General"
            print(
                f"\n  {idx}. [{origin}] P{item.prioridad} | {item.categoria} | {tema} | {pub} ({summarizer_tag})"
            )
            print(f"     Título: {item.titulo}")
            print(f"     URL:    {item.url_origen}")
            print(f"     ID:     {item.external_id}")
            first_lines = " / ".join(
                ln.strip() for ln in item.resumen_md.splitlines() if ln.strip()
            )
            print(f"     Resumen: {first_lines[:240]}")

    print("\n" + "=" * 78)


def run_pipeline(args: argparse.Namespace) -> int:
    """Orquesta seed, monitores, deduplicación, resumen/clasificación y persistencia."""
    load_dotenv()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    only: OnlyFilter = args.only
    dry_run: bool = args.dry_run
    client: Optional[Any] = None
    seeded_count = 0

    if dry_run:
        sources: list[RadarSource] = get_initial_sources(only=only)
        if args.seed_sources:
            seeded_count = len(sources)
            logger.info("[dry-run] Catálogo inicial de %d fuente(s) listo para seed.", seeded_count)
    else:
        client = create_supabase_client()
        if args.seed_sources:
            seeded = seed_sources(client, only=only)
            seeded_count = len(seeded)
            logger.info("Seed idempotente completado: %d fuente(s) en `radar_fuentes`.", seeded_count)

        sources = fetch_active_sources(client, only=only)
        if not sources:
            logger.warning(
                "No se encontraron fuentes activas en `radar_fuentes` para `--only %s`. "
                "Ejecuta con `--seed-sources` para sembrar el catálogo inicial.",
                only,
            )
            return 0

    official_sources = [s for s in sources if s.tipo in ("web_oficial", "bocm")]
    youtube_sources = [s for s in sources if s.tipo == "youtube_channel"]

    # Pre-cargar external_id conocidos para evitar descargar subtítulos de vídeos ya guardados
    monitor_results: list[MonitorResult] = []
    if official_sources:
        monitor_results.extend(
            run_official_monitors(official_sources, force_emit=dry_run)
        )

    if youtube_sources:
        monitor_results.extend(
            run_youtube_monitors(
                youtube_sources,
                max_videos=args.max_videos,
                max_age_days=args.max_age_days,
                enable_yt_dlp=not args.no_yt_dlp,
            )
        )

    # Deduplicar candidatos tanto dentro de la misma ejecución como contra `radar_items`
    all_candidates = []
    seen_in_run: set[str] = set()
    for result in monitor_results:
        for cand in result.candidates:
            if cand.external_id in seen_in_run:
                continue
            seen_in_run.add(cand.external_id)
            all_candidates.append(cand)

    existing_ids: set[str] = set()
    if client is not None and all_candidates:
        existing_ids = fetch_existing_external_ids(
            client, [c.external_id for c in all_candidates]
        )

    new_candidates = [c for c in all_candidates if c.external_id not in existing_ids]
    skipped_duplicates = len(all_candidates) - len(new_candidates)

    # Resumir y clasificar con cascada Gemini (con fallback extractivo obligatorio)
    summarizer = RadarSummarizer()
    items: list[RadarItemRecord] = []
    discarded_by_ai = 0

    for candidate in new_candidates:
        record = summarizer.summarize(candidate)
        if record is None:
            discarded_by_ai += 1
            continue
        items.append(record)

    persisted_count = 0
    now_iso = datetime.now(timezone.utc).isoformat()
    if client is not None:
        if items:
            persisted_count = insert_new_radar_items(client, items)
        for result in monitor_results:
            if result.ok and result.source.id:
                update_source_state(
                    client,
                    source_id=result.source.id,
                    ultimo_hash_o_id=result.new_hash_or_id,
                    ultima_revision=now_iso,
                )

    if args.json:
        output = {
            "dry_run": dry_run,
            "only": only,
            "gemini_available": summarizer.gemini_available,
            "gemini_models": list(summarizer.models),
            "seeded_sources": seeded_count,
            "sources": [
                {
                    "nombre": r.source.nombre,
                    "tipo": r.source.tipo,
                    "url_o_channel_id": r.source.url_o_channel_id,
                    "ok": r.ok,
                    "status_code": r.status_code,
                    "changed": r.changed,
                    "new_hash_or_id": r.new_hash_or_id,
                    "candidates_found": len(r.candidates),
                    "message": r.message,
                    "error": r.error,
                }
                for r in monitor_results
            ],
            "stats": {
                "items_ready": len(items),
                "skipped_duplicates": skipped_duplicates,
                "discarded_by_ai": discarded_by_ai,
                "persisted": persisted_count,
            },
            "items": [item.to_supabase_dict() for item in items],
        }
        print(json.dumps(output, ensure_ascii=False, indent=2))
    else:
        _print_human_report(
            only=only,
            dry_run=dry_run,
            seeded_count=seeded_count,
            gemini_available=summarizer.gemini_available,
            gemini_models=summarizer.models,
            monitor_results=monitor_results,
            items=items,
            persisted_count=persisted_count,
            skipped_duplicates=skipped_duplicates,
            discarded_by_ai=discarded_by_ai,
        )

    # Fallar el proceso únicamente si TODAS las fuentes fallaron a la vez
    if monitor_results and all(not r.ok for r in monitor_results):
        logger.error("Todas las fuentes fallaron en esta ejecución.")
        return 1
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    return run_pipeline(args)


if __name__ == "__main__":
    raise SystemExit(main())
