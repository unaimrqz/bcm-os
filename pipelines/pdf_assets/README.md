# `pipelines/pdf_assets` — Extractor Lossless de Figuras y Diagramas Oficiales

Extrae todas las figuras, fotografías, señales, tablas visuales complejas (ADR/SGA, distintivos de categorías) y diagramas vectoriales de los 35 PDFs oficiales del **Temario BCM 2026** sin pérdida de calidad, los sube al bucket público `temario-assets` de Supabase Storage y los enlaza de forma idempotente en `epigrafes.contenido_md`.

## Garantías Técnicas

1. **Sin pérdida de calidad:**
   - **Imágenes JPEG nativas** sin máscara alfa: conserva los bytes JPEG originales intactos (cero recompresión).
   - **Imágenes PNG / con `smask`**: reconstituidas sobre fondo blanco en PNG lossless a resolución nativa.
   - **Figuras compuestas** (imagen + flechas/etiquetas vectoriales o paneles múltiples), **diagramas vectoriales** y **tablas visuales**: renderizadas a **300 DPI PNG lossless** con recorte limpio.
2. **Filtrado anti-ruido estricto:**
   - Ignora portada (página 1), páginas de índice y márgenes de cabecera/pie.
   - Hash SHA-256 por documento: descarta automáticamente cualquier imagen repetida en `>= 3` páginas (escudos, logos CBCM/CAM, barras de pie).
   - Descarta rectángulos blancos/sólidos de ocultación, iconos diminutos y bandas decorativas (`ratio > 8:1`).
3. **Mapeo exacto e idempotente:**
   - Asocia cada figura al `epigrafe_id` exacto combinando `(tema_id, pagina_pdf)` con la posición `y0` respecto a los encabezados de esa página.
   - Inyecta al final de `epigrafes.contenido_md` un bloque delimitado `<!-- bcm-figures:start --> ... <!-- bcm-figures:end -->` y valida mediante `assert` antes de cada escritura que eliminar el bloque reproduce el **100 % exacto del texto oficial original**.

## Uso

```bash
# Dry-run sobre los 35 PDFs (sin subir a Storage ni escribir en BD)
SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  python3 -m pipelines.pdf_assets --source-dir /tmp/bcm_assets_pdfs --temas all --dry-run

# Ejecución real y verificación HTTP 200
SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  python3 -m pipelines.pdf_assets --source-dir /tmp/bcm_assets_pdfs --temas all
```
