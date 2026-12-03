"""Parseo de PDFs de cuestionarios oficiales CBCM, plantillas correctoras y cruce con reservas/anulaciones.

Soporta los formatos oficiales de la Comunidad de Madrid (2018–2026):
- Cuestionarios de temario independientes (2023 ord/ext, 2025, 2026: preguntas 45..184 + 185..190 reserva).
- Cuestionarios combinados psicotécnico + temario (2018: 34..133; 2019 ext: 37..141).
- Plantillas correctoras definitivas (incluyendo resoluciones multipágina con Prueba Nº 2 / extraordinaria)
  y plantillas provisionales.
"""

from __future__ import annotations

import io
import logging
import os
import re
import shutil
import subprocess
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None  # type: ignore[assignment]

from .models import (
    AnswerLetter,
    CallType,
    ExamBundle,
    ParsedQuestion,
    PlantillaEntry,
    PlantillaParseResult,
    strip_accents,
)

logger = logging.getLogger(__name__)

DEFAULT_OCR_DPI = 300
MIN_USEFUL_PAGE_CHARS = 120

# Patrones de ruido repetitivo / marcas de agua en PDFs oficiales CAM
WATERMARK_RE = re.compile(
    r"(?:JRI\s+){3,}|(?:^|\s)I\s+JRI\s+JRI|(?:(?:JRI|RIJ|JRE|SRI)\s*){4,}",
    re.IGNORECASE,
)
HEADER_NOISE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^(?:BE_)?BC\d+\s*[-–]\s*\d+\s*$", re.IGNORECASE),
    re.compile(r"^CM\s*[-–]\s*\d+\s*$", re.IGNORECASE),
    re.compile(r"^P\s*[áa]\s*g\s*i\s*n\s*a\s*\d+\s*(?:[\]|\[/lI]\s*\d+|de\s*\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^P[áa]g\.?\s*\d+(?:\s*/\s*\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^Direcci[oó]n\s+General\s+de\s+Emergencias\.?$", re.IGNORECASE),
    re.compile(r"^AGENCIA\s+DE\s+SEGURIDAD\s*$", re.IGNORECASE),
    re.compile(r"^Y\s+EMERGENCIAS\s+MADRID\s+112\s*$", re.IGNORECASE),
    re.compile(r"^AGENCIA\s+DE\s+SEGURIDAD\s+Y\s+EMERGENCIAS\s+MADRID\s+112\s*$", re.IGNORECASE),
    re.compile(r"^©\s*Copyright\b.*$", re.IGNORECASE),
    re.compile(r"^EXAMEN\s+\d+\s*$", re.IGNORECASE),
    re.compile(r"^ESTA\s+P[ÁA]GINA\s+EST[ÁA]\s+EN\s+BLANCO\b.*$", re.IGNORECASE),
    re.compile(r"^-\s*\d+\s*-$"),
    re.compile(r"^\d{1,3}$"),  # Número de página suelto (validado aparte para no borrar nº de pregunta)
)

EMPTY_OPTION_LINE_RE = re.compile(r"^[a-dA-D]\s*[).]\s*$")
RESERVA_HEADER_RE = re.compile(r"^PREGUNTAS?\s+DE\s+RESERVA\s*:?\s*$", re.IGNORECASE)
QUESTION_START_RE = re.compile(r"^(\d{1,3})\s*(?:\.-|\.|[)])\s*(.*)$")
OPTION_START_RE = re.compile(r"^([a-dA-D])\s*[).]\s*(.*)$")
PLANTILLA_PAIR_RE = re.compile(r"\b(\d{1,3})\s+(ANULADA?|[ABCD])\b", re.IGNORECASE)

# Símbolos impropios del castellano/técnico que delatan texto OCR corrupto
OCR_GARBLED_CHARS = frozenset(
    "£†§ß¶Ø∞¢¤¥¦¨¬¯±µ¸¹¼½¾ÀÂÃÄÅÆÇÈÊËÌÎÏÐÒÔÕÖ×ÙÛÝÞàâãäåæçèêëìîïðòôõö÷øùûýþ~^`\\|"
)


def _normalize_text(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = text.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "").replace("\u00ad", "")
    return text


def _clean_inline_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _merge_wrapped_lines(lines: list[str]) -> str:
    """Une líneas envueltas de un enunciado u opción resolviendo guiones al final de línea."""
    cleaned = [ln.strip() for ln in lines if ln.strip()]
    if not cleaned:
        return ""
    result = cleaned[0]
    for nxt in cleaned[1:]:
        if re.search(r"[a-záéíóúüñ][-\u2010\u2011]$", result) and re.match(r"^[a-záéíóúüñ]", nxt):
            result = result[:-1] + nxt
        else:
            result = f"{result} {nxt}"
    return _clean_inline_spaces(result)


def count_useful_page_chars(raw_text: str) -> int:
    """Cuenta caracteres útiles de una página descartando marcas de agua (`JRI`), cabeceras y viñetas vacías."""
    norm = _normalize_text(raw_text)
    useful = 0
    for raw_line in norm.splitlines():
        cleaned = _clean_inline_spaces(raw_line)
        if not cleaned:
            continue
        if _is_noise_line(cleaned, in_question_area=False):
            continue
        if EMPTY_OPTION_LINE_RE.match(cleaned):
            continue
        useful += len(re.sub(r"\s+", "", cleaned))
    return useful


def is_scanned_page_text(raw_text: str, min_useful_chars: int = MIN_USEFUL_PAGE_CHARS) -> bool:
    """Determina si el texto nativo de una página está vacío o casi vacío (`< min_useful_chars` útiles)."""
    return count_useful_page_chars(raw_text) < min_useful_chars


