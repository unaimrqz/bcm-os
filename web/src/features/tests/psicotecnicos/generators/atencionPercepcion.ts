import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
  type SeededRng,
} from '../prng.ts';
import type { PsicoQuestion } from '../types.ts';

const CONFUSABLE_MAP: Record<string, readonly string[]> = {
  '0': ['O', 'Q', '8'],
  O: ['0', 'Q', 'C'],
  '1': ['I', '7', 'L'],
  I: ['1', 'L', 'T'],
  L: ['I', '1', 'E'],
  B: ['8', 'R', 'P'],
  '8': ['B', '3', '6'],
  S: ['5', 'Z', '8'],
  '5': ['S', '6', '3'],
  M: ['N', 'W', 'H'],
  N: ['M', 'Ñ', 'H'],
  Ñ: ['N', 'M'],
  C: ['G', 'O', 'Q'],
  G: ['C', '6', 'Q'],
  E: ['F', 'B', '3'],
  F: ['E', 'P', 'T'],
  '6': ['9', '8', 'G'],
  '9': ['6', '8', '0'],
  '2': ['Z', '7', '3'],
  Z: ['2', 'S', '7'],
  K: ['X', 'R', 'H'],
  X: ['K', 'Y', 'V'],
  P: ['R', 'B', 'F'],
  R: ['P', 'B', 'K'],
  '3': ['8', '5', 'E'],
  '4': ['A', '9', '7'],
  '7': ['1', '2', 'T'],
  Q: ['O', '0', 'G'],
  H: ['M', 'N', 'A'],
  V: ['W', 'Y', 'U'],
};

const CODE_ALPHABET = Object.keys(CONFUSABLE_MAP);

function randomCode(rng: SeededRng, blockLengths: readonly number[]): string {
  return blockLengths
    .map((len) => {
      let block = '';
      for (let i = 0; i < len; i += 1) {
        block += rng.pick(CODE_ALPHABET);
      }
      return block;
    })
    .join('-');
}

function mutateCodeAtPositions(
  rng: SeededRng,
  base: string,
  positions: readonly number[]
): string {
  const chars = base.split('');
  for (const pos of positions) {
    const original = chars[pos];
    const confusables = CONFUSABLE_MAP[original] ?? ['X', 'Z', '9'];
    const replacement = rng.pick(confusables.filter((c) => c !== original));
    chars[pos] = replacement;
  }
  return chars.join('');
}

function genContarDiferencias(rng: SeededRng, id: string): PsicoQuestion {
  const base = randomCode(rng, [4, 4, 4]);
  const mutableIndices: number[] = [];
  for (let i = 0; i < base.length; i += 1) {
    if (base[i] !== '-') mutableIndices.push(i);
  }

  const diffCount = rng.int(1, 4);
  const chosenPositions = rng
    .shuffle(mutableIndices)
    .slice(0, diffCount)
    .sort((a, b) => a - b);
  const mutated = mutateCodeAtPositions(rng, base, chosenPositions);

  // Recalcular diferencias exactas como verificación adicional
  const diffDetails: string[] = [];
  let realCount = 0;
  for (let i = 0; i < base.length; i += 1) {
    if (base[i] !== mutated[i]) {
      realCount += 1;
      diffDetails.push(`pos. ${i + 1} (${base[i]} ≠ ${mutated[i]})`);
    }
  }

  const formatDiffLabel = (n: number) =>
    n === 1 ? '1 diferencia' : `${n} diferencias`;

  const candidateCounts = [0, 1, 2, 3, 4, 5].filter((n) => n !== realCount);
  const preferredCounts = [
    realCount - 1,
    realCount + 1,
    realCount === 1 ? 3 : realCount - 2,
    ...candidateCounts,
  ].filter((n) => n >= 0);

  const opts = buildVerifiedOptions(
    rng,
    { label: formatDiffLabel(realCount) },
    preferredCounts.map((n) => ({ label: formatDiffLabel(n) }))
  );

  return {
    id,
    aptitud: 'atencion_percepcion',
    subtipo: 'contar_diferencias',
    subtipoLabel: 'Comparación de códigos',
    enunciado:
      'Compara carácter a carácter los dos códigos alfanuméricos. ¿Cuántas diferencias exactas existen entre ambos?',
    visual: {
      kind: 'code_pair',
      labelA: 'Original',
      codeA: base,
      labelB: 'Copia',
      codeB: mutated,
    },
    ...opts,
    explicacion: `Hay exactamente ${formatDiffLabel(realCount)}: ${diffDetails.join('; ')}.`,
  };
}

