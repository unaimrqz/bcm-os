"""Modelos de datos y utilidades de deduplicación para `pipelines/exams_scraper/`.

Alineado 1:1 con la tabla `preguntas` de `docs/DATABASE.sql`:
- `origen` respeta estrictamente el CHECK constraint (`'oficial_tribunal'`).
- El año y la convocatoria (`oficial_YYYY`, Orden, nº de pregunta, plantilla definitiva/provisional
  y estado de reserva activada) se preservan estructuradamente en `explicacion`.
- `hash_dedup` usa exactamente la misma normalización Unicode + SHA-256 que `web/src/features/tests/scoring.ts`.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Optional

PdfKind = Literal[
    "cuestionario",
    "plantilla_definitiva",
    "plantilla_provisional",
    "comunicacion",
]
CallType = Literal["ordinario", "extraordinario"]
AnswerLetter = Literal["A", "B", "C", "D"]

VALID_ORIGEN_OFICIAL = "oficial_tribunal"

# Catálogo oficial de los 35 temas CBCM (espejo de `docs/DATABASE.sql`)
TEMAS_CATALOG: dict[int, str] = {
    1: "La Función Pública",
    2: "Igualdad",
    3: "PRL y EPI",
    4: "Decreto Legislativo 1/2006 (Servicios de Prevención y Extinción)",
    5: "Sistema Nacional de Protección Civil (SNPC)",
    6: "PLATERCAM",
    7: "CTE DB-SI (Seguridad en caso de incendio)",
    8: "Territorio y Red de infraestructuras de la CM",
    9: "Organización del CBCM",
    10: "Mecánica básica",
    11: "Comunicaciones",
    12: "Soporte Vital Básico I",
    13: "Soporte Vital Básico II",
    14: "Psicología para intervinientes",
    15: "Hidráulica",
    16: "Naturaleza del fuego, métodos de extinción y agentes extintores",
    17: "Incendios en la edificación I",
    18: "Incendios en la edificación II",
    19: "Incendios de Vegetación I",
    20: "Incendios de Vegetación II",
    21: "RBQ I",
    22: "RBQ II",
    23: "Construcción I",
    24: "Construcción II",
    25: "Rescate en Accidentes de Tráfico I (RAT I)",
    26: "Rescate en Accidentes de Tráfico II (RAT II)",
    27: "Trabajos verticales",
    28: "Riesgo Eléctrico",
    29: "Suministros de gas",
    30: "Intervenciones con abejas",
    31: "Ascensores y aperturas forzosas",
    32: "Apeos de arbolado",
    33: "Actuación en Conductas Autolíticas",
    34: "Rescate acuático",
    35: "Conducción segura en emergencias",
}

TRAMPA_LITERAL_RE = re.compile(
    r"\b(?:"
    r"no\s+es\s+correct[ao]|"
    r"no\s+corresponde|"
    r"no\s+est[aá]\s+(?:inclu|recog|previst|contempl)|"
    r"no\s+ser[aá]|"
    r"no\s+podr[aá]|"
    r"no\s+se\s+(?:considera|aplica|encuentra|incluye)|"
    r"incorrect[ao]|"
    r"fals[ao]|"
    r"excepto|"
    r"salvo|"
    r"se[ñn]ale\s+la\s+(?:respuesta\s+)?(?:incorrecta|falsa)|"
    r"indique\s+la\s+(?:opci[oó]n\s+|afirmaci[oó]n\s+)?(?:incorrecta|falsa)|"
    r"cu[aá]l\s+de\s+las\s+siguientes\s+[^\n?]{0,60}\bno\b|"
    r"plazo\s+(?:m[aá]ximo|m[ií]nimo|de\s+\d+)|"
    r"d[ií]as\s+(?:h[aá]biles|naturales)|"
    r"meses|a[ñn]os|"
    r"porcentaje|\d+\s*%|"
    r"deber[aá]\s+o\s+podr[aá]"
    r")\b",
    re.IGNORECASE,
)


def strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def compute_enunciado_hash(enunciado: str) -> str:
    """Calcula SHA-256 del enunciado normalizado (idéntico a `computeEnunciadoHash` en la WebApp)."""
    normalized = strip_accents(enunciado)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def detect_trampa_literal(enunciado: str) -> bool:
    """Detecta si el enunciado ataca excepciones, negaciones, plazos o cifras literales."""
    return bool(TRAMPA_LITERAL_RE.search(enunciado))


@dataclass(slots=True)
class DiscoveredPdf:
    """Documento PDF oficial descubierto en web o en directorio local."""

    kind: PdfKind
    orden: str  # ej. '877/2026', '2780/2023', '122/2022', '1515/2019', '1640/2018'
    year: int  # Año de realización del examen o convocatoria (2018..2026)
    call_type: CallType = "ordinario"
    label: str = ""
    url: Optional[str] = None
    source_page: Optional[str] = None
    local_path: Optional[Path] = None
    sha256: Optional[str] = None
    is_local_only: bool = False


@dataclass(slots=True)
class ExamBundle:
    """Emparejamiento de un cuestionario oficial de temario con su mejor plantilla disponible."""

    bundle_id: str  # ej. '2025_2780-2023_ordinario'
    orden: str
    year: int
    call_type: CallType
    cuestionario: DiscoveredPdf
    plantilla: Optional[DiscoveredPdf] = None
    plantilla_provisional: Optional[DiscoveredPdf] = None

    @property
    def has_definitive_plantilla(self) -> bool:
        return (
            self.plantilla is not None
            and self.plantilla.kind == "plantilla_definitiva"
        )

    @property
    def active_plantilla(self) -> Optional[DiscoveredPdf]:
        return self.plantilla or self.plantilla_provisional

    @property
    def etiqueta_origen_anio(self) -> str:
        return f"oficial_{self.year}"


@dataclass(slots=True)
class ParsedQuestion:
    """Pregunta extraída de un PDF de cuestionario oficial antes de cruzar con plantilla."""

    numero: int
    enunciado: str
    opcion_a: str
    opcion_b: str
    opcion_c: str
    opcion_d: str
    es_reserva: bool = False
    page_num: int = 1


@dataclass(slots=True)
class PlantillaEntry:
    """Entrada individual de una plantilla correctora oficial."""

    numero: int
    respuesta: str  # 'A', 'B', 'C', 'D' o 'ANULADA'
    es_reserva: bool = False

    @property
    def is_annulled(self) -> bool:
        return self.respuesta.upper() == "ANULADA"


@dataclass(slots=True)
class PlantillaParseResult:
    """Resultado completo del parseo de una plantilla correctora."""

    entries: dict[int, PlantillaEntry] = field(default_factory=dict)
    es_definitiva: bool = False
    page_num: int = 1
    header_text: str = ""


@dataclass(slots=True)
class EpigrafeIndexEntry:
    """Entrada de `epigrafes` cargada desde Supabase para mapeo temático y extracción de citas."""

    id: str
    tema_id: int
    codigo_jerarquico: str
    titulo: str
    contenido_md: str
    tema_titulo: str = ""
    parent_titles: str = ""


@dataclass(slots=True)
class MappingResult:
    """Resultado de mapear una pregunta oficial contra el catálogo de `temas` y `epigrafes`."""

    tema_id: int
    epigrafe_id: Optional[str] = None
    epigrafe_codigo: Optional[str] = None
    epigrafe_titulo: Optional[str] = None
    cita_literal: Optional[str] = None
    score: float = 0.0
    confidence: Literal["high", "medium", "low"] = "low"


@dataclass(slots=True)
class PreguntaRecord:
    """Registro listo para upsert idempotente en `preguntas` (esquema `docs/DATABASE.sql`)."""

    tema_id: int
    enunciado: str
    opcion_a: str
    opcion_b: str
    opcion_c: str
    opcion_d: str
    correcta: AnswerLetter
    explicacion: str
    hash_dedup: str
    epigrafe_id: Optional[str] = None
    cita_literal: Optional[str] = None
    origen: str = VALID_ORIGEN_OFICIAL
    es_trampa_literal: bool = False
    dificultad: int = 3
    estado: str = "activa"
    # Metadatos auxiliares (NO se envían como columnas inexistentes a Supabase)
    meta_year: Optional[int] = None
    meta_orden: Optional[str] = None
    meta_numero: Optional[int] = None
    meta_es_reserva_activada: bool = False
    meta_plantilla_definitiva: bool = False
    meta_score: float = 0.0

    def to_supabase_dict(self) -> dict[str, Any]:
        """Serializa estrictamente a las columnas reales de `preguntas` en `docs/DATABASE.sql`."""
        tema = min(35, max(1, int(self.tema_id)))
        correcta = self.correcta.upper()
        if correcta not in ("A", "B", "C", "D"):
            raise ValueError(f"Letra correcta inválida: {self.correcta!r}")

        return {
            "tema_id": tema,
            "epigrafe_id": self.epigrafe_id,
            "enunciado": self.enunciado.strip(),
            "opcion_a": self.opcion_a.strip(),
            "opcion_b": self.opcion_b.strip(),
            "opcion_c": self.opcion_c.strip(),
            "opcion_d": self.opcion_d.strip(),
            "correcta": correcta,
            "explicacion": self.explicacion.strip(),
            "cita_literal": self.cita_literal.strip() if self.cita_literal else None,
            "origen": VALID_ORIGEN_OFICIAL,
            "es_trampa_literal": bool(self.es_trampa_literal),
            "dificultad": min(5, max(1, int(self.dificultad))),
            "estado": "activa",
            "hash_dedup": self.hash_dedup,
        }
