"""Extracción lossless de figuras, fotos, señales, tablas visuales y diagramas vectoriales."""

from __future__ import annotations

import hashlib
import io
import re
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import pymupdf
from PIL import Image, ImageChops

from .models import ExtractedFigure, TemaAssetsResult

# Bandas de cabecera y pie de página (fracción de altura de página)
HEADER_MAX_Y_RATIO = 0.095  # ~80pt en A4 (elimina logo BOE en T01/T02/T04 y cabeceras CBCM)
FOOTER_MIN_Y_RATIO = 0.900  # ~758pt en A4 (elimina barras y pies de página)

# Umbrales anti-ruido para imágenes raster sueltas
MIN_RASTER_WIDTH_PX = 110
MIN_RASTER_HEIGHT_PX = 80
MAX_ASPECT_RATIO = 8.0
REPEATED_HASH_MIN_PAGES = 3
RENDER_DPI = 300

# Patrones de pies de figura / tabla y líneas de índice
CAPTION_RE = re.compile(
    r"^(?:Figuras?|Tablas?|Gr[aá]ficos?|Esquemas?|Mapas?|Ilustraci[oó]n(?:es)?)\s*\d*[\s.:–-]",
    re.IGNORECASE,
)
STRICT_FIG_CAPTION_RE = re.compile(
    r"^(?:Figuras?|Gr[aá]ficos?|Mapas?|Ilustraci[oó]n(?:es)?)\s+\d+",
    re.IGNORECASE,
)
DOTTED_TOC_LINE_RE = re.compile(r"\.{4,}\s*\d{1,4}\s*$")
HEADING_NUM_RE = re.compile(r"^\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+[A-ZÁÉÍÓÚÜÑ]")


@dataclass
class _TextLine:
    rect: pymupdf.Rect
    text: str
    font_size: float
    is_bold: bool
    is_caption: bool = False
    is_strict_fig_caption: bool = False


@dataclass
class _RasterInstance:
    xref: int
    rect: pymupdf.Rect
    width_px: int
    height_px: int
    ext: str
    smask: int
    img_bytes: bytes
    sha256: str
    is_transformed: bool  # rotada o volteada por matriz PDF
    consumed: bool = False


def _normalize_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _is_toc_page(lines: list[_TextLine]) -> bool:
    """Detecta páginas de índice/sumario que no deben aportar figuras."""
    if not lines:
        return False
    first_upper = [ln.text.strip().upper() for ln in lines[:4]]
    has_idx = any(
        t in ("ÍNDICE", "INDICE", "SUMARIO", "TABLA DE CONTENIDOS", "CONTENIDO", "CONTENIDOS")
        for t in first_upper
    )
    dotted = sum(1 for ln in lines if DOTTED_TOC_LINE_RE.search(ln.text))
    if has_idx and dotted >= 2:
        return True
    if dotted >= 5 and dotted / max(1, len(lines)) >= 0.4:
        return True
    return False


def _extract_body_text_lines(page: pymupdf.Page) -> list[_TextLine]:
    """Extrae líneas de texto dentro del área de cuerpo (excluyendo cabecera y pie)."""
    ph = float(page.rect.height)
    top_limit = ph * HEADER_MAX_Y_RATIO
    bot_limit = ph * FOOTER_MIN_Y_RATIO

    raw: list[_TextLine] = []
    page_dict = page.get_text("dict")
    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            rect = pymupdf.Rect(line["bbox"])
            if rect.y1 <= top_limit or rect.y0 >= bot_limit:
                continue
            spans = line.get("spans", [])
            txt = _normalize_spaces("".join(s.get("text", "") for s in spans))
            if not txt:
                continue
            sizes = [float(s.get("size", 10.0)) for s in spans if s.get("text", "").strip()]
            fsize = sizes[0] if sizes else 10.0
            is_bold = any(
                bool(int(s.get("flags", 0)) & 16) or "bold" in str(s.get("font", "")).lower()
                for s in spans
                if s.get("text", "").strip()
            )
            is_cap = bool(CAPTION_RE.match(txt) and len(txt) <= 240)
            is_strict = bool(STRICT_FIG_CAPTION_RE.match(txt) and len(txt) <= 240)
            raw.append(
                _TextLine(
                    rect=rect,
                    text=txt,
                    font_size=fsize,
                    is_bold=is_bold,
                    is_caption=is_cap,
                    is_strict_fig_caption=is_strict,
                )
            )

    raw.sort(key=lambda ln: (round(ln.rect.y0, 1), round(ln.rect.x0, 1)))
    return raw


def _is_uniform_image_bytes(img_bytes: bytes) -> bool:
    """Detecta rectángulos sólidos/blancos de ocultación (como en Tema 01) o imágenes vacías."""
    try:
        with Image.open(io.BytesIO(img_bytes)) as im:
            rgb = im.convert("RGB")
            extrema = rgb.getextrema()
            return all((mx - mn) < 10 for mn, mx in extrema)
    except Exception:
        return True


