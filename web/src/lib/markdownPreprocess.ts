const BCM_FIGURES_MARKER_RE = /<!--\s*bcm-figures:(?:start|end)\s*-->/g;
const BCM_FIGURES_MARKER_TEST_RE = /<!--\s*bcm-figures:(?:start|end)\s*-->/;
const BCM_FIGURES_BLOCK_RE =
  /<!--\s*bcm-figures:start\s*-->([\s\S]*?)(?:<!--\s*bcm-figures:end\s*-->|$)/g;
const FIRST_IMAGE_ALT_RE = /!\[([^\]]+)\]\([^)\n]+\)/;

/**
 * Normaliza una línea de pie de figura para comparación exacta ignorando
 * diferencias de espacios, puntuación final, énfasis envolvente o corchetes
 * saneados al generar el `alt` Markdown.
 */
function normalizeCaptionLine(text: string): string {
  return text
    .normalize('NFC')
    .trim()
    .replace(/[\s.,;:!?…\-–—]+$/u, '')
    .replace(/^\*\*([^*]+)\*\*$/, '$1')
    .replace(/^\*([^*]+)\*$/, '$1')
    .replace(/^__([^_]+)__$/, '$1')
    .replace(/^_([^_]+)_$/, '$1')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\s+/g, ' ')
    .replace(/[\s.,;:!?…\-–—]+$/u, '')
    .trim();
}

/**
 * Si el bloque de texto inmediatamente anterior a `<!-- bcm-figures:start -->`
 * contiene una línea (o es un bloque completo) equivalente al `alt` de la
 * primera imagen del bloque de figuras, la elimina para evitar pies duplicados.
 */
function deduplicateTrailingCaption(before: string, firstAlt: string): string {
  const normalizedAlt = normalizeCaptionLine(firstAlt);
  if (!normalizedAlt) return before;

  const trimmedEnd = before.replace(/[ \t\r\n]+$/, '');
  if (!trimmedEnd) return before;

  // Aislar el último bloque de texto (separado por al menos una línea en blanco)
  const blockSepRe = /\r?\n[ \t]*\r?\n/g;
  let lastSepStart = 0;
  let lastSepEnd = 0;
  let sepMatch: RegExpExecArray | null;

  while ((sepMatch = blockSepRe.exec(trimmedEnd)) !== null) {
    lastSepStart = sepMatch.index;
    lastSepEnd = sepMatch.index + sepMatch[0].length;
  }

  const hasEarlierBlocks = lastSepEnd > 0;
  const earlierPart = hasEarlierBlocks
    ? trimmedEnd.slice(0, lastSepStart).replace(/[ \t\r\n]+$/, '')
    : '';
  const lastBlock = trimmedEnd.slice(lastSepEnd);
  const trailingWhitespace = before.slice(trimmedEnd.length);

  // Caso 1: el bloque inmediatamente anterior completo coincide con el `alt`
  if (normalizeCaptionLine(lastBlock) === normalizedAlt) {
    return earlierPart ? `${earlierPart}${trailingWhitespace}` : '';
  }

  // Caso 2: alguna línea dentro del bloque inmediatamente anterior coincide con el `alt`
  const lines = lastBlock.split(/\r?\n/);
  let removed = false;
  const keptLines = lines.filter((line) => {
    if (normalizeCaptionLine(line) === normalizedAlt) {
      removed = true;
      return false;
    }
    return true;
  });

  if (!removed) return before;

  const hasVisibleLines = keptLines.some((line) => line.trim().length > 0);
  if (!hasVisibleLines) {
    return earlierPart ? `${earlierPart}${trailingWhitespace}` : '';
  }

  const cleanedLastBlock = keptLines
    .join('\n')
    .replace(/^[ \t]*\r?\n+|\r?\n+[ \t]*$/g, '');

  return hasEarlierBlocks && earlierPart
    ? `${earlierPart}\n\n${cleanedLastBlock}${trailingWhitespace}`
    : `${cleanedLastBlock}${trailingWhitespace}`;
}

/**
 * Preprocesa `contenido_md` antes de pasarlo a `react-markdown`:
 * 1. Elimina pies de figura redundantes en el bloque inmediatamente anterior a
 *    `<!-- bcm-figures:start -->` cuando coinciden con el `alt` de la primera figura.
 * 2. Elimina las marcas de comentario `<!-- bcm-figures:start -->` y
 *    `<!-- bcm-figures:end -->` para que nunca se impriman como texto literal.
 */
export function preprocessTemarioMarkdown(markdown: string): string {
  if (!markdown || !BCM_FIGURES_MARKER_TEST_RE.test(markdown)) {
    return markdown;
  }

  let result = '';
  let lastIndex = 0;

  BCM_FIGURES_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = BCM_FIGURES_BLOCK_RE.exec(markdown)) !== null) {
    const rawBefore = markdown.slice(lastIndex, match.index);
    const blockInner = match[1];
    const firstAltMatch = FIRST_IMAGE_ALT_RE.exec(blockInner);

    const cleanedBefore = firstAltMatch
      ? deduplicateTrailingCaption(rawBefore, firstAltMatch[1])
      : rawBefore;

    const cleanedInner = blockInner.replace(BCM_FIGURES_MARKER_RE, '').trim();

    if (cleanedBefore.trim()) {
      const normalizedBefore = cleanedBefore.replace(/[ \t\r\n]+$/, '');
      result += result
        ? `\n\n${normalizedBefore.replace(/^[ \t]*\r?\n+/, '')}`
        : normalizedBefore;
    }

    if (cleanedInner) {
      result += result ? `\n\n${cleanedInner}` : cleanedInner;
    }

    lastIndex = match.index + match[0].length;
  }

  const tail = markdown.slice(lastIndex);
  if (tail.trim()) {
    const normalizedTail = tail.replace(/^[ \t]*\r?\n+/, '');
    result += result ? `\n\n${normalizedTail}` : normalizedTail;
  } else if (lastIndex === 0) {
    result = markdown;
  }

  return result.replace(BCM_FIGURES_MARKER_RE, '').trim();
}
