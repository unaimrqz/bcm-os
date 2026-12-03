import { assertValidPsicoQuestion, createRng } from '../prng.ts';
import {
  PSICO_APTITUD_ORDER,
  PSICO_SIMULACRO_TITULARES,
  PSICO_SIMULACRO_TOTAL,
  type PsicoAptitudId,
  type PsicoQuestion,
} from '../types.ts';
import { generateAtencionPercepcionItem } from './atencionPercepcion.ts';
import { generateCalculoNumericoItem } from './calculoNumerico.ts';
import { generateEspacialAbstractoItem } from './espacialAbstracto.ts';
import { generateSeriesAlfabeticasItem } from './seriesAlfabeticas.ts';
import { generateSeriesNumericasItem } from './seriesNumericas.ts';
import {
  VERBAL_ORTOGRAFIA_BANK,
  buildVerbalQuestionFromEntry,
  generateVerbalOrtografiaBatch,
  generateVerbalOrtografiaItem,
} from './verbalOrtografia.ts';

export {
  VERBAL_ORTOGRAFIA_BANK,
  buildVerbalQuestionFromEntry,
  generateAtencionPercepcionItem,
  generateCalculoNumericoItem,
  generateEspacialAbstractoItem,
  generateSeriesAlfabeticasItem,
  generateSeriesNumericasItem,
  generateVerbalOrtografiaBatch,
  generateVerbalOrtografiaItem,
};

export function generateSingleItemByAptitud(
  aptitud: PsicoAptitudId,
  seed: number,
  index = 0
): PsicoQuestion {
  switch (aptitud) {
    case 'series_numericas':
      return generateSeriesNumericasItem(seed, index);
    case 'series_alfabeticas':
      return generateSeriesAlfabeticasItem(seed, index);
    case 'calculo_numerico':
      return generateCalculoNumericoItem(seed, index);
    case 'espacial_abstracto':
      return generateEspacialAbstractoItem(seed, index);
    case 'atencion_percepcion':
      return generateAtencionPercepcionItem(seed, index);
    case 'verbal_ortografia':
      return generateVerbalOrtografiaItem(seed, index);
  }
}

function makeFreshSeed(): number {
  const now = Date.now();
  const rand = Math.floor(Math.random() * 0x7fffffff);
  return (now ^ rand ^ 0x5bd1e995) >>> 0;
}

/**
 * Genera una sesión completa de psicotécnicos:
 * - Simulacro Oficial CAM: 40 titulares + 4 reserva (44 en total), balanceadas en las 6 aptitudes.
 * - Entrenamiento Dirigido: N preguntas repartidas entre las aptitudes elegidas.
 */
export function generatePsicoSessionQuestions(params: {
  mode: 'simulacro_cam' | 'entrenamiento';
  aptitudes?: PsicoAptitudId[];
  count?: number;
  seed?: number;
}): PsicoQuestion[] {
  const baseSeed = params.seed ?? makeFreshSeed();
  const rng = createRng(baseSeed);

  const selectedAptitudes: PsicoAptitudId[] =
    params.mode === 'simulacro_cam'
      ? [...PSICO_APTITUD_ORDER]
      : params.aptitudes && params.aptitudes.length > 0
        ? Array.from(new Set(params.aptitudes))
        : [...PSICO_APTITUD_ORDER];

  const totalCount =
    params.mode === 'simulacro_cam'
      ? PSICO_SIMULACRO_TOTAL
      : Math.max(1, params.count ?? 20);

  // Repartir equitativamente entre aptitudes elegidas
  const quotas = new Map<PsicoAptitudId, number>();
  const basePerApt = Math.floor(totalCount / selectedAptitudes.length);
  const remainder = totalCount % selectedAptitudes.length;
  const orderForExtra = rng.shuffle(selectedAptitudes);

  for (const apt of selectedAptitudes) {
    quotas.set(apt, basePerApt);
  }
  for (let i = 0; i < remainder; i += 1) {
    const apt = orderForExtra[i];
    quotas.set(apt, (quotas.get(apt) ?? 0) + 1);
  }

  const generated: PsicoQuestion[] = [];
  let seq = 0;

  for (const apt of selectedAptitudes) {
    const qty = quotas.get(apt) ?? 0;
    if (qty <= 0) continue;

    if (apt === 'verbal_ortografia') {
      const batch = generateVerbalOrtografiaBatch(
        qty,
        (baseSeed + Math.imul(seq + 1, 1597334677)) >>> 0
      );
      for (const q of batch) {
        assertValidPsicoQuestion(q);
        generated.push(q);
        seq += 1;
      }
    } else {
      for (let i = 0; i < qty; i += 1) {
        const itemSeed = (baseSeed + Math.imul(seq + 1, 2654435761) + i * 97) >>> 0;
        const q = generateSingleItemByAptitud(apt, itemSeed, i);
        assertValidPsicoQuestion(q);
        generated.push(q);
        seq += 1;
      }
    }
  }

  // Barajar orden de presentación para evitar bloques previsibles
  const shuffled = rng.shuffle(generated);

  if (params.mode === 'simulacro_cam') {
    return shuffled.map((q, idx) => {
      if (idx >= PSICO_SIMULACRO_TITULARES) {
        return {
          ...q,
          esReserva: true,
          reservaNumero: idx - PSICO_SIMULACRO_TITULARES + 1,
        };
      }
      return {
        ...q,
        esReserva: false,
      };
    });
  }

  return shuffled;
}