def _remove_horizontal_scanner_streaks(png_bytes: bytes) -> bytes:
    """Elimina líneas negras horizontales finas de escáner (>65 % del ancho de página) preservando trazos de letras."""
    if Image is None:
        return png_bytes
    try:
        img = Image.open(io.BytesIO(png_bytes)).convert("L")
        w, h = img.size
        if w < 100 or h < 100:
            return png_bytes
        bw = img.point(lambda p: 0 if p < 160 else 255).tobytes()
        threshold = int(w * 0.65)
        streak_rows = [y for y in range(h) if bw[y * w : (y + 1) * w].count(0) > threshold]
        if not streak_rows:
            return png_bytes

        bands: list[list[int]] = []
        for y in streak_rows:
            if bands and y == bands[-1][1] + 1:
                bands[-1][1] = y
            else:
                bands.append([y, y])
        valid_bands = [b for b in bands if (b[1] - b[0] + 1) <= 6]
        if not valid_bands:
            return png_bytes

        raw = bytearray(img.tobytes())
        for y0, y1 in valid_bands:
            above = max(0, y0 - 1) * w
            below = min(h - 1, y1 + 1) * w
            for x in range(w):
                fill = 0 if (raw[above + x] < 160 and raw[below + x] < 160) else 255
                for y in range(y0, y1 + 1):
                    raw[y * w + x] = fill

        cleaned = Image.frombytes("L", (w, h), bytes(raw))
        out = io.BytesIO()
        cleaned.save(out, format="PNG")
        return out.getvalue()
    except Exception:  # noqa: BLE001
        return png_bytes


def _run_tesseract_ocr(png_bytes: bytes, *, lang: str = "spa", psm: int = 6) -> str:
    """Ejecuta Tesseract OCR en español sobre una página PNG en memoria (patrón limpio sin ficheros temporales)."""
    prepared = _remove_horizontal_scanner_streaks(png_bytes)
    env = os.environ.copy()
    env["OMP_THREAD_LIMIT"] = "1"
    proc = subprocess.run(
        ["tesseract", "stdin", "stdout", "-l", lang, "--psm", str(psm)],
        input=prepared,
        capture_output=True,
        check=True,
        env=env,
    )
    return proc.stdout.decode("utf-8", errors="replace")


def _ocr_pdf_pages(
    doc: pymupdf.Document,
    page_indices: list[int],
    *,
    dpi: int = DEFAULT_OCR_DPI,
) -> dict[int, str]:
    """Renderiza páginas a `dpi` en hilo principal y paraleliza Tesseract con `ThreadPoolExecutor`."""
    if not page_indices or shutil.which("tesseract") is None:
        return {}

    jobs: list[tuple[int, bytes]] = []
    for idx in sorted(set(page_indices)):
        if 0 <= idx < len(doc):
            # Renderizar en hilo principal porque PyMuPDF no es thread-safe
            png_bytes = doc[idx].get_pixmap(dpi=dpi).tobytes("png")
            jobs.append((idx, png_bytes))

    if not jobs:
        return {}

    max_workers = min(4, max(2, os.cpu_count() or 2), len(jobs))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        texts = list(pool.map(lambda job: _run_tesseract_ocr(job[1]), jobs))

    return {idx: text for (idx, _png), text in zip(jobs, texts)}


def clean_ocr_line(raw_line: str) -> str:
    """Limpieza post-OCR conservadora de una línea: bordes de escaneo, viñetas `a)`..`d)` y nº de pregunta."""
    line = _clean_inline_spaces(_normalize_text(raw_line))
    if not line:
        return ""

    # Eliminar artefactos aislados de borde de escaneo al final de línea (p. ej. "...a los |", "...especifico. ]")
    line = re.sub(r"\s+[|\[\]]\s*$", "", line).strip()
    # Eliminar puntuación huérfana de ruido de escaneo tras punto/dos puntos final (p. ej. "cátedra. :")
    line = re.sub(r"([.:?])\s+[:.]\s*$", r"\1", line).strip()

    # Eliminar motas de escaneo al principio justo antes de viñeta o nº de pregunta (p. ej. "Ñ a. ...", ". c. ...")
    line = re.sub(
        r"^(?:[|\[\]•·.:—–\-]+|[Ññ])\s+(?=(?:[a-dA-D]|Cc)\s*[).,]\s|\d{1,3}\s*[.,)])",
        "",
        line,
    ).strip()

    # Normalizar `Cc)` / `Cc.` / `Cc,` (error muy frecuente de Tesseract para la viñeta `c)` / `c.`)
    line = re.sub(r"^Cc\s*[).,]\s+", "c) ", line)

    # Normalizar viñetas de opción `a.`, `a)`, `a,` (y mayúsculas) a `a) `
    line = re.sub(r"^([a-dA-D])\s*[).,]\s+", lambda m: f"{m.group(1).lower()}) ", line)

    # Normalizar número de pregunta con coma por error OCR (`53, Según...` -> `53. Según...`)
    line = re.sub(r"^(\d{1,3})\s*,\s+(?=[A-ZÁÉÍÓÚÜÑ¿¡])", r"\1. ", line)

    # Normalizar guiones largos tras número de pregunta (`114. — Teniendo...` -> `114. Teniendo...`)
    line = re.sub(r"^(\d{1,3})\s*(?:\.-|\.|[)])\s*[—–\-]+\s*", r"\1. ", line)

    return _clean_inline_spaces(line)


