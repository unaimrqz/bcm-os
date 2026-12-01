# BCM-OS — Roadmap de Implementación (Tickets Atómicos para Antigravity)

> Regla de ejecución: 1 sesión de agente = 1 ticket. Leer siempre `docs/ARCHITECTURE.md` y `docs/DATABASE.sql` antes de escribir código. No modificar archivos fuera de la carpeta asignada al ticket.

---

## Sprint 1 — Base Real Utilizable desde el Día 1

### T1.1 — Setup de Repositorio, Supabase y Tipos
- **Alcance:** raíz del repo, `web/`, `.env.example`, `.gitignore`.
- **Tareas:**
  1. Inicializar `web/` con Vite + React 18 + TypeScript + Tailwind CSS + `@supabase/supabase-js` + `ts-fsrs` + `lucide-react`.
  2. Crear `pipelines/requirements.txt` (`pymupdf`, `supabase`, `python-dotenv`, `beautifulsoup4`, `requests`, `yt-dlp`, `google-genai`).
  3. Añadir `.env.example` con `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` y `BCM_DATA_DIR`.
  4. Configurar cliente Supabase en `web/src/lib/supabase.ts` y tipos TypeScript alineados 1:1 con `docs/DATABASE.sql` en `web/src/lib/database.types.ts`.
- **Criterio de cierre:** `npm run build` pasa sin errores y la app conecta a Supabase leyendo los 35 registros de `temas`.

### T1.2a — Ingestor de los 35 PDFs Oficiales + Correcciones 2026
- **Alcance:** `pipelines/pdf_ingestor/`.
- **Entrada local:** `${BCM_DATA_DIR}/Nuevo Temario BCM 2026/` (ignorar `Otros Temarios/`).
- **Tareas:**
  1. Extraer texto con `pymupdf` (`fitz`) de `Tema 01` a `Tema 35`, eliminando cabeceras/pies repetitivos ("Dirección General de Emergencias", "Programa Oposición Bombero Especialista Conductor", numeración suelta).
  2. Segmentar automáticamente por encabezados jerárquicos (`1`, `1.1`, `1.1.1`) usando `00. Introducción y epígrafes.pdf` como validación de estructura.
  3. Parsear `00. Correcciones 2026.pdf` y vincular cada errata al campo `correccion_oficial` del epígrafe afectado.
  4. Hacer `upsert` idempotente en `epigrafes` con `pagina_pdf` y `orden`. Incluir flag `--temas 1,4,5,6` para pruebas parciales.
- **Criterio de cierre:** ejecución limpia sobre Temas 1, 4, 5 y 6 primero; luego carga completa de los 35 temas sin duplicados al re-ejecutar.

### T1.2b — Ingestor de Exámenes Oficiales Históricos (2018, 2019, 2023, 2025)
- **Alcance:** `pipelines/exams_ingestor/`.
- **Entrada local:** `${BCM_DATA_DIR}/Exámenes/` (cuestionarios + plantillas correctoras de 2018, 2019, 2780-2023 y 2025).
- **Tareas:**
  1. Parsear enunciado y 4 opciones (A–D) de cada PDF de examen y cruzarlo con su plantilla correctora oficial (marcando preguntas anuladas como `estado = 'anulada'`).
  2. Usar Gemini Flash para asignar `tema_id` (1–35) y buscar el `epigrafe_id` más probable en `epigrafes` junto con `explicacion` breve.
  3. Calcular `hash_dedup` (SHA256 del enunciado normalizado) e insertar con `origen = 'oficial_tribunal'`.
- **Criterio de cierre:** batería de exámenes oficiales 2025 y 2023 cargada en `preguntas` con tasa de cruce correcto de plantilla del 100%.

### T1.2c — Importador de Mazos Anki (`.apkg`) a FSRS
- **Alcance:** `pipelines/anki_ingestor/`.
- **Entrada local:** `${BCM_DATA_DIR}/Anki/*.apkg` (`Parque_bomberos_CM.apkg`, `Primera_Guardia_-_Densidad_de_poblacin.apkg`).
- **Tareas:**
  1. Descomprimir cada `.apkg`, leer la base SQLite interna (`collection.anki2` / `collection.anki21`), limpiar HTML básico a Markdown y volcar anverso/reverso en `fsrs_cards` (`tipo = 'flashcard_cloze'`, asociadas a `Tema 08` o `Tema 09` según corresponda).
