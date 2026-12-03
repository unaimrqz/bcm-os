#!/usr/bin/env python3
"""Generador automático vía API Gemini (`gemini-4-hydrogen` -> `gemini-3.8-flash`) para BCM-OS.

Lee epígrafes reales desde Supabase (`--temas 4,5,6`), construye prompts de alta exigencia
tipo Tribunal CAM + flashcards cloze atómicas FSRS, filtra el resultado con `validator.py`
(anti-alucinación sobre `cita_literal`) y permite exportar a JSON o hacer `upsert` directo.

Uso:
    # Solo descargar epígrafes reales de Supabase a JSON
    python3 pipelines/question_factory/generate.py --temas 4,5,6 --only-fetch --out /tmp/epigrafes_t456.json

    # Generar preguntas y flashcards con cascada Gemini + validación estricta
    python3 pipelines/question_factory/generate.py --temas 4,5,6 --questions-per-epigrafe 2 --flashcards-per-epigrafe 2 --dry-run
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any, Optional, Sequence

from dotenv import load_dotenv

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from pipelines.question_factory.models import (
        EpigrafeRecord,
        ValidatedFlashcard,
        ValidatedPregunta,
    )
    from pipelines.question_factory.supabase_io import (
        create_supabase_client,
        fetch_active_question_counts_by_epigrafe,
        fetch_epigrafes,
        parse_temas_arg,
        save_epigrafes_to_json,
        upsert_flashcards_cloze,
        upsert_preguntas,
    )
    from pipelines.question_factory.validator import (
        format_validation_summary,
        validate_batch,
    )
else:
    from .models import EpigrafeRecord, ValidatedFlashcard, ValidatedPregunta
    from .supabase_io import (
        create_supabase_client,
        fetch_active_question_counts_by_epigrafe,
        fetch_epigrafes,
        parse_temas_arg,
        save_epigrafes_to_json,
        upsert_flashcards_cloze,
        upsert_preguntas,
    )
    from .validator import format_validation_summary, validate_batch

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_CASCADE: tuple[str, ...] = (
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
)
GEMINI_HTTP_TIMEOUT_MS = 60_000
MIN_EPIGRAFE_CHARS_FOR_GENERATION = 220


def resolve_gemini_cascade(model_arg: Optional[str] = None) -> tuple[str, ...]:
    """Resuelve la cascada ordenada de modelos Gemini (`gemini-4-hydrogen` -> `gemini-3.8-flash`)."""
    raw = (model_arg if model_arg is not None else os.getenv("GEMINI_MODEL", "")).strip()
    if not raw:
        return DEFAULT_GEMINI_CASCADE

    requested = [m.strip() for m in raw.split(",") if m.strip()]
    if not requested:
        return DEFAULT_GEMINI_CASCADE

    chain: list[str] = []
    for candidate in (*requested, *DEFAULT_GEMINI_CASCADE):
        if candidate not in chain:
            chain.append(candidate)
    return tuple(chain)


def _is_gemini4_model(model_name: str) -> bool:
    low = model_name.lower()
    return low.startswith("gemini-4") or "hydrogen" in low


def _omits_sampling_params(model_name: str) -> bool:
    low = model_name.lower()
    return _is_gemini4_model(low) or low.startswith(
        ("gemini-3.6", "gemini-3.7", "gemini-3.8", "gemini-3.9")
    )


def _build_http_options(types: Any, timeout_ms: int = GEMINI_HTTP_TIMEOUT_MS) -> Any:
    kwargs: dict[str, Any] = {"timeout": timeout_ms}
    retry_cls = getattr(types, "HttpRetryOptions", None)
    if retry_cls is not None:
        try:
            kwargs["retry_options"] = retry_cls(attempts=1)
        except (TypeError, ValueError):
            pass
    return types.HttpOptions(**kwargs)


def _build_generation_config(types: Any, model_name: str) -> Any:
    """Configura `GenerateContentConfig` respetando las invariantes de Gemini 4 y 3.8."""
    kwargs: dict[str, Any] = {
        "response_mime_type": "application/json",
    }
    if _is_gemini4_model(model_name):
        thinking_cls = getattr(types, "ThinkingConfig", None)
        if thinking_cls is not None:
            level_enum = getattr(types, "ThinkingLevel", None)
            high_level = getattr(level_enum, "HIGH", "HIGH") if level_enum is not None else "HIGH"
            try:
                kwargs["thinking_config"] = thinking_cls(thinking_level=high_level)
            except (TypeError, ValueError):
                pass
    elif not _omits_sampling_params(model_name):
        kwargs["temperature"] = 0.25

    return types.GenerateContentConfig(**kwargs)


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end == -1 or end <= start:
            raise
        parsed = json.loads(text[start : end + 1])

    if not isinstance(parsed, dict):
        raise ValueError("La respuesta del modelo no es un objeto JSON `{preguntas, flashcards}`.")
    return parsed


def _is_cascade_retriable_error(exc: Exception) -> bool:
    if isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower():
        return True
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if val in (404, 408, 429, 503, 504) or str(val) in {"404", "408", "429", "503", "504"}:
            return True
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "429",
            "503",
            "504",
            "404",
            "quota",
            "resource_exhausted",
            "unavailable",
            "overloaded",
            "timed out",
            "timeout",
            "not_found",
            "not found",
        )
    )


def build_tribunal_prompt(
    epigrafe: EpigrafeRecord,
    num_questions: int,
    num_flashcards: int,
) -> str:
    """Construye el prompt de generación tipo Tribunal CAM anclado al texto oficial."""
    corr_block = (
        f"\nCORRECCIÓN OFICIAL 2026 VINCULADA:\n\"\"\"\n{epigrafe.correccion_oficial}\n\"\"\"\n"
        if epigrafe.correccion_oficial
        else ""
    )

    return f"""Eres vocal redactor del Tribunal Calificador de las oposiciones al **Cuerpo de Bomberos de la Comunidad de Madrid (Bombero Especialista Conductor)**.

