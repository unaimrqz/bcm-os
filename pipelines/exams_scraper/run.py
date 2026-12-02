#!/usr/bin/env python3
"""CLI del scraper e ingestor autónomo de exámenes oficiales CBCM (2018–2026).

Uso:
    python3 pipelines/exams_scraper/run.py --work-dir /tmp/bcm_exams --dry-run
    python3 pipelines/exams_scraper/run.py --work-dir /tmp/bcm_exams --local-dir /ruta/drive
    python3 -m pipelines.exams_scraper --work-dir /tmp/bcm_exams
"""

from __future__ import annotations

import argparse
import json
import logging
import shutil
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv

# Permitir ejecución directa (`python3 pipelines/exams_scraper/run.py`) o como módulo
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.exams_scraper.discovery import (
        build_exam_bundles,
        discover_and_download_web_pdfs,
        discover_local_pdfs,
    )
    from pipelines.exams_scraper.epigrafe_mapper import EpigrafeMapper
    from pipelines.exams_scraper.models import (
        DiscoveredPdf,
        ExamBundle,
        PreguntaRecord,
        TEMAS_CATALOG,
        VALID_ORIGEN_OFICIAL,
        compute_enunciado_hash,
        detect_trampa_literal,
    )
    from pipelines.exams_scraper.parser import (
        CrossReferenceStats,
        CrossReferencedQuestion,
        cross_reference_exam,
        parse_cuestionario_pdf,
        parse_plantilla_pdf,
    )
    from pipelines.exams_scraper.storage import (
        create_supabase_client,
        fetch_existing_question_hashes,
        fetch_temas_and_epigrafes,
        upsert_preguntas,
    )
else:
    from .discovery import (
        build_exam_bundles,
        discover_and_download_web_pdfs,
        discover_local_pdfs,
    )
    from .epigrafe_mapper import EpigrafeMapper
    from .models import (
        DiscoveredPdf,
        ExamBundle,
        PreguntaRecord,
        TEMAS_CATALOG,
        VALID_ORIGEN_OFICIAL,
        compute_enunciado_hash,
        detect_trampa_literal,
    )
    from .parser import (
        CrossReferenceStats,
        CrossReferencedQuestion,
        cross_reference_exam,
        parse_cuestionario_pdf,
        parse_plantilla_pdf,
    )
    from .storage import (
        create_supabase_client,
        fetch_existing_question_hashes,
        fetch_temas_and_epigrafes,
        upsert_preguntas,
    )

logger = logging.getLogger("pipelines.exams_scraper")


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="exams_scraper",
        description=(
            "Scraper e ingestor autónomo de cuestionarios oficiales y plantillas correctoras "
            "de Bombero Especialista Conductor CAM (2018–2026)."
        ),
    )
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=Path("/tmp/bcm_exams"),
        help="Directorio temporal donde descargar los PDFs oficiales descubiertos (por defecto: /tmp/bcm_exams).",
    )
    parser.add_argument(
        "--local-dir",
        type=Path,
        default=None,
        help="Directorio local opcional (p. ej. Drive) con PDFs extra para complementar sin duplicar.",
    )
    parser.add_argument(
        "--years",
        type=str,
        default=None,
        help="Filtro opcional de años separados por coma (p. ej. 2018,2019,2023,2025,2026).",
    )
    parser.add_argument(
        "--skip-web",
        action="store_true",
        help="Omite el rastreo web y procesa únicamente `--local-dir`.",
    )
    parser.add_argument(
        "--include-all-reserves",
        action="store_true",
        help="Incluye también preguntas de reserva no activadas por anulaciones (por defecto solo activadas).",
    )
    parser.add_argument(
        "--only-definitive",
        action="store_true",
        help="Ingesta únicamente exámenes que dispongan de plantilla correctora definitiva.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Ejecuta descubrimiento, parseo, cruce y mapeo sin escribir en Supabase.",
    )
    parser.add_argument(
        "--cleanup",
        action="store_true",
        help="Borra `--work-dir` al finalizar la ejecución.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emite el informe final en formato JSON.",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Activa logs detallados (nivel DEBUG).",
    )
    return parser


