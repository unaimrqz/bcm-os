"""Catálogo inicial idempotente de fuentes oficiales y academias YouTube.

Notas de verificación de URLs y `channel_id`:
- Sede CAM: `https://sede.comunidad.madrid/oferta-empleo/bombero-especialista` (HTTP 200).
- ASEM 112: la ruta heredada `/servicios/seguridad-emergencias/oposiciones-bomberos-comunidad-madrid`
  responde 404; la URL oficial vigente es
  `https://www.comunidad.madrid/seguridad-emergencias-asem-112/oposiciones-bomberos-comunidad-madrid` (HTTP 200).
- BOCM: `https://www.bocm.es/ultimo-boletin.xml` (RSS oficial de órdenes del último boletín)
  combinado con el buscador avanzado `https://www.bocm.es/advanced-search`.
- YouTube Academias (`channel_id` reales verificados con RSS público `feeds/videos.xml`):
  * Formación Ninja | Academia Bomberos: `UCX2_Sn6TlSjRhmt5JGEAPMA`
  * Formación Ninja | Academia de Oposiciones Online: `UCU2WFXVS-erIfpLNJ_7OW7g`
  * Academia Central (`@academiacentralstation`): `UCLrSCROI9Ya0vPXu7GJBSnQ`
"""

from __future__ import annotations

from typing import Literal

from .models import RadarSource

OnlyFilter = Literal["official", "youtube", "all"]

SEDE_CAM_URL = "https://sede.comunidad.madrid/oferta-empleo/bombero-especialista"
ASEM_112_URL = (
    "https://www.comunidad.madrid/seguridad-emergencias-asem-112/"
    "oposiciones-bomberos-comunidad-madrid"
)
BOCM_RSS_URL = "https://www.bocm.es/ultimo-boletin.xml"

FORMACION_NINJA_BOMBEROS_CHANNEL_ID = "UCX2_Sn6TlSjRhmt5JGEAPMA"
FORMACION_NINJA_GENERAL_CHANNEL_ID = "UCU2WFXVS-erIfpLNJ_7OW7g"
ACADEMIA_CENTRAL_CHANNEL_ID = "UCLrSCROI9Ya0vPXu7GJBSnQ"


def get_initial_sources(only: OnlyFilter = "all") -> list[RadarSource]:
    """Devuelve el catálogo inicial de fuentes filtrado por `--only`."""
    all_sources = [
        # --- Fuentes oficiales (prioridad 1) ---
        RadarSource(
            nombre="Sede Electrónica CAM — Bombero Especialista",
            tipo="web_oficial",
            url_o_channel_id=SEDE_CAM_URL,
            activo=True,
        ),
        RadarSource(
            nombre="Portal ASEM 112 — Oposiciones Bomberos CAM",
            tipo="web_oficial",
            url_o_channel_id=ASEM_112_URL,
            activo=True,
        ),
        RadarSource(
            nombre="BOCM — Boletín Oficial de la Comunidad de Madrid",
            tipo="bocm",
            url_o_channel_id=BOCM_RSS_URL,
            activo=True,
        ),
        # --- Fuentes secundarias: YouTube academias (prioridad 2) ---
        RadarSource(
            nombre="Formación Ninja | Academia Bomberos",
            tipo="youtube_channel",
            url_o_channel_id=FORMACION_NINJA_BOMBEROS_CHANNEL_ID,
            activo=True,
        ),
        RadarSource(
            nombre="Formación Ninja | Academia de Oposiciones Online",
            tipo="youtube_channel",
            url_o_channel_id=FORMACION_NINJA_GENERAL_CHANNEL_ID,
            activo=True,
        ),
        RadarSource(
            nombre="Academia Central",
            tipo="youtube_channel",
            url_o_channel_id=ACADEMIA_CENTRAL_CHANNEL_ID,
            activo=True,
        ),
    ]

    if only == "official":
        return [s for s in all_sources if s.tipo in ("web_oficial", "bocm")]
    if only == "youtube":
        return [s for s in all_sources if s.tipo == "youtube_channel"]
    return all_sources
