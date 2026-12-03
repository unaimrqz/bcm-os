import type {
  OpcionRespuesta,
  Pregunta,
  PreguntaDificultad,
  PreguntaOrigen,
  RespuestaUsuario,
  SesionTest,
  SesionTestModo,
  Tema,
  TemaBloque,
} from '../../lib/database.types';

export type TestSelectionMode =
  | 'tema'
  | 'bloque'
  | 'epigrafe'
  | 'fallos'
  | 'trampas'
  | 'simulacro_cam';

export type CorrectionMode = 'estudio' | 'examen';

export type QuestionLimit = 10 | 20 | 30 | 50 | 'all';

export type OrigenFilter = 'todos' | PreguntaOrigen;

export type TestsHubTab =
  | 'configurar'
  | 'psicotecnicos'
  | 'dominio'
  | 'historial'
  | 'importar';

export interface EpigrafeFilterTarget {
  epigrafeId: string;
  temaId: number;
  codigoJerarquico: string;
  titulo: string;
}

export interface EpigrafeMeta {
  id: string;
  tema_id: number;
  codigo_jerarquico: string;
  titulo: string;
  pagina_pdf: number | null;
}

export interface EpigrafeFull {
  id: string;
  tema_id: number;
  codigo_jerarquico: string;
  titulo: string;
  contenido_md: string;
  pagina_pdf: number | null;
  correccion_oficial: string | null;
}

export interface PreguntaSummaryRow {
  id: string;
  tema_id: number;
  epigrafe_id: string | null;
  origen: PreguntaOrigen;
  es_trampa_literal: boolean | null;
}

export interface TestCatalogData {
  temas: Tema[];
  activeQuestions: PreguntaSummaryRow[];
  failedQuestionIds: string[];
  epigrafesWithQuestions: EpigrafeMeta[];
}

export interface TestConfig {
  selectionMode: TestSelectionMode;
  selectedTemaIds: number[];
  selectedBloque: TemaBloque;
  epigrafeTarget: EpigrafeFilterTarget | null;
  origenFilter: OrigenFilter;
  questionLimit: QuestionLimit;
  correctionMode: CorrectionMode;
}

export interface AnswerDraft {
  respuesta: OpcionRespuesta | null;
  marcadaDudosa: boolean;
  confirmed: boolean;
  tiempoMs: number;
}

export interface CamScoreSummary {
  total: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  puntuacionNeta: number;
  notaSobre10: number;
  porcentajeAcierto: number;
  porcentajeContestadas: number;
}

export interface BreakdownRow {
  key: string;
  code: string;
  label: string;
  temaId: number;
  epigrafeId: string | null;
  total: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  puntuacionNeta: number;
  notaSobre10: number;
}

export interface ReviewedQuestionItem {
  pregunta: Pregunta;
  epigrafe: EpigrafeMeta | null;
  respuestaDada: OpcionRespuesta | null;
  esCorrecta: boolean | null;
  marcadaDudosa: boolean;
  tiempoMs: number | null;
}

export interface CompletedSessionData {
  sesionId: string | null;
  saved: boolean;
  saveError: string | null;
  modo: SesionTestModo;
  temasIncluidos: number[];
  duracionSegundos: number;
  createdAt: string;
  finishedAt: string;
  items: ReviewedQuestionItem[];
}

export interface HistorySessionDetail {
  sesion: SesionTest;
  items: ReviewedQuestionItem[];
  respuestasRaw: RespuestaUsuario[];
}

export interface ValidatedImportPregunta {
  tema_id: number;
  epigrafe_id: string | null;
  enunciado: string;
  opcion_a: string;
  opcion_b: string;
  opcion_c: string;
  opcion_d: string;
  correcta: OpcionRespuesta;
  explicacion: string;
  cita_literal: string | null;
  origen: PreguntaOrigen;
  es_trampa_literal: boolean;
  dificultad: PreguntaDificultad;
}

export const SIMULACRO_CAM_TOTAL = 146; // 140 + 6 reserva
export const SIMULACRO_CAM_MINUTES = 146;
export const CAM_PENALTY_FACTOR = 0.333;

export const BLOQUE_ORDER: TemaBloque[] = [
  'legislacion',
  'tecnico',
  'operativo',
];

export const BLOQUE_LABELS: Record<
  TemaBloque,
  { codigo: string; titulo: string }
> = {
  legislacion: { codigo: 'Bloque I', titulo: 'Legislación' },
  tecnico: { codigo: 'Bloque II', titulo: 'Técnico' },
  operativo: { codigo: 'Bloque III', titulo: 'Operativo' },
};

export const ORIGEN_LABELS: Record<PreguntaOrigen, string> = {
  oficial_tribunal: 'Tribunal CAM',
  ia_trampa: 'IA Trampa',
  radar_academia: 'Academia',
  propia: 'Propia',
};

export const SESION_MODO_LABELS: Record<SesionTestModo, string> = {
  tema: 'Por tema',
  simulacro_cam: 'Simulacro CAM',
  fallos: 'Repaso fallos',
  trampas: 'Trampas literales',
  mixto: 'Bloque / Mixto',
};

export const OPCION_LETTERS: OpcionRespuesta[] = ['A', 'B', 'C', 'D'];

export function formatTemaNumber(id: number): string {
  return String(id).padStart(2, '0');
}

export function getPreguntaOptionText(
  pregunta: Pregunta,
  option: OpcionRespuesta
): string {
  switch (option) {
    case 'A':
      return pregunta.opcion_a;
    case 'B':
      return pregunta.opcion_b;
    case 'C':
      return pregunta.opcion_c;
    case 'D':
      return pregunta.opcion_d;
  }
}

export function mapSelectionModeToDbModo(
  mode: TestSelectionMode
): SesionTestModo {
  switch (mode) {
    case 'tema':
    case 'epigrafe':
      return 'tema';
    case 'bloque':
      return 'mixto';
    case 'fallos':
      return 'fallos';
    case 'trampas':
      return 'trampas';
    case 'simulacro_cam':
      return 'simulacro_cam';
  }
}
