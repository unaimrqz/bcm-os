"""Descubrimiento autónomo, descarga y emparejamiento de exámenes oficiales CBCM (2018–2026).

Rastrea de forma autónoma:
1. Índice oficial de oposiciones de la Comunidad de Madrid
   (`https://www.comunidad.madrid/empleo/oposiciones-administracion-servicios-comunidad-madrid`)
   para localizar todas las páginas de convocatoria de `Bombero Especialista` (`c1-2022`, `c1-2023`, `c1-2026`, etc.).
2. Sede Electrónica CAM (`https://sede.comunidad.madrid/oferta-empleo/bombero-especialista`)
   y portal ASEM 112 (`https://www.comunidad.madrid/seguridad-emergencias-asem-112/oposiciones-bomberos-comunidad-madrid`).
3. Opcionalmente complementa con PDFs locales (`--local-dir`) deduplicando por SHA-256.
"""

from __future__ import annotations

import hashlib
import logging
import re
from pathlib import Path
from typing import Iterable, Optional
from urllib.parse import urljoin, urlparse, urlunparse

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .models import CallType, DiscoveredPdf, ExamBundle, PdfKind, strip_accents

logger = logging.getLogger(__name__)

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
DEFAULT_TIMEOUT = 25

SEED_INDEX_URL = (
    "https://www.comunidad.madrid/empleo/"
    "oposiciones-administracion-servicios-comunidad-madrid"
)
SEED_SEDE_CAM_URL = "https://sede.comunidad.madrid/oferta-empleo/bombero-especialista"
SEED_ASEM_112_URL = (
    "https://www.comunidad.madrid/seguridad-emergencias-asem-112/"
    "oposiciones-bomberos-comunidad-madrid"
)

ORDEN_RE = re.compile(r"\borden\s+(\d{1,5}[/-](?:20\d{2}))\b", re.IGNORECASE)
URL_ORDEN_RE = re.compile(r"(?<!\d)(\d{2,5})[-_](20\d{2})(?!\d)")
URL_DATE_YEAR_RE = re.compile(r"/(?:assets/)?(20\d{2})[-/]\d{2}(?:/\d{2})?/")

# Exclusiones claras: documentos del proceso selectivo que NO son cuestionario ni plantilla del 1er ejercicio
EXCLUDE_PDF_MARKERS: tuple[str, ...] = (
    "admitidos",
    "excluidos",
    "distribucion",
    "distrib_asp",
    "listado_para_publicar",
    "calendario_de_actuaciones",
    "calendario_actuaciones",
    "calendarioactuaciones",
    "apertura_plicas",
    "apertura_de_plicas",
    "declaracion_responsable",
    "formulario",
    "nota_aclaratoria",
    "informacion-acceso",
    "cumplim-tramites",
    "acutalizacion-documentacion",
    "curso_selectivo",
    "acceso-curso",
    "aprobados_proceso_selectivo",
    "ejecucion-sentencia",
    "modificacion_aprobados",
    "2o_ej",
    "2er_ej",
    "3er_ej",
    "3_ejercicio",
    "4o_ej",
    "4-ejercicio",
    "4_ejercicio",
    "4ejer",
    "llamamientos_2o",
    "llamamientos_3er",
    "llamamiento-4",
    "llamamiento-adicio-4",
    "celebracion_2o",
    "celebracion_3er",
    "convocatoria_extraord",
    "psicotecnico",
    "cuestionario-1",
    "cuestionario_1",
    "cuestionario1",
    "comunicacion_cuestionario",
    "comunicacion-cuestionario",
    "com._cuestionarios",
    "cuestionariosyplantilla",
    "ramas_catalogo",
    "ramas_informacion",
)


def build_http_session(timeout: int = DEFAULT_TIMEOUT) -> requests.Session:
    """Sesión HTTP con User-Agent estándar y reintentos ante errores transitorios."""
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
            "Accept": "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8",
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        }
    )
    session.request_timeout = timeout  # type: ignore[attr-defined]
    return session


def _stable_url(url: str) -> str:
    parsed = urlparse(url)
    return urlunparse((parsed.scheme, parsed.netloc, parsed.path, "", "", ""))


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _is_pdf_link(href: str) -> bool:
    low = _stable_url(href).lower()
    if "bocm.es" in low:
        return False
    return low.endswith(".pdf") or ("/medias/" in low and low.endswith("/download"))


def _extract_orden_from_text(text: str) -> Optional[str]:
    m = ORDEN_RE.search(text)
    if m:
        return m.group(1).replace("-", "/")
    m2 = URL_ORDEN_RE.search(text)
    if m2:
        num, yr = m2.group(1), m2.group(2)
        if 2015 <= int(yr) <= 2035 and not num.startswith("20"):
            return f"{num}/{yr}"
    return None