def _is_ocr_graphic_noise_line(line: str) -> bool:
    """Descarta líneas producto de OCR sobre gráficos/logotipos (reglas largas o cascada de fragmentos de 1-2 chars)."""
    if re.search(r"[—–\-_=]{4,}", line):
        return True
    tokens = line.split()
    if len(tokens) >= 8:
        short_tokens = sum(1 for tok in tokens if len(tok) <= 2)
        if short_tokens / len(tokens) >= 0.65:
            return True
    return False


def clean_ocr_text(raw_ocr_text: str) -> list[str]:
    """Limpia un bloque de texto OCR de una página eliminando ruido/marcas de agua y normalizando líneas."""
    cleaned_lines: list[str] = []
    for raw_line in _normalize_text(raw_ocr_text).splitlines():
        cleaned = clean_ocr_line(raw_line)
        if not cleaned:
            continue
        if _is_noise_line(cleaned, in_question_area=bool(cleaned_lines)):
            continue
        if _is_ocr_graphic_noise_line(cleaned):
            continue
        cleaned_lines.append(cleaned)
    return cleaned_lines


def _extract_plantilla_from_page(page: pymupdf.Page, page_num: int) -> PlantillaParseResult:
    """Extrae pares `(numero, respuesta, es_reserva)` de una página de plantilla correctora."""
    raw_text = _normalize_text(page.get_text("text"))
    norm_text = strip_accents(raw_text)
    header_lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()][:8]
    header_text = " ".join(header_lines)

    entries: dict[int, PlantillaEntry] = {}

    # Estrategia 1: tablas estructuradas vía PyMuPDF `find_tables()` (mantiene columnas y bloque de reserva)
    try:
        tables = page.find_tables()
    except Exception:  # noqa: BLE001
        tables = None

    if tables and tables.tables:
        for table in tables.tables:
            grid = table.extract()
            if not grid:
                continue
            num_cols = max(len(row) for row in grid)
            # Recorrer pares de columnas adyacentes (col_q, col_a) de arriba hacia abajo
            for col_idx in range(0, num_cols - 1):
                in_reserva = False
                col_entries: list[PlantillaEntry] = []
                for row in grid:
                    if col_idx + 1 >= len(row):
                        continue
                    left = _clean_inline_spaces(_normalize_text(row[col_idx] or ""))
                    right = _clean_inline_spaces(_normalize_text(row[col_idx + 1] or ""))
                    left_norm = strip_accents(left)

                    if "reserva" in left_norm:
                        in_reserva = True
                        continue
                    if "pregunta" in left_norm and "reserva" not in left_norm:
                        in_reserva = False
                        continue

                    if not left or not right:
                        continue
                    if not re.fullmatch(r"\d{1,3}", left):
                        continue

                    ans_norm = strip_accents(right).upper()
                    if ans_norm in ("A", "B", "C", "D"):
                        ans = ans_norm
                    elif ans_norm.startswith("ANULAD"):
                        ans = "ANULADA"
                    else:
                        continue

                    qnum = int(left)
                    if 1 <= qnum <= 250:
                        col_entries.append(
                            PlantillaEntry(numero=qnum, respuesta=ans, es_reserva=in_reserva)
                        )

                # Solo aceptar columnas que realmente parezcan pares (nº pregunta, respuesta)
                if len(col_entries) >= 3:
                    for entry in col_entries:
                        entries[entry.numero] = entry

    # Estrategia 2: complementar siempre con pares tokenizados cualquier entrada omitida por `find_tables()`
    # (p. ej. celdas combinadas/partidas en resoluciones definitivas multipágina como Orden 2780/2023 pág. 33).
    for match in PLANTILLA_PAIR_RE.finditer(raw_text):
        qnum = int(match.group(1))
        ans_raw = match.group(2).upper()
        ans = "ANULADA" if ans_raw.startswith("ANULAD") else ans_raw
        if 1 <= qnum <= 250 and qnum not in entries:
            entries[qnum] = PlantillaEntry(
                numero=qnum,
                respuesta=ans,
                es_reserva=False,
            )

    # Detectar si la plantilla es definitiva (por encabezado o por presencia de ANULADA)
    has_annulled = any(e.is_annulled for e in entries.values())
    es_definitiva = (
        ("definitiva" in norm_text and "provisional" not in norm_text)
        or (has_annulled and "provisional" not in norm_text)
    )

    return PlantillaParseResult(
        entries=entries,
        es_definitiva=es_definitiva,
        page_num=page_num,
        header_text=header_text[:300],
    )


def parse_plantilla_pdf(
    pdf_path: Path,
    call_type: CallType = "ordinario",
) -> PlantillaParseResult:
    """Localiza y parsea la página de plantilla correctora correspondiente a `call_type`."""
    doc = pymupdf.open(pdf_path)
    try:
        candidates: list[tuple[int, bool, PlantillaParseResult]] = []
        for idx, page in enumerate(doc):
            raw = _normalize_text(page.get_text("text"))
            norm = strip_accents(raw)
            # Filtrar páginas que claramente no contienen la rejilla de respuestas
            has_header = "plantilla correctora" in norm or "respuesta correcta" in norm
            pair_count = len(PLANTILLA_PAIR_RE.findall(raw))
            if not has_header and pair_count < 30:
                continue

            parsed = _extract_plantilla_from_page(page, page_num=idx + 1)
            if len(parsed.entries) < 25:
                continue

            is_extra_page = any(
                marker in norm
                for marker in (
                    "prueba n 2",
                    "prueba nº 2",
                    "prueba no 2",
                    "prueba n° 2",
                    "extraordinari",
                )
            )
            candidates.append((len(parsed.entries), is_extra_page, parsed))

        if not candidates:
            return PlantillaParseResult()

        # Seleccionar la página exacta que corresponde al llamamiento pedido
        want_extra = call_type == "extraordinario"
        matching = [item for item in candidates if item[1] == want_extra]
        if matching:
            # Preferir la que sea definitiva y tenga más entradas
            matching.sort(key=lambda item: (item[2].es_definitiva, item[0]), reverse=True)
            return matching[0][2]

        # Si el PDF solo tiene una plantilla (p. ej. archivo dedicado al extraordinario sin etiqueta), usarla
        candidates.sort(key=lambda item: (item[2].es_definitiva, item[0]), reverse=True)
        return candidates[0][2]
    finally:
        doc.close()


