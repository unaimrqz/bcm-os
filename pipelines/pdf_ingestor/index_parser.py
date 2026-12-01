"""Parser de `00. Introducción y epígrafes.pdf` y validador estructural de temas."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Optional

try:
    import pymupdf
except ImportError:  # pragma: no cover
    import fitz as pymupdf  # type: ignore[no-redef]

from .cleaner import extract_clean_document_lines, normalize_inline_spaces
from .models import EpigrafeRecord, TemaStructureRef, ValidationReport

TEMA_ITEM_START_RE = re.compile(r"^(\d{1,2})\.\s+(.+)$")

# Ejemplos:
#   "1. Objeto y alcance (apartados 1.1, 1.2 y 1.4)."
#   "5. Operatividad del plan [apartados 5.1 (5.1.2), 5.3, 5.4, 5.5]."
TOP_CODE_RE = re.compile(r"(?:^|[.\];])\s*(\d{1,2})\.\s+[A-ZÁÉÍÓÚÜÑ]")
DOTTED_CODE_RE = re.compile(r"\b(\d{1,2}(?:\.\d{1,2}){1,3})\b")
LEGAL_REF_RE = re.compile(
    r"\b(T[ií]tulo\s+(?:Preliminar|[IVX]+)|Cap[ií]tulo\s+[IVX]+|Disposici[oó]n(?:es)?\s+(?:adicional(?:es)?|transitoria(?:s)?|final(?:es)?|derogatoria(?:s)?))\b",
    re.IGNORECASE,
)


def parse_intro_epigrafes(pdf_path: Path) -> dict[int, TemaStructureRef]:
    """Parsea `00. Introducción y epígrafes.pdf` y devuelve las referencias de los 35 temas."""
    doc = pymupdf.open(str(pdf_path))
    try:
        lines, _ = extract_clean_document_lines(doc, skip_cover=True, skip_toc_pages=False)
    finally:
        doc.close()

    # Localizar la sección "EPÍGRAFES"
    start_idx = 0
    for idx, ln in enumerate(lines):
        if ln.text.strip().upper() in ("EPÍGRAFES", "EPIGRAFES"):
            start_idx = idx + 1
            break

    entries: dict[int, list[str]] = {}
    current_tema: Optional[int] = None
    expected_next = 1

    for ln in lines[start_idx:]:
        txt = ln.text.strip()
        if not txt:
            continue

        m = TEMA_ITEM_START_RE.match(txt)
        if m:
            num = int(m.group(1))
            # Aceptar nuevo tema si coincide con secuencia 1..35 (evita confundir "1. Objeto y alcance" dentro del texto del tema 6)
            if 1 <= num <= 35 and num == expected_next and ln.x0 < 120.0:
                current_tema = num
                entries[current_tema] = [m.group(2).strip()]
                expected_next = num + 1
                continue

        if current_tema is not None:
            entries[current_tema].append(txt)

    refs: dict[int, TemaStructureRef] = {}
    for tema_id, parts in sorted(entries.items()):
        raw_desc = normalize_inline_spaces(" ".join(parts))
        refs[tema_id] = _build_structure_ref(tema_id, raw_desc)

    return refs


def _build_structure_ref(tema_id: int, raw_desc: str) -> TemaStructureRef:
    """Extrae códigos numéricos esperados, referencias legales y títulos de epígrafe de una entrada."""
    expected_codes: list[str] = []

    # 1. Buscar códigos de nivel 1 explícitos ("1. Objeto y alcance...", "4. Estructura...", "5. Operatividad...")
    for m in TOP_CODE_RE.finditer(raw_desc):
        code = m.group(1)
        if code not in expected_codes:
            expected_codes.append(code)

    # 2. Buscar subcódigos punteados explícitos (ej. "1.1", "1.2", "1.4", "5.1", "5.1.2", "5.3", "5.4", "5.5")
    # Filtrar posibles números de ley o fechas (que van con '/' o año de 4 dígitos)
    for m in DOTTED_CODE_RE.finditer(raw_desc):
        code = m.group(1)
        # Verificar que no sea parte de un número con barra (ej. "1/2006") ni versión rara
        start, end = m.span(1)
        prev_ch = raw_desc[start - 1] if start > 0 else " "
        next_ch = raw_desc[end] if end < len(raw_desc) else " "
        if prev_ch == "/" or next_ch == "/":
            continue
        if code not in expected_codes:
            expected_codes.append(code)

    # Ordenar códigos respetando orden de aparición pero asegurando padres si hay hijos
    legal_refs: list[str] = []
    for m in LEGAL_REF_RE.finditer(raw_desc):
        ref_txt = normalize_inline_spaces(m.group(1))
        if ref_txt.lower() not in {r.lower() for r in legal_refs}:
            legal_refs.append(ref_txt)

    # Extraer frases/títulos de apartado separados por punto (útil para temas técnicos 8-35)
    topic_titles: list[str] = []
    sentences = [s.strip() for s in re.split(r"\.\s+", raw_desc) if s.strip()]
    if len(sentences) > 1:
        for sent in sentences[1:]:
            cleaned = sent.rstrip(".").strip()
            if cleaned and not re.match(r"^(?:a|b)\.\s", cleaned, re.IGNORECASE):
                topic_titles.append(cleaned)

    return TemaStructureRef(
        tema_id=tema_id,
        raw_description=raw_desc,
        expected_codes=expected_codes,
        expected_legal_refs=legal_refs,
        expected_topic_titles=topic_titles,
    )


def validate_epigrafes(
    tema_id: int,
    mode: str,
    epigrafes: list[EpigrafeRecord],
    ref: Optional[TemaStructureRef],
) -> ValidationReport:
    """Valida los epígrafes segmentados de un tema frente a `00. Introducción y epígrafes.pdf`."""
    report = ValidationReport(
        tema_id=tema_id,
        mode=mode,
        has_reference=ref is not None,
    )

    if not epigrafes:
        report.warnings.append("No se extrajo ningún epígrafe del PDF.")
        return report

    # Verificar unicidad de códigos jerárquicos
    codes = [e.codigo_jerarquico for e in epigrafes]
    if len(codes) != len(set(codes)):
        report.warnings.append("Se detectaron códigos jerárquicos duplicados.")

    if ref is None:
        report.notes.append("Sin referencia en `00. Introducción y epígrafes.pdf`.")
        return report

    # Caso 1: La referencia oficial declara códigos numéricos explícitos (ej. Tema 6: 1, 1.1, 1.2, 1.4, 4, 5, 5.1, 5.1.2, 5.3, 5.4, 5.5)
    if ref.expected_codes:
        report.expected_codes_total = len(ref.expected_codes)
        extracted_set = set(codes)
        for expected in ref.expected_codes:
            if expected in extracted_set:
                report.expected_codes_matched.append(expected)
            else:
                report.expected_codes_missing.append(expected)

        if report.expected_codes_missing:
            report.warnings.append(
                f"Faltan códigos esperados según Introducción y epígrafes: {', '.join(report.expected_codes_missing)}"
            )
        else:
            report.notes.append(
                f"Estructura validada: {len(report.expected_codes_matched)}/{report.expected_codes_total} "
                f"códigos oficiales de `00. Introducción y epígrafes.pdf` presentes."
            )
        return report

    # Caso 2: La referencia oficial enumera Títulos/Capítulos/Disposiciones legales (ej. Temas 1, 3a, 5)
    if ref.expected_legal_refs:
        joined_titles = " | ".join(e.titulo.lower() for e in epigrafes)
        matched = 0
        missing_legal: list[str] = []
        for lref in ref.expected_legal_refs:
            key = lref.lower()
            # Aceptar singular/plural en disposiciones
            base = re.sub(r"es$", "", key)
            if key in joined_titles or base in joined_titles:
                matched += 1
            else:
                missing_legal.append(lref)
        if missing_legal:
            report.notes.append(
                f"Referencias legales verificadas: {matched}/{len(ref.expected_legal_refs)} "
                f"(no literales en títulos: {', '.join(missing_legal)})"
            )
        else:
            report.notes.append(
                f"Referencias legales validadas: {matched}/{len(ref.expected_legal_refs)} presentes."
            )
        return report

    # Caso 3: Tema legislativo completo sin sub-lista explícita (ej. Tema 4 DL 1/2006) o tema con lista descriptiva
    if mode == "legal":
        report.notes.append(
            f"Norma completa (estructura legal: {len(epigrafes)} epígrafes entre Títulos/Capítulos/Secciones/Disposiciones) "
            f"conforme a `00. Introducción y epígrafes.pdf`."
        )
    elif ref.expected_topic_titles:
        extracted_titles_norm = " ".join(_norm_cmp(e.titulo) for e in epigrafes)
        matched_topics = sum(
            1
            for t in ref.expected_topic_titles
            if _norm_cmp(t) in extracted_titles_norm
            or any(w in extracted_titles_norm for w in _norm_cmp(t).split() if len(w) > 5)
        )
        report.notes.append(
            f"Cobertura temática orientativa: {matched_topics}/{len(ref.expected_topic_titles)} "
            f"apartados mencionados en `00. Introducción y epígrafes.pdf`."
        )
    else:
        report.notes.append(
            f"Tema presente en `00. Introducción y epígrafes.pdf` ({len(epigrafes)} epígrafes extraídos)."
        )

    return report


def _norm_cmp(text: str) -> str:
    """Normaliza texto para comparación tolerante de títulos."""
    import unicodedata

    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return re.sub(r"\s+", " ", text).strip()