def _extract_section_context(anchor) -> str:
    """Obtiene el contexto textual inmediato (párrafo, li, contenedor padre) de un enlace HTML."""
    parts: list[str] = []
    for parent_name in ("li", "p", "div", "section"):
        parent = anchor.find_parent(parent_name)
        if parent is not None:
            txt = parent.get_text(" ", strip=True)
            if txt and len(txt) <= 1200:
                parts.append(txt)
                break
    # Buscar encabezado previo inmediato si existe
    prev_h = anchor.find_previous(["h2", "h3", "h4"])
    if prev_h is not None:
        h_txt = prev_h.get_text(" ", strip=True)
        if h_txt:
            parts.append(h_txt)
    return " | ".join(parts)


def _classify_pdf_candidate(
    href: str,
    label: str,
    context: str,
    page_orden: Optional[str],
    page_year: Optional[int],
) -> Optional[DiscoveredPdf]:
    """Clasifica un enlace PDF oficial y devuelve `DiscoveredPdf` si es cuestionario o plantilla útil."""
    stable = _stable_url(href)
    url_norm = strip_accents(stable)
    label_norm = strip_accents(label)
    ctx_norm = strip_accents(context)
    combined = f"{url_norm} {label_norm}"

    # Excluir documentos que no son cuestionario del programa ni plantilla correctora
    if any(marker in url_norm for marker in EXCLUDE_PDF_MARKERS):
        return None
    if any(
        marker in label_norm
        for marker in (
            "psicotecnico",
            "admitidos",
            "excluidos",
            "distribucion",
            "apertura de plicas",
            "calendario de actuaciones",
            "cuestionario 1",
            "comunicacion del tribunal",
        )
    ) and "plantilla definitiva" not in label_norm and "plantilla" not in url_norm:
        return None

    # Determinar tipo de documento (cuestionario vs plantilla definitiva vs provisional)
    kind: Optional[PdfKind] = None
    is_historical = "historico" in url_norm or "ultima convocatoria" in ctx_norm

    if (
        "plantilla_definitiva" in url_norm
        or "plantilla definitiva" in label_norm
        or ("aprobados" in label_norm and "plantilla definitiva" in label_norm)
        or ("aprobados_1er" in url_norm and "plantilla" in url_norm)
        or ("comunic._relac._aprobados_1er" in url_norm)
        or (is_historical and "plantilla" in combined)
    ):
        kind = "plantilla_definitiva"
    elif "plantilla" in combined:
        kind = "plantilla_provisional"
    elif any(
        k in combined
        for k in (
            "cuestionario_temario",
            "cuestionariio_temario",
            "cuestionario temario",
            "cuestionario-2",
            "cuestionario 2",
            "cuestionario sobre el programa",
            "segundocuestionarioprograma",
            "historico_examen",
            "historico_cuestionarios",
            "historico_llamamiento_extraordinario",
        )
    ):
        kind = "cuestionario"
    elif is_historical and any(k in label_norm for k in ("examen", "primer ejercicio", "llamamiento extraordinario")):
        kind = "cuestionario"

    if kind is None:
        return None

    # Determinar llamamiento (ordinario vs extraordinario)
    call_type: CallType = "ordinario"
    if any(
        k in combined
        for k in ("extraordinari", "ej_ext", "prueba n 2", "prueba no 2")
    ):
        call_type = "extraordinario"

    # Determinar Orden y año real del examen/convocatoria
    orden = page_orden or ""
    if is_historical:
        # En el bloque histórico, extraer la Orden real del contexto (p. ej. Orden 1640/2018 u Orden 1515/2019)
        ctx_orden = _extract_orden_from_text(context)
        if ctx_orden:
            orden = ctx_orden
        elif "122-2022_historico" in url_norm:
            orden = "1640/2018"
        elif "2780-2023_historico" in url_norm:
            orden = "1515/2019"
    else:
        url_orden = _extract_orden_from_text(stable) or _extract_orden_from_text(context)
        if url_orden:
            orden = url_orden

    if not orden:
        orden = f"CBCM/{page_year or 2026}"

    # Año de realización del examen:
    # - En históricos, usar el año de la Orden (2018, 2019) ya que el archivo se subió años después como histórico.
    # - En convocatorias activas/recientes, usar el año de publicación del PDF del primer ejercicio (p. ej. 2023, 2025, 2026).
    year = page_year or 2026
    if is_historical:
        m_ord_yr = re.search(r"/(20\d{2})$", orden)
        if m_ord_yr:
            year = int(m_ord_yr.group(1))
    else:
        m_url_yr = URL_DATE_YEAR_RE.search(stable)
        if m_url_yr:
            year = int(m_url_yr.group(1))
        else:
            m_ord_yr = re.search(r"/(20\d{2})$", orden)
            if m_ord_yr:
                year = int(m_ord_yr.group(1))

    return DiscoveredPdf(
        kind=kind,
        orden=orden,
        year=year,
        call_type=call_type,
        label=label.strip()[:140],
        url=href,
    )