def _parse_years_filter(raw: Optional[str]) -> Optional[set[int]]:
    if not raw:
        return None
    years: set[int] = set()
    for part in raw.split(","):
        p = part.strip()
        if p.isdigit():
            years.add(int(p))
    return years or None


def _build_explicacion(
    bundle: ExamBundle,
    xref: CrossReferencedQuestion,
    tema_id: int,
    epigrafe_codigo: Optional[str],
    epigrafe_titulo: Optional[str],
) -> str:
    """Construye la explicación trazable con año, orden, estado de plantilla y reserva activada."""
    call_label = "Llamamiento extraordinario" if bundle.call_type == "extraordinario" else "Llamamiento ordinario"
    plantilla_label = "Plantilla definitiva" if xref.plantilla_definitiva else "Plantilla provisional"
    reserva_tag = " · Reserva activada" if xref.es_reserva_activada else ""
    origin_tag = f"[{bundle.etiqueta_origen_anio} · Orden {bundle.orden} · {call_label} · Pregunta {xref.question.numero}{reserva_tag} · {plantilla_label}]"

    tema_name = TEMAS_CATALOG.get(tema_id, f"Tema {tema_id}")
    if epigrafe_codigo and epigrafe_titulo:
        ref_line = (
            f"Respuesta oficial verificada: opción {xref.correcta}. "
            f"Referencia del temario oficial: Tema {tema_id} ({tema_name}) — Epígrafe {epigrafe_codigo} ({epigrafe_titulo})."
        )
    else:
        ref_line = (
            f"Respuesta oficial verificada: opción {xref.correcta}. "
            f"Tema asignado: Tema {tema_id} ({tema_name})."
        )

    return f"{origin_tag}\n{ref_line}"


def _build_pregunta_records(
    bundle: ExamBundle,
    verified: list[CrossReferencedQuestion],
    mapper: EpigrafeMapper,
    seen_hashes: dict[str, tuple[str, str, str, str]],
) -> tuple[list[PreguntaRecord], int]:
    """Convierte preguntas verificadas en `PreguntaRecord` deduplicados por `hash_dedup`."""
    records: list[PreguntaRecord] = []
    dedup_skipped = 0

    for xref in verified:
        q = xref.question
        base_hash = compute_enunciado_hash(q.enunciado)
        opt_sig = (
            compute_enunciado_hash(q.opcion_a),
            compute_enunciado_hash(q.opcion_b),
            compute_enunciado_hash(q.opcion_c),
            compute_enunciado_hash(q.opcion_d),
        )

        # Deduplicación inteligente:
        # - Si ya existe el mismo enunciado con las mismas opciones -> duplicado real (omitir).
        # - Si el enunciado es genérico (p. ej. "Señale la respuesta correcta:") pero las opciones
        #   son completamente distintas -> diferenciar el hash con las opciones para no perder una pregunta oficial.
        final_hash = base_hash
        if base_hash in seen_hashes:
            if seen_hashes[base_hash] == opt_sig:
                dedup_skipped += 1
                continue
            final_hash = compute_enunciado_hash(
                f"{q.enunciado} | {q.opcion_a} | {q.opcion_b} | {q.opcion_c} | {q.opcion_d}"
            )
            if final_hash in seen_hashes:
                dedup_skipped += 1
                continue

        seen_hashes[final_hash] = opt_sig

        mapping = mapper.map_question(q, xref.correcta)
        explicacion = _build_explicacion(
            bundle=bundle,
            xref=xref,
            tema_id=mapping.tema_id,
            epigrafe_codigo=mapping.epigrafe_codigo,
            epigrafe_titulo=mapping.epigrafe_titulo,
        )

        records.append(
            PreguntaRecord(
                tema_id=mapping.tema_id,
                epigrafe_id=mapping.epigrafe_id,
                enunciado=q.enunciado,
                opcion_a=q.opcion_a,
                opcion_b=q.opcion_b,
                opcion_c=q.opcion_c,
                opcion_d=q.opcion_d,
                correcta=xref.correcta,
                explicacion=explicacion,
                cita_literal=mapping.cita_literal,
                origen=VALID_ORIGEN_OFICIAL,
                es_trampa_literal=detect_trampa_literal(q.enunciado),
                dificultad=3,
                estado="activa",
                hash_dedup=final_hash,
                meta_year=bundle.year,
                meta_orden=bundle.orden,
                meta_numero=q.numero,
                meta_es_reserva_activada=xref.es_reserva_activada,
                meta_plantilla_definitiva=xref.plantilla_definitiva,
                meta_score=mapping.score,
            )
        )

    return records, dedup_skipped


