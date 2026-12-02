"""Parseo de PDFs de cuestionarios oficiales CBCM, plantillas correctoras y cruce con reservas/anulaciones.

Soporta los formatos oficiales de la Comunidad de Madrid (2018–2026):
- Cuestionarios de temario independientes (2023 ord/ext, 2025, 2026: preguntas 45..184 + 185..190 reserva).
- Cuestionarios combinados psicotécnico + temario (2018: 34..133; 2019 ext: 37..141).
- Plantillas correctoras definitivas (incluyendo resoluciones multipágina con Prueba Nº 2 / extraordinaria)
  y plantillas provisionales.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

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

# Patrones de ruido repetitivo / marcas de agua en PDFs oficiales CAM
WATERMARK_RE = re.compile(r"(?:JRI\s+){3,}|(?:^|\s)I\s+JRI\s+JRI", re.IGNORECASE)
HEADER_NOISE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^(?:BE_)?BC\d+\s*[-–]\s*\d+\s*$", re.IGNORECASE),
    re.compile(r"^CM\s*[-–]\s*\d+\s*$", re.IGNORECASE),
    re.compile(r"^P\s*[áa]\s*g\s*i\s*n\s*a\s*\d+\s*(?:\|\s*\d+|de\s*\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^P[áa]g\.?\s*\d+(?:\s*/\s*\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^Direcci[oó]n\s+General\s+de\s+Emergencias\.?$", re.IGNORECASE),
    re.compile(r"^AGENCIA\s+DE\s+SEGURIDAD\s*$", re.IGNORECASE),
    re.compile(r"^Y\s+EMERGENCIAS\s+MADRID\s+112\s*$", re.IGNORECASE),
    re.compile(r"^AGENCIA\s+DE\s+SEGURIDAD\s+Y\s+EMERGENCIAS\s+MADRID\s+112\s*$", re.IGNORECASE),
    re.compile(r"^©\s*Copyright\b.*$", re.IGNORECASE),
    re.compile(r"^-\s*\d+\s*-$"),
    re.compile(r"^\d{1,3}$"),  # Número de página suelto (validado aparte para no borrar nº de pregunta)
)

RESERVA_HEADER_RE = re.compile(r"^PREGUNTAS?\s+DE\s+RESERVA\s*:?\s*$", re.IGNORECASE)
QUESTION_START_RE = re.compile(r"^(\d{1,3})\s*(?:\.-|\.|[)])\s*(.*)$")
OPTION_START_RE = re.compile(r"^([a-dA-D])\s*[).]\s*(.*)$")
PLANTILLA_PAIR_RE = re.compile(r"\b(\d{1,3})\s+(ANULADA?|[ABCD])\b", re.IGNORECASE)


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
        if re.search(r"[a-záéíóúüñ]-$", result) and re.match(r"^[a-záéíóúüñ]", nxt):
            result = result[:-1] + nxt
        else:
            result = f"{result} {nxt}"
    return _clean_inline_spaces(result)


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


def _detect_temario_page_range(doc: pymupdf.Document) -> tuple[int, int]:
    """Determina `(start_idx, end_idx)` (0-indexed, end exclusivo) del bloque de temario en un PDF.

    Si un PDF combina Cuestionario 1 (psicotécnico) y Cuestionario 2 (temario), salta el psicotécnico
    y se detiene antes de una eventual plantilla correctora incrustada al final del mismo PDF.
    """
    n_pages = len(doc)
    start_idx = 0
    end_idx = n_pages

    # Detectar plantilla correctora incrustada al final (p. ej. 2019_ext_examen.pdf pág. 38)
    for idx in range(n_pages - 1, max(0, n_pages - 4), -1):
        norm = strip_accents(doc[idx].get_text("text"))
        if "plantilla correctora" in norm and "respuesta correcta" in norm:
            end_idx = idx
            break

    # Detectar salto de psicotécnico -> segundo cuestionario / temario
    has_psycho_start = False
    for idx in range(min(5, end_idx)):
        txt = _normalize_text(doc[idx].get_text("text"))
        norm = strip_accents(txt)
        if (
            "laboratorio de sistemas" in norm
            or "cuestionario psicotecnico" in norm
            or "33 preguntas mas 3 de reserva" in norm
            or "40 preguntas mas 4 de reserva" in norm
        ):
            has_psycho_start = True
            break

    for idx in range(end_idx):
        txt = _normalize_text(doc[idx].get_text("text"))
        norm = strip_accents(txt)
        if "segundo cuestionario" in norm and idx > 0:
            start_idx = idx
            break
        if has_psycho_start and idx >= 5:
            # En 2019_ext, la portada del bloque de temario está en pág. 16 con "1er EJERCICIO" y fecha
            # justo después de las preguntas 34..36 de reserva del psicotécnico
            if (
                ("pruebas selectivas" in norm or "1er ejercicio" in norm)
                and "laboratorio de sistemas" not in norm
                and len(norm.strip()) < 900
            ):
                start_idx = idx
                break

    return start_idx, end_idx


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


def parse_cuestionario_pdf(pdf_path: Path) -> tuple[list[ParsedQuestion], list[str]]:
    """Extrae preguntas de temario (`numero`, `enunciado`, `opcion_a..d`, `es_reserva`) de un PDF.

    Returns:
        `(questions, warnings)` donde `warnings` recoge avisos (p. ej. PDF escaneado sin texto nativo).
    """
    warnings: list[str] = []
    doc = pymupdf.open(pdf_path)
    try:
        total_chars = sum(len(pg.get_text("text").strip()) for pg in doc)
        if total_chars < 500:
            warnings.append(
                f"{pdf_path.name}: PDF escaneado sin capa de texto nativo ({total_chars} caracteres); omitido sin OCR."
            )
            return [], warnings

        start_idx, end_idx = _detect_temario_page_range(doc)

        # Recolectar líneas limpias con su número de página
        stream: list[tuple[int, str]] = []
        for idx in range(start_idx, end_idx):
            page_num = idx + 1
            raw = _normalize_text(doc[idx].get_text("text"))
            for raw_line in raw.splitlines():
                cleaned = _clean_inline_spaces(raw_line)
                if not cleaned:
                    continue
                if _is_noise_line(cleaned, in_question_area=bool(stream)):
                    continue
                stream.append((page_num, cleaned))
    finally:
        doc.close()

    if not stream:
        warnings.append(f"{pdf_path.name}: no se extrajeron líneas útiles de texto.")
        return [], warnings

    # Encontrar el inicio real de la secuencia de preguntas (descarta portadas / instrucciones numeradas)
    first_q_idx: Optional[int] = None
    first_q_num: Optional[int] = None
    for i, (_pnum, line) in enumerate(stream):
        m = QUESTION_START_RE.match(line)
        if not m:
            continue
        qnum = int(m.group(1))
        # En exámenes CBCM el bloque de temario empieza en 1, 34, 37 o 45 (descartar años o cláusulas)
        if not (1 <= qnum <= 60):
            continue
        # Verificar que antes de la siguiente pregunta (y en las próximas 20 líneas)
        # aparezcan las opciones `a)`/`a.` Y `b)`/`b.` (evita confundir instrucciones numeradas 1..9)
        seen_a = False
        seen_b = False
        for j in range(i + 1, min(len(stream), i + 24)):
            w = stream[j][1]
            m_next_q = QUESTION_START_RE.match(w)
            if m_next_q and not seen_a:
                next_cand = int(m_next_q.group(1))
                if next_cand > qnum:
                    break
            m_o = OPTION_START_RE.match(w)
            if m_o:
                let = m_o.group(1).lower()
                if let == "a":
                    seen_a = True
                elif let == "b" and seen_a:
                    seen_b = True
                    break
        if seen_a and seen_b:
            first_q_idx = i
            first_q_num = qnum
            break

    if first_q_idx is None or first_q_num is None:
        warnings.append(f"{pdf_path.name}: no se encontró secuencia de preguntas tipo test.")
        return [], warnings

    questions: list[ParsedQuestion] = []
    in_reserva = False

    cur_num: Optional[int] = None
    cur_page: int = 1
    cur_is_reserva: bool = False
    cur_stem: list[str] = []
    cur_options: dict[str, list[str]] = {}
    cur_opt_key: Optional[str] = None

    def _looks_corrupted_fragment(stem: str, opts: tuple[str, str, str, str]) -> Optional[str]:
        """Detecta preguntas con texto truncado/roto por capas de imagen en PDFs antiguos (p. ej. 2018)."""
        # Enunciado cortado en mitad de sintagma sin cierre ni puntuación
        if re.search(r"\b(?:de|del|la|el|en|por|para|con|que\s+se|entre\s+los\s+que\s+se)\s*$", stem, re.IGNORECASE):
            return "enunciado truncado en PDF"
        # Opciones cortadas en mitad de palabra/artículo
        for letter, opt in zip(("A", "B", "C", "D"), opts):
            if re.search(r"\b(?:y\s+la|y\s+el|la\s+cifra|de\s+la|en\s+la)\s*$", opt, re.IGNORECASE):
                return f"opción {letter} truncada en PDF"
        return None

    def flush_current() -> None:
        nonlocal cur_num, cur_stem, cur_options, cur_opt_key
        if cur_num is None:
            return
        stem = _merge_wrapped_lines(cur_stem)
        opt_a = _merge_wrapped_lines(cur_options.get("A", []))
        opt_b = _merge_wrapped_lines(cur_options.get("B", []))
        opt_c = _merge_wrapped_lines(cur_options.get("C", []))
        opt_d = _merge_wrapped_lines(cur_options.get("D", []))
        if stem and opt_a and opt_b and opt_c and opt_d:
            corrupted_reason = _looks_corrupted_fragment(stem, (opt_a, opt_b, opt_c, opt_d))
            if corrupted_reason:
                warnings.append(f"{pdf_path.name}: pregunta {cur_num} descartada ({corrupted_reason}).")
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
            warnings.append(
                f"{pdf_path.name}: pregunta {cur_num} incompleta (stem={bool(stem)}, "
                f"A={bool(opt_a)}, B={bool(opt_b)}, C={bool(opt_c)}, D={bool(opt_d)})."
            )
        cur_num = None
        cur_stem = []
        cur_options = {}
        cur_opt_key = None

    expected_next = first_q_num

    for page_num, line in stream[first_q_idx:]:
        if RESERVA_HEADER_RE.match(line):
            in_reserva = True
            continue

        # Comprobar inicio de nueva pregunta respetando monotonicidad estricta
        m_q = QUESTION_START_RE.match(line)
        if m_q:
            cand_num = int(m_q.group(1))
            # Aceptar si es exactamente el primer número o avanza de forma monotónica (+1..+5)
            # y la pregunta actual ya tiene al menos opción 'D' (o aún no hay pregunta abierta)
            has_seen_d = "D" in cur_options
            is_next_valid = (
                (cur_num is None and cand_num == expected_next)
                or (
                    cur_num is not None
                    and cand_num == cur_num + 1
                    and (has_seen_d or not cur_options)
                )
                or (
                    cur_num is not None
                    and has_seen_d
                    and cur_num + 1 < cand_num <= cur_num + 5
                )
            )
            if is_next_valid:
                flush_current()
                cur_num = cand_num
                cur_page = page_num
                cur_is_reserva = in_reserva
                first_body = m_q.group(2).strip()
                cur_stem = [first_body] if first_body else []
                cur_options = {}
                cur_opt_key = None
                expected_next = cand_num + 1
                continue

        if cur_num is None:
            continue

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
    return questions, warnings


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
