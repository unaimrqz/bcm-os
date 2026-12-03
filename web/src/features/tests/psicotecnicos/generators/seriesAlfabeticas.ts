import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
  type SeededRng,
} from '../prng.ts';
import { SPANISH_ALPHABET, type PsicoQuestion } from '../types.ts';

const ALPHA_LEN = SPANISH_ALPHABET.length; // 27 (con Ñ)

function letterAt(idx: number): string {
  const normalized = ((idx % ALPHA_LEN) + ALPHA_LEN) % ALPHA_LEN;
  return SPANISH_ALPHABET[normalized];
}

function pos1(idx: number): number {
  return ((idx % ALPHA_LEN) + ALPHA_LEN) % ALPHA_LEN + 1;
}

function formatPos(idx: number): string {
  return `${letterAt(idx)}(${pos1(idx)})`;
}

function buildLetterDistractors(
  rng: SeededRng,
  correctIdx: number,
  preferredIdxs: number[]
): Array<{ label: string }> {
  const raw = [
    ...preferredIdxs,
    correctIdx - 1,
    correctIdx + 1,
    correctIdx - 2,
    correctIdx + 2,
    correctIdx + 3,
    correctIdx - 3,
  ];
  const uniqueIdxs = rng.shuffle(raw.slice(0, 4)).concat(raw.slice(4));
  return uniqueIdxs.map((idx) => ({ label: letterAt(idx) }));
}

function genSaltoConstante(rng: SeededRng, id: string): PsicoQuestion {
  const step = rng.pick([2, 3, 4, 5]);
  // Favorecer inicios que crucen la zona N-Ñ-O (índices 13-15) para entrenar la Ñ obligatoria
  const maxStart = ALPHA_LEN - 1 - 5 * step;
  const preferredMin = Math.max(0, 14 - 4 * step);
  const preferredMax = Math.min(maxStart, 13);
  const start =
    preferredMax >= preferredMin && rng.bool(0.75)
      ? rng.int(preferredMin, preferredMax)
      : rng.int(0, Math.max(0, maxStart));

  const idxs: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    idxs.push(start + i * step);
  }
  const shown = idxs.slice(0, 5);
  const answerIdx = idxs[5];

  const crossesEnye = idxs[0] <= 14 && idxs[5] >= 14;

  const opts = buildVerifiedOptions(
    rng,
    { label: letterAt(answerIdx) },
    buildLetterDistractors(rng, answerIdx, [
      answerIdx + 1, // Error clásico: omitir la Ñ o contar mal
      answerIdx - 1,
      answerIdx + step,
      shown[4] + step - 2,
    ])
  );

  return {
    id,
    aptitud: 'series_alfabeticas',
    subtipo: 'salto_constante',
    subtipoLabel: 'Salto constante (27 letras)',
    enunciado:
      '¿Qué letra continúa la serie? (Alfabeto español de 27 letras, incluyendo la Ñ).',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(letterAt), '?'],
      note: 'Alfabeto oficial: A B C D E F G H I J K L M N Ñ O P Q R S T U V W X Y Z',
    },
    ...opts,
    explicacion: `Salto constante de +${step} posiciones en el alfabeto español de 27 letras (con Ñ en la posición 15): ${shown
      .map(formatPos)
      .join(' → ')}. Sumando +${step} desde ${formatPos(shown[4])} se obtiene ${formatPos(answerIdx)}${crossesEnye ? ' (recuerda contar la Ñ entre N y O)' : ''}.`,
  };
}

function genSaltoInverso(rng: SeededRng, id: string): PsicoQuestion {
  const step = rng.pick([2, 3, 4]);
  const minStart = 5 * step;
  const preferredMin = Math.max(minStart, 16);
  const preferredMax = Math.min(ALPHA_LEN - 1, 14 + 4 * step);
  const start =
    preferredMax >= preferredMin && rng.bool(0.75)
      ? rng.int(preferredMin, preferredMax)
      : rng.int(minStart, ALPHA_LEN - 1);

  const idxs: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    idxs.push(start - i * step);
  }
  const shown = idxs.slice(0, 5);
  const answerIdx = idxs[5];
  const crossesEnye = idxs[0] >= 14 && idxs[5] <= 14;

  const opts = buildVerifiedOptions(
    rng,
    { label: letterAt(answerIdx) },
    buildLetterDistractors(rng, answerIdx, [
      answerIdx - 1,
      answerIdx + 1,
      answerIdx - step,
      answerIdx + 2,
    ])
  );

  return {
    id,
    aptitud: 'series_alfabeticas',
    subtipo: 'salto_inverso',
    subtipoLabel: 'Salto inverso (27 letras)',
    enunciado:
      '¿Qué letra continúa esta serie descendente? (Alfabeto español de 27 letras con Ñ).',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(letterAt), '?'],
      note: 'Alfabeto oficial de 27 letras (incluye Ñ)',
    },
    ...opts,
    explicacion: `Serie descendente con salto constante de −${step} en el alfabeto de 27 letras: ${shown
      .map(formatPos)
      .join(' → ')}. Restando ${step} desde ${formatPos(shown[4])} se llega a ${formatPos(answerIdx)}${crossesEnye ? ' (contando la Ñ entre O y N)' : ''}.`,
  };
}

