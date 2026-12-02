"""Monitor de fuentes oficiales (Sede CAM, ASEM 112 y BOCM).

Usa `requests` + `beautifulsoup4` con User-Agent limpio y timeout conservador.
Calcula hashes estables del contenido relevante (ignorando banners/timestamps dinámicos)
y extrae enlace, fecha y texto limpio para deduplicar contra `radar_items`.
"""

from __future__ import annotations

import hashlib
import logging
import re
import unicodedata
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Optional, Sequence
from urllib.parse import urljoin, urlparse, urlunparse

import requests
from bs4 import BeautifulSoup, Tag
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .models import MonitorResult, RadarSource, RawRadarCandidate

logger = logging.getLogger(__name__)

# User-Agent limpio estándar: los portales Drupal/WAF de comunidad.madrid devuelven 404
# a User-Agents de bot sintéticos.
DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
DEFAULT_TIMEOUT = 20

BOCM_ADVANCED_SEARCH_URL = "https://www.bocm.es/advanced-search"
BOCM_BASE_URL = "https://www.bocm.es"

# Palabras clave relevantes para filtrar disposiciones del BOCM
BOCM_INCLUDE_PATTERNS = (
    "bombero especialista",
    "bombero conductor",
    "cuerpo de bomberos",
    "asem 112",
    "agencia de seguridad y emergencias madrid 112",
    "prevencion y extincion de incendios",
)

# Excluir avisos puramente municipales de otros ayuntamientos salvo vínculo con la CAM
BOCM_CAM_AFFINITY_TERMS = (
    "comunidad de madrid",
    "consejeria de ",
    "direccion general de funcion publica",
    "asem 112",
    "agencia de seguridad y emergencias",
    "orden 877/2026",
    "orden 2780/2023",
    "orden 1083/2025",
    "cuerpo de bomberos de la comunidad de madrid",
)

# Excluir cualquier anuncio de contratación pública / licitación / contrato en BOCM
# (se evalúa sobre texto normalizado sin acentos y en minúsculas)
BOCM_CONTRACT_EXCLUDE_RE = re.compile(
    r"\b(?:"
    r"licitacion(?:es)?|licitador(?:es)?|"
    r"contratacion|contratante|perfil\s+d?el\s+contratante|"
    r"mesa\s+de\s+contratacion|expediente\s+de\s+contratacion|"
    r"anuncio\s+previo(?:\s+de\s+contrato)?|"
    r"acuerdo\s+marco|"
    r"pliegos?\s+de\s+(?:clausulas|prescripciones)|"
    r"valor\s+estimado(?:\s+del\s+contrato)?|"
    r"presupuesto\s+base\s+de\s+licitacion|"
    r"procedimiento\s+abierto(?:\s+simplificado)?|"
    r"procedimiento\s+(?:negociado|restringido)|"
    r"formalizacion\s+(?:del|de\s+los|de)\s+contratos?|"
    r"anuncio\s+de\s+formalizacion|"
    r"adjudicacion\s+(?:del|de\s+los|de)\s+contratos?|"
    r"anuncio\s+de\s+adjudicacion|"
    r"adjudica(?:r|da|do)?\s+el\s+contrato|"
    r"contratos?\s+(?:de\s+)?(?:suministros?|servicios?|obras?|mixto|administrativo|menor|basado|privado)|"
    r"contratos?\s+de\s+|"
    r"suministro\s+(?:de|e\s+instalacion|y\s+)|"
    r"ejecucion\s+de\s+obras?|"
    r"obras?\s+de\s+(?:reforma|construccion|rehabilitacion|adecuacion|ampliacion|mejora|mantenimiento|reparacion)|"
    r"servicios?\s+de\s+(?:mantenimiento|limpieza|vigilancia|seguridad|prevencion\s+ajeno|prevencion\s+de\s+riesgos\s+laborales|asistencia\s+tecnica|consultoria|transporte|comedor|lavanderia)|"
    r"prorroga\s+del\s+contrato|modificacion\s+del\s+contrato|"
    r"resolucion\s+del\s+contrato|desistimiento\s+del\s+contrato|"
    r"subasta\s+publica"
    r")\b",
    re.IGNORECASE,
)