def _is_blank_or_uniform_pil(im: Image.Image) -> bool:
    """Verifica que una imagen renderizada contenga información visual real y no sea un bloque blanco."""
    rgb = im.convert("RGB")
    extrema = rgb.getextrema()
    if all((mx - mn) < 12 for mn, mx in extrema):
        return True
    # Comprobar que al menos el 0.25% de los píxeles no sean blanco puro (>248 en los 3 canales)
    small = rgb.resize((min(200, rgb.width), min(200, rgb.height)), Image.Resampling.BILINEAR)
    pixels = list(small.getdata())
    non_white = sum(1 for r, g, b in pixels if r < 245 or g < 245 or b < 245)
    return (non_white / max(1, len(pixels))) < 0.0025


def _trim_white_border(im: Image.Image, pad_px: int = 12) -> Image.Image:
    """Recorta bordes blancos sobrantes manteniendo un margen uniforme limpio."""
    rgb = im.convert("RGB")
    bg = Image.new("RGB", rgb.size, (255, 255, 255))
    diff = ImageChops.difference(rgb, bg)
    bbox = diff.getbbox()
    if not bbox:
        return rgb
    x0 = max(0, bbox[0] - pad_px)
    y0 = max(0, bbox[1] - pad_px)
    x1 = min(rgb.width, bbox[2] + pad_px)
    y1 = min(rgb.height, bbox[3] + pad_px)
    return rgb.crop((x0, y0, x1, y1))


def _render_clip_png_lossless(
    page: pymupdf.Page,
    clip_rect: pymupdf.Rect,
    dpi: int = RENDER_DPI,
    pad_pt: float = 4.0,
) -> Optional[tuple[bytes, int, int]]:
    """Renderiza una región del PDF a 300 DPI PNG lossless recortando bordes blancos sobrantes."""
    ph = float(page.rect.height)
    pw = float(page.rect.width)
    safe_clip = pymupdf.Rect(
        max(0.0, clip_rect.x0 - pad_pt),
        max(ph * 0.085, clip_rect.y0 - pad_pt),
        min(pw, clip_rect.x1 + pad_pt),
        min(ph * FOOTER_MIN_Y_RATIO, clip_rect.y1 + pad_pt),
    )
    if safe_clip.width < 10 or safe_clip.height < 10:
        return None

    pix = page.get_pixmap(clip=safe_clip, dpi=dpi, alpha=False)
    pil = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    if _is_blank_or_uniform_pil(pil):
        return None
    pil = _trim_white_border(pil, pad_px=12)
    if _is_blank_or_uniform_pil(pil):
        return None

    buf = io.BytesIO()
    pil.save(buf, format="PNG")
    return buf.getvalue(), pil.width, pil.height


def _reconstitute_native_raster(
    doc: pymupdf.Document,
    inst: _RasterInstance,
) -> Optional[tuple[bytes, str, str, str, int, int]]:
    """Extrae una imagen raster a resolución nativa sin pérdida de calidad.

    Devuelve `(bytes, kind, ext, mime_type, width_px, height_px)`.
    - JPEG sin smask y RGB/Grayscale: conserva los bytes JPEG originales intactos.
    - PNG/otros o con smask: reconstituye sobre fondo blanco en PNG lossless nativo.
    """
    if inst.smask > 0:
        try:
            base_pix = pymupdf.Pixmap(doc, inst.xref)
            if base_pix.n - base_pix.alpha >= 4:
                base_pix = pymupdf.Pixmap(pymupdf.csRGB, base_pix)
            mask_pix = pymupdf.Pixmap(doc, inst.smask)
            rgba_pix = pymupdf.Pixmap(base_pix, mask_pix)
            pil_rgba = Image.frombytes("RGBA", (rgba_pix.width, rgba_pix.height), rgba_pix.samples)
            white_bg = Image.new("RGBA", pil_rgba.size, (255, 255, 255, 255))
            composited = Image.alpha_composite(white_bg, pil_rgba).convert("RGB")
            if _is_blank_or_uniform_pil(composited):
                return None
            buf = io.BytesIO()
            composited.save(buf, format="PNG")
            return (
                buf.getvalue(),
                "raster_png",
                "png",
                "image/png",
                composited.width,
                composited.height,
            )
        except Exception:
            pass

    if inst.ext.lower() in ("jpeg", "jpg"):
        try:
            with Image.open(io.BytesIO(inst.img_bytes)) as im:
                if im.mode in ("RGB", "L"):
                    if _is_blank_or_uniform_pil(im):
                        return None
                    # Bytes JPEG originales tal cual, sin recomprimir
                    return (
                        inst.img_bytes,
                        "raster_jpg",
                        "jpg",
                        "image/jpeg",
                        im.width,
                        im.height,
                    )
                # Si fuera CMYK o modo raro, convertir a RGB PNG lossless
                rgb = im.convert("RGB")
                if _is_blank_or_uniform_pil(rgb):
                    return None
                buf = io.BytesIO()
                rgb.save(buf, format="PNG")
                return buf.getvalue(), "raster_png", "png", "image/png", rgb.width, rgb.height
        except Exception:
            return None

    # PNG u otros formatos: asegurar fondo blanco si tiene alfa y guardar en PNG lossless nativo
    try:
        with Image.open(io.BytesIO(inst.img_bytes)) as im:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                rgba = im.convert("RGBA")
                white_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                out = Image.alpha_composite(white_bg, rgba).convert("RGB")
            else:
                out = im.convert("RGB")
            if _is_blank_or_uniform_pil(out):
                return None
            buf = io.BytesIO()
            out.save(buf, format="PNG")
            return buf.getvalue(), "raster_png", "png", "image/png", out.width, out.height
    except Exception:
        return None


