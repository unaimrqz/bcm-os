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

# Títulos puramente promocionales / testimonios comerciales a descartar de entrada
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
)

# Señales fuertes específicas de Bomberos / CBCM / OEP
FIREFIGHTER_TERMS = (
    "bombero",
    "bomberos",
    "cbcm",
    "asem 112",
    "asem112",
    "cecop",
    "operador de bomberos",
    "parque de bomberos",
    "carne de camion",
    "carne c+e",
    "calor latente",
    "espuma",
    "hidraulica",
    "fuego",
    "incendio",
    "rescate",
    "oficio",
)

# Señales de Madrid / CAM
MADRID_TERMS = (
    "comunidad de madrid",
    "bomberos cam",
    " cam ",
    "cam:",
    "madrid",
    "bocm",
    "asem",
)

# Señales transversales útiles (técnicas de estudio, test, legislación común del Bloque I)
STUDY_AND_LAW_TERMS = (
    "tecnica de estudio",
    "tecnicas de estudio",
    "mnemotecnia",
    "memorizar",
    "simulacro",
    "preguntas oficiales",
    "pregunta oficial",
    "pregunta de examen",
    "nota de corte",
    "notas de corte",
    "convocatoria",
    "oep",
    "plazas",
    "pruebas fisicas",
    "psicotecnico",
    "psicotecnicos",
    "ley 39/2015",
    "ley 40/2015",
    "trebep",
    "constitucion espanola",
    "prevencion de riesgos",
    "igualdad",
    "tribunal",
)

# Otras oposiciones ajenas para filtrar canales generalistas (p. ej. Formación Ninja general)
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
)

VTT_TIMESTAMP_RE = re.compile(r"^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}")
VTT_INLINE_TAG_RE = re.compile(r"<[^>]+>")


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _is_dedicated_firefighter_channel(source: RadarSource) -> bool:
    norm_name = _strip_accents(source.nombre)
    return "bombero" in norm_name or "academia central" in norm_name


def is_relevant_video(
    source: RadarSource,
    title: str,
    description: str,
) -> tuple[bool, str]:
    """Determina si un vídeo reciente aporta valor para Bomberos CAM y devuelve motivo."""
    norm_title = f" {_strip_accents(title)} "
    norm_desc = _strip_accents(description[:1500])
    combined = f"{norm_title} {norm_desc}"

    if any(pat in norm_title for pat in PROMO_PATTERNS):
        return False, "promocional"

    has_firefighter = any(term in combined for term in FIREFIGHTER_TERMS)
    has_madrid = any(term in combined for term in MADRID_TERMS)
    has_study_or_law = any(term in norm_title for term in STUDY_AND_LAW_TERMS) or any(
        term in norm_desc for term in ("preguntas oficiales", "ley 39/2015", "ley 40/2015", "trebep")
    )
    has_other_corps = any(term in norm_title for term in OTHER_CORPS_TERMS)

    if _is_dedicated_firefighter_channel(source):
        # En canales dedicados a bomberos, aceptar temas de Madrid, OEP/exámenes/técnica/física
        if has_madrid or has_firefighter or has_study_or_law:
            return True, "canal_bomberos_relevante"
        return False, "sin_senal_relevante"

    # En canales generalistas (Formación Ninja principal):
    # - Aceptar si habla de bomberos / CAM
    # - O si trata legislación común del Bloque I (Ley 39/40, TREBEP, CE) / preguntas oficiales
    #   siempre que no sea exclusivo de otro cuerpo
    if has_firefighter and (has_madrid or has_study_or_law or "bombero" in norm_title):
        return True, "bomberos_en_canal_general"
    if has_study_or_law and not has_other_corps:
        return True, "legislacion_o_tecnica_estudio"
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
    norm = _strip_accents(f"{title} {text[:800]}")
    if any(
        k in norm
        for k in (
            "pregunta oficial",
            "preguntas oficiales",
            "pregunta de examen",
            "calor latente",
            "calculo de espuma",
            "test oficial",
        )
    ):
        return "pregunta_extraida"
    if any(
        k in norm
        for k in (
            "tecnica de estudio",
            "tecnicas de estudio",
            "mnemotecnia",
            "memorizar",
            "como estudiar",
            "planificar",
            "apretaria",
        )
    ):
        return "tecnica_mnemotecnia"
    return "alerta_convocatoria"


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
        extra_payload = {
            "tipo_fuente": "academia",
            "es_estimacion_academia": True,
            "canal_nombre": source.nombre,
            "channel_id": channel_id,
            "video_id": video_id,
            "is_short": is_short,
            "transcript_source": transcript_source,
            "relevance_reason": relevance_reason,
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