SPANISH_MONTHS: dict[str, int] = {
    "enero": 1,
    "febrero": 2,
    "marzo": 3,
    "abril": 4,
    "mayo": 5,
    "junio": 6,
    "julio": 7,
    "agosto": 8,
    "septiembre": 9,
    "setiembre": 9,
    "octubre": 10,
    "noviembre": 11,
    "diciembre": 12,
}
_MONTH_GROUP = "|".join(SPANISH_MONTHS.keys())

BOCM_CODE_RE = re.compile(r"(BOCM-(\d{4})(\d{2})(\d{2})-(\d+))", re.IGNORECASE)
DMY_DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
ISO_DATE_RE = re.compile(r"\b(20\d{2})-(\d{2})-(\d{2})\b")
SPANISH_FULL_DATE_RE = re.compile(
    rf"\b(\d{{1,2}})\s+de\s+({_MONTH_GROUP})\s+de\s+(\d{{4}})\b",
    re.IGNORECASE,
)
SPANISH_RANGE_MONTH_RE = re.compile(
    rf"\bdel?\s+(\d{{1,2}})\s+de\s+({_MONTH_GROUP})\s+al\s+(\d{{1,2}})\s+de\s+({_MONTH_GROUP})\s+de\s+(\d{{4}})\b",
    re.IGNORECASE,
)
SPANISH_RANGE_SAME_MONTH_RE = re.compile(
    rf"\bdel?\s+(\d{{1,2}})\s+al\s+(\d{{1,2}})\s+de\s+({_MONTH_GROUP})\s+de\s+(\d{{4}})\b",
    re.IGNORECASE,
)

NOISE_SELECTORS = (
    "script",
    "style",
    "noscript",
    "svg",
    "iframe",
    "header",
    "footer",
    "nav",
    "aside",
    "form",
    ".breadcrumb",
    ".breadcrumbs",
    ".cookie",
    "[id*='cookie']",
    "[class*='cookie']",
    "[class*='chat']",
    "[id*='chat']",
    "[class*='share']",
    "[class*='social']",
    "[class*='related']",
    ".view-noticias",
    ".block-noticias",
)

DYNAMIC_LINE_PATTERNS = (
    re.compile(r"última actualización\s*:.*", re.IGNORECASE),
    re.compile(r"fecha de consulta\s*:.*", re.IGNORECASE),
    re.compile(r"©\s*\d{4}.*", re.IGNORECASE),
    re.compile(r"tiempo reproducido\s+\d+:\d+", re.IGNORECASE),
)


def build_http_session(timeout: int = DEFAULT_TIMEOUT) -> requests.Session:
    """Crea una sesión HTTP con headers limpios y reintentos conservadores ante 5xx/429."""
    session = requests.Session()
    retry = Retry(
        total=2,
        backoff_factor=0.8,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET", "HEAD"),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update(
        {
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        }
    )
    session.request_timeout = timeout  # type: ignore[attr-defined]
    return session