def _detect_temario_page_range_from_texts(page_texts: list[str]) -> tuple[int, int]:
    """Determina `(start_idx, end_idx)` (0-indexed, end exclusivo) del bloque de temario a partir del texto por página.

    Si un PDF combina Cuestionario 1 (psicotécnico) y Cuestionario 2 (temario), salta el psicotécnico
    y se detiene antes de una eventual plantilla correctora incrustada al final del mismo PDF.
    """
    n_pages = len(page_texts)
    start_idx = 0
    end_idx = n_pages

    # Detectar plantilla correctora incrustada al final (p. ej. 2019_ext_examen.pdf pág. 38)
    for idx in range(n_pages - 1, max(0, n_pages - 4), -1):
        norm = strip_accents(page_texts[idx])
        if "plantilla correctora" in norm and "respuesta correcta" in norm:
            end_idx = idx
            break

    # Detectar salto de psicotécnico -> segundo cuestionario / temario
    has_psycho_start = False
    for idx in range(min(8, end_idx)):
        txt = _normalize_text(page_texts[idx])
        norm = strip_accents(txt)
        if (
            "laboratorio de sistemas" in norm
            or "cuestionario psicotecnico" in norm
            or "33 preguntas mas 3 de reserva" in norm
            or "40 preguntas mas 4 de reserva" in norm
            or "cuadro-base" in norm
            or "grupo de analisis" in norm
            or "serie de figuras" in norm
            or "series de figuras" in norm
        ):
            has_psycho_start = True
            break

    for idx in range(end_idx):
        txt = _normalize_text(page_texts[idx])
        norm = strip_accents(txt)
        if "segundo cuestionario" in norm and idx > 0:
            start_idx = idx
            break
        if has_psycho_start and idx >= 5:
            # En 2019_ext (pág. 16) y 2019_ord (pág. 13), la portada del bloque de temario tiene
            # "PRUEBAS SELECTIVAS" o "1er EJERCICIO" justo tras el psicotécnico
            if (
                ("pruebas selectivas" in norm or "1er ejercicio" in norm)
                and "laboratorio de sistemas" not in norm
                and len(norm.strip()) < 900
            ):
                start_idx = idx
                break

    return start_idx, end_idx


def _detect_temario_page_range(doc: pymupdf.Document) -> tuple[int, int]:
    """Determina `(start_idx, end_idx)` del bloque de temario leyendo el texto nativo del documento."""
    return _detect_temario_page_range_from_texts([pg.get_text("text") for pg in doc])


def _is_noise_line(line: str, in_question_area: bool) -> bool:
    stripped = line.strip()
    if not stripped:
        return True
    if WATERMARK_RE.search(stripped):
        return True
    for pat in HEADER_NOISE_PATTERNS[:-1]:
        if pat.match(stripped):
            return True
    # Un número suelto sin punto/paréntesis en un margen es número de página
    if HEADER_NOISE_PATTERNS[-1].match(stripped):
        return True
    return False


def _assess_question_quality(
    stem: str,
    opts: tuple[str, str, str, str],
    *,
    from_ocr: bool = False,
) -> Optional[str]:
    """Valida la integridad y legibilidad de una pregunta; devuelve motivo de descarte o `None` si es válida."""
    if not stem or not all(opts):
        return "pregunta incompleta (<4 opciones válidas)"

    # Enunciado cortado en mitad de sintagma sin cierre ni puntuación (PDFs con capas vectoriales/imagen)
    if re.search(r"\b(?:de|del|la|el|en|por|para|con|que\s+se|entre\s+los\s+que\s+se)\s*$", stem, re.IGNORECASE):
        return "enunciado truncado en PDF"
    # Opciones cortadas en mitad de palabra/artículo
    for letter, opt in zip(("A", "B", "C", "D"), opts):
        if re.search(r"\b(?:y\s+la|y\s+el|la\s+cifra|de\s+la|en\s+la)\s*$", opt, re.IGNORECASE):
            return f"opción {letter} truncada en PDF"

    if not from_ocr:
        return None

    # Filtro de calidad estricto para preguntas extraídas vía OCR
    if len(stem) < 12:
        return "enunciado OCR demasiado corto"

    norm_opts = [_clean_inline_spaces(o).lower() for o in opts]
    if len(set(norm_opts)) < 4:
        return "opciones OCR duplicadas o colapsadas"

    for label, part in (("enunciado", stem), ("opción A", opts[0]), ("opción B", opts[1]), ("opción C", opts[2]), ("opción D", opts[3])):
        if WATERMARK_RE.search(part):
            return f"marca de agua residual en {label}"
        if re.search(r"[—–\-_=]{4,}", part):
            return f"artefacto lineal OCR en {label}"
        non_space = [ch for ch in part if not ch.isspace()]
        if not non_space:
            return f"{label} vacía"
        garbled = sum(1 for ch in non_space if ch in OCR_GARBLED_CHARS)
        if garbled > 0 and (len(non_space) <= 8 or (garbled / len(non_space)) > 0.05):
            return f"caracteres ilegibles OCR en {label}"
        alnum = sum(1 for ch in non_space if ch.isalnum())
        if len(non_space) >= 6 and (alnum / len(non_space)) < 0.50:
            return f"baja proporción alfanumérica OCR en {label}"
        # Detectar múltiples palabras pegadas con dígitos/letras corruptos (p. ej. "De50cmatm", "Detma1j5m")
        if re.search(r"\b[A-Za-z]{2,}\d+[A-Za-z]{2,}\d*[A-Za-z]*\b", part):
            # Permitir códigos técnicos legítimos tipo M30, A42, B330, FFP3, CO2, H2O, N2, R12, etc.
            for tok in re.findall(r"\b[A-Za-z]{2,}\d+[A-Za-z]{2,}\d*[A-Za-z]*\b", part):
                if not re.fullmatch(r"(?:[A-Z]{2,5}\d{1,4}[A-Z]{0,3}|CO2|H2O|SO2|NO2|NH3|CH4|C3H8|C4H10)", tok):
                    return f"token OCR ilegible ({tok}) en {label}"

    return None


