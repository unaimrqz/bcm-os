"""Monitor de canales de YouTube de academias resiliente a IPs de CI.

Estrategia anti-bloqueos para GitHub Actions:
1. Listado de vídeos recientes vía feed RSS público de YouTube
   (`https://www.youtube.com/feeds/videos.xml?channel_id=...`), sin API key ni bloqueos de bot.
2. Filtrado local de relevancia (Bomberos CAM / OEP / exámenes / técnicas de estudio)
   descartando ruido promocional antes de gastar cuotas de transcripción o Gemini.
3. Extracción de subtítulos en español con `yt-dlp --skip-download --write-auto-sub`
   con fallback limpio a título + descripción del feed RSS si YouTube limita descargas en CI.
"""

from __future__ import annotations

import logging
import re
import subprocess
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import requests

from .models import MonitorResult, RadarSource, RawRadarCandidate
from .official_monitor import build_http_session

logger = logging.getLogger(__name__)

YOUTUBE_RSS_TEMPLATE = "https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}"
ATOM_NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "yt": "http://www.youtube.com/xml/schemas/2015",
    "media": "http://search.yahoo.com/mrss/",
}

DEFAULT_RSS_TIMEOUT = 15
DEFAULT_YTDLP_TIMEOUT = 25
MAX_TRANSCRIPT_CHARS = 6500

# Títulos puramente promocionales / testimonios comerciales a descartar si no aportan contenido didáctico
PROMO_PATTERNS = (
    "nuestros alumnos hablan",
    "nuestro alumn@s hablan",
    "black friday",
    "descuento",
    "oferta limitada",
    "ultima oportunidad",
    "apuntate ya",
    "matricula abierta",
    "aqui tienes asegurada tu plaza",
    "aqui lo tienes todo",
    "plazas limitadas",
    "compra nuestro curso",
)

# Técnicas de estudio, repaso, psicología de examen, penalización, lectura y mnemotecnias (SIEMPRE transferibles)
TRANSFERABLE_STUDY_TERMS = (
    "tecnica de estudio",
    "tecnicas de estudio",
    "sistema de repaso",
    "sistemas de repaso",
    "metodo de estudio",
    "como estudiar",
    "como repasar",
    "repaso espaciado",
    "repeticion espaciada",
    "curva del olvido",
    "anki",
    "flashcard",
    "flashcards",
    "mnemotecnia",
    "mnemotecnias",
    "regla mnemotecnica",
    "palacio de la memoria",
    "memorizar",
    "memorizacion",
    "psicologia de examen",
    "psicologia del opositor",
    "gestion de penalizacion",
    "penalizacion",
    "arriesgar en el test",
    "cuando arriesgar",
    "estrategia de examen",
    "estrategias de examen",
    "estrategia de test",
    "estrategia de lectura",
    "estrategias de lectura",
    "lectura comprensiva",
    "lectura rapida",
    "gestion del tiempo",
    "ansiedad en el examen",
    "nervios en el examen",
    "hacer test",
    "fallos en el test",
    "planificar el estudio",
    "planificacion de estudio",
    "rutina de estudio",
    "sistema de vueltas",
    "metodo arrastre",
    "subrayado",
    "esquemas",
)

# Conceptos técnicos y operativos comunes al temario oficial CBCM (Temas 3, 5, 7, 10–35)
COMMON_TECH_OP_TERMS = (
    "calor latente",
    "naturaleza del fuego",
    "triangulo del fuego",
    "tetraedro del fuego",
    "fuego",
    "incendio",
    "incendios",
    "flashover",
    "backdraft",
    "ventilacion tactica",
    "ventilacion",
    "espuma",
    "espumogeno",
    "agente extintor",
    "agentes extintores",
    "hidraulica",
    "perdida de carga",
    "perdidas de carga",
    "caudal",
    "presion en mangueras",
    "bomba centrifuga",
    "bernoulli",
    "torricelli",
    "construccion",
    "apeos",
    "apuntalamiento",
    "puntal",
    "colapso estructural",
    "soporte vital",
    "svb",
    "rcp",
    "desa",
    "dea",
    "torniquete",
    "hemorragia",
    "triaje",
    "excarcelacion",
    "accidente de trafico",
    "accidentes de trafico",
    "rat ",
    " rat",
    "rbq",
    "nbq",
    "mercancias peligrosas",
    "adr",
    "bleve",
    "riesgo electrico",
    "alta tension",
    "baja tension",
    "arco electrico",
    "trabajos verticales",
    "rescate vertical",
    "verticales",
    "nudos",
    "polipasto",
    "polea",
    "cuerda semiestatica",
    "conduccion segura",
    "conduccion en emergencias",
    "carne de camion",
    "carne c+e",
    "suministros de gas",
    "gas natural",
    "glp",
    "ascensor",
    "ascensores",
    "apertura forzosa",
    "aperturas forzosas",
    "rescate acuatico",
    "rescate",
    "mecanica basica",
    "comunicaciones",
    "tetra",
    "psicologia para intervinientes",
    "conductas autoliticas",
    "apeos de arbolado",
    "motosierra",
    "abejas",
    "vespa velutina",
    "cte",
    "db-si",
    "db si",
    "proteccion civil",
    "prevencion de riesgos",
    "prl",
    "epi",
)