def _strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _clean_whitespace(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = text.replace("\xa0", " ")
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    cleaned = [line for line in lines if line]
    return "\n".join(cleaned)


def _normalize_for_hash(text: str) -> str:
    """Normaliza texto eliminando líneas dinámicas (timestamps/copyright) para hashing estable."""
    lines: list[str] = []
    for raw_line in _clean_whitespace(text).splitlines():
        if any(pat.search(raw_line) for pat in DYNAMIC_LINE_PATTERNS):
            continue
        lines.append(raw_line)
    normalized = "\n".join(lines).lower()
    # Eliminar timestamps tipo 02/12/2026 10:15:23 si aparecen en metadatos efímeros
    normalized = re.sub(r"\b\d{2}:\d{2}:\d{2}\b", "", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


def _stable_url(url: str) -> str:
    """Elimina parámetros efímeros (p. ej. VersionId) al hashear enlaces."""
    parsed = urlparse(url)
    return urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", "", ""))


def _sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", _strip_accents(text)).strip("-")
    return slug[:40] or "oficial"


def _parse_dmy_to_iso(date_str: str) -> Optional[str]:
    m = DMY_DATE_RE.search(date_str)
    if not m:
        return None
    day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        dt = datetime(year, month, day, tzinfo=timezone.utc)
        return dt.isoformat()
    except ValueError:
        return None


def _parse_bocm_code_to_iso(code: str) -> Optional[str]:
    m = BOCM_CODE_RE.search(code)
    if not m:
        return None
    year, month, day = int(m.group(2)), int(m.group(3)), int(m.group(4))
    try:
        return datetime(year, month, day, tzinfo=timezone.utc).isoformat()
    except ValueError:
        return None


def _safe_date(year: int, month: int, day: int) -> Optional[date]:
    if not (2000 <= year <= 2100):
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def extract_dates_from_text(text: str) -> list[date]:
    """Extrae fechas válidas (DD/MM/YYYY, YYYY-MM-DD, español y códigos BOCM) de un texto."""
    if not text:
        return []

    found: list[date] = []
    seen: set[date] = set()

    def _add(d: Optional[date]) -> None:
        if d is not None and d not in seen:
            seen.add(d)
            found.append(d)

    for m in BOCM_CODE_RE.finditer(text):
        _add(_safe_date(int(m.group(2)), int(m.group(3)), int(m.group(4))))

    for m in DMY_DATE_RE.finditer(text):
        _add(_safe_date(int(m.group(3)), int(m.group(2)), int(m.group(1))))

    for m in ISO_DATE_RE.finditer(text):
        _add(_safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3))))

    norm = _strip_accents(text)
    for m in SPANISH_RANGE_MONTH_RE.finditer(norm):
        d1, m1_name, d2, m2_name, year = (
            int(m.group(1)),
            m.group(2).lower(),
            int(m.group(3)),
            m.group(4).lower(),
            int(m.group(5)),
        )
        m1 = SPANISH_MONTHS.get(m1_name)
        m2 = SPANISH_MONTHS.get(m2_name)
        if m1 and m2:
            start_year = year - 1 if m1 > m2 else year
            _add(_safe_date(start_year, m1, d1))
            _add(_safe_date(year, m2, d2))

    for m in SPANISH_RANGE_SAME_MONTH_RE.finditer(norm):
        d1, d2, m_name, year = (
            int(m.group(1)),
            int(m.group(2)),
            m.group(3).lower(),
            int(m.group(4)),
        )
        month = SPANISH_MONTHS.get(m_name)
        if month:
            _add(_safe_date(year, month, d1))
            _add(_safe_date(year, month, d2))

    for m in SPANISH_FULL_DATE_RE.finditer(norm):
        day, m_name, year = int(m.group(1)), m.group(2).lower(), int(m.group(3))
        month = SPANISH_MONTHS.get(m_name)
        if month:
            _add(_safe_date(year, month, day))

    return found


def infer_publication_date_iso(
    text: str,
    urls: Sequence[str] = (),
) -> Optional[str]:
    """Infiere la fecha más antigua/de publicación presente en texto o enlaces (ISO UTC).

    Ejemplo: en un rango `09/04/2026 - 07/05/2026`, devuelve `2026-04-09T00:00:00+00:00`.
    Si coexisten referencias a leyes antiguas (< 2020) y fechas recientes (>= 2020),
    prioriza las fechas recientes para no atribuir la fecha de una ley histórica.
    """
    candidates: list[date] = []
    for url in urls:
        for m in BOCM_CODE_RE.finditer(url):
            d = _safe_date(int(m.group(2)), int(m.group(3)), int(m.group(4)))
            if d is not None:
                candidates.append(d)

    candidates.extend(extract_dates_from_text(text))
    if not candidates:
        return None

    recent = [d for d in candidates if d.year >= 2020]
    chosen = min(recent) if recent else min(candidates)
    return datetime(chosen.year, chosen.month, chosen.day, tzinfo=timezone.utc).isoformat()


def _strip_noise_elements(container: Tag) -> None:
    """Elimina scripts, menús, cookies, chatbots y bloques de noticias dinámicas del árbol."""
    for selector in NOISE_SELECTORS:
        for el in container.select(selector):
            el.decompose()


