import type {
  FsrsCardRow,
  OpcionRespuesta,
  PreguntaDificultad,
  PreguntaOrigen,
  TemaBloque,
} from './database.types';
import {
  computeCardRetrievability,
  isFsrsCardOverdue,
  isFsrsCardPending,
} from './fsrs';
import { isSupabaseConfigured, supabase } from './supabase';

const PAGE_SIZE = 1000;

/**
 * Umbrales de fluidez basados en el ritmo oficial CAM (60s/pregunta)
 * y evidencia de fluidez de recuperación (recuerdo rápido y seguro vs lento/dudoso).
 */
export const FAST_CONFIDENT_MS = 25_000;
export const SLOW_HESITANT_MS = 45_000;
export const DEFAULT_OPTIMAL_SESSION_SIZE = 20;

export const LEARNING_BLOQUE_ORDER: TemaBloque[] = [
  'legislacion',
  'tecnico',
  'operativo',
];

export const LEARNING_BLOQUE_LABELS: Record<
  TemaBloque,
  { codigo: string; short: string; titulo: string }
> = {
  legislacion: { codigo: 'Bloque I', short: 'B.I', titulo: 'Legislación' },
  tecnico: { codigo: 'Bloque II', short: 'B.II', titulo: 'Técnico' },
  operativo: { codigo: 'Bloque III', short: 'B.III', titulo: 'Operativo' },
};

export interface LearningTemaRow {
  id: number;
  bloque: TemaBloque;
  titulo: string;
  peso_examen_estimado: number | null;
}

export interface LearningEpigrafeRow {
  id: string;
  tema_id: number;
  orden: number;
  codigo_jerarquico: string;
  titulo: string;
}

export interface LearningPreguntaRow {
  id: string;
  tema_id: number;
  epigrafe_id: string | null;
  origen: PreguntaOrigen;
  es_trampa_literal: boolean | null;
  dificultad: PreguntaDificultad | null;
  cita_literal: string | null;
  enunciado: string;
}

export interface LearningRespuestaRow {
  id: string;
  pregunta_id: string;
  respuesta_dada: OpcionRespuesta | null;
  es_correcta: boolean | null;
  marcada_dudosa: boolean | null;
  tiempo_ms: number | null;
  created_at: string | null;
}

export interface FailedQuoteHighlight {
  preguntaId: string;
  temaId: number;
  epigrafeId: string | null;
  citaLiteral: string;
  enunciado: string;
  isHighConfidenceError: boolean;
  failedAt: string | null;
}

export interface EpigrafeMasteryMetrics {
  epigrafeId: string;
  temaId: number;
  codigoJerarquico: string;
  titulo: string;
  activeQuestions: number;
  officialQuestions: number;
  trampaQuestions: number;
  answeredAttempts: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  highConfidenceErrors: number;
  failedDistinctQuestions: number;
  avgTimeMs: number | null;
  avgFluency: number | null;
  notaCamMedia: number | null;
  avgRetrievability: number | null;
  fsrsDueCount: number;
  fsrsOverdueCount: number;
  masteryPct: number | null;
  officialWeight: number;
  roiScore: number;
}

export interface TemaMasteryMetrics {
  temaId: number;
  bloque: TemaBloque;
  titulo: string;
  activeQuestions: number;
  officialQuestions: number;
  trampaQuestions: number;
  answeredAttempts: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  highConfidenceErrors: number;
  failedDistinctQuestions: number;
  avgTimeMs: number | null;
  avgFluency: number | null;
  notaCamMedia: number | null;
  avgRetrievability: number | null;
  fsrsDueCount: number;
  fsrsOverdueCount: number;
  masteryPct: number | null;
  officialWeight: number;
  roiScore: number;
  weakestEpigrafe: {
    epigrafeId: string;
    codigoJerarquico: string;
    titulo: string;
    masteryPct: number | null;
    roiScore: number;
    activeQuestions: number;
  } | null;
  epigrafes: EpigrafeMasteryMetrics[];
}

export type OptimalItemBucket = 'hipercorreccion' | 'repaso' | 'alto_roi';

export interface OptimalSessionItem {
  questionId: string;
  temaId: number;
  epigrafeId: string | null;
  bloque: TemaBloque;
  bucket: OptimalItemBucket;
  priorityScore: number;
  isHighConfidenceError: boolean;
}

export interface OptimalDailySessionPlan {
  questionIds: string[];
  items: OptimalSessionItem[];
  counts: {
    total: number;
    hipercorreccion: number;
    repaso: number;
    altoRoi: number;
  };
  bloqueDistribution: Record<TemaBloque, number>;
  estimatedMinutes: number;
}

export interface LearningAnalyticsSnapshot {
  computedAt: string;
  totalActiveQuestions: number;
  totalOfficialQuestions: number;
  totalEvaluatedTemas: number;
  globalMasteryPct: number | null;
  globalNotaCam: number | null;
  globalAvgTimeMs: number | null;
  totalHighConfidenceErrors: number;
  temas: TemaMasteryMetrics[];
  temasById: Record<number, TemaMasteryMetrics>;
  epigrafesById: Record<string, EpigrafeMasteryMetrics>;
  topWeakestTarget: {
    temaId: number;
    temaTitulo: string;
    epigrafeId: string | null;
    codigoJerarquico: string | null;
    epigrafeTitulo: string | null;
    masteryPct: number | null;
    roiScore: number;
    activeQuestions: number;
  } | null;
  optimalSession: OptimalDailySessionPlan;
  failedQuotesByTema: Record<number, FailedQuoteHighlight[]>;
  failedQuotesByEpigrafe: Record<string, FailedQuoteHighlight[]>;
}

export interface MetacognitiveInputItem {
  preguntaId: string;
  respuestaDada: OpcionRespuesta | null;
  esCorrecta: boolean | null;
  marcadaDudosa: boolean;
  tiempoMs: number | null;
}

