#!/usr/bin/env python3
"""CLI del pipeline lossless de extracción y publicación de figuras en Supabase Storage.

Uso:
    python3 -m pipelines.pdf_assets --source-dir /tmp/bcm_assets_pdfs --temas all --dry-run
    python3 -m pipelines.pdf_assets --source-dir /tmp/bcm_assets_pdfs --temas 1-35
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Optional

import requests

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.pdf_assets.extractor import extract_tema_figures
    from pipelines.pdf_assets.mapper import map_figures_to_epigrafes
    from pipelines.pdf_assets.models import EpigrafeTarget, TemaAssetsResult
    from pipelines.pdf_assets.storage_sync import (
        BUCKET_NAME,
        build_supabase_client,
        ensure_public_bucket,
        fetch_epigrafes_by_tema,
        inject_figures_block,
        strip_figures_block,
        update_epigrafes_with_figures,
        upload_figures_to_storage,
    )
else:
    from .extractor import extract_tema_figures
    from .mapper import map_figures_to_epigrafes
    from .models import EpigrafeTarget, TemaAssetsResult
    from .storage_sync import (
        BUCKET_NAME,
        build_supabase_client,
        ensure_public_bucket,
        fetch_epigrafes_by_tema,
        inject_figures_block,
        strip_figures_block,
        update_epigrafes_with_figures,
        upload_figures_to_storage,
    )

TEMA_FILENAME_RE = re.compile(r"^tema\s*0?(\d{1,2})\b.*\.pdf$", re.IGNORECASE)


def parse_temas_arg(raw: str) -> list[int]:
    """Parsea `--temas`: `'all'`, `'8,15,22'`, `'1-35'`."""
    value = raw.strip().lower()
    if value == "all":
        return list(range(1, 36))

    selected: set[int] = set()
    for token in value.split(","):
        tok = token.strip()
        if not tok:
            continue
        if "-" in tok:
            start_s, end_s = tok.split("-", 1)
            start, end = int(start_s), int(end_s)
            if start > end or start < 1 or end > 35:
                raise argparse.ArgumentTypeError(f"Rango de temas inválido: '{tok}' (1..35)")
            selected.update(range(start, end + 1))
        else:
            num = int(tok)
            if not (1 <= num <= 35):
                raise argparse.ArgumentTypeError(f"Tema fuera de rango: {num} (1..35)")
            selected.add(num)

    if not selected:
        raise argparse.ArgumentTypeError("Debes indicar al menos un tema o 'all'.")
    return sorted(selected)


def discover_tema_pdfs(source_dir: Path) -> dict[int, Path]:
    """Localiza los PDFs oficiales `Tema XX ... .pdf` en `source_dir`."""
    if not source_dir.exists() or not source_dir.is_dir():
        raise FileNotFoundError(f"Directorio origen no válido: {source_dir}")

    tema_pdfs: dict[int, Path] = {}
    for entry in sorted(source_dir.iterdir()):
        if not entry.is_file() or entry.suffix.lower() != ".pdf":
            continue
        m = TEMA_FILENAME_RE.match(entry.name)
        if m:
            tema_id = int(m.group(1))
            if 1 <= tema_id <= 35:
                tema_pdfs[tema_id] = entry
    return tema_pdfs


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pdf_assets",
        description="Extrae figuras/diagramas lossless de los 35 PDFs oficiales, los sube a Supabase Storage y los enlaza en `epigrafes.contenido_md`.",
    )
    parser.add_argument(
        "--source-dir",
        type=Path,
        required=True,
        help="Directorio con los PDFs oficiales descargados.",
    )
    parser.add_argument(
        "--temas",
        type=str,
        default="all",
        help="Temas a procesar: 'all', lista ('8,15,22') o rangos ('1-35').",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Extrae, mapea y valida sin subir a Storage ni escribir en `epigrafes`.",
    )
    parser.add_argument(
        "--no-db",
        action="store_true",
        help="En modo --dry-run, omite la consulta a Supabase para el mapeo de epígrafes.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="output_json",
        help="Emite el informe detallado en JSON.",
    )
    parser.add_argument(
        "--verify-urls",
        type=int,
        default=3,
        help="Número de URLs públicas a comprobar vía HTTP GET 200 tras subir (por defecto: 3).",
    )
    return parser


def print_summary_table(results: list[TemaAssetsResult], dry_run: bool) -> None:
    mode = "DRY-RUN (sin escritura)" if dry_run else f"SYNC REAL -> bucket `{BUCKET_NAME}`"
    print("=" * 104)
    print(f"BCM-OS · PDF ASSETS LOSSLESS PIPELINE · {mode}")
    print("=" * 104)
    header = (
        f"{'Tema':<5} {'Págs':>4} {'Figs':>4} {'JPG':>4} {'PNG':>4} {'Comp':>4} {'Vec':>4} "
        f"{'VTab':>4} {'RepH':>4} {'Noise':>5} {'MB':>7} {'EpUpd':>5}  PDF"
    )
    print(header)
    print("-" * 104)

    tot_figs = 0
    tot_jpg = 0
    tot_png = 0
    tot_comp = 0
    tot_vec = 0
    tot_vtab = 0
    tot_bytes = 0
    tot_ep_upd = 0

    for r in results:
        bk = r.by_kind
        n_jpg = bk.get("raster_jpg", 0)
        n_png = bk.get("raster_png", 0)
        n_comp = bk.get("composite_png", 0)
        n_vec = bk.get("vector_png", 0)
        n_vtab = bk.get("visual_table_png", 0)
        mb = r.total_bytes / (1024 * 1024)

        tot_figs += len(r.figures)
        tot_jpg += n_jpg
        tot_png += n_png
        tot_comp += n_comp
        tot_vec += n_vec
        tot_vtab += n_vtab
        tot_bytes += r.total_bytes
        tot_ep_upd += r.epigrafes_updated

        print(
            f"T{r.tema_id:02d}   {r.total_pages:>4} {len(r.figures):>4} {n_jpg:>4} {n_png:>4} "
            f"{n_comp:>4} {n_vec:>4} {n_vtab:>4} {r.filtered_repeated_hashes:>4} "
            f"{r.filtered_noise_instances:>5} {mb:>7.2f} {r.epigrafes_updated:>5}  {r.pdf_name}"
        )

    tot_mb = tot_bytes / (1024 * 1024)
    print("-" * 104)
    print(
        f"TOTAL {'':>4} {tot_figs:>4} {tot_jpg:>4} {tot_png:>4} {tot_comp:>4} {tot_vec:>4} "
        f"{tot_vtab:>4} {'':>4} {'':>5} {tot_mb:>7.2f} {tot_ep_upd:>5}  ({len(results)} temas)"
    )
    print("=" * 104)


def print_json_report(results: list[TemaAssetsResult]) -> None:
    payload = {
        "total_temas": len(results),
        "total_figures": sum(len(r.figures) for r in results),
        "total_mb": round(sum(r.total_bytes for r in results) / (1024 * 1024), 3),
        "temas": [
            {
                "tema_id": r.tema_id,
                "pdf_name": r.pdf_name,
                "total_pages": r.total_pages,
                "figures_count": len(r.figures),
                "total_mb": round(r.total_bytes / (1024 * 1024), 3),
                "by_kind": r.by_kind,
                "epigrafes_updated": r.epigrafes_updated,
                "figures": [
                    {
                        "page": f.page_num,
                        "fig_idx": f.fig_idx,
                        "kind": f.kind,
                        "storage_path": f.storage_path,
                        "width_px": f.width_px,
                        "height_px": f.height_px,
                        "size_kb": round(f.size_bytes / 1024, 1),
                        "epigrafe_codigo": f.epigrafe_codigo,
                        "alt_text": f.alt_text,
                        "public_url": f.public_url,
                    }
                    for f in r.figures
                ],
            }
            for r in results
        ],
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def verify_public_urls(results: list[TemaAssetsResult], count: int) -> None:
    """Verifica `count` URLs públicas representativas comprobando HTTP 200 y Content-Type image/*."""
    all_urls = [
        f.public_url
        for r in results
        for f in r.figures
        if f.public_url
    ]
    if not all_urls or count <= 0:
        return

    step = max(1, len(all_urls) // count)
    sample = [all_urls[min(i * step, len(all_urls) - 1)] for i in range(min(count, len(all_urls)))]
    print(f"\nVerificación HTTP de {len(sample)} URLs públicas en Storage:")
    for url in sample:
        resp = requests.get(url, timeout=15)
        ctype = resp.headers.get("content-type", "")
        clen = len(resp.content)
        print(f"  [{resp.status_code}] {ctype} ({clen:,} bytes) -> {url}")
        if resp.status_code != 200 or not ctype.startswith("image/"):
            raise RuntimeError(f"Verificación fallida para {url}: HTTP {resp.status_code} ({ctype})")


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        requested_temas = parse_temas_arg(args.temas)
        tema_pdfs = discover_tema_pdfs(args.source_dir)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    client = None
    supabase_url = ""
    epigrafes_by_tema: dict[int, list[EpigrafeTarget]] = {}

    if not (args.dry_run and args.no_db):
        client, supabase_url = build_supabase_client()
        epigrafes_by_tema = fetch_epigrafes_by_tema(client, requested_temas)
        if not args.dry_run:
            ensure_public_bucket(client, BUCKET_NAME)

    results: list[TemaAssetsResult] = []
    for tema_id in requested_temas:
        pdf_path = tema_pdfs.get(tema_id)
        if pdf_path is None:
            print(f"[AVISO] No se encontró PDF para Tema {tema_id:02d} en {args.source_dir}", file=sys.stderr)
            continue

        res = extract_tema_figures(tema_id, pdf_path)
        eps = epigrafes_by_tema.get(tema_id, [])
        if eps:
            map_figures_to_epigrafes(pdf_path, res.figures, eps)

        if args.dry_run:
            # Simular URLs y validar el invariante de integridad en memoria incluso en dry-run
            if eps:
                for f in res.figures:
                    f.public_url = f"https://example.invalid/{BUCKET_NAME}/{f.storage_path}"
                figs_by_ep: dict[str, list] = {}
                for f in res.figures:
                    if f.epigrafe_id:
                        figs_by_ep.setdefault(f.epigrafe_id, []).append(f)
                for ep in eps:
                    ep_figs = figs_by_ep.get(ep.id, [])
                    base = strip_figures_block(ep.contenido_md)
                    sim = inject_figures_block(ep.contenido_md, ep_figs)
                    assert strip_figures_block(sim) == base
                    if ep_figs:
                        res.epigrafes_updated += 1
        else:
            assert client is not None
            if res.figures:
                res.uploaded_count = upload_figures_to_storage(
                    client, supabase_url, res.figures, bucket_name=BUCKET_NAME
                )
            if eps:
                res.epigrafes_updated = update_epigrafes_with_figures(client, eps, res.figures)
            if not args.output_json:
                print(
                    f"[SYNC] T{tema_id:02d}: {res.uploaded_count} figs subidas "
                    f"({res.total_bytes / (1024 * 1024):.2f} MB), {res.epigrafes_updated} epígrafes actualizados",
                    file=sys.stderr,
                    flush=True,
                )

        results.append(res)

    if args.output_json:
        print_json_report(results)
    else:
        print_summary_table(results, dry_run=args.dry_run)

    if not args.dry_run and args.verify_urls > 0:
        verify_public_urls(results, args.verify_urls)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