def _extract_sede_hitos(soup: BeautifulSoup, base_url: str) -> list[dict[str, object]]:
    """Extrae hitos estructurados del Calendario de actuaciones de Sede CAM."""
    hitos: list[dict[str, object]] = []
    seen_keys: set[tuple[str, str]] = set()

    for node in soup.select(".hito-detalle"):
        fecha_el = node.select_one(".hito-fecha")
        fecha_raw = fecha_el.get_text(" ", strip=True) if fecha_el else ""

        titulo_el = node.select_one(".field--name-field-titulo")
        titulo = titulo_el.get_text(" ", strip=True) if titulo_el else ""

        desc_parts: list[str] = []
        for desc_el in node.select(".field--name-field-descripcion, p, li"):
            txt = desc_el.get_text(" ", strip=True)
            if txt and txt != titulo and txt != fecha_raw and txt not in desc_parts:
                desc_parts.append(txt)

        if not titulo:
            # Algunos hitos de Sede CAM no llevan campo título separado y solo tienen fecha + descripción
            fallback_txt = _clean_whitespace(node.get_text(" ", strip=True))
            if fecha_raw and fallback_txt.startswith(fecha_raw):
                fallback_txt = fallback_txt[len(fecha_raw) :].strip(" -–:.")
            titulo = fallback_txt[:140] if fallback_txt else "Actualización en Sede CAM"

        links: list[dict[str, str]] = []
        seen_hrefs: set[str] = set()
        for a in node.find_all("a", href=True):
            href = urljoin(base_url, a["href"].strip())
            if href.startswith(("javascript:", "#")) or href in seen_hrefs:
                continue
            seen_hrefs.add(href)
            label = a.get_text(" ", strip=True) or href
            links.append({"label": label[:120], "url": href})

        dedup_key = (fecha_raw, _strip_accents(titulo)[:120])
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        body = _clean_whitespace("\n".join(desc_parts)) or _clean_whitespace(
            node.get_text("\n", strip=True)
        )
        inferred_pub_at = (
            infer_publication_date_iso(fecha_raw)
            or infer_publication_date_iso(
                f"{titulo}\n{body}",
                urls=[l["url"] for l in links],
            )
        )
        hitos.append(
            {
                "fecha": fecha_raw,
                "published_at": inferred_pub_at,
                "titulo": titulo,
                "descripcion": body,
                "links": links,
            }
        )

    # Ordenar de más reciente a más antiguo
    hitos.sort(key=lambda h: str(h.get("published_at") or ""), reverse=True)
    return hitos


def _extract_main_clean_text_and_links(
    soup: BeautifulSoup,
    base_url: str,
) -> tuple[str, list[dict[str, str]]]:
    """Extrae texto limpio y enlaces relevantes del bloque `<main>` eliminando ruido dinámico."""
    main = soup.find("main") or soup.find("article") or soup.body or soup
    main_copy = BeautifulSoup(str(main), "html.parser")
    _strip_noise_elements(main_copy)

    # Eliminar bloque "Otros contenidos relacionados" en páginas de comunidad.madrid
    # (contiene noticias/memoriales que rotan dinámicamente y no son cambios de oposición).
    for heading in main_copy.find_all(["h2", "h3"]):
        if "otros contenidos relacionados" in _strip_accents(heading.get_text(" ", strip=True)):
            parent_section = heading.find_parent(["section", "div"])
            if parent_section and parent_section is not main_copy:
                parent_section.decompose()
            else:
                heading.decompose()

    links: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for a in main_copy.find_all("a", href=True):
        raw_href = a["href"].strip()
        if not raw_href or raw_href.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        abs_url = urljoin(base_url, raw_href)
        label = a.get_text(" ", strip=True)
        if not label or abs_url in seen_urls:
            continue
        seen_urls.add(abs_url)
        links.append({"label": label[:140], "url": abs_url})

    text = _clean_whitespace(main_copy.get_text("\n", strip=True))
    return text, links


