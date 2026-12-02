import type {
  FsrsCardRow,
  FsrsCardState,
  OpcionRespuesta,
  Pregunta,
  PreguntaOrigen,
  Tema,
  TemaBloque,
} from '../../lib/database.types';
import {
  computeCardRetrievability,
  isFsrsCardOverdue,
  isFsrsCardPending,
  isFsrsCardReviewedToday,
} from '../../lib/fsrs';

export interface FsrsEpigrafeMeta {
  id: string;
  tema_id: number;
  codigo_jerarquico: string;
  titulo: string;
  pagina_pdf: number | null;
  mnemotecnia: string | null;
  correccion_oficial: string | null;
}

export interface FsrsEpigrafeOption {
  id: string;
  tema_id: number;
  codigo_jerarquico: string;
  titulo: string;
  orden: number;
}

export interface FsrsEnrichedCard {
  card: FsrsCardRow;
  pregunta: Pregunta | null;
  epigrafe: FsrsEpigrafeMeta | null;
  tema: Tema | null;
  bloque: TemaBloque | null;
}

export type FsrsFilterScope =
  | { kind: 'all' }
  | { kind: 'bloque'; bloque: TemaBloque }
  | { kind: 'tema'; temaId: number }
  | { kind: 'sin_asignar' };

export type FsrsHubTab = 'cola' | 'dominio' | 'crear' | 'mazo';

export interface BloqueRetentionRow {
  bloque: TemaBloque;
  codigo: string;
  titulo: string;
  total: number;
  pending: number;
  overdue: number;
  newCount: number;
  avgRetrievability: number | null;
}

export interface TemaQueueSummary {
  tema: Tema;
  total: number;
  pending: number;
  overdue: number;
  newCount: number;
}

export interface RetentionOverviewStats {
  totalCards: number;
  pendingToday: number;
  overdueCount: number;
  newCount: number;
  reviewedToday: number;
  avgRetrievability: number | null;
  avgStabilityDays: number | null;
  reviewedPoolCount: number;
  byBloque: BloqueRetentionRow[];
  byTema: TemaQueueSummary[];
  unassignedTotal: number;
  unassignedPending: number;
}

export interface ValidatedFlashcardImport {
  anverso: string;
  reverso: string;
  epigrafe_id: string | null;
  tema_id: number | null;
  codigo_jerarquico: string | null;
}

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

export const FSRS_STATE_LABELS: Record<FsrsCardState, string> = {
  0: 'Nueva',
  1: 'Aprendiendo',
  2: 'Repaso',
  3: 'Reaprendiendo',
};

