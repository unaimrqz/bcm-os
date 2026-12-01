# BCM-OS — Arquitectura del Sistema de Estudio (Bomberos Comunidad de Madrid)

## 1. Objetivo
Plataforma personal modular (coste 0 €) para preparar la oposición a Bombero Especialista Conductor (CBCM), combinando:
1. Fuente de verdad inmutable: los 35 temas oficiales + `00. Correcciones 2026`.
2. Motor de tests tipo Tribunal CAM (140+6 preguntas, 146 min, penalización -1/3) conectado 1:1 al epígrafe exacto del temario.
3. Repetición espaciada SOTA mediante `ts-fsrs` (alimentada automáticamente por fallos y flashcards de legislación).
4. Pipeline agéntico automatizado (BOCM, Sede CAM, ASEM 112 y YouTube RSS/Shorts) con bandeja de curación antes de tocar la BD oficial.

## 2. Stack Tecnológico
- **Frontend:** React 18 + Vite + TypeScript + Tailwind CSS + Lucide Icons + `ts-fsrs`.
- **Backend / BD:** Supabase (PostgreSQL + `pgvector` para búsqueda semántica + Auth simple usuario único).
- **Pipelines / Agentes (Ingesta):** Python 3.11 + `pymupdf` (`fitz`) + `yt-dlp` + `beautifulsoup4` + Gemini API (`gemini-2.5-flash` para clasificación JSON).
- **Orquestación:** GitHub Actions (cron diario para BOCM/Sede y cada 48h para YouTube RSS).
- **Hosting:** Vercel (frontend).

## 3. Estructura Modular del Repositorio
/
├── docs/
│   ├── ARCHITECTURE.md      # Este archivo (reglas invariables)
│   ├── DATABASE.sql         # Esquema único de verdad en Supabase
│   └── ROADMAP.md           # Tickets atómicos para Antigravity
├── pipelines/
│   ├── pdf_ingestor/        # Parseo de los 35 PDFs oficiales a temas + epígrafes + embeddings
│   ├── radar_oficial/       # Hash-diff de Sede CAM, ASEM 112 y búsqueda diaria BOCM
│   ├── radar_youtube/       # Lectura RSS + transcripción yt-dlp + extracción JSON con Gemini
│   └── requirements.txt
└── web/
    └── src/
        ├── lib/             # Cliente Supabase, wrapper ts-fsrs, tipos TS generados
        └── features/
            ├── temario/     # Visor por tema/epígrafe, notas, mnemotecnia, correcciones 2026
            ├── tests/       # Constructor de tests, simulacros cronometrados, revisión enlazada
            ├── fsrs/        # Cola diaria de repaso espaciado (Again/Hard/Good/Easy)
            ├── radar/       # Bandeja de alertas BOCM/YouTube con botón "Promover a Pregunta/Nota"
            └── analytics/   # Mapa de calor de dominio por tema/epígrafe y curva de retención

## 4. Invariantes de Ingeniería (Reglas para Agentes en Antigravity)
1. **Trazabilidad obligatoria:** Toda pregunta activa en `preguntas` debe apuntar a un `tema_id` y, siempre que exista, al `epigrafe_id` exacto con `cita_literal`.
2. **Aislamiento de la ingesta automática:** Los scripts de `pipelines/radar_*` NUNCA escriben en `temas`, `epigrafes` ni `preguntas` directamente. Todo aterriza en `radar_items` con `status = 'pending'` para validación en 1 clic desde la WebApp.
3. **Acoplamiento Test -> FSRS:** Responder incorrectamente o marcar como "Dudosa" una pregunta en un test crea o resetea automáticamente su tarjeta en `fsrs_cards` (sin duplicados por `pregunta_id`).
4. **Cero acoplamiento entre módulos:** Cada carpeta de `src/features/` solo importa de `src/lib/` y de sus propios componentes internos. Un agente en Antigravity solo edita el módulo asignado en su ticket.