def monitor_web_oficial(
    source: RadarSource,
    session: requests.Session,
    timeout: int = DEFAULT_TIMEOUT,
    max_sede_hitos: int = 5,
    force_emit: bool = False,
) -> MonitorResult:
    """Monitoriza una página web oficial (Sede CAM o Portal ASEM 112) mediante hash estable."""
    try:
        resp = session.get(source.url_o_channel_id, timeout=timeout, allow_redirects=True)
    except requests.RequestException as exc:
        return MonitorResult(
            source=source,
            ok=False,
            error=f"Error de red al consultar {source.url_o_channel_id}: {exc}",
        )

    if resp.status_code != 200:
        return MonitorResult(
            source=source,
            ok=False,
            status_code=resp.status_code,
            error=f"HTTP {resp.status_code} en {resp.url}",
        )

    final_url = resp.url
    soup = BeautifulSoup(resp.text, "html.parser")
    page_title = soup.title.get_text(" ", strip=True) if soup.title else source.nombre

    # Detección especializada para Sede CAM (Calendario de actuaciones / hitos)
    hitos = _extract_sede_hitos(soup, final_url)
    main_text, main_links = _extract_main_clean_text_and_links(soup, final_url)

    if hitos:
        hash_material = "\n".join(
            f"{h['fecha']}|{h['titulo']}|{h['descripcion']}|"
            + ",".join(_stable_url(l["url"]) for l in h["links"])  # type: ignore[index]
            for h in hitos
        )
    else:
        stable_links = "\n".join(
            f"{l['label']}|{_stable_url(l['url'])}" for l in main_links[:60]
        )
        hash_material = f"{main_text}\n{stable_links}"

    content_hash = _sha256_hex(_normalize_for_hash(hash_material))
    changed = (source.ultimo_hash_o_id != content_hash) or force_emit

    if not changed:
        return MonitorResult(
            source=source,
            ok=True,
            status_code=resp.status_code,
            new_hash_or_id=content_hash,
            changed=False,
            candidates=[],
            message="Sin cambios respecto al último hash registrado.",
        )

    candidates: list[RawRadarCandidate] = []
    source_slug = _slugify(source.nombre)

    if hitos:
        for hito in hitos[:max_sede_hitos]:
            fecha = str(hito["fecha"] or "")
            titulo = str(hito["titulo"] or "Actuación oficial")
            descripcion = str(hito["descripcion"] or "")
            hito_links: list[dict[str, str]] = hito["links"]  # type: ignore[assignment]

            # Preferir el primer enlace oficial del hito (p. ej. BOCM o PDF del tribunal) si existe
            primary_url = final_url
            for link in hito_links:
                if any(
                    hint in link["url"].lower()
                    for hint in ("bocm.es", ".pdf", "sede.comunidad.madrid", "comunidad.madrid")
                ):
                    primary_url = link["url"]
                    break

            links_block = "\n".join(
                f"- {l['label']}: {l['url']}" for l in hito_links[:8]
            )
            raw_text = (
                f"Fuente oficial: {source.nombre}\n"
                f"Página: {page_title} ({final_url})\n"
                f"Fecha de actuación: {fecha or 'No especificada'}\n"
                f"Actuación: {titulo}\n\n"
                f"Detalle:\n{descripcion}\n"
            )
            if links_block:
                raw_text += f"\nEnlaces oficiales asociados:\n{links_block}\n"

            hito_key = f"{source_slug}|{_stable_url(final_url)}|{fecha}|{_normalize_for_hash(titulo)}"
            ext_id = f"{source_slug[:12]}:{_sha256_hex(hito_key)[:20]}"

            source_label = source.nombre.split("—")[0].strip()
            display_title = f"[{fecha}] {titulo}" if fecha else titulo
            candidates.append(
                RawRadarCandidate(
                    source=source,
                    external_id=ext_id,
                    titulo=f"{source_label} — {display_title}",
                    url_origen=primary_url,
                    raw_text=raw_text[:8000],
                    published_at=hito["published_at"],  # type: ignore[arg-type]
                    default_categoria="alerta_convocatoria",
                    default_prioridad=1,
                    extra_payload={
                        "tipo_fuente": "oficial",
                        "fuente_nombre": source.nombre,
                        "pagina_origen": final_url,
                        "fecha_actuacion": fecha,
                        "enlaces_oficiales": hito_links[:8],
                        "content_hash": content_hash,
                    },
                )
            )
    else:
        # Portal ASEM 112 u otra web oficial general
        relevant_links = [
            l
            for l in main_links
            if any(
                k in _strip_accents(f"{l['label']} {l['url']}")
                for k in ("bombero", "orden", "bocm", "temario", "resolucion", "2026", "2025")
            )
        ][:15]

        # Intentar extraer la fecha desde enlaces BOCM embebidos o inferirla del texto principal
        latest_pub_iso: Optional[str] = None
        for link in relevant_links:
            iso = _parse_bocm_code_to_iso(link["url"])
            if iso and (latest_pub_iso is None or iso > latest_pub_iso):
                latest_pub_iso = iso
        if not latest_pub_iso:
            latest_pub_iso = infer_publication_date_iso(
                main_text,
                urls=[l["url"] for l in relevant_links],
            )

        links_block = "\n".join(f"- {l['label']}: {l['url']}" for l in relevant_links)
        raw_text = (
            f"Fuente oficial: {source.nombre}\n"
            f"URL: {final_url}\n"
            f"Título página: {page_title}\n\n"
            f"Contenido principal:\n{main_text[:5500]}\n"
        )
        if links_block:
            raw_text += f"\nEnlaces oficiales destacados:\n{links_block}\n"

        ext_id = f"web:{source_slug}:{content_hash[:20]}"
        candidates.append(
            RawRadarCandidate(
                source=source,
                external_id=ext_id,
                titulo=f"Actualización {source.nombre}",
                url_origen=final_url,
                raw_text=raw_text[:8000],
                published_at=latest_pub_iso,
                default_categoria="alerta_convocatoria",
                default_prioridad=1,
                extra_payload={
                    "tipo_fuente": "oficial",
                    "fuente_nombre": source.nombre,
                    "pagina_origen": final_url,
                    "enlaces_oficiales": relevant_links[:10],
                    "content_hash": content_hash,
                },
            )
        )

    return MonitorResult(
        source=source,
        ok=True,
        status_code=resp.status_code,
        new_hash_or_id=content_hash,
        changed=True,
        candidates=candidates,
        message=(
            f"Detectados {len(candidates)} ítem(s) / cambio de hash "
            f"({content_hash[:12]})."
        ),
    )


