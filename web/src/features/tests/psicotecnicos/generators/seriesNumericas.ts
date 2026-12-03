import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
  type SeededRng,
} from '../prng.ts';
import type { PsicoQuestion } from '../types.ts';

function formatSignedStep(step: number): string {
  return step >= 0 ? `+${step}` : `${step}`;
}

function buildNumericDistractors(
  rng: SeededRng,
  answer: number,
  preferred: number[]
): Array<{ label: string }> {
  const candidates: number[] = [...preferred];
  const spread = Math.max(2, Math.min(15, Math.round(Math.abs(answer) * 0.12) + 2));
  const offsets = rng.shuffle([
    -1,
    1,
    -2,
    2,
    -3,
    3,
    -4,
    4,
    -spread,
    spread,
    -spread - 1,
    spread + 1,
  ]);
  for (const offset of offsets) {
    candidates.push(answer + offset);
  }
  return candidates.map((n) => ({ label: String(n) }));
}

function genAritmetica(rng: SeededRng, id: string): PsicoQuestion {
  const descending = rng.bool(0.42);
  const stepAbs = rng.pick([4, 6, 7, 8, 9, 11, 12, 13, 14, 15, 17, 19, 23]);
  const step = descending ? -stepAbs : stepAbs;
  const start = descending ? rng.int(120, 260) : rng.int(8, 75);

  const terms: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    terms.push(start + i * step);
  }
  const shown = terms.slice(0, 5);
  const answer = terms[5];

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      answer + step,
      shown[4] + (step > 0 ? step - 1 : step + 1),
      shown[4] + (step > 0 ? step + 2 : step - 2),
      shown[4] - step,
    ])
  );

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'aritmetica',
    subtipoLabel: 'Progresión aritmética',
    enunciado: '¿Qué número continúa la siguiente serie numérica?',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Progresión aritmética de razón constante ${formatSignedStep(step)}. Cada término se obtiene aplicando ${formatSignedStep(step)} al anterior: ${shown[4]} ${step >= 0 ? '+' : '−'} ${stepAbs} = ${answer}.`,
  };
}

function genGeometrica(rng: SeededRng, id: string): PsicoQuestion {
  const variant = rng.pick(['mult_pos', 'div_pos', 'mult_alt'] as const);

  if (variant === 'div_pos') {
    const ratio = rng.pick([2, 3]);
    const finalAnswer = rng.int(2, 9);
    const terms: number[] = [finalAnswer];
    for (let i = 0; i < 4; i += 1) {
      terms.unshift(terms[0] * ratio);
    }
    const shown = terms.slice(0, 4);
    const answer = terms[4];

    const opts = buildVerifiedOptions(
      rng,
      { label: String(answer) },
      buildNumericDistractors(rng, answer, [
        answer * ratio,
        Math.max(1, answer - 1),
        answer + 1,
        answer + ratio,
      ])
    );

    return {
      id,
      aptitud: 'series_numericas',
      subtipo: 'geometrica',
      subtipoLabel: 'Progresión geométrica',
      enunciado: '¿Qué número continúa la siguiente serie numérica?',
      visual: {
        kind: 'sequence_strip',
        tokens: [...shown.map(String), '?'],
      },
      ...opts,
      explicacion: `Progresión geométrica decreciente: cada término se divide entre ${ratio} (${shown.join(' → ')}). Por tanto, ${shown[3]} ÷ ${ratio} = ${answer}.`,
    };
  }

  if (variant === 'mult_alt') {
    const start = rng.int(2, 6);
    const ratio = -2;
    const terms: number[] = [start];
    for (let i = 1; i < 6; i += 1) {
      terms.push(terms[i - 1] * ratio);
    }
    const shown = terms.slice(0, 5);
    const answer = terms[5];

    const opts = buildVerifiedOptions(
      rng,
      { label: String(answer) },
      buildNumericDistractors(rng, answer, [
        -answer,
        answer / 2,
        shown[4] - Math.abs(shown[4]),
        answer - 4,
      ])
    );

    return {
      id,
      aptitud: 'series_numericas',
      subtipo: 'geometrica',
      subtipoLabel: 'Progresión geométrica alternante',
      enunciado: '¿Qué número continúa la siguiente serie numérica?',
      visual: {
        kind: 'sequence_strip',
        tokens: [...shown.map(String), '?'],
      },
      ...opts,
      explicacion: `Progresión geométrica de razón ×(−2): cada término duplica al anterior cambiando de signo. Así, (${shown[4]}) × (−2) = ${answer}.`,
    };
  }

  const ratio = rng.pick([2, 3]);
  const start = ratio === 2 ? rng.int(3, 11) : rng.int(2, 5);
  const terms: number[] = [start];
  for (let i = 1; i < 5; i += 1) {
    terms.push(terms[i - 1] * ratio);
  }
  const shown = terms.slice(0, 4);
  const answer = terms[4];

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      shown[3] + (shown[3] - shown[2]),
      answer + shown[2],
      answer - shown[1],
      answer + ratio,
    ])
  );

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'geometrica',
    subtipoLabel: 'Progresión geométrica',
    enunciado: '¿Qué número continúa la siguiente serie numérica?',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Progresión geométrica de razón ×${ratio}: cada término se multiplica por ${ratio}. El siguiente término es ${shown[3]} × ${ratio} = ${answer}.`,
  };
}

