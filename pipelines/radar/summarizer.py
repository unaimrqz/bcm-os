"""Resumen y clasificación de ítems del Radar con cascada Gemini + fallback extractivo.

Usa `google-genai` con cascada automática configurable vía `GEMINI_MODEL`
(por defecto `gemini-4-hydrogen` -> `gemini-3.8-flash` -> `gemini-3.5-flash-lite`)
leyendo `GEMINI_API_KEY` del entorno.
Fallback obligatorio: si `GEMINI_API_KEY` no está definida o todos los modelos fallan
(error `429`/cuota o indisponibilidad), genera un resumen extractivo limpio y clasifica
con reglas deterministas sin abortar el job.
"""

from __future__ import annotations

import json
import logging
import os
import re
import unicodedata
from typing import Any, Optional

from .models import (
    TEMAS_CATALOG,
    VALID_CATEGORIAS,
    RadarItemCategoria,
    RadarItemRecord,
    RawRadarCandidate,
)

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
)
# Alias conservado por compatibilidad con imports existentes
GEMINI_MODEL = DEFAULT_GEMINI_MODEL

DATE_PATTERNS = (
    re.compile(r"\b\d{1,2}/\d{1,2}/\d{4}\b"),
    re.compile(
        r"\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+\d{4})?\b",
        re.IGNORECASE,
    ),
)
DEADLINE_RE = re.compile(
    r"((?:plazo\s+(?:de\s+|para\s+)?[^.\n]{5,140}|del\s+\d{1,2}\s+(?:de\s+[a-záéíóú]+\s+)?al\s+\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?|recurso\s+de\s+alzada[^.\n]{0,120}))",
    re.IGNORECASE,
)
ORDER_REF_RE = re.compile(
    r"\b(?:Orden\s+\d+/\d{4}|Resolución\s+de\s+\d{1,2}\s+de\s+[a-záéíóú]+\s+de\s+\d{4}|BOCM-\d{8}-\d+|Decreto\s+\d+/\d{4})\b",
    re.IGNORECASE,
)
PLAZAS_RE = re.compile(r"\b(\d{1,4})\s+plazas\b", re.IGNORECASE)

# Mapa ligero de palabras clave -> tema_id (1..35) para el fallback determinista
TEMA_KEYWORD_HINTS: tuple[tuple[int, tuple[str, ...]], ...] = (
    (1, ("trebep", "estatuto basico del empleado", "ley 39/2015", "ley 40/2015", "constitucion espanola", "procedimiento administrativo")),
    (2, ("ley de igualdad", "violencia de genero", "igualdad efectiva")),
    (3, ("prevencion de riesgos", "prl", "equipos de proteccion individual")),
    (4, ("decreto legislativo 1/2006", "dl 1/2006")),
    (5, ("proteccion civil", "snpc", "ley 17/2015")),
    (6, ("platercam",)),
    (7, ("cte", "db-si", "db si")),
    (8, ("territorio y red", "red de infraestructuras", "red viaria", "hidrografia")),
    (9, ("organizacion del cbcm", "parques de bomberos", "escala ejecutiva")),
    (10, ("mecanica basica", "bomba centrifuga")),
    (11, ("comunicaciones", "tetra", "emisora", "cecop")),
    (12, ("soporte vital", "rcp", "svb")),
    (14, ("psicologia para intervinientes", "estres postraumatico")),
    (15, ("hidraulica", "perdida de carga", "caudal", "presion en mangueras")),
    (16, ("naturaleza del fuego", "calor latente", "espuma", "agente extintor", "extincion")),
    (17, ("incendios en la edificacion", "flashover", "backdraft", "ventilacion tactica")),
    (19, ("incendios de vegetacion", "incendio forestal", "incendios forestales")),
    (21, ("rbq", "mercancias peligrosas", "adr")),
    (23, ("construccion", "apeos", "apuntalamiento", "puntal")),
    (25, ("accidentes de trafico", "excarcelacion", "rat")),
    (27, ("trabajos verticales", "rescate vertical", "nudos")),
    (28, ("riesgo electrico", "alta tension")),
    (29, ("suministros de gas", "gas natural", "glp")),
    (31, ("ascensores", "aperturas forzosas")),
    (34, ("rescate acuatico",)),
    (35, ("conduccion segura", "carne de camion", "carne c+e")),
)


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _build_temas_prompt_list() -> str:
    return "\n".join(f"  - {tid}: {title}" for tid, title in TEMAS_CATALOG.items())