function genCadenaIdentica(rng: SeededRng, id: string): PsicoQuestion {
  const base = randomCode(rng, [3, 4, 4]);
  const mutableIndices: number[] = [];
  for (let i = 0; i < base.length; i += 1) {
    if (base[i] !== '-') mutableIndices.push(i);
  }

  const distractors: string[] = [];
  const used = new Set<string>([base]);

  // Generar 3 distractores con 1-2 mutaciones confusables o transposición adyacente
  for (let attempt = 0; attempt < 30 && distractors.length < 3; attempt += 1) {
    let variant: string;
    if (attempt === 0) {
      // Transposición de dos caracteres adyacentes distintos dentro de un bloque
      const chars = base.split('');
      const swapCandidates: number[] = [];
      for (let i = 0; i < chars.length - 1; i += 1) {
        if (chars[i] !== '-' && chars[i + 1] !== '-' && chars[i] !== chars[i + 1]) {
          swapCandidates.push(i);
        }
      }
      if (swapCandidates.length > 0) {
        const idx = rng.pick(swapCandidates);
        [chars[idx], chars[idx + 1]] = [chars[idx + 1], chars[idx]];
        variant = chars.join('');
      } else {
        variant = mutateCodeAtPositions(rng, base, [rng.pick(mutableIndices)]);
      }
    } else {
      const nMut = attempt % 2 === 0 ? 1 : 2;
      const positions = rng.shuffle(mutableIndices).slice(0, nMut);
      variant = mutateCodeAtPositions(rng, base, positions);
    }

    if (!used.has(variant)) {
      used.add(variant);
      distractors.push(variant);
    }
  }

  const opts = buildVerifiedOptions(
    rng,
    { label: base },
    distractors.map((code) => ({ label: code }))
  );

  return {
    id,
    aptitud: 'atencion_percepcion',
    subtipo: 'cadena_identica',
    subtipoLabel: 'Identificación exacta',
    enunciado:
      '¿Cuál de las siguientes cuatro opciones reproduce de forma exactamente idéntica el código de referencia?',
    visual: {
      kind: 'code_single',
      label: 'Referencia',
      code: base,
    },
    ...opts,
    explicacion: `La única cadena idéntica carácter a carácter a ${base} es la opción ${opts.correcta}. Las demás contienen sustituciones visuales (p. ej. 0/O, B/8, N/M) o transposiciones de caracteres.`,
  };
}

const MATRIX_SYMBOL_SETS: ReadonlyArray<readonly string[]> = [
  ['p', 'q', 'b', 'd'],
  ['M', 'N', 'W', 'H'],
  ['3', '8', 'B', 'E'],
  ['+', '×', '÷', '='],
  ['C', 'G', 'O', 'Q'],
];

function genConteoMatriz(rng: SeededRng, id: string): PsicoQuestion {
  const symbolSet = rng.pick(MATRIX_SYMBOL_SETS);
  const target = rng.pick(symbolSet);
  const numRows = 5;
  const numCols = 7;

  const rows: string[][] = [];
  const rowCounts: number[] = [];
  let totalCount = 0;

  for (let r = 0; r < numRows; r += 1) {
    const row: string[] = [];
    let rc = 0;
    for (let c = 0; c < numCols; c += 1) {
      const sym = rng.pick(symbolSet);
      row.push(sym);
      if (sym === target) {
        rc += 1;
        totalCount += 1;
      }
    }
    rows.push(row);
    rowCounts.push(rc);
  }

  // Asegurar que aparezca al menos 3 veces para que el ejercicio tenga sustancia
  if (totalCount < 3) {
    for (let k = totalCount; k < 4; k += 1) {
      const r = k % numRows;
      const c = (k * 2) % numCols;
      if (rows[r][c] !== target) {
        rows[r][c] = target;
        rowCounts[r] += 1;
        totalCount += 1;
      }
    }
  }

  const fmtCount = (n: number) => `${n} veces`;
  const distractors = [
    totalCount - 1,
    totalCount + 1,
    totalCount - 2,
    totalCount + 2,
    totalCount + 3,
  ].filter((n) => n >= 0 && n !== totalCount);

  const opts = buildVerifiedOptions(
    rng,
    { label: fmtCount(totalCount) },
    distractors.map((n) => ({ label: fmtCount(n) }))
  );

  const perRowBreakdown = rowCounts
    .map((count, i) => `F${i + 1}: ${count}`)
    .join(', ');

  return {
    id,
    aptitud: 'atencion_percepcion',
    subtipo: 'conteo_matriz',
    subtipoLabel: 'Conteo en matriz compacta',
    enunciado: `¿Cuántas veces aparece exactamente el símbolo «${target}» en la siguiente matriz 5×7?`,
    visual: {
      kind: 'symbol_matrix',
      rows,
      targetSymbol: target,
    },
    ...opts,
    explicacion: `Recuento por filas para «${target}»: ${perRowBreakdown}. Suma total = ${totalCount} apariciones.`,
  };
}

