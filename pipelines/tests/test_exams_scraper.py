"""Pruebas unitarias para `pipelines/exams_scraper/`.

Cubre:
1. Descubrimiento y clasificación de enlaces PDF oficiales (exclusión de psicotécnicos/admitidos,
   extracción correcta de Orden/año/llamamiento, priorización de plantilla definitiva sobre provisional).
2. Cruce cuestionario × plantilla: descarte de anuladas y activación exacta de preguntas de reserva.
3. Deduplicación SHA-256 compatible 1:1 con `web/src/features/tests/scoring.ts`.
4. Mapeo BM25 + anclas normativas/técnicas contra `epigrafes` y extracción de `cita_literal`.
5. Serialización estricta al esquema de `preguntas` en `docs/DATABASE.sql` (`origen = 'oficial_tribunal'`).
"""

from __future__ import annotations

import unittest
from pathlib import Path

from pipelines.exams_scraper.discovery import _classify_pdf_candidate, build_exam_bundles
from pipelines.exams_scraper.epigrafe_mapper import EpigrafeMapper
from pipelines.exams_scraper.models import (
    DiscoveredPdf,
    EpigrafeIndexEntry,
    ExamBundle,
    ParsedQuestion,
    PlantillaEntry,
    PlantillaParseResult,
    PreguntaRecord,
    VALID_ORIGEN_OFICIAL,
    compute_enunciado_hash,
    detect_trampa_literal,
)
from pipelines.exams_scraper.parser import cross_reference_exam


class ExamDiscoveryClassificationTests(unittest.TestCase):
    def test_classifies_official_cuestionarios_and_plantillas_and_excludes_noise(self) -> None:
        # Cuestionario temario 2025 (Orden 2780/2023)
        q25 = _classify_pdf_candidate(
            href="https://www.comunidad.madrid/docs/assets/2025/03/25/2780-2023_cuestionario_temario.pdf",
            label="cuestionario temario",
            context="PRIMER EJERCICIO",
            page_orden="2780/2023",
            page_year=2023,
        )
        self.assertIsNotNone(q25)
        assert q25 is not None
        self.assertEqual(q25.kind, "cuestionario")
        self.assertEqual(q25.orden, "2780/2023")
        self.assertEqual(q25.year, 2025)
        self.assertEqual(q25.call_type, "ordinario")

        # Plantilla definitiva 2025
        p25_def = _classify_pdf_candidate(
            href="https://www.comunidad.madrid/docs/assets/2025/06/24/2780-2023_aprobados_1er._ej_y_plantilla_definitiva_sin_firma.pdf",
            label="Comunicación del Tribunal: aprobados y plantilla definitiva",
            context="PRIMER EJERCICIO",
            page_orden="2780/2023",
            page_year=2023,
        )
        self.assertIsNotNone(p25_def)
        assert p25_def is not None
        self.assertEqual(p25_def.kind, "plantilla_definitiva")
        self.assertEqual(p25_def.orden, "2780/2023")

        # Sede CAM noviembre 2026 (Orden 877/2026)
        q26 = _classify_pdf_candidate(
            href="https://sede.comunidad.madrid/medias/segundocuestionarioprograma1erejboescoord877-2026pdf/download",
            label="Cuestionario sobre el programa de la oposición",
            context="17/11/2026 Primer ejercicio",
            page_orden="877/2026",
            page_year=2026,
        )
        self.assertIsNotNone(q26)
        assert q26 is not None
        self.assertEqual(q26.kind, "cuestionario")
        self.assertEqual(q26.orden, "877/2026")
        self.assertEqual(q26.year, 2026)

        # Psicotécnicos y admitidos deben excluirse
        self.assertIsNone(
            _classify_pdf_candidate(
                href="https://www.comunidad.madrid/docs/assets/2025/03/25/2780-2023_cuestionario_psicotecnico.pdf",
                label="Psicotécnico",
                context="PRIMER EJERCICIO",
                page_orden="2780/2023",
                page_year=2023,
            )
        )
        self.assertIsNone(
            _classify_pdf_candidate(
                href="https://www.comunidad.madrid/docs/assets/2025/03/04/2780-2023_admitidos_def_sin_firma.pdf",
                label="Admitidos definitivos",
                context="LISTADOS DEFINITIVOS",
                page_orden="2780/2023",
                page_year=2023,
            )
        )

    def test_bundles_prefer_definitive_plantilla_over_provisional(self) -> None:
        q = DiscoveredPdf(kind="cuestionario", orden="2780/2023", year=2025, call_type="ordinario", local_path=Path("q.pdf"))
        p_prov = DiscoveredPdf(kind="plantilla_provisional", orden="2780/2023", year=2025, call_type="ordinario", local_path=Path("prov.pdf"))
        p_def = DiscoveredPdf(kind="plantilla_definitiva", orden="2780/2023", year=2025, call_type="ordinario", local_path=Path("def.pdf"))

        bundles = build_exam_bundles([q, p_prov, p_def])
        self.assertEqual(len(bundles), 1)
        self.assertTrue(bundles[0].has_definitive_plantilla)
        self.assertEqual(bundles[0].active_plantilla, p_def)


