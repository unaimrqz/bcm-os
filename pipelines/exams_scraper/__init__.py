"""Scraper e ingestor autónomo de exámenes oficiales CBCM (2018–2026)."""

from .models import (
    DiscoveredPdf,
    EpigrafeIndexEntry,
    ExamBundle,
    MappingResult,
    ParsedQuestion,
    PlantillaEntry,
    PreguntaRecord,
    compute_enunciado_hash,
)

__all__ = [
    "DiscoveredPdf",
    "EpigrafeIndexEntry",
    "ExamBundle",
    "MappingResult",
    "ParsedQuestion",
    "PlantillaEntry",
    "PreguntaRecord",
    "compute_enunciado_hash",
]