def discover_convocatoria_pages(
    session: requests.Session,
    timeout: int = DEFAULT_TIMEOUT,
) -> list[str]:
    """Descubre automáticamente las URLs oficiales de convocatorias Bombero Especialista CAM."""
    discovered: list[str] = []
    seen: set[str] = set()

    def _add(url: str) -> None:
        clean = _stable_url(url)
        if clean not in seen:
            seen.add(clean)
            discovered.append(clean)

    # 1. Índice oficial de oposiciones CAM (descubre c1-2022, c1-2023, c1-2026 y futuras)
    try:
        resp = session.get(SEED_INDEX_URL, timeout=timeout)
        if resp.status_code == 200:
            soup = BeautifulSoup(resp.text, "html.parser")
            for a in soup.find_all("a", href=True):
                abs_url = urljoin(resp.url, a["href"].strip())
                low = abs_url.lower()
                if "bombero-especialista-c1" in low or "bomberos-bombero-especialista" in low:
                    _add(abs_url)
    except requests.RequestException as exc:
        logger.warning("Error consultando índice CAM (%s): %s", SEED_INDEX_URL, exc)

    # 2. Sede Electrónica CAM (convocatoria activa)
    _add(SEED_SEDE_CAM_URL)

    # 3. Portal ASEM 112 (puede enlazar páginas de Sede CAM adicionales)
    try:
        resp = session.get(SEED_ASEM_112_URL, timeout=timeout)
        if resp.status_code == 200:
            soup = BeautifulSoup(resp.text, "html.parser")
            for a in soup.find_all("a", href=True):
                abs_url = urljoin(resp.url, a["href"].strip())
                low = abs_url.lower()
                if "sede.comunidad.madrid/oferta-empleo/bombero-especialista" in low:
                    _add(abs_url)
    except requests.RequestException as exc:
        logger.warning("Error consultando ASEM 112 (%s): %s", SEED_ASEM_112_URL, exc)

    return discovered


def discover_pdfs_from_page(
    page_url: str,
    session: requests.Session,
    timeout: int = DEFAULT_TIMEOUT,
) -> list[DiscoveredPdf]:
    """Extrae todos los PDFs de cuestionarios y plantillas enlazados desde una página oficial."""
    try:
        resp = session.get(page_url, timeout=timeout)
    except requests.RequestException as exc:
        logger.warning("Error descargando página %s: %s", page_url, exc)
        return []

    if resp.status_code != 200:
        logger.warning("HTTP %s al consultar %s", resp.status_code, page_url)
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    page_text = soup.get_text(" ", strip=True)
    page_orden = _extract_orden_from_text(page_text[:4000])
    page_year: Optional[int] = None
    m_yr = re.search(r"/(20\d{2})$", page_orden or "")
    if m_yr:
        page_year = int(m_yr.group(1))
    else:
        m_url_yr = re.search(r"c1-(20\d{2})", resp.url)
        if m_url_yr:
            page_year = int(m_url_yr.group(1))

    results: list[DiscoveredPdf] = []
    seen_urls: set[str] = set()

    for a in soup.find_all("a", href=True):
        href = urljoin(resp.url, a["href"].strip())
        if not _is_pdf_link(href):
            continue
        stable = _stable_url(href)
        if stable in seen_urls:
            continue
        seen_urls.add(stable)

        label = a.get_text(" ", strip=True) or Path(urlparse(stable).path).name
        context = _extract_section_context(a)
        pdf = _classify_pdf_candidate(
            href=href,
            label=label,
            context=context,
            page_orden=page_orden,
            page_year=page_year,
        )
        if pdf is not None:
            pdf.source_page = resp.url
            results.append(pdf)

    return results


