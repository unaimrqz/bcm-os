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
from datetime import date, datetime, timezone
from typing import Any, Optional, Sequence
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .models import (
    TEMAS_CATALOG,
    VALID_CATEGORIAS,
    RadarItemCategoria,
    RadarItemRecord,
    RawRadarCandidate,
)
from .official_monitor import (
    extract_dates_from_text,
    infer_publication_date_iso,
    is_bocm_contract_notice,
)
from .youtube_monitor import (
    PROMO_PATTERNS,
    has_common_tech_signals,
    has_transferable_study_signals,
    is_external_scope_text,
)

logger = logging.getLogger(__name__)

EXTERNAL_TECHNIQUE_TAG = "[Ámbito externo · Técnica aplicable]"
CBCM_MANUAL_WARNING = (
    "Contrastar siempre con el manual oficial CBCM antes de memorizar datos o protocolos."
)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
)
# Alias conservado por compatibilidad con imports existentes
GEMINI_MODEL = DEFAULT_GEMINI_MODEL
GEMINI_HTTP_TIMEOUT_MS = 25_000

try:
    MADRID_TZ = ZoneInfo("Europe/Madrid")
except ZoneInfoNotFoundError:
    MADRID_TZ = timezone.utc  # type: ignore[assignment]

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
DMY_RANGE_RE = re.compile(
    r"\b\d{1,2}/\d{1,2}/\d{4}\s*(?:-|–|—|al|a|hasta\s+el?)\s*\d{1,2}/\d{1,2}/\d{4}\b",
    re.IGNORECASE,
)
DEADLINE_CONTEXT_KEYWORDS: tuple[str, ...] = (
    "plazo",
    "inscripci",
    "solicitud",
    "presentaci",
    "subsanaci",
    "alegaci",
    "recurso",
    "reclamaci",
    "fecha limite",
    "hasta el",
    "finaliza el",
    "cierra el",
    "cerrado el",
    "abierto hasta",
    "instancias",
    "tramite",
)
ORDER_REF_RE = re.compile(
    r"\b(?:Orden\s+\d+/\d{4}|Resolución\s+de\s+\d{1,2}\s+de\s+[a-záéíóú]+\s+de\s+\d{4}|BOCM-\d{8}-\d+|Decreto\s+\d+/\d{4})\b",
    re.IGNORECASE,
)
PLAZAS_RE = re.compile(r"\b(\d{1,4})\s+plazas\b", re.IGNORECASE)

