import {
  createEmptyCard,
  forgetting_curve,
  fsrs,
  generatorParameters,
  Grades,
  Rating,
  State,
  type Card,
  type FSRS,
  type Grade,
  type RecordLog,
} from 'ts-fsrs';
import type {
  FsrsCardRow,
  FsrsCardState,
  TablesInsert,
  TablesUpdate,
} from './database.types';
import { isSupabaseConfigured, supabase } from './supabase';

export { Grades, Rating, State, type Card, type Grade, type RecordLog };

export const DEFAULT_REQUEST_RETENTION = 0.9;
export const MIN_REQUEST_RETENTION = 0.75;
export const MAX_REQUEST_RETENTION = 0.97;
export const RETENTION_OPTIONS = [0.85, 0.9, 0.92, 0.95] as const;

const RETENTION_STORAGE_KEY = 'bcm-os-fsrs-retention';
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

export function clampRetention(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_REQUEST_RETENTION;
  const clamped = Math.min(
    MAX_REQUEST_RETENTION,
    Math.max(MIN_REQUEST_RETENTION, value)
  );
  return Number(clamped.toFixed(2));
}

export function readStoredRetention(): number {
  if (typeof window === 'undefined') return DEFAULT_REQUEST_RETENTION;
  try {
    const raw = window.localStorage.getItem(RETENTION_STORAGE_KEY);
    if (!raw) return DEFAULT_REQUEST_RETENTION;
    const parsed = Number.parseFloat(raw);
    return clampRetention(parsed);
  } catch {
    return DEFAULT_REQUEST_RETENTION;
  }
}

export function writeStoredRetention(value: number): number {
  const safe = clampRetention(value);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RETENTION_STORAGE_KEY, String(safe));
    } catch {
      // Ignorar si el almacenamiento está restringido
    }
  }
  return safe;
}

/**
 * Crea una instancia de ts-fsrs con parámetros estándar y retención objetivo configurable.
 * Desactivamos fuzz para que el intervalo mostrado en los botones coincida exactamente con el guardado.
 */
export function createFsrsEngine(
  requestRetention: number = DEFAULT_REQUEST_RETENTION
): FSRS {
  const params = generatorParameters({
    request_retention: clampRetention(requestRetention),
    enable_fuzz: false,
    enable_short_term: true,
  });
  return fsrs(params);
}

/**
 * Convierte una fila de `fsrs_cards` (Supabase) en un objeto `Card` nativo de `ts-fsrs`.
 */
export function rowToTsFsrsCard(row: FsrsCardRow): Card {
  const dueDate = new Date(row.due);
  const lastReviewDate = row.last_review ? new Date(row.last_review) : undefined;

  return {
    due: Number.isNaN(dueDate.getTime()) ? new Date() : dueDate,
    stability: Number.isFinite(row.stability) ? row.stability : 0,
    difficulty: Number.isFinite(row.difficulty) ? row.difficulty : 0,
    elapsed_days: Math.max(0, Math.round(row.elapsed_days)),
    scheduled_days: Math.max(0, Math.round(row.scheduled_days)),
    reps: Math.max(0, Math.round(row.reps)),
    lapses: Math.max(0, Math.round(row.lapses)),
    state: row.state as State,
    last_review:
      lastReviewDate && !Number.isNaN(lastReviewDate.getTime())
        ? lastReviewDate
        : undefined,
  };
}

/**
 * Convierte un objeto `Card` devuelto por `ts-fsrs` en el payload de actualización exacto de `fsrs_cards`.
 */
export function tsFsrsCardToDbUpdate(card: Card): TablesUpdate<'fsrs_cards'> {
  return {
    due: card.due.toISOString(),
    stability: Number(card.stability.toFixed(6)),
    difficulty: Number(card.difficulty.toFixed(6)),
    elapsed_days: Math.max(0, Math.round(card.elapsed_days)),
    scheduled_days: Math.max(0, Math.round(card.scheduled_days)),
    reps: Math.max(0, Math.round(card.reps)),
    lapses: Math.max(0, Math.round(card.lapses)),
    state: card.state as FsrsCardState,
    last_review: card.last_review ? card.last_review.toISOString() : null,
  };
}

/**
 * Genera los campos iniciales de `fsrs_cards` usando `createEmptyCard` de `ts-fsrs`.
 */
