"""Parser de `00. Correcciones 2026.pdf` y vinculación al campo `correccion_oficial`."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

from .cleaner import extract_clean_document_lines, normalize_inline_spaces
from .models import CorrectionEntry, EpigrafeRecord

TEMA_HEADER_RE = re.compile(r"^Tema\s+(\d{1,2})\s*[:.\-–]\s*(.+)$", re.IGNORECASE)
BULLET_POINT_RE = re.compile(
    r"^(?:[-–—•▪]\s*)?(?:Punto|Apartado|Ep[ií]grafe|Secci[oó]n)\s+(\d{1,2}(?:\.\d{1,2}){0,3})\s*[:.\-–]\s*(.+)$",
    re.IGNORECASE,
)
GENERIC_BULLET_RE = re.compile(r"^[-–—•▪]\s+(.+)$")
NORM_REF_RE = re.compile(
    r"(?:Real\s+Decreto(?:\s+Legislativo)?|Decreto(?:\s+Legislativo)?|Ley(?:\s+Org[aá]nica)?)\s+\d+/\d{4}",
    re.IGNORECASE,
)


def parse_corrections_pdf(pdf_path: Path) -> list[CorrectionEntry]:
    """Extrae todas las erratas y actualizaciones oficiales de `00. Correcciones 2026.pdf`."""
    doc = pymupdf.open(str(pdf_path))
    try:
        lines, _ = extract_clean_document_lines(doc, skip_cover=True, skip_toc_pages=False)
    finally:
        doc.close()

    entries: list[CorrectionEntry] = []
    current_tema_id: Optional[int] = None
    current_tema_title = ""
    current_intro_lines: list[str] = []
    current_bullets: list[tuple[Optional[str], list[str]]] = []

    def flush_tema() -> None:
        nonlocal current_tema_id, current_tema_title, current_intro_lines, current_bullets
        if current_tema_id is None:
            return

        if current_bullets:
            for code, text_parts in current_bullets:
                full_text = normalize_inline_spaces(" ".join(text_parts))
                if full_text:
                    entries.append(
                        CorrectionEntry(
                            tema_id=current_tema_id,
                            tema_titulo=current_tema_title,
                            codigo_objetivo=code,
                            texto=full_text,
                            norm_keywords=_extract_norm_keywords(full_text),
                        )
                    )
        elif current_intro_lines:
            full_text = normalize_inline_spaces(" ".join(current_intro_lines))
            if full_text:
                entries.append(
                    CorrectionEntry(
                        tema_id=current_tema_id,
                        tema_titulo=current_tema_title,
                        codigo_objetivo=None,
                        texto=full_text,
                        norm_keywords=_extract_norm_keywords(full_text),
                    )
                )

        current_tema_id = None
        current_tema_title = ""
        current_intro_lines = []
        current_bullets = []

    for ln in lines:
        txt = ln.text.strip()
        if not txt:
            continue

        # Nuevo bloque de tema ("Tema 1: La Función Pública", "Tema 31: Ascensores...")
        m_tema = TEMA_HEADER_RE.match(txt)
        if m_tema and (ln.is_bold or ln.font_size >= 10.5):
            flush_tema()
            current_tema_id = int(m_tema.group(1))
            current_tema_title = m_tema.group(2).strip()
            continue

        if current_tema_id is None:
            # Párrafo introductorio general antes del primer "Tema N:"
            continue

        # Viñeta con referencia exacta a Punto/Apartado/Epígrafe X.Y.Z
        m_pt = BULLET_POINT_RE.match(txt)
        if m_pt:
            code = m_pt.group(1).strip(".")
            desc = f"Punto {code}: {m_pt.group(2).strip()}"
            current_bullets.append((code, [desc]))
            continue

        # Otra viñeta sin código explícito
        m_bul = GENERIC_BULLET_RE.match(txt)
        if m_bul:
            current_bullets.append((None, [m_bul.group(1).strip()]))
            continue

        # Continuación de viñeta activa o de párrafo descriptivo del tema
        if current_bullets:
            current_bullets[-1][1].append(txt)
        else:
            # Ignorar cabecera auxiliar "Se actualizan los siguientes puntos:" si luego vendrán viñetas
            current_intro_lines.append(txt)

    flush_tema()
    return entries


def _extract_norm_keywords(text: str) -> list[str]:
    """Extrae referencias normativas (ej. 'Real Decreto Legislativo 5/2015', '5/2015') para emparejar correcciones generales."""
    keywords: list[str] = []
    for m in NORM_REF_RE.finditer(text):
        full = normalize_inline_spaces(m.group(0))
        if full not in keywords:
            keywords.append(full)
        num_m = re.search(r"\d+/\d{4}", full)
        if num_m and num_m.group(0) not in keywords:
            keywords.append(num_m.group(0))
    return keywords


def attach_corrections(
    tema_id: int,
    epigrafes: list[EpigrafeRecord],
    corrections: list[CorrectionEntry],
) -> list[tuple[str, str]]:
    """Vincula las correcciones oficiales de `tema_id` al campo `correccion_oficial` de los epígrafes afectados.

    Devuelve la lista de pares `(codigo_jerarquico, texto_correccion)` emparejados.
    """
    tema_corrections = [c for c in corrections if c.tema_id == tema_id]
    if not tema_corrections or not epigrafes:
        return []

    by_code: dict[str, EpigrafeRecord] = {e.codigo_jerarquico: e for e in epigrafes}
    matched_pairs: list[tuple[str, str]] = []

    def append_correction(ep: EpigrafeRecord, text: str) -> None:
        if ep.correccion_oficial:
            if text not in ep.correccion_oficial:
                ep.correccion_oficial = f"{ep.correccion_oficial}\n\n{text}"
        else:
            ep.correccion_oficial = text
        matched_pairs.append((ep.codigo_jerarquico, text))

    for corr in tema_corrections:
        if corr.codigo_objetivo:
            target = _find_target_epigrafe(corr.codigo_objetivo, tema_id, by_code)
            if target is not None:
                append_correction(target, corr.texto)
            else:
                # Fallback: si el código exacto no existe, buscar ancestro jerárquico más cercano
                parent = _find_nearest_ancestor(corr.codigo_objetivo, by_code)
                if parent is not None:
                    append_correction(parent, corr.texto)
                else:
                    # Último recurso: adjuntar al primer epígrafe para no perder la errata oficial
                    append_correction(epigrafes[0], corr.texto)
        else:
            # Corrección a nivel de tema/norma (ej. Tema 1: RDL 5/2015)
            targets = _find_epigrafes_by_keywords(epigrafes, corr.norm_keywords)
            if not targets:
                targets = [epigrafes[0]]
            for ep in targets:
                append_correction(ep, corr.texto)

    return matched_pairs


def _find_target_epigrafe(
    codigo_objetivo: str,
    tema_id: int,
    by_code: dict[str, EpigrafeRecord],
) -> Optional[EpigrafeRecord]:
    """Busca coincidencia exacta o con prefijo de tema (ej. '1.3.2' vs '31.1.3.2')."""
    if codigo_objetivo in by_code:
        return by_code[codigo_objetivo]

    prefixed = f"{tema_id}.{codigo_objetivo}"
    if prefixed in by_code:
        return by_code[prefixed]

    prefix = f"{tema_id}."
    if codigo_objetivo.startswith(prefix):
        stripped = codigo_objetivo[len(prefix) :]
        if stripped in by_code:
            return by_code[stripped]

    return None


def _find_nearest_ancestor(
    codigo_objetivo: str,
    by_code: dict[str, EpigrafeRecord],
) -> Optional[EpigrafeRecord]:
    parts = codigo_objetivo.split(".")
    while len(parts) > 1:
        parts.pop()
        candidate = ".".join(parts)
        if candidate in by_code:
            return by_code[candidate]
    return None


def _find_epigrafes_by_keywords(
    epigrafes: list[EpigrafeRecord],
    keywords: list[str],
) -> list[EpigrafeRecord]:
    if not keywords:
        return []
    matched: list[EpigrafeRecord] = []
    kw_lower = [k.lower() for k in keywords]
    for ep in epigrafes:
        haystack = f"{ep.titulo}\n{ep.contenido_md}".lower()
        if any(k in haystack for k in kw_lower):
            matched.append(ep)
    return matched
