#!/usr/bin/env python3
"""Validador programático estricto + anti-alucinación para `preguntas` y `fsrs_cards`.

Reglas invariables verificadas:
1. Constraints SQL de `docs/DATABASE.sql`:
   - `tema_id` entero en `1..35`.
   - `epigrafe_id` UUID válido perteneciente al `tema_id` y con contenido real.
   - `correcta` en `{'A', 'B', 'C', 'D'}`.
   - `opcion_a..d`: 4 opciones no vacías, sin prefijos redundantes (`A)`) y mutuamente distintas.
   - `origen` en `{'oficial_tribunal', 'ia_trampa', 'radar_academia', 'propia'}`.
   - `dificultad` en `1..5`, `estado` en `{'activa', 'borrador', 'anulada'}`, `es_trampa_literal` booleano.
2. Anti-alucinación obligatoria (`verify_cita_literal`):
   - Verifica que `cita_literal` coincida con un fragmento real dentro de `contenido_md` o
     `correccion_oficial` del epígrafe asignado (normalizando espacios, tildes, ordinales y puntuación).
   - En modo `--strict-literal`, exige subcadena normalizada exacta (`score == 1.0`).
   - En modo estándar (`min_similarity`, por defecto `0.92`), exige además coincidencia exacta de todos
     los guarismos (`\\d+`) y verbos/negaciones críticos (`no`, `salvo`, `excepto`, `podra`, `debera`)
     dentro de la ventana emparejada.
3. Deduplicación SHA-256 (`compute_hash_dedup`):
   - Compatible 1:1 con `computeEnunciadoHash` en `web/src/features/tests/scoring.ts`.
4. Flashcards Cloze atómicas (`validate_flashcard`):
   - Verifica sintaxis `{{c1::...}}` compatible con `CLOZE_REGEX` del frontend (`web/src/features/fsrs/types.ts`),
     brevedad atómica, pertenencia de `epigrafe_id` y anclaje anti-alucinación en el texto del epígrafe.
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence

from dotenv import load_dotenv

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.question_factory.models import (
         VALID_CORRECTA,
        VALID_ESTADO,
        VALID_ORIGEN,
        BatchValidationReport,
        EpigrafeRecord,
        OpcionLetra,
        PreguntaEstado,
        PreguntaOrigen,
        ValidatedFlashcard,
        ValidatedPregunta,
        ValidationIssue,
        compute_flashcard_uuid,
        normalize_flashcard_key,
    )
    from pipelines.question_factory.supabase_io import (
        create_supabase_client,
        fetch_epigrafes,
        load_epigrafes_from_json,
        parse_temas_arg,
    )
else:
    from .models import (
        VALID_CORRECTA,
        VALID_ESTADO,
        VALID_ORIGEN,
        BatchValidationReport,
        EpigrafeRecord,
        OpcionLetra,
        PreguntaEstado,
        PreguntaOrigen,
        ValidatedFlashcard,
        ValidatedPregunta,
        ValidationIssue,
        compute_flashcard_uuid,
        normalize_flashcard_key,
    )
    from .supabase_io import (
        create_supabase_client,
        fetch_epigrafes,
        load_epigrafes_from_json,
        parse_temas_arg,
    )

UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
# Exactamente la misma expresión regular que `web/src/features/fsrs/types.ts`
CLOZE_REGEX = re.compile(r"\{\{c(\d+)::([^}:]+?)(?:::([^}]+?))?\}\}", re.IGNORECASE)
LEADING_OPTION_PREFIX_RE = re.compile(r"^\s*[A-Da-d]\s*[\)\.\-:]\s+")
CRITICAL_MODAL_TOKENS = frozenset(
    {
        "no",
        "nunca",
        "jamas",
        "salvo",
        "excepto",
        "unicamente",
        "exclusivamente",
        "podra",
        "podran",
        "debera",
        "deberan",
        "tendra",
        "tendran",
        "sera",
        "seran",
        "habiles",
        "naturales",
    }
)

MAX_FLASHCARD_ANVERSO_CHARS = 320
MAX_FLASHCARD_REVERSO_CHARS = 420
MIN_CITA_NORMALIZED_CHARS = 20
MIN_CITA_WORDS = 4


@dataclass(frozen=True)
class LiteralMatchResult:
    """Resultado de comprobar `cita_literal` contra el epígrafe oficial."""

    verified: bool
    score: float
    source_field: str
    reason: str = ""


def compute_hash_dedup(enunciado: str) -> str:
    """Calcula el SHA-256 normalizado del enunciado (1:1 con `computeEnunciadoHash` en TS)."""
    nfd = unicodedata.normalize("NFD", enunciado)
    without_marks = re.sub(r"[\u0300-\u036f]", "", nfd)
    normalized = re.sub(r"\s+", " ", without_marks.lower()).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def normalize_for_literal_match(text: str) -> str:
    """Normaliza espacios, tildes, ordinales, guiones suaves, Markdown y signos de puntuación."""
    if not text:
        return ""
    # Eliminar guiones blandos de corte de línea PDF y marcas Markdown inline
    cleaned = text.replace("\u00ad", "")
    cleaned = cleaned.replace("ª", "a").replace("º", "o")
    cleaned = re.sub(r"[*_`~]+", "", cleaned)
    nfd = unicodedata.normalize("NFD", cleaned.lower())
    without_accents = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    alnum_spaces = re.sub(r"[^a-z0-9]+", " ", without_accents)
    return re.sub(r"\s+", " ", alnum_spaces).strip()


def _preserve_critical_tokens(cita_tokens: Sequence[str], window_tokens: Sequence[str]) -> bool:
    """Impide falsos positivos difusos cuando cambian cifras o verbos/negaciones clave."""
    win_set = set(window_tokens)
    for tok in cita_tokens:
        if tok.isdigit() and tok not in win_set:
            return False
        if tok in CRITICAL_MODAL_TOKENS and tok not in win_set:
            return False
    return True


def _best_window_similarity(norm_cita: str, norm_source: str) -> float:
    """Busca la ventana de palabras con mayor similitud léxica respetando cifras y modales."""
    if not norm_cita or not norm_source:
        return 0.0
    if norm_cita in norm_source:
        return 1.0

    cita_words = norm_cita.split()
    src_words = norm_source.split()
    n_cita = len(cita_words)
    n_src = len(src_words)
    if n_cita == 0 or n_src == 0:
        return 0.0

    if n_src <= n_cita:
        if not _preserve_critical_tokens(cita_words, src_words):
            return 0.0
        return difflib.SequenceMatcher(None, norm_cita, norm_source).ratio()

    anchor = max(cita_words, key=len)
    anchor_prefix = anchor[: max(4, min(6, len(anchor)))]
    candidate_starts: set[int] = set()
    for idx, w in enumerate(src_words):
        if w.startswith(anchor_prefix):
            low = max(0, idx - n_cita)
            high = min(n_src - 1, idx + 2)
            for pos in range(low, high + 1):
                candidate_starts.add(pos)

    if not candidate_starts:
        step = max(1, n_cita // 3)
        candidate_starts = set(range(0, max(1, n_src - n_cita + 1), step))

    best = 0.0
    for start in sorted(candidate_starts):
        for delta in (0, -1, 1):
            win_len = max(1, n_cita + delta)
            win_tokens = src_words[start : start + win_len]
            if not win_tokens:
                continue
            if not _preserve_critical_tokens(cita_words, win_tokens):
                continue
            win_str = " ".join(win_tokens)
            score = difflib.SequenceMatcher(None, norm_cita, win_str).ratio()
            if score > best:
                best = score
                if best >= 0.995:
                    return best

    return best


def verify_cita_literal(
    cita_literal: str,
    epigrafe: EpigrafeRecord,
    *,
    strict_literal: bool = False,
    min_similarity: float = 0.92,
) -> LiteralMatchResult:
    """Comprueba que `cita_literal` existe realmente en `contenido_md` o `correccion_oficial`."""
    norm_cita = normalize_for_literal_match(cita_literal)
    cita_words = norm_cita.split()

    if len(norm_cita) < MIN_CITA_NORMALIZED_CHARS or len(cita_words) < MIN_CITA_WORDS:
        return LiteralMatchResult(
            verified=False,
            score=0.0,
            source_field="none",
            reason=(
                f"`cita_literal` demasiado corta ({len(cita_words)} palabras, "
                f"mínimo {MIN_CITA_WORDS} palabras y {MIN_CITA_NORMALIZED_CHARS} caracteres)."
            ),
        )

    norm_md = normalize_for_literal_match(epigrafe.contenido_md)
    norm_corr = normalize_for_literal_match(epigrafe.correccion_oficial or "")
    norm_combined = f"{norm_md} {norm_corr}".strip()

    if norm_md and norm_cita in norm_md:
        return LiteralMatchResult(verified=True, score=1.0, source_field="contenido_md")
    if norm_corr and norm_cita in norm_corr:
        return LiteralMatchResult(verified=True, score=1.0, source_field="correccion_oficial")
    if norm_combined and norm_cita in norm_combined:
        return LiteralMatchResult(verified=True, score=1.0, source_field="combined")

    if strict_literal:
        best_debug = max(
            _best_window_similarity(norm_cita, norm_md),
            _best_window_similarity(norm_cita, norm_corr),
        )
        return LiteralMatchResult(
            verified=False,
            score=best_debug,
            source_field="none",
            reason=(
                f"No coincide literalmente (modo estricto 100%) con el epígrafe "
                f"T{epigrafe.tema_id:02d} [{epigrafe.codigo_jerarquico}] "
                f"(mejor similitud={best_debug:.3f})."
            ),
        )

    score_md = _best_window_similarity(norm_cita, norm_md)
    score_corr = _best_window_similarity(norm_cita, norm_corr)
    best_score = max(score_md, score_corr)
    best_field = "contenido_md" if score_md >= score_corr else "correccion_oficial"

    if best_score >= min_similarity:
        return LiteralMatchResult(
            verified=True,
            score=best_score,
            source_field=best_field,
        )

    return LiteralMatchResult(
        verified=False,
        score=best_score,
        source_field="none",
        reason=(
            f"Posible alucinación: `cita_literal` no verifica contra epígrafe "
            f"T{epigrafe.tema_id:02d} [{epigrafe.codigo_jerarquico}] "
            f"(similitud={best_score:.3f} < {min_similarity:.2f})."
        ),
    )


class EpigrafeCatalog:
    """Índice en memoria de epígrafes reales para resolución y validación O(1)."""

    def __init__(self, epigrafes: Iterable[EpigrafeRecord]) -> None:
        self.by_id: dict[str, EpigrafeRecord] = {}
        self.by_tema_code: dict[tuple[int, str], EpigrafeRecord] = {}
        self.temas_loaded: set[int] = set()

        for ep in epigrafes:
            self.by_id[ep.id.lower()] = ep
            self.by_tema_code[(ep.tema_id, ep.codigo_jerarquico.strip())] = ep
            self.temas_loaded.add(ep.tema_id)

    def resolve(
        self,
        epigrafe_id: Optional[str],
        tema_id: Optional[int] = None,
        codigo_jerarquico: Optional[str] = None,
    ) -> Optional[EpigrafeRecord]:
        if epigrafe_id:
            found = self.by_id.get(epigrafe_id.strip().lower())
            if found is not None:
                return found
        if tema_id is not None and codigo_jerarquico:
            return self.by_tema_code.get((tema_id, codigo_jerarquico.strip()))
        return None


def _parse_int_strict(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and re.match(r"^\s*-?\d+\s*$", value):
        return int(value.strip())
    return None


def validate_pregunta(
    raw: dict[str, Any],
    catalog: EpigrafeCatalog,
    *,
    strict_literal: bool = False,
    min_similarity: float = 0.92,
) -> tuple[Optional[ValidatedPregunta], list[str]]:
    """Valida una pregunta contra `docs/DATABASE.sql` y contra el texto oficial del epígrafe."""
    errors: list[str] = []

    tema_id = _parse_int_strict(raw.get("tema_id"))
    if tema_id is None or not (1 <= tema_id <= 35):
        errors.append("`tema_id` debe ser un entero entre 1 y 35.")

    raw_ep_id = raw.get("epigrafe_id")
    ep_id_str = str(raw_ep_id).strip() if isinstance(raw_ep_id, str) and raw_ep_id.strip() else None
    raw_code = raw.get("codigo_jerarquico")
    code_str = str(raw_code).strip() if isinstance(raw_code, str) and raw_code.strip() else None

    if ep_id_str and not UUID_RE.match(ep_id_str):
        errors.append(f"`epigrafe_id` no es un UUID válido: '{ep_id_str}'.")

    epigrafe = catalog.resolve(ep_id_str, tema_id=tema_id, codigo_jerarquico=code_str)
    if epigrafe is None:
        errors.append(
            f"No existe el epígrafe asignado en Supabase (`epigrafe_id={ep_id_str}`, "
            f"`tema_id={tema_id}`, `codigo_jerarquico={code_str}`)."
        )
    else:
        if tema_id is not None and epigrafe.tema_id != tema_id:
            errors.append(
                f"`epigrafe_id` pertenece al Tema {epigrafe.tema_id}, pero la pregunta declara `tema_id={tema_id}`."
            )
        if not epigrafe.has_content:
            errors.append(
                f"El epígrafe T{epigrafe.tema_id:02d} [{epigrafe.codigo_jerarquico}] es un contenedor vacío (0 chars)."
            )

    enunciado = str(raw.get("enunciado") or "").strip()
    if len(enunciado) < 15:
        errors.append("`enunciado` vacío o demasiado corto (< 15 caracteres).")

    options: dict[str, str] = {}
    for letter, key in (("A", "opcion_a"), ("B", "opcion_b"), ("C", "opcion_c"), ("D", "opcion_d")):
        val = raw.get(key)
        text = str(val).strip() if isinstance(val, str) else ""
        if not text:
            errors.append(f"`{key}` no puede estar vacía.")
        elif LEADING_OPTION_PREFIX_RE.match(text):
            errors.append(
                f"`{key}` incluye prefijo de letra redundante ('{text[:6]}...'); la UI ya renderiza A/B/C/D."
            )
        options[letter] = text

    if all(options.values()):
        norm_opts = [normalize_for_literal_match(v) for v in options.values()]
        if len(set(norm_opts)) < 4 or any(not no for no in norm_opts):
            errors.append("Las 4 opciones (`opcion_a`..`opcion_d`) deben ser no vacías y distintas entre sí.")

    correcta_raw = str(raw.get("correcta") or "").strip().upper()
    if correcta_raw not in VALID_CORRECTA:
        errors.append(f"`correcta` debe ser A, B, C o D (recibido: '{raw.get('correcta')}').")

    explicacion = str(raw.get("explicacion") or "").strip()
    if len(explicacion) < 20:
        errors.append("`explicacion` es obligatoria y debe justificar la respuesta (>= 20 caracteres).")

    origen_raw = str(raw.get("origen") or "ia_trampa").strip()
    if origen_raw not in VALID_ORIGEN:
        errors.append(
            f"`origen` inválido: '{origen_raw}' (permitidos: {', '.join(VALID_ORIGEN)})."
        )

    es_trampa_raw = raw.get("es_trampa_literal", False)
    if not isinstance(es_trampa_raw, bool):
        errors.append("`es_trampa_literal` debe ser un valor booleano (`true`/`false`).")

    dificultad = _parse_int_strict(raw.get("dificultad", 3))
    if dificultad is None or not (1 <= dificultad <= 5):
        errors.append(f"`dificultad` debe ser un entero entre 1 y 5 (recibido: '{raw.get('dificultad')}').")

    estado_raw = str(raw.get("estado") or "activa").strip()
    if estado_raw not in VALID_ESTADO:
        errors.append(
            f"`estado` inválido: '{estado_raw}' (permitidos: {', '.join(VALID_ESTADO)})."
        )

    cita_literal = str(raw.get("cita_literal") or "").strip()
    match_res = LiteralMatchResult(verified=False, score=0.0, source_field="none")
    if not cita_literal:
        errors.append("`cita_literal` es obligatoria para verificar trazabilidad anti-alucinación.")
    elif epigrafe is not None and epigrafe.has_content:
        match_res = verify_cita_literal(
            cita_literal,
            epigrafe,
            strict_literal=strict_literal,
            min_similarity=min_similarity,
        )
        if not match_res.verified:
            errors.append(match_res.reason)

    if errors or epigrafe is None or tema_id is None or dificultad is None:
        return None, errors

    hash_dedup = compute_hash_dedup(enunciado)
    validated = ValidatedPregunta(
        tema_id=tema_id,
        epigrafe_id=epigrafe.id,
        enunciado=enunciado,
        opcion_a=options["A"],
        opcion_b=options["B"],
        opcion_c=options["C"],
        opcion_d=options["D"],
        correcta=correcta_raw,  # type: ignore[arg-type]
        explicacion=explicacion,
        cita_literal=cita_literal,
        origen=origen_raw,  # type: ignore[arg-type]
        es_trampa_literal=bool(es_trampa_raw),
        dificultad=dificultad,
        estado=estado_raw,  # type: ignore[arg-type]
        hash_dedup=hash_dedup,
        literal_score=match_res.score,
        literal_source=match_res.source_field,
    )
    return validated, []


def validate_flashcard(
    raw: dict[str, Any],
    catalog: EpigrafeCatalog,
    *,
    strict_literal: bool = False,
    min_similarity: float = 0.92,
) -> tuple[Optional[ValidatedFlashcard], list[str]]:
    """Valida una flashcard cloze atómica para `fsrs_cards` (`tipo = 'flashcard_cloze'`)."""
    errors: list[str] = []

    raw_tema = raw.get("tema_id")
    tema_id: Optional[int] = None
    if raw_tema is not None and raw_tema != "":
        tema_id = _parse_int_strict(raw_tema)
        if tema_id is None or not (1 <= tema_id <= 35):
            errors.append("`tema_id` en flashcard debe ser un entero entre 1 y 35.")

    raw_ep_id = raw.get("epigrafe_id")
    ep_id_str = str(raw_ep_id).strip() if isinstance(raw_ep_id, str) and raw_ep_id.strip() else None
    raw_code = raw.get("codigo_jerarquico")
    code_str = str(raw_code).strip() if isinstance(raw_code, str) and raw_code.strip() else None

    if ep_id_str and not UUID_RE.match(ep_id_str):
        errors.append(f"`epigrafe_id` no es un UUID válido: '{ep_id_str}'.")

    epigrafe = catalog.resolve(ep_id_str, tema_id=tema_id, codigo_jerarquico=code_str)
    if epigrafe is None:
        errors.append(
            f"No existe el epígrafe asignado a la flashcard (`epigrafe_id={ep_id_str}`, "
            f"`tema_id={tema_id}`, `codigo_jerarquico={code_str}`)."
        )
    else:
        if tema_id is not None and epigrafe.tema_id != tema_id:
            errors.append(
                f"`epigrafe_id` pertenece al Tema {epigrafe.tema_id}, pero la flashcard declara `tema_id={tema_id}`."
            )
        if not epigrafe.has_content:
            errors.append(
                f"El epígrafe T{epigrafe.tema_id:02d} [{epigrafe.codigo_jerarquico}] está vacío (0 chars)."
            )

    anverso = str(raw.get("anverso") or raw.get("front") or "").strip()
    reverso = str(raw.get("reverso") or raw.get("back") or "").strip()

    if len(anverso) < 12:
        errors.append("`anverso` vacío o demasiado corto (< 12 caracteres).")
    elif len(anverso) > MAX_FLASHCARD_ANVERSO_CHARS:
        errors.append(
            f"`anverso` excede el límite atómico ({len(anverso)} > {MAX_FLASHCARD_ANVERSO_CHARS} caracteres)."
        )
    elif anverso.count("\n") > 2:
        errors.append("`anverso` debe ser atómico (sin párrafos múltiples).")

    if not reverso:
        errors.append("`reverso` no puede estar vacío.")
    elif len(reverso) > MAX_FLASHCARD_REVERSO_CHARS:
        errors.append(
            f"`reverso` excede el límite atómico ({len(reverso)} > {MAX_FLASHCARD_REVERSO_CHARS} caracteres)."
        )

    cloze_matches = list(CLOZE_REGEX.finditer(anverso))
    raw_open_braces = anverso.count("{{")
    raw_close_braces = anverso.count("}}")
    if not cloze_matches:
        errors.append(
            "`anverso` debe incluir al menos una oclusión Cloze válida `{{c1::dato}}` o `{{c1::dato::pista}}` "
            "(sin ':' ni '}' dentro del dato)."
        )
    elif len(cloze_matches) != raw_open_braces or raw_open_braces != raw_close_braces:
        errors.append(
            "`anverso` contiene llaves `{{...}}` mal formadas o con ':' dentro de la respuesta que rompen `CLOZE_REGEX`."
        )
    elif len(cloze_matches) > 2:
        errors.append(
            f"`anverso` tiene {len(cloze_matches)} huecos Cloze; cada flashcard atómica debe evaluar 1 dato (máx 2)."
        )

    cita_raw = raw.get("cita_literal")
    cita_literal = str(cita_raw).strip() if isinstance(cita_raw, str) and cita_raw.strip() else None
    literal_score = 1.0

    if epigrafe is not None and epigrafe.has_content:
        if cita_literal:
            match_res = verify_cita_literal(
                cita_literal,
                epigrafe,
                strict_literal=strict_literal,
                min_similarity=min_similarity,
            )
            literal_score = match_res.score
            if not match_res.verified:
                errors.append(match_res.reason)
        elif cloze_matches:
            # Si no trae `cita_literal`, verificar que cada respuesta Cloze exista en el epígrafe
            norm_corpus = normalize_for_literal_match(
                f"{epigrafe.contenido_md}\n{epigrafe.correccion_oficial or ''}"
            )
            for m in cloze_matches:
                target = normalize_for_literal_match(m.group(2))
                if target and target not in norm_corpus:
                    errors.append(
                        f"El dato Cloze '{m.group(2)}' no aparece literalmente en el epígrafe "
                        f"T{epigrafe.tema_id:02d} [{epigrafe.codigo_jerarquico}]."
                    )

    if errors or epigrafe is None:
        return None, errors

    card_id = compute_flashcard_uuid(anverso, reverso)
    validated = ValidatedFlashcard(
        id=card_id,
        tema_id=epigrafe.tema_id,
        epigrafe_id=epigrafe.id,
        anverso=anverso,
        reverso=reverso,
        cita_literal=cita_literal,
        literal_score=literal_score,
    )
    return validated, []


def validate_batch(
    preguntas_raw: Sequence[dict[str, Any]],
    flashcards_raw: Sequence[dict[str, Any]],
    epigrafes: Iterable[EpigrafeRecord],
    *,
    strict_literal: bool = False,
    min_similarity: float = 0.92,
) -> BatchValidationReport:
    """Valida un lote completo de preguntas y flashcards incluyendo deduplicación interna."""
    catalog = EpigrafeCatalog(epigrafes)
    report = BatchValidationReport()

    seen_hashes: dict[str, int] = {}
    for idx, item in enumerate(preguntas_raw, start=1):
        preview = str(item.get("enunciado") or "")[:70].strip()
        if not isinstance(item, dict):
            report.issues.append(
                ValidationIssue("pregunta", idx, ["El elemento no es un objeto JSON."], preview)
            )
            continue

        validated, errs = validate_pregunta(
            item,
            catalog,
            strict_literal=strict_literal,
            min_similarity=min_similarity,
        )
        if errs or validated is None:
            report.issues.append(ValidationIssue("pregunta", idx, errs, preview))
            continue

        if validated.hash_dedup in seen_hashes:
            prev_idx = seen_hashes[validated.hash_dedup]
            report.issues.append(
                ValidationIssue(
                    "pregunta",
                    idx,
                    [f"`enunciado` duplicado dentro del lote (mismo `hash_dedup` que pregunta #{prev_idx})."],
                    preview,
                )
            )
            continue

        seen_hashes[validated.hash_dedup] = idx
        report.valid_preguntas.append(validated)

    seen_card_keys: dict[str, int] = {}
    for idx, item in enumerate(flashcards_raw, start=1):
        preview = str(item.get("anverso") or "")[:70].strip()
        if not isinstance(item, dict):
            report.issues.append(
                ValidationIssue("flashcard", idx, ["El elemento no es un objeto JSON."], preview)
            )
            continue

        validated_card, errs = validate_flashcard(
            item,
            catalog,
            strict_literal=strict_literal,
            min_similarity=min_similarity,
        )
        if errs or validated_card is None:
            report.issues.append(ValidationIssue("flashcard", idx, errs, preview))
            continue

        norm_key = normalize_flashcard_key(validated_card.anverso, validated_card.reverso)
        if norm_key in seen_card_keys:
            prev_idx = seen_card_keys[norm_key]
            report.issues.append(
                ValidationIssue(
                    "flashcard",
                    idx,
                    [f"Flashcard duplicada dentro del lote (misma clave que flashcard #{prev_idx})."],
                    preview,
                )
            )
            continue

        seen_card_keys[norm_key] = idx
        report.valid_flashcards.append(validated_card)

    return report


def parse_batch_payload(payload: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Acepta objeto `{'preguntas': [...], 'flashcards': [...]}` o un array directo."""
    if isinstance(payload, dict):
        pregs = payload.get("preguntas") or []
        cards = payload.get("flashcards") or payload.get("fsrs_cards") or []
        if not isinstance(pregs, list) or not isinstance(cards, list):
            raise ValueError("`preguntas` y `flashcards` deben ser listas JSON.")
        return pregs, cards

    if isinstance(payload, list):
        pregs_list: list[dict[str, Any]] = []
        cards_list: list[dict[str, Any]] = []
        for entry in payload:
            if isinstance(entry, dict) and ("anverso" in entry or "front" in entry):
                cards_list.append(entry)
            else:
                pregs_list.append(entry)
        return pregs_list, cards_list

    raise ValueError("El archivo JSON debe tener raíz objeto `{preguntas, flashcards}` o lista `[...]`.")