export function buildInitialFsrsFields(now: Date = new Date()): Pick<
  TablesInsert<'fsrs_cards'>,
  | 'due'
  | 'stability'
  | 'difficulty'
  | 'elapsed_days'
  | 'scheduled_days'
  | 'reps'
  | 'lapses'
  | 'state'
  | 'last_review'
> {
  const empty = createEmptyCard(now);
  return {
    due: empty.due.toISOString(),
    stability: empty.stability,
    difficulty: empty.difficulty,
    elapsed_days: Math.max(0, Math.round(empty.elapsed_days)),
    scheduled_days: Math.max(0, Math.round(empty.scheduled_days)),
    reps: empty.reps,
    lapses: empty.lapses,
    state: empty.state as FsrsCardState,
    last_review: null,
  };
}

/**
 * Precalcula las 4 transiciones FSRS (Otra vez, Difícil, Bien, Fácil) para una tarjeta dada.
 */
export function previewFsrsSchedule(
  row: FsrsCardRow,
  now: Date,
  requestRetention: number
): RecordLog {
  const engine = createFsrsEngine(requestRetention);
  const card = rowToTsFsrsCard(row);
  return engine.repeat(card, now);
}

/**
 * Calcula la probabilidad de recuerdo actual R (0..1) a partir de estabilidad y días transcurridos
 * usando la curva de olvido oficial de `ts-fsrs`. Devuelve `null` para tarjetas nuevas sin repaso.
 */
export function computeCardRetrievability(
  row: FsrsCardRow,
  now: Date = new Date()
): number | null {
  if (row.state === State.New || row.stability <= 0 || !row.last_review) {
    return null;
  }

  const lastReviewMs = new Date(row.last_review).getTime();
  if (Number.isNaN(lastReviewMs)) return null;

  const elapsedDays = Math.max(0, (now.getTime() - lastReviewMs) / MS_PER_DAY);
  const r = forgetting_curve(elapsedDays, row.stability);
  if (!Number.isFinite(r)) return null;
  return Math.min(1, Math.max(0, r));
}

/**
 * Indica si una tarjeta está lista para repasar ahora (`due <= now` o estado New = 0).
 */
export function isFsrsCardPending(
  row: FsrsCardRow,
  now: Date = new Date()
): boolean {
  if (row.state === State.New) return true;
  const dueMs = new Date(row.due).getTime();
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= now.getTime();
}

/**
 * Indica si una tarjeta ya iniciada (Learning/Review/Relearning) ha vencido (`due <= now`).
 */
export function isFsrsCardOverdue(
  row: FsrsCardRow,
  now: Date = new Date()
): boolean {
  if (row.state === State.New) return false;
  const dueMs = new Date(row.due).getTime();
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= now.getTime();
}

/**
 * Comprueba si `last_review` corresponde al día local actual.
 */
export function isFsrsCardReviewedToday(
  row: FsrsCardRow,
  now: Date = new Date()
): boolean {
  if (!row.last_review) return false;
  const reviewedAt = new Date(row.last_review);
  if (Number.isNaN(reviewedAt.getTime())) return false;
  return (
    reviewedAt.getFullYear() === now.getFullYear() &&
    reviewedAt.getMonth() === now.getMonth() &&
    reviewedAt.getDate() === now.getDate()
  );
}

/**
 * Formatea un intervalo FSRS en español conciso para botones táctiles y tablas (`10 min`, `2 d`, `1,4 mes`).
 */
export function formatFsrsInterval(from: Date, to: Date): string {
  const diffMs = Math.max(0, to.getTime() - from.getTime());

  if (diffMs < MS_PER_MINUTE) {
    return '< 1 min';
  }

  if (diffMs < MS_PER_HOUR) {
    const mins = Math.max(1, Math.round(diffMs / MS_PER_MINUTE));
    return `${mins} min`;
  }

  if (diffMs < MS_PER_DAY) {
    const hours = Math.max(1, Math.round(diffMs / MS_PER_HOUR));
    if (hours >= 24) return '1 d';
    return `${hours} h`;
  }

  const days = diffMs / MS_PER_DAY;
  if (days < 30) {
    const roundedDays = Math.max(1, Math.round(days));
    return `${roundedDays} d`;
  }

  if (days < 365) {
    const months = days / 30;
    const formatted =
      months >= 10
        ? String(Math.round(months))
        : months.toFixed(1).replace('.', ',').replace(',0', '');
    return `${formatted} mes`;
  }

  const years = days / 365;
  const formatted =
    years >= 10
      ? String(Math.round(years))
      : years.toFixed(1).replace('.', ',').replace(',0', '');
  return `${formatted} a`;
}