const EQUIV_SYMBOL_POOLS: ReadonlyArray<readonly string[]> = [
  ['Δ', '□', '○', '◇', '▲', '⊕', '⊗', '≡'],
  ['A', 'E', 'H', 'K', 'M', 'Ñ', 'R', 'T'],
];

function genTablaEquivalencia(rng: SeededRng, id: string): PsicoQuestion {
  const pool = rng.pick(EQUIV_SYMBOL_POOLS);
  const digits = rng.shuffle(['1', '2', '3', '4', '5', '6', '7', '8', '9']).slice(0, pool.length);
  const pairs = pool.map((symbol, idx) => ({ symbol, digit: digits[idx] }));
  const map = new Map<string, string>(pairs.map((p) => [p.symbol, p.digit]));

  const queryLen = 6;
  const querySymbols: string[] = [];
  for (let i = 0; i < queryLen; i += 1) {
    querySymbols.push(rng.pick(pool));
  }

  const encoded = querySymbols.map((s) => map.get(s) ?? '0').join('');

  // Generar 3 distractores plausibles: cambiar 1 dígito por vecino de tabla o transponer 2 adyacentes
  const distractorSet = new Set<string>([encoded]);
  const distractors: string[] = [];

  for (let attempt = 0; attempt < 40 && distractors.length < 3; attempt += 1) {
    const arr = encoded.split('');
    if (attempt === 0) {
      // Transponer dos dígitos adyacentes distintos
      const posList: number[] = [];
      for (let i = 0; i < arr.length - 1; i += 1) {
        if (arr[i] !== arr[i + 1]) posList.push(i);
      }
      if (posList.length > 0) {
        const p = rng.pick(posList);
        [arr[p], arr[p + 1]] = [arr[p + 1], arr[p]];
      } else {
        arr[0] = rng.pick(digits.filter((d) => d !== arr[0]));
      }
    } else {
      const idx = rng.int(0, arr.length - 1);
      const sym = querySymbols[idx];
      const symPos = pool.indexOf(sym);
      const neighborPos = (symPos + (attempt % 2 === 0 ? 1 : pool.length - 1)) % pool.length;
      arr[idx] = digits[neighborPos];
    }
    const candidate = arr.join('');
    if (!distractorSet.has(candidate)) {
      distractorSet.add(candidate);
      distractors.push(candidate);
    }
  }

  const opts = buildVerifiedOptions(
    rng,
    { label: encoded },
    distractors.map((code) => ({ label: code }))
  );

  const steps = querySymbols
    .map((s) => `${s}=${map.get(s)}`)
    .join(', ');

  return {
    id,
    aptitud: 'atencion_percepcion',
    subtipo: 'tabla_equivalencia',
    subtipoLabel: 'Tabla símbolo-dígito',
    enunciado:
      'Utilizando la tabla de equivalencias, traduce la secuencia indicada a su código numérico exacto:',
    visual: {
      kind: 'lookup_table',
      pairs,
      queryLabel: 'Secuencia a codificar',
      query: querySymbols.join('  '),
    },
    ...opts,
    explicacion: `Traducción elemento a elemento: ${steps}. Código resultante: ${encoded}.`,
  };
}

const SUBTYPE_GENERATORS = [
  genContarDiferencias,
  genCadenaIdentica,
  genConteoMatriz,
  genTablaEquivalencia,
] as const;

export function generateAtencionPercepcionItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const generator = SUBTYPE_GENERATORS[Math.abs(index + rng.int(0, 3)) % SUBTYPE_GENERATORS.length];
  const question = generator(rng, `psico-ate-${seed}-${index}`);
  assertValidPsicoQuestion(question);
  return question;
}
