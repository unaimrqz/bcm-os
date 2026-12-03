import {
  PSICO_APTITUD_ORDER,
  PSICO_STORAGE_KEY,
  type PsicoAptitudBreakdown,
  type PsicoAptitudGlobalStat,
  type PsicoAptitudId,
  type PsicoCorrectionMode,
  type PsicoGlobalAnalytics,
  type PsicoReviewedItem,
  type PsicoScoreSummary,
  type PsicoSessionMode,
  type PsicoSessionRecord,
} from './types.ts';

const MAX_STORED_SESSIONS = 30;

interface StoredEnvelopeV1 {
  version: 1;
  sessions: PsicoSessionRecord[];
}

/**
 * Fórmula oficial CAM:
 *   Puntuación neta = A - F / 3  (en blanco = 0)
 *   Nota sobre 10   = max(0, (Puntuación neta / N) * 10)
 */
export function calculatePsicoScore(counts: {
  aciertos: number;
  fallos: number;
  blancos: number;
}): PsicoScoreSummary {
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

export function summarizePsicoItems(
  items: readonly PsicoReviewedItem[]
): PsicoScoreSummary {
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

  return calculatePsicoScore({ aciertos, fallos, blancos });
}

export function computePsicoAptitudBreakdowns(
  items: readonly PsicoReviewedItem[]
): PsicoAptitudBreakdown[] {
  const buckets = new Map<
    PsicoAptitudId,
    { aciertos: number; fallos: number; blancos: number; totalMs: number }
  >();

  for (const item of items) {
    const apt = item.question.aptitud;
    const bucket = buckets.get(apt) ?? {
      aciertos: 0,
      fallos: 0,
      blancos: 0,
      totalMs: 0,
    };
    if (item.respuestaDada === null) {
      bucket.blancos += 1;
    } else if (item.esCorrecta) {
      bucket.aciertos += 1;
    } else {
      bucket.fallos += 1;
    }
    bucket.totalMs += Math.max(0, item.tiempoMs || 0);
    buckets.set(apt, bucket);
  }

  const rows: PsicoAptitudBreakdown[] = [];
  for (const apt of PSICO_APTITUD_ORDER) {
    const bucket = buckets.get(apt);
    if (!bucket) continue;
    const score = calculatePsicoScore(bucket);
    rows.push({
      aptitud: apt,
      total: score.total,
      aciertos: score.aciertos,
      fallos: score.fallos,
      blancos: score.blancos,
      puntuacionNeta: score.puntuacionNeta,
      notaSobre10: score.notaSobre10,
      precisionPct: score.total > 0 ? Math.round((score.aciertos / score.total) * 100) : 0,
      avgTimeMs: score.total > 0 ? Math.round(bucket.totalMs / score.total) : 0,
    });
  }

  return rows;
}

export function buildPsicoSessionRecord(params: {
  modo: PsicoSessionMode;
  correctionMode: PsicoCorrectionMode;
  createdAt: string;
  finishedAt: string;
  duracionSegundos: number;
  items: PsicoReviewedItem[];
}): PsicoSessionRecord {
  const score = summarizePsicoItems(params.items);
  const byAptitud = computePsicoAptitudBreakdowns(params.items);
  const aptitudesIncluidas = byAptitud.map((b) => b.aptitud);

  const totalItemMs = params.items.reduce(
    (acc, item) => acc + Math.max(0, item.tiempoMs || 0),
    0
  );
  const fallbackTotalMs = Math.max(0, params.duracionSegundos) * 1000;
  const effectiveTotalMs = totalItemMs > 0 ? totalItemMs : fallbackTotalMs;
  const avgTimeMs =
    params.items.length > 0 ? Math.round(effectiveTotalMs / params.items.length) : 0;

  return {
    id: `psico-ses-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    modo: params.modo,
    correctionMode: params.correctionMode,
    aptitudesIncluidas,
    createdAt: params.createdAt,
    finishedAt: params.finishedAt,
    duracionSegundos: Math.max(0, Math.round(params.duracionSegundos)),
    score,
    avgTimeMs,
    byAptitud,
    items: params.items,
  };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadPsicoHistory(): PsicoSessionRecord[] {
  const storage = getSafeStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(PSICO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<StoredEnvelopeV1> | null;
    if (
      !parsed ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.sessions)
    ) {
      return [];
    }
    return parsed.sessions.filter(
      (s): s is PsicoSessionRecord =>
        Boolean(s && typeof s.id === 'string' && Array.isArray(s.items) && s.score)
    );
  } catch {
    return [];
  }
}

function writePsicoHistory(sessions: PsicoSessionRecord[]): PsicoSessionRecord[] {
  const storage = getSafeStorage();
  let trimmed = sessions.slice(0, MAX_STORED_SESSIONS);
  if (!storage) return trimmed;

  while (trimmed.length > 0) {
    const payload: StoredEnvelopeV1 = {
      version: 1,
      sessions: trimmed,
    };
    try {
      storage.setItem(PSICO_STORAGE_KEY, JSON.stringify(payload));
      return trimmed;
    } catch {
      // Si se alcanza el límite de cuota, recortar las sesiones más antiguas
      trimmed = trimmed.slice(0, Math.max(0, trimmed.length - 5));
    }
  }

  try {
    const emptyPayload: StoredEnvelopeV1 = { version: 1, sessions: [] };
    storage.setItem(PSICO_STORAGE_KEY, JSON.stringify(emptyPayload));
  } catch {
    // Ignorar fallo silencioso si el almacenamiento está bloqueado
  }
  return [];
}

export function savePsicoSession(
  record: PsicoSessionRecord
): PsicoSessionRecord[] {
  const current = loadPsicoHistory().filter((s) => s.id !== record.id);
  const updated = [record, ...current];
  return writePsicoHistory(updated);
}

export function deletePsicoSession(sessionId: string): PsicoSessionRecord[] {
  const current = loadPsicoHistory().filter((s) => s.id !== sessionId);
  return writePsicoHistory(current);
}

export function clearPsicoHistory(): PsicoSessionRecord[] {
  return writePsicoHistory([]);
}

export function computePsicoGlobalAnalytics(
  sessions: readonly PsicoSessionRecord[]
): PsicoGlobalAnalytics {
  const buckets = new Map<
    PsicoAptitudId,
    { aciertos: number; fallos: number; blancos: number; totalMs: number }
  >();

  for (const apt of PSICO_APTITUD_ORDER) {
    buckets.set(apt, { aciertos: 0, fallos: 0, blancos: 0, totalMs: 0 });
  }

  let totalQuestions = 0;
  let totalAciertos = 0;
  let totalTimeMs = 0;
  let notaSum = 0;

  for (const session of sessions) {
    notaSum += session.score.notaSobre10;
    for (const item of session.items) {
      totalQuestions += 1;
      const ms = Math.max(0, item.tiempoMs || 0);
      totalTimeMs += ms;
      const bucket = buckets.get(item.question.aptitud);
      if (!bucket) continue;

      if (item.respuestaDada === null) {
        bucket.blancos += 1;
      } else if (item.esCorrecta) {
        bucket.aciertos += 1;
        totalAciertos += 1;
      } else {
        bucket.fallos += 1;
      }
      bucket.totalMs += ms;
    }
  }

  const aptitudStats: PsicoAptitudGlobalStat[] = PSICO_APTITUD_ORDER.map(
    (apt) => {
      const b = buckets.get(apt)!;
      const total = b.aciertos + b.fallos + b.blancos;
      return {
        aptitud: apt,
        total,
        aciertos: b.aciertos,
        fallos: b.fallos,
        blancos: b.blancos,
        precisionPct: total > 0 ? Math.round((b.aciertos / total) * 100) : null,
        avgTimeMs: total > 0 ? Math.round(b.totalMs / total) : null,
      };
    }
  );

  const practiced = aptitudStats.filter((s) => s.total > 0);
  const unpracticed = aptitudStats.filter((s) => s.total === 0);

  let weakestAptitud: PsicoAptitudId = PSICO_APTITUD_ORDER[0];
  let weakestReason: PsicoGlobalAnalytics['weakestReason'] = 'unpracticed';

  if (practiced.length > 0) {
    const sortedByWeakness = [...practiced].sort((a, b) => {
      const accA = a.precisionPct ?? 0;
      const accB = b.precisionPct ?? 0;
      if (accA !== accB) return accA - accB;
      return (b.avgTimeMs ?? 0) - (a.avgTimeMs ?? 0);
    });

    const lowest = sortedByWeakness[0];
    if ((lowest.precisionPct ?? 0) < 80 || unpracticed.length === 0) {
      weakestAptitud = lowest.aptitud;
      weakestReason =
        (lowest.precisionPct ?? 0) >= 85 && (lowest.avgTimeMs ?? 0) > 60000
          ? 'slowest_pace'
          : 'lowest_accuracy';
    } else {
      weakestAptitud = unpracticed[0].aptitud;
      weakestReason = 'unpracticed';
    }
  }

  const averageNotaCam =
    sessions.length > 0
      ? Math.round((notaSum / sessions.length) * 100) / 100
      : null;

  const averageSecPerQuestion =
    totalQuestions > 0
      ? Math.round((totalTimeMs / totalQuestions / 1000) * 10) / 10
      : null;

  const globalAccuracyPct =
    totalQuestions > 0
      ? Math.round((totalAciertos / totalQuestions) * 100)
      : null;

  return {
    totalSessions: sessions.length,
    totalQuestions,
    averageNotaCam,
    averageSecPerQuestion,
    globalAccuracyPct,
    aptitudStats,
    weakestAptitud,
    weakestReason,
  };
}