def _is_single_digit_ocr_typo(cand_num: int, expected_num: int) -> bool:
    """Detecta un error OCR de un solo dígito en el número secuencial de pregunta (p. ej. `55` por `65`)."""
    s_cand = str(cand_num)
    s_exp = str(expected_num)
    if len(s_cand) != len(s_exp) or len(s_exp) < 2:
        return False
    diffs = sum(1 for a, b in zip(s_cand, s_exp) if a != b)
    return diffs == 1


def _has_upcoming_ab_options(
    stream: list[tuple[int, str, bool]],
    start_pos: int,
    current_qnum: int,
) -> bool:
    """Comprueba si en las próximas líneas tras `start_pos` aparecen opciones `a)` y `b)` antes de otra pregunta."""
    seen_a = False
    for j in range(start_pos + 1, min(len(stream), start_pos + 24)):
        w = stream[j][1]
        m_next_q = QUESTION_START_RE.match(w)
        if m_next_q and not seen_a:
            next_cand = int(m_next_q.group(1))
            if next_cand > current_qnum:
                break
        m_o = OPTION_START_RE.match(w)
        if m_o:
            let = m_o.group(1).lower()
            if let == "a":
                seen_a = True
            elif let == "b" and seen_a:
                return True
    return False


def _parse_question_stream(
    stream: list[tuple[int, str, bool]],
    source_name: str,
) -> tuple[list[ParsedQuestion], list[str], dict[int, int], set[int]]:
    """Parsea una secuencia `(page_num, line, is_ocr)` en preguntas válidas.

    Returns:
        `(questions, warnings, failed_q_pages, gap_pages)` donde:
        - `failed_q_pages` mapea `numero_pregunta -> page_num` de preguntas descartadas/incompletas.
        - `gap_pages` recoge las páginas (1-indexed) involucradas en saltos de numeración.
    """
    warnings: list[str] = []
    failed_q_pages: dict[int, int] = {}
    gap_pages: set[int] = set()

    if not stream:
        warnings.append(f"{source_name}: no se extrajeron líneas útiles de texto.")
        return [], warnings, failed_q_pages, gap_pages

    # Encontrar el inicio real de la secuencia de preguntas (descarta portadas / instrucciones numeradas)
    first_q_idx: Optional[int] = None
    first_q_num: Optional[int] = None
    for i, (_pnum, line, _is_ocr) in enumerate(stream):
        m = QUESTION_START_RE.match(line)
        if not m:
            continue
        qnum = int(m.group(1))
        # En exámenes CBCM el bloque de temario empieza en 1, 34, 37 o 45 (descartar años o cláusulas)
        if not (1 <= qnum <= 60):
            continue
        if _has_upcoming_ab_options(stream, i, qnum):
            first_q_idx = i
            first_q_num = qnum
            break

    if first_q_idx is None or first_q_num is None:
        warnings.append(f"{source_name}: no se encontró secuencia de preguntas tipo test.")
        return [], warnings, failed_q_pages, gap_pages

    questions: list[ParsedQuestion] = []
    in_reserva = False

    cur_num: Optional[int] = None
    cur_page: int = 1
    cur_is_reserva: bool = False
    cur_from_ocr: bool = False
    cur_stem: list[str] = []
    cur_options: dict[str, list[str]] = {}
    cur_opt_key: Optional[str] = None

    def flush_current() -> None:
        nonlocal cur_num, cur_stem, cur_options, cur_opt_key, cur_from_ocr
        if cur_num is None:
            return
        stem = _merge_wrapped_lines(cur_stem)
        opt_a = _merge_wrapped_lines(cur_options.get("A", []))
        opt_b = _merge_wrapped_lines(cur_options.get("B", []))
        opt_c = _merge_wrapped_lines(cur_options.get("C", []))
        opt_d = _merge_wrapped_lines(cur_options.get("D", []))
        if stem and opt_a and opt_b and opt_c and opt_d:
            corrupted_reason = _assess_question_quality(
                stem,
                (opt_a, opt_b, opt_c, opt_d),
                from_ocr=cur_from_ocr,
            )
            if corrupted_reason:
                failed_q_pages[cur_num] = cur_page
                warnings.append(f"{source_name}: pregunta {cur_num} descartada ({corrupted_reason}).")
            else:
                questions.append(
                    ParsedQuestion(
                        numero=cur_num,
                        enunciado=stem,
                        opcion_a=opt_a,
                        opcion_b=opt_b,
                        opcion_c=opt_c,
                        opcion_d=opt_d,
                        es_reserva=cur_is_reserva,
                        page_num=cur_page,
                    )
                )
        else:
            failed_q_pages[cur_num] = cur_page
            warnings.append(
                f"{source_name}: pregunta {cur_num} incompleta (stem={bool(stem)}, "
                f"A={bool(opt_a)}, B={bool(opt_b)}, C={bool(opt_c)}, D={bool(opt_d)})."
            )
        cur_num = None
        cur_stem = []
        cur_options = {}
        cur_opt_key = None
        cur_from_ocr = False

    expected_next = first_q_num
    last_q_page = stream[first_q_idx][0]

    for rel_i, (page_num, line, line_is_ocr) in enumerate(stream[first_q_idx:]):
        abs_i = first_q_idx + rel_i
        if RESERVA_HEADER_RE.match(line):
            in_reserva = True
            continue

        # Comprobar inicio de nueva pregunta respetando monotonicidad estricta
        m_q = QUESTION_START_RE.match(line)
        if m_q:
            cand_num = int(m_q.group(1))
            has_seen_d = "D" in cur_options
            is_next_valid = (
                (cur_num is None and cand_num == expected_next)
                or (
                    cur_num is not None
                    and cand_num == cur_num + 1
                    and (
                        has_seen_d
                        or not cur_options
                        or _has_upcoming_ab_options(stream, abs_i, cand_num)
                    )
                )
                or (
                    cur_num is not None
                    and has_seen_d
                    and cur_num + 1 < cand_num <= cur_num + 5
                )
            )
            # En texto OCR, recuperar un error de 1 solo dígito en el nº consecutivo (p. ej. `55.` por `65.`)
            if (
                not is_next_valid
                and line_is_ocr
                and cur_num is not None
                and has_seen_d
                and _is_single_digit_ocr_typo(cand_num, cur_num + 1)
                and _has_upcoming_ab_options(stream, abs_i, cur_num + 1)
            ):
                logger.debug(
                    "%s pág. %d: corregido nº de pregunta OCR %d -> %d",
                    source_name,
                    page_num,
                    cand_num,
                    cur_num + 1,
                )
                cand_num = cur_num + 1
                is_next_valid = True

            if is_next_valid:
                if cur_num is not None and cand_num > cur_num + 1:
                    for p in range(min(last_q_page, page_num), max(last_q_page, page_num) + 1):
                        gap_pages.add(p)
                flush_current()
                cur_num = cand_num
                cur_page = page_num
                last_q_page = page_num
                cur_is_reserva = in_reserva
                cur_from_ocr = line_is_ocr
                first_body = m_q.group(2).strip()
                cur_stem = [first_body] if first_body else []
                cur_options = {}
                cur_opt_key = None
                expected_next = cand_num + 1
                continue

        if cur_num is None:
            continue

        if line_is_ocr:
            cur_from_ocr = True

        # Comprobar inicio de opción A/B/C/D en orden esperado
        m_opt = OPTION_START_RE.match(line)
        if m_opt:
            letter = m_opt.group(1).upper()
            body = m_opt.group(2).strip()
            expected_letter = (
                "A"
                if "A" not in cur_options
                else "B"
                if "B" not in cur_options
                else "C"
                if "C" not in cur_options
                else "D"
                if "D" not in cur_options
                else None
            )
            if letter == expected_letter:
                cur_opt_key = letter
                cur_options[letter] = [body] if body else []
                continue

        # Continuación del enunciado o de la opción activa
        if cur_opt_key is not None:
            cur_options[cur_opt_key].append(line)
        else:
            cur_stem.append(line)

    flush_current()
    return questions, warnings, failed_q_pages, gap_pages