def _print_human_report(
    *,
    dry_run: bool,
    pages: list[str],
    pdfs: list[DiscoveredPdf],
    bundles: list[ExamBundle],
    bundle_stats: list[CrossReferenceStats],
    epigrafes_count: int,
    records: list[PreguntaRecord],
    dedup_in_run: int,
    already_in_db: int,
    persisted: int,
    warnings: list[str],
) -> None:
    mode = "DRY-RUN (sin escritura en Supabase)" if dry_run else "PRODUCCIÓN (Supabase)"
    print("=" * 80)
    print(f"BCM-OS EXAMS SCRAPER | Modo: {mode}")
    print(f"Índice Supabase cargado: {epigrafes_count} epígrafes en 35 temas")
    print("=" * 80)

    print(f"\n[1] Portales oficiales rastreados ({len(pages)}):")
    for p in pages:
        print(f"  - {p}")

    print(f"\n[2] PDFs oficiales descubiertos/descargados ({len(pdfs)}):")
    for pdf in pdfs:
        src_tag = "LOCAL" if pdf.is_local_only else "WEB"
        fname = pdf.local_path.name if pdf.local_path else "-"
        print(
            f"  - [{src_tag:5}] {pdf.year} | Orden {pdf.orden:9s} | {pdf.call_type:14s} | "
            f"{pdf.kind:22s} | {fname}"
        )

    print(f"\n[3] Cruce Cuestionario × Plantilla ({len(bundles)} convocatorias/llamamientos):")
    stats_by_id = {st.bundle_id: st for st in bundle_stats}
    for b in bundles:
        st = stats_by_id.get(b.bundle_id)
        if not st:
            continue
        pl_type = "DEFINITIVA" if st.plantilla_definitiva else "PROVISIONAL"
        print(
            f"  - {b.bundle_id:34s} | {pl_type:11s} | parseadas={st.parsed_questions:3d} | "
            f"anuladas={st.annulled_titular:2d} | reservas_act={st.reserves_activated:2d} | "
            f"verificadas={st.verified_total:3d} | faltan_plantilla={st.missing_in_plantilla}"
        )

    with_ep = sum(1 for r in records if r.epigrafe_id is not None)
    with_cita = sum(1 for r in records if r.cita_literal is not None)
    by_year = Counter(r.meta_year for r in records)
    by_tema = Counter(r.tema_id for r in records)

    print(
        f"\n[4] Resumen global:\n"
        f"  - Preguntas limpias verificadas (únicas en ejecución): {len(records)}\n"
        f"  - Duplicadas dentro de la ejecución omitidas:          {dedup_in_run}\n"
        f"  - Ya existentes en Supabase (`hash_dedup`):            {already_in_db}\n"
        f"  - Insertadas en `preguntas` (`oficial_tribunal`):      {persisted}\n"
        f"  - Con `epigrafe_id` exacto asignado:                   {with_ep}/{len(records)}\n"
        f"  - Con `cita_literal` verificada del temario:           {with_cita}/{len(records)}"
    )

    if by_year:
        yr_str = ", ".join(f"{yr}: {cnt}" for yr, cnt in sorted(by_year.items()))
        print(f"  - Distribución por año: {yr_str}")
    if by_tema:
        top_temas = ", ".join(f"T{tid}: {cnt}" for tid, cnt in sorted(by_tema.items()))
        print(f"  - Distribución por tema ({len(by_tema)}/35 temas cubiertos): {top_temas}")

    if records:
        print("\n[5] Muestra de preguntas verificadas y mapeadas:")
        for sample in records[:5]:
            ep_tag = f"ep={sample.epigrafe_id[:8]}" if sample.epigrafe_id else "sin epígrafe"
            print(
                f"  - [{sample.meta_year} · Q{sample.meta_numero} · Resp {sample.correcta}] "
                f"Tema {sample.tema_id} ({ep_tag}, score={sample.meta_score})"
            )
            print(f"    Enunciado: {sample.enunciado[:115]}")
            if sample.cita_literal:
                print(f"    Cita:      {sample.cita_literal[:115]}")

    if warnings:
        print(f"\n[6] Avisos ({len(warnings)}):")
        for w in warnings[:12]:
            print(f"  ! {w}")
        if len(warnings) > 12:
            print(f"  ... (+{len(warnings) - 12} avisos más)")

    print("=" * 80)


