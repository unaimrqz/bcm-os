import type { FailedQuoteHighlight } from '../../lib/learningEngine';

export type OcclusionCategory = 'cifra' | 'norma' | 'modal';

export interface TextSegment {
  kind: 'text';
  text: string;
}

export interface OcclusionSegment {
  kind: 'occlusion';
  text: string;
  category: OcclusionCategory;
}

export type ActiveOcclusionSegment = TextSegment | OcclusionSegment;

export interface FailedHighlightSegment {
  kind: 'failed';
  text: string;
  quote: FailedQuoteHighlight;
}

export type QuoteSplitSegment = TextSegment | FailedHighlightSegment;

export const OCCLUSION_CATEGORY_LABELS: Record<OcclusionCategory, string> = {
  cifra: 'cifra/plazo',
  norma: 'art./ley',
  modal: 'modal',
};

/**
 * Patrones de alta preguntabilidad en el Tribunal CAM:
 * 1) Referencias a artículos, disposiciones y leyes (Art. 14, Artículo 23.2, Ley 31/1995, RD 314/2006)
 * 2) Plazos y cifras con unidades (15 días hábiles, 3 meses, 40 %, 10 metros, 4 bares, 600 ºC, 20 kV, etc.)
 * 3) Verbos modales trampa (deberá/podrá, deberán/podrán, etc.)
 */
const NORMA_PATTERN =
  '(?:(?:Artículos?|Arts?\\.)\\s*\\d+(?:\\.\\d+)*(?:\\s*(?:bis|ter|quáter))?|(?:Disposición\\s+(?:adicional|transitoria|final|derogatoria)(?:\\s+(?:única|primera|segunda|tercera|cuarta|quinta|\\d+[ªº]?))?)|(?:(?:Ley\\s+Orgánica|Real\\s+Decreto\\s+Legislativo|Real\\s+Decreto|Decreto\\s+Legislativo|Decreto|Ley|Orden)\\s+\\d+\\/\\d{4}))';

const UNIT_PATTERN =
  '(?:días?\\s+(?:hábiles|naturales)|días?|semanas?|meses?|años?|horas?|minutos?|min|segundos?|seg|%|por\\s+ciento|metros?\\s+(?:cuadrados?|cúbicos?)|metros?|m\\.?c\\.?a\\.?|m[²³]|m2|m3|km\\/h|km|cm|mm|m|hectáreas?|ha|litros?\\/min(?:uto)?|litros?|l\\/min|m³\\/h|bares?|bar|atm|kPa|MPa|º\\s*C|°\\s*C|grados?(?:\\s+(?:centígrados?|Celsius))?|kV|mV|V|mA|A|MW|kW|W|Hz|dB|kg|g|toneladas?|kN|N|ppm|mSv|Sv|plazas?|plantas?)';

const CIFRA_PATTERN = `\\d+(?:[.,]\\d+)?(?:\\s*(?:a|-|–|y)\\s*\\d+(?:[.,]\\d+)?)?\\s*${UNIT_PATTERN}`;

const MODAL_PATTERN =
  '(?:deberá[ns]?|podrá[ns]?|deberían?|podrían?|tendrá[ns]?\\s+que|habrá[ns]?\\s+de)';

const COMBINED_OCCLUSION_REGEX = new RegExp(
  `(?<![\\p{L}\\d])(?:(?<norma>${NORMA_PATTERN})|(?<cifra>${CIFRA_PATTERN})|(?<modal>${MODAL_PATTERN}))(?=$|[\\s,.;:)\\]}!?/—–-])`,
  'giu'
);

export function tokenizeOcclusionSegments(
  text: string
): ActiveOcclusionSegment[] {
  if (!text) return [];

  COMBINED_OCCLUSION_REGEX.lastIndex = 0;
  const segments: ActiveOcclusionSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = COMBINED_OCCLUSION_REGEX.exec(text)) !== null) {
    const start = match.index;
    const matchedText = match[0];

    if (start > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, start) });
    }

    let category: OcclusionCategory = 'cifra';
    if (match.groups?.norma) {
      category = 'norma';
    } else if (match.groups?.modal) {
      category = 'modal';
    }

    segments.push({
      kind: 'occlusion',
      text: matchedText,
      category,
    });

    lastIndex = start + matchedText.length;

    // Protección frente a bucles vacíos
    if (matchedText.length === 0) {
      COMBINED_OCCLUSION_REGEX.lastIndex += 1;
    }
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ kind: 'text', text }];
}