def _collect_repeated_hashes(doc: pymupdf.Document) -> tuple[set[str], dict[int, tuple[dict, str]]]:
    """Calcula SHA-256 de todas las imágenes en págs 2..N y marca las repetidas en >= 3 páginas."""
    hash_pages: dict[str, set[int]] = defaultdict(set)
    xref_cache: dict[int, tuple[dict, str]] = {}

    for pno in range(1, len(doc)):
        page = doc[pno]
        for im in page.get_images(full=True):
            xref = im[0]
            if xref not in xref_cache:
                try:
                    info = doc.extract_image(xref)
                    h = hashlib.sha256(info["image"]).hexdigest()
                    xref_cache[xref] = (info, h)
                except Exception:
                    continue
            _, h = xref_cache[xref]
            hash_pages[h].add(pno + 1)

    repeated = {h for h, pages in hash_pages.items() if len(pages) >= REPEATED_HASH_MIN_PAGES}
    return repeated, xref_cache


def _cluster_rects(rects: list[pymupdf.Rect], pad_x: float, pad_y: float) -> list[list[int]]:
    """Agrupa índices de rectángulos conectados espacialmente (union-find)."""
    n = len(rects)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for i in range(n):
        ri = pymupdf.Rect(
            rects[i].x0 - pad_x,
            rects[i].y0 - pad_y,
            rects[i].x1 + pad_x,
            rects[i].y1 + pad_y,
        )
        for j in range(i + 1, n):
            if ri.intersects(rects[j]):
                union(i, j)

    groups: dict[int, list[int]] = defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return list(groups.values())


def _detect_visual_tables(
    page: pymupdf.Page,
    body_drawings: list[dict],
    rasters: list[_RasterInstance],
    text_lines: list[_TextLine],
) -> list[tuple[pymupdf.Rect, str]]:
    """Detecta tablas complejas con pictogramas/imágenes incrustadas o distintivos vectoriales a color."""
    ph = float(page.rect.height)
    # Líneas de rejilla de tabla (horizontales o verticales finas)
    grid_rects: list[pymupdf.Rect] = []
    for d in body_drawings:
        r = d["rect"]
        if (r.height <= 3.5 and r.width >= 30.0) or (r.width <= 3.5 and r.height >= 16.0):
            # Evitar líneas aisladas de nota al pie al fondo de página
            if r.y0 < ph * 0.87:
                grid_rects.append(r)

    if len(grid_rects) < 5:
        return []

    clusters = _cluster_rects(grid_rects, pad_x=16.0, pad_y=32.0)
    results: list[tuple[pymupdf.Rect, str]] = []

    for idxs in clusters:
        if len(idxs) < 5:
            continue
        tb = pymupdf.Rect()
        for i in idxs:
            tb |= grid_rects[i]
        if tb.width < 150.0 or tb.height < 28.0:
            continue

        # 1) ¿Contiene imágenes/pictogramas relevantes dentro de sus celdas?
        in_imgs = [
            inst
            for inst in rasters
            if not inst.consumed
            and tb.intersects(inst.rect)
            and inst.rect.width >= 18.0
            and inst.rect.height >= 18.0
        ]

        # 2) ¿Contiene distintivos/insignias vectoriales de color saturado dentro de sus celdas? (ej. T09 p08)
        color_badges = 0
        for d in body_drawings:
            fill = d.get("fill")
            dr = d["rect"]
            if (
                fill
                and len(fill) == 3
                and tb.contains(dr)
                and 4.0 <= dr.width <= 65.0
                and 2.0 <= dr.height <= 30.0
            ):
                sat = max(fill) - min(fill)
                if sat > 0.45:
                    color_badges += 1

        if len(in_imgs) < 1 and color_badges < 3:
            continue

        # Incluir cabecera textual si queda justo encima de la primera línea horizontal (<= 24pt)
        expanded = pymupdf.Rect(tb)
        for ln in text_lines:
            if (
                not ln.is_caption
                and ln.rect.x0 >= tb.x0 - 15
                and ln.rect.x1 <= tb.x1 + 15
                and 0 <= tb.y0 - ln.rect.y1 <= 24.0
                and ln.rect.y0 >= tb.y0 - 30.0
                and (ln.is_bold or len(ln.text) < 40)
            ):
                expanded |= ln.rect

        # Marcar las imágenes contenidas en la tabla como consumidas
        for inst in in_imgs:
            inst.consumed = True

        # Buscar pie de tabla cercano
        caption = _find_caption_for_rect(expanded, text_lines, next_page_lines=None, page_height=ph)
        if not caption:
            # Fallback: construir descripción desde la cabecera de la tabla
            header_texts = [
                ln.text
                for ln in text_lines
                if expanded.intersects(ln.rect) and ln.rect.y0 <= expanded.y0 + 36.0
            ]
            if header_texts:
                caption = "Tabla visual: " + " · ".join(header_texts[:5])[:120]
        results.append((expanded, caption))

    return results