def is_bocm_contract_notice(text: str) -> bool:
    """Detecta anuncios de contratación pública, licitaciones, adjudicaciones o suministros en BOCM."""
    norm = _strip_accents(text)
    return bool(BOCM_CONTRACT_EXCLUDE_RE.search(norm))


def _is_relevant_bocm_entry(text: str) -> bool:
    """Valida que una disposición del BOCM corresponda a procesos selectivos o normativa CBCM."""
    norm = _strip_accents(text)
    # Descartar siempre contratación pública, licitaciones, adjudicaciones, suministros, servicios u obras
    if BOCM_CONTRACT_EXCLUDE_RE.search(norm):
        return False

    if not any(kw in norm for kw in BOCM_INCLUDE_PATTERNS):
        return False

    # Si menciona explícitamente Bombero Especialista o Cuerpo de Bomberos de la CAM,
    # asegurarse de filtrar convocatorias exclusivas de otros municipios (Alcorcón, Móstoles, etc.)
    if any(term in norm for term in BOCM_CAM_AFFINITY_TERMS):
        return True

    # Aceptar menciones directas a ASEM 112 / Bombero Especialista Conductor aunque no repitan "Comunidad de Madrid"
    if "asem 112" in norm or "bombero especialista conductor" in norm:
        return True

    return False


def _fetch_bocm_daily_rss(
    rss_url: str,
    session: requests.Session,
    timeout: int,
) -> tuple[Optional[int], list[dict[str, Optional[str]]], Optional[str]]:
    """Consulta el RSS diario del último boletín del BOCM (`ultimo-boletin.xml`)."""
    try:
        resp = session.get(rss_url, timeout=timeout)
    except requests.RequestException as exc:
        return None, [], f"Error consultando BOCM RSS: {exc}"

    if resp.status_code != 200:
        return resp.status_code, [], f"HTTP {resp.status_code} en BOCM RSS"

    entries: list[dict[str, Optional[str]]] = []
    try:
        root = ET.fromstring(resp.text)
    except ET.ParseError as exc:
        return resp.status_code, [], f"XML inválido en BOCM RSS: {exc}"

    for item in root.findall("./channel/item"):
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        desc_html = item.findtext("description") or ""
        pub_date_raw = (item.findtext("pubDate") or "").strip()

        desc_text = _clean_whitespace(
            BeautifulSoup(desc_html, "html.parser").get_text("\n", strip=True)
        )
        full_text = f"{title}\n{desc_text}"
        if not _is_relevant_bocm_entry(full_text):
            continue

        code_match = BOCM_CODE_RE.search(link) or BOCM_CODE_RE.search(full_text)
        code = code_match.group(1).upper() if code_match else None

        pub_iso: Optional[str] = None
        if code:
            pub_iso = _parse_bocm_code_to_iso(code)
        if not pub_iso and pub_date_raw:
            try:
                pub_iso = parsedate_to_datetime(pub_date_raw).astimezone(timezone.utc).isoformat()
            except (TypeError, ValueError):
                pub_iso = None
        if not pub_iso:
            pub_iso = infer_publication_date_iso(full_text, urls=[link] if link else ())

        entries.append(
            {
                "code": code or f"RSS-{_sha256_hex(link or title)[:12]}",
                "title": title,
                "url": link or rss_url,
                "text": desc_text or title,
                "published_at": pub_iso,
                "origin_channel": "bocm_daily_rss",
            }
        )

    return resp.status_code, entries, None