def run_pipeline(args: argparse.Namespace) -> int:
    """Orquesta descubrimiento, descarga, parseo, cruce, mapeo contra Supabase e ingesta."""
    load_dotenv()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    years_filter = _parse_years_filter(args.years)
    work_dir: Path = args.work_dir

    # Conectar a Supabase (en dry-run es opcional: si hay env vars carga los 1,175 epígrafes reales)
    client = create_supabase_client(optional=args.dry_run)
    epigrafes = []
    if client is not None:
        _temas, epigrafes = fetch_temas_and_epigrafes(client)
        logger.info("Cargados %d epígrafes desde Supabase para mapeo.", len(epigrafes))
    else:
        logger.warning(
            "Sin credenciales Supabase en --dry-run; se usará clasificación por anclas de 35 temas sin epigrafe_id."
        )

    mapper = EpigrafeMapper(epigrafes)

    # 1. Descubrimiento autónomo web + opcional `--local-dir`
    pages: list[str] = []
    pdfs: list[DiscoveredPdf] = []

    if not args.skip_web:
        pages, web_pdfs = discover_and_download_web_pdfs(
            work_dir=work_dir,
            years_filter=years_filter,
        )
        pdfs.extend(web_pdfs)

    if args.local_dir is not None:
        existing_file_hashes = {p.sha256 for p in pdfs if p.sha256}
        local_pdfs = discover_local_pdfs(
            local_dir=args.local_dir,
            existing_hashes=existing_file_hashes,
            years_filter=years_filter,
        )
        pdfs.extend(local_pdfs)

    bundles = build_exam_bundles(pdfs)

    # 2. Parsear y cruzar cada bundle (ordenando primero los más recientes y definitivos para
    #    que si una pregunta se repite entre años, prevalezca la más reciente con plantilla definitiva)
    bundles_ordered = sorted(
        bundles,
        key=lambda b: (b.has_definitive_plantilla, b.year, b.call_type == "ordinario"),
        reverse=True,
    )

    all_records: list[PreguntaRecord] = []
    bundle_stats: list[CrossReferenceStats] = []
    all_warnings: list[str] = []
    seen_hashes: dict[str, tuple[str, str, str, str]] = {}
    dedup_in_run = 0

    for bundle in bundles_ordered:
        if args.only_definitive and not bundle.has_definitive_plantilla:
            all_warnings.append(f"{bundle.bundle_id}: omitido por --only-definitive (solo plantilla provisional).")
            continue

        q_path = bundle.cuestionario.local_path
        pl_pdf = bundle.active_plantilla
        if q_path is None or pl_pdf is None or pl_pdf.local_path is None:
            all_warnings.append(f"{bundle.bundle_id}: sin par cuestionario+plantilla descargado.")
            continue

        questions, q_warnings = parse_cuestionario_pdf(q_path)
        all_warnings.extend(q_warnings)
        if not questions:
            bundle_stats.append(
                CrossReferenceStats(
                    bundle_id=bundle.bundle_id,
                    plantilla_definitiva=bundle.has_definitive_plantilla,
                    warnings=q_warnings,
                )
            )
            continue

        plantilla = parse_plantilla_pdf(pl_pdf.local_path, call_type=bundle.call_type)
        verified, stats = cross_reference_exam(
            questions=questions,
            plantilla=plantilla,
            bundle=bundle,
            include_all_reserves=args.include_all_reserves,
        )
        bundle_stats.append(stats)
        all_warnings.extend(stats.warnings)

        recs, skipped_dup = _build_pregunta_records(
            bundle=bundle,
            verified=verified,
            mapper=mapper,
            seen_hashes=seen_hashes,
        )
        dedup_in_run += skipped_dup
        all_records.extend(recs)

    # 3. Comprobar duplicados existentes en Supabase y persistir si no es `--dry-run`
    already_in_db = 0
    new_records = all_records
    if client is not None and all_records:
        existing_db_hashes = fetch_existing_question_hashes(
            client, [r.hash_dedup for r in all_records]
        )
        already_in_db = sum(1 for r in all_records if r.hash_dedup in existing_db_hashes)
        new_records = [r for r in all_records if r.hash_dedup not in existing_db_hashes]

    persisted = 0
    if not args.dry_run and client is not None and new_records:
        persisted = upsert_preguntas(client, new_records)

    # 4. Reporte
    if args.json:
        output = {
            "dry_run": args.dry_run,
            "pages_crawled": pages,
            "pdfs_downloaded": [
                {
                    "year": p.year,
                    "orden": p.orden,
                    "call_type": p.call_type,
                    "kind": p.kind,
                    "url": p.url,
                    "file": p.local_path.name if p.local_path else None,
                    "local_only": p.is_local_only,
                }
                for p in pdfs
            ],
            "bundles": [
                {
                    "bundle_id": st.bundle_id,
                    "plantilla_definitiva": st.plantilla_definitiva,
                    "parsed_questions": st.parsed_questions,
                    "annulled_titular": st.annulled_titular,
                    "reserves_activated": st.reserves_activated,
                    "reserves_unactivated_skipped": st.reserves_unactivated_skipped,
                    "missing_in_plantilla": st.missing_in_plantilla,
                    "verified_total": st.verified_total,
                }
                for st in bundle_stats
            ],
            "stats": {
                "epigrafes_indexed": len(epigrafes),
                "verified_unique": len(all_records),
                "dedup_in_run": dedup_in_run,
                "already_in_db": already_in_db,
                "persisted": persisted,
                "with_epigrafe_id": sum(1 for r in all_records if r.epigrafe_id is not None),
                "with_cita_literal": sum(1 for r in all_records if r.cita_literal is not None),
            },
            "warnings": all_warnings,
        }
        print(json.dumps(output, ensure_ascii=False, indent=2))
    else:
        _print_human_report(
            dry_run=args.dry_run,
            pages=pages,
            pdfs=pdfs,
            bundles=bundles_ordered,
            bundle_stats=bundle_stats,
            epigrafes_count=len(epigrafes),
            records=all_records,
            dedup_in_run=dedup_in_run,
            already_in_db=already_in_db,
            persisted=persisted,
            warnings=all_warnings,
        )

    if args.cleanup and work_dir.exists():
        shutil.rmtree(work_dir, ignore_errors=True)
        logger.info("Directorio temporal eliminado: %s", work_dir)

    return 0


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    return run_pipeline(args)


if __name__ == "__main__":
    raise SystemExit(main())