# Señales fuertes específicas de Bomberos / CBCM
FIREFIGHTER_TERMS = (
    "bombero",
    "bomberos",
    "cbcm",
    "asem 112",
    "asem112",
    "cecop",
    "operador de bomberos",
    "parque de bomberos",
    "oficio",
) + COMMON_TECH_OP_TERMS

# Señales estrictas de Comunidad de Madrid / CBCM (NO incluye Ayuntamiento de Madrid)
CBCM_MADRID_TERMS = (
    "comunidad de madrid",
    "bomberos cam",
    "bombero cam",
    "cbcm",
    "asem 112",
    "asem112",
    "platercam",
    "decreto legislativo 1/2006",
    "dl 1/2006",
    "bocm",
    "orden 877/2026",
    "orden 2780/2023",
    "orden 122/2022",
    " cam ",
    "cam:",
)

# Alias mantenido por compatibilidad con imports/tests existentes
MADRID_TERMS = CBCM_MADRID_TERMS

# Legislación común del Bloque I CBCM (Temas 1, 2, 3, 5) y exámenes/pruebas
COMMON_BLOQUE1_LAW_TERMS = (
    "ley 39/2015",
    "ley 40/2015",
    "trebep",
    "constitucion espanola",
    "igualdad",
    "ley 17/2015",
)

EXAM_PRACTICE_TERMS = (
    "simulacro",
    "preguntas oficiales",
    "pregunta oficial",
    "pregunta de examen",
    "pruebas fisicas",
    "psicotecnico",
    "psicotecnicos",
)

# Alias legado de términos combinados
STUDY_AND_LAW_TERMS = TRANSFERABLE_STUDY_TERMS + COMMON_BLOQUE1_LAW_TERMS + EXAM_PRACTICE_TERMS + (
    "nota de corte",
    "notas de corte",
    "convocatoria",
    "oep",
    "plazas",
    "tribunal",
)

# Otros cuerpos, administraciones municipales o legislación ajena al ámbito autonómico CBCM
OTHER_CORPS_TERMS = (
    "policia nacional",
    "guardia civil",
    "policia local",
    "correos",
    "renfe",
    "adif",
    "metro de madrid",
    "auxiliar administrativo",
    "administrativo del estado",
    "tramitacion procesal",
    "auxilio judicial",
    "instituciones penitenciarias",
    "agente de hacienda",
    "celador",
    "enfermeria",
    "maestros",
    "tropas y marineria",
    "ayuntamiento de madrid",
    "ayto. de madrid",
    "ayto de madrid",
    "bomberos ayto",
    "bomberos ayuntamiento",
    "bomberos del ayuntamiento",
    "bomberos barcelona",
    "bomberos generalitat",
    "bombers de la generalitat",
    "bomberos valencia",
    "bomberos de valencia",
    "bomberos sevilla",
    "bomberos de sevilla",
    "bomberos zaragoza",
    "bomberos bilbao",
    "bomberos andalucia",
    "bombero en andalucia",
    "bomberos galicia",
    "bomberos cataluna",
    "consorcio de bomberos",
    "consorcio provincial",
    "ley 7/1985",
    "lbrl",
    "regimen local",
    "ordenanza municipal",
)