export const ORIGEN_LABELS: Record<PreguntaOrigen, string> = {
  oficial_tribunal: 'Tribunal CAM',
  ia_trampa: 'IA Trampa',
  radar_academia: 'Academia',
  propia: 'Propia',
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

export function matchesScope(
  item: FsrsEnrichedCard,
  scope: FsrsFilterScope
): boolean {
  switch (scope.kind) {
    case 'all':
      return true;
    case 'bloque':
      return item.bloque === scope.bloque;
    case 'tema':
      return item.tema?.id === scope.temaId;
    case 'sin_asignar':
      return item.tema === null;
  }
}

export function getScopeLabel(
  scope: FsrsFilterScope,
  temasById: Map<number, Tema>
): string {
  switch (scope.kind) {
    case 'all':
      return 'Todos los bloques';
    case 'bloque': {
      const meta = BLOQUE_LABELS[scope.bloque];
      return `${meta.codigo} · ${meta.titulo}`;
    }
    case 'tema': {
      const tema = temasById.get(scope.temaId);
      return tema
        ? `T${formatTemaNumber(tema.id)} · ${tema.titulo}`
        : `Tema ${formatTemaNumber(scope.temaId)}`;
    }
    case 'sin_asignar':
      return 'Flashcards libres';
  }
}

/**
 * Ordena las tarjetas pendientes por prioridad:
 * 1) Vencidas (state != 0 y due <= now), de más antigua a más reciente.
 * 2) Nuevas (state === 0), por fecha de creación ascendente.
 */
export function buildPriorityPendingQueue(
  cards: readonly FsrsEnrichedCard[],
  scope: FsrsFilterScope,
  now: Date = new Date()
): FsrsEnrichedCard[] {
  const eligible = cards.filter((item) => {
    if (!matchesScope(item, scope)) return false;
    if (item.card.tipo === 'pregunta' && !item.pregunta) return false;
    return isFsrsCardPending(item.card, now);
  });

  return [...eligible].sort((a, b) => {
    const aOverdue = isFsrsCardOverdue(a.card, now);
    const bOverdue = isFsrsCardOverdue(b.card, now);

    if (aOverdue !== bOverdue) {
      return aOverdue ? -1 : 1;
    }

    if (aOverdue && bOverdue) {
      return new Date(a.card.due).getTime() - new Date(b.card.due).getTime();
    }

    // Ambas nuevas: ordenar por created_at ascendente
    const aCreated = a.card.created_at
      ? new Date(a.card.created_at).getTime()
      : 0;
    const bCreated = b.card.created_at
      ? new Date(b.card.created_at).getTime()
      : 0;
    return aCreated - bCreated;
  });
}

export function computeRetentionOverview(
  cards: readonly FsrsEnrichedCard[],
  temas: readonly Tema[],
  now: Date = new Date()
): RetentionOverviewStats {
  let pendingToday = 0;
  let overdueCount = 0;
  let newCount = 0;
  let reviewedToday = 0;
  let rSum = 0;
  let rCount = 0;
  let sSum = 0;
  let sCount = 0;
  let unassignedTotal = 0;
  let unassignedPending = 0;

  const bloqueAccum = new Map<
    TemaBloque,
    {
      total: number;
      pending: number;
      overdue: number;
      newCount: number;
      rSum: number;
      rCount: number;
    }
  >();

  for (const bloque of BLOQUE_ORDER) {
    bloqueAccum.set(bloque, {
      total: 0,
      pending: 0,
      overdue: 0,
      newCount: 0,
      rSum: 0,
      rCount: 0,
    });
  }

  const temaAccum = new Map<
    number,
    {
      tema: Tema;
      total: number;
      pending: number;
      overdue: number;
      newCount: number;
    }
  >();

  for (const tema of temas) {
    temaAccum.set(tema.id, {
      tema,
      total: 0,
      pending: 0,
      overdue: 0,
      newCount: 0,
    });
  }

  for (const item of cards) {
    const { card, bloque, tema } = item;
    if (card.tipo === 'pregunta' && !item.pregunta) continue;

    const isNew = card.state === 0;
    const isOverdue = isFsrsCardOverdue(card, now);
    const isPending = isFsrsCardPending(card, now);

    if (isPending) pendingToday += 1;
    if (isOverdue) overdueCount += 1;
    if (isNew) newCount += 1;
    if (isFsrsCardReviewedToday(card, now)) reviewedToday += 1;

    const r = computeCardRetrievability(card, now);
    if (r !== null) {
      rSum += r;
      rCount += 1;
    }

    if (card.state !== 0 && card.stability > 0) {
      sSum += card.stability;
      sCount += 1;
    }

    if (bloque) {
      const acc = bloqueAccum.get(bloque);
      if (acc) {
        acc.total += 1;
        if (isPending) acc.pending += 1;
        if (isOverdue) acc.overdue += 1;
        if (isNew) acc.newCount += 1;
        if (r !== null) {
          acc.rSum += r;
          acc.rCount += 1;
        }
      }
    } else {
      unassignedTotal += 1;
      if (isPending) unassignedPending += 1;
    }

    if (tema) {
      const tAcc = temaAccum.get(tema.id);
      if (tAcc) {
        tAcc.total += 1;
        if (isPending) tAcc.pending += 1;
        if (isOverdue) tAcc.overdue += 1;
        if (isNew) tAcc.newCount += 1;
      }
    }
  }

  const byBloque: BloqueRetentionRow[] = BLOQUE_ORDER.map((bloque) => {
    const acc = bloqueAccum.get(bloque)!;
    const meta = BLOQUE_LABELS[bloque];
    return {
      bloque,
      codigo: meta.codigo,
      titulo: meta.titulo,
      total: acc.total,
      pending: acc.pending,
      overdue: acc.overdue,
      newCount: acc.newCount,
      avgRetrievability: acc.rCount > 0 ? acc.rSum / acc.rCount : null,
    };
  });

  const byTema: TemaQueueSummary[] = Array.from(temaAccum.values())
    .filter((entry) => entry.total > 0)
    .sort((a, b) => a.tema.id - b.tema.id);

  return {
    totalCards: cards.filter((c) => !(c.card.tipo === 'pregunta' && !c.pregunta))
      .length,
    pendingToday,
    overdueCount,
    newCount,
    reviewedToday,
    avgRetrievability: rCount > 0 ? rSum / rCount : null,
    avgStabilityDays: sCount > 0 ? sSum / sCount : null,
    reviewedPoolCount: rCount,
    byBloque,
    byTema,
    unassignedTotal,
    unassignedPending,
  };
}

/**
 * Soporta sintaxis Cloze opcional (`{{c1::texto}}` o `{{c1::texto::pista}}`) en flashcards.
 * En modo oculto muestra `[pista]` o `[...]`; en modo revelado muestra `**texto**`.
 */
const CLOZE_REGEX = /\{\{c\d+::([^}:]+?)(?:::([^}]+?))?\}\}/gi;

export function formatClozeFront(text: string): string {
  return text.replace(CLOZE_REGEX, (_match, _answer: string, hint?: string) =>
    hint?.trim() ? `[${hint.trim()}]` : '[...]'
  );
}

export function formatClozeRevealed(text: string): string {
  return text.replace(CLOZE_REGEX, (_match, answer: string) => `**${answer}**`);
}

export function hasClozeSyntax(text: string): boolean {
  CLOZE_REGEX.lastIndex = 0;
  return CLOZE_REGEX.test(text);
}

export function formatDueRelative(dueIso: string, state: FsrsCardState, now = new Date()): string {
  if (state === 0) return 'Nueva';
  const dueDate = new Date(dueIso);
  if (Number.isNaN(dueDate.getTime())) return '—';

  const diffMs = dueDate.getTime() - now.getTime();
  if (diffMs <= 0) {
    const overdueHours = Math.abs(diffMs) / 3_600_000;
    if (overdueHours < 1) return 'Vencida ahora';
    if (overdueHours < 24) return `Vencida ${Math.round(overdueHours)} h`;
    return `Vencida ${Math.round(overdueHours / 24)} d`;
  }

  const hours = diffMs / 3_600_000;
  if (hours < 1) {
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    return `En ${mins} min`;
  }
  if (hours < 24) return `En ${Math.round(hours)} h`;
  const days = Math.round(hours / 24);
  return `En ${days} d`;
}