def discover_and_download_web_pdfs(
    work_dir: Path,
    session: Optional[requests.Session] = None,
    timeout: int = DEFAULT_TIMEOUT,
    years_filter: Optional[set[int]] = None,
) -> tuple[list[str], list[DiscoveredPdf]]:
    """Rastrea portales oficiales CAM, descarga PDFs únicos y los deduplica por SHA-256."""
    work_dir.mkdir(parents=True, exist_ok=True)
    http = session or build_http_session(timeout=timeout)
    pages = discover_convocatoria_pages(http, timeout=timeout)

    raw_candidates: list[DiscoveredPdf] = []
    seen_stable_urls: set[str] = set()
    for page_url in pages:
        for item in discover_pdfs_from_page(page_url, http, timeout=timeout):
            if years_filter and item.year not in years_filter:
                continue
            stable = _stable_url(item.url or "")
            if stable in seen_stable_urls:
                continue
            seen_stable_urls.add(stable)
            raw_candidates.append(item)

    downloaded: list[DiscoveredPdf] = []
    seen_hashes: set[str] = set()

    for item in raw_candidates:
        if not item.url:
            continue
        safe_orden = item.orden.replace("/", "-")
        fname = f"{item.year}_{safe_orden}_{item.call_type}_{item.kind}.pdf"
        out_path = work_dir / fname
        # Evitar colisión de nombre si hay dos candidatos distintos de mismo tipo antes de deduplicar por SHA-256
        suffix_idx = 1
        while out_path.exists():
            suffix_idx += 1
            out_path = work_dir / f"{item.year}_{safe_orden}_{item.call_type}_{item.kind}_{suffix_idx}.pdf"

        try:
            resp = http.get(item.url, timeout=timeout)
        except requests.RequestException as exc:
            logger.warning("Fallo descargando %s: %s", item.url, exc)
            continue

        if resp.status_code != 200 or not resp.content.startswith(b"%PDF"):
            logger.warning(
                "Respuesta no-PDF o HTTP %s descargando %s",
                resp.status_code,
                item.url,
            )
            continue

        content_hash = hashlib.sha256(resp.content).hexdigest()
        if content_hash in seen_hashes:
            logger.debug("Duplicado exacto por SHA-256 omitido: %s", item.url)
            continue
        seen_hashes.add(content_hash)

        out_path.write_bytes(resp.content)
        item.local_path = out_path
        item.sha256 = content_hash
        downloaded.append(item)

    return pages, downloaded


def _classify_local_pdf(path: Path) -> Optional[DiscoveredPdf]:
    """Clasifica un PDF local (`--local-dir`) por nombre y contenido de primera/última página."""
    try:
        import pymupdf
    except ImportError:  # pragma: no cover
        import fitz as pymupdf  # type: ignore[no-redef]

    name_norm = strip_accents(path.name)
    if "psicotecnico" in name_norm:
        return None

    head_text = ""
    tail_text = ""
    try:
        doc = pymupdf.open(path)
        if len(doc) > 0:
            head_text = doc[0].get_text("text")[:2500]
            tail_text = doc[-1].get_text("text")[:2500]
        doc.close()
    except Exception as exc:  # noqa: BLE001
        logger.warning("No se pudo abrir PDF local %s: %s", path, exc)
        return None

    combined_norm = strip_accents(f"{path.name}\n{head_text}\n{tail_text}")

    # Clasificar tipo
    if "plantilla" in name_norm or "plantilla correctora" in combined_norm:
        if "definitiva" in combined_norm or "anulada" in combined_norm or "historico" in name_norm:
            kind: PdfKind = "plantilla_definitiva"
        else:
            kind = "plantilla_provisional"
    elif any(k in name_norm for k in ("cuestionario", "examen", "llamamiento", "programa")):
        kind = "cuestionario"
    elif re.search(r"(?m)^\s*(?:34|37|45)\s*(?:\.-|\.|[)])\s+\S", head_text):
        kind = "cuestionario"
    else:
        return None

    # Llamamiento
    call_type: CallType = (
        "extraordinario"
        if any(k in combined_norm for k in ("extraordinari", "ej_ext", "prueba n 2", "prueba no 2"))
        else "ordinario"
    )

    # Orden y año
    orden = _extract_orden_from_text(f"{path.name} {head_text} {tail_text}")
    m_year_name = re.search(r"\b(201\d|202\d)\b", path.name)
    year = int(m_year_name.group(1)) if m_year_name else 0
    if not year and orden:
        m_ord_yr = re.search(r"/(20\d{2})$", orden)
        if m_ord_yr:
            year = int(m_ord_yr.group(1))
    if not year:
        year = 2025

    if not orden:
        orden = f"LOCAL/{year}"

    return DiscoveredPdf(
        kind=kind,
        orden=orden,
        year=year,
        call_type=call_type,
        label=path.name,
        local_path=path,
        sha256=_sha256_file(path),
        is_local_only=True,
    )