# Términos de trámites administrativos puros (convocatorias, listas, instancias, bases)
PURE_ADMIN_TERMS = (
    "convocatoria",
    "oep",
    "plazas",
    "lista provisional",
    "lista definitiva",
    "admitidos y excluidos",
    "plazo de instancias",
    "instancias",
    "bases de la convocatoria",
    "fecha de examen",
    "tribunal calificador",
    "nota de corte",
    "notas de corte",
    "bolsa de empleo",
    "nombramiento",
)

VTT_TIMESTAMP_RE = re.compile(r"^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}")
VTT_INLINE_TAG_RE = re.compile(r"<[^>]+>")


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _is_dedicated_firefighter_channel(source: RadarSource) -> bool:
    norm_name = _strip_accents(source.nombre)
    return "bombero" in norm_name or "academia central" in norm_name


def is_cbcm_madrid_text(title: str, text: str) -> bool:
    """Detecta si el contenido corresponde específicamente a Bomberos Comunidad de Madrid (CBCM)."""
    norm = f" {_strip_accents(f'{title} {text[:1500]}')} "
    if any(term in norm for term in CBCM_MADRID_TERMS):
        return True
    # Mencionar 'madrid' solo cuenta como CBCM si NO habla exclusivamente del Ayuntamiento de Madrid
    if (
        "madrid" in norm
        and "ayuntamiento de madrid" not in norm
        and "ayto. de madrid" not in norm
        and "ayto de madrid" not in norm
        and "bomberos ayuntamiento" not in norm
        and "bomberos ayto" not in norm
    ):
        if "bombero" in norm:
            return True
    return False


def is_external_scope_text(title: str, text: str) -> bool:
    """Indica si el vídeo trata sobre otra oposición, otro cuerpo o legislación externa a CBCM."""
    norm_title = f" {_strip_accents(title)} "
    norm_all = f" {_strip_accents(f'{title} {text[:1800]}')} "
    has_external = any(term in norm_all for term in OTHER_CORPS_TERMS)
    has_cbcm = is_cbcm_madrid_text(title, text)
    if has_external and not has_cbcm:
        return True
    # Si el título menciona explícitamente otro cuerpo o ley local aunque la descripción mencione Madrid
    if any(term in norm_title for term in OTHER_CORPS_TERMS) and not any(
        term in norm_title for term in CBCM_MADRID_TERMS
    ):
        return True
    return False


def has_transferable_study_signals(text: str) -> bool:
    """Detecta técnicas de estudio, repaso, psicología de examen, penalización, lectura o mnemotecnias."""
    norm = f" {_strip_accents(text)} "
    return any(term in norm for term in TRANSFERABLE_STUDY_TERMS)


def has_common_tech_signals(text: str) -> bool:
    """Detecta conceptos técnico-operativos comunes (fuego, hidráulica, construcción, SVB, RAT, RBQ, etc.)."""
    norm = f" {_strip_accents(text)} "
    return any(term in norm for term in COMMON_TECH_OP_TERMS)


