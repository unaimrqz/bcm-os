"""Pruebas unitarias para el módulo Radar (`pipelines/radar/`).

Cubre:
1. Conciencia temporal (`TODAY` en Europe/Madrid), degradación de plazos pasados a
   `prioridad = 3` e inferencia de `published_at` desde rangos/texto o `published_date`.
2. Exclusión determinista e IA de contratos/licitaciones en BOCM (p. ej. licitación PRL)
   preservando procesos selectivos y modificaciones de normativa CBCM.
3. Reglas de ámbito CBCM (35 temas, administración autonómica) en el prompt de YouTube.
4. Configuración de `http_options` (timeout 25 s, sin reintentos internos) y salto rápido
   ante errores `503` / `UNAVAILABLE` / `overloaded` / `timeout` añadiendo el modelo a
   `_exhausted_models`.
"""

from __future__ import annotations

import json
import time
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock

from bs4 import BeautifulSoup

from pipelines.radar.models import RadarSource, RawRadarCandidate
from pipelines.radar.official_monitor import (
    _extract_sede_hitos,
    _is_relevant_bocm_entry,
    infer_publication_date_iso,
    is_bocm_contract_notice,
)
from pipelines.radar.summarizer import (
    GEMINI_HTTP_TIMEOUT_MS,
    RadarSummarizer,
    _build_gemini_prompt,
    _is_persistent_model_failure,
)

TODAY_FIXTURE = date(2026, 12, 2)


def _make_source(
    tipo: str = "web_oficial",
    nombre: str = "Sede CAM — Convocatoria Bomberos",
    url: str = "https://sede.comunidad.madrid/oposiciones/bomberos",
) -> RadarSource:
    return RadarSource(
        id="src-test-1",
        nombre=nombre,
        tipo=tipo,  # type: ignore[arg-type]
        url_o_channel_id=url,
    )


