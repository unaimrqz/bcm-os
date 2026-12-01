-- Ejecutar en Supabase SQL Editor
create extension if not exists "uuid-ossp";
create extension if not exists vector;

-- ==========================================
-- 1. TEMARIO OFICIAL (FUENTE DE VERDAD)
-- ==========================================
create table temas (
  id smallint primary key check (id between 1 and 35),
  bloque text not null check (bloque in ('legislacion', 'tecnico', 'operativo')),
  titulo text not null,
  version_pdf text default '2026',
  peso_examen_estimado numeric(4,2) default 0,
  updated_at timestamptz default now()
);

create table epigrafes (
  id uuid primary key default uuid_generate_v4(),
  tema_id smallint not null references temas(id) on delete cascade,
  orden int not null,
  codigo_jerarquico text not null,         -- ej: '6.1.2'
  titulo text not null,
  contenido_md text not null,              -- Texto oficial limpio extraído del PDF
  pagina_pdf int,
  correccion_oficial text,                 -- Cruce desde '00. Correcciones 2026.pdf'
  notas_personales text,                   -- Tus apuntes / fórmulas / comentarios
  mnemotecnia text,                        -- Reglas propias o destiladas del radar
  embedding vector(768),                   -- Para búsqueda semántica y deduplicación
  updated_at timestamptz default now(),
  unique (tema_id, codigo_jerarquico)
);

create index idx_epigrafes_tema on epigrafes(tema_id, orden);

-- ==========================================
-- 2. BANCO DE PREGUNTAS Y MOTOR DE TESTS
-- ==========================================
create table preguntas (
  id uuid primary key default uuid_generate_v4(),
  tema_id smallint not null references temas(id) on delete cascade,
  epigrafe_id uuid references epigrafes(id) on delete set null,
  enunciado text not null,
  opcion_a text not null,
  opcion_b text not null,
  opcion_c text not null,
  opcion_d text not null,
  correcta char(1) not null check (correcta in ('A', 'B', 'C', 'D')),
  explicacion text not null,
  cita_literal text,                       -- Frase exacta del PDF que justifica la respuesta
  origen text not null check (origen in ('oficial_tribunal', 'ia_trampa', 'radar_academia', 'propia')),
  es_trampa_literal boolean default false, -- True si ataca plazos, "podrá/deberá", excepciones
  dificultad smallint default 3 check (dificultad between 1 and 5),
  estado text not null default 'activa' check (estado in ('activa', 'borrador', 'anulada')),
  hash_dedup text unique,                  -- SHA256 normalizado del enunciado
  created_at timestamptz default now()
);

create index idx_preguntas_tema_estado on preguntas(tema_id, estado);
create index idx_preguntas_epigrafe on preguntas(epigrafe_id);

create table sesiones_test (
  id uuid primary key default uuid_generate_v4(),
  modo text not null check (modo in ('tema', 'simulacro_cam', 'fallos', 'trampas', 'mixto')),
  temas_incluidos smallint[],
  total_preguntas int not null,
  aciertos int default 0,
  fallos int default 0,
  blancos int default 0,
  penalizacion_factor numeric(4,3) default 0.333, -- Estándar CAM (-1/3)
  nota_sobre_10 numeric(5,2),
  duracion_segundos int,
  created_at timestamptz default now(),
  finished_at timestamptz
);

create table respuestas_usuario (
  id uuid primary key default uuid_generate_v4(),
  sesion_id uuid not null references sesiones_test(id) on delete cascade,
  pregunta_id uuid not null references preguntas(id) on delete cascade,
  respuesta_dada char(1) check (respuesta_dada in ('A', 'B', 'C', 'D') or respuesta_dada is null),
  es_correcta boolean,
  marcada_dudosa boolean default false,
  tiempo_ms int,
  created_at timestamptz default now()
);

create index idx_respuestas_pregunta on respuestas_usuario(pregunta_id, created_at desc);

-- ==========================================
-- 3. MOTOR FSRS (REPETICIÓN ESPACIADA SOTA)
-- ==========================================
create table fsrs_cards (
  id uuid primary key default uuid_generate_v4(),
  tipo text not null check (tipo in ('pregunta', 'flashcard_cloze')),
  pregunta_id uuid unique references preguntas(id) on delete cascade,
  epigrafe_id uuid references epigrafes(id) on delete cascade,
  anverso text,                            -- Solo si tipo = 'flashcard_cloze'
  reverso text,                            -- Solo si tipo = 'flashcard_cloze'
  -- Campos nativos compatibles 1:1 con ts-fsrs
  due timestamptz not null default now(),
  stability double precision not null default 0,
  difficulty double precision not null default 0,
  elapsed_days int not null default 0,
  scheduled_days int not null default 0,
  reps int not null default 0,
  lapses int not null default 0,
  state smallint not null default 0 check (state between 0 and 3), -- 0:New, 1:Learning, 2:Review, 3:Relearning
  last_review timestamptz,
  created_at timestamptz default now()
);