- **Criterio de cierre:** todas las tarjetas importadas sin HTML roto ni duplicados y listas en la cola FSRS.

### T1.3 — Módulo Temario Vivo
- **Alcance:** `web/src/features/temario/`.
- **Tareas:**
  1. Sidebar con los 35 temas agrupados por bloque (`Legislación`, `Técnico`, `Operativo`) y buscador instantáneo por texto/epígrafe.
  2. Vista de lectura limpia en Markdown por epígrafe, mostrando aviso destacado cuando exista `correccion_oficial`.
  3. Panel lateral o inferior editable con autoguardado (debounce) para `notas_personales` y `mnemotecnia`.
  4. Contador visible de preguntas asociadas a cada epígrafe con acceso directo a hacer test de ese epígrafe.
- **Criterio de cierre:** navegación fluida entre los 35 temas y persistencia verificada de notas/mnemotecnia en Supabase.

### T1.4 — Motor de Tests + Enlace 1:1 al Temario
- **Alcance:** `web/src/features/tests/`.
- **Tareas:**
  1. Configurador de sesión: elegir modo (`tema`, `fallos`, `trampas`, `mixto`), selección de temas, origen (`oficial_tribunal` / todos) y nº de preguntas.
  2. Interfaz de test con navegación por rejilla, marcado de pregunta "Dudosa", opción de dejar en blanco y cronómetro.
  3. Corrección automática con fórmula CAM (`(aciertos - fallos / 3) / total * 10`), guardando `sesiones_test` y `respuestas_usuario`.
  4. En cada pregunta corregida, mostrar `explicacion`, `cita_literal` y un botón **"Ver en Temario"** que abre un drawer lateral con el `epigrafe` exacto sin salir de la revisión.
- **Criterio de cierre:** test completo de principio a fin persistido en BD y drawer de temario operativo.

### T1.5 — Motor de Repetición Espaciada (`ts-fsrs`)
- **Alcance:** `web/src/features/fsrs/` y `web/src/lib/fsrs.ts`.
- **Tareas:**
  1. Hook al finalizar cualquier test: cada pregunta fallada o marcada como "Dudosa" ejecuta `upsert` en `fsrs_cards` (`tipo = 'pregunta'`, reseteando a relearning si ya existía).
  2. Vista **Cola Diaria** filtrando `due <= now()`, soportando tanto tarjetas `pregunta` (tipo test) como `flashcard_cloze` (anverso/reverso).
  3. Botones de calificación (`Otra vez`, `Difícil`, `Bien`, `Fácil`) mostrando el próximo intervalo calculado por `ts-fsrs` antes de pulsar y actualizando los parámetros en Supabase.
- **Criterio de cierre:** ciclo completo fallo en test -> aparece en cola FSRS -> calificación -> reprogramación verificada en `fsrs_cards`.

---

## Sprint 2 — Pipeline Agéntico de Radar (Oficial + YouTube/Shorts)

### T2.1 — Radar Oficial (Sede CAM + ASEM 112 + BOCM)
- **Alcance:** `pipelines/radar_oficial/`.
- **Tareas:**
  1. Leer fuentes activas de `radar_fuentes` (`tipo in ('web_oficial', 'bocm')`).
  2. Calcular hash limpio del bloque de contenido principal de Sede CAM y ASEM 112; si difiere de `ultimo_hash_o_id`, generar diff resumido con Gemini Flash e insertar en `radar_items` (`categoria = 'alerta_convocatoria'`, `prioridad = 1`, `status = 'pending'`).
  3. Consultar el índice diario del BOCM buscando términos clave (`Bombero Especialista`, `Cuerpo de Bomberos`, `Oferta de Empleo Público`, `ASEM 112`) y registrar coincidencias deduplicadas por `external_id`.
- **Criterio de cierre:** ejecución idempotente (dos ejecuciones seguidas sin cambios no duplican alertas).