# Mapa de palabras clave -> tema_id (1..35) para clasificación y refuerzo determinista
TEMA_KEYWORD_HINTS: tuple[tuple[int, tuple[str, ...]], ...] = (
    (1, ("trebep", "estatuto basico del empleado", "ley 39/2015", "ley 40/2015", "constitucion espanola", "procedimiento administrativo")),
    (2, ("ley de igualdad", "violencia de genero", "igualdad efectiva")),
    (3, ("prevencion de riesgos", "prl", "equipos de proteccion individual", "epi")),
    (4, ("decreto legislativo 1/2006", "dl 1/2006")),
    (5, ("proteccion civil", "snpc", "ley 17/2015")),
    (6, ("platercam",)),
    (7, ("cte", "db-si", "db si")),
    (8, ("territorio y red", "red de infraestructuras", "red viaria", "hidrografia")),
    (9, ("organizacion del cbcm", "parques de bomberos", "escala ejecutiva")),
    (10, ("mecanica basica", "motor diesel", "embrague", "diferencial")),
    (11, ("comunicaciones", "tetra", "sirdee", "emisora", "cecop")),
    (12, ("soporte vital", "rcp", "svb", "dea", "desa", "ovace")),
    (13, ("hemorragia", "torniquete", "quemadura", "triaje", "glasgow")),
    (14, ("psicologia para intervinientes", "estres postraumatico", "primeros auxilios psicologicos")),
    (15, ("hidraulica", "perdida de carga", "perdidas de carga", "caudal", "presion en mangueras", "bomba centrifuga", "bernoulli", "torricelli")),
    (16, ("naturaleza del fuego", "triangulo del fuego", "tetraedro del fuego", "calor latente", "espuma", "espumogeno", "agente extintor", "agentes extintores", "extincion", "fuego")),
    (17, ("incendios en la edificacion", "flashover", "backdraft", "rollover", "incendio de interior")),
    (18, ("ventilacion tactica", "ventilacion por presion positiva", "vpp", "control de flujo")),
    (19, ("incendios de vegetacion", "incendio forestal", "incendios forestales")),
    (20, ("linea de defensa", "contrafuego", "oaces", "campbell")),
    (21, ("rbq", "nbq", "mercancias peligrosas", "adr", "bleve", "panel naranja")),
    (22, ("descontaminacion", "radiacion ionizante", "traje nivel")),
    (23, ("construccion", "hormigon armado", "cimentacion", "forjado", "viga", "pilar")),
    (24, ("apeos", "apuntalamiento", "puntal", "colapso estructural", "sopanda")),
    (25, ("accidentes de trafico", "accidente de trafico", "excarcelacion", "rat", "cizalla", "separador")),
    (26, ("vehiculo electrico", "cojin neumatico", "tablero espinal", "abatimiento de techo")),
    (27, ("trabajos verticales", "rescate vertical", "verticales", "nudos", "polipasto", "polea", "cuerda semiestatica", "factor de caida")),
    (28, ("riesgo electrico", "alta tension", "baja tension", "arco electrico", "cinco reglas de oro")),
    (29, ("suministros de gas", "gas natural", "glp", "explosimetro", "fuga de gas")),
    (30, ("abejas", "vespa velutina", "enjambre", "colmena")),
    (31, ("ascensores", "ascensor", "aperturas forzosas", "apertura forzosa", "cerradura")),
    (32, ("apeos de arbolado", "apeo de arbolado", "motosierra", "entalla")),
    (33, ("conductas autoliticas", "conducta autolitica", "suicidio")),
    (34, ("rescate acuatico", "cuerda de lanzamiento", "riada")),
    (35, ("conduccion segura", "conduccion en emergencias", "conduccion", "vehiculo prioritario", "carne de camion", "carne c+e")),
)


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _get_today_madrid() -> date:
    """Devuelve la fecha actual en zona horaria Europe/Madrid."""
    return datetime.now(MADRID_TZ).date()


def _parse_iso_date_str(value: Any) -> Optional[date]:
    if not isinstance(value, str):
        return None
    m = re.match(r"^\s*(\d{4})-(\d{2})-(\d{2})", value)
    if not m:
        return None
    year, month, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if not (2000 <= year <= 2100):
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _resolve_published_at(
    candidate: RawRadarCandidate,
    gemini_published_date: Any = None,
) -> Optional[str]:
    """Rellena `published_at` si falta usando `published_date` de Gemini o inferencia en texto oficial."""
    if candidate.published_at:
        return candidate.published_at

    parsed_gemini = _parse_iso_date_str(gemini_published_date)
    if parsed_gemini is not None:
        return datetime(
            parsed_gemini.year,
            parsed_gemini.month,
            parsed_gemini.day,
            tzinfo=timezone.utc,
        ).isoformat()

    if candidate.source.is_official:
        urls = [candidate.url_origen] if candidate.url_origen else ()
        return infer_publication_date_iso(
            f"{candidate.titulo}\n{candidate.raw_text}",
            urls=urls,
        )

    return None


def _detect_past_deadline(
    candidate: RawRadarCandidate,
    today: date,
    plazos: Sequence[Any] = (),
    fechas_clave: Sequence[Any] = (),
) -> Optional[date]:
    """Devuelve la última fecha de cierre si todos los plazos/trámites detectados son anteriores a `today`."""
    deadline_dates: list[date] = []

    for plazo in plazos:
        if isinstance(plazo, str):
            deadline_dates.extend(extract_dates_from_text(plazo))

    combined = f"{candidate.titulo}\n{candidate.raw_text}"
    for m in DMY_RANGE_RE.finditer(combined):
        deadline_dates.extend(extract_dates_from_text(m.group(0)))

    for m in DEADLINE_RE.finditer(combined):
        deadline_dates.extend(extract_dates_from_text(m.group(0)))

    for segment in re.split(r"[\n.;]+", combined):
        norm_seg = _strip_accents(segment)
        if any(kw in norm_seg for kw in DEADLINE_CONTEXT_KEYWORDS):
            deadline_dates.extend(extract_dates_from_text(segment))

    for item in fechas_clave:
        if not isinstance(item, dict):
            continue
        desc = _strip_accents(str(item.get("descripcion") or ""))
        if any(kw in desc for kw in DEADLINE_CONTEXT_KEYWORDS):
            fecha_str = str(item.get("fecha") or "")
            parsed_iso = _parse_iso_date_str(fecha_str)
            if parsed_iso is not None:
                deadline_dates.append(parsed_iso)
            else:
                deadline_dates.extend(extract_dates_from_text(fecha_str))

    if not deadline_dates:
        return None

    latest = max(deadline_dates)
    return latest if latest < today else None


