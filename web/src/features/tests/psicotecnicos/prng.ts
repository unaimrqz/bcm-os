import {
  PSICO_OPTION_LETTERS,
  type PsicoOptionLetter,
  type PsicoQuestion,
} from './types.ts';

/**
 * PRNG determinista Mulberry32 para reproducibilidad y verificación unitaria.
 */
export interface SeededRng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  bool(probability?: number): boolean;
}

export function createRng(seed: number): SeededRng {
  let state = seed >>> 0;
  if (state === 0) {
    state = 0x9e3779b9;
  }

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    return items[Math.floor(next() * items.length)];
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const bool = (probability = 0.5): boolean => next() < probability;

  return { next, int, pick, shuffle, bool };
}

export function normalizeOptionText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface OptionChoiceInput {
  label: string;
  isCorrect: boolean;
  svg?: string;
  canonicalKey?: string;
}

/**
 * Construye exactamente 4 opciones únicas (A-D) barajadas deterministamente
 * y verifica que no existan colisiones entre opciones.
 */
export function buildVerifiedOptions(
  rng: SeededRng,
  correctChoice: { label: string; svg?: string; canonicalKey?: string },
  distractorCandidates: Array<{
    label: string;
    svg?: string;
    canonicalKey?: string;
  }>
): {
  opciones: Record<PsicoOptionLetter, string>;
  optionSvgs?: Record<PsicoOptionLetter, string>;
  optionCanonicalKeys?: Record<PsicoOptionLetter, string>;
  correcta: PsicoOptionLetter;
} {
  const seenKeys = new Set<string>();
  const correctKey =
    correctChoice.canonicalKey ?? normalizeOptionText(correctChoice.label);
  seenKeys.add(correctKey);

  const uniqueDistractors: Array<{
    label: string;
    svg?: string;
    canonicalKey?: string;
  }> = [];

  for (const candidate of distractorCandidates) {
    const key = candidate.canonicalKey ?? normalizeOptionText(candidate.label);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueDistractors.push(candidate);
    if (uniqueDistractors.length === 3) break;
  }

  if (uniqueDistractors.length < 3) {
    throw new Error(
      `Insufficient unique distractors (got ${uniqueDistractors.length}) for answer "${correctChoice.label}"`
    );
  }

  const combined: OptionChoiceInput[] = rng.shuffle([
    { ...correctChoice, isCorrect: true },
    ...uniqueDistractors.map((d) => ({ ...d, isCorrect: false })),
  ]);

  const opciones = {} as Record<PsicoOptionLetter, string>;
  const hasSvg = Boolean(correctChoice.svg);
  const optionSvgs = hasSvg
    ? ({} as Record<PsicoOptionLetter, string>)
    : undefined;
  const hasCanonical = Boolean(correctChoice.canonicalKey);
  const optionCanonicalKeys = hasCanonical
    ? ({} as Record<PsicoOptionLetter, string>)
    : undefined;

  let correcta: PsicoOptionLetter = 'A';

  PSICO_OPTION_LETTERS.forEach((letter, idx) => {
    const entry = combined[idx];
    opciones[letter] = entry.label;
    if (optionSvgs && entry.svg) {
      optionSvgs[letter] = entry.svg;
    }
    if (optionCanonicalKeys && entry.canonicalKey) {
      optionCanonicalKeys[letter] = entry.canonicalKey;
    }
    if (entry.isCorrect) {
      correcta = letter;
    }
  });

  return {
    opciones,
    optionSvgs,
    optionCanonicalKeys,
    correcta,
  };
}

/**
 * Validación básica de SVG bien formado y sin valores NaN/undefined.
 */
export function isValidSvgMarkup(svg: string): boolean {
  const trimmed = svg.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return false;
  if (!trimmed.includes('viewBox="')) return false;
  if (/\bNaN\b|\bundefined\b|\bInfinity\b/.test(trimmed)) return false;

  const openTags = (trimmed.match(/<svg\b/g) ?? []).length;
  const closeTags = (trimmed.match(/<\/svg>/g) ?? []).length;
  if (openTags !== 1 || closeTags !== 1) return false;

  return true;
}

/**
 * Verificación estricta de invariantes de cualquier ítem psicotécnico.
 */
export function assertValidPsicoQuestion(question: PsicoQuestion): void {
  if (!question.id || !question.enunciado.trim() || !question.explicacion.trim()) {
    throw new Error(`Invalid empty metadata in question ${question.id}`);
  }

  if (!PSICO_OPTION_LETTERS.includes(question.correcta)) {
    throw new Error(
      `Invalid correct option "${String(question.correcta)}" in question ${question.id}`
    );
  }

  const seen = new Set<string>();
  for (const letter of PSICO_OPTION_LETTERS) {
    const text = question.opciones[letter];
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error(`Empty option ${letter} in question ${question.id}`);
    }
    const key =
      question.optionCanonicalKeys?.[letter] ?? normalizeOptionText(text);
    if (seen.has(key)) {
      throw new Error(
        `Duplicate option detected (${key}) in question ${question.id}`
      );
    }
    seen.add(key);

    if (question.optionSvgs) {
      const svg = question.optionSvgs[letter];
      if (!svg || !isValidSvgMarkup(svg)) {
        throw new Error(
          `Invalid option SVG for ${letter} in question ${question.id}`
        );
      }
    }
  }

  if (question.visual?.kind === 'svg') {
    if (!isValidSvgMarkup(question.visual.svg)) {
      throw new Error(`Invalid prompt visual SVG in question ${question.id}`);
    }
  }
}

export function formatNumberEs(value: number, maxDecimals = 2): string {
  const rounded =
    Math.round((value + Number.EPSILON) * Math.pow(10, maxDecimals)) /
    Math.pow(10, maxDecimals);
  const safeZero = Object.is(rounded, -0) ? 0 : rounded;
  if (Number.isInteger(safeZero)) {
    return safeZero.toLocaleString('es-ES');
  }
  return safeZero.toLocaleString('es-ES', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}