def _fetch_bocm_advanced_search(
    session: requests.Session,
    timeout: int,
    year: int,
) -> tuple[list[dict[str, Optional[str]]], list[str]]:
    """Consulta el buscador avanzado del BOCM para el año vigente con términos de CBCM."""
    queries = (
        '"Bombero Especialista"',
        '"Cuerpo de Bomberos"',
    )
    found: list[dict[str, Optional[str]]] = []
    warnings: list[str] = []

    for query in queries:
        params = {
            "search_api_views_fulltext_1": query,
            "field_bulletin_field_date_y_hidden[year]": str(year),
        }
        try:
            resp = session.get(BOCM_ADVANCED_SEARCH_URL, params=params, timeout=timeout)
        except requests.RequestException as exc:
            warnings.append(f"Error en búsqueda BOCM ({query}): {exc}")
            continue

        if resp.status_code != 200:
            warnings.append(f"HTTP {resp.status_code} en búsqueda BOCM ({query})")
            continue

        soup = BeautifulSoup(resp.text, "html.parser")
        view = soup.select_one(".view-search-blocks-newsletters-orders")
        if not view:
            continue

        for row in view.select(".view-content .views-row"):
            row_text = _clean_whitespace(row.get_text(" ", strip=True))
            # Eliminar sufijo repetitivo de botones "Descargar pdf HTML epub XML Json"
            row_text = re.sub(
                r"\bDescargar\s+pdf\s+HTML\s+epub\s+XML\s+Json\b",
                "",
                row_text,
                flags=re.IGNORECASE,
            ).strip()

            if not _is_relevant_bocm_entry(row_text):
                continue

            pdf_url: Optional[str] = None
            html_url: Optional[str] = None
            code: Optional[str] = None

            for a in row.find_all("a", href=True):
                abs_href = urljoin(BOCM_BASE_URL, a["href"].strip())
                m = BOCM_CODE_RE.search(abs_href)
                if m and not code:
                    code = m.group(1).upper()
                if abs_href.lower().endswith(".pdf") and not pdf_url:
                    pdf_url = abs_href
                elif "/bocm-" in abs_href.lower() and not html_url:
                    html_url = abs_href

            if not code:
                continue

            pub_iso = _parse_bocm_code_to_iso(code)
            target_url = html_url or pdf_url or BOCM_ADVANCED_SEARCH_URL

            found.append(
                {
                    "code": code,
                    "title": f"{code} — {row_text[:130]}",
                    "url": target_url,
                    "pdf_url": pdf_url,
                    "text": row_text,
                    "published_at": pub_iso,
                    "origin_channel": "bocm_advanced_search",
                }
            )

    return found, warnings


