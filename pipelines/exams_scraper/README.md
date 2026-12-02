# BCM-OS — Scraper e Ingestor Autónomo de Exámenes Oficiales CBCM

Descubre, descarga, parsea, cruza contra plantillas correctoras oficiales (definitivas y provisionales), mapea contra los `epigrafes` reales cargados en Supabase y persiste en `preguntas` (`origen = 'oficial_tribunal'`, deduplicado por `hash_dedup`).

## Fuentes oficiales rastreadas automáticamente
1. Índice de oposiciones CAM (`comunidad.madrid/empleo/oposiciones-administracion-servicios-comunidad-madrid`) — descubre dinámicamente las páginas de convocatorias de Bombero Especialista Conductor (`c1-2022`, `c1-2023`, `c1-2026` y futuras), incluyendo sus bloques históricos (2018 y 2019).
2. Sede Electrónica CAM (`sede.comunidad.madrid/oferta-empleo/bombero-especialista`).
3. Portal ASEM 112 (`comunidad.madrid/seguridad-emergencias-asem-112/oposiciones-bomberos-comunidad-madrid`).
4. Complemento opcional vía `--local-dir` para PDFs extra locales/Drive sin duplicar (deduplicación por SHA-256 de archivo y `hash_dedup` de enunciado).

## Uso

```bash
# Descubrimiento + validación completa sin escribir en Supabase
SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  python3 pipelines/exams_scraper/run.py --work-dir /tmp/bcm_exams --dry-run

# Ingesta real en Supabase y limpieza del directorio temporal
SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  python3 pipelines/exams_scraper/run.py --work-dir /tmp/bcm_exams --cleanup

# Complementar con PDFs locales extra
SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  python3 pipelines/exams_scraper/run.py --work-dir /tmp/bcm_exams --local-dir /ruta/pdfs
```

## Reglas de cruce y esquema Supabase
- **Cero migraciones SQL**: escribe estrictamente en las columnas de `preguntas` definidas en `docs/DATABASE.sql`, usando `origen = 'oficial_tribunal'` (respetando el `CHECK` constraint) y preservando `oficial_YYYY`, Orden, llamamiento, nº de pregunta, tipo de plantilla y reserva activada en `explicacion`.
- **Anulaciones y reservas**: descarta todas las preguntas marcadas `ANULADA` por el tribunal y activa en orden estrictamente las preguntas de reserva que sustituyen a titulares anuladas (configurable con `--include-all-reserves`).
- **Trazabilidad al temario**: descarga los 35 `temas` y todos los `epigrafes` de Supabase para asignar `tema_id`, `epigrafe_id` y `cita_literal` verificada del texto oficial.
