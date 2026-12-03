"""Fábrica verificada de preguntas tipo Tribunal CAM y flashcards atómicas FSRS (`question_factory`)."""

from .models import (
    BatchValidationReport,
    EpigrafeRecord,
    ValidatedFlashcard,
    ValidatedPregunta,
    ValidationIssue,
    compute_flashcard_uuid,
    normalize_flashcard_key,
)
from .supabase_io import (
    create_supabase_client,
    fetch_epigrafes,
    parse_temas_arg,
    upsert_flashcards_cloze,
    upsert_preguntas,
)
from .validator import (
    EpigrafeCatalog,
    LiteralMatchResult,
    compute_hash_dedup,
    normalize_for_literal_match,
    validate_batch,
    validate_flashcard,
    validate_pregunta,
    verify_cita_literal,
)

__all__ = [
    "BatchValidationReport",
    "EpigrafeCatalog",
    "EpigrafeRecord",
    "LiteralMatchResult",
    "ValidatedFlashcard",
    "ValidatedPregunta",
    "ValidationIssue",
    "compute_flashcard_uuid",
    "compute_hash_dedup",
    "create_supabase_client",
    "fetch_epigrafes",
    "normalize_flashcard_key",
    "normalize_for_literal_match",
    "parse_temas_arg",
    "upsert_flashcards_cloze",
    "upsert_preguntas",
    "validate_batch",
    "validate_flashcard",
    "validate_pregunta",
    "verify_cita_literal",
]