class ExamCrossReferenceTests(unittest.TestCase):
    def test_discards_annulled_and_activates_exact_reserves_skipping_annulled_reserve(self) -> None:
        # 4 titulares (45..48) + 3 reservas (185..187)
        questions = [
            ParsedQuestion(45, "P45", "a", "b", "c", "d", es_reserva=False),
            ParsedQuestion(46, "P46", "a", "b", "c", "d", es_reserva=False),
            ParsedQuestion(47, "P47", "a", "b", "c", "d", es_reserva=False),
            ParsedQuestion(48, "P48", "a", "b", "c", "d", es_reserva=False),
            ParsedQuestion(185, "R185", "a", "b", "c", "d", es_reserva=True),
            ParsedQuestion(186, "R186", "a", "b", "c", "d", es_reserva=True),
            ParsedQuestion(187, "R187", "a", "b", "c", "d", es_reserva=True),
        ]
        # 46 anulada (1 titular anulada) y 185 reserva también anulada -> debe activar 186 y omitir 187
        plantilla = PlantillaParseResult(
            es_definitiva=True,
            entries={
                45: PlantillaEntry(45, "A", False),
                46: PlantillaEntry(46, "ANULADA", False),
                47: PlantillaEntry(47, "C", False),
                48: PlantillaEntry(48, "D", False),
                185: PlantillaEntry(185, "ANULADA", True),
                186: PlantillaEntry(186, "B", True),
                187: PlantillaEntry(187, "A", True),
            },
        )
        bundle = ExamBundle(
            bundle_id="2025_2780-2023_ordinario",
            orden="2780/2023",
            year=2025,
            call_type="ordinario",
            cuestionario=DiscoveredPdf(kind="cuestionario", orden="2780/2023", year=2025),
            plantilla=DiscoveredPdf(kind="plantilla_definitiva", orden="2780/2023", year=2025),
        )

        verified, stats = cross_reference_exam(questions, plantilla, bundle)
        nums = [v.question.numero for v in verified]
        self.assertEqual(nums, [45, 47, 48, 186])
        self.assertEqual(stats.annulled_titular, 1)
        self.assertEqual(stats.annulled_reserva, 1)
        self.assertEqual(stats.reserves_activated, 1)
        self.assertEqual(stats.reserves_unactivated_skipped, 1)
        self.assertTrue(verified[-1].es_reserva_activada)
        self.assertEqual(verified[-1].correcta, "B")


class EpigrafeMapperAndSchemaTests(unittest.TestCase):
    def test_maps_dl_1_2006_question_to_exact_epigrafe_and_verbatim_cita(self) -> None:
        epigrafes = [
            EpigrafeIndexEntry(
                id="ep-dl-35",
                tema_id=4,
                codigo_jerarquico="4.3",
                titulo="Financiación y contribuciones especiales",
                tema_titulo="Decreto Legislativo 1/2006",
                contenido_md=(
                    "Artículo 35. Base imponible. En los seguros combinados o multirriesgo, "
                    "cuando la entidad aseguradora no pueda diferenciar la prima correspondiente "
                    "a la cobertura de incendios, se considerará que corresponde a ésta el 50 % de la prima neta del seguro."
                ),
            ),
            EpigrafeIndexEntry(
                id="ep-hid-1",
                tema_id=15,
                codigo_jerarquico="15.2",
                titulo="Pérdidas de carga en mangueras",
                tema_titulo="Hidráulica",
                contenido_md=(
                    "La pérdida de carga en una manguera es proporcional a su longitud y al cuadrado del caudal circulante."
                ),
            ),
        ]
        mapper = EpigrafeMapper(epigrafes)
        q = ParsedQuestion(
            numero=50,
            enunciado=(
                "Según el artículo 35 del Decreto Legislativo 1/2006, de 28 de septiembre, "
                "¿qué porcentaje de la prima neta de un seguro combinado o multirriesgo se considera "
                "correspondiente a la cobertura de incendios cuando la entidad aseguradora no puede diferenciarla?"
            ),
            opcion_a="En el 25 % de la prima neta del seguro.",
            opcion_b="En el 90 % de la prima neta del seguro.",
            opcion_c="En el 50 % de la prima neta del seguro.",
            opcion_d="En el 5 % de la prima neta del seguro.",
        )

        res = mapper.map_question(q, "C")
        self.assertEqual(res.tema_id, 4)
        self.assertEqual(res.epigrafe_id, "ep-dl-35")
        self.assertIsNotNone(res.cita_literal)
        assert res.cita_literal is not None
        self.assertIn("50 %", res.cita_literal)

    def test_hash_dedup_normalization_and_schema_compliance(self) -> None:
        h1 = compute_enunciado_hash("¿Qué  porcentaje   de la PRIMA neta?")
        h2 = compute_enunciado_hash("¿que porcentaje de la prima neta?")
        self.assertEqual(h1, h2)
        self.assertEqual(len(h1), 64)

        self.assertTrue(detect_trampa_literal("Indique cuál de las siguientes afirmaciones NO es correcta:"))
        self.assertFalse(detect_trampa_literal("¿Qué es un espumógeno?"))

        rec = PreguntaRecord(
            tema_id=4,
            epigrafe_id="ep-dl-35",
            enunciado="Enunciado de prueba",
            opcion_a="A",
            opcion_b="B",
            opcion_c="C",
            opcion_d="D",
            correcta="C",
            explicacion="[oficial_2026 · Orden 877/2026 · Pregunta 50]",
            cita_literal="Artículo 35...",
            hash_dedup=h1,
        )
        payload = rec.to_supabase_dict()
        self.assertEqual(payload["origen"], VALID_ORIGEN_OFICIAL)
        self.assertEqual(payload["estado"], "activa")
        self.assertEqual(
            set(payload.keys()),
            {
                "tema_id",
                "epigrafe_id",
                "enunciado",
                "opcion_a",
                "opcion_b",
                "opcion_c",
                "opcion_d",
                "correcta",
                "explicacion",
                "cita_literal",
                "origen",
                "es_trampa_literal",
                "dificultad",
                "estado",
                "hash_dedup",
            },
        )


if __name__ == "__main__":
    unittest.main()
