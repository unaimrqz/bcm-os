"""Modelos y constantes del Radar de Convocatorias y Academias.

Alineado 1:1 con las tablas `radar_fuentes` y `radar_items` de `docs/DATABASE.sql`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Optional

RadarFuenteTipo = Literal["web_oficial", "bocm", "youtube_channel"]
RadarItemCategoria = Literal[
    "alerta_convocatoria",
    "pregunta_extraida",
    "tecnica_mnemotecnia",
    "reforma_normativa",
    "idea_ux_plataforma",
]
RadarItemStatus = Literal["pending", "approved", "archived"]
SourceOrigin = Literal["oficial", "academia"]

VALID_FUENTE_TIPOS: tuple[str, ...] = ("web_oficial", "bocm", "youtube_channel")

VALID_CATEGORIAS: tuple[str, ...] = (
    "alerta_convocatoria",
    "pregunta_extraida",
    "tecnica_mnemotecnia",
    "reforma_normativa",
    "idea_ux_plataforma",
)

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


@dataclass(slots=True)
class RadarSource:
    """Registro correspondiente a una fila de `radar_fuentes`."""

    nombre: str
    tipo: RadarFuenteTipo
    url_o_channel_id: str
    activo: bool = True
    id: Optional[str] = None
    ultimo_hash_o_id: Optional[str] = None
    ultima_revision: Optional[str] = None

    @property
    def is_official(self) -> bool:
        return self.tipo in ("web_oficial", "bocm")

    @property
    def default_prioridad(self) -> int:
        return 1 if self.is_official else 2

    @property
    def origin(self) -> SourceOrigin:
        return "oficial" if self.is_official else "academia"

    def to_seed_dict(self) -> dict[str, Any]:
        """Diccionario idempotente para seed en `radar_fuentes` sin pisar estado."""
        return {
            "nombre": self.nombre,
            "tipo": self.tipo,
            "url_o_channel_id": self.url_o_channel_id,
            "activo": self.activo,
        }

    @classmethod
    def from_supabase_row(cls, row: dict[str, Any]) -> "RadarSource":
        return cls(
            id=row.get("id"),
            nombre=row["nombre"],
            tipo=row["tipo"],
            url_o_channel_id=row["url_o_channel_id"],
            activo=bool(row.get("activo", True)),
            ultimo_hash_o_id=row.get("ultimo_hash_o_id"),
            ultima_revision=row.get("ultima_revision"),
        )


@dataclass(slots=True)
class RawRadarCandidate:
    """Hallazgo en bruto detectado por un monitor antes de resumir y clasificar."""

    source: RadarSource
    external_id: str
    titulo: str
    url_origen: str
    raw_text: str
    published_at: Optional[str] = None
    default_categoria: RadarItemCategoria = "alerta_convocatoria"
    default_prioridad: int = 2
    extra_payload: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class MonitorResult:
    """Resultado estructurado de revisar una única fuente de `radar_fuentes`."""

    source: RadarSource
    ok: bool
    status_code: Optional[int] = None
    new_hash_or_id: Optional[str] = None
    changed: bool = False
    candidates: list[RawRadarCandidate] = field(default_factory=list)
    message: str = ""
    error: Optional[str] = None


@dataclass(slots=True)
class RadarItemRecord:
    """Registro listo para persistir en `radar_items` (`status = 'pending'`)."""

    external_id: str
    categoria: RadarItemCategoria
    titulo: str
    resumen_md: str
    fuente_id: Optional[str] = None
    url_origen: Optional[str] = None
    payload_json: dict[str, Any] = field(default_factory=dict)
    tema_sugerido_id: Optional[int] = None
    prioridad: int = 2
    status: RadarItemStatus = "pending"
    published_at: Optional[str] = None

    def to_supabase_dict(self) -> dict[str, Any]:
        """Serializa cumpliendo las restricciones CHECK y FK de `docs/DATABASE.sql`."""
        categoria = (
            self.categoria
            if self.categoria in VALID_CATEGORIAS
            else "alerta_convocatoria"
        )
        prioridad = min(3, max(1, int(self.prioridad)))
        tema_id = (
            self.tema_sugerido_id
            if isinstance(self.tema_sugerido_id, int)
            and 1 <= self.tema_sugerido_id <= 35
            else None
        )
        record: dict[str, Any] = {
            "external_id": self.external_id,
            "categoria": categoria,
            "titulo": self.titulo.strip()[:500],
            "url_origen": self.url_origen,
            "resumen_md": self.resumen_md.strip(),
            "payload_json": self.payload_json or {},
            "tema_sugerido_id": tema_id,
            "prioridad": prioridad,
            "status": "pending",
            "published_at": self.published_at,
        }
        if self.fuente_id:
            record["fuente_id"] = self.fuente_id
        return record