function genSegundoOrden(rng: SeededRng, id: string): PsicoQuestion {
  const start = rng.int(2, 24);
  const firstDiff = rng.int(2, 9);
  const diffIncrement = rng.pick([2, 3, 4, 5]);
  const diffs: number[] = [];
  const terms: number[] = [start];

  for (let i = 0; i < 5; i += 1) {
    const d = firstDiff + i * diffIncrement;
    diffs.push(d);
    terms.push(terms[i] + d);
  }

  const shown = terms.slice(0, 5);
  const answer = terms[5];
  const lastDiff = diffs[4];
  const prevDiff = diffs[3];

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      shown[4] + prevDiff,
      answer - diffIncrement,
      answer + diffIncrement,
      answer - 1,
    ])
  );

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'segundo_orden',
    subtipoLabel: 'Diferencias de 2.º orden',
    enunciado: '¿Qué número completa la siguiente serie?',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Las diferencias entre términos consecutivos crecen en +${diffIncrement} cada paso: ${diffs
      .slice(0, 4)
      .map(formatSignedStep)
      .join(', ')}. La siguiente diferencia es ${formatSignedStep(lastDiff)}, por lo que ${shown[4]} + ${lastDiff} = ${answer}.`,
  };
}

function genAlternada(rng: SeededRng, id: string): PsicoQuestion {
  const oddStart = rng.int(6, 32);
  const evenStart = rng.int(55, 110);
  const oddStep = rng.pick([3, 4, 5, 6, 7, 8]);
  const evenStep = rng.pick([-3, -4, -5, -6, -7, 4, 5]);
  // Evitar que ambas subseries coincidan en paso y origen
  const adjustedEvenStep = evenStep === oddStep ? -oddStep : evenStep;

  // Mostrar 7 términos (posiciones 1..7) y preguntar el 8.º (par) o mostrar 6 (1..6) y preguntar el 7.º (impar)
  const askOdd = rng.bool(0.5);
  const totalLen = askOdd ? 7 : 8;
  const terms: number[] = [];

  for (let idx = 0; idx < totalLen; idx += 1) {
    if (idx % 2 === 0) {
      terms.push(oddStart + (idx / 2) * oddStep);
    } else {
      terms.push(evenStart + ((idx - 1) / 2) * adjustedEvenStep);
    }
  }

  const shown = terms.slice(0, totalLen - 1);
  const answer = terms[totalLen - 1];
  const prevSameSub = terms[totalLen - 3];
  const prevOtherSub = terms[totalLen - 2];

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      prevOtherSub + (askOdd ? oddStep : adjustedEvenStep),
      prevSameSub + (askOdd ? adjustedEvenStep : oddStep),
      answer + 2,
      answer - 2,
    ])
  );

  const oddList = shown.filter((_, i) => i % 2 === 0).join(', ');
  const evenList = shown.filter((_, i) => i % 2 === 1).join(', ');

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'alternada',
    subtipoLabel: 'Serie alternada (2 subseries)',
    enunciado: 'Identifica el término que sigue en esta serie alternada:',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Hay dos subseries entrelazadas. Posiciones impares (${oddList}): paso ${formatSignedStep(oddStep)}. Posiciones pares (${evenList}): paso ${formatSignedStep(adjustedEvenStep)}. La incógnita ocupa la posición ${totalLen} (${askOdd ? 'impar' : 'par'}): ${prevSameSub} ${formatSignedStep(askOdd ? oddStep : adjustedEvenStep)} = ${answer}.`,
  };
}

