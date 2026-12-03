"""Modelos de datos para la extracción y sincronización de figuras de los PDFs oficiales."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


@dataclass
class EpigrafeTarget:
    """Representación ligera de un epígrafe existente en Supabase."""

    id: str
    tema_id: int
    orden: int
    codigo_jerarquico: str
    titulo: str
    pagina_pdf: int
    contenido_md: str


@dataclass
class ExtractedFigure:
    """Figura, fotografía, señal, diagrama o tabla visual extraída de un PDF sin pérdida."""

    tema_id: int
    page_num: int  # 1-indexed
    fig_idx: int  # 1-indexed dentro de la página (orden top-to-bottom, left-to-right)
    bbox: tuple[float, float, float, float]  # (x0, y0, x1, y1) en puntos PDF
    kind: str  # 'raster_jpg', 'raster_png', 'composite_png', 'vector_png', 'visual_table_png'
    ext: str  # 'jpg' o 'png'
    mime_type: str  # 'image/jpeg' o 'image/png'
    width_px: int
    height_px: int
    data: bytes = field(repr=False)
    sha256: str = ""
    alt_text: str = ""
    epigrafe_id: Optional[str] = None
    epigrafe_codigo: Optional[str] = None
    public_url: Optional[str] = None

    @property
    def storage_path(self) -> str:
        return f"tema-{self.tema_id:02d}/p{self.page_num:02d}_fig{self.fig_idx:02d}.{self.ext}"

    @property
    def size_bytes(self) -> int:
        return len(self.data)


@dataclass
class TemaAssetsResult:
    """Resumen de extracción y/o sincronización para un tema completo."""

    tema_id: int
    pdf_name: str
    total_pages: int
    figures: list[ExtractedFigure] = field(default_factory=list)
    filtered_repeated_hashes: int = 0
    filtered_noise_instances: int = 0
    epigrafes_updated: int = 0
    uploaded_count: int = 0

    @property
    def total_bytes(self) -> int:
        return sum(f.size_bytes for f in self.figures)

    @property
    def by_kind(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for f in self.figures:
            counts[f.kind] = counts.get(f.kind, 0) + 1
        return counts