create index idx_fsrs_due on fsrs_cards(due asc);

-- ==========================================
-- 4. PIPELINE AGÉNTICO (RADAR OFICIAL + YOUTUBE)
-- ==========================================
create table radar_fuentes (
  id uuid primary key default uuid_generate_v4(),
  nombre text not null,                    -- ej: 'Sede CAM', 'Formación Ninja', 'Academia Central'
  tipo text not null check (tipo in ('web_oficial', 'bocm', 'youtube_channel')),
  url_o_channel_id text not null unique,
  activo boolean default true,
  ultimo_hash_o_id text,                   -- Hash HTML o último video_id procesado
  ultima_revision timestamptz
);

create table radar_items (
  id uuid primary key default uuid_generate_v4(),
  fuente_id uuid references radar_fuentes(id) on delete set null,
  external_id text unique,                 -- video_id de YouTube o hash de publicación oficial
  categoria text not null check (categoria in (
    'alerta_convocatoria',
    'pregunta_extraida',
    'tecnica_mnemotecnia',
    'reforma_normativa',
    'idea_ux_plataforma'
  )),
  titulo text not null,
  url_origen text,
  resumen_md text not null,
  payload_json jsonb default '{}'::jsonb,  -- Si es pregunta: enunciado/opciones/correcta; si es OEP: fechas/plazas
  tema_sugerido_id smallint references temas(id) on delete set null,
  prioridad smallint default 2 check (prioridad between 1 and 3), -- 1: Crítica (OEP/Tribunal)
  status text not null default 'pending' check (status in ('pending', 'approved', 'archived')),
  published_at timestamptz,
  created_at timestamptz default now()
);

create index idx_radar_status_prio on radar_items(status, prioridad, created_at desc);

-- ==========================================
-- 5. SEED INICIAL DE LOS 35 TEMAS OFICIALES CBCM
-- ==========================================
insert into temas (id, bloque, titulo) values
  (1, 'legislacion', 'La Función Pública'),
  (2, 'legislacion', 'Igualdad'),
  (3, 'legislacion', 'PRL y EPI'),
  (4, 'legislacion', 'Decreto Legislativo 1/2006 (Servicios de Prevención y Extinción)'),
  (5, 'legislacion', 'Sistema Nacional de Protección Civil (SNPC)'),
  (6, 'legislacion', 'PLATERCAM'),
  (7, 'legislacion', 'CTE DB-SI (Seguridad en caso de incendio)'),
  (8, 'legislacion', 'Territorio y Red de infraestructuras de la CM'),
  (9, 'legislacion', 'Organización del CBCM'),
  (10, 'tecnico', 'Mecánica básica'),
  (11, 'tecnico', 'Comunicaciones'),
  (12, 'tecnico', 'Soporte Vital Básico I'),
  (13, 'tecnico', 'Soporte Vital Básico II'),
  (14, 'tecnico', 'Psicología para intervinientes'),
  (15, 'tecnico', 'Hidráulica'),
  (16, 'tecnico', 'Naturaleza del fuego, métodos de extinción y agentes extintores'),
  (17, 'operativo', 'Incendios en la edificación I'),
  (18, 'operativo', 'Incendios en la edificación II'),
  (19, 'operativo', 'Incendios de Vegetación I'),
  (20, 'operativo', 'Incendios de Vegetación II'),
  (21, 'operativo', 'RBQ I'),
  (22, 'operativo', 'RBQ II'),
  (23, 'operativo', 'Construcción I'),
  (24, 'operativo', 'Construcción II'),
  (25, 'operativo', 'Rescate en Accidentes de Tráfico I (RAT I)'),
  (26, 'operativo', 'Rescate en Accidentes de Tráfico II (RAT II)'),
  (27, 'operativo', 'Trabajos verticales'),
  (28, 'operativo', 'Riesgo Eléctrico'),
  (29, 'operativo', 'Suministros de gas'),
  (30, 'operativo', 'Intervenciones con abejas'),
  (31, 'operativo', 'Ascensores y aperturas forzosas'),
  (32, 'operativo', 'Apeos de arbolado'),
  (33, 'operativo', 'Actuación en Conductas Autolíticas'),
  (34, 'operativo', 'Rescate acuático'),
  (35, 'operativo', 'Conducción segura en emergencias')
on conflict (id) do nothing;