# `pipelines/pdf_ingestor` — Ingestor de los 35 PDFs Oficiales (T1.2a)

Extrae, limpia, segmenta y sincroniza de forma idempotente los 35 PDFs oficiales del **Nuevo Temario BCM 2026** hacia la tabla `epigrafes` de Supabase.

## Capacidades

- **Limpieza de ruido PDF (`cleaner.py`)**: normalización Unicode NFC, eliminación de cabeceras/pies repetitivos (*Dirección General de Emergencias*, *Cuerpo de Bomberos de la Comunidad de Madrid*, *Programa Oposición Bombero Especialista Conductor*, cabeceras/pies *BOE Legislación Consolidada*, numeración suelta), descarte de portadas y páginas de `ÍNDICE`, y fallback OCR automático con Tesseract (`spa`) para páginas con tabla `/ToUnicode` corrupta (p. ej. páginas 2–31 de `Tema 01. La Funcion Publica_v2.pdf`).
- **Segmentación jerárquica híbrida (`segmenter.py`)**:
  - Encabezados numerados (`1`, `1.1`, `1.1.1`, `1.1.1.1`) con perfil tipográfico de títulos para evitar falsos positivos en listas del cuerpo.
  - Estructura legislativa consolidada (norma única o multi-ley: `TÍTULO`, `CAPÍTULO`, `SECCIÓN`, `Disposiciones`) con artículos en Markdown (`### Artículo N. ...`).
- **Validación estructural (`index_parser.py`)**: cruza los epígrafes extraídos contra `00. Introducción y epígrafes.pdf`.
- **Cruce de erratas oficiales (`corrections_parser.py`)**: parsea `00. Correcciones 2026.pdf` y rellena el campo `correccion_oficial` de los epígrafes afectados.
- **Upsert idempotente (`supabase_writer.py`)**: sincroniza sobre `(tema_id, codigo_jerarquico)` sin sobrescribir `notas_personales`, `mnemotecnia` ni `embedding`.

## Uso

```bash
# Prueba local sin escribir en Supabase (dry-run)
python3 pipelines/pdf_ingestor/ingest.py --source-dir "/ruta/Nuevo Temario BCM 2026" --temas 4,6 --dry-run

# O ejecutándolo como módulo
python3 -m pipelines.pdf_ingestor --source-dir "/ruta/Nuevo Temario BCM 2026" --temas 4,6 --dry-run

# Sincronización real en Supabase usando BCM_DATA_DIR desde .env
python3 pipelines/pdf_ingestor/ingest.py --temas 1,4,5,6
python3 pipelines/pdf_ingestor/ingest.py --temas all
```

### Argumentos CLI

| Argumento | Descripción | Por defecto |
| --- | --- | --- |
| `--source-dir` | Carpeta con los PDFs oficiales (ignora subcarpetas como `Otros Temarios/`) | `${BCM_DATA_DIR}/Nuevo Temario BCM 2026` |
| `--temas` | `all`, lista separada por comas (`4,6`) o rangos (`1-9`) | `all` |
| `--dry-run` | Imprime el informe en `stdout` sin conectar ni escribir en Supabase | `False` |
| `--json` | Con `--dry-run`, emite el resultado estructurado en JSON | `False` |