class FakeAPIError(Exception):
    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class RadarDateAwarenessTests(unittest.TestCase):
    def test_prompt_injects_today_and_cbcm_rules(self) -> None:
        yt_source = _make_source(
            tipo="youtube_channel",
            nombre="Academia Bomberos Test",
            url="UC1234567890123456",
        )
        candidate = RawRadarCandidate(
            source=yt_source,
            external_id="yt:vid-lbrl",
            titulo="Resumen Ley 7/1985 LBRL para Bomberos Ayuntamiento de Madrid",
            url_origen="https://www.youtube.com/watch?v=abc123",
            raw_text="Explicación de la Ley 7/1985 de Bases de Régimen Local.",
            published_at=None,
            default_prioridad=2,
        )
        prompt = _build_gemini_prompt(candidate, today=TODAY_FIXTURE)
        self.assertIn("TODAY = 2026-12-02", prompt)
        self.assertIn("Europe/Madrid", prompt)
        self.assertIn("administración autonómica", prompt)
        self.assertIn("35 temas", prompt)
        self.assertIn("Ley 7/1985", prompt)
        self.assertIn('"published_date"', prompt)
        self.assertIn("Plazo cerrado el DD/MM/YYYY", prompt)

    def test_past_deadline_downgrades_priority_to_3_in_gemini_and_fallback(self) -> None:
        source = _make_source(tipo="web_oficial")
        candidate = RawRadarCandidate(
            source=source,
            external_id="sede:past-plazo-1",
            titulo="Plazo de presentación de solicitudes (09/04/2026 - 07/05/2026)",
            url_origen="https://sede.comunidad.madrid/oposiciones/bomberos",
            raw_text=(
                "Plazo de presentación de instancias: 09/04/2026 - 07/05/2026. "
                "Accede a la sede electrónica para presentar tu solicitud."
            ),
            published_at=None,
            default_categoria="alerta_convocatoria",
            default_prioridad=1,
        )

        # 1) Fallback extractivo sin API key
        fallback_summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        fb_record = fallback_summarizer.summarize(candidate)
        self.assertIsNotNone(fb_record)
        assert fb_record is not None
        self.assertEqual(fb_record.prioridad, 3)
        self.assertIn("Plazo cerrado el 07/05/2026", fb_record.resumen_md)
        self.assertEqual(fb_record.published_at, "2026-04-09T00:00:00+00:00")

        # 2) Con Gemini mockeado devolviendo erróneamente prioridad=1: debe forzarse a 3
        gemini_summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = SimpleNamespace(
            text=json.dumps(
                {
                    "relevante": True,
                    "categoria": "alerta_convocatoria",
                    "titulo": "Plazo cerrado de solicitudes CBCM",
                    "resumen_md": "**Información oficial** — Plazo cerrado el 07/05/2026.",
                    "tema_sugerido_id": None,
                    "prioridad": 1,
                    "published_date": "2026-04-09",
                    "fechas_clave": [{"fecha": "2026-05-07", "descripcion": "Cierre de plazo"}],
                    "plazos": ["Del 09/04/2026 al 07/05/2026"],
                    "claves": ["Orden 877/2026"],
                }
            )
        )
        gemini_summarizer._client = mock_client
        record = gemini_summarizer.summarize(candidate)
        self.assertIsNotNone(record)
        assert record is not None
        self.assertEqual(record.prioridad, 3)
        self.assertEqual(record.published_at, "2026-04-09T00:00:00+00:00")

    def test_open_deadline_keeps_priority_1(self) -> None:
        source = _make_source(tipo="web_oficial")
        candidate = RawRadarCandidate(
            source=source,
            external_id="sede:open-plazo-1",
            titulo="Plazo de subsanación abierto",
            url_origen="https://sede.comunidad.madrid/oposiciones/bomberos",
            raw_text="Plazo de subsanación de instancias: 25/11/2026 - 15/12/2026.",
            published_at="2026-11-25T00:00:00+00:00",
            default_categoria="alerta_convocatoria",
            default_prioridad=1,
        )
        summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        record = summarizer.summarize(candidate)
        self.assertIsNotNone(record)
        assert record is not None
        self.assertEqual(record.prioridad, 1)

    def test_infer_publication_date_from_range_and_sede_hito(self) -> None:
        inferred = infer_publication_date_iso(
            "Presentación de solicitudes conforme a Ley 39/2015, de 1 de octubre de 2015: 09/04/2026 - 07/05/2026."
        )
        self.assertEqual(inferred, "2026-04-09T00:00:00+00:00")

        html = """
        <div class="hito-detalle">
          <div class="hito-fecha"></div>
          <div class="field--name-field-titulo">Presentación de solicitudes</div>
          <div class="field--name-field-descripcion">Plazo: 09/04/2026 - 07/05/2026</div>
        </div>
        """
        soup = BeautifulSoup(html, "html.parser")
        hitos = _extract_sede_hitos(soup, "https://sede.comunidad.madrid/oposiciones")
        self.assertEqual(len(hitos), 1)
        self.assertEqual(hitos[0]["published_at"], "2026-04-09T00:00:00+00:00")


