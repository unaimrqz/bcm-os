export type PsicoOptionLetter = 'A' | 'B' | 'C' | 'D';

export const PSICO_OPTION_LETTERS: readonly PsicoOptionLetter[] = [
  'A',
  'B',
  'C',
  'D',
] as const;

export type PsicoAptitudId =
  | 'series_numericas'
  | 'series_alfabeticas'
  | 'calculo_numerico'
  | 'espacial_abstracto'
  | 'atencion_percepcion'
  | 'verbal_ortografia';

export const PSICO_APTITUD_ORDER: readonly PsicoAptitudId[] = [
  'series_numericas',
  'series_alfabeticas',
  'calculo_numerico',
  'espacial_abstracto',
  'atencion_percepcion',
  'verbal_ortografia',
] as const;

export const ALGORITHMIC_APTITUDES: readonly PsicoAptitudId[] = [
  'series_numericas',
  'series_alfabeticas',
  'calculo_numerico',
  'espacial_abstracto',
  'atencion_percepcion',
] as const;

export interface PsicoAptitudMeta {
  id: PsicoAptitudId;
  shortLabel: string;
  label: string;
  description: string;
  code: string;
}

export const PSICO_APTITUD_META: Record<PsicoAptitudId, PsicoAptitudMeta> = {
  series_numericas: {
    id: 'series_numericas',
    code: 'NUM',
    shortLabel: 'Series numéricas',
    label: 'Series numéricas',
    description:
      'Progresiones aritméticas, geométricas, 2.º orden, alternadas, combinadas y Fibonacci.',
  },
  series_alfabeticas: {
    id: 'series_alfabeticas',
    code: 'ALF',
    shortLabel: 'Alfabéticas (Ñ)',
    label: 'Series alfabéticas y alfanuméricas',
    description:
      'Alfabeto español de 27 letras (con Ñ), saltos constantes, inversos, crecientes y pares.',
  },
  calculo_numerico: {
    id: 'calculo_numerico',
    code: 'CAL',
    shortLabel: 'Cálculo ágil',
    label: 'Cálculo ágil y razonamiento numérico',
    description:
      'Porcentajes encadenados, reglas de tres directa/inversa, caudales/unidades y ecuaciones.',
  },
  espacial_abstracto: {
    id: 'espacial_abstracto',
    code: 'ESP',
    shortLabel: 'Espacial y abstracto',
    label: 'Razonamiento espacial y abstracto',
    description:
      'Rotaciones 90°/180°/270°, simetrías axiales, matrices 3×3 y series de dominó en SVG.',
  },
  atencion_percepcion: {
    id: 'atencion_percepcion',
    code: 'ATE',
    shortLabel: 'Atención y percepción',
    label: 'Atención, percepción y fatiga',
    description:
      'Comparación de códigos, identificación exacta, conteo en matriz y tablas símbolo-dígito.',
  },
  verbal_ortografia: {
    id: 'verbal_ortografia',
    code: 'VER',
    shortLabel: 'Verbal y ortografía',
    label: 'Aptitud verbal y ortografía RAE',
    description:
      'Sinónimos/antónimos cultos, analogías, término excluido, ortografía y tildes RAE.',
  },
};

/**
 * Alfabeto español oficial de 27 letras (incluyendo la Ñ en posición 15, índice 14).
 */
export const SPANISH_ALPHABET = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'Ñ',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
] as const;

export const PSICO_SIMULACRO_TITULARES = 40;
export const PSICO_SIMULACRO_RESERVA = 4;
export const PSICO_SIMULACRO_TOTAL =
  PSICO_SIMULACRO_TITULARES + PSICO_SIMULACRO_RESERVA; // 44
export const PSICO_SIMULACRO_MINUTES = 44;
export const PSICO_TARGET_SEC_PER_QUESTION = 60;
export const PSICO_STORAGE_KEY = 'bcm_psico_history_v1';

export type PsicoSessionMode = 'simulacro_cam' | 'entrenamiento';
export type PsicoCorrectionMode = 'estudio' | 'examen';
export type PsicoQuestionCount = 10 | 20 | 30 | 44;

export const PSICO_QUESTION_COUNTS: readonly PsicoQuestionCount[] = [
  10,
  20,
  30,
  44,
] as const;

export type PsicoVisualStimulus =
  | {
      kind: 'sequence_strip';
      tokens: string[];
      note?: string;
    }
  | {
      kind: 'svg';
      svg: string;
      caption?: string;
    }
  | {
      kind: 'code_pair';
      labelA: string;
      codeA: string;
      labelB: string;
      codeB: string;
    }
  | {
      kind: 'code_single';
      label: string;
      code: string;
    }
  | {
      kind: 'symbol_matrix';
      rows: string[][];
      targetSymbol: string;
    }
  | {
      kind: 'lookup_table';
      pairs: Array<{ symbol: string; digit: string }>;
      queryLabel: string;
      query: string;
    };

export interface PsicoQuestion {
  id: string;
  aptitud: PsicoAptitudId;
  subtipo: string;
  subtipoLabel: string;
  enunciado: string;
  visual?: PsicoVisualStimulus;
  opciones: Record<PsicoOptionLetter, string>;
  optionSvgs?: Record<PsicoOptionLetter, string>;
  optionCanonicalKeys?: Record<PsicoOptionLetter, string>;
  correcta: PsicoOptionLetter;
  explicacion: string;
  esReserva?: boolean;
  reservaNumero?: number;
}

export interface PsicoAnswerDraft {
  respuesta: PsicoOptionLetter | null;
  marcadaDudosa: boolean;
  confirmed: boolean;
  tiempoMs: number;
}

export interface PsicoReviewedItem {
  question: PsicoQuestion;
  respuestaDada: PsicoOptionLetter | null;
  esCorrecta: boolean | null;
  marcadaDudosa: boolean;
  tiempoMs: number;
}

export interface PsicoScoreSummary {
  total: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  puntuacionNeta: number;
  notaSobre10: number;
  porcentajeAcierto: number;
  porcentajeContestadas: number;
}

export interface PsicoAptitudBreakdown {
  aptitud: PsicoAptitudId;
  total: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  puntuacionNeta: number;
  notaSobre10: number;
  precisionPct: number;
  avgTimeMs: number;
}

export interface PsicoSessionRecord {
  id: string;
  modo: PsicoSessionMode;
  correctionMode: PsicoCorrectionMode;
  aptitudesIncluidas: PsicoAptitudId[];
  createdAt: string;
  finishedAt: string;
  duracionSegundos: number;
  score: PsicoScoreSummary;
  avgTimeMs: number;
  byAptitud: PsicoAptitudBreakdown[];
  items: PsicoReviewedItem[];
}

export interface PsicoTrainingConfig {
  selectedAptitudes: PsicoAptitudId[];
  questionCount: PsicoQuestionCount;
  correctionMode: PsicoCorrectionMode;
}

export interface PsicoAptitudGlobalStat {
  aptitud: PsicoAptitudId;
  total: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  precisionPct: number | null;
  avgTimeMs: number | null;
}

export interface PsicoGlobalAnalytics {
  totalSessions: number;
  totalQuestions: number;
  averageNotaCam: number | null;
  averageSecPerQuestion: number | null;
  globalAccuracyPct: number | null;
  aptitudStats: PsicoAptitudGlobalStat[];
  weakestAptitud: PsicoAptitudId;
  weakestReason: 'lowest_accuracy' | 'slowest_pace' | 'unpracticed';
}