def discover_local_pdfs(
    local_dir: Path,
    existing_hashes: Optional[set[str]] = None,
    years_filter: Optional[set[int]] = None,
) -> list[DiscoveredPdf]:
    """Escanea `--local-dir` para añadir PDFs extra sin duplicar los ya descargados por SHA-256."""
    if not local_dir.exists() or not local_dir.is_dir():
        logger.warning("Directorio local no existe: %s", local_dir)
        return []

    seen = set(existing_hashes or ())
    extras: list[DiscoveredPdf] = []

    for pdf_path in sorted(local_dir.rglob("*.pdf")):
        file_hash = _sha256_file(pdf_path)
        if file_hash in seen:
            continue
        classified = _classify_local_pdf(pdf_path)
        if classified is None:
            continue
        if years_filter and classified.year not in years_filter:
            continue
        seen.add(file_hash)
        extras.append(classified)

    return extras


def _pdf_contains_extraordinary_plantilla(pdf_path: Path) -> bool:
    """Comprueba si un PDF de plantilla definitiva contiene también la tabla de Prueba Nº 2 / Extraordinaria."""
    try:
        import pymupdf
    except ImportError:  # pragma: no cover
        import fitz as pymupdf  # type: ignore[no-redef]

    try:
        doc = pymupdf.open(pdf_path)
        try:
            for page in doc:
                norm = strip_accents(page.get_text("text"))
                if "plantilla correctora" in norm and (
                    "prueba n" in norm or "prueba no 2" in norm or "extraordinari" in norm
                ):
                    return True
        finally:
            doc.close()
    except Exception:  # noqa: BLE001
        return False
    return False


def build_exam_bundles(pdfs: Iterable[DiscoveredPdf]) -> list[ExamBundle]:
    """Empareja cada cuestionario de temario con su mejor plantilla (definitiva > provisional)."""
    all_pdfs = list(pdfs)
    cuestionarios = [p for p in all_pdfs if p.kind == "cuestionario"]
    definitivas = [p for p in all_pdfs if p.kind == "plantilla_definitiva"]
    provisionales = [p for p in all_pdfs if p.kind == "plantilla_provisional"]

    bundles: list[ExamBundle] = []
    seen_keys: set[tuple[str, CallType]] = set()

    for q_pdf in sorted(cuestionarios, key=lambda x: (x.year, x.orden, x.call_type)):
        key = (q_pdf.orden, q_pdf.call_type)
        if key in seen_keys:
            continue
        seen_keys.add(key)

        # 1. Buscar plantilla definitiva exacta (misma Orden + mismo llamamiento)
        def_match = next(
            (p for p in definitivas if p.orden == q_pdf.orden and p.call_type == q_pdf.call_type),
            None,
        )
        # 2. Caso Orden 122/2022: un único PDF de aprobados y plantilla definitiva contiene
        #    página de ordinario Y página de Prueba Nº 2 (extraordinario)
        if def_match is None and q_pdf.call_type == "extraordinario":
            for candidate_def in definitivas:
                if (
                    candidate_def.orden == q_pdf.orden
                    and candidate_def.local_path is not None
                    and _pdf_contains_extraordinary_plantilla(candidate_def.local_path)
                ):
                    def_match = candidate_def
                    break
        # 3. Fallback local: emparejar por año + llamamiento si la Orden es LOCAL/YYYY
        if def_match is None:
            def_match = next(
                (
                    p
                    for p in definitivas
                    if p.year == q_pdf.year
                    and p.call_type == q_pdf.call_type
                    and (p.orden.startswith("LOCAL/") or q_pdf.orden.startswith("LOCAL/"))
                ),
                None,
            )

        prov_match = next(
            (p for p in provisionales if p.orden == q_pdf.orden and p.call_type == q_pdf.call_type),
            None,
        )
        if prov_match is None:
            prov_match = next(
                (
                    p
                    for p in provisionales
                    if p.year == q_pdf.year
                    and p.call_type == q_pdf.call_type
                    and (p.orden.startswith("LOCAL/") or q_pdf.orden.startswith("LOCAL/"))
                ),
                None,
            )

        safe_orden = q_pdf.orden.replace("/", "-")
        bundle_id = f"{q_pdf.year}_{safe_orden}_{q_pdf.call_type}"
        bundles.append(
            ExamBundle(
                bundle_id=bundle_id,
                orden=q_pdf.orden,
                year=q_pdf.year,
                call_type=q_pdf.call_type,
                cuestionario=q_pdf,
                plantilla=def_match,
                plantilla_provisional=prov_match,
            )
        )

    return bundles