def _build_stream_from_pages(
    page_texts: list[str],
    start_idx: int,
    end_idx: int,
    ocr_overrides: dict[int, str],
) -> list[tuple[int, str, bool]]:
    """Construye la secuencia `(page_num, line, is_ocr)` combinando texto nativo y páginas OCR."""
    stream: list[tuple[int, str, bool]] = []
    for idx in range(start_idx, end_idx):
        page_num = idx + 1
        if idx in ocr_overrides:
            for cleaned in clean_ocr_text(ocr_overrides[idx]):
                stream.append((page_num, cleaned, True))
        else:
            raw = _normalize_text(page_texts[idx])
            for raw_line in raw.splitlines():
                cleaned = _clean_inline_spaces(raw_line)
                if not cleaned:
                    continue
                if _is_noise_line(cleaned, in_question_area=bool(stream)):
                    continue
                stream.append((page_num, cleaned, False))
    return stream


def _page_has_visual_content(page: pymupdf.Page) -> bool:
    """Comprueba si una página tiene imágenes o trazos vectoriales (evita OCR en hojas en blanco)."""
    return bool(page.get_images()) or len(page.get_drawings()) > 10


def _page_looks_partially_non_text(page: pymupdf.Page, raw_text: str) -> bool:
    """Detecta páginas híbridas con preguntas/opciones incrustadas en curvas vectoriales o imágenes (p. ej. 2018)."""
    if bool(page.get_images()) or len(page.get_drawings()) > 20:
        return True
    empty_opts = len(re.findall(r"(?m)^\s*[a-dA-D]\s*[).]\s*$", raw_text))
    return empty_opts >= 2