def monitor_bocm(
    source: RadarSource,
    session: requests.Session,
    timeout: int = DEFAULT_TIMEOUT,
    lookback_days: int = 120,
    max_items: int = 8,
) -> MonitorResult:
    """Monitoriza el BOCM combinando el RSS del último boletín y la búsqueda oficial del año."""
    rss_status, rss_entries, rss_err = _fetch_bocm_daily_rss(
        source.url_o_channel_id, session, timeout
    )

    now_utc = datetime.now(timezone.utc)
    search_entries, search_warnings = _fetch_bocm_advanced_search(
        session, timeout, year=now_utc.year
    )

    if rss_err and not search_entries:
        return MonitorResult(
            source=source,
            ok=False,
            status_code=rss_status,
            error=rss_err,
        )

    # Deduplicar por código BOCM priorizando el enlace más completo
    by_code: dict[str, dict[str, Optional[str]]] = {}
    for entry in rss_entries + search_entries:
        code = str(entry["code"])
        if code not in by_code:
            by_code[code] = entry
        elif entry.get("pdf_url") and not by_code[code].get("pdf_url"):
            by_code[code]["pdf_url"] = entry["pdf_url"]

    # Filtrar por ventana temporal reciente para no arrastrar disposiciones antiguas
    cutoff = now_utc - timedelta(days=lookback_days)
    recent_entries: list[dict[str, Optional[str]]] = []
    for entry in by_code.values():
        pub_iso = entry.get("published_at")
        if pub_iso:
            try:
                pub_dt = datetime.fromisoformat(pub_iso)
                if pub_dt < cutoff:
                    continue
            except ValueError:
                pass
        recent_entries.append(entry)

    # Ordenar por fecha de publicación descendente (y código BOCM descendente)
    recent_entries.sort(
        key=lambda e: (str(e.get("published_at") or ""), str(e.get("code") or "")),
        reverse=True,
    )
    selected = recent_entries[:max_items]

    candidates: list[RawRadarCandidate] = []
    for entry in selected:
        code = str(entry["code"])
        text = str(entry["text"] or "")
        url = str(entry["url"] or BOCM_BASE_URL)
        pdf_url = entry.get("pdf_url")
        pub_iso = entry.get("published_at")

        # Título limpio a partir del resumen oficial
        clean_title = re.sub(r"\s+", " ", text).strip()
        if len(clean_title) > 135:
            clean_title = clean_title[:132].rstrip() + "..."
        titulo = f"BOCM ({code}) — {clean_title}" if code not in clean_title else clean_title

        raw_text = (
            f"Fuente oficial: Boletín Oficial de la Comunidad de Madrid (BOCM)\n"
            f"Código disposición: {code}\n"
            f"Fecha publicación: {(pub_iso or '')[:10] or 'No especificada'}\n"
            f"Enlace oficial: {url}\n"
        )
        if pdf_url and pdf_url != url:
            raw_text += f"PDF oficial: {pdf_url}\n"
        raw_text += f"\nTexto / extracto oficial:\n{text}\n"

        # Heurística inicial de categoría (refinada por Gemini)
        norm_text = _strip_accents(text)
        default_cat = (
            "reforma_normativa"
            if any(k in norm_text for k in ("decreto ", "ley ", "reglamento", "modificacion"))
            and not any(k in norm_text for k in ("proceso selectivo", "tribunal", "nombramiento", "admitidos", "curso selectivo"))
            else "alerta_convocatoria"
        )

        candidates.append(
            RawRadarCandidate(
                source=source,
                external_id=f"bocm:{code.lower()}",
                titulo=titulo,
                url_origen=url,
                raw_text=raw_text[:8000],
                published_at=pub_iso,
                default_categoria=default_cat,  # type: ignore[arg-type]
                default_prioridad=1,
                extra_payload={
                    "tipo_fuente": "oficial",
                    "fuente_nombre": source.nombre,
                    "bocm_codigo": code,
                    "pdf_url": pdf_url,
                    "canal_deteccion": entry.get("origin_channel"),
                },
            )
        )

    latest_marker = selected[0]["code"] if selected else f"checked:{now_utc.strftime('%Y-%m-%d')}"
    changed = bool(selected) and (source.ultimo_hash_o_id != latest_marker)
    warn_suffix = f" (avisos: {'; '.join(search_warnings)})" if search_warnings else ""
    return MonitorResult(
        source=source,
        ok=True,
        status_code=rss_status or 200,
        new_hash_or_id=str(latest_marker),
        changed=changed,
        candidates=candidates,
        message=(
            f"RSS diario ({len(rss_entries)} coinc.) + búsqueda {now_utc.year} "
            f"({len(search_entries)} coinc.) -> {len(candidates)} ítem(s) recientes{warn_suffix}."
        ),
    )


def run_official_monitors(
    sources: list[RadarSource],
    timeout: int = DEFAULT_TIMEOUT,
    force_emit: bool = False,
) -> list[MonitorResult]:
    """Ejecuta todos los monitores oficiales (`web_oficial` y `bocm`)."""
    session = build_http_session(timeout=timeout)
    results: list[MonitorResult] = []
    for source in sources:
        if source.tipo == "web_oficial":
            results.append(
                monitor_web_oficial(
                    source,
                    session=session,
                    timeout=timeout,
                    force_emit=force_emit,
                )
            )
        elif source.tipo == "bocm":
            results.append(
                monitor_bocm(
                    source,
                    session=session,
                    timeout=timeout,
                )
            )
    return results
