"""Extracción y limpieza de líneas y cabeceras/pies de PDFs oficiales BCM 2026."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from typing import Iterable, Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

from .models import PageLine

# Patrones exactos / frecuentes de cabeceras y pies repetitivos a eliminar
REPETITIVE_LINE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^direcci[oó]n\s+general\s+de\s+emergencias\.?$", re.IGNORECASE),
    re.compile(
        r"^cuerpo\s+de\s+bomberos\s+de\s+la\s+comunidad\s+de\s+madrid\.?$",
        re.IGNORECASE,
    ),
    re.compile(
        r"^programa\s+oposici[oó]n\s+bombero\s+especialista\s+conductor\.?$",
        re.IGNORECASE,
    ),
    re.compile(r"^bolet[ií]n\s+oficial\s+del\s+estado\.?$", re.IGNORECASE),
    re.compile(r"^legislaci[oó]n\s+consolidada\.?$", re.IGNORECASE),
    re.compile(r"^p[aá]gina\s+\d+(?:\s+de\s+\d+)?\.?$", re.IGNORECASE),
    re.compile(r"^p[aá]g\.?\s*\d+(?:\s*/\s*\d+)?\.?$", re.IGNORECASE),
    re.compile(r"^(?:www\.)?boe\.es\b.*$", re.IGNORECASE),
    re.compile(r"^cve:\s*boe-[a-z]-\d+-\d+$", re.IGNORECASE),
    re.compile(r"^verificable\s+en\s+https?://.*$", re.IGNORECASE),
)

# Pie típico de los PDFs editados por CBCM: "Tema 6: PLATERCAM", "Introducción y epígrafes", "Correcciones 2026"
CBCM_FOOTER_TITLE_RE = re.compile(
    r"^(?:tema\s+\d{1,2}\s*[:.\-–].+|introducci[oó]n\s+y\s+ep[ií]grafes|correcciones\s+\d{4})$",
    re.IGNORECASE,
)

# Numeración suelta (ej. "2", "14", "- 14 -", "14 / 30")
STANDALONE_PAGE_NUM_RE = re.compile(
    r"^[\-–—\s]*\d{1,4}(?:\s*/\s*\d{1,4})?[\-–—\s]*$"
)

# Líneas con líderes de puntos propias de un índice ("1.1 Objeto ...... 3")
DOTTED_TOC_LINE_RE = re.compile(r"\.{4,}\s*\d{1,4}\s*$")


def normalize_text(text: str) -> str:
    """Normaliza Unicode a NFC y sustituye espacios no separables y controles raros."""
    text = unicodedata.normalize("NFC", text)
    text = text.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    # Normalizar comillas o guiones suaves sueltos sin alterar citas literales
    text = text.replace("\u00ad", "")
    return text


def normalize_inline_spaces(text: str) -> str:
    """Colapsa múltiples espacios horizontales en uno solo."""
    return re.sub(r"[ \t]+", " ", text).strip()


def _is_bold_font(font_name: str, flags: int) -> bool:
    return bool(flags & 16) or "bold" in font_name.lower() or "black" in font_name.lower()


def _is_italic_font(font_name: str, flags: int) -> bool:
    return bool(flags & 2) or "italic" in font_name.lower() or "oblique" in font_name.lower()


def extract_page_lines(page: pymupdf.Page, page_num: int) -> list[PageLine]:
    """Extrae líneas ordenadas espacialmente (y0, x0) fusionando spans en la misma línea visual."""
    raw_lines: list[PageLine] = []
    page_dict = page.get_text("dict")

    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans_info: list[tuple[str, str, float, bool, bool, int]] = []
            parts: list[str] = []
            for span in line.get("spans", []):
                stext = normalize_text(span.get("text", ""))
                if not stext:
                    continue
                fname = span.get("font", "")
                fsize = float(span.get("size", 0.0))
                fflags = int(span.get("flags", 0))
                fcolor = int(span.get("color", 0))
                spans_info.append(
                    (
                        stext,
                        fname,
                        fsize,
                        _is_bold_font(fname, fflags),
                        _is_italic_font(fname, fflags),
                        fcolor,
                    )
                )
                parts.append(stext)

            full_text = normalize_inline_spaces("".join(parts))
            if not full_text:
                continue

            # Elegir el span dominante (el primero con caracteres no vacíos)
            dom = next(
                (s for s in spans_info if s[0].strip()),
                spans_info[0],
            )
            bbox = line["bbox"]
            raw_lines.append(
                PageLine(
                    page_num=page_num,
                    y0=float(bbox[1]),
                    x0=float(bbox[0]),
                    y1=float(bbox[3]),
                    x1=float(bbox[2]),
                    text=full_text,
                    font_size=round(dom[2], 2),
                    font_name=dom[1],
                    is_bold=dom[3],
                    is_italic=dom[4],
                    color=dom[5],
                    spans=spans_info,
                )
            )

    if not raw_lines:
        return []

    # Ordenar por coordenada vertical y luego horizontal
    raw_lines.sort(key=lambda ln: (round(ln.y0, 1), round(ln.x0, 1)))

    # Fusionar fragmentos que comparten exactamente la misma línea visual (ej. viñeta '•' + texto, o código + título en índice)
    merged: list[PageLine] = [raw_lines[0]]
    for ln in raw_lines[1:]:
        prev = merged[-1]
        same_visual_line = abs(ln.y0 - prev.y0) <= 2.5 and ln.x0 >= prev.x1 - 2.0
        if same_visual_line:
            sep = "" if (prev.text.endswith("-") or ln.text.startswith((".", ",", ";", ":"))) else " "
            prev.text = normalize_inline_spaces(f"{prev.text}{sep}{ln.text}")
            prev.x1 = max(prev.x1, ln.x1)
            prev.y0 = min(prev.y0, ln.y0)
            prev.y1 = max(prev.y1, ln.y1)
            prev.spans.extend(ln.spans)
            # Si el primer fragmento era solo una viñeta o símbolo, adoptar tipografía del texto real
            if len(prev.spans) > 1 and prev.spans[0][0].strip() in ("•", "-", "–", "—", "▪", "◦", "o"):
                dom = ln
                prev.font_name = dom.font_name
                prev.font_size = dom.font_size
                prev.is_bold = dom.is_bold
                prev.is_italic = dom.is_italic
                prev.color = dom.color
        else:
            merged.append(ln)

    return merged


def is_repetitive_header_or_footer(
    line: PageLine,
    page_height: float,
    repeated_margin_texts: set[str],
) -> bool:
    """Determina si una línea corresponde a cabecera, pie repetitivo o numeración suelta."""
    txt = line.text.strip()
    if not txt:
        return True

    # 1. Patrones explícitos de cabecera/pie CBCM o BOE
    for pat in REPETITIVE_LINE_PATTERNS:
        if pat.match(txt):
            return True

    in_top_margin = line.y0 < page_height * 0.10
    in_bottom_margin = line.y0 > page_height * 0.88

    # 2. Numeración suelta (especialmente en márgenes o como número de página aislado)
    if STANDALONE_PAGE_NUM_RE.match(txt):
        if in_top_margin or in_bottom_margin:
            return True
        # También eliminar dígitos sueltos blancos en recuadro de pie aunque cambie ligeramente y0
        if line.color == 0xFFFFFF:
            return True

    # 3. Pie de título de tema CBCM en margen inferior o cursiva al pie
    if in_bottom_margin and CBCM_FOOTER_TITLE_RE.match(txt):
        return True

    # 4. Cualquier texto que se repita sistemáticamente en márgenes superior/inferior de varias páginas
    norm_key = txt.lower()
    if (in_top_margin or in_bottom_margin) and norm_key in repeated_margin_texts:
        return True

    return False


def detect_repeated_margin_texts(
    pages_lines: list[tuple[float, list[PageLine]]],
) -> set[str]:
    """Detecta líneas idénticas que aparecen en márgenes de >= 3 páginas (o >= 50% si el PDF es corto)."""
    if len(pages_lines) < 3:
        return set()

    counter: Counter[str] = Counter()
    for page_height, lines in pages_lines:
        seen_on_page: set[str] = set()
        for ln in lines:
            if ln.y0 < page_height * 0.11 or ln.y0 > page_height * 0.87:
                key = ln.text.strip().lower()
                if key and key not in seen_on_page:
                    seen_on_page.add(key)
                    counter[key] += 1

    threshold = max(3, int(len(pages_lines) * 0.35))
    return {txt for txt, count in counter.items() if count >= threshold}


def is_cover_page(page_num: int, cleaned_lines: list[PageLine]) -> bool:
    """Detecta si la página 1 es una portada sin contenido de epígrafes."""
    if page_num != 1:
        return False
    if not cleaned_lines:
        return True

    total_chars = sum(len(ln.text) for ln in cleaned_lines)
    # Portada típica CBCM: pocas líneas (título grande + "Tema N"), sin párrafos largos
    if len(cleaned_lines) <= 10 and total_chars <= 350:
        # Asegurarse de que no haya ya un "Artículo 1" o un apartado "1.1"
        joined = "\n".join(ln.text for ln in cleaned_lines)
        if not re.search(r"(?:^|\n)(?:1\.1\b|art[ií]culo\s+1\b|t[ií]tulo\s+preliminar)", joined, re.IGNORECASE):
            return True
    return False


def is_toc_page(cleaned_lines: list[PageLine]) -> bool:
    """Detecta páginas de ÍNDICE / SUMARIO (típicas en página 2 de los temas CBCM)."""
    if not cleaned_lines:
        return False

    first_texts = [ln.text.strip().upper() for ln in cleaned_lines[:4]]
    has_index_header = any(
        t in ("ÍNDICE", "INDICE", "SUMARIO", "TABLA DE CONTENIDOS", "CONTENIDO", "CONTENIDOS")
        for t in first_texts
    )
    dotted_count = sum(1 for ln in cleaned_lines if DOTTED_TOC_LINE_RE.search(ln.text))

    if has_index_header and dotted_count >= 2:
        return True
    if dotted_count >= 5 and dotted_count / max(1, len(cleaned_lines)) >= 0.4:
        return True
    return False


def extract_toc_entries_from_page(cleaned_lines: list[PageLine]) -> list[tuple[str, str]]:
    """Extrae pares (codigo, titulo) de una página de ÍNDICE con líderes de puntos."""
    entries: list[tuple[str, str]] = []
    toc_entry_re = re.compile(
        r"^(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+(.+?)\s*\.{3,}\s*\d{1,4}\s*$"
    )
    for ln in cleaned_lines:
        m = toc_entry_re.match(ln.text.strip())
        if m:
            code = m.group(1).strip(".")
            title = normalize_inline_spaces(m.group(2))
            entries.append((code, title))
    return entries


def extract_clean_document_lines(
    doc: pymupdf.Document,
    *,
    skip_cover: bool = True,
    skip_toc_pages: bool = True,
) -> tuple[list[PageLine], list[tuple[str, str]]]:
    """Extrae y limpia todas las líneas útiles de un PDF, devolviendo también entradas del ÍNDICE."""
    raw_pages: list[tuple[int, float, list[PageLine]]] = []
    for idx in range(len(doc)):
        page = doc[idx]
        lines = extract_page_lines(page, page_num=idx + 1)
        raw_pages.append((idx + 1, float(page.rect.height), lines))

    repeated_margins = detect_repeated_margin_texts(
        [(h, lns) for _, h, lns in raw_pages]
    )

    clean_lines: list[PageLine] = []
    toc_entries: list[tuple[str, str]] = []

    for page_num, page_height, lines in raw_pages:
        page_clean = [
            ln
            for ln in lines
            if not is_repetitive_header_or_footer(ln, page_height, repeated_margins)
        ]

        if skip_cover and is_cover_page(page_num, page_clean):
            continue

        if skip_toc_pages and is_toc_page(page_clean):
            toc_entries.extend(extract_toc_entries_from_page(page_clean))
            continue

        clean_lines.extend(page_clean)

    return clean_lines, toc_entries


def join_lines_to_markdown(lines: Iterable[PageLine]) -> str:
    """Convierte una secuencia de líneas limpias de cuerpo en Markdown legible y fiel al texto original."""
    line_list = list(lines)
    if not line_list:
        return ""

    # Calcular mediana de tamaño de fuente y margen izquierdo base del cuerpo
    sizes = sorted(ln.font_size for ln in line_list if ln.font_size > 0)
    median_size = sizes[len(sizes) // 2] if sizes else 10.0

    # Detectar salto de línea típico entre líneas consecutivas del mismo párrafo
    gaps: list[float] = []
    for prev, curr in zip(line_list, line_list[1:]):
        if curr.page_num == prev.page_num:
            dy = curr.y0 - prev.y0
            if 5.0 <= dy <= 30.0:
                gaps.append(dy)
    gaps.sort()
    typical_line_step = gaps[len(gaps) // 2] if gaps else (median_size * 1.25)

    bullet_re = re.compile(r"^[•▪◦‣–—\-]\s+(.*)$")
    # Artículos y disposiciones legales (BOE)
    legal_article_re = re.compile(
        r"^(Art[ií]culos?\s+\d+(?:\s*(?:bis|ter|qu[aá]ter|a\s+\d+))?\.?|Disposici[oó]n\s+(?:adicional|transitoria|derogatoria|final)\s+[a-záéíóúüñ]+\.?)\s*(.*)$",
        re.IGNORECASE,
    )
    list_item_re = re.compile(
        r"^(?:[a-z]\)|[a-z]\.\s|\d{1,2}\.\s|[ivxlcdm]+\)\s|Situaci[oó]n\s*\d+\s*\.-)",
        re.IGNORECASE,
    )

    paragraphs: list[str] = []
    current_parts: list[str] = []
    current_bullet_prefix: Optional[str] = None
    current_is_legal_heading = False
    prev_line: PageLine | None = None

    def flush() -> None:
        nonlocal current_parts, current_bullet_prefix, current_is_legal_heading
        if not current_parts:
            return
        joined = _merge_text_parts(current_parts)
        if joined:
            if current_is_legal_heading:
                paragraphs.append(f"### {joined}")
            elif current_bullet_prefix is not None:
                paragraphs.append(f"{current_bullet_prefix}{joined}")
            else:
                paragraphs.append(joined)
        current_parts = []
        current_bullet_prefix = None
        current_is_legal_heading = False

    for ln in line_list:
        txt = ln.text.strip()
        if not txt:
            continue

        # 1. ¿Es un encabezado de Artículo / Disposición en texto legal (Arimo-Bold al inicio)?
        m_art = legal_article_re.match(txt)
        if m_art and ln.is_bold:
            flush()
            current_parts = [txt]
            current_is_legal_heading = True
            prev_line = ln
            continue

        # Continuación de título de Artículo / Disposición en cursiva en la línea siguiente
        if (
            current_is_legal_heading
            and prev_line is not None
            and ln.page_num == prev_line.page_num
            and ln.is_italic
            and not ln.is_bold
            and (ln.y0 - prev_line.y0) <= typical_line_step * 1.45
        ):
            current_parts.append(txt)
            prev_line = ln
            continue

        if current_is_legal_heading:
            flush()

        # 2. ¿Es una viñeta explícita o subviñeta Word ('o' en Courier/Symbol)?
        m_bul = bullet_re.match(txt)
        if m_bul:
            flush()
            current_parts = [m_bul.group(1).strip()]
            current_bullet_prefix = "- "
            prev_line = ln
            continue

        first_span = ln.spans[0] if ln.spans else None
        if (
            first_span is not None
            and first_span[0].strip() == "o"
            and any(k in first_span[1].lower() for k in ("courier", "symbol", "wingding"))
            and re.match(r"^o\s+(.+)$", txt)
        ):
            flush()
            current_parts = [re.sub(r"^o\s+", "", txt).strip()]
            current_bullet_prefix = "  - "
            prev_line = ln
            continue

        # 3. ¿Es una etiqueta corta en negrita (ej. "Funciones:", "Mando:", "Recursos:")?
        # En Word a menudo el carácter ':' final no lleva negrita aunque el texto sí.
        non_empty_word_spans = [s for s in ln.spans if s[0].strip().rstrip(":")]
        all_bold = bool(non_empty_word_spans) and all(s[3] for s in non_empty_word_spans)
        if all_bold and txt.endswith(":") and len(txt) <= 80:
            flush()
            paragraphs.append(f"**{txt}**")
            prev_line = ln
            continue

        # 4. ¿Es un elemento de lista numerada/alfabética o "Situación N.-"?
        if list_item_re.match(txt):
            # Evitar falsos positivos si la línea anterior no terminó una frase y esto es un wrap
            starts_new = (
                prev_line is None
                or ln.page_num != prev_line.page_num
                or (ln.y0 - prev_line.y0) > typical_line_step * 1.15
                or prev_line.text.rstrip().endswith((".", ":", ";", ")", "?"))
                or txt.lower().startswith("situación")
            )
            if starts_new:
                flush()
                current_parts = [txt]
                prev_line = ln
                continue

        # 5. Decidir si continúa el párrafo actual o abre uno nuevo
        if prev_line is None or not current_parts:
            current_parts = [txt]
        else:
            same_page = ln.page_num == prev_line.page_num
            dy = (ln.y0 - prev_line.y0) if same_page else 0.0
            # Salto vertical mayor al interlineado normal -> nuevo párrafo
            vertical_break = same_page and dy > typical_line_step * 1.32
            # Sangría de primera línea típica de BOE (x0 mayor que el margen normal, mientras la línea previa terminó en punto)
            prev_ended_sentence = prev_line.text.rstrip().endswith((".", ":", ";", "!", "?"))
            indent_break = (
                same_page
                and prev_ended_sentence
                and (ln.x0 - prev_line.x0) >= 10.0
                and current_bullet_prefix is None
            )
            # Cambio de página tras fin de frase y línea con sangría o inicio de definición «...»:
            def_term_break = txt.startswith("«") and prev_ended_sentence
            page_sentence_break = (
                not same_page
                and prev_ended_sentence
                and (txt.startswith("«") or (ln.x0 > 100 and current_bullet_prefix is None))
            )

            if vertical_break or indent_break or def_term_break or page_sentence_break:
                flush()
                current_parts = [txt]
            else:
                current_parts.append(txt)

        prev_line = ln

    flush()
    text_out = "\n\n".join(paragraphs)
    text_out = re.sub(r"\n{3,}", "\n\n", text_out)
    return text_out.strip()


def _merge_text_parts(parts: list[str]) -> str:
    """Une fragmentos de líneas del mismo párrafo manejando guiones de partición de palabra."""
    if not parts:
        return ""
    result = parts[0].strip()
    for part in parts[1:]:
        nxt = part.strip()
        if not nxt:
            continue
        # Si termina en guión de palabra cortada (letra + '-' al final, seguido de minúscula)
        if re.search(r"[a-záéíóúüñ]-$", result) and re.match(r"^[a-záéíóúüñ]", nxt):
            result = result[:-1] + nxt
        else:
            result = f"{result} {nxt}"
    return normalize_inline_spaces(result)