class RadarBocmContractFilterTests(unittest.TestCase):
    def test_bocm_prl_tender_is_discarded(self) -> None:
        prl_tender_text = (
            "Resolución de 18 de noviembre de 2026, de la Agencia de Seguridad y Emergencias Madrid 112, "
            "por la que se dispone la publicación en el BOCM de la convocatoria para la licitación "
            "del contrato de servicios de prevención de riesgos laborales para el Cuerpo de Bomberos "
            "de la Comunidad de Madrid."
        )
        self.assertTrue(is_bocm_contract_notice(prl_tender_text))
        self.assertFalse(_is_relevant_bocm_entry(prl_tender_text))

        # También debe descartarse en RadarSummarizer incluso sin Gemini
        bocm_source = _make_source(
            tipo="bocm",
            nombre="BOCM — Boletín Oficial de la Comunidad de Madrid",
            url="https://www.bocm.es/ultimo-boletin.xml",
        )
        candidate = RawRadarCandidate(
            source=bocm_source,
            external_id="bocm:bocm-20261125-42",
            titulo="BOCM (BOCM-20261125-42) — Licitación contrato servicios PRL Cuerpo de Bomberos",
            url_origen="https://www.bocm.es/bocm-20261125-42",
            raw_text=prl_tender_text,
            published_at="2026-11-25T00:00:00+00:00",
            default_prioridad=1,
        )
        summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        self.assertIsNone(summarizer.summarize(candidate))

    def test_bocm_other_contracts_discarded_while_selection_entries_kept(self) -> None:
        rejected_samples = [
            "Anuncio previo de contrato de suministro de autobombas para el Cuerpo de Bomberos de la Comunidad de Madrid.",
            "Resolución de ASEM 112 por la que se hace pública la formalización del contrato de obras de adecuación del parque de bomberos.",
            "Resolución de la Consejería de Medio Ambiente por la que se publica la adjudicación del contrato de mantenimiento de equipos del Cuerpo de Bomberos.",
        ]
        for sample in rejected_samples:
            self.assertFalse(_is_relevant_bocm_entry(sample), msg=f"Debió descartarse: {sample}")

        accepted_samples = [
            "Orden 877/2026 de la Consejería de Economía, Hacienda y Empleo por la que se convocan pruebas selectivas para el ingreso en el Cuerpo de Bomberos de la Comunidad de Madrid, categoría Bombero Especialista Conductor.",
            "Resolución de la Dirección General de Función Pública por la que se aprueba la relación definitiva de admitidos y excluidos y tribunal calificador de Bombero Especialista de la Comunidad de Madrid.",
            "Anuncio del Tribunal Calificador de las pruebas selectivas del Cuerpo de Bomberos de la Comunidad de Madrid sobre apertura de plicas del primer ejercicio.",
            "Decreto 45/2026 por el que se modifica el Decreto Legislativo 1/2006 de los Servicios de Prevención y Extinción de Incendios de la Comunidad de Madrid.",
        ]
        for sample in accepted_samples:
            self.assertTrue(_is_relevant_bocm_entry(sample), msg=f"Debió aceptarse: {sample}")

    def test_gemini_can_discard_irrelevant_bocm_and_youtube_items(self) -> None:
        for tipo in ("bocm", "youtube_channel"):
            source = _make_source(tipo=tipo, nombre=f"Fuente {tipo}")
            candidate = RawRadarCandidate(
                source=source,
                external_id=f"{tipo}:irrelevant-1",
                titulo="Contenido ajeno a CBCM",
                url_origen="https://example.com/item",
                raw_text="Texto no relevante para opositor CBCM.",
                published_at="2026-12-01T00:00:00+00:00",
                default_prioridad=2,
            )
            summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
            mock_client = MagicMock()
            mock_client.models.generate_content.return_value = SimpleNamespace(
                text=json.dumps({"relevante": False})
            )
            summarizer._client = mock_client
            self.assertIsNone(summarizer.summarize(candidate))