def infer_temas_from_items(
    preguntas_raw: Sequence[dict[str, Any]],
    flashcards_raw: Sequence[dict[str, Any]],
) -> list[int]:
    """Extrae la lista ordenada de `tema_id` presentes en el lote."""
    temas: set[int] = set()
    for item in (*preguntas_raw, *flashcards_raw):
        if isinstance(item, dict):
            tid = _parse_int_strict(item.get("tema_id"))
            if tid is not None and 1 <= tid <= 35:
                temas.add(tid)
    return sorted(temas)


def format_validation_summary(report: BatchValidationReport) -> str:
    """Genera un informe legible con métricas de calidad por tema, letra, dificultad y literalidad."""
    lines: list[str] = []
    lines.append("=" * 84)
    lines.append("BCM-OS · QUESTION FACTORY VALIDATION REPORT")
    lines.append("=" * 84)
    lines.append(
        f"Preguntas válidas  : {len(report.valid_preguntas)} | "
        f"Flashcards válidas : {len(report.valid_flashcards)} | "
        f"Incidencias        : {len(report.issues)}"
    )

    if report.valid_preguntas:
        exact_q = sum(1 for p in report.valid_preguntas if p.literal_score >= 0.9999)
        trampa_q = sum(1 for p in report.valid_preguntas if p.es_trampa_literal)
        trampa_pct = (trampa_q / len(report.valid_preguntas)) * 100.0
        dist_letters = {
            letra: sum(1 for p in report.valid_preguntas if p.correcta == letra)
            for letra in VALID_CORRECTA
        }
        dist_dif = {
            d: sum(1 for p in report.valid_preguntas if p.dificultad == d)
            for d in range(1, 6)
            if any(p.dificultad == d for p in report.valid_preguntas)
        }
        lines.append(
            f"Verificación cita  : {exact_q}/{len(report.valid_preguntas)} exactas (100% literal) | "
            f"Trampa literal: {trampa_q}/{len(report.valid_preguntas)} ({trampa_pct:.1f}%)"
        )
        lines.append(
            "Distribución A-D   : "
            + ", ".join(f"{k}={v}" for k, v in dist_letters.items())
            + " | Dificultad: "
            + ", ".join(f"D{k}={v}" for k, v in dist_dif.items())
        )

    temas_seen = sorted(
        {p.tema_id for p in report.valid_preguntas} | {f.tema_id for f in report.valid_flashcards}
    )
    if temas_seen:
        lines.append("-" * 84)
        for tid in temas_seen:
            t_pregs = [p for p in report.valid_preguntas if p.tema_id == tid]
            t_cards = [f for f in report.valid_flashcards if f.tema_id == tid]
            t_trampa = sum(1 for p in t_pregs if p.es_trampa_literal)
            t_pct = (t_trampa / len(t_pregs) * 100.0) if t_pregs else 0.0
            t_letters = "/".join(
                f"{ltr}:{sum(1 for p in t_pregs if p.correcta == ltr)}" for ltr in VALID_CORRECTA
            )
            lines.append(
                f"  Tema {tid:02d} -> {len(t_pregs):>3} preguntas "
                f"(trampa={t_trampa}/{len(t_pregs)} [{t_pct:.0f}%], {t_letters}) | "
                f"{len(t_cards):>3} flashcards cloze"
            )

    if report.issues:
        lines.append("-" * 84)
        lines.append(f"ERRORES DE VALIDACIÓN ({len(report.issues)}):")
        for issue in report.issues:
            lines.append(f"  - {issue.format_line()}")

    lines.append("=" * 84)
    return "\n".join(lines)


