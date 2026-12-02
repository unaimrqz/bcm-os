import type { Tema } from '../../lib/database.types';
import {
  formatTemaNumber,
  type BreakdownRow,
  type CamScoreSummary,
  type ReviewedQuestionItem,
} from './types';

/**
 * Fórmula oficial CAM:
 *   Puntuación neta = A - F / 3  (las preguntas en blanco suman 0)
 *   Nota sobre 10   = max(0, (Puntuación neta / N) * 10)
 */
export function calculateCamScore(counts: {
  aciertos: number;
  fallos: number;
  blancos: number;
}): CamScoreSummary {
  const { aciertos, fallos, blancos } = counts;
  const total = aciertos + fallos + blancos;

  if (total === 0) {
    return {
      total: 0,
      aciertos: 0,
      fallos: 0,
      blancos: 0,
      puntuacionNeta: 0,
      notaSobre10: 0,
      porcentajeAcierto: 0,
      porcentajeContestadas: 0,
    };
  }

  const puntuacionNeta = aciertos - fallos / 3;
  const rawNota = (puntuacionNeta / total) * 10;
  const notaSobre10 = Math.max(0, Math.round(rawNota * 100) / 100);
  const porcentajeAcierto = (aciertos / total) * 100;
  const porcentajeContestadas = ((aciertos + fallos) / total) * 100;

  return {
    total,
    aciertos,
    fallos,
    blancos,
    puntuacionNeta,
    notaSobre10,
    porcentajeAcierto,
    porcentajeContestadas,
  };
}

export function summarizeReviewedItems(
  items: ReviewedQuestionItem[]
): CamScoreSummary {
  let aciertos = 0;
  let fallos = 0;
  let blancos = 0;

  for (const item of items) {
    if (item.respuestaDada === null) {
      blancos += 1;
    } else if (item.esCorrecta) {
      aciertos += 1;
    } else {
      fallos += 1;
    }
  }

  return calculateCamScore({ aciertos, fallos, blancos });
}

export function computeSessionBreakdowns(
  items: ReviewedQuestionItem[],
  temasById: Map<number, Tema>
): { byTema: BreakdownRow[]; byEpigrafe: BreakdownRow[] } {
  const temaBuckets = new Map<
    number,
    { aciertos: number; fallos: number; blancos: number }
  >();
  const epigrafeBuckets = new Map<
    string,
    {
      temaId: number;
      epigrafeId: string | null;
      code: string;
      label: string;
      aciertos: number;
      fallos: number;
      blancos: number;
    }
  >();

  for (const item of items) {
    const temaId = item.pregunta.tema_id;
    const tBucket = temaBuckets.get(temaId) ?? {
      aciertos: 0,
      fallos: 0,
      blancos: 0,
    };

    const epKey = item.epigrafe
      ? item.epigrafe.id
      : `sin-epigrafe-${temaId}`;
    const eBucket = epigrafeBuckets.get(epKey) ?? {
      temaId,
      epigrafeId: item.epigrafe?.id ?? null,
      code: item.epigrafe
        ? `T${formatTemaNumber(temaId)} · ${item.epigrafe.codigo_jerarquico}`
        : `T${formatTemaNumber(temaId)} · General`,
      label: item.epigrafe?.titulo ?? 'Sin epígrafe asignado',
      aciertos: 0,
      fallos: 0,
      blancos: 0,
    };

    if (item.respuestaDada === null) {
      tBucket.blancos += 1;
      eBucket.blancos += 1;
    } else if (item.esCorrecta) {
      tBucket.aciertos += 1;
      eBucket.aciertos += 1;
    } else {
      tBucket.fallos += 1;
      eBucket.fallos += 1;
    }

    temaBuckets.set(temaId, tBucket);
    epigrafeBuckets.set(epKey, eBucket);
  }

  const byTema: BreakdownRow[] = Array.from(temaBuckets.entries())
    .sort(([a], [b]) => a - b)
    .map(([temaId, bucket]) => {
      const score = calculateCamScore(bucket);
      const tema = temasById.get(temaId);
      return {
        key: `tema-${temaId}`,
        code: `T${formatTemaNumber(temaId)}`,
        label: tema?.titulo ?? `Tema ${formatTemaNumber(temaId)}`,
        temaId,
        epigrafeId: null,
        total: score.total,
        aciertos: score.aciertos,
        fallos: score.fallos,
        blancos: score.blancos,
        puntuacionNeta: score.puntuacionNeta,
        notaSobre10: score.notaSobre10,
      };
    });

  const byEpigrafe: BreakdownRow[] = Array.from(epigrafeBuckets.entries())
    .map(([key, bucket]) => {
      const score = calculateCamScore(bucket);
      return {
        key,
        code: bucket.code,
        label: bucket.label,
        temaId: bucket.temaId,
        epigrafeId: bucket.epigrafeId,
        total: score.total,
        aciertos: score.aciertos,
        fallos: score.fallos,
        blancos: score.blancos,
        puntuacionNeta: score.puntuacionNeta,
        notaSobre10: score.notaSobre10,
      };
    })
    .sort((a, b) => {
      if (a.temaId !== b.temaId) return a.temaId - b.temaId;
      return a.code.localeCompare(b.code, 'es', { numeric: true });
    });

  return { byTema, byEpigrafe };
}

export function formatDecimalEs(value: number, decimals = 2): string {
  return value.toLocaleString('es-ES', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatMinutesSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatHumanDuration(totalSeconds: number | null): string {
  if (totalSeconds === null || totalSeconds < 0) return '—';
  const safe = Math.floor(totalSeconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

export function formatMsShort(ms: number | null): string {
  if (ms === null || ms < 0) return '—';
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1).replace('.', ',')}s`;
  }
  return formatMinutesSeconds(Math.round(seconds));
}

export function formatSessionDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export async function computeEnunciadoHash(enunciado: string): Promise<string> {
  const normalized = enunciado
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback determinista si WebCrypto no está disponible en un entorno HTTP sin TLS
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}