def _has_text_between_y(
    r1: pymupdf.Rect,
    r2: pymupdf.Rect,
    text_lines: list[_TextLine],
    only_body_or_caption: bool = True,
) -> bool:
    """Comprueba si hay texto de párrafo o pie de figura entre dos rectángulos apilados."""
    top = min(r1.y1, r2.y1)
    bot = max(r1.y0, r2.y0)
    if bot <= top + 2.0:
        return False
    for ln in text_lines:
        mid_y = 0.5 * (ln.rect.y0 + ln.rect.y1)
        if top < mid_y < bot:
            if not only_body_or_caption:
                return True
            if ln.is_caption or len(ln.text) > 35 or HEADING_NUM_RE.match(ln.text):
                return True
    return False


def _cluster_page_rasters(
    rasters: list[_RasterInstance],
    text_lines: list[_TextLine],
) -> list[list[_RasterInstance]]:
    """Agrupa sub-imágenes que forman una misma figura (mosaicos, paneles lado a lado o apilados)."""
    active = [r for r in rasters if not r.consumed]
    n = len(active)
    if n == 0:
        return []

    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for i in range(n):
        ri = active[i].rect
        for j in range(i + 1, n):
            rj = active[j].rect
            # 1) Solapadas o prácticamente tocándose (ej. mosaico de ladrillos en T29 p17)
            if pymupdf.Rect(ri.x0 - 4, ri.y0 - 4, ri.x1 + 4, ri.y1 + 4).intersects(rj):
                union(i, j)
                continue

            # 2) Lado a lado en la misma fila visual (ej. T31 p05 4 ascensores, T27 p14 palancas/poleas, T26 p07)
            y_ov = min(ri.y1, rj.y1) - max(ri.y0, rj.y0)
            min_h = max(1.0, min(ri.height, rj.height))
            x_gap = max(0.0, max(ri.x0 - rj.x1, rj.x0 - ri.x1))
            if y_ov / min_h >= 0.25 and x_gap <= 45.0:
                # Comprobar que no estén separadas por texto de párrafo largo entre ellas
                union(i, j)
                continue

            # 3) Apiladas muy cerca sin pie ni texto de párrafo intermedio (ej. T25 p09 diagrama + leyenda)
            x_ov = min(ri.x1, rj.x1) - max(ri.x0, rj.x0)
            min_w = max(1.0, min(ri.width, rj.width))
            y_gap = max(0.0, max(ri.y0 - rj.y1, rj.y0 - ri.y1))
            if x_ov / min_w >= 0.25 and y_gap <= 18.0:
                if not _has_text_between_y(ri, rj, text_lines, only_body_or_caption=True):
                    union(i, j)
                    continue

    groups: dict[int, list[_RasterInstance]] = defaultdict(list)
    for i in range(n):
        groups[find(i)].append(active[i])
    return list(groups.values())


def _is_non_table_diagram_drawing(d: dict, page_height: float) -> bool:
    """Filtra dibujos vectoriales que representan elementos gráficos (flechas, curvas, polígonos, marcos)."""
    r = d["rect"]
    if r.y1 <= page_height * HEADER_MAX_Y_RATIO or r.y0 >= page_height * FOOTER_MIN_Y_RATIO:
        return False
    # Descartar líneas finas horizontales aisladas (subrayados, separadores de nota al pie)
    if r.height <= 2.5 and r.width > 120.0 and len(d.get("items", [])) == 1:
        return False
    # Descartar rectángulos blancos sólidos de ocultación
    fill = d.get("fill")
    stroke = d.get("color")
    if stroke is None and fill is not None:
        if all(c > 0.96 for c in fill):
            return False
    items = d.get("items", [])
    if not items:
        return False
    # Curvas, líneas inclinadas o rutas multipunto siempre cuentan como dibujo gráfico
    has_non_rect = any(it[0] != "re" for it in items)
    if has_non_rect:
        return True
    # Rectángulos coloreados o con borde grueso dentro de diagramas
    if fill is not None and len(fill) == 3 and (max(fill) - min(fill) > 0.15 or max(fill) < 0.7):
        return True
    if stroke is not None and r.width >= 15.0 and r.height >= 15.0:
        return True
    return False


def _is_short_diagram_label(ln: _TextLine, page_width: float) -> bool:
    """Identifica etiquetas cortas de diagrama (cotas, flechas, '(a)', 'VÁLVULA DE LLENADO')."""
    if ln.is_caption:
        return False
    if HEADING_NUM_RE.match(ln.text):
        return False
    if ln.text.startswith(("•", "o ", "▪")):
        return False
    if len(ln.text) > 55:
        return False
    if ln.rect.width > page_width * 0.52:
        return False
    # Evitar absorber frases de cuerpo terminadas en punto largo
    if ln.text.endswith(".") and len(ln.text) > 25:
        return False
    return True