def is_relevant_video(
    source: RadarSource,
    title: str,
    description: str,
) -> tuple[bool, str]:
    """Determina si un vídeo aporta valor directo (CBCM) o conocimiento transversal transferible.

    Reglas:
    - Mantiene siempre contenido específico de Bomberos Comunidad de Madrid (CBCM).
    - NO descarta vídeos de otras oposiciones o legislación externa si contienen:
      a) Técnicas de estudio, sistemas de repaso, psicología de examen, gestión de penalización,
         estrategias de lectura o mnemotecnias (`tecnica_transferible`).
      b) Conceptos técnico-operativos comunes (`tecnico_operativo_comun`).
    - Descarta únicamente pura publicidad/promoción comercial sin valor didáctico o trámites
      administrativos puros de otro cuerpo sin valor técnico ni pedagógico.
    """
    norm_title = f" {_strip_accents(title)} "
    norm_desc = _strip_accents(description[:1500])
    combined = f"{norm_title} {norm_desc}"

    has_study_tech = has_transferable_study_signals(combined)
    has_common_tech = has_common_tech_signals(combined)
    has_cbcm = is_cbcm_madrid_text(title, description)
    is_external = is_external_scope_text(title, description)

    # 1. Descartar pura publicidad/promoción comercial sin contenido didáctico ni técnico
    if any(pat in norm_title for pat in PROMO_PATTERNS) and not (has_study_tech or has_common_tech):
        return False, "promocional"

    # 2. Conservar siempre conocimiento transversal transferible (técnicas de estudio / examen / mnemotecnia)
    if has_study_tech:
        return True, "tecnica_transferible_externa" if is_external else "tecnica_estudio"

    # 3. Conservar siempre conceptos técnico-operativos comunes aunque el vídeo hable de otro cuerpo
    if has_common_tech:
        return True, "tecnico_operativo_externo" if is_external else "tecnico_operativo_comun"

    # 4. Conservar contenido directo de Bomberos Comunidad de Madrid (CBCM)
    if has_cbcm:
        return True, "cbcm_directo"

    # 5. Descartar trámites administrativos puros o legislación puramente externa de otro cuerpo
    has_pure_admin = any(term in combined for term in PURE_ADMIN_TERMS)
    if is_external:
        # Solo conservar de ámbito externo si es una pregunta/técnica/legislación común del Bloque I (sin ser trámite puro)
        has_common_law = any(term in norm_title for term in COMMON_BLOQUE1_LAW_TERMS)
        if has_common_law and not has_pure_admin:
            return True, "legislacion_comun_externa"
        return False, "tramite_externo_sin_valor_transferible"

    # 6. Legislación común del Bloque I o práctica de examen en canales generalistas/bomberos
    has_common_law = any(term in norm_title for term in COMMON_BLOQUE1_LAW_TERMS) or any(
        term in norm_desc for term in ("ley 39/2015", "ley 40/2015", "trebep")
    )
    has_exam_practice = any(term in norm_title for term in EXAM_PRACTICE_TERMS)

    if _is_dedicated_firefighter_channel(source):
        if has_common_law or has_exam_practice:
            return True, "canal_bomberos_relevante"
        # Si es un anuncio genérico de bomberos sin especificar otro cuerpo, dejar que Gemini evalúe
        if "bombero" in norm_title and not has_pure_admin:
            return True, "canal_bomberos_relevante"
        return False, "sin_senal_relevante"

    if has_common_law or has_exam_practice:
        return True, "legislacion_o_practica_comun"
    return False, "fuera_de_alcance_cbcm"


def _parse_vtt_to_text(vtt_content: str) -> str:
    """Limpia un archivo WebVTT de YouTube eliminando marcas de tiempo y líneas duplicadas."""
    lines: list[str] = []
    last_line = ""

    for raw in vtt_content.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE", "STYLE")):
            continue
        if VTT_TIMESTAMP_RE.match(line):
            continue
        if line.isdigit():
            continue

        cleaned = VTT_INLINE_TAG_RE.sub("", line)
        cleaned = (
            cleaned.replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&gt;", ">")
            .replace("&lt;", "<")
            .replace("&#39;", "'")
            .replace("&quot;", '"')
        )
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if not cleaned or cleaned == last_line:
            continue
        # Evitar repeticiones de subtítulos auto-generados en desplazamiento progresivo
        if last_line and cleaned.startswith(last_line) and len(cleaned) > len(last_line):
            lines[-1] = cleaned
        else:
            lines.append(cleaned)
        last_line = cleaned

    return " ".join(lines)