export function formatPercentEs(ratio: number, decimals = 1): string {
  return `${(ratio * 100).toFixed(decimals).replace('.', ',')}%`;
}

export interface EnqueueQuestionInput {
  preguntaId: string;
  epigrafeId?: string | null;
}

export interface EnqueueQuestionsResult {
  added: number;
  alreadyInQueue: number;
  total: number;
}

/**
 * Encola de forma idempotente preguntas falladas o dudosas en `fsrs_cards`.
 * Comprueba primero los `pregunta_id` ya existentes e inserta únicamente los nuevos,
 * evitando depender de `ON CONFLICT (pregunta_id)` (que falla ante índices únicos parciales en PostgreSQL).
 */
export async function enqueueQuestionsToFsrs(
  inputs: readonly EnqueueQuestionInput[]
): Promise<EnqueueQuestionsResult> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase no está configurado en el entorno.');
  }

  const dedupedMap = new Map<string, string | null>();
  for (const item of inputs) {
    if (!item.preguntaId) continue;
    if (!dedupedMap.has(item.preguntaId)) {
      dedupedMap.set(item.preguntaId, item.epigrafeId ?? null);
    }
  }

  const total = dedupedMap.size;
  if (total === 0) {
    return { added: 0, alreadyInQueue: 0, total: 0 };
  }

  const allPreguntaIds = Array.from(dedupedMap.keys());
  const existingPreguntaIds = new Set<string>();
  const lookupChunkSize = 150;

  for (let i = 0; i < allPreguntaIds.length; i += lookupChunkSize) {
    const idChunk = allPreguntaIds.slice(i, i + lookupChunkSize);
    const { data: existingRows, error: lookupError } = await supabase
      .from('fsrs_cards')
      .select('pregunta_id')
      .in('pregunta_id', idChunk);

    if (lookupError) {
      throw new Error(lookupError.message);
    }

    for (const row of existingRows ?? []) {
      if (row.pregunta_id) {
        existingPreguntaIds.add(row.pregunta_id);
      }
    }
  }

  const now = new Date();
  const baseFields = buildInitialFsrsFields(now);
  const rowsToInsert: TablesInsert<'fsrs_cards'>[] = [];

  for (const [preguntaId, epigrafeId] of dedupedMap.entries()) {
    if (existingPreguntaIds.has(preguntaId)) continue;
    rowsToInsert.push({
      tipo: 'pregunta',
      pregunta_id: preguntaId,
      epigrafe_id: epigrafeId,
      anverso: null,
      reverso: null,
      ...baseFields,
    });
  }

  if (rowsToInsert.length === 0) {
    return {
      added: 0,
      alreadyInQueue: total,
      total,
    };
  }

  let added = 0;
  const insertChunkSize = 100;

  for (let i = 0; i < rowsToInsert.length; i += insertChunkSize) {
    const chunk = rowsToInsert.slice(i, i + insertChunkSize);
    const { data, error } = await supabase
      .from('fsrs_cards')
      .insert(chunk)
      .select('id');

    if (error) {
      // Si hubo una inserción concurrente (código 23505), reintentamos fila a fila ignorando duplicados ya presentes
      if (error.code === '23505') {
        for (const singleRow of chunk) {
          const { data: singleData, error: singleErr } = await supabase
            .from('fsrs_cards')
            .insert(singleRow)
            .select('id');
          if (singleErr) {
            if (singleErr.code === '23505') continue;
            throw new Error(singleErr.message);
          }
          added += (singleData ?? []).length;
        }
        continue;
      }
      throw new Error(error.message);
    }

    added += (data ?? []).length;
  }

  return {
    added,
    alreadyInQueue: Math.max(0, total - added),
    total,
  };
}

/**
 * Consulta ligera (HEAD + count) del total de tarjetas pendientes ahora (`due <= now()` o estado nuevo)
 * para el badge numérico de navegación en `App.tsx`.
 */
export async function fetchFsrsDueCount(): Promise<number> {
  if (!isSupabaseConfigured) return 0;

  const nowIso = new Date().toISOString().slice(0, 19) + 'Z';
  const { count, error } = await supabase
    .from('fsrs_cards')
    .select('id', { count: 'exact', head: true })
    .or(`state.eq.0,due.lte.${nowIso}`);

  if (error) {
    throw new Error(error.message);
  }

  return count ?? 0;
}
