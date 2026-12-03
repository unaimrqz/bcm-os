"""Modelos de dominio para `pipelines/question_factory` alineados 1:1 con `docs/DATABASE.sql`."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal, Optional

OpcionLetra = Literal["A", "B", "C", "D"]
PreguntaOrigen = Literal["oficial_tribunal", "ia_trampa", "radar_academia", "propia"]
PreguntaEstado = Literal["activa", "borrador", "anulada"]
FsrsCardTipo = Literal["pregunta", "flashcard_cloze"]

VALID_CORRECTA: tuple[OpcionLetra, ...] = ("A", "B", "C", "D")
VALID_ORIGEN: tuple[PreguntaOrigen, ...] = (
    "oficial_tribunal",
    "ia_trampa",
    "radar_academia",
    "propia",
)
VALID_ESTADO: tuple[PreguntaEstado, ...] = ("activa", "borrador", "anulada")
VALID_FSRS_TIPO: tuple[FsrsCardTipo, ...] = ("pregunta", "flashcard_cloze")

# Namespace UUID v5 determinista para garantizar idempotencia en `fsrs_cards` (tipo = 'flashcard_cloze')
FSRS_CLOZE_NAMESPACE = uuid.UUID("7b8c9d0e-1f2a-3b4c-5d6e-7f8091a2b3c4")


def normalize_flashcard_key(anverso: str, reverso: str) -> str:
    """Clave canónica compatible con `normalizeFlashcardKey` en `web/src/features/fsrs/api.ts`."""
    front = re.sub(r"\s+", " ", anverso.strip().lower())
    back = re.sub(r"\s+", " ", reverso.strip().lower())
    return f"{front}|||{back}"


def compute_flashcard_uuid(anverso: str, reverso: str) -> str:
    """Genera un UUIDv5 determinista a partir del par `(anverso, reverso)` normalizado."""
    return str(uuid.uuid5(FSRS_CLOZE_NAMESPACE, normalize_flashcard_key(anverso, reverso)))


@dataclass(frozen=True)
class EpigrafeRecord:
    """Epígrafe oficial leído desde la tabla `epigrafes` de Supabase."""

    id: str
    tema_id: int
    orden: int
    codigo_jerarquico: str
    titulo: str
    contenido_md: str
    pagina_pdf: Optional[int] = None
    correccion_oficial: Optional[str] = None

    @property
    def has_content(self) -> bool:
        return bool((self.contenido_md and self.contenido_md.strip()) or (self.correccion_oficial and self.correccion_oficial.strip()))

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> EpigrafeRecord:
        return cls(
            id=str(row["id"]).strip(),
            tema_id=int(row["tema_id"]),
            orden=int(row.get("orden") or 0),
            codigo_jerarquico=str(row.get("codigo_jerarquico") or "").strip(),
            titulo=str(row.get("titulo") or "").strip(),
            contenido_md=str(row.get("contenido_md") or ""),
            pagina_pdf=int(row["pagina_pdf"]) if row.get("pagina_pdf") is not None else None,
            correccion_oficial=(
                str(row["correccion_oficial"]).strip()
                if row.get("correccion_oficial")
                else None
            ),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "tema_id": self.tema_id,
            "orden": self.orden,
            "codigo_jerarquico": self.codigo_jerarquico,
            "titulo": self.titulo,
            "contenido_md": self.contenido_md,
            "pagina_pdf": self.pagina_pdf,
            "correccion_oficial": self.correccion_oficial,
        }


@dataclass(frozen=True)
class ValidatedPregunta:
    """Pregunta validada lista para `upsert` idempotente en `preguntas` (`on_conflict='hash_dedup'`)."""

    tema_id: int
    epigrafe_id: str
    enunciado: str
    opcion_a: str
    opcion_b: str
    opcion_c: str
    opcion_d: str
    correcta: OpcionLetra
    explicacion: str
    cita_literal: str
    origen: PreguntaOrigen
    es_trampa_literal: bool
    dificultad: int
    estado: PreguntaEstado
    hash_dedup: str
    literal_score: float = 1.0
    literal_source: str = "contenido_md"

    def to_supabase_dict(self) -> dict[str, Any]:
        return {
            "tema_id": self.tema_id,
            "epigrafe_id": self.epigrafe_id,
            "enunciado": self.enunciado,
            "opcion_a": self.opcion_a,
            "opcion_b": self.opcion_b,
            "opcion_c": self.opcion_c,
            "opcion_d": self.opcion_d,
            "correcta": self.correcta,
            "explicacion": self.explicacion,
            "cita_literal": self.cita_literal,
            "origen": self.origen,
            "es_trampa_literal": self.es_trampa_literal,
            "dificultad": self.dificultad,
            "estado": self.estado,
            "hash_dedup": self.hash_dedup,
        }

    def to_json_dict(self) -> dict[str, Any]:
        return self.to_supabase_dict()


@dataclass(frozen=True)
class ValidatedFlashcard:
    """Flashcard cloze atómica validada lista para `upsert` idempotente en `fsrs_cards`."""

    id: str
    tema_id: int
    epigrafe_id: str
    anverso: str
    reverso: str
    cita_literal: Optional[str] = None
    literal_score: float = 1.0

    def to_supabase_dict(self, now_iso: str) -> dict[str, Any]:
        """Payload 1:1 con `fsrs_cards` (`createEmptyCard` inicial de `ts-fsrs`)."""
        return {
            "id": self.id,
            "tipo": "flashcard_cloze",
            "pregunta_id": None,
            "epigrafe_id": self.epigrafe_id,
            "anverso": self.anverso,
            "reverso": self.reverso,
            "due": now_iso,
            "stability": 0.0,
            "difficulty": 0.0,
            "elapsed_days": 0,
            "scheduled_days": 0,
            "reps": 0,
            "lapses": 0,
            "state": 0,
            "last_review": None,
        }

    def to_json_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "tema_id": self.tema_id,
            "epigrafe_id": self.epigrafe_id,
            "anverso": self.anverso,
            "reverso": self.reverso,
        }
        if self.cita_literal:
            payload["cita_literal"] = self.cita_literal
        return payload


@dataclass
class ValidationIssue:
    """Error detectado al validar una pregunta o flashcard."""

    item_kind: Literal["pregunta", "flashcard"]
    index: int
    errors: list[str] = field(default_factory=list)
    preview: str = ""

    def format_line(self) -> str:
        joined = "; ".join(self.errors)
        prefix = f"[{self.item_kind.upper()} #{self.index}]"
        if self.preview:
            return f"{prefix} ({self.preview}): {joined}"
        return f"{prefix}: {joined}"


@dataclass
class BatchValidationReport:
    """Resultado consolidado de validar un lote de preguntas y flashcards."""

    valid_preguntas: list[ValidatedPregunta] = field(default_factory=list)
    valid_flashcards: list[ValidatedFlashcard] = field(default_factory=list)
    issues: list[ValidationIssue] = field(default_factory=list)

    @property
    def is_clean(self) -> bool:
        return len(self.issues) == 0
