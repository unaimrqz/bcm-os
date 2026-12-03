import assert from 'node:assert/strict';
import {
  ALGORITHMIC_APTITUDES,
  PSICO_APTITUD_ORDER,
  PSICO_OPTION_LETTERS,
  PSICO_QUESTION_COUNTS,
  PSICO_SIMULACRO_RESERVA,
  PSICO_SIMULACRO_TITULARES,
  PSICO_SIMULACRO_TOTAL,
  SPANISH_ALPHABET,
} from '../src/features/tests/psicotecnicos/types.ts';
import {
  assertValidPsicoQuestion,
  isValidSvgMarkup,
  normalizeOptionText,
} from '../src/features/tests/psicotecnicos/prng.ts';
import {
  VERBAL_ORTOGRAFIA_BANK,
  buildVerbalQuestionFromEntry,
  generatePsicoSessionQuestions,
  generateSingleItemByAptitud,
} from '../src/features/tests/psicotecnicos/generators/index.ts';
import {
  buildPsicoSessionRecord,
  calculatePsicoScore,
  computePsicoGlobalAnalytics,
} from '../src/features/tests/psicotecnicos/storage.ts';

const ITEMS_PER_ALGORITHMIC_APTITUD = 500;

function runVerification(): void {
  // 1. Verificar alfabeto español de 27 letras con Ñ
  assert.equal(SPANISH_ALPHABET.length, 27, 'Spanish alphabet must have 27 letters');
  assert.equal(SPANISH_ALPHABET[13], 'N', 'Index 13 must be N');
  assert.equal(SPANISH_ALPHABET[14], 'Ñ', 'Index 14 must be Ñ');
  assert.equal(SPANISH_ALPHABET[15], 'O', 'Index 15 must be O');
  assert.equal(SPANISH_ALPHABET[26], 'Z', 'Index 26 must be Z');

  // 2. Generar 500 ítems por cada aptitud algorítmica
  let enyeInTokensOrOptions = 0;
  let enyeAsCorrectAnswer = 0;
  let svgValidatedCount = 0;

  for (const aptitud of ALGORITHMIC_APTITUDES) {
    const subtypesSeen = new Set<string>();

    for (let i = 0; i < ITEMS_PER_ALGORITHMIC_APTITUD; i += 1) {
      const seed = (100003 + i * 7919 + aptitud.length * 131) >>> 0;
      const q = generateSingleItemByAptitud(aptitud, seed, i);

      assert.equal(q.aptitud, aptitud);
      assertValidPsicoQuestion(q);
      subtypesSeen.add(q.subtipo);

      // Comprobar respuesta correcta en A-D y cero opciones duplicadas
      assert.ok(
        PSICO_OPTION_LETTERS.includes(q.correcta),
        `Correct answer ${q.correcta} out of A-D`
      );
      const keys = PSICO_OPTION_LETTERS.map(
        (letter) =>
          q.optionCanonicalKeys?.[letter] ??
          normalizeOptionText(q.opciones[letter])
      );
      assert.equal(
        new Set(keys).size,
        4,
        `Duplicate options found in ${q.id}: ${keys.join(' | ')}`
      );

      // Verificar presencia real de Ñ en tokens/opciones de series alfabéticas
      if (aptitud === 'series_alfabeticas') {
        const tokens = q.visual?.kind === 'sequence_strip' ? q.visual.tokens : [];
        const optionVals = PSICO_OPTION_LETTERS.map((l) => q.opciones[l]);
        const hasEnyeTokenOrOpt =
          tokens.some((t) => t.includes('Ñ')) ||
          optionVals.some((o) => o.includes('Ñ'));
        if (hasEnyeTokenOrOpt) {
          enyeInTokensOrOptions += 1;
        }
        if (q.opciones[q.correcta].includes('Ñ')) {
          enyeAsCorrectAnswer += 1;
        }
      }

      // Verificar SVG válido en espacial_abstracto
      if (aptitud === 'espacial_abstracto') {
        assert.ok(
          q.visual && q.visual.kind === 'svg',
          `Expected SVG visual in ${q.id}`
        );
        assert.ok(isValidSvgMarkup(q.visual.svg), `Invalid prompt SVG in ${q.id}`);
        assert.ok(q.optionSvgs, `Expected optionSvgs in ${q.id}`);
        svgValidatedCount += 1;
        for (const letter of PSICO_OPTION_LETTERS) {
          assert.ok(
            isValidSvgMarkup(q.optionSvgs[letter]),
            `Invalid option SVG ${letter} in ${q.id}`
          );
          svgValidatedCount += 1;
        }
      }
    }

    assert.ok(
      subtypesSeen.size >= 4,
      `Expected >= 4 subtypes for ${aptitud}, got ${subtypesSeen.size}: ${Array.from(subtypesSeen).join(', ')}`
    );
    console.log(
      `[OK] ${aptitud}: ${ITEMS_PER_ALGORITHMIC_APTITUD} items verified (${subtypesSeen.size} subtypes: ${Array.from(subtypesSeen).join(', ')})`
    );
  }

  assert.ok(
    enyeInTokensOrOptions >= 100,
    `Expected Ñ directly in tokens/options regularly, saw ${enyeInTokensOrOptions}/500`
  );
  assert.ok(
    enyeAsCorrectAnswer >= 10,
    `Expected Ñ to be the correct answer in multiple items, saw ${enyeAsCorrectAnswer}/500`
  );
  console.log(
    `[OK] Spanish 27-letter Ñ active check: ${enyeInTokensOrOptions}/500 in tokens/options (${enyeAsCorrectAnswer} as exact correct answer)`
  );
  console.log(`[OK] Validated ${svgValidatedCount} SVG documents cleanly`);

  // 3. Verificar banco curado verbal/ortografía RAE (>= 80 ítems)
  assert.ok(
    VERBAL_ORTOGRAFIA_BANK.length >= 80,
    `Expected >= 80 curated verbal items, got ${VERBAL_ORTOGRAFIA_BANK.length}`
  );
  const verbalKeys = new Set<string>();
  const verbalSubtypes = new Set<string>();
  VERBAL_ORTOGRAFIA_BANK.forEach((entry, idx) => {
    assert.ok(!verbalKeys.has(entry.key), `Duplicate verbal key ${entry.key}`);
    verbalKeys.add(entry.key);
    verbalSubtypes.add(entry.subtipo);
    const q = buildVerbalQuestionFromEntry(entry, 424242 + idx * 17, idx);
    assertValidPsicoQuestion(q);
  });
  console.log(
    `[OK] verbal_ortografia: ${VERBAL_ORTOGRAFIA_BANK.length} curated items verified (${verbalSubtypes.size} subtypes: ${Array.from(verbalSubtypes).join(', ')})`
  );

  // 4. Verificar Simulacro Oficial CAM (40 titulares + 4 reserva = 44 total, 6 aptitudes)
  const simulacro = generatePsicoSessionQuestions({
    mode: 'simulacro_cam',
    seed: 20260404,
  });
  assert.equal(simulacro.length, PSICO_SIMULACRO_TOTAL);
  const titulares = simulacro.filter((q) => !q.esReserva);
  const reservas = simulacro.filter((q) => q.esReserva);
  assert.equal(titulares.length, PSICO_SIMULACRO_TITULARES);
  assert.equal(reservas.length, PSICO_SIMULACRO_RESERVA);
  const coveredAptitudes = new Set(simulacro.map((q) => q.aptitud));
  assert.equal(coveredAptitudes.size, PSICO_APTITUD_ORDER.length);
  for (const q of simulacro) {
    assertValidPsicoQuestion(q);
  }
  console.log(
    `[OK] Simulacro CAM 40+4: ${simulacro.length} items verified (${titulares.length} titulares + ${reservas.length} reserva across all 6 aptitudes)`
  );

  // 5. Verificar Entrenamiento Dirigido (10, 20, 30, 44)
  for (const count of PSICO_QUESTION_COUNTS) {
    const batch = generatePsicoSessionQuestions({
      mode: 'entrenamiento',
      aptitudes: ['series_alfabeticas', 'espacial_abstracto'],
      count,
      seed: 9900 + count,
    });
    assert.equal(batch.length, count);
    for (const q of batch) {
      assertValidPsicoQuestion(q);
      assert.ok(
        q.aptitud === 'series_alfabeticas' || q.aptitud === 'espacial_abstracto'
      );
    }
  }
  console.log('[OK] Entrenamiento Dirigido (10/20/30/44) verified');

  // 6. Verificar fórmula exacta CAM (A - F/3) y analítica global
  const score1 = calculatePsicoScore({ aciertos: 30, fallos: 6, blancos: 8 });
  // neta = 30 - 2 = 28; nota = (28 / 44) * 10 = 6.3636 -> 6.36
  assert.equal(score1.puntuacionNeta, 28);
  assert.equal(score1.notaSobre10, 6.36);

  const scoreFloor = calculatePsicoScore({ aciertos: 0, fallos: 9, blancos: 1 });
  assert.equal(scoreFloor.notaSobre10, 0);

  const sampleRecord = buildPsicoSessionRecord({
    modo: 'simulacro_cam',
    correctionMode: 'examen',
    createdAt: '2026-04-01T10:00:00.000Z',
    finishedAt: '2026-04-01T10:40:00.000Z',
    duracionSegundos: 2400,
    items: simulacro.map((q) => {
      const failCalc = q.aptitud === 'calculo_numerico';
      const wrongLetter = PSICO_OPTION_LETTERS.find((l) => l !== q.correcta)!;
      return {
        question: q,
        respuestaDada: failCalc ? wrongLetter : q.correcta,
        esCorrecta: !failCalc,
        marcadaDudosa: false,
        tiempoMs: 50000,
      };
    }),
  });
  const analytics = computePsicoGlobalAnalytics([sampleRecord]);
  assert.equal(analytics.weakestAptitud, 'calculo_numerico');
  assert.equal(analytics.averageSecPerQuestion, 50);
  console.log(
    `[OK] CAM scoring (A - F/3) & analytics verified (weakest=${analytics.weakestAptitud}, pace=${analytics.averageSecPerQuestion}s/q)`
  );
}

runVerification();