def main(argv: Optional[list[str]] = None) -> int:
    repo_root = Path(__file__).resolve().parents[2]
    load_dotenv(repo_root / ".env")
    load_dotenv()

    parser = argparse.ArgumentParser(
        prog="question_factory.validator",
        description="Validador estricto y anti-alucinación para lotes de preguntas y flashcards FSRS.",
    )
    parser.add_argument(
        "--input",
        "-i",
        type=Path,
        required=True,
        help="Ruta al archivo JSON del lote (`{preguntas, flashcards}` o lista).",
    )
    parser.add_argument(
        "--temas",
        type=str,
        default=None,
        help="Temas a descargar desde Supabase (ej. '4,5,6'). Si se omite, se infieren del lote.",
    )
    parser.add_argument(
        "--epigrafes-json",
        type=Path,
        default=None,
        help="Archivo JSON local de epígrafes (opcional; si se omite, consulta Supabase en vivo).",
    )
    parser.add_argument(
        "--strict-literal",
        action="store_true",
        help="Exige coincidencia literal normalizada al 100%% (`score == 1.0`) en `cita_literal`.",
    )
    parser.add_argument(
        "--min-similarity",
        type=float,
        default=0.92,
        help="Umbral mínimo de similitud cuando no se activa `--strict-literal` (por defecto: 0.92).",
    )
    args = parser.parse_args(argv)

    raw_payload = json.loads(args.input.read_text(encoding="utf-8"))
    preguntas_raw, flashcards_raw = parse_batch_payload(raw_payload)

    if args.epigrafes_json is not None:
        epigrafes = load_epigrafes_from_json(args.epigrafes_json)
    else:
        temas = parse_temas_arg(args.temas) if args.temas else infer_temas_from_items(preguntas_raw, flashcards_raw)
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
    return 0 if report.is_clean else 1


if __name__ == "__main__":
    raise SystemExit(main())