function genSaltoCreciente(rng: SeededRng, id: string): PsicoQuestion {
  // Saltos: +1, +2, +3, +4, +5 (suma total = 15) o +2, +3, +4, +5, +6 (suma = 20)
  const firstStep = rng.pick([1, 2]);
  const totalSpan = firstStep === 1 ? 15 : 20;
  const maxStart = ALPHA_LEN - 1 - totalSpan;
  const start = rng.int(0, maxStart);

  const idxs: number[] = [start];
  const steps: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const step = firstStep + i;
    steps.push(step);
    idxs.push(idxs[i] + step);
  }

  const shown = idxs.slice(0, 5);
  const answerIdx = idxs[5];
  const lastStep = steps[4];

  const opts = buildVerifiedOptions(
    rng,
    { label: letterAt(answerIdx) },
    buildLetterDistractors(rng, answerIdx, [
      shown[4] + steps[3], // Repetir salto anterior
      answerIdx + 1,
      answerIdx - 1,
      answerIdx + 2,
    ])
  );

  return {
    id,
    aptitud: 'series_alfabeticas',
    subtipo: 'salto_creciente',
    subtipoLabel: 'Saltos crecientes',
    enunciado:
      '¿Qué letra completa la serie de saltos progresivos? (Alfabeto de 27 letras con Ñ).',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(letterAt), '?'],
      note: 'Alfabeto oficial de 27 letras (incluye Ñ)',
    },
    ...opts,
    explicacion: `Los saltos aumentan en +1 cada paso (${steps
      .slice(0, 4)
      .map((s) => `+${s}`)
      .join(', ')}). Desde ${formatPos(shown[4])} corresponde sumar +${lastStep}, obteniendo ${formatPos(answerIdx)} (alfabeto con Ñ en posición 15).`,
  };
}

function genAlfabeticaAlternada(rng: SeededRng, id: string): PsicoQuestion {
  const stepOdd = rng.pick([2, 3]);
  const stepEven = rng.pick([-2, -3]);
  // 7 elementos -> impares: 0,2,4,6 (3 saltos = 3*stepOdd); pares: 1,3,5 (2 saltos)
  // o 8 elementos -> impares: 0,2,4,6; pares: 1,3,5,7 (3 saltos = 3*stepEven)
  const askOdd = rng.bool(0.5);
  const totalLen = askOdd ? 7 : 8;

  const oddStart = rng.int(2, ALPHA_LEN - 1 - 3 * stepOdd);
  const evenStart = rng.int(3 * Math.abs(stepEven), ALPHA_LEN - 1);

  const idxs: number[] = [];
  for (let i = 0; i < totalLen; i += 1) {
    if (i % 2 === 0) {
      idxs.push(oddStart + (i / 2) * stepOdd);
    } else {
      idxs.push(evenStart + ((i - 1) / 2) * stepEven);
    }
  }

  const shown = idxs.slice(0, totalLen - 1);
  const answerIdx = idxs[totalLen - 1];
  const prevSameIdx = idxs[totalLen - 3];

  const opts = buildVerifiedOptions(
    rng,
    { label: letterAt(answerIdx) },
    buildLetterDistractors(rng, answerIdx, [
      idxs[totalLen - 2] + (askOdd ? stepOdd : stepEven),
      answerIdx + 1,
      answerIdx - 1,
      prevSameIdx + (askOdd ? stepEven : stepOdd),
    ])
  );

  const oddShown = shown
    .filter((_, i) => i % 2 === 0)
    .map(formatPos)
    .join(' → ');
  const evenShown = shown
    .filter((_, i) => i % 2 === 1)
    .map(formatPos)
    .join(' → ');

  return {
    id,
    aptitud: 'series_alfabeticas',
    subtipo: 'alfabetica_alternada',
    subtipoLabel: 'Alfabética alternada',
    enunciado:
      '¿Qué letra continúa esta serie alfabética alternada? (Alfabeto de 27 letras con Ñ).',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(letterAt), '?'],
      note: 'Alfabeto oficial de 27 letras (incluye Ñ)',
    },
    ...opts,
    explicacion: `Dos subseries entrelazadas en el alfabeto de 27 letras (con Ñ). Impares (+${stepOdd}): ${oddShown}. Pares (${stepEven}): ${evenShown}. La incógnita es la posición ${totalLen} (${askOdd ? 'impar' : 'par'}): desde ${formatPos(prevSameIdx)} se aplica ${askOdd ? `+${stepOdd}` : `${stepEven}`} → ${formatPos(answerIdx)}.`,
  };
}