export function countOcclusionTargetsInMarkdown(markdown: string): number {
  if (!markdown) return 0;
  // Excluir bloques de código cercados para conteo fiel
  const stripped = markdown.replace(/```[\s\S]*?```/g, ' ');
  COMBINED_OCCLUSION_REGEX.lastIndex = 0;
  let count = 0;
  while (COMBINED_OCCLUSION_REGEX.exec(stripped) !== null) {
    count += 1;
  }
  return count;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanCitaLiteral(raw: string): string {
  return raw
    .trim()
    .replace(/^[«"“'‘]+/, '')
    .replace(/[»"”'’]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildFlexibleQuoteRegex(snippet: string): RegExp | null {
  const cleaned = cleanCitaLiteral(snippet);
  if (cleaned.length < 12) return null;

  const pattern = escapeRegex(cleaned).replace(/\s+/g, '\\s+');
  try {
    return new RegExp(pattern, 'giu');
  } catch {
    return null;
  }
}

interface QuoteMatcherEntry {
  quote: FailedQuoteHighlight;
  primaryRegex: RegExp | null;
  clauseRegexes: RegExp[];
}

function compileQuoteMatchers(
  quotes: readonly FailedQuoteHighlight[]
): QuoteMatcherEntry[] {
  const entries: QuoteMatcherEntry[] = [];

  for (const quote of quotes) {
    const cleaned = cleanCitaLiteral(quote.citaLiteral);
    if (cleaned.length < 12) continue;

    const primaryRegex = buildFlexibleQuoteRegex(cleaned);
    const clauseRegexes: RegExp[] = [];

    // Si la cita es larga, preparamos subcláusulas (>= 24 caracteres) por si el Markdown divide la frase con negritas/saltos
    if (cleaned.length > 48) {
      const clauses = cleaned
        .split(/[.;:\n]+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 24);
      for (const clause of clauses) {
        const rx = buildFlexibleQuoteRegex(clause);
        if (rx) clauseRegexes.push(rx);
      }
    }

    if (primaryRegex || clauseRegexes.length > 0) {
      entries.push({ quote, primaryRegex, clauseRegexes });
    }
  }

  return entries;
}

/**
 * Busca coincidencias de `cita_literal` de preguntas falladas dentro de un nodo de texto
 * y devuelve segmentos limpios sin solapamientos.
 */
export function splitTextByFailedQuotes(
  text: string,
  quotes: readonly FailedQuoteHighlight[]
): QuoteSplitSegment[] {
  if (!text || quotes.length === 0) {
    return text ? [{ kind: 'text', text }] : [];
  }

  const matchers = compileQuoteMatchers(quotes);
  if (matchers.length === 0) {
    return [{ kind: 'text', text }];
  }

  const hits: Array<{
    start: number;
    end: number;
    quote: FailedQuoteHighlight;
  }> = [];

  for (const entry of matchers) {
    let matchedEntry = false;

    if (entry.primaryRegex) {
      entry.primaryRegex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = entry.primaryRegex.exec(text)) !== null) {
        if (m[0].length > 0) {
          hits.push({
            start: m.index,
            end: m.index + m[0].length,
            quote: entry.quote,
          });
          matchedEntry = true;
        } else {
          entry.primaryRegex.lastIndex += 1;
        }
      }
    }

    if (!matchedEntry && entry.clauseRegexes.length > 0) {
      for (const rx of entry.clauseRegexes) {
        rx.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = rx.exec(text)) !== null) {
          if (m[0].length > 0) {
            hits.push({
              start: m.index,
              end: m.index + m[0].length,
              quote: entry.quote,
            });
          } else {
            rx.lastIndex += 1;
          }
        }
      }
    }
  }

  if (hits.length === 0) {
    return [{ kind: 'text', text }];
  }

  // Ordenar por inicio ascendente y longitud descendente para preferir coincidencias más completas
  hits.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return b.end - a.end;
  });

  // Fusionar / filtrar solapamientos manteniendo intervalos disjuntos
  const nonOverlapping: typeof hits = [];
  let cursorEnd = 0;
  for (const hit of hits) {
    if (hit.start < cursorEnd) continue;
    nonOverlapping.push(hit);
    cursorEnd = hit.end;
  }

  const segments: QuoteSplitSegment[] = [];
  let cursor = 0;
  for (const hit of nonOverlapping) {
    if (hit.start > cursor) {
      segments.push({ kind: 'text', text: text.slice(cursor, hit.start) });
    }
    segments.push({
      kind: 'failed',
      text: text.slice(hit.start, hit.end),
      quote: hit.quote,
    });
    cursor = hit.end;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) });
  }

  return segments;
}

/**
 * Comprueba qué citas literales vinculadas a un epígrafe concreto no pudieron
 * encontrarse literalmente en su Markdown (por ejemplo por formato PDF o tablas)
 * para mostrarlas en un bloque compacto de respaldo sin perder trazabilidad.
 */
export function getUnmatchedEpigrafeFailedQuotes(
  markdown: string,
  epigrafeFailedQuotes: readonly FailedQuoteHighlight[]
): FailedQuoteHighlight[] {
  if (epigrafeFailedQuotes.length === 0) return [];

  // Eliminar sintaxis Markdown básica de énfasis para comprobar si el fragmento aparece en texto plano
  const plain = markdown
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/\*/g, '')
    .replace(/`/g, '');

  const unmatched: FailedQuoteHighlight[] = [];
  for (const quote of epigrafeFailedQuotes) {
    const cleaned = cleanCitaLiteral(quote.citaLiteral);
    if (cleaned.length < 12) continue;

    const primary = buildFlexibleQuoteRegex(cleaned);
    if (primary && primary.test(plain)) continue;

    let anyClauseMatched = false;
    if (cleaned.length > 48) {
      const clauses = cleaned
        .split(/[.;:\n]+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 24);
      for (const clause of clauses) {
        const rx = buildFlexibleQuoteRegex(clause);
        if (rx && rx.test(plain)) {
          anyClauseMatched = true;
          break;
        }
      }
    }

    if (!anyClauseMatched) {
      unmatched.push(quote);
    }
  }

  return unmatched;
}
