# `pipelines/radar` — Radar de Convocatorias Oficiales y Academias (Sprint 2)

Pipeline agéntico e idempotente que monitoriza portales oficiales de la Comunidad de Madrid y canales de YouTube de academias especializadas, clasifica cada hallazgo con Gemini (`gemini-4-hydrogen` con cascada automática y fallback extractivo obligatorio) y deposita las novedades en `radar_items` con `status = 'pending'`.

> **Invariante de seguridad:** este módulo solo lee/escribe en `radar_fuentes` y `radar_items`. Nunca modifica `temas`, `epigrafes` ni `preguntas`.

## Módulos

- **`sources.py`**: catálogo inicial idempotente (`--seed-sources`) con URLs oficiales verificadas (Sede CAM, ASEM 112, BOCM) y `channel_id` reales de YouTube (Formación Ninja Bomberos, Formación Ninja General, Academia Central).
- **`official_monitor.py`**: scraping con `requests` + `beautifulsoup4`, normalización anti-ruido, hash SHA-256 estable del contenido relevante, extracción de hitos del Calendario de actuaciones de Sede CAM y combinación de RSS diario + búsqueda oficial anual del BOCM.
- **`youtube_monitor.py`**: consumo de feeds RSS públicos de YouTube (`feeds/videos.xml?channel_id=...`) resilientes a bloqueos en CI, filtro local de relevancia CBCM y extracción de subtítulos en español con `yt-dlp` (fallback automático a título + descripción del RSS si YouTube limita descargas).
- **`summarizer.py`**: resumen y clasificación JSON estructurada con `google-genai` usando cascada automática configurable vía `GEMINI_MODEL` (`gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.5-flash-lite` → fallback extractivo local ante `429`/cuota o indisponibilidad), alineada con las 5 categorías de `docs/DATABASE.sql` y distinguiendo siempre información oficial verificada vs. estimación de academia.
- **`storage.py`**: persistencia idempotente en Supabase (`radar_fuentes` por `url_o_channel_id`, `radar_items` por `external_id` con `ignore_duplicates=True` para no pisar ítems ya aprobados/archivados).
- **`run.py`**: CLI unificado y automatizado diariamente en `.github/workflows/radar.yml` (`30 6 * * *` UTC — 07:30 hora Madrid CET).

## Uso

```bash
# Prueba completa en modo simulación (sin escribir en Supabase)
python3 pipelines/radar/run.py --dry-run

# Solo fuentes oficiales o solo YouTube
python3 pipelines/radar/run.py --dry-run --only official
python3 pipelines/radar/run.py --dry-run --only youtube --max-videos 5

# Sembrar fuentes iniciales de forma idempotente y ejecutar contra Supabase
python3 pipelines/radar/run.py --seed-sources --only all

# También ejecutable como módulo
python3 -m pipelines.radar --dry-run --json
```

## Variables de entorno

- `SUPABASE_URL` (o `VITE_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE_KEY`: requeridas fuera de `--dry-run`.
- `GEMINI_API_KEY`: opcional; si no está definida o se agota la cuota en toda la cascada, se activa el resumidor extractivo local sin abortar la ejecución.
- `GEMINI_MODEL`: opcional (por defecto `gemini-4-hydrogen`); permite sobreescribir el modelo primario (o una lista separada por comas) manteniendo el fallback ordenado `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.5-flash-lite` → fallback extractivo.