export interface MetacognitiveCalibration {
  total: number;
  fastConfidentCorrect: number;
  slowOrDoubtfulCorrect: number;
  highConfidenceErrors: number;
  doubtfulErrors: number;
  blanks: number;
  avgTimeMs: number | null;
  avgCorrectTimeMs: number | null;
  avgErrorTimeMs: number | null;
  fastHitSharePct: number | null;
  highConfidenceErrorIds: string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Factor de fluidez (0.62–1.0) para aciertos:
 * - Aciertos rápidos y seguros (<= 20s, sin marcar dudosa): 1.0
 * - Aciertos lentos (> 25s–45s+): decae suavemente hasta 0.62
 * - Aciertos marcados como dudosos: penalizados a 0.72 como máximo
 */
export function computeAnswerFluencyFactor(
  tiempoMs: number | null,
  marcadaDudosa: boolean
): number {
  let timeFactor = 0.9;
  if (tiempoMs !== null && Number.isFinite(tiempoMs) && tiempoMs > 0) {
    if (tiempoMs <= 20_000) {
      timeFactor = 1.0;
    } else if (tiempoMs <= SLOW_HESITANT_MS) {
      const ratio = (tiempoMs - 20_000) / (SLOW_HESITANT_MS - 20_000);
      timeFactor = 1.0 - ratio * 0.22; // 1.0 -> 0.78
    } else {
      const extraRatio = clamp((tiempoMs - SLOW_HESITANT_MS) / 45_000, 0, 1);
      timeFactor = 0.78 - extraRatio * 0.16; // 0.78 -> 0.62
    }
  }

  if (marcadaDudosa) {
    return Math.min(timeFactor, 0.72);
  }
  return timeFactor;
}

/**
 * Calcula la calibración metacognitiva de una sesión de test (o conjunto de respuestas).
 */
export function computeMetacognitiveCalibration(
  items: readonly MetacognitiveInputItem[]
): MetacognitiveCalibration {
  let fastConfidentCorrect = 0;
  let slowOrDoubtfulCorrect = 0;
  let highConfidenceErrors = 0;
  let doubtfulErrors = 0;
  let blanks = 0;
  let allTimeSum = 0;
  let allTimeCount = 0;
  let correctTimeSum = 0;
  let correctTimeCount = 0;
  let errorTimeSum = 0;
  let errorTimeCount = 0;
  const highConfidenceErrorIds: string[] = [];

  for (const item of items) {
    const validTime =
      item.tiempoMs !== null &&
      Number.isFinite(item.tiempoMs) &&
      item.tiempoMs > 0
        ? item.tiempoMs
        : null;

    if (validTime !== null) {
      allTimeSum += validTime;
      allTimeCount += 1;
    }

    if (item.respuestaDada === null) {
      blanks += 1;
      continue;
    }

    if (item.esCorrecta) {
      if (validTime !== null) {
        correctTimeSum += validTime;
        correctTimeCount += 1;
      }
      const isSlow = validTime !== null && validTime > FAST_CONFIDENT_MS;
      if (item.marcadaDudosa || isSlow) {
        slowOrDoubtfulCorrect += 1;
      } else {
        fastConfidentCorrect += 1;
      }
    } else {
      if (validTime !== null) {
        errorTimeSum += validTime;
        errorTimeCount += 1;
      }
      if (item.marcadaDudosa) {
        doubtfulErrors += 1;
      } else {
        highConfidenceErrors += 1;
        highConfidenceErrorIds.push(item.preguntaId);
      }
    }
  }

  const totalCorrect = fastConfidentCorrect + slowOrDoubtfulCorrect;

  return {
    total: items.length,
    fastConfidentCorrect,
    slowOrDoubtfulCorrect,
    highConfidenceErrors,
    doubtfulErrors,
    blanks,
    avgTimeMs: allTimeCount > 0 ? allTimeSum / allTimeCount : null,
    avgCorrectTimeMs:
      correctTimeCount > 0 ? correctTimeSum / correctTimeCount : null,
    avgErrorTimeMs: errorTimeCount > 0 ? errorTimeSum / errorTimeCount : null,
    fastHitSharePct:
      totalCorrect > 0
        ? Math.round((fastConfidentCorrect / totalCorrect) * 100)
        : null,
    highConfidenceErrorIds,
  };
}

interface RawLearningDataset {
  temas: LearningTemaRow[];
  epigrafes: LearningEpigrafeRow[];
  preguntas: LearningPreguntaRow[];
  respuestas: LearningRespuestaRow[];
  fsrsCards: FsrsCardRow[];
}

interface BucketAccumulator {
  activeQuestions: number;
  officialQuestions: number;
  trampaQuestions: number;
  answeredAttempts: number;
  aciertos: number;
  fallos: number;
  blancos: number;
  fluencySum: number;
  timeSum: number;
  timeCount: number;
  highConfidenceErrors: number;
  failedQuestionIds: Set<string>;
  rSum: number;
  rCount: number;
  fsrsDueCount: number;
  fsrsOverdueCount: number;
}

function createEmptyAccumulator(): BucketAccumulator {
  return {
    activeQuestions: 0,
    officialQuestions: 0,
    trampaQuestions: 0,
    answeredAttempts: 0,
    aciertos: 0,
    fallos: 0,
    blancos: 0,
    fluencySum: 0,
    timeSum: 0,
    timeCount: 0,
    highConfidenceErrors: 0,
    failedQuestionIds: new Set<string>(),
    rSum: 0,
    rCount: 0,
    fsrsDueCount: 0,
    fsrsOverdueCount: 0,
  };
}

function finalizeMasteryMetrics(
  acc: BucketAccumulator,
  officialWeight: number
): {
  avgTimeMs: number | null;
  avgFluency: number | null;
  notaCamMedia: number | null;
  avgRetrievability: number | null;
  masteryPct: number | null;
  roiScore: number;
} {
  const avgTimeMs = acc.timeCount > 0 ? acc.timeSum / acc.timeCount : null;
  const avgFluency = acc.aciertos > 0 ? acc.fluencySum / acc.aciertos : null;

  const hasAttempts = acc.answeredAttempts > 0;
  const camNetRatio = hasAttempts
    ? clamp((acc.aciertos - acc.fallos / 3) / acc.answeredAttempts, 0, 1)
    : null;
  const notaCamMedia =
    camNetRatio !== null ? Number((camNetRatio * 10).toFixed(2)) : null;

  const fluentCamRatio = hasAttempts
    ? clamp((acc.fluencySum - acc.fallos / 3) / acc.answeredAttempts, 0, 1)
    : null;

  const avgRetrievability = acc.rCount > 0 ? acc.rSum / acc.rCount : null;

  let masteryRatio: number | null = null;
  if (fluentCamRatio !== null && avgRetrievability !== null) {
    masteryRatio = 0.65 * fluentCamRatio + 0.35 * avgRetrievability;
  } else if (fluentCamRatio !== null) {
    masteryRatio = fluentCamRatio;
  } else if (avgRetrievability !== null) {
    masteryRatio = avgRetrievability;
  }

  const masteryPct =
    masteryRatio !== null ? Math.round(clamp(masteryRatio, 0, 1) * 100) : null;

  // Cálculo de ROI (0..100):
  // Prioriza alto peso oficial de tribunal, bajo dominio, baja recuperabilidad FSRS y fallos de alta confianza (hipercorrección).
  if (acc.activeQuestions === 0 && acc.fsrsDueCount === 0 && !hasAttempts) {
    return {
      avgTimeMs,
      avgFluency,
      notaCamMedia,
      avgRetrievability,
      masteryPct,
      roiScore: 0,
    };
  }

  const masteryGap = masteryRatio !== null ? 1 - masteryRatio : 0.55;
  const fsrsUrgency =
    avgRetrievability !== null
      ? clamp(1 - avgRetrievability + acc.fsrsOverdueCount * 0.08, 0, 1)
      : acc.fsrsDueCount > 0
        ? 0.45
        : 0.2;
  const hypercorrectionPressure = clamp(acc.highConfidenceErrors / 3, 0, 1);
  const volumePresence = acc.activeQuestions > 0 ? 1 : 0.35;

  const rawRoi =
    (0.32 * officialWeight +
      0.32 * masteryGap +
      0.16 * fsrsUrgency +
      0.2 * hypercorrectionPressure) *
    volumePresence;

  const roiScore = Math.round(clamp(rawRoi, 0, 1) * 100);

  return {
    avgTimeMs,
    avgFluency,
    notaCamMedia,
    avgRetrievability,
    masteryPct,
    roiScore,
  };
}

interface QuestionLearningState {
  pregunta: LearningPreguntaRow;
  bloque: TemaBloque;
  latestRespuesta: LearningRespuestaRow | null;
  totalAttempts: number;
  everFailed: boolean;
  latestIsWrong: boolean;
  isHighConfidenceError: boolean;
  latestWasSlowOrDoubtfulHit: boolean;
  fsrsCard: FsrsCardRow | null;
  fsrsRetrievability: number | null;
  isFsrsDue: boolean;
  isFsrsOverdue: boolean;
}

/**
 * Interleaves candidates across Bloques I, II y III evitando en lo posible
 * repetir el mismo tema en posiciones consecutivas.
 */
function interleaveByBloqueAndTema(
  selected: OptimalSessionItem[]
): OptimalSessionItem[] {
  if (selected.length <= 2) return selected;

  const queues: Record<TemaBloque, OptimalSessionItem[]> = {
    legislacion: [],
    tecnico: [],
    operativo: [],
  };

  for (const item of selected) {
    queues[item.bloque].push(item);
  }

  for (const bloque of LEARNING_BLOQUE_ORDER) {
    queues[bloque].sort((a, b) => b.priorityScore - a.priorityScore);
  }

  const ordered: OptimalSessionItem[] = [];
  let lastTemaId: number | null = null;
  let cursor = 0;

  while (ordered.length < selected.length) {
    let picked: OptimalSessionItem | null = null;

    // Intento 1: respetar rotación de bloques y evitar repetir el último tema
    for (let offset = 0; offset < LEARNING_BLOQUE_ORDER.length; offset += 1) {
      const bloque =
        LEARNING_BLOQUE_ORDER[(cursor + offset) % LEARNING_BLOQUE_ORDER.length];
      const queue = queues[bloque];
      if (queue.length === 0) continue;

      const diffTemaIdx = queue.findIndex((item) => item.temaId !== lastTemaId);
      if (diffTemaIdx !== -1) {
        [picked] = queue.splice(diffTemaIdx, 1);
        cursor = (cursor + offset + 1) % LEARNING_BLOQUE_ORDER.length;
        break;
      }
    }

    // Intento 2: si solo quedan preguntas del mismo tema, tomar la de mayor prioridad en rotación
    if (!picked) {
      for (let offset = 0; offset < LEARNING_BLOQUE_ORDER.length; offset += 1) {
        const bloque =
          LEARNING_BLOQUE_ORDER[
            (cursor + offset) % LEARNING_BLOQUE_ORDER.length
          ];
        const queue = queues[bloque];
        if (queue.length > 0) {
          picked = queue.shift() ?? null;
          cursor = (cursor + offset + 1) % LEARNING_BLOQUE_ORDER.length;
          break;
        }
      }
    }

    if (!picked) break;
    ordered.push(picked);
    lastTemaId = picked.temaId;
  }

  return ordered;
}

/**
 * Selecciona hasta `quota` elementos de una lista priorizada buscando equilibrio
 * entre los 3 bloques (I, II, III) cuando existan candidatos en múltiples bloques.
 */
function pickBalancedAcrossBloques(
  candidates: readonly OptimalSessionItem[],
  quota: number,
  alreadyPickedIds: Set<string>
): OptimalSessionItem[] {
  if (quota <= 0) return [];

  const available = candidates.filter((c) => !alreadyPickedIds.has(c.questionId));
  if (available.length === 0) return [];

  const byBloque: Record<TemaBloque, OptimalSessionItem[]> = {
    legislacion: [],
    tecnico: [],
    operativo: [],
  };

  for (const item of available) {
    byBloque[item.bloque].push(item);
  }

  for (const bloque of LEARNING_BLOQUE_ORDER) {
    byBloque[bloque].sort((a, b) => b.priorityScore - a.priorityScore);
  }

  const picked: OptimalSessionItem[] = [];
  let round = 0;

  while (picked.length < quota) {
    let addedInRound = false;
    for (let i = 0; i < LEARNING_BLOQUE_ORDER.length; i += 1) {
      if (picked.length >= quota) break;
      const bloque =
        LEARNING_BLOQUE_ORDER[(round + i) % LEARNING_BLOQUE_ORDER.length];
      const next = byBloque[bloque].shift();
      if (next) {
        picked.push(next);
        alreadyPickedIds.add(next.questionId);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }

  return picked;
}

export function buildOptimalDailySession(
  questionStates: readonly QuestionLearningState[],
  temasById: Record<number, TemaMasteryMetrics>,
  epigrafesById: Record<string, EpigrafeMasteryMetrics>,
  targetSize: number = DEFAULT_OPTIMAL_SESSION_SIZE
): OptimalDailySessionPlan {
  if (questionStates.length === 0 || targetSize <= 0) {
    return {
      questionIds: [],
      items: [],
      counts: { total: 0, hipercorreccion: 0, repaso: 0, altoRoi: 0 },
      bloqueDistribution: { legislacion: 0, tecnico: 0, operativo: 0 },
      estimatedMinutes: 0,
    };
  }

  const hyperPool: OptimalSessionItem[] = [];
  const reviewPool: OptimalSessionItem[] = [];
  const roiPool: OptimalSessionItem[] = [];

  for (const qState of questionStates) {
    const { pregunta, bloque } = qState;
    const epRoi = pregunta.epigrafe_id
      ? (epigrafesById[pregunta.epigrafe_id]?.roiScore ?? 0)
      : 0;
    const temaRoi = temasById[pregunta.tema_id]?.roiScore ?? 0;
    const baseRoi = Math.max(epRoi, temaRoi);
    const officialBonus = pregunta.origen === 'oficial_tribunal' ? 14 : 0;
    const trampaBonus = pregunta.es_trampa_literal ? 7 : 0;

    // 1. Cubo Hipercorrección / Fallos sin resolver
    if (qState.isHighConfidenceError || qState.latestIsWrong) {
      const hyperBonus = qState.isHighConfidenceError ? 45 : 22;
      const dueBonus = qState.isFsrsOverdue ? 12 : qState.isFsrsDue ? 6 : 0;
      hyperPool.push({
        questionId: pregunta.id,
        temaId: pregunta.tema_id,
        epigrafeId: pregunta.epigrafe_id,
        bloque,
        bucket: 'hipercorreccion',
        priorityScore:
          100 + hyperBonus + dueBonus + officialBonus + trampaBonus + baseRoi * 0.25,
        isHighConfidenceError: qState.isHighConfidenceError,
      });
      continue;
    }

    // 2. Cubo Repaso FSRS / Consolidación de fluidez
    const lowR =
      qState.fsrsRetrievability !== null && qState.fsrsRetrievability < 0.88;
    if (
      qState.isFsrsOverdue ||
      qState.isFsrsDue ||
      lowR ||
      qState.latestWasSlowOrDoubtfulHit ||
      qState.everFailed
    ) {
      const overdueBonus = qState.isFsrsOverdue
        ? 32
        : qState.isFsrsDue
          ? 18
          : 0;
      const rGapBonus =
        qState.fsrsRetrievability !== null
          ? (1 - qState.fsrsRetrievability) * 35
          : 0;
      const fluencyBonus = qState.latestWasSlowOrDoubtfulHit ? 16 : 0;
      const everFailedBonus = qState.everFailed ? 10 : 0;

      reviewPool.push({
        questionId: pregunta.id,
        temaId: pregunta.tema_id,
        epigrafeId: pregunta.epigrafe_id,
        bloque,
        bucket: 'repaso',
        priorityScore:
          50 +
          overdueBonus +
          rGapBonus +
          fluencyBonus +
          everFailedBonus +
          officialBonus +
          baseRoi * 0.25,
        isHighConfidenceError: false,
      });
      continue;
    }

    // 3. Cubo Nuevas / Refuerzo de alto ROI
    const unseenBonus = qState.totalAttempts === 0 ? 28 : 0;
    roiPool.push({
      questionId: pregunta.id,
      temaId: pregunta.tema_id,
      epigrafeId: pregunta.epigrafe_id,
      bloque,
      bucket: 'alto_roi',
      priorityScore:
        unseenBonus +
        baseRoi * 0.6 +
        officialBonus +
        trampaBonus +
        (pregunta.dificultad ?? 3) * 2,
      isHighConfidenceError: false,
    });
  }

  const effectiveTarget = Math.min(targetSize, questionStates.length);
  const pickedIds = new Set<string>();

  // Cuotas objetivo: ~40% hipercorrección/fallos, ~35% repaso/fluidez, ~25% alto ROI
  const hyperQuota = Math.round(effectiveTarget * 0.4);
  const reviewQuota = Math.round(effectiveTarget * 0.35);
  const roiQuota = Math.max(0, effectiveTarget - hyperQuota - reviewQuota);

  const selected: OptimalSessionItem[] = [];
  selected.push(...pickBalancedAcrossBloques(hyperPool, hyperQuota, pickedIds));
  selected.push(...pickBalancedAcrossBloques(reviewPool, reviewQuota, pickedIds));
  selected.push(...pickBalancedAcrossBloques(roiPool, roiQuota, pickedIds));

  // Rellenar cualquier hueco restante manteniendo prioridad: hipercorrección -> repaso -> alto ROI
  if (selected.length < effectiveTarget) {
    selected.push(
      ...pickBalancedAcrossBloques(
        hyperPool,
        effectiveTarget - selected.length,
        pickedIds
      )
    );
  }
  if (selected.length < effectiveTarget) {
    selected.push(
      ...pickBalancedAcrossBloques(
        reviewPool,
        effectiveTarget - selected.length,
        pickedIds
      )
    );
  }
  if (selected.length < effectiveTarget) {
    selected.push(
      ...pickBalancedAcrossBloques(
        roiPool,
        effectiveTarget - selected.length,
        pickedIds
      )
    );
  }

  const interleaved = interleaveByBloqueAndTema(selected);

  const counts = {
    total: interleaved.length,
    hipercorreccion: 0,
    repaso: 0,
    altoRoi: 0,
  };
  const bloqueDistribution: Record<TemaBloque, number> = {
    legislacion: 0,
    tecnico: 0,
    operativo: 0,
  };

  for (const item of interleaved) {
    bloqueDistribution[item.bloque] += 1;
    if (item.bucket === 'hipercorreccion') counts.hipercorreccion += 1;
    else if (item.bucket === 'repaso') counts.repaso += 1;
    else counts.altoRoi += 1;
  }

  return {
    questionIds: interleaved.map((i) => i.questionId),
    items: interleaved,
    counts,
    bloqueDistribution,
    estimatedMinutes:
      interleaved.length > 0 ? Math.max(1, Math.round(interleaved.length * 0.85)) : 0,
  };
}

/**
 * Función pura que construye toda la analítica de aprendizaje, mapa de dominio,
 * citas falladas y sesión óptima a partir de las filas descargadas de Supabase.
 */
export function computeLearningAnalytics(
  dataset: RawLearningDataset,
  now: Date = new Date()
): LearningAnalyticsSnapshot {
  const { temas, epigrafes, preguntas, respuestas, fsrsCards } = dataset;

  const temaRowById = new Map<number, LearningTemaRow>();
  for (const t of temas) {
    temaRowById.set(t.id, t);
  }

  const epigrafeRowById = new Map<string, LearningEpigrafeRow>();
  for (const ep of epigrafes) {
    epigrafeRowById.set(ep.id, ep);
  }

  const preguntaById = new Map<string, LearningPreguntaRow>();
  for (const q of preguntas) {
    preguntaById.set(q.id, q);
  }

  // Indexar respuestas por pregunta_id ordenadas de más reciente a más antigua
  const respuestasByPregunta = new Map<string, LearningRespuestaRow[]>();
  for (const r of respuestas) {
    const list = respuestasByPregunta.get(r.pregunta_id);
    if (list) list.push(r);
    else respuestasByPregunta.set(r.pregunta_id, [r]);
  }
  for (const list of respuestasByPregunta.values()) {
    list.sort((a, b) => {
      const aMs = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bMs = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bMs - aMs;
    });
  }

  // Indexar tarjetas FSRS por pregunta_id
  const fsrsByPregunta = new Map<string, FsrsCardRow>();
  for (const card of fsrsCards) {
    if (card.pregunta_id) {
      fsrsByPregunta.set(card.pregunta_id, card);
    }
  }

  // Acumuladores por tema y por epígrafe
  const temaAcc = new Map<number, BucketAccumulator>();
  for (const t of temas) {
    temaAcc.set(t.id, createEmptyAccumulator());
  }

  const epAcc = new Map<string, BucketAccumulator>();
  for (const ep of epigrafes) {
    epAcc.set(ep.id, createEmptyAccumulator());
  }

  let totalOfficialQuestions = 0;
  let globalTimeSum = 0;
  let globalTimeCount = 0;
  let globalAciertos = 0;
  let globalFallos = 0;
  let globalAttempts = 0;
  let totalHighConfidenceErrors = 0;

  const failedQuotesByTema: Record<number, FailedQuoteHighlight[]> = {};
  const failedQuotesByEpigrafe: Record<string, FailedQuoteHighlight[]> = {};
  const seenQuoteKeyByTema = new Map<number, Set<string>>();
  const seenQuoteKeyByEp = new Map<string, Set<string>>();

  const questionStates: QuestionLearningState[] = [];

  for (const q of preguntas) {
    const tAcc = temaAcc.get(q.tema_id);
    const eAcc = q.epigrafe_id ? epAcc.get(q.epigrafe_id) : undefined;

    if (tAcc) {
      tAcc.activeQuestions += 1;
      if (q.origen === 'oficial_tribunal') tAcc.officialQuestions += 1;
      if (q.es_trampa_literal) tAcc.trampaQuestions += 1;
    }
    if (eAcc) {
      eAcc.activeQuestions += 1;
      if (q.origen === 'oficial_tribunal') eAcc.officialQuestions += 1;
      if (q.es_trampa_literal) eAcc.trampaQuestions += 1;
    }
    if (q.origen === 'oficial_tribunal') {
      totalOfficialQuestions += 1;
    }

    const qResps = respuestasByPregunta.get(q.id) ?? [];
    const latestResp = qResps[0] ?? null;

    let everFailed = false;
    let latestFailedAt: string | null = null;
    let anyHighConfidenceErr = false;

    for (const r of qResps) {
      const validTime =
        r.tiempo_ms !== null && Number.isFinite(r.tiempo_ms) && r.tiempo_ms > 0
          ? r.tiempo_ms
          : null;

      globalAttempts += 1;
      if (validTime !== null) {
        globalTimeSum += validTime;
        globalTimeCount += 1;
      }

      if (tAcc) {
        tAcc.answeredAttempts += 1;
        if (validTime !== null) {
          tAcc.timeSum += validTime;
          tAcc.timeCount += 1;
        }
      }
      if (eAcc) {
        eAcc.answeredAttempts += 1;
        if (validTime !== null) {
          eAcc.timeSum += validTime;
          eAcc.timeCount += 1;
        }
      }

      if (r.respuesta_dada === null) {
        if (tAcc) tAcc.blancos += 1;
        if (eAcc) eAcc.blancos += 1;
      } else if (r.es_correcta) {
        globalAciertos += 1;
        const fluency = computeAnswerFluencyFactor(
          validTime,
          Boolean(r.marcada_dudosa)
        );
        if (tAcc) {
          tAcc.aciertos += 1;
          tAcc.fluencySum += fluency;
        }
        if (eAcc) {
          eAcc.aciertos += 1;
          eAcc.fluencySum += fluency;
        }
      } else {
        globalFallos += 1;
        everFailed = true;
        if (!latestFailedAt) latestFailedAt = r.created_at;
        if (!r.marcada_dudosa) {
          anyHighConfidenceErr = true;
        }
        if (tAcc) {
          tAcc.fallos += 1;
          tAcc.failedQuestionIds.add(q.id);
        }
        if (eAcc) {
          eAcc.fallos += 1;
          eAcc.failedQuestionIds.add(q.id);
        }
      }
    }

    const latestIsWrong = Boolean(
      latestResp && latestResp.respuesta_dada !== null && !latestResp.es_correcta
    );
    const isHighConfidenceError = Boolean(
      latestIsWrong && latestResp && !latestResp.marcada_dudosa
    );

    if (isHighConfidenceError) {
      totalHighConfidenceErrors += 1;
      if (tAcc) tAcc.highConfidenceErrors += 1;
      if (eAcc) eAcc.highConfidenceErrors += 1;
    }

    const latestValidTime =
      latestResp?.tiempo_ms !== null &&
      latestResp?.tiempo_ms !== undefined &&
      latestResp.tiempo_ms > 0
        ? latestResp.tiempo_ms
        : null;
    const latestWasSlowOrDoubtfulHit = Boolean(
      latestResp &&
        latestResp.es_correcta &&
        (latestResp.marcada_dudosa ||
          (latestValidTime !== null && latestValidTime > FAST_CONFIDENT_MS))
    );

    // Recopilar citas literales de preguntas falladas para subrayado en Temario Vivo
    const trimmedCita = q.cita_literal?.trim() ?? '';
    if (everFailed && trimmedCita.length >= 10) {
      const highlight: FailedQuoteHighlight = {
        preguntaId: q.id,
        temaId: q.tema_id,
        epigrafeId: q.epigrafe_id,
        citaLiteral: trimmedCita,
        enunciado: q.enunciado,
        isHighConfidenceError: isHighConfidenceError || anyHighConfidenceErr,
        failedAt: latestFailedAt,
      };

      const normKey = trimmedCita.toLowerCase().replace(/\s+/g, ' ');
      let temaSeen = seenQuoteKeyByTema.get(q.tema_id);
      if (!temaSeen) {
        temaSeen = new Set<string>();
        seenQuoteKeyByTema.set(q.tema_id, temaSeen);
      }
      if (!temaSeen.has(normKey)) {
        temaSeen.add(normKey);
        if (!failedQuotesByTema[q.tema_id]) failedQuotesByTema[q.tema_id] = [];
        failedQuotesByTema[q.tema_id].push(highlight);
      }

      if (q.epigrafe_id) {
        let epSeen = seenQuoteKeyByEp.get(q.epigrafe_id);
        if (!epSeen) {
          epSeen = new Set<string>();
          seenQuoteKeyByEp.set(q.epigrafe_id, epSeen);
        }
        if (!epSeen.has(normKey)) {
          epSeen.add(normKey);
          if (!failedQuotesByEpigrafe[q.epigrafe_id]) {
            failedQuotesByEpigrafe[q.epigrafe_id] = [];
          }
          failedQuotesByEpigrafe[q.epigrafe_id].push(highlight);
        }
      }
    }

    const fsrsCard = fsrsByPregunta.get(q.id) ?? null;
    const fsrsRetrievability = fsrsCard
      ? computeCardRetrievability(fsrsCard, now)
      : null;
    const isFsrsDue = fsrsCard ? isFsrsCardPending(fsrsCard, now) : false;
    const isFsrsOverdue = fsrsCard ? isFsrsCardOverdue(fsrsCard, now) : false;

    const temaRow = temaRowById.get(q.tema_id);
    questionStates.push({
      pregunta: q,
      bloque: temaRow?.bloque ?? 'legislacion',
      latestRespuesta: latestResp,
      totalAttempts: qResps.length,
      everFailed,
      latestIsWrong,
      isHighConfidenceError,
      latestWasSlowOrDoubtfulHit,
      fsrsCard,
      fsrsRetrievability,
      isFsrsDue,
      isFsrsOverdue,
    });
  }

  // Incorporar métricas FSRS (tanto de tarjetas pregunta como de flashcards vinculadas a epígrafes)
  for (const card of fsrsCards) {
    const linkedPregunta = card.pregunta_id
      ? preguntaById.get(card.pregunta_id)
      : undefined;
    const effectiveEpId = card.epigrafe_id ?? linkedPregunta?.epigrafe_id ?? null;
    const linkedEp = effectiveEpId ? epigrafeRowById.get(effectiveEpId) : undefined;
    const effectiveTemaId = linkedPregunta?.tema_id ?? linkedEp?.tema_id ?? null;

    const r = computeCardRetrievability(card, now);
    const pending = isFsrsCardPending(card, now);
    const overdue = isFsrsCardOverdue(card, now);

    if (effectiveTemaId !== null) {
      const tAcc = temaAcc.get(effectiveTemaId);
      if (tAcc) {
        if (r !== null) {
          tAcc.rSum += r;
          tAcc.rCount += 1;
        }
        if (pending) tAcc.fsrsDueCount += 1;
        if (overdue) tAcc.fsrsOverdueCount += 1;
      }
    }

    if (effectiveEpId) {
      const eAcc = epAcc.get(effectiveEpId);
      if (eAcc) {
        if (r !== null) {
          eAcc.rSum += r;
          eAcc.rCount += 1;
        }
        if (pending) eAcc.fsrsDueCount += 1;
        if (overdue) eAcc.fsrsOverdueCount += 1;
      }
    }
  }

  // Normalizar peso histórico de tribunal (oficial_tribunal) para epígrafes y temas
  let maxEpOfficial = 0;
  for (const acc of epAcc.values()) {
    if (acc.officialQuestions > maxEpOfficial) {
      maxEpOfficial = acc.officialQuestions;
    }
  }

  let maxTemaOfficial = 0;
  let maxTemaPesoEstimado = 0;
  for (const t of temas) {
    const acc = temaAcc.get(t.id);
    if (acc && acc.officialQuestions > maxTemaOfficial) {
      maxTemaOfficial = acc.officialQuestions;
    }
    const peso = t.peso_examen_estimado ?? 0;
    if (peso > maxTemaPesoEstimado) {
      maxTemaPesoEstimado = peso;
    }
  }

  const epigrafesById: Record<string, EpigrafeMasteryMetrics> = {};
  const epigrafesListByTema = new Map<number, EpigrafeMasteryMetrics[]>();

  for (const ep of epigrafes) {
    const acc = epAcc.get(ep.id) ?? createEmptyAccumulator();
    const officialWeight =
      maxEpOfficial > 0
        ? clamp(acc.officialQuestions / maxEpOfficial, 0, 1)
        : acc.activeQuestions > 0
          ? 0.4
          : 0;

    const finalized = finalizeMasteryMetrics(acc, officialWeight);
    const metric: EpigrafeMasteryMetrics = {
      epigrafeId: ep.id,
      temaId: ep.tema_id,
      codigoJerarquico: ep.codigo_jerarquico,
      titulo: ep.titulo,
      activeQuestions: acc.activeQuestions,
      officialQuestions: acc.officialQuestions,
      trampaQuestions: acc.trampaQuestions,
      answeredAttempts: acc.answeredAttempts,
      aciertos: acc.aciertos,
      fallos: acc.fallos,
      blancos: acc.blancos,
      highConfidenceErrors: acc.highConfidenceErrors,
      failedDistinctQuestions: acc.failedQuestionIds.size,
      avgTimeMs: finalized.avgTimeMs,
      avgFluency: finalized.avgFluency,
      notaCamMedia: finalized.notaCamMedia,
      avgRetrievability: finalized.avgRetrievability,
      fsrsDueCount: acc.fsrsDueCount,
      fsrsOverdueCount: acc.fsrsOverdueCount,
      masteryPct: finalized.masteryPct,
      officialWeight,
      roiScore: finalized.roiScore,
    };

    epigrafesById[ep.id] = metric;
    const list = epigrafesListByTema.get(ep.tema_id);
    if (list) list.push(metric);
    else epigrafesListByTema.set(ep.tema_id, [metric]);
  }

  const temasList: TemaMasteryMetrics[] = [];
  const temasById: Record<number, TemaMasteryMetrics> = {};
  let evaluatedMasterySum = 0;
  let totalEvaluatedTemas = 0;

  for (const t of temas) {
    const acc = temaAcc.get(t.id) ?? createEmptyAccumulator();
    let officialWeight = 0;
    if (maxTemaOfficial > 0) {
      officialWeight = clamp(acc.officialQuestions / maxTemaOfficial, 0, 1);
    } else if (maxTemaPesoEstimado > 0 && t.peso_examen_estimado) {
      officialWeight = clamp(t.peso_examen_estimado / maxTemaPesoEstimado, 0, 1);
    } else if (acc.activeQuestions > 0) {
      officialWeight = 0.4;
    }

    const finalized = finalizeMasteryMetrics(acc, officialWeight);
    const temaEpigrafes = epigrafesListByTema.get(t.id) ?? [];

    // Identificar el epígrafe atacable más débil (mayor ROI con al menos 1 pregunta activa)
    const attackableEpigrafes = temaEpigrafes
      .filter((e) => e.activeQuestions > 0)
      .sort((a, b) => {
        if (b.roiScore !== a.roiScore) return b.roiScore - a.roiScore;
        const aM = a.masteryPct ?? 50;
        const bM = b.masteryPct ?? 50;
        if (aM !== bM) return aM - bM;
        return b.officialQuestions - a.officialQuestions;
      });

    const topWeakEp = attackableEpigrafes[0] ?? null;

    const temaMetric: TemaMasteryMetrics = {
      temaId: t.id,
      bloque: t.bloque,
      titulo: t.titulo,
      activeQuestions: acc.activeQuestions,
      officialQuestions: acc.officialQuestions,
      trampaQuestions: acc.trampaQuestions,
      answeredAttempts: acc.answeredAttempts,
      aciertos: acc.aciertos,
      fallos: acc.fallos,
      blancos: acc.blancos,
      highConfidenceErrors: acc.highConfidenceErrors,
      failedDistinctQuestions: acc.failedQuestionIds.size,
      avgTimeMs: finalized.avgTimeMs,
      avgFluency: finalized.avgFluency,
      notaCamMedia: finalized.notaCamMedia,
      avgRetrievability: finalized.avgRetrievability,
      fsrsDueCount: acc.fsrsDueCount,
      fsrsOverdueCount: acc.fsrsOverdueCount,
      masteryPct: finalized.masteryPct,
      officialWeight,
      roiScore: finalized.roiScore,
      weakestEpigrafe: topWeakEp
        ? {
            epigrafeId: topWeakEp.epigrafeId,
            codigoJerarquico: topWeakEp.codigoJerarquico,
            titulo: topWeakEp.titulo,
            masteryPct: topWeakEp.masteryPct,
            roiScore: topWeakEp.roiScore,
            activeQuestions: topWeakEp.activeQuestions,
          }
        : null,
      epigrafes: temaEpigrafes,
    };

    temasList.push(temaMetric);
    temasById[t.id] = temaMetric;

    if (temaMetric.masteryPct !== null) {
      evaluatedMasterySum += temaMetric.masteryPct;
      totalEvaluatedTemas += 1;
    }
  }

  // Objetivo #1 global más rentable de atacar
  const attackableTemas = temasList
    .filter((t) => t.activeQuestions > 0)
    .sort((a, b) => {
      if (b.roiScore !== a.roiScore) return b.roiScore - a.roiScore;
      const aM = a.masteryPct ?? 50;
      const bM = b.masteryPct ?? 50;
      if (aM !== bM) return aM - bM;
      return b.officialQuestions - a.officialQuestions;
    });

  const bestTema = attackableTemas[0] ?? null;
  const topWeakestTarget = bestTema
    ? {
        temaId: bestTema.temaId,
        temaTitulo: bestTema.titulo,
        epigrafeId: bestTema.weakestEpigrafe?.epigrafeId ?? null,
        codigoJerarquico: bestTema.weakestEpigrafe?.codigoJerarquico ?? null,
        epigrafeTitulo: bestTema.weakestEpigrafe?.titulo ?? null,
        masteryPct:
          bestTema.weakestEpigrafe?.masteryPct ?? bestTema.masteryPct,
        roiScore: bestTema.weakestEpigrafe?.roiScore ?? bestTema.roiScore,
        activeQuestions:
          bestTema.weakestEpigrafe?.activeQuestions ?? bestTema.activeQuestions,
      }
    : null;

  const optimalSession = buildOptimalDailySession(
    questionStates,
    temasById,
    epigrafesById,
    DEFAULT_OPTIMAL_SESSION_SIZE
  );

  const globalNotaCam =
    globalAttempts > 0
      ? Number(
          (
            clamp((globalAciertos - globalFallos / 3) / globalAttempts, 0, 1) *
            10
          ).toFixed(2)
        )
      : null;

  return {
    computedAt: now.toISOString(),
    totalActiveQuestions: preguntas.length,
    totalOfficialQuestions,
    totalEvaluatedTemas,
    globalMasteryPct:
      totalEvaluatedTemas > 0
        ? Math.round(evaluatedMasterySum / totalEvaluatedTemas)
        : null,
    globalNotaCam,
    globalAvgTimeMs:
      globalTimeCount > 0 ? globalTimeSum / globalTimeCount : null,
    totalHighConfidenceErrors,
    temas: temasList,
    temasById,
    epigrafesById,
    topWeakestTarget,
    optimalSession,
    failedQuotesByTema,
    failedQuotesByEpigrafe,
  };
}

// ============================================================================
// Carga paginada desde Supabase + caché compartida con invalidación reactiva
// ============================================================================

async function fetchAllEpigrafesLite(): Promise<LearningEpigrafeRow[]> {
  const rows: LearningEpigrafeRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('epigrafes')
      .select('id, tema_id, orden, codigo_jerarquico, titulo')
      .order('tema_id', { ascending: true })
      .order('orden', { ascending: true })
      .range(from, to);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as LearningEpigrafeRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAllActivePreguntasLite(): Promise<LearningPreguntaRow[]> {
  const rows: LearningPreguntaRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('preguntas')
      .select(
        'id, tema_id, epigrafe_id, origen, es_trampa_literal, dificultad, cita_literal, enunciado'
      )
      .eq('estado', 'activa')
      .order('id', { ascending: true })
      .range(from, to);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as LearningPreguntaRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAllRespuestasLite(): Promise<LearningRespuestaRow[]> {
  const rows: LearningRespuestaRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('respuestas_usuario')
      .select(
        'id, pregunta_id, respuesta_dada, es_correcta, marcada_dudosa, tiempo_ms, created_at'
      )
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as LearningRespuestaRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function fetchAllFsrsCardsLite(): Promise<FsrsCardRow[]> {
  const rows: FsrsCardRow[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('fsrs_cards')
      .select('*')
      .order('due', { ascending: true })
      .range(from, to);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as FsrsCardRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

let cachedSnapshot: LearningAnalyticsSnapshot | null = null;
let cachedAtMs = 0;
let inflightPromise: Promise<LearningAnalyticsSnapshot> | null = null;
const CACHE_TTL_MS = 60_000;
const invalidationListeners = new Set<() => void>();

export function invalidateLearningAnalytics(): void {
  cachedSnapshot = null;
  cachedAtMs = 0;
  for (const listener of invalidationListeners) {
    try {
      listener();
    } catch {
      // No bloquear otros suscriptores
    }
  }
}

export function subscribeLearningAnalyticsInvalidation(
  listener: () => void
): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export async function fetchLearningAnalyticsSnapshot(options?: {
  force?: boolean;
}): Promise<LearningAnalyticsSnapshot> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const force = Boolean(options?.force);
  const nowMs = Date.now();

  if (!force && cachedSnapshot && nowMs - cachedAtMs < CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  if (!force && inflightPromise) {
    return inflightPromise;
  }

  const promise = (async () => {
    const [temasRes, epigrafes, preguntas, respuestas, fsrsCards] =
      await Promise.all([
        supabase
          .from('temas')
          .select('id, bloque, titulo, peso_examen_estimado')
          .order('id', { ascending: true }),
        fetchAllEpigrafesLite(),
        fetchAllActivePreguntasLite(),
        fetchAllRespuestasLite(),
        fetchAllFsrsCardsLite(),
      ]);

    if (temasRes.error) {
      throw new Error(temasRes.error.message);
    }

    const snapshot = computeLearningAnalytics(
      {
        temas: (temasRes.data ?? []) as LearningTemaRow[],
        epigrafes,
        preguntas,
        respuestas,
        fsrsCards,
      },
      new Date()
    );

    cachedSnapshot = snapshot;
    cachedAtMs = Date.now();
    return snapshot;
  })();

  inflightPromise = promise;
  try {
    return await promise;
  } finally {
    if (inflightPromise === promise) {
      inflightPromise = null;
    }
  }
}

// ============================================================================
// Utilidades sobrias de formato y semántica visual compartida
// ============================================================================

export function formatTemaCode(temaId: number): string {
  return String(temaId).padStart(2, '0');
}

export function formatAvgSeconds(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return '—';
  const secs = ms / 1000;
  if (secs < 60) {
    return `${secs.toFixed(1).replace('.', ',')}s`;
  }
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatNotaCamEs(nota: number | null): string {
  if (nota === null || !Number.isFinite(nota)) return '—';
  return nota.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function getMasteryToneClasses(masteryPct: number | null): {
  text: string;
  bar: string;
  badge: string;
} {
  if (masteryPct === null) {
    return {
      text: 'text-ink-muted',
      bar: 'bg-edge-strong',
      badge: 'bg-subtle text-ink-muted',
    };
  }
  if (masteryPct >= 75) {
    return {
      text: 'text-[#15803D] dark:text-[#86EFAC]',
      bar: 'bg-[#15803D] dark:bg-[#22C55E]',
      badge:
        'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]',
    };
  }
  if (masteryPct >= 50) {
    return {
      text: 'text-[#92400E] dark:text-[#FCD34D]',
      bar: 'bg-[#B45309] dark:bg-[#F59E0B]',
      badge:
        'bg-[#FFFBEB] text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]',
    };
  }
  return {
    text: 'text-[#B91C1C] dark:text-[#FCA5A5]',
    bar: 'bg-[#B91C1C] dark:bg-[#EF4444]',
    badge: 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]',
  };
}
