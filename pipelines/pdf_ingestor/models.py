"""Modelos de datos para la ingesta de los PDFs oficiales de BCM-OS."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


@dataclass
class PageLine:
    """Línea de texto extraída con metadatos tipográficos y espaciales."""

    page_num: int  # 1-indexed
    y0: float
    x0: float
    y1: float
    x1: float
    text: str
    font_size: float
    font_name: str
    is_bold: bool
    is_italic: bool
    color: int
    spans: list[tuple[str, str, float, bool, bool, int]] = field(default_factory=list)


@dataclass
class EpigrafeRecord:
    """Registro listo para upsert en la tabla `epigrafes` de Supabase."""

    tema_id: int
    orden: int
    codigo_jerarquico: str
    titulo: str
    contenido_md: str
    pagina_pdf: int
    correccion_oficial: Optional[str] = None

    def to_supabase_dict(self, updated_at: str) -> dict:
        """Devuelve el payload idempotente sin sobrescribir notas ni embeddings."""
        return {
            "tema_id": self.tema_id,
            "orden": self.orden,
            "codigo_jerarquico": self.codigo_jerarquico,
            "titulo": self.titulo,
            "contenido_md": self.contenido_md,
            "pagina_pdf": self.pagina_pdf,
            "correccion_oficial": self.correccion_oficial,
            "updated_at": updated_at,
        }


@dataclass
class TemaStructureRef:
    """Referencia de estructura extraída de `00. Introducción y epígrafes.pdf`."""

    tema_id: int
    raw_description: str
    expected_codes: list[str] = field(default_factory=list)
    expected_legal_refs: list[str] = field(default_factory=list)
    expected_topic_titles: list[str] = field(default_factory=list)


@dataclass
class CorrectionEntry:
    """Errata o actualización oficial extraída de `00. Correcciones 2026.pdf`."""

    tema_id: int
    tema_titulo: str
    codigo_objetivo: Optional[str]  # ej. '1.3.2' o None si aplica a todo el tema/norma
    texto: str
    norm_keywords: list[str] = field(default_factory=list)


@dataclass
class ValidationReport:
    """Resultado de validar los epígrafes extraídos contra `00. Introducción y epígrafes.pdf`."""

    tema_id: int
    mode: str  # 'numbered', 'legal', 'fallback'
    has_reference: bool
    expected_codes_total: int = 0
    expected_codes_matched: list[str] = field(default_factory=list)
    expected_codes_missing: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def is_valid(self) -> bool:
        return len(self.expected_codes_missing) == 0 and len(self.warnings) == 0


@dataclass
class TemaParseResult:
    """Resultado completo del parseo de un PDF de tema."""

    tema_id: int
    pdf_path: str
    total_pages: int
    epigrafes: list[EpigrafeRecord]
    validation: ValidationReport
    matched_corrections: list[tuple[str, str]] = field(default_factory=list)  # (codigo, texto)