function genCombinada(rng: SeededRng, id: string): PsicoQuestion {
  const mode = rng.pick(['affine', 'alternating_ops'] as const);

  if (mode === 'affine') {
    const mult = rng.pick([2, 3]);
    const add =
      mult === 2 ? rng.pick([-3, -2, -1, 1, 2, 3, 5]) : rng.pick([-2, -1, 1, 2]);
    const start = rng.int(3, 9);
    const terms: number[] = [start];
    for (let i = 1; i < 5; i += 1) {
      terms.push(terms[i - 1] * mult + add);
    }
    const shown = terms.slice(0, 4);
    const answer = terms[4];

    const opts = buildVerifiedOptions(
      rng,
      { label: String(answer) },
      buildNumericDistractors(rng, answer, [
        shown[3] * mult,
        shown[3] * mult - add,
        answer + mult,
        answer - 1,
      ])
    );

    const addStr = add >= 0 ? `+ ${add}` : `− ${Math.abs(add)}`;
    return {
      id,
      aptitud: 'series_numericas',
      subtipo: 'combinada',
      subtipoLabel: 'Operaciones combinadas',
      enunciado: '¿Qué número continúa la siguiente serie?',
      visual: {
        kind: 'sequence_strip',
        tokens: [...shown.map(String), '?'],
      },
      ...opts,
      explicacion: `Regla constante (×${mult} ${addStr}): cada término se multiplica por ${mult} y se ajusta con ${addStr}. Así, ${shown[3]} × ${mult} ${addStr} = ${answer}.`,
    };
  }

  // Operaciones alternas: ×2, +k, ×2, +k, ×2
  const add = rng.pick([3, 4, 5, 6, 7]);
  const start = rng.int(2, 8);
  const terms: number[] = [start];
  for (let i = 0; i < 5; i += 1) {
    const prev = terms[i];
    terms.push(i % 2 === 0 ? prev * 2 : prev + add);
  }
  const shown = terms.slice(0, 5);
  const answer = terms[5]; // i=4 -> ×2

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      shown[4] + add,
      answer + add,
      answer - add,
      shown[4] * 2 - 2,
    ])
  );

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'combinada',
    subtipoLabel: 'Operaciones alternas',
    enunciado: '¿Qué número continúa la siguiente serie?',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Se alternan las operaciones ×2 y +${add}: ${shown[0]} ×2 = ${shown[1]}, +${add} = ${shown[2]}, ×2 = ${shown[3]}, +${add} = ${shown[4]}. El paso siguiente es ×2: ${shown[4]} × 2 = ${answer}.`,
  };
}

function genFibonacciDesplazado(rng: SeededRng, id: string): PsicoQuestion {
  const a = rng.int(2, 9);
  const b = rng.int(a + 1, a + 7);
  const offset = rng.pick([0, 0, 1, -1, 2]);

  const terms: number[] = [a, b];
  for (let i = 2; i < 6; i += 1) {
    terms.push(terms[i - 1] + terms[i - 2] + offset);
  }

  const shown = terms.slice(0, 5);
  const answer = terms[5];

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    buildNumericDistractors(rng, answer, [
      shown[4] + shown[3],
      shown[4] + shown[3] + (offset === 0 ? 1 : -offset),
      shown[4] + (shown[4] - shown[3]),
      answer + 2,
    ])
  );

  const offsetText =
    offset === 0
      ? 'suma de los dos anteriores'
      : `suma de los dos anteriores ${offset > 0 ? `+ ${offset}` : `− ${Math.abs(offset)}`}`;

  const calcText =
    offset === 0
      ? `${shown[3]} + ${shown[4]} = ${answer}`
      : `${shown[3]} + ${shown[4]} ${offset > 0 ? `+ ${offset}` : `− ${Math.abs(offset)}`} = ${answer}`;

  return {
    id,
    aptitud: 'series_numericas',
    subtipo: 'fibonacci_desplazado',
    subtipoLabel: 'Fibonacci desplazado',
    enunciado: '¿Qué número continúa la siguiente serie?',
    visual: {
      kind: 'sequence_strip',
      tokens: [...shown.map(String), '?'],
    },
    ...opts,
    explicacion: `Tipo Fibonacci desplazado (${offsetText}). Comprobación final: ${calcText}.`,
  };
}

const SUBTYPE_GENERATORS = [
  genAritmetica,
  genGeometrica,
  genSegundoOrden,
  genAlternada,
  genCombinada,
  genFibonacciDesplazado,
] as const;

export function generateSeriesNumericasItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const generator = SUBTYPE_GENERATORS[Math.abs(index + rng.int(0, 5)) % SUBTYPE_GENERATORS.length];
  const question = generator(rng, `psico-num-${seed}-${index}`);
  assertValidPsicoQuestion(question);
  return question;
}