Debes generar exactamente **{num_questions} preguntas tipo test de alta exigencia (nivel Tribunal CAM)** y **{num_flashcards} flashcards Cloze atómicas FSRS** basadas EXCLUSIVAMENTE en el siguiente epígrafe oficial del temario:

- `tema_id`: {epigrafe.tema_id}
- `epigrafe_id`: "{epigrafe.id}"
- `codigo_jerarquico`: "{epigrafe.codigo_jerarquico}"
- `titulo`: "{epigrafe.titulo}"

TEXTO OFICIAL DEL EPÍGRAFE (`contenido_md`):
\"\"\"
{epigrafe.contenido_md}
\"\"\"
{corr_block}
REGLAS ESTRICTAS DE CALIDAD TRIBUNAL CAM:
1. **Cero preguntas obvias ni distractores ridículos**: las 4 opciones (`opcion_a`..`opcion_d`) deben tener longitud y registro jurídico/técnico homogéneos, sin prefijos `"A) "` ni `"a. "`.
2. **Distractores plausibles de tribunal**:
   - Intercambio de verbos modales (`deberá` vs `podrá`, `será` vs `podrá ser`, `preceptivo` vs `potestativo`).
   - Días hábiles vs naturales, meses vs años, silencios administrativos (estimatorio vs desestimatorio), plazos exactos.
   - Intercambio de órganos competentes (Consejo de Gobierno vs Consejero vs Dirección General vs Director del Plan vs Director de Operaciones vs CECOP/CECOPI vs PMA).
   - Excepciones legales (`salvo`, `excepto`, `no obstante`), graduación de infracciones/sanciones (leves/graves/muy graves) y requisitos acumulativos (`y`) vs alternativos (`o`).
3. **Equilibrio y metadatos**:
   - Reparte `correcta` equilibradamente entre `"A"`, `"B"`, `"C"` y `"D"`.
   - Al menos el 50% de las preguntas deben tener `"es_trampa_literal": true`.
   - Usa `"origen": "ia_trampa"` y `"dificultad"` entre `3` (media), `4` (alta) y `5` (muy alta).
4. **Anti-alucinación obligatoria (`cita_literal`)**:
   - `cita_literal` DEBE ser una **subcadena literal exacta (verbatim, palabra por palabra)** copiada del `contenido_md` o `correccion_oficial` anterior (mínimo 6 palabras). Un validador automático rechazará cualquier pregunta cuya `cita_literal` no aparezca literalmente en el texto.
   - `explicacion` debe explicar con precisión quirúrgica por qué la opción correcta es verdadera y exactamente qué palabra/plazo/órgano falsea el distractor más peligroso.
5. **Flashcards Cloze atómicas (`flashcards`)**:
   - Cada tarjeta evalúa **UN ÚNICO dato atómico** (plazo, cifra, órgano competente, umbral o definición clave), NUNCA párrafos largos (`anverso` <= 240 caracteres).
   - Usa sintaxis Cloze compatible: `{{{{c1::dato exacto}}}}` o `{{{{c1::dato exacto::pista breve}}}}` (NUNCA pongas dos puntos `:` dentro del `dato exacto`).
   - Incluye `cita_literal` verbatim del texto que respalda la tarjeta.