def parse_cuestionario_pdf(
    pdf_path: Path,
    *,
    enable_ocr: bool = True,
    ocr_dpi: int = DEFAULT_OCR_DPI,
) -> tuple[list[ParsedQuestion], list[str]]:
    """Extrae preguntas de temario (`numero`, `enunciado`, `opcion_a..d`, `es_reserva`) de un PDF.

    Incluye fallback automático con Tesseract OCR (`spa`, 300 DPI, `ThreadPoolExecutor`) cuando:
    1. El documento completo o páginas concretas del temario tienen `< 120` caracteres útiles nativos.
    2. Una página nativa presenta preguntas descartadas/incompletas o saltos de numeración causados por
       capas de imagen/vectores (p. ej. preguntas 80-81, 84-88, 92, 101 y 132 del examen 2018).

    Returns:
        `(questions, warnings)` donde `warnings` recoge avisos de calidad o páginas omitidas.
    """
    warnings: list[str] = []
    has_tesseract = enable_ocr and shutil.which("tesseract") is not None

    doc = pymupdf.open(pdf_path)
    try:
        native_texts = [_normalize_text(pg.get_text("text")) for pg in doc]
        useful_counts = [count_useful_page_chars(txt) for txt in native_texts]
        non_scanned_pages = sum(1 for c in useful_counts if c >= MIN_USEFUL_PAGE_CHARS)

        # Caso A: documento mayoritaria o totalmente escaneado (p. ej. 2019 ordinario)
        if non_scanned_pages < 3:
            if not has_tesseract:
                total_chars = sum(useful_counts)
                warnings.append(
                    f"{pdf_path.name}: PDF escaneado sin capa de texto nativo ({total_chars} caracteres útiles); "
                    f"Tesseract OCR no disponible."
                )
                return [], warnings

            pages_to_ocr = [
                idx
                for idx in range(len(doc))
                if useful_counts[idx] < MIN_USEFUL_PAGE_CHARS and _page_has_visual_content(doc[idx])
            ]
            logger.info(
                "%s: detectado PDF escaneado (%d/%d páginas sin texto nativo); ejecutando Tesseract OCR (%d DPI)...",
                pdf_path.name,
                len(pages_to_ocr),
                len(doc),
                ocr_dpi,
            )
            ocr_texts = _ocr_pdf_pages(doc, pages_to_ocr, dpi=ocr_dpi)
            combined_texts = [
                ocr_texts.get(idx, native_texts[idx]) for idx in range(len(doc))
            ]
            start_idx, end_idx = _detect_temario_page_range_from_texts(combined_texts)
            stream = _build_stream_from_pages(native_texts, start_idx, end_idx, ocr_texts)
            questions, parse_warnings, _failed, _gaps = _parse_question_stream(stream, pdf_path.name)
            warnings.extend(parse_warnings)
            return questions, warnings

        # Caso B: documento con capa de texto nativo (puede contener páginas escaneadas o huecos puntuales)
        start_idx, end_idx = _detect_temario_page_range_from_texts(native_texts)

        # Pass 1: OCR para cualquier página del bloque de temario con < 120 chars útiles y contenido visual
        initial_ocr_indices = [
            idx
            for idx in range(start_idx, end_idx)
            if useful_counts[idx] < MIN_USEFUL_PAGE_CHARS and _page_has_visual_content(doc[idx])
        ]
        ocr_overrides: dict[int, str] = {}
        if initial_ocr_indices and has_tesseract:
            logger.info(
                "%s: ejecutando OCR en %d página(s) escaneada(s) del temario...",
                pdf_path.name,
                len(initial_ocr_indices),
            )
            raw_ocr = _ocr_pdf_pages(doc, initial_ocr_indices, dpi=ocr_dpi)
            for idx, ocr_txt in raw_ocr.items():
                cleaned_ocr = clean_ocr_text(ocr_txt)
                if sum(len(re.sub(r"\s+", "", ln)) for ln in cleaned_ocr) >= MIN_USEFUL_PAGE_CHARS:
                    ocr_overrides[idx] = ocr_txt

        stream = _build_stream_from_pages(native_texts, start_idx, end_idx, ocr_overrides)
        questions, parse_warnings, failed_q_pages, gap_pages = _parse_question_stream(
            stream, pdf_path.name
        )

        # Pass 2: rescate puntual por OCR de páginas con preguntas incompletas/truncadas o huecos de numeración
        candidate_rescue_pages = set(failed_q_pages.values()) | gap_pages
        rescue_indices = sorted(
            pno - 1
            for pno in candidate_rescue_pages
            if start_idx <= (pno - 1) < end_idx
            and (pno - 1) not in ocr_overrides
            and _page_looks_partially_non_text(doc[pno - 1], native_texts[pno - 1])
        )

        if rescue_indices and has_tesseract:
            logger.info(
                "%s: rescate OCR puntual en %d página(s) con preguntas incompletas/faltantes (%s)...",
                pdf_path.name,
                len(rescue_indices),
                ", ".join(str(i + 1) for i in rescue_indices),
            )
            rescue_ocr = _ocr_pdf_pages(doc, rescue_indices, dpi=ocr_dpi)
            if rescue_ocr:
                hybrid_overrides = {**ocr_overrides, **rescue_ocr}
                hybrid_stream = _build_stream_from_pages(
                    native_texts, start_idx, end_idx, hybrid_overrides
                )
                hybrid_questions, hybrid_warnings, _h_failed, _h_gaps = _parse_question_stream(
                    hybrid_stream, pdf_path.name
                )

                # Preservar intactas todas las preguntas nativas limpias de Pass 1 y añadir solo las rescatadas
                native_by_num = {q.numero: q for q in questions}
                rescued_nums: set[int] = set()
                for hq in hybrid_questions:
                    if hq.numero not in native_by_num:
                        native_by_num[hq.numero] = hq
                        rescued_nums.add(hq.numero)

                if rescued_nums:
                    logger.info(
                        "%s: rescatadas %d pregunta(s) limpias vía OCR puntual: %s",
                        pdf_path.name,
                        len(rescued_nums),
                        sorted(rescued_nums),
                    )
                    questions = [native_by_num[n] for n in sorted(native_by_num)]
                    # Mantener solo avisos de preguntas que NO fueron rescatadas limpiamente
                    filtered_warnings: list[str] = []
                    for w in parse_warnings:
                        m_w = re.search(r"pregunta\s+(\d+)\s+(?:descartada|incompleta)", w)
                        if m_w and int(m_w.group(1)) in rescued_nums:
                            continue
                        filtered_warnings.append(w)
                    # Añadir avisos del pase híbrido solo para números que siguen sin rescatarse
                    for hw in hybrid_warnings:
                        m_hw = re.search(r"pregunta\s+(\d+)\s+(?:descartada|incompleta)", hw)
                        if m_hw and int(m_hw.group(1)) not in native_by_num and hw not in filtered_warnings:
                            filtered_warnings.append(hw)
                    warnings.extend(filtered_warnings)
                else:
                    warnings.extend(parse_warnings)
            else:
                warnings.extend(parse_warnings)
        else:
            warnings.extend(parse_warnings)

        return questions, warnings
    finally:
        doc.close()