def _build_temas_prompt_list() -> str:
    return "\n".join(f"  - {tid}: {title}" for tid, title in TEMAS_CATALOG.items())


def _build_gemini_prompt(
    candidate: RawRadarCandidate,
    today: Optional[date] = None,
) -> str:
    today_date = today or _get_today_madrid()
    today_iso = today_date.isoformat()

    origin_label = (
        "FUENTE OFICIAL (Sede CAM / ASEM 112 / BOCM — máxima fiabilidad institucional)"
        if candidate.source.is_official
        else "FUENTE ACADEMIA / YOUTUBE (contenido o estimación NO OFICIAL — indicar siempre que es estimación/opinión de academia salvo que cite una resolución oficial)"
    )

    return f"""Eres el analista del sistema BCM-OS para un opositor a **Bombero Especialista Conductor de la Comunidad de Madrid (CBCM, administración autonómica, temario oficial de 35 temas)**.
FECHA ACTUAL (zona Europe/Madrid): TODAY = {today_iso}

Analiza el siguiente contenido detectado y devuelve ÚNICAMENTE un objeto JSON válido (sin markdown ni texto extra).

ORIGEN DE LA FUENTE: {origin_label}
NOMBRE DE LA FUENTE: {candidate.source.nombre}
TIPO DE FUENTE: {candidate.source.tipo}
TÍTULO ORIGINAL: {candidate.titulo}
URL: {candidate.url_origen}
FECHA PUBLICACIÓN DETECTADA: {candidate.published_at or "Desconocida"}

CATÁLOGO DE CATEGORÍAS PERMITIDAS (elegir exactamente una):
- "alerta_convocatoria": ESTRICTAMENTE para Comunidad de Madrid (CBCM): fechas, plazas, bases, admitidos, plantillas, notas de corte, tribunal, estimaciones de calendario OEP de Bomberos CAM. NUNCA usar esta categoría para otros cuerpos o municipios.
- "pregunta_extraida": pregunta tipo test concreta o explicación resolutiva de pregunta oficial de examen o concepto técnico resoluble.
- "tecnica_mnemotecnia": técnica de estudio, sistema de repaso, psicología de examen, gestión de penalización, estrategia de lectura, planificación operativa o regla mnemotécnica aplicable a la oposición (incluyendo técnicas transferibles desde otras oposiciones).
- "reforma_normativa": cambios legislativos, decretos, correcciones oficiales o modificaciones de temario/normativa aplicables a CBCM.
- "idea_ux_plataforma": idea de herramienta o funcionalidad útil para la plataforma de estudio.

TEMAS OFICIALES CBCM (administración autonómica, 35 temas; usar null si aplica a toda la oposición o no corresponde a un tema concreto):
{_build_temas_prompt_list()}

INSTRUCCIONES CLAVES:
1. **Conciencia temporal obligatoria (`TODAY = {today_iso}`, Europe/Madrid)**:
   - Compara SIEMPRE las fechas de plazos, inscripciones o trámites del texto con `TODAY = {today_iso}`.
   - Si las fechas de un plazo o trámite son anteriores a `TODAY`, redacta SIEMPRE en pasado (p. ej. "Plazo cerrado el DD/MM/YYYY", "Trámite finalizado el DD/MM/YYYY"), NUNCA escribas "plazo abierto" ni "accede para inscribirte", y asigna `"prioridad": 3` (NUNCA `1`).
   - Si `FECHA PUBLICACIÓN DETECTADA` es "Desconocida", intenta inferir la fecha real de publicación o la fecha más antigua/de inicio presente en el texto (p. ej. `2026-04-09` en el rango `09/04/2026 - 07/05/2026`) y devuélvela en `"published_date"` (`YYYY-MM-DD`, o `null` si no consta ninguna fecha).
2. **Distinción de fuente**: distingue SIEMPRE con claridad si se trata de información **oficial verificada** o de **estimación / contenido de academia** en `resumen_md`.
3. **Filtro estricto de relevancia en `bocm`**:
   - Marca `"relevante": false` para CUALQUIER anuncio de contratación pública, licitación, anuncio previo de contrato, adjudicación, formalización, suministro, servicio u obra aunque mencione "Cuerpo de Bomberos" o "ASEM 112".
   - En `bocm` SOLO son relevantes (`"relevante": true`): convocatorias/bases selectivas, OEP, listas de admitidos/excluidos, tribunales calificadores, calificaciones, apertura de plicas, nombramientos o modificaciones de normativa del temario oficial CBCM.
4. **Conocimiento transversal y ámbito CBCM en `youtube_channel`**:
   - Recuerda que el temario objetivo es **Bombero Especialista Conductor de la Comunidad de Madrid (administración autonómica, 35 temas)** y que `"alerta_convocatoria"` se reserva ESTRICTAMENTE para Comunidad de Madrid (CBCM).
   - **NO descartes automáticamente** vídeos de otras oposiciones de bomberos o legislación externa (p. ej. Policía, Ayuntamiento de Madrid, Generalitat, Ley 7/1985 LBRL) si contienen **valor transferible**:
     a) **Técnicas de estudio, sistemas de repaso, psicología de examen, gestión de penalización, estrategias de lectura o mnemotecnias**: marca `"relevante": true`, clasifícalo como `"categoria": "tecnica_mnemotecnia"`, asigna `"prioridad": 2` o `3` (NUNCA `1`), extrae la regla/técnica aplicable en `resumen_md` y `"mnemotecnia"`, e incluye explícitamente el prefijo **`[Ámbito externo · Técnica aplicable]`** en `resumen_md` cuando el vídeo provenga de otra oposición o legislación externa.
     b) **Conceptos técnicos u operativos comunes** (fuego, hidráulica, construcción, SVB, RAT, RBQ, riesgo eléctrico, trabajos verticales, conducción, gas, ascensores, mecánica, comunicaciones, incendios en edificación/vegetación, psicología para intervinientes): marca `"relevante": true` aunque el vídeo hable de otro cuerpo, mapea el `"tema_sugerido_id"` correspondiente (1..35) y advierte explícitamente en `resumen_md` que **debe contrastarse siempre con el manual oficial CBCM**.
   - **Descarta (`"relevante": false`) ÚNICAMENTE**: pura publicidad/promoción comercial sin contenido didáctico, o trámites administrativos puros de otro cuerpo (listas, plazos, plazas, bases, fechas o legislación local como Ley 7/1985 sin técnica de estudio ni valor técnico/pedagógico transferible).
   - Para `web_oficial` (Sede CAM / ASEM 112), marca siempre `"relevante": true`.
5. `resumen_md` debe ser conciso (3 a 6 líneas en Markdown en español), útil y accionable, destacando fechas, plazos, número de plazas u orden oficial si aparecen.
6. `prioridad`: 1 = Crítica (convocatoria oficial vigente, plazo abierto a fecha `TODAY`, tribunal, plantilla, BOCM CBCM reciente y vigente), 2 = Media (análisis útil de academia, pregunta oficial comentada, técnica de estudio), 3 = Baja (contextual o cualquier plazo/trámite ya vencido antes de `TODAY`).
7. Si `categoria` es `"pregunta_extraida"` y el texto contiene una pregunta resoluble con 4 opciones, rellena el objeto `pregunta`; si no, déjalo en `null`.

ESQUEMA JSON EXACTO A DEVOLVER:
{{
  "relevante": true,
  "categoria": "alerta_convocatoria",
  "titulo": "Título claro y conciso en español (máx 140 caracteres)",
  "resumen_md": "Resumen breve en Markdown distinguiendo fuente oficial vs estimación de academia",
  "tema_sugerido_id": null,
  "prioridad": 1,
  "published_date": null,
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


def _sanitize_prioridad(
    value: Any,
    candidate: RawRadarCandidate,
    past_deadline_date: Optional[date] = None,
) -> int:
    if past_deadline_date is not None:
        return 3
    try:
        prio = int(value)
    except (TypeError, ValueError):
        prio = candidate.default_prioridad
    return min(3, max(1, prio))


def _guess_tema_id_deterministic(text: str) -> Optional[int]:
    norm = _strip_accents(text)
    for tema_id, hints in TEMA_KEYWORD_HINTS:
        for hint in hints:
            if re.search(rf"\b{re.escape(hint)}\b", norm):
                return tema_id
    return None


def _apply_youtube_transferable_rules(
    candidate: RawRadarCandidate,
    categoria: RadarItemCategoria,
    resumen_md: str,
    tema_id: Optional[int],
    prioridad: int,
    payload: dict[str, Any],
    *,
    is_fallback: bool = False,
) -> Optional[tuple[RadarItemCategoria, str, Optional[int], int, dict[str, Any]]]:
    """Aplica las reglas de conocimiento transversal para vídeos de YouTube.

    Garantiza:
    - `alerta_convocatoria` queda reservada estrictamente a Comunidad de Madrid (CBCM).
    - Técnicas de estudio / repaso / psicología / penalización / lectura / mnemotecnia de ámbito
      externo se clasifican como `tecnica_mnemotecnia` (prioridad 2 o 3) con etiqueta explícita
      `[Ámbito externo · Técnica aplicable]`.
    - Conceptos técnico-operativos comunes de otro cuerpo se conservan mapeando `tema_sugerido_id`
      y advirtiendo que deben contrastarse con el manual oficial CBCM.
    - En fallback determinista, descarta pura publicidad comercial y trámites administrativos puros
      de otro cuerpo sin valor técnico ni pedagógico.
    """
    if candidate.source.tipo != "youtube_channel":
        return categoria, resumen_md, tema_id, prioridad, payload

    combined = f"{candidate.titulo}\n{candidate.raw_text[:2500]}"
    norm_title = f" {_strip_accents(candidate.titulo)} "
    is_external = bool(candidate.extra_payload.get("ambito_externo")) or is_external_scope_text(
        candidate.titulo, candidate.raw_text
    )
    has_study = has_transferable_study_signals(combined)
    has_tech = has_common_tech_signals(combined)

    if tema_id is None:
        tema_id = _guess_tema_id_deterministic(combined)

    is_common_tech_tema = tema_id is not None and (tema_id >= 10 or tema_id in (3, 5, 7))

    # Descartar pura publicidad comercial sin contenido didáctico/técnico en fallback
    if is_fallback and any(pat in norm_title for pat in PROMO_PATTERNS) and not (has_study or has_tech):
        logger.info("Descartado vídeo promocional sin contenido didáctico: %s", candidate.titulo)
        return None

    if is_external:
        payload["ambito_externo"] = True

        # `alerta_convocatoria` es estrictamente para Comunidad de Madrid (CBCM)
        if categoria == "alerta_convocatoria":
            if has_study:
                categoria = "tecnica_mnemotecnia"
                prioridad = min(3, max(2, prioridad))
            elif has_tech or is_common_tech_tema:
                categoria = "tecnica_mnemotecnia"
                prioridad = min(3, max(2, prioridad))
            else:
                logger.info(
                    "Descartada alerta de convocatoria ajena a CBCM (ámbito externo sin valor transferible): %s",
                    candidate.titulo,
                )
                return None

        # En fallback, descartar trámites administrativos puros de otro cuerpo sin técnica ni concepto técnico
        if is_fallback and not has_study and not has_tech and not is_common_tech_tema:
            logger.info(
                "Descartado trámite/legislación externa sin valor técnico ni pedagógico: %s",
                candidate.titulo,
            )
            return None

        # Caso A: Técnica de estudio / repaso / psicología / penalización / lectura / mnemotecnia
        if has_study and (categoria == "tecnica_mnemotecnia" or not (has_tech or is_common_tech_tema)):
            categoria = "tecnica_mnemotecnia"
            prioridad = min(3, max(2, prioridad))
            payload["valor_transferible"] = "tecnica_estudio"
            if "[ambito externo" not in _strip_accents(resumen_md):
                resumen_md = f"{EXTERNAL_TECHNIQUE_TAG} {resumen_md}"

        # Caso B: Concepto técnico-operativo común explicado para otro cuerpo
        if has_tech or is_common_tech_tema:
            prioridad = min(3, max(2, prioridad))
            payload["contrastar_manual_cbcm"] = True
            if "valor_transferible" not in payload:
                payload["valor_transferible"] = "tecnico_operativo"
            if "manual oficial cbcm" not in _strip_accents(resumen_md):
                resumen_md = (
                    f"{resumen_md}\n\n"
                    f"> ⚠️ **Ámbito externo:** {CBCM_MANUAL_WARNING}"
                )

    return categoria, resumen_md, tema_id, prioridad, payload


def _extractive_fallback(
    candidate: RawRadarCandidate,
    fallback_reason: str,
    today: Optional[date] = None,
) -> Optional[RadarItemRecord]:
    """Genera un resumen extractivo limpio y clasificación determinista sin Gemini."""
    today_date = today or _get_today_madrid()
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
    past_deadline_date = _detect_past_deadline(candidate, today=today_date, plazos=plazos)
    prioridad = 3 if past_deadline_date is not None else candidate.default_prioridad
    published_at = _resolve_published_at(candidate)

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
    if past_deadline_date is not None:
        key_bullets.append(
            f"- **Estado del plazo:** Plazo cerrado el {past_deadline_date.strftime('%d/%m/%Y')}"
        )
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
    if past_deadline_date is not None:
        payload["plazo_cerrado"] = past_deadline_date.isoformat()

    categoria: RadarItemCategoria = candidate.default_categoria
    resumen_md = "\n".join(md_lines)
    adjusted = _apply_youtube_transferable_rules(
        candidate=candidate,
        categoria=categoria,
        resumen_md=resumen_md,
        tema_id=tema_id,
        prioridad=prioridad,
        payload=payload,
        is_fallback=True,
    )
    if adjusted is None:
        return None
    categoria, resumen_md, tema_id, prioridad, payload = adjusted

    return RadarItemRecord(
        fuente_id=candidate.source.id,
        external_id=candidate.external_id,
        categoria=categoria,
        titulo=candidate.titulo,
        url_origen=candidate.url_origen,
        resumen_md=resumen_md,
        payload_json=payload,
        tema_sugerido_id=tema_id,
        prioridad=prioridad,
        status="pending",
        published_at=published_at,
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


def _build_http_options(types: Any, timeout_ms: int = GEMINI_HTTP_TIMEOUT_MS) -> Any:
    """Construye HttpOptions con timeout corto (25 s en ms) y sin reintentos internos lentos.

    En `google-genai`, `HttpOptions.timeout` se expresa en milisegundos (`25_000` = 25 s)
    y `HttpRetryOptions(attempts=1)` desactiva los 5 reintentos con backoff exponencial del SDK
    para saltar en < 1 s al siguiente modelo ante `503`/`429`/timeout.
    """
    kwargs: dict[str, Any] = {"timeout": timeout_ms}
    retry_cls = getattr(types, "HttpRetryOptions", None)
    if retry_cls is not None:
        try:
            kwargs["retry_options"] = retry_cls(attempts=1)
        except (TypeError, ValueError):
            pass
    return types.HttpOptions(**kwargs)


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
    """Detecta errores 429/cuota, 503/UNAVAILABLE/overloaded, timeout o 404 para saltar de modelo."""
    candidates: list[BaseException] = [exc]
    cause = getattr(exc, "__cause__", None)
    if isinstance(cause, BaseException):
        candidates.append(cause)

    for err in candidates:
        if isinstance(err, TimeoutError):
            return True
        if isinstance(err, Exception):
            code = _extract_error_code(err)
            if code in (404, 408, 429, 503, 504):
                return True
        if "timeout" in type(err).__name__.lower():
            return True
        msg = str(err).lower()
        if any(
            marker in msg
            for marker in (
                "429",
                "503",
                "504",
                "resource_exhausted",
                "quota",
                "rate limit",
                "too many requests",
                "unavailable",
                "service unavailable",
                "overloaded",
                "high demand",
                "deadline_exceeded",
                "deadline exceeded",
                "timed out",
                "timeout",
                "readtimeout",
                "connecttimeout",
                "not_found",
                "model not found",
                "is not found",
                "is not supported",
            )
        ):
            return True
    return False


class RadarSummarizer:
    """Encapsula la clasificación con cascada Gemini y el fallback extractivo obligatorio."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        timeout_ms: int = GEMINI_HTTP_TIMEOUT_MS,
        today: Optional[date] = None,
    ) -> None:
        self.api_key = (api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")).strip()
        self.models: tuple[str, ...] = _resolve_model_chain(model)
        self.model: str = self.models[0]
        self.timeout_ms: int = timeout_ms
        self._today_override: Optional[date] = today
        self._client: Any = None
        self._init_error: Optional[str] = None
        self._exhausted_models: set[str] = set()

        if not self.api_key:
            self._init_error = "GEMINI_API_KEY no definida"
            return

        try:
            from google import genai
            from google.genai import types

            http_options = _build_http_options(types, timeout_ms=self.timeout_ms)
            self._client = genai.Client(api_key=self.api_key, http_options=http_options)
        except Exception as exc:  # noqa: BLE001
            self._init_error = f"No se pudo inicializar google-genai: {exc}"
            logger.warning("%s; se usará fallback extractivo.", self._init_error)

    @property
    def gemini_available(self) -> bool:
        return self._client is not None

    def _current_today(self) -> date:
        return self._today_override or _get_today_madrid()

    def _call_model(
        self,
        types: Any,
        model_name: str,
        prompt: str,
        candidate: RawRadarCandidate,
        today: date,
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

        # Permitir descartar contenido irrelevante en YouTube y contratos/ruido en BOCM
        if candidate.source.tipo in ("youtube_channel", "bocm") and data.get("relevante") is False:
            logger.info(
                "Gemini (%s) descartó ítem no relevante (%s): %s",
                model_name,
                candidate.source.tipo,
                candidate.titulo,
            )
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

        fechas_clave = data.get("fechas_clave") or []
        plazos = data.get("plazos") or []
        past_deadline_date = _detect_past_deadline(
            candidate,
            today=today,
            plazos=plazos if isinstance(plazos, list) else (),
            fechas_clave=fechas_clave if isinstance(fechas_clave, list) else (),
        )

        tema_id = _sanitize_tema_id(data.get("tema_sugerido_id"))
        prioridad = _sanitize_prioridad(
            data.get("prioridad"),
            candidate,
            past_deadline_date=past_deadline_date,
        )
        published_at = _resolve_published_at(
            candidate,
            gemini_published_date=data.get("published_date"),
        )

        payload: dict[str, Any] = {
            **candidate.extra_payload,
            "tipo_fuente": candidate.source.origin,
            "es_oficial": candidate.source.is_official,
            "summarizer": model_name,
            "fechas_clave": fechas_clave,
            "plazos": plazos,
            "claves": data.get("claves") or [],
        }
        if past_deadline_date is not None:
            payload["plazo_cerrado"] = past_deadline_date.isoformat()
        if model_name != self.model:
            payload["fallback_from"] = self.model
        if data.get("pregunta"):
            payload["pregunta"] = data["pregunta"]
        if data.get("mnemotecnia"):
            payload["mnemotecnia"] = data["mnemotecnia"]

        adjusted = _apply_youtube_transferable_rules(
            candidate=candidate,
            categoria=categoria,
            resumen_md=resumen_md,
            tema_id=tema_id,
            prioridad=prioridad,
            payload=payload,
            is_fallback=False,
        )
        if adjusted is None:
            return None
        categoria, resumen_md, tema_id, prioridad, payload = adjusted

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
            published_at=published_at,
        )

    def summarize(self, candidate: RawRadarCandidate) -> Optional[RadarItemRecord]:
        """Resume y clasifica un candidato usando la cascada de modelos Gemini.

        Orden por defecto: `gemini-4-hydrogen` -> `gemini-3.8-flash` ->
        `gemini-3.5-flash-lite` -> fallback extractivo local.
        Devuelve `None` si un ítem del BOCM es contratación pública/licitación o si Gemini
        marca un ítem de YouTube/BOCM como irrelevante.
        Nunca aborta por falta de API key, cuota agotada (`429`), `503` o timeout.
        """
        if candidate.source.tipo == "bocm" and is_bocm_contract_notice(
            f"{candidate.titulo}\n{candidate.raw_text}"
        ):
            logger.info(
                "Descartado anuncio de contratación/licitación en BOCM: %s",
                candidate.titulo,
            )
            return None

        today = self._current_today()

        if not self._client:
            return _extractive_fallback(
                candidate,
                fallback_reason=self._init_error or "cliente Gemini no disponible",
                today=today,
            )

        try:
            from google.genai import types
        except Exception as exc:  # noqa: BLE001
            return _extractive_fallback(
                candidate,
                fallback_reason=f"google_genai_types_error: {type(exc).__name__}: {exc}",
                today=today,
            )

        prompt = _build_gemini_prompt(candidate, today=today)
        errors: list[str] = []

        for model_name in self.models:
            if model_name in self._exhausted_models:
                continue

            try:
                return self._call_model(types, model_name, prompt, candidate, today=today)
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
                        "Modelo '%s' sin cuota/503/timeout para '%s' (%s); excluido en esta ejecución y saltando al siguiente modelo.",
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
            today=today,
        )
