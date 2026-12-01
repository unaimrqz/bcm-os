#!/usr/bin/env python3
"""CLI del ingestor de los 35 PDFs oficiales del Temario BCM 2026 (Ticket T1.2a).

Uso:
    python3 -m pipelines.pdf_ingestor --source-dir /ruta/pdfs --temas 4,6 --dry-run
    python3 pipelines/pdf_ingestor/ingest.py --temas 1,4,5,6
    python3 pipelines/pdf_ingestor/ingest.py --temas all
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

# Permitir ejecución directa (`python3 pipelines/pdf_ingestor/ingest.py`) o como módulo (`python3 -m pipelines.pdf_ingestor`)
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.pdf_ingestor.corrections_parser import parse_corrections_pdf
    from pipelines.pdf_ingestor.index_parser import parse_intro_epigrafes
    from pipelines.pdf_ingestor.models import CorrectionEntry, TemaParseResult, TemaStructureRef
    from pipelines.pdf_ingestor.segmenter import parse_tema_pdf
    from pipelines.pdf_ingestor.supabase_writer import upsert_epigrafes
else:
    from .corrections_parser import parse_corrections_pdf
    from .index_parser import parse_intro_epigrafes
    from .models import CorrectionEntry, TemaParseResult, TemaStructureRef
    from .segmenter import parse_tema_pdf
    from .supabase_writer import upsert_epigrafes

TEMA_FILENAME_RE = re.compile(r"^tema\s*0?(\d{1,2})\b.*\.pdf$", re.IGNORECASE)


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def resolve_default_source_dir() -> Optional[Path]:
    """Resuelve `${BCM_DATA_DIR}/Nuevo Temario BCM 2026` desde variables de entorno."""
    bcm_data_dir = os.getenv("BCM_DATA_DIR")
    if not bcm_data_dir:
        return None
    return Path(bcm_data_dir).expanduser() / "Nuevo Temario BCM 2026"


def parse_temas_arg(raw: str) -> list[int]:
    """Parsea `--temas`: `'all'`, `'4,6'`, `'1,4,5,6'`, `'1-9'`."""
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


def discover_source_files(
    source_dir: Path,
) -> tuple[Optional[Path], Optional[Path], dict[int, Path]]:
    """Localiza en `source_dir` (solo nivel superior, ignorando subcarpetas) los PDFs oficiales."""
    if not source_dir.exists() or not source_dir.is_dir():
        raise FileNotFoundError(f"El directorio origen no existe o no es una carpeta: {source_dir}")

    intro_pdf: Optional[Path] = None
    corrections_pdf: Optional[Path] = None
    tema_pdfs: dict[int, Path] = {}

    for entry in sorted(source_dir.iterdir()):
        if not entry.is_file() or entry.suffix.lower() != ".pdf":
            continue

        norm_name = _strip_accents(entry.name)
        if norm_name.startswith("00") and "introduc" in norm_name:
            intro_pdf = entry
            continue
        if norm_name.startswith("00") and "correccion" in norm_name:
            corrections_pdf = entry
            continue

        m = TEMA_FILENAME_RE.match(entry.name)
        if m:
            tema_num = int(m.group(1))
            if 1 <= tema_num <= 35:
                # Si hubiera más de una versión (ej. _v2), preferir el orden alfabético más reciente
                tema_pdfs[tema_num] = entry

    return intro_pdf, corrections_pdf, tema_pdfs


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pdf_ingestor",
        description="Ingestor de los 35 PDFs oficiales del Temario BCM 2026 hacia `epigrafes` en Supabase.",
    )
    parser.add_argument(
        "--source-dir",
        type=Path,
        default=None,
        help="Directorio con los PDFs oficiales (por defecto: ${BCM_DATA_DIR}/Nuevo Temario BCM 2026).",
    )
    parser.add_argument(
        "--temas",
        type=str,
        default="all",
        help="Temas a procesar: 'all' o lista/rangos separados por comas (ej. '4,6', '1,4,5,6', '1-9').",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Imprime el resultado en stdout sin escribir en Supabase.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="output_json",
        help="En modo --dry-run, emite el resultado completo en formato JSON.",
    )
    return parser


def print_dry_run_report(
    results: list[TemaParseResult],
    all_corrections: list[CorrectionEntry],
    intro_pdf: Optional[Path],
    corrections_pdf: Optional[Path],
) -> None:
    """Imprime un informe claro en stdout con epígrafes, caracteres, validación y correcciones."""
    print("=" * 88)
    print("BCM-OS · PDF INGESTOR (DRY-RUN — sin escritura en Supabase)")
    print("=" * 88)
    print(f"Referencia estructura : {intro_pdf.name if intro_pdf else 'NO ENCONTRADA'}")
    print(
        f"Correcciones 2026     : {corrections_pdf.name if corrections_pdf else 'NO ENCONTRADA'} "
        f"({len(all_corrections)} entradas parseadas)"
    )

    if all_corrections:
        print("\nCatálogo parseado de `00. Correcciones 2026.pdf`:")
        for c in all_corrections:
            target = f"Punto {c.codigo_objetivo}" if c.codigo_objetivo else "General/Norma"
            print(f"  - Tema {c.tema_id:02d} [{target}]: {c.texto}")

    total_epigrafes = 0
    total_chars = 0
    total_matched_corr = 0

    for res in results:
        tema_chars = sum(len(e.contenido_md) for e in res.epigrafes)
        total_epigrafes += len(res.epigrafes)
        total_chars += tema_chars
        total_matched_corr += len(res.matched_corrections)

        print("\n" + "-" * 88)
        print(
            f"TEMA {res.tema_id:02d} | {Path(res.pdf_path).name} | "
            f"{res.total_pages} págs | modo={res.validation.mode} | "
            f"{len(res.epigrafes)} epígrafes | {tema_chars:,} chars"
        )
        print("-" * 88)

        for note in res.validation.notes:
            print(f"  [OK] {note}")
        for warn in res.validation.warnings:
            print(f"  [WARN] {warn}")

        print(f"\n  {'#':>3}  {'Código':<10} {'Pág':>3}  {'Chars':>7}  {'Corr':<4}  Título")
        print(f"  {'---':>3}  {'----------':<10} {'---':>3}  {'-------':>7}  {'----':<4}  {'------'}")
        for ep in res.epigrafes:
            corr_flag = "SÍ" if ep.correccion_oficial else "-"
            print(
                f"  {ep.orden:>3}  {ep.codigo_jerarquico:<10} {ep.pagina_pdf:>3}  "
                f"{len(ep.contenido_md):>7}  {corr_flag:<4}  {ep.titulo}"
            )

        if res.matched_corrections:
            print("\n  Correcciones oficiales emparejadas:")
            for code, text in res.matched_corrections:
                print(f"    -> [{code}] {text}")
        else:
            print("\n  Correcciones oficiales emparejadas: ninguna para este tema en 00. Correcciones 2026.pdf.")

    print("\n" + "=" * 88)
    print(
        f"RESUMEN: {len(results)} tema(s) | {total_epigrafes} epígrafes | "
        f"{total_chars:,} chars totales | {total_matched_corr} correcciones emparejadas"
    )
    print("=" * 88)


def print_dry_run_json(
    results: list[TemaParseResult],
    all_corrections: list[CorrectionEntry],
) -> None:
    payload = {
        "corrections_catalog": [
            {
                "tema_id": c.tema_id,
                "tema_titulo": c.tema_titulo,
                "codigo_objetivo": c.codigo_objetivo,
                "texto": c.texto,
            }
            for c in all_corrections
        ],
        "temas": [
            {
                "tema_id": res.tema_id,
                "pdf_path": res.pdf_path,
                "total_pages": res.total_pages,
                "mode": res.validation.mode,
                "validation": {
                    "is_valid": res.validation.is_valid,
                    "expected_codes_matched": res.validation.expected_codes_matched,
                    "expected_codes_missing": res.validation.expected_codes_missing,
                    "notes": res.validation.notes,
                    "warnings": res.validation.warnings,
                },
                "matched_corrections": [
                    {"codigo_jerarquico": code, "correccion_oficial": text}
                    for code, text in res.matched_corrections
                ],
                "epigrafes": [
                    {
                        "orden": e.orden,
                        "codigo_jerarquico": e.codigo_jerarquico,
                        "titulo": e.titulo,
                        "pagina_pdf": e.pagina_pdf,
                        "chars": len(e.contenido_md),
                        "correccion_oficial": e.correccion_oficial,
                        "contenido_md": e.contenido_md,
                    }
                    for e in res.epigrafes
                ],
            }
            for res in results
        ],
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def main(argv: Optional[list[str]] = None) -> int:
    # Cargar `.env` desde la raíz del repositorio si existe
    repo_root = Path(__file__).resolve().parents[2]
    load_dotenv(repo_root / ".env")
    load_dotenv()

    parser = build_arg_parser()
    args = parser.parse_args(argv)

    source_dir: Optional[Path] = args.source_dir
    if source_dir is None:
        source_dir = resolve_default_source_dir()
    if source_dir is None:
        parser.error(
            "Debes especificar `--source-dir` o definir la variable de entorno `BCM_DATA_DIR`."
        )

    try:
        requested_temas = parse_temas_arg(args.temas)
    except (ValueError, argparse.ArgumentTypeError) as exc:
        parser.error(str(exc))

    try:
        intro_pdf, corrections_pdf, tema_pdfs = discover_source_files(source_dir)
    except FileNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    structure_refs: dict[int, TemaStructureRef] = {}
    if intro_pdf is not None:
        structure_refs = parse_intro_epigrafes(intro_pdf)

    all_corrections: list[CorrectionEntry] = []
    if corrections_pdf is not None:
        all_corrections = parse_corrections_pdf(corrections_pdf)

    results: list[TemaParseResult] = []
    missing_temas: list[int] = []

    for tema_id in requested_temas:
        pdf_path = tema_pdfs.get(tema_id)
        if pdf_path is None:
            missing_temas.append(tema_id)
            continue

        result = parse_tema_pdf(
            tema_id=tema_id,
            pdf_path=pdf_path,
            structure_ref=structure_refs.get(tema_id),
            corrections=all_corrections,
        )
        results.append(result)

    if missing_temas:
        print(
            f"[AVISO] No se encontraron PDFs en {source_dir} para los temas: "
            f"{', '.join(str(t) for t in missing_temas)}",
            file=sys.stderr,
        )

    if not results:
        print("Error: no se procesó ningún PDF de tema.", file=sys.stderr)
        return 1

    if args.dry_run:
        if args.output_json:
            print_dry_run_json(results, all_corrections)
        else:
            print_dry_run_report(results, all_corrections, intro_pdf, corrections_pdf)
        return 0

    # Modo real: upsert idempotente en Supabase
    total_upserted = 0
    for res in results:
        count = upsert_epigrafes(res.epigrafes)
        total_upserted += count
        print(
            f"[OK] Tema {res.tema_id:02d} ({Path(res.pdf_path).name}): "
            f"{count} epígrafes sincronizados en `epigrafes` "
            f"({len(res.matched_corrections)} correcciones aplicadas)."
        )

    print(f"Total sincronizado en Supabase: {total_upserted} epígrafes ({len(results)} temas).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