class Radar503AndTimeoutTests(unittest.TestCase):
    def test_503_unavailable_overloaded_and_timeout_recognized_as_persistent(self) -> None:
        self.assertTrue(_is_persistent_model_failure(FakeAPIError("503 UNAVAILABLE", status_code=503)))
        self.assertTrue(_is_persistent_model_failure(RuntimeError("The model is overloaded. Please try again later.")))
        self.assertTrue(_is_persistent_model_failure(TimeoutError("Read timed out")))
        self.assertTrue(_is_persistent_model_failure(FakeAPIError("429 RESOURCE_EXHAUSTED", status_code=429)))

    def test_503_excludes_model_for_run_and_jumps_fast_to_next_model(self) -> None:
        summarizer = RadarSummarizer(
            api_key="",
            model="gemini-4-hydrogen,gemini-3.8-flash",
            today=TODAY_FIXTURE,
        )
        called_models: list[str] = []

        def fake_generate_content(*, model: str, contents: str, config: object) -> SimpleNamespace:
            called_models.append(model)
            if model == "gemini-4-hydrogen":
                raise FakeAPIError("503 UNAVAILABLE: model overloaded", status_code=503)
            return SimpleNamespace(
                text=json.dumps(
                    {
                        "relevante": True,
                        "categoria": "alerta_convocatoria",
                        "titulo": "Novedad oficial CBCM",
                        "resumen_md": "**Información oficial** — Publicada lista provisional.",
                        "tema_sugerido_id": None,
                        "prioridad": 1,
                        "published_date": None,
                        "fechas_clave": [],
                        "plazos": [],
                        "claves": [],
                    }
                )
            )

        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = fake_generate_content
        summarizer._client = mock_client

        source = _make_source(tipo="web_oficial")
        cand1 = RawRadarCandidate(
            source=source,
            external_id="sede:item-1",
            titulo="Lista provisional",
            url_origen="https://sede.comunidad.madrid/1",
            raw_text="Publicada lista provisional el 01/12/2026.",
            published_at="2026-12-01T00:00:00+00:00",
            default_prioridad=1,
        )
        cand2 = RawRadarCandidate(
            source=source,
            external_id="sede:item-2",
            titulo="Fecha de examen",
            url_origen="https://sede.comunidad.madrid/2",
            raw_text="Examen previsto el 15/01/2027.",
            published_at="2026-12-02T00:00:00+00:00",
            default_prioridad=1,
        )

        start = time.monotonic()
        rec1 = summarizer.summarize(cand1)
        elapsed = time.monotonic() - start

        self.assertIsNotNone(rec1)
        assert rec1 is not None
        self.assertLess(elapsed, 1.0)
        self.assertIn("gemini-4-hydrogen", summarizer._exhausted_models)
        self.assertEqual(rec1.payload_json["summarizer"], "gemini-3.8-flash")
        self.assertEqual(called_models, ["gemini-4-hydrogen", "gemini-3.8-flash"])

        # Segundo ítem en la misma ejecución: NO debe volver a intentar gemini-4-hydrogen
        rec2 = summarizer.summarize(cand2)
        self.assertIsNotNone(rec2)
        self.assertEqual(called_models, ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.8-flash"])

    def test_client_configures_25s_http_timeout_and_single_attempt(self) -> None:
        summarizer = RadarSummarizer(api_key="dummy-test-key", today=TODAY_FIXTURE)
        self.assertTrue(summarizer.gemini_available)
        http_opts = summarizer._client._api_client._http_options
        self.assertEqual(http_opts.timeout, GEMINI_HTTP_TIMEOUT_MS)
        self.assertEqual(http_opts.timeout, 25_000)
        self.assertIsNotNone(http_opts.retry_options)
        self.assertEqual(http_opts.retry_options.attempts, 1)


class RadarTransferableKnowledgeTests(unittest.TestCase):
    def test_external_study_technique_preserved_with_tag_and_priority_2_or_3(self) -> None:
        from pipelines.radar.summarizer import EXTERNAL_TECHNIQUE_TAG
        from pipelines.radar.youtube_monitor import is_relevant_video

        yt_general = _make_source(
            tipo="youtube_channel",
            nombre="Formación Ninja | Academia de Oposiciones Online",
            url="UCU2WFXVS-erIfpLNJ_7OW7g",
        )
        title = "Cómo gestionar la penalización y memorizar plazos en el test de Policía Nacional"
        desc = "Técnica de estudio, sistema de repaso espaciado y gestión de penalización en exámenes tipo test."

        relevant, reason = is_relevant_video(yt_general, title, desc)
        self.assertTrue(relevant)
        self.assertIn("tecnica", reason)

        candidate = RawRadarCandidate(
            source=yt_general,
            external_id="yt:ext-study-1",
            titulo=f"{yt_general.nombre} — {title}",
            url_origen="https://www.youtube.com/watch?v=extstudy1",
            raw_text=f"Título del vídeo: {title}\n\nDescripción:\n{desc}",
            published_at="2026-12-01T10:00:00+00:00",
            default_categoria="tecnica_mnemotecnia",
            default_prioridad=2,
            extra_payload={"ambito_externo": True},
        )

        # Fallback extractivo sin API key
        fb_summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        fb_rec = fb_summarizer.summarize(candidate)
        self.assertIsNotNone(fb_rec)
        assert fb_rec is not None
        self.assertEqual(fb_rec.categoria, "tecnica_mnemotecnia")
        self.assertIn(fb_rec.prioridad, (2, 3))
        self.assertIn(EXTERNAL_TECHNIQUE_TAG, fb_rec.resumen_md)

        # Con Gemini mockeado incluso si omite el prefijo o devuelve prioridad=1
        gem_summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = SimpleNamespace(
            text=json.dumps(
                {
                    "relevante": True,
                    "categoria": "tecnica_mnemotecnia",
                    "titulo": "Gestión de penalización en tests",
                    "resumen_md": "**Fuente academia** — Regla para decidir cuándo arriesgar en preguntas dudosas.",
                    "tema_sugerido_id": None,
                    "prioridad": 1,
                    "published_date": None,
                    "fechas_clave": [],
                    "plazos": [],
                    "claves": ["No arriesgar si solo descartas 1 opción con penalización -1/3"],
                    "mnemotecnia": "Descartar 2 opciones -> contestar",
                }
            )
        )
        gem_summarizer._client = mock_client
        gem_rec = gem_summarizer.summarize(candidate)
        self.assertIsNotNone(gem_rec)
        assert gem_rec is not None
        self.assertEqual(gem_rec.categoria, "tecnica_mnemotecnia")
        self.assertIn(gem_rec.prioridad, (2, 3))
        self.assertIn(EXTERNAL_TECHNIQUE_TAG, gem_rec.resumen_md)

    def test_external_common_technical_video_maps_tema_and_warns_cbcm_manual(self) -> None:
        from pipelines.radar.youtube_monitor import is_relevant_video

        yt_bomberos = _make_source(
            tipo="youtube_channel",
            nombre="Academia Central",
            url="UCLrSCROI9Ya0vPXu7GJBSnQ",
        )
        title = "Hidráulica: cálculo rápido de pérdida de carga — Bomberos Generalitat"
        desc = "Explicación de pérdida de carga en mangueras de 45 y 70 mm y presión en bomba centrífuga."

        relevant, reason = is_relevant_video(yt_bomberos, title, desc)
        self.assertTrue(relevant)
        self.assertEqual(reason, "tecnico_operativo_externo")

        candidate = RawRadarCandidate(
            source=yt_bomberos,
            external_id="yt:ext-tech-hidraulica",
            titulo=f"{yt_bomberos.nombre} — {title}",
            url_origen="https://www.youtube.com/watch?v=hidr123",
            raw_text=f"Título del vídeo: {title}\n\nDescripción:\n{desc}",
            published_at="2026-12-01T10:00:00+00:00",
            default_categoria="tecnica_mnemotecnia",
            default_prioridad=2,
            extra_payload={"ambito_externo": True},
        )
        summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        rec = summarizer.summarize(candidate)
        self.assertIsNotNone(rec)
        assert rec is not None
        self.assertEqual(rec.tema_sugerido_id, 15)
        self.assertIn("manual oficial CBCM", rec.resumen_md)
        self.assertTrue(rec.payload_json.get("contrastar_manual_cbcm"))

    def test_pure_promo_and_external_admin_notices_discarded_and_never_alerta_convocatoria(self) -> None:
        from pipelines.radar.youtube_monitor import is_relevant_video

        yt_general = _make_source(
            tipo="youtube_channel",
            nombre="Formación Ninja | Academia de Oposiciones Online",
            url="UCU2WFXVS-erIfpLNJ_7OW7g",
        )

        # 1) Pura publicidad comercial
        ok_promo, reason_promo = is_relevant_video(
            yt_general,
            "Black Friday: 50% descuento matrícula abierta en todos nuestros cursos",
            "Última oportunidad para apuntarte con descuento.",
        )
        self.assertFalse(ok_promo)
        self.assertEqual(reason_promo, "promocional")

        # 2) Trámite administrativo puro de otro cuerpo (sin técnica ni concepto técnico)
        ok_admin, reason_admin = is_relevant_video(
            yt_general,
            "Convocatoria Bomberos Ayuntamiento de Sevilla: 50 plazas y plazo de instancias",
            "Publicadas las bases y el plazo de presentación de instancias en el BOP de Sevilla.",
        )
        self.assertFalse(ok_admin)
        self.assertEqual(reason_admin, "tramite_externo_sin_valor_transferible")

        # 3) Incluso si llegara al summarizer y Gemini intentara marcarlo `alerta_convocatoria`, debe descartarse
        admin_cand = RawRadarCandidate(
            source=yt_general,
            external_id="yt:ext-admin-sevilla",
            titulo="Convocatoria Bomberos Ayuntamiento de Sevilla: 50 plazas y plazo de instancias",
            url_origen="https://www.youtube.com/watch?v=sev50",
            raw_text="Publicadas las bases y el plazo de instancias para Bomberos Ayuntamiento de Sevilla.",
            published_at="2026-12-01T10:00:00+00:00",
            default_categoria="alerta_convocatoria",
            default_prioridad=2,
        )
        summarizer = RadarSummarizer(api_key="", today=TODAY_FIXTURE)
        self.assertIsNone(summarizer.summarize(admin_cand))

        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = SimpleNamespace(
            text=json.dumps(
                {
                    "relevante": True,
                    "categoria": "alerta_convocatoria",
                    "titulo": "Plazas Bomberos Sevilla",
                    "resumen_md": "**Fuente academia** — 50 plazas en Sevilla.",
                    "tema_sugerido_id": None,
                    "prioridad": 1,
                }
            )
        )
        summarizer._client = mock_client
        self.assertIsNone(summarizer.summarize(admin_cand))


if __name__ == "__main__":
    unittest.main()
