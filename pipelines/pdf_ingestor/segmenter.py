"""Segmentador jerárquico híbrido (numerado 1 / 1.1 / 1.1.1 y legal TÍTULO/CAPÍTULO/SECCIÓN)."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

from .cleaner import (
    extract_clean_document_lines,
    join_lines_to_markdown,
    normalize_inline_spaces,
    normalize_text,
)
from .corrections_parser import attach_corrections
from .index_parser import validate_epigrafes
from .models import (
    CorrectionEntry,
    EpigrafeRecord,
    PageLine,
    TemaParseResult,
    TemaStructureRef,
)

# Encabezado numerado jerárquico: "1 OBJETO", "1.1 Objeto", "4.2.7.1 Grupo...", "1.2.- Título"
NUMBERED_HEADING_RE = re.compile(
    r"^(\d{1,2}(?:\.\d{1,2}){0,3})(?:\.(?!\d))?(?:\s*[-–]\s*|\s+)([^\s].*)$"
)

# Patrones de estructura legislativa (BOE / BOCM)
LEGAL_TITULO_RE = re.compile(
    r"^T[IÍ]TULO\s+(PRELIMINAR|[IVXLCDM]+)(?:\s*[:.\-–]\s*(.*))?$",
    re.IGNORECASE,
)
LEGAL_CAPITULO_RE = re.compile(
    r"^CAP[IÍ]TULO\s+(PRELIMINAR|[IVXLCDM]+|\d+)(?:\s*[:.\-–]\s*(.*))?$",
    re.IGNORECASE,
)
LEGAL_SECCION_RE = re.compile(
    r"^SECCI[OÓ]N\s+(\d+[.ªºa]*|PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|S[EÉ]PTIMA|OCTAVA|NOVENA|D[EÉ]CIMA|[IVXLCDM]+)\.?\s*[:.\-–]?\s*(.*)$",
    re.IGNORECASE,
)
LEGAL_DISPOSICION_RE = re.compile(
    r"^Disposici[oó]n\s+(adicional|transitoria|derogatoria|final)\b",
    re.IGNORECASE,
)
LEGAL_ARTICULO_RE = re.compile(r"^Art[ií]culos?\s+\d+", re.IGNORECASE)

DISPOSICION_GROUP_TITLES: dict[str, str] = {
    "adicional": "Disposiciones adicionales",
    "transitoria": "Disposiciones transitorias",
    "derogatoria": "Disposiciones derogatorias",
    "final": "Disposiciones finales",
}

ROMAN_VALUES: dict[str, int] = {
    "I": 1,
    "V": 5,
    "X": 10,
    "L": 50,
    "C": 100,
    "D": 500,
    "M": 1000,
}

ORDINAL_WORDS: dict[str, int] = {
    "PRIMERA": 1,
    "SEGUNDA": 2,
    "TERCERA": 3,
    "CUARTA": 4,
    "QUINTA": 5,
    "SEXTA": 6,
    "SEPTIMA": 7,
    "SÉPTIMA": 7,
    "OCTAVA": 8,
    "NOVENA": 9,
    "DECIMA": 10,
    "DÉCIMA": 10,
}


@dataclass
class _TypographyProfile:
    body_size: float
    body_font_family: str
    body_color: int


@dataclass
class _RawSection:
    codigo: str
    titulo: str
    pagina_pdf: int
    body_lines: list[PageLine]


def parse_tema_pdf(
    tema_id: int,
    pdf_path: Path,
    structure_ref: Optional[TemaStructureRef] = None,
    corrections: Optional[list[CorrectionEntry]] = None,
) -> TemaParseResult:
    """Extrae, limpia, segmenta, valida y cruza correcciones para un PDF de tema."""
    doc = pymupdf.open(str(pdf_path))
    try:
        total_pages = len(doc)
        pdf_toc = doc.get_toc()
        clean_lines, index_entries = extract_clean_document_lines(
            doc, skip_cover=True, skip_toc_pages=True
        )
    finally:
        doc.close()

    profile = _analyze_typography(clean_lines)
    index_codes = {code for code, _ in index_entries}
    expected_codes = set(structure_ref.expected_codes) if structure_ref else set()

    # 1. Intentar segmentación jerárquica numerada (1, 1.1, 1.1.1, 1.1.1.1)
    numbered_sections = _segment_numbered(
        clean_lines,
        profile=profile,
        index_codes=index_codes,
        expected_codes=expected_codes,
    )

    # 2. Comprobar si el documento es de estructura legislativa (TÍTULO / CAPÍTULO / SECCIÓN)
    has_legal_markers = _has_legal_structure(clean_lines)

    if len(numbered_sections) >= 2:
        mode = "numbered"
        raw_sections = numbered_sections
    elif has_legal_markers:
        mode = "legal"
        raw_sections = _segment_legal(clean_lines)
    elif len(numbered_sections) == 1:
        mode = "numbered"
        raw_sections = numbered_sections
    else:
        mode = "fallback"
        raw_sections = _segment_fallback(clean_lines, profile, pdf_toc, pdf_path.stem)

    # Garantizar códigos jerárquicos únicos para el constraint `unique (tema_id, codigo_jerarquico)`
    raw_sections = _ensure_unique_codes(raw_sections)

    epigrafes: list[EpigrafeRecord] = []
    for orden, sec in enumerate(raw_sections, start=1):
        contenido_md = join_lines_to_markdown(sec.body_lines)
        epigrafes.append(
            EpigrafeRecord(
                tema_id=tema_id,
                orden=orden,
                codigo_jerarquico=sec.codigo,
                titulo=sec.titulo,
                contenido_md=contenido_md,
                pagina_pdf=sec.pagina_pdf,
            )
        )

    matched_corrections: list[tuple[str, str]] = []
    if corrections:
        matched_corrections = attach_corrections(tema_id, epigrafes, corrections)

    validation = validate_epigrafes(tema_id, mode, epigrafes, structure_ref)

    return TemaParseResult(
        tema_id=tema_id,
        pdf_path=str(pdf_path),
        total_pages=total_pages,
        epigrafes=epigrafes,
        validation=validation,
        matched_corrections=matched_corrections,
    )


def _font_family(font_name: str) -> str:
    base = font_name.split("+")[-1]
    base = re.split(r"[-,_]", base)[0]
    return base.strip().lower()


def _analyze_typography(lines: list[PageLine]) -> _TypographyProfile:
    """Estima la fuente, tamaño y color dominantes del texto de cuerpo."""
    if not lines:
        return _TypographyProfile(body_size=11.0, body_font_family="calibri", body_color=0)

    # Ponderar por longitud de texto para representar el cuerpo real y no encabezados cortos
    size_weights: Counter[float] = Counter()
    family_weights: Counter[str] = Counter()
    color_weights: Counter[int] = Counter()

    for ln in lines:
        weight = max(1, len(ln.text))
        if not ln.is_bold:
            size_weights[round(ln.font_size, 1)] += weight
            family_weights[_font_family(ln.font_name)] += weight
            color_weights[ln.color] += weight

    if not size_weights:
        for ln in lines:
            weight = max(1, len(ln.text))
            size_weights[round(ln.font_size, 1)] += weight
            family_weights[_font_family(ln.font_name)] += weight
            color_weights[ln.color] += weight

    return _TypographyProfile(
        body_size=size_weights.most_common(1)[0][0],
        body_font_family=family_weights.most_common(1)[0][0],
        body_color=color_weights.most_common(1)[0][0],
    )


def _is_numbered_heading_line(
    ln: PageLine,
    profile: _TypographyProfile,
    index_codes: set[str],
    expected_codes: set[str],
) -> Optional[tuple[str, str]]:
    """Devuelve `(codigo, titulo)` si la línea es un encabezado jerárquico numerado real."""
    txt = ln.text.strip()
    m = NUMBERED_HEADING_RE.match(txt)
    if not m:
        return None

    code = m.group(1).strip(".")
    title = normalize_inline_spaces(m.group(2))

    # Filtros anti-falsos positivos (fechas, referencias a leyes, medidas, frases largas)
    if not title or len(title) > 180:
        return None
    if not re.search(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]", title):
        return None
    # Evitar "407/1992, ..." o "10 % ..." o "30 de abril..."
    if title.startswith(("/", "%", "€", "°", "º", "ª")):
        return None
    if re.match(r"^(?:de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|años|días|meses|horas|minutos|metros|km|bar|litros)\b", title, re.IGNORECASE):
        return None
    # Evitar años como código de nivel 1
    first_num = int(code.split(".")[0])
    if first_num == 0 or first_num > 35:
        return None

    # Evaluar señales tipográficas y estructurales
    fam = _font_family(ln.font_name)
    diff_family = fam != profile.body_font_family
    diff_color = ln.color != profile.body_color
    larger = ln.font_size >= profile.body_size + 0.4
    is_in_index = code in index_codes or code in expected_codes
    is_dotted = "." in code

    # Evitar confundir párrafos numerados de cuerpo ("1. La Comunidad de Madrid prestará...")
    looks_like_sentence = title.endswith(".") and len(title) > 75

    if is_dotted:
        # Subniveles (1.1, 4.2.1, 4.2.7.1): basta con negrita/tipografía de encabezado o presencia en índice
        has_heading_style = ln.is_bold and (larger or diff_family or diff_color or not looks_like_sentence)
        if has_heading_style or (is_in_index and not looks_like_sentence):
            return code, title
        return None
    else:
        # Nivel 1 ("1 OBJETO Y ALCANCE", "4 ESTRUCTURA..."): exigir tipografía clara de título o estar en índice + negrita/mayúsculas
        is_all_caps = title == title.upper() and len(title) >= 4
        strong_heading_style = ln.is_bold and (larger or diff_family or diff_color or is_all_caps)
        if strong_heading_style and not looks_like_sentence:
            return code, title
        if is_in_index and ln.is_bold and not looks_like_sentence:
            return code, title
        return None


def _segment_numbered(
    lines: list[PageLine],
    profile: _TypographyProfile,
    index_codes: set[str],
    expected_codes: set[str],
) -> list[_RawSection]:
    """Segmenta el documento usando encabezados jerárquicos numerados (`1`, `1.1`, `1.1.1`, `1.1.1.1`)."""
    sections: list[_RawSection] = []
    i = 0
    n = len(lines)

    while i < n:
        ln = lines[i]
        match = _is_numbered_heading_line(ln, profile, index_codes, expected_codes)
        if match is not None:
            code, title = match
            heading_page = ln.page_num
            heading_font = ln.font_name
            heading_size = ln.font_size
            heading_color = ln.color
            last_y = ln.y0

            # Unir posibles líneas de continuación del mismo encabezado (título partido en 2 líneas)
            j = i + 1
            while j < n:
                nxt = lines[j]
                if (
                    nxt.page_num == heading_page
                    and nxt.font_name == heading_font
                    and abs(nxt.font_size - heading_size) <= 0.2
                    and nxt.color == heading_color
                    and (nxt.y0 - last_y) <= max(heading_size * 1.6, 20.0)
                    and _is_numbered_heading_line(nxt, profile, index_codes, expected_codes) is None
                    and len(title) + len(nxt.text) <= 220
                ):
                    title = normalize_inline_spaces(f"{title} {nxt.text}")
                    last_y = nxt.y0
                    j += 1
                else:
                    break

            sections.append(
                _RawSection(
                    codigo=code,
                    titulo=title,
                    pagina_pdf=heading_page,
                    body_lines=[],
                )
            )
            i = j
            continue

        if sections:
            sections[-1].body_lines.append(ln)
        i += 1

    return sections


def _has_legal_structure(lines: list[PageLine]) -> bool:
    """Detecta si el documento sigue estructura legislativa española (TÍTULO / CAPÍTULO / Artículo)."""
    titulo_hits = 0
    capitulo_hits = 0
    articulo_hits = 0
    for ln in lines:
        txt = ln.text.strip()
        if LEGAL_TITULO_RE.match(txt) and len(txt) < 90:
            titulo_hits += 1
        elif LEGAL_CAPITULO_RE.match(txt) and len(txt) < 90:
            capitulo_hits += 1
        elif LEGAL_ARTICULO_RE.match(txt) and ln.is_bold:
            articulo_hits += 1
    return (titulo_hits >= 1 or capitulo_hits >= 2) and articulo_hits >= 2


def _roman_or_int(token: str) -> Optional[int]:
    tok = token.strip().upper().rstrip(".ªº")
    if tok == "PRELIMINAR":
        return 0
    if tok.isdigit():
        return int(tok)
    if tok in ORDINAL_WORDS:
        return ORDINAL_WORDS[tok]
    if tok and all(ch in ROMAN_VALUES for ch in tok):
        total = 0
        prev = 0
        for ch in reversed(tok):
            val = ROMAN_VALUES[ch]
            if val < prev:
                total -= val
            else:
                total += val
                prev = val
        return total
    return None


def _is_legal_subtitle_line(ln: PageLine, prev_ln: PageLine) -> bool:
    """Detecta las líneas de título que siguen inmediatamente a `TÍTULO I` o `CAPÍTULO II` en PDFs BOE."""
    if ln.page_num != prev_ln.page_num:
        return False
    if (ln.y0 - prev_ln.y0) > 26.0:
        return False
    txt = ln.text.strip()
    if not txt:
        return False
    if (
        LEGAL_TITULO_RE.match(txt)
        or LEGAL_CAPITULO_RE.match(txt)
        or LEGAL_SECCION_RE.match(txt)
        or LEGAL_ARTICULO_RE.match(txt)
        or LEGAL_DISPOSICION_RE.match(txt)
    ):
        return False
    return ln.is_bold


def _segment_legal(lines: list[PageLine]) -> list[_RawSection]:
    """Segmenta PDFs legislativos BOE/BOCM por TÍTULO / CAPÍTULO / SECCIÓN / Disposiciones."""
    sections: list[_RawSection] = []
    current_titulo_code: Optional[str] = None
    current_capitulo_code: Optional[str] = None
    max_top_num = 0
    disposicion_group_active: Optional[str] = None

    i = 0
    n = len(lines)

    while i < n:
        ln = lines[i]
        txt = ln.text.strip()

        # 1. TÍTULO PRELIMINAR / TÍTULO I..XX
        m_tit = LEGAL_TITULO_RE.match(txt)
        if m_tit and len(txt) < 120 and not ln.is_italic:
            num = _roman_or_int(m_tit.group(1))
            if num is not None:
                disposicion_group_active = None
                current_capitulo_code = None
                current_titulo_code = str(num)
                max_top_num = max(max_top_num, num)

                header_label = f"TÍTULO {m_tit.group(1).upper()}"
                subtitle_parts: list[str] = []
                if m_tit.group(2):
                    subtitle_parts.append(m_tit.group(2).strip())

                j = i + 1
                prev = ln
                while j < n and _is_legal_subtitle_line(lines[j], prev):
                    subtitle_parts.append(lines[j].text.strip())
                    prev = lines[j]
                    j += 1

                full_title = (
                    f"{header_label}. {normalize_inline_spaces(' '.join(subtitle_parts))}"
                    if subtitle_parts
                    else header_label
                )
                sections.append(
                    _RawSection(
                        codigo=current_titulo_code,
                        titulo=full_title,
                        pagina_pdf=ln.page_num,
                        body_lines=[],
                    )
                )
                i = j
                continue

        # 2. CAPÍTULO I..XX
        m_cap = LEGAL_CAPITULO_RE.match(txt)
        if m_cap and len(txt) < 120 and not ln.is_italic:
            num = _roman_or_int(m_cap.group(1))
            if num is not None:
                disposicion_group_active = None
                if current_titulo_code is not None:
                    current_capitulo_code = f"{current_titulo_code}.{num}"
                else:
                    current_capitulo_code = str(num)
                    max_top_num = max(max_top_num, num)

                header_label = f"CAPÍTULO {m_cap.group(1).upper()}"
                subtitle_parts = []
                if m_cap.group(2):
                    subtitle_parts.append(m_cap.group(2).strip())

                j = i + 1
                prev = ln
                while j < n and _is_legal_subtitle_line(lines[j], prev):
                    subtitle_parts.append(lines[j].text.strip())
                    prev = lines[j]
                    j += 1

                full_title = (
                    f"{header_label}. {normalize_inline_spaces(' '.join(subtitle_parts))}"
                    if subtitle_parts
                    else header_label
                )
                sections.append(
                    _RawSection(
                        codigo=current_capitulo_code,
                        titulo=full_title,
                        pagina_pdf=ln.page_num,
                        body_lines=[],
                    )
                )
                i = j
                continue

        # 3. Sección 1.ª / Sección 2.ª ...
        m_sec = LEGAL_SECCION_RE.match(txt)
        if m_sec and len(txt) < 140 and (ln.is_bold or ln.is_italic):
            num = _roman_or_int(m_sec.group(1))
            if num is not None:
                disposicion_group_active = None
                parent = current_capitulo_code or current_titulo_code
                sec_code = f"{parent}.{num}" if parent else str(num)
                sections.append(
                    _RawSection(
                        codigo=sec_code,
                        titulo=normalize_inline_spaces(txt),
                        pagina_pdf=ln.page_num,
                        body_lines=[],
                    )
                )
                i += 1
                continue

        # 4. Disposiciones adicionales / transitorias / derogatorias / finales
        m_disp = LEGAL_DISPOSICION_RE.match(txt)
        if m_disp and ln.is_bold:
            kind = m_disp.group(1).lower()
            if disposicion_group_active != kind:
                disposicion_group_active = kind
                current_titulo_code = None
                current_capitulo_code = None
                max_top_num += 1
                sections.append(
                    _RawSection(
                        codigo=str(max_top_num),
                        titulo=DISPOSICION_GROUP_TITLES[kind],
                        pagina_pdf=ln.page_num,
                        body_lines=[ln],
                    )
                )
                i += 1
                continue

        if sections:
            sections[-1].body_lines.append(ln)
        i += 1

    return sections


def _segment_fallback(
    lines: list[PageLine],
    profile: _TypographyProfile,
    pdf_toc: list,
    fallback_title: str,
) -> list[_RawSection]:
    """Segmentación de respaldo por encabezados tipográficos prominentes o bloque único."""
    sections: list[_RawSection] = []
    counter = 0

    for ln in lines:
        fam = _font_family(ln.font_name)
        is_prominent = (
            ln.is_bold
            and (
                ln.font_size >= profile.body_size + 1.5
                or (fam != profile.body_font_family and ln.font_size >= profile.body_size)
            )
            and len(ln.text) <= 140
            and not ln.text.endswith(".")
        )
        if is_prominent:
            counter += 1
            sections.append(
                _RawSection(
                    codigo=str(counter),
                    titulo=normalize_inline_spaces(ln.text),
                    pagina_pdf=ln.page_num,
                    body_lines=[],
                )
            )
        elif sections:
            sections[-1].body_lines.append(ln)

    if not sections and lines:
        sections.append(
            _RawSection(
                codigo="1",
                titulo=normalize_text(fallback_title),
                pagina_pdf=lines[0].page_num,
                body_lines=list(lines),
            )
        )

    return sections


def _ensure_unique_codes(sections: list[_RawSection]) -> list[_RawSection]:
    """Desambigua códigos repetidos si un PDF combina varias normas/bloques con numeración reiniciada."""
    seen: Counter[str] = Counter()
    for sec in sections:
        base = sec.codigo
        seen[base] += 1
        if seen[base] > 1:
            sec.codigo = f"{base}.{seen[base]}"
    return sections
