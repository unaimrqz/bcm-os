# `pipelines/question_factory` — Fábrica Verificada de Preguntas Tribunal CAM y Flashcards FSRS

Módulo reproducible para generar, auditar programáticamente contra texto oficial e ingerir de forma idempotente preguntas trampa tipo **Tribunal Calificador CBCM** (`preguntas`) y tarjetas Cloze atómicas (`fsrs_cards`).

## Componentes

- **`models.py`**: Modelos tipados alineados 1:1 con `docs/DATABASE.sql` (`EpigrafeRecord`, `ValidatedPregunta`, `ValidatedFlashcard`).
- **`supabase_io.py`**: Lectura paginada de `epigrafes` reales (`contenido_md` + `correccion_oficial`) filtrados por `--temas`, y `upsert` idempotente en `preguntas` (`on_conflict="hash_dedup"`) y `fsrs_cards` (UUIDv5 determinista + deduplicación canónica con `ignore_duplicates=True` para preservar el estado de aprendizaje `ts-fsrs`).
- **`validator.py`**: Validador estricto y barrera **anti-alucinación**:
  - Verifica todos los `CHECK` y claves foráneas de `docs/DATABASE.sql` (`tema_id` 1..35, `epigrafe_id` perteneciente al tema y no vacío, `correcta` en `A..D`, 4 opciones no vacías, sin prefijos `A)` y mutuamente distintas, `origen` permitido).
  - Verifica que `cita_literal` exista en `contenido_md` o `correccion_oficial` del epígrafe asignado (100% literal normalizada con `--strict-literal`, o similitud `>= 0.92` exigiendo preservación íntegra de cifras y verbos modales `podrá`/`deberá`/`no`/`salvo`).
  - Verifica sintaxis `{{c1::dato}}` compatible con `CLOZE_REGEX` de `web/src/features/fsrs/types.ts` y brevedad atómica.
  - Calcula `hash_dedup` (SHA-256 NFD) idéntico a `computeEnunciadoHash` del frontend.
- **`ingest_batch.py`**: CLI de validación + carga idempotente en Supabase.
- **`generate.py`**: Generador automático por epígrafe con cascada `gemini-4-hydrogen` -> `gemini-3.8-flash` y filtrado obligatorio por `validator.py`.

## Uso

```bash
# 1. Exportar epígrafes reales de Supabase a JSON
python3 pipelines/question_factory/generate.py --temas 4,5,6 --only-fetch --out /tmp/epigrafes_t456.json

# 2. Validar un lote en modo estricto 100% literal (sin escribir en BD)
python3 pipelines/question_factory/validator.py --input lote.json --temas 4,5,6 --strict-literal

# 3. Validar e ingerir de forma idempotente en `preguntas` y `fsrs_cards`
python3 pipelines/question_factory/ingest_batch.py --input lote.json --temas 4,5,6 --strict-literal

# 4. Ampliación automática vía API Gemini (cascada gemini-4-hydrogen -> gemini-3.8-flash)
python3 pipelines/question_factory/generate.py --temas 1,2,3 --questions-per-epigrafe 3 --flashcards-per-epigrafe 2 --strict-literal
```