### T2.2 — Radar YouTube + Shorts (Academias)
- **Alcance:** `pipelines/radar_youtube/`.
- **Tareas:**
  1. Leer canales configurados en `radar_fuentes` (`tipo = 'youtube_channel'`: Formación Ninja, Academia Central, radar secundario).
  2. Consultar RSS gratuito (`https://www.youtube.com/feeds/videos.xml?channel_id=...`), detectar `video_id` nuevos (horizontales y Shorts) y descargar transcripciones con `yt-dlp --write-auto-sub --sub-langs es --skip-download`.
  3. Procesar cada transcripción con Gemini Flash usando salida JSON estricta para extraer únicamente valor real:
     - `alerta_convocatoria` (fechas, plazas, notas de corte)
     - `pregunta_extraida` (enunciado + A/B/C/D + correcta + tema sugerido)
     - `tecnica_mnemotecnia` (regla aplicable a un tema/epígrafe)
     - `idea_ux_plataforma` (funcionalidad útil observada en demos de academias)
  4. Descartar contenido puramente promocional e insertar lo relevante en `radar_items` (`status = 'pending'`).
- **Criterio de cierre:** procesa los últimos 5 vídeos de 2 canales de prueba y rellena `radar_items` con JSON válido y sin duplicados.

### T2.3 — Bandeja Radar en WebApp + Automatización GitHub Actions
- **Alcance:** `web/src/features/radar/` y `.github/workflows/radar.yml`.
- **Tareas:**
  1. Crear vista tipo inbox con filtros por categoría y prioridad.
  2. Acciones de curación en 1 clic:
     - **Aprobar como Pregunta:** abre mini-editor pre-rellenado desde `payload_json`, permite vincular `epigrafe_id` e inserta en `preguntas` (`origen = 'radar_academia'`).
     - **Añadir a Mnemotecnia:** concatena el texto en `epigrafes.mnemotecnia`.
     - **Archivar / Descartar:** marca `status = 'archived'`.
  3. Añadir formulario rápido **"Ingesta manual"** para pegar el enlace o texto de algún Reel/TikTok puntual y pasarlo por el mismo clasificador.
  4. Configurar `.github/workflows/radar.yml` con cron diario (07:30 CET) para `radar_oficial` y cada 48h para `radar_youtube`.
- **Criterio de cierre:** workflow verde en GitHub Actions y flujo completo de curación desde la WebApp.

---

## Sprint 3 — Nivel Simulacro Real & Analítica

### T3.1 — Generador Batch de Preguntas Trampa (Bloque I: Temas 1–9)
- **Alcance:** `pipelines/question_generator/`.
- **Tareas:**
  1. Detectar epígrafes del Bloque I con menos de N preguntas activas.
  2. Enviar el texto oficial del epígrafe + `correccion_oficial` a Gemini en modo Tribunal CAM (plazos, `deberá/podrá`, competencias, excepciones) exigiendo `cita_literal` exacta verificada por substring contra `contenido_md`.
  3. Insertar en `preguntas` con `origen = 'ia_trampa'` y `estado = 'borrador'` para revisión rápida o `activa` tras verificación de cita.
- **Criterio de cierre:** al menos 30 preguntas trampa verificadas por cada tema del Bloque I (Temas 1–9).

### T3.2 — Simulacro Oficial CAM + Módulo Psicotécnicos
- **Alcance:** `web/src/features/tests/` (extensión).
- **Tareas:**
  1. Modo **Simulacro Oficial CAM**: 140 preguntas + 6 de reserva, temporizador estricto de 146 min, distribución ponderada por bloques y hoja de respuestas estilo examen.
  2. Modo **Psicotécnicos Cronometrados**: soporte para el banco oficial (`cuestionario_psicotecnico_1er_ej_bom_esp_con_ord_2780-2023.pdf`) y temporizador de 44 min para 40+4 ítems.
- **Criterio de cierre:** simulacro completo navegable, pausa bloqueable y cálculo exacto de nota con reservas.

### T3.3 — Mapa de Calor de Dominio y Analítica
- **Alcance:** `web/src/features/analytics/`.
- **Tareas:**
  1. Matriz visual de los 35 temas (y desglose por epígrafe) coloreada por tasa de acierto reciente + estabilidad media de `fsrs_cards`.
  2. Panel de "Top 10 epígrafes más fallados" con botón **"Lanzar test de rescate (20 preguntas)"**.
  3. Gráfico de evolución de nota en simulacros y carga diaria prevista de repasos FSRS a 14 días vista.
- **Criterio de cierre:** el dashboard permite decidir en menos de 10 segundos qué estudiar o repasar cada tarde.