export const MIN_SEARCH_QUERY_LENGTH = 2;

export interface SearchTextSegment {
  kind: 'text' | 'match';
  text: string;
}

/**
 * Normaliza una cadena eliminando tildes/diacríticos y convirtiendo a minúsculas.
 */
export function normalizeSearchTerm(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

interface FoldedTextMap {
  folded: string;
  startMap: number[];
  endMap: number[];
}

const COMBINING_MARK_RE = /[\u0300-\u036f]/;

/**
 * Pliega el texto eliminando diacríticos y pasando a minúsculas mientras
 * conserva el mapeo exacto [inicio, fin) de cada carácter en el texto original.
 */
function foldTextWithIndexMap(text: string): FoldedTextMap {
  let folded = '';
  const startMap: number[] = [];
  const endMap: number[] = [];

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (COMBINING_MARK_RE.test(ch)) {
      if (endMap.length > 0) {
        endMap[endMap.length - 1] = i + 1;
      }
      continue;
    }

    const stripped = ch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    for (let j = 0; j < stripped.length; j += 1) {
      folded += stripped[j];
      startMap.push(i);
      endMap.push(i + 1);
    }
  }

  return { folded, startMap, endMap };
}

/**
 * Divide un texto en segmentos planos y coincidencias de `query`
 * (búsqueda insensible a mayúsculas y tildes, sin riesgo de regex).
 */
export function splitTextBySearchTerm(
  text: string,
  query: string
): SearchTextSegment[] {
  if (!text) return [];
  const normQuery = normalizeSearchTerm(query);
  if (normQuery.length < MIN_SEARCH_QUERY_LENGTH) {
    return [{ kind: 'text', text }];
  }

  const { folded, startMap, endMap } = foldTextWithIndexMap(text);
  const firstPos = folded.indexOf(normQuery);
  if (firstPos === -1) {
    return [{ kind: 'text', text }];
  }

  const segments: SearchTextSegment[] = [];
  let cursorOrig = 0;
  let searchPos = firstPos;

  while (searchPos !== -1) {
    const matchStart = startMap[searchPos];
    const matchEnd = endMap[searchPos + normQuery.length - 1];

    if (
      matchStart !== undefined &&
      matchEnd !== undefined &&
      matchStart >= cursorOrig
    ) {
      if (matchStart > cursorOrig) {
        segments.push({
          kind: 'text',
          text: text.slice(cursorOrig, matchStart),
        });
      }
      segments.push({
        kind: 'match',
        text: text.slice(matchStart, matchEnd),
      });
      cursorOrig = matchEnd;
    }

    searchPos = folded.indexOf(normQuery, searchPos + normQuery.length);
  }

  if (cursorOrig < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursorOrig) });
  }

  return segments;
}

/**
 * Limpia sintaxis Markdown básica para mostrar extractos legibles en resultados de búsqueda.
 */
function stripMarkdownForSnippet(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) =>
      alt.trim() ? `[Figura: ${alt.trim()}]` : ''
    )
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrae un fragmento contextual centrado en la primera coincidencia de `query`
 * (insensible a tildes) para previsualización en resultados globales.
 */
export function extractSearchSnippet(
  markdown: string,
  query: string,
  maxLength = 150
): string {
  const plain = stripMarkdownForSnippet(markdown);
  if (!plain) return '';

  const normQuery = normalizeSearchTerm(query);
  if (normQuery.length < MIN_SEARCH_QUERY_LENGTH) {
    return plain.length > maxLength
      ? `${plain.slice(0, maxLength).trimEnd()}…`
      : plain;
  }

  const { folded, startMap, endMap } = foldTextWithIndexMap(plain);
  const matchIdx = folded.indexOf(normQuery);

  if (matchIdx === -1) {
    return plain.length > maxLength
      ? `${plain.slice(0, maxLength).trimEnd()}…`
      : plain;
  }

  const matchStart = startMap[matchIdx] ?? 0;
  const matchEnd = endMap[matchIdx + normQuery.length - 1] ?? matchStart;
  const contextBefore = Math.floor((maxLength - (matchEnd - matchStart)) * 0.4);
  const rawStart = Math.max(0, matchStart - Math.max(24, contextBefore));
  const rawEnd = Math.min(plain.length, rawStart + maxLength);

  let start = rawStart;
  if (start > 0) {
    const nextSpace = plain.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchStart) {
      start = nextSpace + 1;
    }
  }

  let end = rawEnd;
  if (end < plain.length) {
    const prevSpace = plain.lastIndexOf(' ', end);
    if (prevSpace > matchEnd) {
      end = prevSpace;
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < plain.length ? '…' : '';
  return `${prefix}${plain.slice(start, end).trim()}${suffix}`;
}

/**
 * Escapa comodines de PostgreSQL ILIKE (`\`, `%`, `_`) y envuelve en `%...%`.
 */
export function buildIlikePattern(query: string): string {
  const escaped = query
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
  return `%${escaped}%`;
}
