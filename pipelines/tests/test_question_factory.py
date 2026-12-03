"""Pruebas unitarias para `pipelines/question_factory`."""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from pipelines.question_factory.generate import (
    DEFAULT_GEMINI_CASCADE,
    GeminiQuestionGenerator,
    resolve_gemini_cascade,
)
from pipelines.question_factory.models import (
    EpigrafeRecord,
    compute_flashcard_uuid,
)
from pipelines.question_factory.validator import (
    EpigrafeCatalog,
    compute_hash_dedup,
    validate_batch,
    validate_flashcard,
    validate_pregunta,
    verify_cita_literal,
)

SAMPLE_EPIGRAFE = EpigrafeRecord(
    id="c912c5c6-921f-462c-8469-79506dca1764",
    tema_id=4,
    orden=1,
    codigo_jerarquico="0",
    titulo="TÍTULO PRELIMINAR. Disposiciones generales",
    contenido_md=(
        "### Artículo 5. Acción pública y colaboración ciudadana.\n"
        "1. Los ciudadanos deberán colaborar con los servicios de prevención y extinción de incendios "
        "y salvamentos, salvo causa justificada.\n"
        "2. El plazo máximo para resolver y notificar será de 3 meses contados desde la solicitud."
    ),
    correccion_oficial="Nota oficial: donde dice 3 meses se entenderá días hábiles en trámites urgentes.",
)


class ValidatorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.catalog = EpigrafeCatalog([SAMPLE_EPIGRAFE])

    def test_hash_dedup_normalizes_accents_case_and_spaces(self) -> None:
        h1 = compute_hash_dedup("¿Cuál es el PLAZO   máximo de resolución?")
        h2 = compute_hash_dedup("¿cual es el plazo maximo de resolucion? ")
        self.assertEqual(h1, h2)
        self.assertEqual(len(h1), 64)

    def test_verify_cita_literal_accepts_verbatim_and_correccion(self) -> None:
        res_md = verify_cita_literal(
            "Los ciudadanos deberán colaborar con los servicios de prevención y extinción de incendios",
            SAMPLE_EPIGRAFE,
            strict_literal=True,
        )
        self.assertTrue(res_md.verified)
        self.assertEqual(res_md.score, 1.0)
        self.assertEqual(res_md.source_field, "contenido_md")

        res_corr = verify_cita_literal(
            "donde dice 3 meses se entenderá días hábiles en trámites urgentes",
            SAMPLE_EPIGRAFE,
            strict_literal=True,
        )
        self.assertTrue(res_corr.verified)
        self.assertEqual(res_corr.source_field, "correccion_oficial")

    def test_verify_cita_literal_rejects_hallucinated_modal_or_number(self) -> None:
        # Cambiar "deberán" por "podrán" debe fallar incluso en modo no estricto
        res_modal = verify_cita_literal(
            "Los ciudadanos podrán colaborar con los servicios de prevención y extinción de incendios",
            SAMPLE_EPIGRAFE,
            strict_literal=False,
        )
        self.assertFalse(res_modal.verified)

        # Cambiar "3 meses" por "6 meses" debe fallar incluso en ventana larga
        res_num = verify_cita_literal(
            "El plazo máximo para resolver y notificar será de 6 meses contados desde la solicitud.",
            SAMPLE_EPIGRAFE,
            strict_literal=False,
        )
        self.assertFalse(res_num.verified)

    def test_validate_pregunta_enforces_db_constraints_and_distinct_options(self) -> None:
        valid_raw = {
            "tema_id": 4,
            "epigrafe_id": SAMPLE_EPIGRAFE.id,
            "enunciado": "Según el artículo 5, ¿qué deber tienen los ciudadanos respecto a los servicios de prevención?",
            "opcion_a": "Podrán colaborar voluntariamente cuando lo estimen oportuno.",
            "opcion_b": "Deberán colaborar con dichos servicios, salvo causa justificada.",
            "opcion_c": "Deberán colaborar en todo caso, sin que quepa excepción alguna.",
            "opcion_d": "Solo deberán colaborar previo requerimiento escrito del Alcalde.",
            "correcta": "B",
            "explicacion": "El art. 5.1 impone deber jurídico ('deberán'), pero admite excepción expresa ('salvo causa justificada').",
            "cita_literal": "Los ciudadanos deberán colaborar con los servicios de prevención y extinción de incendios y salvamentos, salvo causa justificada.",
            "origen": "ia_trampa",
            "es_trampa_literal": True,
            "dificultad": 4,
        }
        validated, errs = validate_pregunta(valid_raw, self.catalog, strict_literal=True)
        self.assertEqual(errs, [])
        self.assertIsNotNone(validated)

        # Opciones duplicadas o con prefijo "A)" deben rechazarse
        dup_opts = {**valid_raw, "opcion_c": valid_raw["opcion_b"]}
        _, errs_dup = validate_pregunta(dup_opts, self.catalog)
        self.assertTrue(any("distintas" in e for e in errs_dup))

        prefixed = {**valid_raw, "opcion_a": "A) Podrán colaborar voluntariamente."}
        _, errs_pref = validate_pregunta(prefixed, self.catalog)
        self.assertTrue(any("prefijo" in e for e in errs_pref))

    def test_validate_flashcard_checks_cloze_and_atomicity(self) -> None:
        valid_card = {
            "tema_id": 4,
            "epigrafe_id": SAMPLE_EPIGRAFE.id,
            "anverso": "El plazo máximo para resolver y notificar es de {{c1::3 meses::plazo}}.",
            "reverso": "3 meses contados desde la solicitud.",
            "cita_literal": "El plazo máximo para resolver y notificar será de 3 meses contados desde la solicitud.",
        }
        card, errs = validate_flashcard(valid_card, self.catalog, strict_literal=True)
        self.assertEqual(errs, [])
        self.assertIsNotNone(card)
        self.assertEqual(card.id, compute_flashcard_uuid(valid_card["anverso"], valid_card["reverso"]))

        # Cloze con ':' dentro de la respuesta rompe CLOZE_REGEX del frontend y debe rechazarse
        broken_cloze = {
            **valid_card,
            "anverso": "Regla {{c1::Art. 5: colaboración}} obligatoria.",
        }
        _, errs_broken = validate_flashcard(broken_cloze, self.catalog)
        self.assertTrue(len(errs_broken) > 0)

    def test_validate_batch_detects_in_batch_duplicates(self) -> None:
        q = {
            "tema_id": 4,
            "epigrafe_id": SAMPLE_EPIGRAFE.id,
            "enunciado": "¿Cuál es el plazo máximo para resolver y notificar según el artículo 5?",
            "opcion_a": "1 mes desde la solicitud.",
            "opcion_b": "3 meses contados desde la solicitud.",
            "opcion_c": "6 meses contados desde la solicitud.",
            "opcion_d": "3 meses contados desde el acuerdo de incoación.",
            "correcta": "B",
            "explicacion": "El plazo máximo literal es de 3 meses contados desde la solicitud.",
            "cita_literal": "El plazo máximo para resolver y notificar será de 3 meses contados desde la solicitud.",
            "origen": "ia_trampa",
            "es_trampa_literal": True,
            "dificultad": 3,
        }
        report = validate_batch([q, q], [], [SAMPLE_EPIGRAFE], strict_literal=True)
        self.assertEqual(len(report.valid_preguntas), 1)
        self.assertEqual(len(report.issues), 1)
        self.assertIn("duplicado", report.issues[0].errors[0])


class GeminiCascadeTests(unittest.TestCase):
    def test_default_cascade_order(self) -> None:
        self.assertEqual(resolve_gemini_cascade(""), DEFAULT_GEMINI_CASCADE)
        self.assertEqual(DEFAULT_GEMINI_CASCADE, ("gemini-4-hydrogen", "gemini-3.8-flash"))

    def test_cascade_falls_back_on_503_to_gemini_3_8_flash(self) -> None:
        fake_client = MagicMock()
        err_503 = RuntimeError("503 UNAVAILABLE: model overloaded")
        ok_resp = SimpleNamespace(
            text='{"preguntas": [], "flashcards": []}'
        )
        fake_client.models.generate_content.side_effect = [err_503, ok_resp]

        with patch("google.genai.Client", return_value=fake_client):
            gen = GeminiQuestionGenerator(api_key="fake-key")
            pregs, cards, used = gen.generate_for_epigrafe(SAMPLE_EPIGRAFE, 1, 1)

        self.assertEqual(used, "gemini-3.8-flash")
        self.assertEqual(pregs, [])
        self.assertEqual(cards, [])


if __name__ == "__main__":
    unittest.main()