def _build_gemini_prompt(candidate: RawRadarCandidate) -> str:
    origin_label = (
        "FUENTE OFICIAL (Sede CAM / ASEM 112 / BOCM — máxima fiabilidad institucional)"
        if candidate.source.is_official
        else "FUENTE ACADEMIA / YOUTUBE (contenido o estimación NO OFICIAL — indicar siempre que es estimación/opinión de academia salvo que cite una resolución oficial)"
    )

    return f"""Eres el analista del sistema BCM-OS para un opositor a Bombero Especialista Conductor de la Comunidad de Madrid (CBCM).

Analiza el siguiente contenido detectado y devuelve ÚNICAMENTE un objeto JSON válido (sin markdown ni texto extra).

ORIGEN DE LA FUENTE: {origin_label}
NOMBRE DE LA FUENTE: {candidate.source.nombre}
TIPO DE FUENTE: {candidate.source.tipo}
TÍTULO ORIGINAL: {candidate.titulo}
URL: {candidate.url_origen}
FECHA PUBLICACIÓN DETECTADA: {candidate.published_at or "Desconocida"}

CATÁLOGO DE CATEGORÍAS PERMITIDAS (elegir exactamente una):
- "alerta_convocatoria": fechas, plazas, bases, admitidos, plantillas, notas de corte, tribunal, estimaciones de calendario OEP.
- "pregunta_extraida": pregunta tipo test concreta o explicación resolutiva de pregunta oficial de examen.
- "tecnica_mnemotecnia": técnica de estudio, planificación operativa o regla mnemotécnica aplicable a la oposición.
- "reforma_normativa": cambios legislativos, decretos, correcciones oficiales o modificaciones de temario/normativa.
- "idea_ux_plataforma": idea de herramienta o funcionalidad útil para la plataforma de estudio.

TEMAS OFICIALES CBCM (1..35, usar null si aplica a toda la oposición o no corresponde a un tema concreto):
{_build_temas_prompt_list()}

INSTRUCCIONES CLAVES:
1. Distingue SIEMPRE con claridad si se trata de información **oficial verificada** o de **estimación / contenido de academia** en `resumen_md`.
2. Si `TIPO DE FUENTE` es `youtube_channel` y el vídeo es puro relleno promocional sin valor real para el opositor a Bomberos CAM, marca `"relevante": false`. Para fuentes oficiales (`web_oficial` o `bocm`), marca siempre `"relevante": true`.
3. `resumen_md` debe ser conciso (3 a 6 líneas en Markdown en español), útil y accionable, destacando fechas, plazos, número de plazas u orden oficial si aparecen.
4. `prioridad`: 1 = Crítica (convocatoria oficial, plazo abierto, tribunal, plantilla, BOCM CBCM), 2 = Media (análisis útil de academia, pregunta oficial comentada, técnica de estudio), 3 = Baja (contextual).
5. Si `categoria` es `"pregunta_extraida"` y el texto contiene una pregunta resoluble con 4 opciones, rellena el objeto `pregunta`; si no, déjalo en `null`.

ESQUEMA JSON EXACTO A DEVOLVER:
{{
  "relevante": true,
  "categoria": "alerta_convocatoria",
  "titulo": "Título claro y conciso en español (máx 140 caracteres)",
  "resumen_md": "Resumen breve en Markdown distinguiendo fuente oficial vs estimación de academia",
  "tema_sugerido_id": null,
  "prioridad": 1,
  "fechas_clave": [{{"fecha": "YYYY-MM-DD o texto", "descripcion": "qué ocurre"}}],
  "plazos": ["descripción breve de plazo si existe"],
  "claves": ["punto clave 1", "punto clave 2"],
  "pregunta": null,
  "mnemotecnia": null
}}

CONTENIDO A ANALIZAR:
\"\"\"
{candidate.raw_text[:7000]}
\"\"\"
"""


def _extract_json_object(raw: str) -> dict[str, Any]:
    """Parsea JSON incluso si el modelo envolviera la respuesta en bloques ```json."""
    text = raw.strip()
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
        raise ValueError("La respuesta de Gemini no es un objeto JSON.")
    return parsed


def _sanitize_categoria(value: Any, fallback: RadarItemCategoria) -> RadarItemCategoria:
    if isinstance(value, str) and value in VALID_CATEGORIAS:
        return value  # type: ignore[return-value]
    return fallback