@dataclass(slots=True)
class CrossReferencedQuestion:
    """Pregunta verificada contra plantilla oficial (no anulada y respetando reservas activadas)."""

    question: ParsedQuestion
    correcta: AnswerLetter
    es_reserva_activada: bool
    plantilla_definitiva: bool


@dataclass(slots=True)
class CrossReferenceStats:
    """Estadísticas de cruce entre cuestionario y plantilla correctora."""

    bundle_id: str
    parsed_questions: int = 0
    plantilla_entries: int = 0
    plantilla_definitiva: bool = False
    annulled_titular: int = 0
    annulled_reserva: int = 0
    reserves_total: int = 0
    reserves_activated: int = 0
    reserves_unactivated_skipped: int = 0
    missing_in_plantilla: int = 0
    verified_total: int = 0
    warnings: list[str] = field(default_factory=list)


def cross_reference_exam(
    questions: list[ParsedQuestion],
    plantilla: PlantillaParseResult,
    bundle: ExamBundle,
    *,
    include_all_reserves: bool = False,
) -> tuple[list[CrossReferencedQuestion], CrossReferenceStats]:
    """Cruza las preguntas parseadas con la plantilla oficial descartando anuladas y respetando reservas activadas.

    Reglas oficiales del Tribunal CAM:
    1. Toda pregunta marcada como `ANULADA` en la plantilla se descarta.
    2. Si existen preguntas de reserva (`PREGUNTAS DE RESERVA` en el cuestionario o `es_reserva=True`
       en la plantilla), se activan por orden estrictamente tantas reservas válidas (no anuladas)
       como preguntas titulares del bloque de temario hayan sido anuladas.
    3. Las reservas no activadas se omiten por defecto (salvo `include_all_reserves=True`),
       ya que solo las reservas activadas son auditadas en la resolución definitiva de impugnaciones.
    """
    stats = CrossReferenceStats(
        bundle_id=bundle.bundle_id,
        parsed_questions=len(questions),
        plantilla_entries=len(plantilla.entries),
        plantilla_definitiva=plantilla.es_definitiva or bundle.has_definitive_plantilla,
    )

    if not questions or not plantilla.entries:
        return [], stats

    # Separar titulares y reservas combinando la marca del cuestionario y la de la plantilla
    titular_qs: list[ParsedQuestion] = []
    reserva_qs: list[ParsedQuestion] = []
    for q in sorted(questions, key=lambda item: item.numero):
        p_entry = plantilla.entries.get(q.numero)
        is_res = q.es_reserva or (p_entry.es_reserva if p_entry is not None else False)
        if is_res:
            reserva_qs.append(q)
        else:
            titular_qs.append(q)

    stats.reserves_total = len(reserva_qs)

    verified: list[CrossReferencedQuestion] = []

    # 1. Procesar titulares
    for q in titular_qs:
        p_entry = plantilla.entries.get(q.numero)
        if p_entry is None:
            stats.missing_in_plantilla += 1
            stats.warnings.append(f"{bundle.bundle_id}: pregunta {q.numero} no encontrada en plantilla.")
            continue
        if p_entry.is_annulled:
            stats.annulled_titular += 1
            continue
        if p_entry.respuesta not in ("A", "B", "C", "D"):
            stats.missing_in_plantilla += 1
            continue
        verified.append(
            CrossReferencedQuestion(
                question=q,
                correcta=p_entry.respuesta,  # type: ignore[arg-type]
                es_reserva_activada=False,
                plantilla_definitiva=stats.plantilla_definitiva,
            )
        )

    # 2. Procesar reservas respetando activación por anulaciones de titulares
    needed_reserves = stats.annulled_titular
    activated_so_far = 0
    for q in reserva_qs:
        p_entry = plantilla.entries.get(q.numero)
        if p_entry is None:
            stats.missing_in_plantilla += 1
            continue
        if p_entry.is_annulled:
            stats.annulled_reserva += 1
            continue
        if p_entry.respuesta not in ("A", "B", "C", "D"):
            stats.missing_in_plantilla += 1
            continue

        if activated_so_far < needed_reserves:
            activated_so_far += 1
            stats.reserves_activated += 1
            verified.append(
                CrossReferencedQuestion(
                    question=q,
                    correcta=p_entry.respuesta,  # type: ignore[arg-type]
                    es_reserva_activada=True,
                    plantilla_definitiva=stats.plantilla_definitiva,
                )
            )
        elif include_all_reserves:
            verified.append(
                CrossReferencedQuestion(
                    question=q,
                    correcta=p_entry.respuesta,  # type: ignore[arg-type]
                    es_reserva_activada=False,
                    plantilla_definitiva=stats.plantilla_definitiva,
                )
            )
        else:
            stats.reserves_unactivated_skipped += 1

    stats.verified_total = len(verified)
    return verified, stats