ESQUEMA JSON EXACTO A DEVOLVER (sin bloques markdown):
{{
  "preguntas": [
    {{
      "tema_id": {epigrafe.tema_id},
      "epigrafe_id": "{epigrafe.id}",
      "enunciado": "...",
      "opcion_a": "...",
      "opcion_b": "...",
      "opcion_c": "...",
      "opcion_d": "...",
      "correcta": "A",
      "explicacion": "...",
      "cita_literal": "...",
      "origen": "ia_trampa",
      "es_trampa_literal": true,
      "dificultad": 4
    }}
  ],
  "flashcards": [
    {{
      "tema_id": {epigrafe.tema_id},
      "epigrafe_id": "{epigrafe.id}",
      "anverso": "En el DL 1/2006, el plazo de ... es de {{{{c1::3 meses::plazo}}}}.",
      "reverso": "3 meses (art. X DL 1/2006).",
      "cita_literal": "..."
    }}
  ]
}}
"""


class GeminiQuestionGenerator:
    """Cliente con cascada automática `gemini-4-hydrogen` -> `gemini-3.8-flash`."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model_cascade: Optional[str] = None,
        timeout_ms: int = GEMINI_HTTP_TIMEOUT_MS,
    ) -> None:
        self.api_key = (api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")).strip()
        if not self.api_key:
            raise RuntimeError(
                "Falta `GEMINI_API_KEY` en el entorno para ejecutar `generate.py` en modo API."
            )

        self.models: tuple[str, ...] = resolve_gemini_cascade(model_cascade)
        self._exhausted_models: set[str] = set()

        from google import genai
        from google.genai import types

        self._types = types
        http_options = _build_http_options(types, timeout_ms=timeout_ms)
        self._client = genai.Client(api_key=self.api_key, http_options=http_options)

    def generate_for_epigrafe(
        self,
        epigrafe: EpigrafeRecord,
        num_questions: int,
        num_flashcards: int,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
        """Invoca la cascada Gemini para un epígrafe y devuelve `(preguntas_raw, flashcards_raw, model_used)`."""
        prompt = build_tribunal_prompt(epigrafe, num_questions, num_flashcards)
        errors: list[str] = []

        for model_name in self.models:
            if model_name in self._exhausted_models:
                continue
            try:
                config = _build_generation_config(self._types, model_name)
                response = self._client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                raw_text = (response.text or "").strip()
                if not raw_text:
                    raise ValueError(f"{model_name} devolvió respuesta vacía.")
                parsed = _extract_json_object(raw_text)
                pregs = parsed.get("preguntas") or []
                cards = parsed.get("flashcards") or []
                if not isinstance(pregs, list) or not isinstance(cards, list):
                    raise ValueError(f"{model_name} devolvió estructura inválida.")

                for p in pregs:
                    if isinstance(p, dict):
                        p["tema_id"] = epigrafe.tema_id
                        p["epigrafe_id"] = epigrafe.id
                for c in cards:
                    if isinstance(c, dict):
                        c["tema_id"] = epigrafe.tema_id
                        c["epigrafe_id"] = epigrafe.id

                return pregs, cards, model_name
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{model_name}: {type(exc).__name__}: {exc}")
                if _is_cascade_retriable_error(exc):
                    logger.warning(
                        "Modelo %s no disponible (%s); saltando al siguiente de la cascada.",
                        model_name,
                        exc,
                    )
                    self._exhausted_models.add(model_name)
                    continue
                logger.warning("Fallo en %s para epígrafe %s: %s", model_name, epigrafe.id, exc)

        raise RuntimeError(
            f"Todos los modelos de la cascada Gemini fallaron para T{epigrafe.tema_id:02d} "
            f"[{epigrafe.codigo_jerarquico}]: {' | '.join(errors)}"
        )


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="question_factory.generate",
        description=(
            "Lee epígrafes reales desde Supabase y genera preguntas trampa tipo Tribunal CAM + "
            "flashcards Cloze FSRS con cascada Gemini (`gemini-4-hydrogen` -> `gemini-3.8-flash`)."
        ),
    )
    parser.add_argument(
        "--temas",
        type=str,
        required=True,
        help="Temas a procesar (ej. '4,5,6', '1-9', 'all').",
    )
    parser.add_argument(
        "--only-fetch",
        action="store_true",
        help="Solo descarga los epígrafes reales desde Supabase (requiere `--out`) sin llamar a Gemini.",
    )
    parser.add_argument(
        "--questions-per-epigrafe",
        type=int,
        default=3,
        help="Preguntas trampa a solicitar por epígrafe (por defecto: 3).",
    )
    parser.add_argument(
        "--flashcards-per-epigrafe",
        type=int,
        default=2,
        help="Flashcards Cloze atómicas a solicitar por epígrafe (por defecto: 2).",
    )
    parser.add_argument(
        "--min-existing-questions",
        type=int,
        default=None,
        help="Si se indica, omite epígrafes que ya tengan al menos N preguntas activas en Supabase.",
    )
    parser.add_argument(
        "--max-epigrafes",
        type=int,
        default=None,
        help="Límite máximo opcional de epígrafes a procesar en esta ejecución.",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=None,
        help="Cascada de modelos Gemini separada por comas (defecto: 'gemini-4-hydrogen,gemini-3.8-flash').",
    )
    parser.add_argument(
        "--strict-literal",
        action="store_true",
        help="Exige coincidencia literal exacta (`score == 1.0`) en `validator.py`.",
    )
    parser.add_argument(
        "--out",
        "-o",
        type=Path,
        default=None,
        help="Ruta opcional donde guardar el JSON resultante (epígrafes en `--only-fetch` o lote validado).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Genera y valida el lote sin hacer upsert en Supabase.",
    )
    return parser


def _select_target_epigrafes(
    epigrafes: Sequence[EpigrafeRecord],
    existing_counts: dict[str, int],
    min_existing: Optional[int],
    max_epigrafes: Optional[int],
) -> list[EpigrafeRecord]:
    eligible: list[EpigrafeRecord] = []
    for ep in epigrafes:
        if len(ep.contenido_md.strip()) < MIN_EPIGRAFE_CHARS_FOR_GENERATION and not ep.correccion_oficial:
            continue
        if min_existing is not None and existing_counts.get(ep.id, 0) >= min_existing:
            continue
        eligible.append(ep)

    if max_epigrafes is not None and max_epigrafes > 0:
        return eligible[:max_epigrafes]
    return eligible


def main(argv: Optional[list[str]] = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    repo_root = Path(__file__).resolve().parents[2]
    load_dotenv(repo_root / ".env")
    load_dotenv()

    parser = build_arg_parser()
    args = parser.parse_args(argv)

    temas = parse_temas_arg(args.temas)
    client = create_supabase_client()
    epigrafes = fetch_epigrafes(client, temas=temas)

    if args.only_fetch:
        if args.out is None:
            parser.error("`--only-fetch` requiere especificar `--out /ruta/epigrafes.json`.")
        saved = save_epigrafes_to_json(epigrafes, args.out)
        print(f"[OK] Descargados {saved} epígrafes de temas {temas} en {args.out}.")
        return 0

    existing_counts: dict[str, int] = {}
    if args.min_existing_questions is not None:
        existing_counts = fetch_active_question_counts_by_epigrafe(client, temas)

    targets = _select_target_epigrafes(
        epigrafes,
        existing_counts=existing_counts,
        min_existing=args.min_existing_questions,
        max_epigrafes=args.max_epigrafes,
    )
    if not targets:
        print("No hay epígrafes pendientes que cumplan los criterios indicados.")
        return 0

    generator = GeminiQuestionGenerator(model_cascade=args.model)
    raw_preguntas: list[dict[str, Any]] = []
    raw_flashcards: list[dict[str, Any]] = []

    for idx, ep in enumerate(targets, start=1):
        print(
            f"[{idx}/{len(targets)}] Generando T{ep.tema_id:02d} [{ep.codigo_jerarquico}] {ep.titulo}..."
        )
        pregs, cards, used_model = generator.generate_for_epigrafe(
            ep,
            num_questions=args.questions_per_epigrafe,
            num_flashcards=args.flashcards_per_epigrafe,
        )
        print(
            f"  -> {used_model}: {len(pregs)} preguntas candidatas, {len(cards)} flashcards candidatas."
        )
        raw_preguntas.extend(pregs)
        raw_flashcards.extend(cards)

    report = validate_batch(
        raw_preguntas,
        raw_flashcards,
        epigrafes,
        strict_literal=args.strict_literal,
    )
    print(format_validation_summary(report))

    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        verified_payload = {
            "preguntas": [p.to_json_dict() for p in report.valid_preguntas],
            "flashcards": [f.to_json_dict() for f in report.valid_flashcards],
        }
        args.out.write_text(
            json.dumps(verified_payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"[OK] Lote verificado guardado en {args.out}.")

    if args.dry_run:
        print("[DRY-RUN] Finalizado sin escribir en Supabase.")
        return 0

    upserted_q, skipped_q = upsert_preguntas(client, report.valid_preguntas)
    inserted_f, skipped_f = upsert_flashcards_cloze(client, report.valid_flashcards)
    print(
        f"[OK] Sincronizadas {upserted_q} preguntas ({skipped_q} omitidas) y "
        f"{inserted_f} flashcards cloze ({skipped_f} ya existentes)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