def _sanitize_tema_id(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and 1 <= value <= 35:
        return value
    if isinstance(value, str) and value.isdigit():
        num = int(value)
        if 1 <= num <= 35:
            return num
    return None


def _sanitize_prioridad(value: Any, candidate: RawRadarCandidate) -> int:
    try:
        prio = int(value)
    except (TypeError, ValueError):
        prio = candidate.default_prioridad
    prio = min(3, max(1, prio))
    # Las fuentes oficiales siempre tienen prioridad 1 salvo que el propio modelo indique 2 explícitamente
    if candidate.source.is_official and prio > 2:
        prio = 1
    return prio


def _guess_tema_id_deterministic(text: str) -> Optional[int]:
    norm = _strip_accents(text)
    for tema_id, hints in TEMA_KEYWORD_HINTS:
        for hint in hints:
            if re.search(rf"\b{re.escape(hint)}\b", norm):
                return tema_id
    return None


def _extractive_fallback(
    candidate: RawRadarCandidate,
    fallback_reason: str,
) -> RadarItemRecord:
    """Genera un resumen extractivo limpio y clasificación determinista sin Gemini."""
    text = candidate.raw_text
    dates: list[str] = []
    for pat in DATE_PATTERNS:
        for match in pat.findall(text):
            val = match.strip()
            if val not in dates:
                dates.append(val)
    dates = dates[:6]

    plazos: list[str] = []
    for match in DEADLINE_RE.findall(text):
        cleaned = re.sub(r"\s+", " ", match).strip(" .,:;")
        if cleaned and cleaned not in plazos:
            plazos.append(cleaned[:180])
    plazos = plazos[:4]

    refs: list[str] = []
    for match in ORDER_REF_RE.findall(text):
        cleaned = re.sub(r"\s+", " ", match).strip()
        if cleaned and cleaned not in refs:
            refs.append(cleaned)
    refs = refs[:5]

    plazas_matches = PLAZAS_RE.findall(text)

    # Extraer snippet limpio del cuerpo eliminando metadatos repetidos al inicio
    body_lines = [
        ln.strip()
        for ln in text.splitlines()
        if ln.strip()
        and not ln.startswith(
            ("Fuente oficial:", "Página:", "URL:", "Título página:", "Enlace oficial:", "PDF oficial:", "Título del vídeo:")
        )
    ]
    excerpt = " ".join(body_lines)
    excerpt = re.sub(r"\s+", " ", excerpt).strip()
    if len(excerpt) > 420:
        excerpt = excerpt[:417].rstrip() + "..."

    badge = (
        "**Información oficial verificada**"
        if candidate.source.is_official
        else "**Fuente de academia (estimación / contenido no oficial)**"
    )

    md_lines = [f"{badge} — *{candidate.source.nombre}*."]
    if excerpt:
        md_lines.append("")
        md_lines.append(excerpt)

    key_bullets: list[str] = []
    if refs:
        key_bullets.append(f"- **Referencias:** {', '.join(refs)}")
    if dates:
        key_bullets.append(f"- **Fechas detectadas:** {', '.join(dates)}")
    if plazos:
        key_bullets.append(f"- **Plazos / actuaciones:** {' | '.join(plazos[:2])}")
    if plazas_matches:
        key_bullets.append(f"- **Plazas mencionadas:** {', '.join(dict.fromkeys(plazas_matches[:3]))}")

    if key_bullets:
        md_lines.append("")
        md_lines.extend(key_bullets)

    tema_id = _guess_tema_id_deterministic(f"{candidate.titulo}\n{text[:1500]}")

    payload: dict[str, Any] = {
        **candidate.extra_payload,
        "tipo_fuente": candidate.source.origin,
        "es_oficial": candidate.source.is_official,
        "summarizer": "extractive_fallback",
        "fallback_reason": fallback_reason,
        "fechas_clave": [{"fecha": d, "descripcion": "Detectada en texto"} for d in dates],
        "plazos": plazos,
        "claves": refs,
    }

    return RadarItemRecord(
        fuente_id=candidate.source.id,
        external_id=candidate.external_id,
        categoria=candidate.default_categoria,
        titulo=candidate.titulo,
        url_origen=candidate.url_origen,
        resumen_md="\n".join(md_lines),
        payload_json=payload,
        tema_sugerido_id=tema_id,
        prioridad=candidate.default_prioridad,
        status="pending",
        published_at=candidate.published_at,
    )


def _resolve_model_chain(model: Optional[str] = None) -> tuple[str, ...]:
    """Resuelve la cascada ordenada de modelos Gemini desde parámetro o `GEMINI_MODEL`."""
    raw = (model if model is not None else os.getenv("GEMINI_MODEL", "")).strip()
    if not raw:
        return FALLBACK_GEMINI_MODELS

    requested = [part.strip() for part in raw.split(",") if part.strip()]
    if not requested:
        return FALLBACK_GEMINI_MODELS

    if len(requested) == 1 and requested[0] in FALLBACK_GEMINI_MODELS:
        start_idx = FALLBACK_GEMINI_MODELS.index(requested[0])
        return FALLBACK_GEMINI_MODELS[start_idx:]

    chain: list[str] = []
    for item in (*requested, *FALLBACK_GEMINI_MODELS):
        if item not in chain:
            chain.append(item)
    return tuple(chain)


def _is_gemini4_model(model_name: str) -> bool:
    low = model_name.lower()
    return low.startswith("gemini-4") or "hydrogen" in low


def _omits_sampling_params(model_name: str) -> bool:
    """Gemini 4 (Hydrogen) y 3.6+ ignoran/deprecan temperature, top_p y top_k."""
    low = model_name.lower()
    return _is_gemini4_model(low) or low.startswith(
        ("gemini-3.6", "gemini-3.7", "gemini-3.8", "gemini-3.9")
    )


def _build_generation_config(types: Any, model_name: str) -> Any:
    """Construye GenerateContentConfig respetando la especificación de cada modelo.

    - En `gemini-4-hydrogen` (y familia Gemini 4) omite `temperature`/`top_p`/`top_k`
      y nunca envía `thinking_level="minimal"` ni `thinking_budget`; usa `LOW` para
      clasificación JSON rápida y económica.
    - En `gemini-3.8-flash` (3.6+) omite parámetros de muestreo deprecados.
    - En modelos anteriores (`gemini-3.5-flash-lite`, etc.) aplica `temperature=0.2`.
    """
    kwargs: dict[str, Any] = {
        "response_mime_type": "application/json",
    }

    if _is_gemini4_model(model_name):
        thinking_cls = getattr(types, "ThinkingConfig", None)
        if thinking_cls is not None:
            level_enum = getattr(types, "ThinkingLevel", None)
            low_level = getattr(level_enum, "LOW", "LOW") if level_enum is not None else "LOW"
            try:
                kwargs["thinking_config"] = thinking_cls(thinking_level=low_level)
            except (TypeError, ValueError):
                pass
    elif not _omits_sampling_params(model_name):
        kwargs["temperature"] = 0.2

    return types.GenerateContentConfig(**kwargs)


def _extract_error_code(exc: Exception) -> Optional[int]:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int):
            return val
        if isinstance(val, str) and val.isdigit():
            return int(val)
    return None