def _find_caption_for_rect(
    rect: pymupdf.Rect,
    text_lines: list[_TextLine],
    next_page_lines: Optional[list[_TextLine]],
    page_height: float,
) -> str:
    """Busca el pie de figura/tabla (`Figura X...`, `Tabla X...`) más cercano al rectángulo."""
    # 1) Pie debajo de la figura (lo estándar en CBCM: 0..48pt debajo)
    below_candidates: list[tuple[float, int, _TextLine]] = []
    for idx, ln in enumerate(text_lines):
        if not ln.is_caption:
            continue
        dy = ln.rect.y0 - rect.y1
        if -6.0 <= dy <= 52.0:
            below_candidates.append((abs(dy), idx, ln))

    if below_candidates:
        below_candidates.sort(key=lambda x: x[0])
        _, idx, cap_ln = below_candidates[0]
        parts = [cap_ln.text]
        # Unir posible segunda línea de continuación del pie (ej. "Fuente: ...")
        if idx + 1 < len(text_lines):
            nxt = text_lines[idx + 1]
            if (
                not nxt.is_caption
                and not HEADING_NUM_RE.match(nxt.text)
                and 0.0 <= nxt.rect.y0 - cap_ln.rect.y1 <= 8.0
                and abs(nxt.font_size - cap_ln.font_size) <= 1.2
                and len(nxt.text) <= 140
                and (
                    nxt.text.lower().startswith("fuente")
                    or nxt.rect.x0 > 100.0  # pie centrado de 2 líneas
                )
            ):
                parts.append(nxt.text)
        return _normalize_spaces(" ".join(parts))

    # 2) Pie justo encima (algunas tablas/esquemas)
    above_candidates: list[tuple[float, _TextLine]] = []
    for ln in text_lines:
        if not ln.is_caption:
            continue
        dy = rect.y0 - ln.rect.y1
        if 0.0 <= dy <= 30.0:
            above_candidates.append((dy, ln))
    if above_candidates:
        above_candidates.sort(key=lambda x: x[0])
        return above_candidates[0][1].text

    # 3) Pie partido a la página siguiente (ej. T27 p14 -> p15 "Figura 8. Poleas...")
    if next_page_lines and rect.y1 >= page_height * 0.70:
        first_ln = next_page_lines[0]
        if first_ln.is_strict_fig_caption and first_ln.rect.y0 <= page_height * 0.16:
            return first_ln.text

    return ""


def _detect_caption_anchored_vector_diagrams(
    page: pymupdf.Page,
    body_drawings: list[dict],
    text_lines: list[_TextLine],
    existing_rects: list[pymupdf.Rect],
    consumed_drawing_idxs: set[int],
) -> list[tuple[pymupdf.Rect, str]]:
    """Detecta diagramas puramente vectoriales (sin raster) anclados a un pie `Figura N.` (ej. curvas T15 p27-28)."""
    ph = float(page.rect.height)
    pw = float(page.rect.width)
    results: list[tuple[pymupdf.Rect, str]] = []

    for idx, ln in enumerate(text_lines):
        if not ln.is_strict_fig_caption:
            continue
        # ¿Ya hay una figura extraída justo encima de este pie?
        has_fig_above = any(
            r.y1 <= ln.rect.y0 + 18.0 and ln.rect.y0 - r.y1 <= 75.0
            for r in existing_rects
        )
        if has_fig_above:
            continue

        # Determinar el límite superior (el elemento anterior: otra figura, otro pie, título o párrafo)
        y_ceiling = ph * HEADER_MAX_Y_RATIO
        for r in existing_rects:
            if r.y1 < ln.rect.y0:
                y_ceiling = max(y_ceiling, r.y1 + 4.0)
        for prev_ln in text_lines:
            if prev_ln.rect.y1 >= ln.rect.y0 - 4.0:
                continue
            # Si es una línea de cuerpo normal (larga o encabezado o pie anterior), sirve de techo
            if (
                prev_ln.is_caption
                or HEADING_NUM_RE.match(prev_ln.text)
                or len(prev_ln.text) > 55
                or prev_ln.rect.width > pw * 0.58
            ):
                y_ceiling = max(y_ceiling, prev_ln.rect.y1 + 4.0)

        # Recoger dibujos vectoriales entre y_ceiling y ln.rect.y0
        cand_idxs: list[int] = []
        bbox = pymupdf.Rect()
        for di, d in enumerate(body_drawings):
            if di in consumed_drawing_idxs:
                continue
            dr = d["rect"]
            if dr.y0 >= y_ceiling - 6.0 and dr.y1 <= ln.rect.y0 + 2.0:
                # Ignorar rectángulos blancos sin borde
                if d.get("color") is None and d.get("fill") is not None and all(c > 0.96 for c in d["fill"]):
                    continue
                cand_idxs.append(di)
                bbox |= dr

        if len(cand_idxs) < 3 or bbox.width < 80.0 or bbox.height < 55.0:
            continue

        # Expandir suavemente para incluir etiquetas de ejes/leyenda dentro o pegadas al gráfico
        for tl in text_lines:
            if tl is ln or tl.is_caption:
                continue
            if tl.rect.y0 >= y_ceiling and tl.rect.y1 <= ln.rect.y0 - 2.0:
                if _is_short_diagram_label(tl, pw):
                    if pymupdf.Rect(bbox.x0 - 20, bbox.y0 - 15, bbox.x1 + 20, bbox.y1 + 15).intersects(tl.rect):
                        bbox |= tl.rect

        for di in cand_idxs:
            consumed_drawing_idxs.add(di)

        caption = _find_caption_for_rect(bbox, text_lines, next_page_lines=None, page_height=ph) or ln.text
        results.append((bbox, caption))
        existing_rects.append(bbox)

    return results


