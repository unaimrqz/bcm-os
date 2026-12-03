"""Mapeo exacto `(tema_id, pagina_pdf, y0)` de figuras a `epigrafes.id` en Supabase."""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Optional

import pymupdf

from .extractor import FOOTER_MIN_Y_RATIO, HEADER_MAX_Y_RATIO
from .models import EpigrafeTarget, ExtractedFigure


def _norm(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    stripped = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", stripped).strip()


def _extract_page_lines_simple(page: pymupdf.Page) -> list[tuple[float, str, bool]]:
    """Extrae `(y0, texto, is_bold)` de las líneas del cuerpo de la página."""
    ph = float(page.rect.height)
    top_limit = ph * HEADER_MAX_Y_RATIO
    bot_limit = ph * FOOTER_MIN_Y_RATIO

    out: list[tuple[float, str, bool]] = []
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            y0 = float(line["bbox"][1])
            y1 = float(line["bbox"][3])
            if y1 <= top_limit or y0 >= bot_limit:
                continue
            spans = line.get("spans", [])
            txt = re.sub(r"\s+", " ", "".join(s.get("text", "") for s in spans)).strip()
            if not txt:
                continue
            is_bold = any(
                bool(int(s.get("flags", 0)) & 16) or "bold" in str(s.get("font", "")).lower()
                for s in spans
                if s.get("text", "").strip()
            )
            out.append((y0, txt, is_bold))
    out.sort(key=lambda item: round(item[0], 1))
    return out


def _locate_heading_y0(
    ep: EpigrafeTarget,
    page_lines: list[tuple[float, str, bool]],
    min_y0: float,
) -> Optional[float]:
    """Localiza la coordenada `y0` del encabezado de `ep` dentro de su página PDF."""
    code_norm = _norm(ep.codigo_jerarquico)
    title_norm = _norm(ep.titulo)
    title_words = title_norm.split()
    title_prefix = " ".join(title_words[:5]) if title_words else ""

    best_score = 0
    best_y0: Optional[float] = None

    for y0, raw_txt, is_bold in page_lines:
        if y0 < min_y0 - 2.0:
            continue
        ln_norm = _norm(raw_txt)
        if not ln_norm:
            continue

        score = 0
        # Coincidencia fuerte: empieza por el código jerárquico + inicio del título
        if code_norm and (ln_norm == code_norm or ln_norm.startswith(code_norm + " ")):
            score += 4
            if title_prefix and title_prefix in ln_norm:
                score += 6
            elif title_words and title_words[0] in ln_norm:
                score += 3
        elif title_prefix and len(title_prefix) >= 8 and title_prefix in ln_norm:
            score += 5
        elif len(title_norm) >= 5 and ln_norm == title_norm:
            score += 5

        if score > 0 and is_bold:
            score += 2

        if score > best_score:
            best_score = score
            best_y0 = y0

    return best_y0 if best_score >= 5 else None


def map_figures_to_epigrafes(
    pdf_path: Path,
    figures: list[ExtractedFigure],
    epigrafes: list[EpigrafeTarget],
) -> None:
    """Asigna `epigrafe_id`, `epigrafe_codigo` y `alt_text` de respaldo a cada figura in-place."""
    if not figures or not epigrafes:
        return

    ordered_eps = sorted(epigrafes, key=lambda e: e.orden)
    eps_by_page: dict[int, list[EpigrafeTarget]] = defaultdict(list)
    for ep in ordered_eps:
        eps_by_page[ep.pagina_pdf].append(ep)

    pages_needing_headings = {
        fig.page_num for fig in figures if fig.page_num in eps_by_page
    }

    heading_y0_by_ep_id: dict[str, float] = {}
    if pages_needing_headings:
        doc = pymupdf.open(str(pdf_path))
        try:
            for pno in sorted(pages_needing_headings):
                if not (1 <= pno <= len(doc)):
                    continue
                lines = _extract_page_lines_simple(doc[pno - 1])
                last_y = 0.0
                for ep in eps_by_page[pno]:
                    found_y = _locate_heading_y0(ep, lines, min_y0=last_y)
                    if found_y is None:
                        # Segundo intento sin restricción min_y0 por si hubo encabezado multi-columna
                        found_y = _locate_heading_y0(ep, lines, min_y0=0.0)
                    if found_y is not None:
                        heading_y0_by_ep_id[ep.id] = found_y
                        last_y = max(last_y, found_y)
                    else:
                        heading_y0_by_ep_id[ep.id] = last_y
        finally:
            doc.close()

    for fig in figures:
        page = fig.page_num
        fig_y0 = fig.bbox[1]

        prev_eps = [ep for ep in ordered_eps if ep.pagina_pdf < page]
        prev_ep = prev_eps[-1] if prev_eps else None
        page_eps = eps_by_page.get(page, [])

        chosen: EpigrafeTarget
        if not page_eps:
            chosen = prev_ep if prev_ep is not None else ordered_eps[0]
        else:
            first_y = heading_y0_by_ep_id.get(page_eps[0].id, 0.0)
            if prev_ep is not None and first_y > 0.0 and fig_y0 < first_y - 4.0:
                # La figura está arriba del primer nuevo encabezado de esta página -> pertenece al epígrafe previo
                chosen = prev_ep
            else:
                chosen = page_eps[0]
                for ep in page_eps:
                    ep_y = heading_y0_by_ep_id.get(ep.id, 0.0)
                    if ep_y <= fig_y0 + 6.0:
                        chosen = ep
                    else:
                        break

        fig.epigrafe_id = chosen.id
        fig.epigrafe_codigo = chosen.codigo_jerarquico
        if not fig.alt_text.strip():
            clean_title = re.sub(r"\s+", " ", chosen.titulo).strip()
            if len(clean_title) > 90:
                clean_title = clean_title[:87].rstrip() + "..."
            fig.alt_text = f"Figura — {chosen.codigo_jerarquico} {clean_title} (pág. {fig.page_num})"
