"""Tests unitarios del pipeline lossless `pipelines/pdf_assets`."""

from __future__ import annotations

import unittest

from pipelines.pdf_assets.models import ExtractedFigure
from pipelines.pdf_assets.storage_sync import (
    END_MARKER,
    START_MARKER,
    inject_figures_block,
    sanitize_markdown_alt,
    strip_figures_block,
)


def _dummy_fig(page: int, idx: int, y0: float, alt: str, url: str) -> ExtractedFigure:
    return ExtractedFigure(
        tema_id=15,
        page_num=page,
        fig_idx=idx,
        bbox=(50.0, y0, 450.0, y0 + 120.0),
        kind="raster_jpg",
        ext="jpg",
        mime_type="image/jpeg",
        width_px=800,
        height_px=600,
        data=b"\xff\xd8\xff",
        alt_text=alt,
        epigrafe_id="ep-1",
        epigrafe_codigo="1.1",
        public_url=url,
    )


class TestPdfAssetsIntegrity(unittest.TestCase):
    def test_inject_and_strip_preserves_exact_original_text(self) -> None:
        samples = [
            "Artículo 1. Objeto de la ley.\n\nTexto literal sin cambios.",
            "Texto con salto final.\n",
            "Texto con dos saltos.\n\n",
            "Texto con espacios al final   ",
            "",
        ]
        figs = [
            _dummy_fig(12, 2, 400.0, "Figura 2 [prueba]\nsegunda línea", "https://cdn.test/p12_fig02.jpg"),
            _dummy_fig(12, 1, 100.0, "Figura 1. Curva característica", "https://cdn.test/p12_fig01.jpg"),
        ]

        for orig in samples:
            updated = inject_figures_block(orig, figs)
            self.assertIn(START_MARKER, updated)
            self.assertIn(END_MARKER, updated)
            # Orden por página y posición vertical
            idx1 = updated.index("p12_fig01.jpg")
            idx2 = updated.index("p12_fig02.jpg")
            self.assertLess(idx1, idx2)
            # Invariante crítico byte-a-byte
            self.assertEqual(strip_figures_block(updated), orig)
            # Idempotencia al reinyectar sobre el resultado ya inyectado
            re_injected = inject_figures_block(updated, figs)
            self.assertEqual(re_injected, updated)

    def test_inject_empty_strips_existing_block(self) -> None:
        orig = "Contenido oficial."
        figs = [_dummy_fig(5, 1, 120.0, "Figura 1", "https://cdn.test/p05_fig01.jpg")]
        with_figs = inject_figures_block(orig, figs)
        cleaned = inject_figures_block(with_figs, [])
        self.assertEqual(cleaned, orig)

    def test_sanitize_markdown_alt(self) -> None:
        self.assertEqual(
            sanitize_markdown_alt("Figura 3 [Depósito]\n  Fuente: CBCM"),
            "Figura 3 (Depósito) Fuente: CBCM",
        )
        self.assertEqual(sanitize_markdown_alt("   "), "Figura oficial CBCM")


if __name__ == "__main__":
    unittest.main()