function genAlfanumerica(rng: SeededRng, id: string): PsicoQuestion {
  const letterDir = rng.bool(0.65) ? 1 : -1;
  const letterStep = letterDir * rng.pick([2, 3]);
  const numMode = rng.pick(['linear', 'squares'] as const);

  const startLetter =
    letterStep > 0
      ? rng.int(Math.max(0, 14 - 4 * letterStep), Math.min(13, ALPHA_LEN - 1 - 4 * letterStep))
      : rng.int(Math.max(4 * Math.abs(letterStep), 15), ALPHA_LEN - 1);

  const letterIdxs: number[] = [];
  const nums: number[] = [];

  if (numMode === 'linear') {
    const numStart = rng.int(4, 28);
    const numStep = rng.pick([3, 4, 5, 6, 7, -3, -4]);
    const safeStart = numStep < 0 ? rng.int(30, 50) : numStart;
    for (let i = 0; i < 5; i += 1) {
      letterIdxs.push(startLetter + i * letterStep);
      nums.push(safeStart + i * numStep);
    }

    const shown = letterIdxs.slice(0, 4).map((l, i) => `${letterAt(l)}${nums[i]}`);
    const ansLetterIdx = letterIdxs[4];
    const ansNum = nums[4];
    const answerLabel = `${letterAt(ansLetterIdx)}${ansNum}`;

    const opts = buildVerifiedOptions(rng, { label: answerLabel }, [
      { label: `${letterAt(ansLetterIdx + 1)}${ansNum}` },
      { label: `${letterAt(ansLetterIdx - 1)}${ansNum}` },
      { label: `${letterAt(ansLetterIdx)}${ansNum + numStep}` },
      { label: `${letterAt(ansLetterIdx)}${ansNum - (numStep > 0 ? 1 : -1)}` },
      { label: `${letterAt(ansLetterIdx + letterStep)}${ansNum + 2}` },
    ]);

    return {
      id,
      aptitud: 'series_alfabeticas',
      subtipo: 'alfanumerica',
      subtipoLabel: 'Pares letra-número',
      enunciado:
        '¿Qué par alfanumérico continúa la serie? (Alfabeto español de 27 letras con Ñ).',
      visual: {
        kind: 'sequence_strip',
        tokens: [...shown, '?'],
        note: 'Alfabeto oficial de 27 letras (incluye Ñ)',
      },
      ...opts,
      explicacion: `Letras con salto ${letterStep > 0 ? `+${letterStep}` : letterStep} en alfabeto de 27 letras: ${formatPos(letterIdxs[3])} → ${formatPos(ansLetterIdx)}. Números con paso ${numStep > 0 ? `+${numStep}` : numStep}: ${nums[3]} ${numStep > 0 ? `+ ${numStep}` : `− ${Math.abs(numStep)}`} = ${ansNum}. Resultado: ${answerLabel}.`,
    };
  }

  // Modo cuadrados: 2², 3², 4², 5² -> 6² (o base desplazada)
  const base = rng.int(2, 5);
  for (let i = 0; i < 5; i += 1) {
    letterIdxs.push(startLetter + i * letterStep);
    nums.push((base + i) * (base + i));
  }
  const shown = letterIdxs.slice(0, 4).map((l, i) => `${letterAt(l)}${nums[i]}`);
  const ansLetterIdx = letterIdxs[4];
  const ansNum = nums[4];
  const answerLabel = `${letterAt(ansLetterIdx)}${ansNum}`;

  const opts = buildVerifiedOptions(rng, { label: answerLabel }, [
    { label: `${letterAt(ansLetterIdx + 1)}${ansNum}` },
    { label: `${letterAt(ansLetterIdx - 1)}${ansNum}` },
    { label: `${letterAt(ansLetterIdx)}${nums[3] + (nums[3] - nums[2])}` },
    { label: `${letterAt(ansLetterIdx)}${ansNum - 2}` },
    { label: `${letterAt(ansLetterIdx + 2)}${ansNum + 4}` },
  ]);

  return {
    id,
    aptitud: 'series_alfabeticas',
    subtipo: 'alfanumerica',
    subtipoLabel: 'Pares letra-número',
    enunciado:
      '¿Qué par alfanumérico continúa la serie? (Alfabeto español de 27 letras con Ñ).',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown, '?'],
      note: 'Alfabeto oficial de 27 letras (incluye Ñ)',
    },
    ...opts,
    explicacion: `Letras avanzan ${letterStep > 0 ? `+${letterStep}` : letterStep} en el alfabeto de 27 letras (con Ñ): ${formatPos(letterIdxs[3])} → ${formatPos(ansLetterIdx)}. Los números son cuadrados consecutivos (${base}² a ${base + 4}²): ${base + 4}² = ${ansNum}. Resultado: ${answerLabel}.`,
  };
}

const SUBTYPE_GENERATORS = [
  genSaltoConstante,
  genSaltoInverso,
  genSaltoCreciente,
  genAlfabeticaAlternada,
  genAlfanumerica,
] as const;

export function generateSeriesAlfabeticasItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const generator = SUBTYPE_GENERATORS[Math.abs(index + rng.int(0, 4)) % SUBTYPE_GENERATORS.length];
  const question = generator(rng, `psico-alf-${seed}-${index}`);
  assertValidPsicoQuestion(question);
  return question;
}
