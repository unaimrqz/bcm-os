#!/usr/bin/env python3
"""CLI para validar e ingerir de forma idempotente lotes de `preguntas` y `fsrs_cards` en Supabase.

Uso:
    python3 pipelines/question_factory/ingest_batch.py --input lote.json --strict-literal --dry-run
    python3 pipelines/question_factory/ingest_batch.py --input lote.json --temas 4,5,6 --strict-literal
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.question_factory.supabase_io import (
        create_supabase_client,
        fetch_epigrafes,
        load_epigrafes_from_json,
        parse_temas_arg,
        upsert_flashcards_cloze,
        upsert_preguntas,
    )
    from pipelines.question_factory.validator import (
        format_validation_summary,
        infer_temas_from_items,
        parse_batch_payload,
        validate_batch,
    )
else:
    from .supabase_io import (
        create_supabase_client,
        fetch_epigrafes,
        load_epigrafes_from_json,
        parse_temas_arg,
        upsert_flashcards_cloze,
        upsert_preguntas,
    )
    from .validator import (
        format_validation_summary,
        infer_temas_from_items,
        parse_batch_payload,
        validate_batch,
    )


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="question_factory.ingest_batch",
        description=(
            "Valida contra los epígrafes reales de Supabase y ejecuta upsert idempotente "
            "en `preguntas` (por `hash_dedup`) y `fsrs_cards` (flashcards cloze atómicas)."
        ),
    )
    parser.add_argument(
        "--input",
        "-i",
        type=Path,
        action="append",
        default=[],
        help="Archivo(s) JSON con `{preguntas, flashcards}` o array de ítems (repetible).",
    )
    parser.add_argument(
        "--preguntas-file",
        type=Path,
        default=None,
        help="Archivo JSON específico con array de preguntas.",
    )
    parser.add_argument(
        "--flashcards-file",
        type=Path,
        default=None,
        help="Archivo JSON específico con array de flashcards cloze.",
    )
    parser.add_argument(
        "--temas",
        type=str,
        default=None,
        help="Temas cuyos epígrafes se descargan de Supabase (ej. '4,5,6'). Si se omite, se infieren.",
    )
    parser.add_argument(
        "--epigrafes-json",
        type=Path,
        default=None,
        help="En modo `--dry-run`, permite validar contra un volcado JSON local de epígrafes.",
    )
    parser.add_argument(
        "--strict-literal",
        action="store_true",
        help="Exige verificación literal exacta al 100%% (`score == 1.0`) en `cita_literal`.",
    )
    parser.add_argument(
        "--min-similarity",
        type=float,
        default=0.92,
        help="Umbral mínimo de coincidencia sustancial cuando no se usa `--strict-literal` (defecto: 0.92).",
    )
    parser.add_argument(
        "--allow-partial",
        action="store_true",
        help="Ingiere los ítems válidos aunque existan errores en otros ítems del lote (por defecto aborta).",
    )
    parser.add_argument(
        "--ignore-duplicates",
        action="store_true",
        help="En `preguntas`, ignora hashes ya existentes en lugar de actualizar sus campos.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Valida contra los epígrafes sin escribir en `preguntas` ni en `fsrs_cards`.",
    )
    return parser


def _load_all_inputs(
    input_files: list[Path],
    preguntas_file: Optional[Path],
    flashcards_file: Optional[Path],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    all_preguntas: list[dict[str, Any]] = []
    all_flashcards: list[dict[str, Any]] = []

    for path in input_files:
        raw = json.loads(path.read_text(encoding="utf-8"))
        pregs, cards = parse_batch_payload(raw)
        all_preguntas.extend(pregs)
        all_flashcards.extend(cards)

    if preguntas_file is not None:
        raw_p = json.loads(preguntas_file.read_text(encoding="utf-8"))
        if isinstance(raw_p, dict) and "preguntas" in raw_p:
            all_preguntas.extend(raw_p["preguntas"])
        elif isinstance(raw_p, list):
            all_preguntas.extend(raw_p)
        else:
            raise ValueError(f"{preguntas_file} no contiene una lista de preguntas válida.")

    if flashcards_file is not None:
        raw_f = json.loads(flashcards_file.read_text(encoding="utf-8"))
        if isinstance(raw_f, dict) and "flashcards" in raw_f:
            all_flashcards.extend(raw_f["flashcards"])
        elif isinstance(raw_f, list):
            all_flashcards.extend(raw_f)
        else:
            raise ValueError(f"{flashcards_file} no contiene una lista de flashcards válida.")

    return all_preguntas, all_flashcards


def main(argv: Optional[list[str]] = None) -> int:
    repo_root = Path(__file__).resolve().parents[2]
    load_dotenv(repo_root / ".env")
    load_dotenv()

    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if not args.input and args.preguntas_file is None and args.flashcards_file is None:
        parser.error("Debes indicar al menos `--input`, `--preguntas-file` o `--flashcards-file`.")

    try:
        preguntas_raw, flashcards_raw = _load_all_inputs(
            args.input,
            args.preguntas_file,
            args.flashcards_file,
        )
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        print(f"Error leyendo archivos de entrada: {exc}", file=sys.stderr)
        return 1

    if not preguntas_raw and not flashcards_raw:
        print("Error: el lote de entrada está vacío (0 preguntas y 0 flashcards).", file=sys.stderr)
        return 1

    client = None
    if args.epigrafes_json is not None and args.dry_run:
        epigrafes = load_epigrafes_from_json(args.epigrafes_json)
    else:
        temas = (
            parse_temas_arg(args.temas)
            if args.temas
            else infer_temas_from_items(preguntas_raw, flashcards_raw)
        )
        client = create_supabase_client()
        epigrafes = fetch_epigrafes(client, temas=temas or None)

    report = validate_batch(
        preguntas_raw,
        flashcards_raw,
        epigrafes,
        strict_literal=args.strict_literal,
        min_similarity=args.min_similarity,
    )
    print(format_validation_summary(report))

    if not report.is_clean and not args.allow_partial:
        print(
            "[ABORTADO] El validador detectó errores. Corrige los ítems rechazados antes de subir "
            "(o usa `--allow-partial` explícitamente).",
            file=sys.stderr,
        )
        return 1

    if args.dry_run:
        print("[DRY-RUN] Validación superada. No se realizaron escrituras en Supabase.")
        return 0

    if client is None:
        client = create_supabase_client()

    upserted_q, skipped_q = upsert_preguntas(
        client,
        report.valid_preguntas,
        ignore_duplicates=args.ignore_duplicates,
    )
    inserted_f, skipped_f = upsert_flashcards_cloze(
        client,
        report.valid_flashcards,
    )

    print(
        f"[OK] Upsert en `preguntas`  : {upserted_q} sincronizadas "
        f"({skipped_q} duplicadas omitidas)."
    )
    print(
        f"[OK] Upsert en `fsrs_cards` : {inserted_f} flashcards cloze nuevas "
        f"({skipped_f} ya existentes preservadas)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