def extract_tema_figures(tema_id: int, pdf_path: Path) -> TemaAssetsResult:
    """Extrae todas las figuras, señales, tablas visuales y diagramas vectoriales relevantes de un PDF."""
    doc = pymupdf.open(str(pdf_path))
    total_pages = len(doc)
    result = TemaAssetsResult(
        tema_id=tema_id,
        pdf_name=pdf_path.name,
        total_pages=total_pages,
    )

    try:
        repeated_hashes, xref_cache = _collect_repeated_hashes(doc)
        result.filtered_repeated_hashes = len(repeated_hashes)

        # Pre-extraer líneas de texto por página (págs 2..N) para soportar pies partidos entre páginas
        page_text_lines: dict[int, list[_TextLine]] = {}
        toc_pages: set[int] = set()
        for pno in range(1, total_pages):
            lines = _extract_body_text_lines(doc[pno])
            page_text_lines[pno] = lines
            if _is_toc_page(lines):
                toc_pages.add(pno)

        for pno in range(1, total_pages):
            if pno in toc_pages:
                continue
            page = doc[pno]
            page_num = pno + 1
            ph = float(page.rect.height)
            pw = float(page.rect.width)
            top_limit = ph * HEADER_MAX_Y_RATIO
            bot_limit = ph * FOOTER_MIN_Y_RATIO

            text_lines = page_text_lines[pno]
            next_lines = page_text_lines.get(pno + 1)

            # 1) Recolectar instancias de imágenes raster en cuerpo de página en una sola llamada C
            rasters: list[_RasterInstance] = []
            seen_rects_per_xref: set[tuple[int, int, int, int, int]] = set()
            uniform_xref_cache: dict[int, bool] = {}

            for info in page.get_image_info(xrefs=True):
                xref = int(info.get("xref") or 0)
                if not xref:
                    continue
                cached = xref_cache.get(xref)
                if not cached:
                    continue
                img_info, h = cached
                if h in repeated_hashes:
                    result.filtered_noise_instances += 1
                    continue

                r = pymupdf.Rect(info["bbox"])
                if r.y1 <= top_limit or r.y0 >= bot_limit:
                    result.filtered_noise_instances += 1
                    continue

                rkey = (xref, int(round(r.x0)), int(round(r.y0)), int(round(r.x1)), int(round(r.y1)))
                if rkey in seen_rects_per_xref:
                    continue
                seen_rects_per_xref.add(rkey)

                w_px = int(img_info["width"])
                h_px = int(img_info["height"])
                ext = str(img_info.get("ext", "png"))
                smask = int(img_info.get("smask") or 0)
                raw_bytes = img_info["image"]

                # Descartar bandas decorativas extremas salvo que sean micro-teselas cuadradas
                ratio = max(w_px / max(1, h_px), h_px / max(1, w_px))
                if ratio > MAX_ASPECT_RATIO and min(w_px, h_px) < 40:
                    result.filtered_noise_instances += 1
                    continue

                # Descartar rectángulos sólidos/blancos de ocultación (cacheados por xref)
                if smask == 0:
                    is_unif = uniform_xref_cache.get(xref)
                    if is_unif is None:
                        is_unif = _is_uniform_image_bytes(raw_bytes)
                        uniform_xref_cache[xref] = is_unif
                    if is_unif:
                        result.filtered_noise_instances += 1
                        continue

                tr = info.get("transform")
                is_tr = bool(
                    tr and (abs(tr[1]) > 0.1 or abs(tr[2]) > 0.1 or tr[0] < -0.1 or tr[3] < -0.1)
                )
                rasters.append(
                    _RasterInstance(
                        xref=xref,
                        rect=r,
                        width_px=w_px,
                        height_px=h_px,
                        ext=ext,
                        smask=smask,
                        img_bytes=raw_bytes,
                        sha256=h,
                        is_transformed=is_tr,
                    )
                )

            # Dibujos vectoriales dentro del cuerpo (top desde 0.085*ph para no recortar bordes superiores de tablas)
            body_drawings = [
                d
                for d in page.get_drawings()
                if d["rect"].y1 > ph * 0.085 and d["rect"].y0 < bot_limit
            ]
            consumed_drawing_idxs: set[int] = set()
            page_candidates: list[ExtractedFigure] = []

            # 2) Tablas visuales complejas (con pictogramas ADR/SGA o distintivos vectoriales)
            visual_tables = _detect_visual_tables(page, body_drawings, rasters, text_lines)
            for tb_rect, tb_caption in visual_tables:
                rendered = _render_clip_png_lossless(page, tb_rect, dpi=RENDER_DPI, pad_pt=5.0)
                if not rendered:
                    continue
                png_bytes, w_px, h_px = rendered
                for di, d in enumerate(body_drawings):
                    if tb_rect.intersects(d["rect"]):
                        consumed_drawing_idxs.add(di)
                page_candidates.append(
                    ExtractedFigure(
                        tema_id=tema_id,
                        page_num=page_num,
                        fig_idx=0,
                        bbox=(tb_rect.x0, tb_rect.y0, tb_rect.x1, tb_rect.y1),
                        kind="visual_table_png",
                        ext="png",
                        mime_type="image/png",
                        width_px=w_px,
                        height_px=h_px,
                        data=png_bytes,
                        sha256=hashlib.sha256(png_bytes).hexdigest(),
                        alt_text=tb_caption,
                    )
                )

            # 3) Filtrar iconos decorativos diminutos aislados antes de agrupar
            # (Conserva teselas que forman mosaicos > 6 uds, ej. ladrillos T29 p17)
            tiny_count = sum(1 for r in rasters if not r.consumed and r.rect.width < 18 and r.rect.height < 18)
            for r in rasters:
                if r.consumed:
                    continue
                if r.rect.width < 22.0 and r.rect.height < 22.0 and tiny_count < 10:
                    r.consumed = True
                    result.filtered_noise_instances += 1

            # 4) Agrupar imágenes raster en figuras lógicas y detectar composiciones con vectores/etiquetas
            clusters = _cluster_page_rasters(rasters, text_lines)
            diagram_drawing_idxs = [
                di
                for di, d in enumerate(body_drawings)
                if di not in consumed_drawing_idxs and _is_non_table_diagram_drawing(d, ph)
            ]

            for cluster in clusters:
                union_rect = pymupdf.Rect()
                for inst in cluster:
                    union_rect |= inst.rect

                # Descartar ruido diminuto tras agrupar
                if len(cluster) == 1:
                    single = cluster[0]
                    ratio = max(single.width_px / max(1, single.height_px), single.height_px / max(1, single.width_px))
                    if ratio > MAX_ASPECT_RATIO:
                        result.filtered_noise_instances += 1
                        continue
                    if single.width_px < MIN_RASTER_WIDTH_PX or single.height_px < MIN_RASTER_HEIGHT_PX:
                        # Excepción estricta: señal/etiqueta real con pie explícito `Figura N.` y tamaño visible
                        cap_check = _find_caption_for_rect(union_rect, text_lines, next_lines, ph)
                        if not (
                            cap_check
                            and STRICT_FIG_CAPTION_RE.match(cap_check)
                            and union_rect.width >= 100.0
                            and union_rect.height >= 40.0
                        ):
                            result.filtered_noise_instances += 1
                            continue
                else:
                    if union_rect.width < 60.0 or union_rect.height < 35.0:
                        result.filtered_noise_instances += 1
                        continue

                # Comprobar si el clúster tiene dibujos vectoriales o etiquetas superpuestas
                nearby_drws: set[int] = set()
                comp_rect = pymupdf.Rect(union_rect)

                # Localizar el primer pie `Figura N.` por debajo del centro del clúster para nunca invadirlo
                # (maneja rasters con margen transparente inferior que solapan el pie, ej. T29 p17)
                union_mid_y = 0.5 * (union_rect.y0 + union_rect.y1)
                below_cap_y0: Optional[float] = None
                for ln in text_lines:
                    if ln.is_caption and ln.rect.y0 >= union_mid_y and ln.rect.y0 - union_rect.y1 <= 110.0:
                        below_cap_y0 = ln.rect.y0
                        break

                # Expansión iterativa con dibujos vectoriales conectados (flechas, tanques, cheurones)
                changed = True
                while changed:
                    changed = False
                    probe = pymupdf.Rect(comp_rect.x0 - 14.0, comp_rect.y0 - 14.0, comp_rect.x1 + 14.0, comp_rect.y1 + 14.0)
                    for di in diagram_drawing_idxs:
                        if di in nearby_drws or di in consumed_drawing_idxs:
                            continue
                        dr = body_drawings[di]["rect"]
                        if probe.intersects(dr):
                            # Evitar absorber dibujos que empiecen debajo del pie de figura
                            if below_cap_y0 is not None and dr.y0 >= below_cap_y0:
                                continue
                            if dr.y1 - comp_rect.y1 < 180.0 and comp_rect.y0 - dr.y0 < 180.0:
                                nearby_drws.add(di)
                                comp_rect |= dr
                                changed = True

                # Acotar comp_rect.y1 por encima del pie de figura si un marco o imagen con margen lo rebasa (ej. T25 p14, T29 p17)
                if below_cap_y0 is not None and comp_rect.y1 >= below_cap_y0 - 4.0:
                    comp_rect = pymupdf.Rect(comp_rect.x0, comp_rect.y0, comp_rect.x1, below_cap_y0 - 5.0)

                # Acotar comp_rect.y0 por debajo de párrafos de cuerpo que queden por encima del clúster raster (ej. T25 p14)
                if comp_rect.y0 < union_rect.y0 - 4.0:
                    para_floor: Optional[float] = None
                    for ln in text_lines:
                        if ln.rect.y0 >= comp_rect.y0 - 2.0 and ln.rect.y1 <= union_rect.y0 + 2.0:
                            if len(ln.text) > 55 or ln.rect.width > pw * 0.58 or HEADING_NUM_RE.match(ln.text):
                                para_floor = max(para_floor or 0.0, ln.rect.y1 + 5.0)
                    if para_floor is not None and para_floor < comp_rect.y1 - 20.0:
                        comp_rect = pymupdf.Rect(comp_rect.x0, para_floor, comp_rect.x1, comp_rect.y1)

                # Comprobar etiquetas de texto superpuestas dentro de la imagen
                shrunk = pymupdf.Rect(
                    union_rect.x0 + 4.0,
                    union_rect.y0 + 4.0,
                    union_rect.x1 - 4.0,
                    union_rect.y1 - 4.0,
                )
                has_overlaid_text = (
                    shrunk.width > 0
                    and shrunk.height > 0
                    and any(
                        shrunk.intersects(ln.rect) and not ln.is_caption
                        for ln in text_lines
                    )
                )

                is_composite = (
                    len(cluster) >= 2
                    or len(nearby_drws) >= 2
                    or has_overlaid_text
                    or any(inst.is_transformed for inst in cluster)
                )

                if is_composite:
                    # Absorber etiquetas cortas pegadas a las flechas/diagrama (ej. T29 p18 válvulas, T19 p19 (a)-(e))
                    label_probe = pymupdf.Rect(
                        comp_rect.x0 - 24.0,
                        comp_rect.y0 - 26.0,
                        comp_rect.x1 + 24.0,
                        comp_rect.y1 + 18.0,
                    )
                    for ln in text_lines:
                        if not _is_short_diagram_label(ln, pw):
                            continue
                        if below_cap_y0 is not None and ln.rect.y0 >= below_cap_y0 - 1.0:
                            continue
                        if label_probe.intersects(ln.rect):
                            if not _has_text_between_y(comp_rect, ln.rect, text_lines, only_body_or_caption=True):
                                comp_rect |= ln.rect

                    for di in nearby_drws:
                        consumed_drawing_idxs.add(di)

                    caption = _find_caption_for_rect(comp_rect, text_lines, next_lines, ph)
                    rendered = _render_clip_png_lossless(page, comp_rect, dpi=RENDER_DPI, pad_pt=4.0)
                    if not rendered:
                        continue
                    png_bytes, w_px, h_px = rendered
                    page_candidates.append(
                        ExtractedFigure(
                            tema_id=tema_id,
                            page_num=page_num,
                            fig_idx=0,
                            bbox=(comp_rect.x0, comp_rect.y0, comp_rect.x1, comp_rect.y1),
                            kind="composite_png",
                            ext="png",
                            mime_type="image/png",
                            width_px=w_px,
                            height_px=h_px,
                            data=png_bytes,
                            sha256=hashlib.sha256(png_bytes).hexdigest(),
                            alt_text=caption,
                        )
                    )
                else:
                    # Imagen raster pura -> extracción nativa lossless sin recomprimir
                    single = cluster[0]
                    native = _reconstitute_native_raster(doc, single)
                    if not native:
                        result.filtered_noise_instances += 1
                        continue
                    out_bytes, kind, out_ext, mime, w_px, h_px = native
                    caption = _find_caption_for_rect(union_rect, text_lines, next_lines, ph)
                    page_candidates.append(
                        ExtractedFigure(
                            tema_id=tema_id,
                            page_num=page_num,
                            fig_idx=0,
                            bbox=(union_rect.x0, union_rect.y0, union_rect.x1, union_rect.y1),
                            kind=kind,
                            ext=out_ext,
                            mime_type=mime,
                            width_px=w_px,
                            height_px=h_px,
                            data=out_bytes,
                            sha256=hashlib.sha256(out_bytes).hexdigest(),
                            alt_text=caption,
                        )
                    )

            # 5) Diagramas puramente vectoriales anclados a pies `Figura N.` (ej. curvas de bomba T15 p27-28)
            existing_rects = [pymupdf.Rect(f.bbox) for f in page_candidates]
            vec_figs = _detect_caption_anchored_vector_diagrams(
                page, body_drawings, text_lines, existing_rects, consumed_drawing_idxs
            )
            for vrect, vcap in vec_figs:
                rendered = _render_clip_png_lossless(page, vrect, dpi=RENDER_DPI, pad_pt=5.0)
                if not rendered:
                    continue
                png_bytes, w_px, h_px = rendered
                page_candidates.append(
                    ExtractedFigure(
                        tema_id=tema_id,
                        page_num=page_num,
                        fig_idx=0,
                        bbox=(vrect.x0, vrect.y0, vrect.x1, vrect.y1),
                        kind="vector_png",
                        ext="png",
                        mime_type="image/png",
                        width_px=w_px,
                        height_px=h_px,
                        data=png_bytes,
                        sha256=hashlib.sha256(png_bytes).hexdigest(),
                        alt_text=vcap,
                    )
                )

            # Deduplicar candidatos contenidos (>= 65% área) dentro de un candidato mayor en la misma página
            deduped: list[ExtractedFigure] = []
            for i, cand in enumerate(page_candidates):
                rc = pymupdf.Rect(cand.bbox)
                area_c = max(1.0, rc.get_area())
                is_contained = False
                for j, other in enumerate(page_candidates):
                    if i == j:
                        continue
                    ro = pymupdf.Rect(other.bbox)
                    if ro.get_area() <= area_c:
                        continue
                    inter = rc & ro
                    if not inter.is_empty and (inter.get_area() / area_c) >= 0.65:
                        is_contained = True
                        break
                if not is_contained:
                    deduped.append(cand)

            # Ordenar figuras de la página de arriba abajo, izquierda a derecha, y numerar 1..K
            deduped.sort(key=lambda f: (round(f.bbox[1], 1), round(f.bbox[0], 1)))
            for idx, fig in enumerate(deduped, start=1):
                fig.fig_idx = idx
                result.figures.append(fig)

    finally:
        doc.close()

    return result