def extract_transcript_with_fallback(
    video_id: str,
    video_url: str,
    title: str,
    description: str,
    enable_yt_dlp: bool = True,
    ytdlp_timeout: int = DEFAULT_YTDLP_TIMEOUT,
) -> tuple[str, str, Optional[str]]:
    """Intenta extraer subtítulos en español vía `yt-dlp`; si falla, usa título + descripción.

    Returns:
        `(texto_limpio, origen_texto, nota_fallback)` donde `origen_texto` es
        `'yt_dlp_subtitles'` o `'rss_fallback'`.
    """
    rss_fallback_text = (
        f"Título del vídeo: {title}\n\n"
        f"Descripción del feed YouTube:\n{description.strip() or '(Sin descripción disponible)'}"
    )

    if not enable_yt_dlp:
        return rss_fallback_text, "rss_fallback", "yt-dlp desactivado por flag"

    try:
        with tempfile.TemporaryDirectory(prefix="bcm_yt_") as tmp_dir:
            out_template = str(Path(tmp_dir) / "%(id)s.%(ext)s")
            cmd = [
                "yt-dlp",
                "--skip-download",
                "--write-auto-sub",
                "--write-sub",
                "--sub-langs",
                "es,es-orig,es-ES",
                "--sub-format",
                "vtt",
                "--no-warnings",
                "--no-playlist",
                "--socket-timeout",
                "12",
                "-o",
                out_template,
                video_url,
            ]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=ytdlp_timeout,
                check=False,
            )

            vtt_files = sorted(Path(tmp_dir).glob(f"{video_id}*.vtt"))
            if vtt_files:
                # Preferir subtítulos humanos (`es.vtt`) antes que auto (`es-orig.vtt`) si hay varios
                chosen = vtt_files[0]
                for candidate_file in vtt_files:
                    if candidate_file.name.endswith(".es.vtt"):
                        chosen = candidate_file
                        break

                vtt_raw = chosen.read_text(encoding="utf-8", errors="replace")
                transcript = _parse_vtt_to_text(vtt_raw).strip()
                if len(transcript) >= 40:
                    combined = (
                        f"Título del vídeo: {title}\n\n"
                        f"Descripción:\n{description[:1000].strip() or '(Sin descripción)'}\n\n"
                        f"Transcripción (subtítulos YouTube):\n{transcript[:MAX_TRANSCRIPT_CHARS]}"
                    )
                    return combined, "yt_dlp_subtitles", None

            err_snippet = (proc.stderr or proc.stdout or "").strip().splitlines()
            reason = err_snippet[-1][:180] if err_snippet else f"exit={proc.returncode}, sin subtítulos es"
            logger.debug("Fallback RSS para vídeo %s: %s", video_id, reason)
            return rss_fallback_text, "rss_fallback", reason

    except FileNotFoundError:
        return rss_fallback_text, "rss_fallback", "yt-dlp no instalado en el entorno"
    except subprocess.TimeoutExpired:
        return rss_fallback_text, "rss_fallback", f"timeout de yt-dlp ({ytdlp_timeout}s)"
    except Exception as exc:  # noqa: BLE001
        return rss_fallback_text, "rss_fallback", f"error yt-dlp: {exc}"


def _infer_youtube_default_categoria(title: str, text: str) -> str:
    norm = _strip_accents(f"{title} {text[:1000]}")
    if any(
        k in norm
        for k in (
            "pregunta oficial",
            "preguntas oficiales",
            "pregunta de examen",
            "test oficial",
        )
    ):
        return "pregunta_extraida"
    if has_transferable_study_signals(norm) or "apretaria" in norm:
        return "tecnica_mnemotecnia"
    # `alerta_convocatoria` estrictamente para Comunidad de Madrid (CBCM)
    if is_cbcm_madrid_text(title, text) and not is_external_scope_text(title, text):
        if any(term in norm for term in PURE_ADMIN_TERMS) or "bocm" in norm:
            return "alerta_convocatoria"
    return "tecnica_mnemotecnia"