def _is_auth_error(exc: Exception) -> bool:
    code = _extract_error_code(exc)
    if code in (401, 403):
        return True
    msg = str(exc).lower()
    return any(
        marker in msg
        for marker in ("api_key_invalid", "invalid api key", "unauthenticated", "permission_denied")
    )


def _is_persistent_model_failure(exc: Exception) -> bool:
    """Detecta errores 429/cuota o 404/modelo no disponible para saltar al siguiente modelo."""
    code = _extract_error_code(exc)
    if code in (404, 429):
        return True
    msg = str(exc).lower()
    return any(
        marker in msg
        for marker in (
            "429",
            "resource_exhausted",
            "quota",
            "rate limit",
            "too many requests",
            "not_found",
            "model not found",
            "is not found",
            "is not supported",
        )
    )


class RadarSummarizer:
    """Encapsula la clasificación con cascada Gemini y el fallback extractivo obligatorio."""

    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None) -> None:
        self.api_key = (api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")).strip()
        self.models: tuple[str, ...] = _resolve_model_chain(model)
        self.model: str = self.models[0]
        self._client: Any = None
        self._init_error: Optional[str] = None
        self._exhausted_models: set[str] = set()

        if not self.api_key:
            self._init_error = "GEMINI_API_KEY no definida"
            return

        try:
            from google import genai

            self._client = genai.Client(api_key=self.api_key)
        except Exception as exc:  # noqa: BLE001
            self._init_error = f"No se pudo inicializar google-genai: {exc}"
            logger.warning("%s; se usará fallback extractivo.", self._init_error)

    @property
    def gemini_available(self) -> bool:
        return self._client is not None

    def _call_model(
        self,
        types: Any,
        model_name: str,
        prompt: str,
        candidate: RawRadarCandidate,
    ) -> Optional[RadarItemRecord]:
        config = _build_generation_config(types, model_name)
        response = self._client.models.generate_content(
            model=model_name,
            contents=prompt,
            config=config,
        )
        raw_text = (response.text or "").strip()
        if not raw_text:
            raise ValueError(f"Respuesta vacía de {model_name}")

        data = _extract_json_object(raw_text)

        # Permitir descartar contenido promocional solo para academias YouTube
        if not candidate.source.is_official and data.get("relevante") is False:
            logger.info("Gemini (%s) descartó vídeo no relevante: %s", model_name, candidate.titulo)
            return None

        categoria = _sanitize_categoria(
            data.get("categoria"), fallback=candidate.default_categoria
        )
        titulo = str(data.get("titulo") or candidate.titulo).strip()[:500]
        resumen_md = str(data.get("resumen_md") or "").strip()
        if not resumen_md:
            raise ValueError(f"{model_name} devolvió resumen_md vacío")

        # Garantizar etiquetado explícito oficial vs academia si el modelo lo omitió
        norm_resumen = _strip_accents(resumen_md)
        if candidate.source.is_official and "oficial" not in norm_resumen[:120]:
            resumen_md = f"**Información oficial** — {resumen_md}"
        elif not candidate.source.is_official and not any(
            k in norm_resumen[:160] for k in ("academia", "estimacion", "no oficial")
        ):
            resumen_md = f"**Fuente academia (no oficial)** — {resumen_md}"

        tema_id = _sanitize_tema_id(data.get("tema_sugerido_id"))
        prioridad = _sanitize_prioridad(data.get("prioridad"), candidate)

        payload: dict[str, Any] = {
            **candidate.extra_payload,
            "tipo_fuente": candidate.source.origin,
            "es_oficial": candidate.source.is_official,
            "summarizer": model_name,
            "fechas_clave": data.get("fechas_clave") or [],
            "plazos": data.get("plazos") or [],
            "claves": data.get("claves") or [],
        }
        if model_name != self.model:
            payload["fallback_from"] = self.model
        if data.get("pregunta"):
            payload["pregunta"] = data["pregunta"]
        if data.get("mnemotecnia"):
            payload["mnemotecnia"] = data["mnemotecnia"]

        return RadarItemRecord(
            fuente_id=candidate.source.id,
            external_id=candidate.external_id,
            categoria=categoria,
            titulo=titulo,
            url_origen=candidate.url_origen,
            resumen_md=resumen_md,
            payload_json=payload,
            tema_sugerido_id=tema_id,
            prioridad=prioridad,
            status="pending",
            published_at=candidate.published_at,
        )

    def summarize(self, candidate: RawRadarCandidate) -> Optional[RadarItemRecord]:
        """Resume y clasifica un candidato usando la cascada de modelos Gemini.

        Orden por defecto: `gemini-4-hydrogen` -> `gemini-3.8-flash` ->
        `gemini-3.5-flash-lite` -> fallback extractivo local.
        Devuelve `None` únicamente si Gemini marca un vídeo de academia como irrelevante/promocional.
        Nunca aborta por falta de API key, cuota agotada (`429`) o indisponibilidad.
        """
        if not self._client:
            return _extractive_fallback(
                candidate,
                fallback_reason=self._init_error or "cliente Gemini no disponible",
            )

        try:
            from google.genai import types
        except Exception as exc:  # noqa: BLE001
            return _extractive_fallback(
                candidate,
                fallback_reason=f"google_genai_types_error: {type(exc).__name__}: {exc}",
            )

        prompt = _build_gemini_prompt(candidate)
        errors: list[str] = []

        for model_name in self.models:
            if model_name in self._exhausted_models:
                continue

            try:
                return self._call_model(types, model_name, prompt, candidate)
            except Exception as exc:  # noqa: BLE001
                err_desc = f"{model_name}: {type(exc).__name__}: {exc}"
                errors.append(err_desc)

                if _is_auth_error(exc):
                    logger.warning(
                        "Error de autenticación en Gemini (%s); activando fallback extractivo.",
                        exc,
                    )
                    self._exhausted_models.update(self.models)
                    break

                if _is_persistent_model_failure(exc):
                    self._exhausted_models.add(model_name)
                    logger.warning(
                        "Modelo '%s' sin cuota/no disponible para '%s' (%s); probando siguiente modelo en cascada.",
                        model_name,
                        candidate.external_id,
                        exc,
                    )
                else:
                    logger.warning(
                        "Error con modelo '%s' para '%s' (%s); probando siguiente modelo en cascada.",
                        model_name,
                        candidate.external_id,
                        exc,
                    )

        reason = (
            "; ".join(errors)
            if errors
            else "todos los modelos Gemini marcados sin cuota/no disponibles en esta ejecución"
        )
        logger.warning(
            "Cascada Gemini agotada para '%s'; aplicando fallback extractivo.",
            candidate.external_id,
        )
        return _extractive_fallback(
            candidate,
            fallback_reason=f"gemini_cascade_exhausted: {reason}",
        )