def monitor_youtube_channel(
    source: RadarSource,
    session: requests.Session,
    timeout: int = DEFAULT_RSS_TIMEOUT,
    max_videos: int = 5,
    max_age_days: int = 60,
    enable_yt_dlp: bool = True,
    existing_external_ids: Optional[set[str]] = None,
) -> MonitorResult:
    """Consulta el feed RSS público de un canal de YouTube y extrae vídeos relevantes."""
    channel_id = source.url_o_channel_id.strip()
    rss_url = (
        channel_id
        if channel_id.startswith("http")
        else YOUTUBE_RSS_TEMPLATE.format(channel_id=channel_id)
    )

    try:
        resp = session.get(rss_url, timeout=timeout)
    except requests.RequestException as exc:
        return MonitorResult(
            source=source,
            ok=False,
            error=f"Error de red al consultar RSS de {source.nombre}: {exc}",
        )

    if resp.status_code != 200:
        return MonitorResult(
            source=source,
            ok=False,
            status_code=resp.status_code,
            error=f"HTTP {resp.status_code} en feed RSS de {source.nombre} ({rss_url})",
        )

    try:
        root = ET.fromstring(resp.text)
    except ET.ParseError as exc:
        return MonitorResult(
            source=source,
            ok=False,
            status_code=resp.status_code,
            error=f"XML inválido en feed RSS de {source.nombre}: {exc}",
        )

    entries = root.findall("atom:entry", ATOM_NS)
    if not entries:
        return MonitorResult(
            source=source,
            ok=True,
            status_code=resp.status_code,
            changed=False,
            candidates=[],
            message="Feed RSS vacío.",
        )

    cutoff = datetime.now(timezone.utc) - timedelta(days=max_age_days)
    latest_video_id = entries[0].findtext("yt:videoId", "", ATOM_NS).strip() or None
    candidates: list[RawRadarCandidate] = []
    inspected = 0
    skipped_irrelevant = 0
    skipped_existing = 0

    for entry in entries:
        video_id = entry.findtext("yt:videoId", "", ATOM_NS).strip()
        if not video_id:
            continue

        # Cortar al llegar al último vídeo ya procesado en una ejecución previa de producción
        if source.ultimo_hash_o_id and video_id == source.ultimo_hash_o_id:
            break

        title = (entry.findtext("atom:title", "", ATOM_NS) or "").strip()
        published = (entry.findtext("atom:published", "", ATOM_NS) or "").strip() or None
        link_el = entry.find("atom:link[@rel='alternate']", ATOM_NS)
        video_url = (
            link_el.attrib.get("href", "")
            if link_el is not None
            else f"https://www.youtube.com/watch?v={video_id}"
        )
        description = (
            entry.findtext("media:group/media:description", "", ATOM_NS) or ""
        ).strip()

        if published:
            try:
                pub_dt = datetime.fromisoformat(published.replace("Z", "+00:00"))
                if pub_dt < cutoff:
                    continue
            except ValueError:
                pass

        inspected += 1
        relevant, relevance_reason = is_relevant_video(source, title, description)
        if not relevant:
            skipped_irrelevant += 1
            continue

        external_id = f"yt:{video_id}"
        if existing_external_ids and external_id in existing_external_ids:
            skipped_existing += 1
            continue

        is_short = "/shorts/" in video_url.lower() or "#shorts" in title.lower()
        clean_text, transcript_source, fallback_note = extract_transcript_with_fallback(
            video_id=video_id,
            video_url=video_url,
            title=title,
            description=description,
            enable_yt_dlp=enable_yt_dlp,
        )

        default_cat = _infer_youtube_default_categoria(title, clean_text)
        ambito_externo = is_external_scope_text(title, clean_text)
        extra_payload = {
            "tipo_fuente": "academia",
            "es_estimacion_academia": True,
            "canal_nombre": source.nombre,
            "channel_id": channel_id,
            "video_id": video_id,
            "is_short": is_short,
            "transcript_source": transcript_source,
            "relevance_reason": relevance_reason,
            "ambito_externo": ambito_externo,
        }
        if fallback_note:
            extra_payload["transcript_fallback_note"] = fallback_note

        candidates.append(
            RawRadarCandidate(
                source=source,
                external_id=external_id,
                titulo=f"{source.nombre} — {title}",
                url_origen=video_url,
                raw_text=clean_text,
                published_at=published,
                default_categoria=default_cat,  # type: ignore[arg-type]
                default_prioridad=2,
                extra_payload=extra_payload,
            )
        )

        if len(candidates) >= max_videos:
            break

    changed = bool(latest_video_id) and (latest_video_id != source.ultimo_hash_o_id)
    return MonitorResult(
        source=source,
        ok=True,
        status_code=resp.status_code,
        new_hash_or_id=latest_video_id,
        changed=changed,
        candidates=candidates,
        message=(
            f"RSS OK ({len(entries)} entradas, {inspected} recientes evaluadas, "
            f"{len(candidates)} relevantes, {skipped_irrelevant} filtradas, "
            f"{skipped_existing} ya existentes)."
        ),
    )


def run_youtube_monitors(
    sources: list[RadarSource],
    timeout: int = DEFAULT_RSS_TIMEOUT,
    max_videos: int = 5,
    max_age_days: int = 60,
    enable_yt_dlp: bool = True,
    existing_external_ids: Optional[set[str]] = None,
) -> list[MonitorResult]:
    """Ejecuta el monitor RSS + transcripción resiliente para todos los canales YouTube activos."""
    session = build_http_session(timeout=timeout)
    results: list[MonitorResult] = []
    for source in sources:
        if source.tipo != "youtube_channel":
            continue
        results.append(
            monitor_youtube_channel(
                source=source,
                session=session,
                timeout=timeout,
                max_videos=max_videos,
                max_age_days=max_age_days,
                enable_yt_dlp=enable_yt_dlp,
                existing_external_ids=existing_external_ids,
            )
        )
    return results
