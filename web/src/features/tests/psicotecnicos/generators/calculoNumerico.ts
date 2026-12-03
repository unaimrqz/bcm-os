import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
  formatNumberEs,
  type SeededRng,
} from '../prng.ts';
import type { PsicoQuestion } from '../types.ts';

function formatUnit(value: number, unit: string, maxDecimals = 2): string {
  return unit ? `${formatNumberEs(value, maxDecimals)} ${unit}` : formatNumberEs(value, maxDecimals);
}

function buildValueDistractors(
  answer: number,
  unit: string,
  preferred: number[],
  maxDecimals = 2
): Array<{ label: string }> {
  const candidates = [
    ...preferred,
    answer + 1,
    answer - 1,
    answer + 2,
    answer + 5,
    answer * 1.1,
    answer * 0.9,
  ].filter((v) => Number.isFinite(v) && v >= 0);

  return candidates.map((v) => ({ label: formatUnit(v, unit, maxDecimals) }));
}

function genPorcentajesEncadenados(rng: SeededRng, id: string): PsicoQuestion {
  const base = rng.pick([200, 250, 300, 400, 500, 600, 800, 1000, 1200]);
  const p1 = rng.pick([10, 15, 20, 25, 30]);
  const p2 = rng.pick([10, 20, 25]);
  const mode = rng.pick(['sube_baja', 'dos_descuentos', 'dos_subidas'] as const);

  if (mode === 'sube_baja') {
    const mid = (base * (100 + p1)) / 100;
    const answer = (mid * (100 - p2)) / 100;
    // Error típico: sumar/restar porcentajes linealmente sobre la base
    const linearError = (base * (100 + p1 - p2)) / 100;
    const reverseError = (base * (100 - p1) * (100 + p2)) / 10000;

    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(answer, '€') },
      buildValueDistractors(answer, '€', [
        linearError,
        reverseError,
        mid,
        answer + (base * 5) / 100,
        answer - (base * 5) / 100,
      ])
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'porcentajes_encadenados',
      subtipoLabel: 'Porcentajes encadenados',
      enunciado: `Un equipo técnico de rescate cuesta ${formatNumberEs(base)} €. Primero sufre una subida del ${p1} % y, sobre el nuevo precio, se aplica un descuento del ${p2} %. ¿Cuál es el precio final?`,
      ...opts,
      explicacion: `1.º Tras subir un ${p1} %: ${formatNumberEs(base)} × ${(1 + p1 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(mid)} €. 2.º Sobre esa cantidad se descuenta un ${p2} %: ${formatNumberEs(mid)} × ${(1 - p2 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(answer)} € (no se restan los porcentajes directamente).`,
    };
  }

  if (mode === 'dos_descuentos') {
    const mid = (base * (100 - p1)) / 100;
    const answer = (mid * (100 - p2)) / 100;
    const linearError = (base * (100 - p1 - p2)) / 100;

    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(answer, '€') },
      buildValueDistractors(answer, '€', [
        linearError,
        mid,
        answer + 10,
        answer - 10,
        (base * (p1 + p2)) / 100,
      ])
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'porcentajes_encadenados',
      subtipoLabel: 'Descuentos sucesivos',
      enunciado: `Un lote de material EPI valorado en ${formatNumberEs(base)} € recibe dos descuentos sucesivos del ${p1} % y del ${p2} %. ¿Cuánto se paga finalmente?`,
      ...opts,
      explicacion: `1.º Descuento del ${p1} %: ${formatNumberEs(base)} × ${(1 - p1 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(mid)} €. 2.º Descuento del ${p2} % sobre el importe rebajado: ${formatNumberEs(mid)} × ${(1 - p2 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(answer)} €.`,
    };
  }

  const mid = (base * (100 + p1)) / 100;
  const answer = (mid * (100 + p2)) / 100;
  const linearError = (base * (100 + p1 + p2)) / 100;

  const opts = buildVerifiedOptions(
    rng,
    { label: formatUnit(answer, '€') },
    buildValueDistractors(answer, '€', [
      linearError,
      mid,
      answer + 15,
      answer - 15,
      base + (base * p1) / 100 + p2,
    ])
  );

  return {
    id,
    aptitud: 'calculo_numerico',
    subtipo: 'porcentajes_encadenados',
    subtipoLabel: 'Incrementos encadenados',
    enunciado: `Una partida presupuestaria de ${formatNumberEs(base)} € se incrementa un ${p1} % el primer año y un ${p2} % adicional sobre el importe acumulado el segundo año. ¿Cuál es la cuantía final?`,
    ...opts,
    explicacion: `1.º Año 1 (+${p1} %): ${formatNumberEs(base)} × ${(1 + p1 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(mid)} €. 2.º Año 2 (+${p2} %): ${formatNumberEs(mid)} × ${(1 + p2 / 100).toFixed(2).replace('.', ',')} = ${formatNumberEs(answer)} €.`,
  };
}

function genReglaTresDirecta(rng: SeededRng, id: string): PsicoQuestion {
  const variant = rng.pick(['caudal', 'combustible'] as const);

  if (variant === 'caudal') {
    const ratePerMin = rng.pick([150, 200, 240, 250, 300, 350, 400, 450]);
    const t1 = rng.pick([4, 5, 6, 8, 10]);
    const t2 = rng.pick([7, 9, 12, 14, 15, 18].filter((t) => t !== t1));
    const vol1 = ratePerMin * t1;
    const answer = ratePerMin * t2;
    const invError = Math.round((vol1 * t1) / t2);

    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(answer, 'L', 0) },
      buildValueDistractors(
        answer,
        'L',
        [invError, answer + ratePerMin, answer - ratePerMin, answer + 100],
        0
      )
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'regla_tres_directa',
      subtipoLabel: 'Regla de tres directa',
      enunciado: `Una lanza de extinción descarga ${formatNumberEs(vol1)} litros de agua en ${t1} minutos a caudal constante. ¿Cuántos litros descargará en ${t2} minutos?`,
      ...opts,
      explicacion: `Proporcionalidad directa: caudal unitario = ${formatNumberEs(vol1)} ÷ ${t1} = ${formatNumberEs(ratePerMin)} L/min. En ${t2} minutos: ${formatNumberEs(ratePerMin)} × ${t2} = ${formatNumberEs(answer)} L.`,
    };
  }

  const litersPer100 = rng.pick([18, 22, 24, 25, 28, 30, 32]);
  const dist1 = rng.pick([50, 100, 150, 200]);
  const dist2 = rng.pick([125, 175, 250, 300, 350].filter((d) => d !== dist1));
  const cons1 = (litersPer100 * dist1) / 100;
  const answer = (litersPer100 * dist2) / 100;
  // Evitar decimales feos asegurando exactitud
  const exactAnswer = Math.round(answer * 100) / 100;

  const opts = buildVerifiedOptions(
    rng,
    { label: formatUnit(exactAnswer, 'L') },
    buildValueDistractors(exactAnswer, 'L', [
      (cons1 * dist1) / dist2,
      exactAnswer + litersPer100 / 4,
      Math.max(1, exactAnswer - litersPer100 / 4),
      exactAnswer + 2.5,
    ])
  );

  return {
    id,
    aptitud: 'calculo_numerico',
    subtipo: 'regla_tres_directa',
    subtipoLabel: 'Regla de tres directa',
    enunciado: `Una autobomba consume ${formatNumberEs(cons1)} litros de gasoil cada ${dist1} km en recorrido de carretera. ¿Cuántos litros consumirá al mismo ritmo en ${dist2} km?`,
    ...opts,
    explicacion: `Proporcionalidad directa: (${formatNumberEs(cons1)} × ${dist2}) ÷ ${dist1} = ${formatNumberEs(exactAnswer)} litros.`,
  };
}

function genReglaTresInversa(rng: SeededRng, id: string): PsicoQuestion {
  const pairs: Array<[number, number, number]> = [
    // [a1, t1, a2] donde a1 * t1 divisible por a2 y a1 !== a2
    [3, 12, 4],
    [4, 15, 6],
    [4, 18, 6],
    [5, 12, 6],
    [6, 10, 4],
    [6, 14, 7],
    [6, 15, 9],
    [8, 9, 6],
    [8, 15, 10],
    [9, 8, 6],
    [10, 12, 8],
    [12, 10, 15],
  ];

  const [b1, h1, b2] = rng.pick(pairs);
  const totalWork = b1 * h1;
  const answer = totalWork / b2;
  // Error clásico: aplicar regla de tres directa en vez de inversa
  const directError = Math.round(((h1 * b2) / b1) * 10) / 10;

  const opts = buildVerifiedOptions(
    rng,
    { label: formatUnit(answer, 'horas') },
    buildValueDistractors(answer, 'horas', [
      directError,
      answer + 1,
      Math.max(1, answer - 1),
      answer + 2,
      Math.max(1, answer - 2),
    ])
  );

  return {
    id,
    aptitud: 'calculo_numerico',
    subtipo: 'regla_tres_inversa',
    subtipoLabel: 'Regla de tres inversa',
    enunciado: `${b1} motobombas iguales achican un sótano inundado en ${h1} horas trabajando a igual rendimiento. ¿Cuántas horas tardarán ${b2} motobombas idénticas?`,
    ...opts,
    explicacion: `Proporcionalidad inversa (más motobombas implica menos tiempo): trabajo total = ${b1} × ${h1} = ${totalWork} horas-bomba. Con ${b2} motobombas: ${totalWork} ÷ ${b2} = ${formatNumberEs(answer)} horas.`,
  };
}

function genUnidadesCaudales(rng: SeededRng, id: string): PsicoQuestion {
  const variant = rng.pick([
    'lmin_to_m3h',
    'kmh_to_ms',
    'tiempo_segundos',
    'lmin_to_ls',
  ] as const);

  if (variant === 'lmin_to_m3h') {
    const m3h = rng.pick([12, 15, 18, 21, 24, 27, 30, 36, 42, 45, 48, 54, 60]);
    const lmin = (m3h * 1000) / 60; // exacto porque m3h es múltiplo de 3
    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(m3h, 'm³/h', 1) },
      buildValueDistractors(
        m3h,
        'm³/h',
        [m3h * 10, m3h / 10, lmin / 60, m3h + 6, Math.max(1, m3h - 6)],
        1
      )
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'unidades_caudales',
      subtipoLabel: 'Equivalencia de caudales',
      enunciado: `Una bomba entrega un caudal de ${formatNumberEs(lmin)} L/min. ¿A cuántos m³/h equivale?`,
      ...opts,
      explicacion: `1 hora = 60 min y 1 m³ = 1.000 L. Por tanto: (${formatNumberEs(lmin)} × 60) ÷ 1.000 = ${formatNumberEs(lmin * 60)} ÷ 1.000 = ${formatNumberEs(m3h)} m³/h.`,
    };
  }

  if (variant === 'kmh_to_ms') {
    const ms = rng.pick([10, 15, 20, 25, 30, 35]);
    const kmh = ms * 3.6;
    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(ms, 'm/s', 1) },
      buildValueDistractors(
        ms,
        'm/s',
        [kmh / 6, kmh / 2, ms * 1.2, Math.max(1, ms - 5), ms + 5],
        1
      )
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'unidades_caudales',
      subtipoLabel: 'Velocidad (km/h a m/s)',
      enunciado: `Un vehículo de emergencias circula a ${formatNumberEs(kmh)} km/h. ¿Cuál es su velocidad en m/s?`,
      ...opts,
      explicacion: `Para convertir km/h a m/s se divide entre 3,6 (1.000 m / 3.600 s): ${formatNumberEs(kmh)} ÷ 3,6 = ${formatNumberEs(ms)} m/s.`,
    };
  }

  if (variant === 'lmin_to_ls') {
    const ls = rng.pick([4, 5, 6, 7.5, 8, 10, 12, 12.5, 15]);
    const lmin = ls * 60;
    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(ls, 'L/s', 2) },
      buildValueDistractors(
        ls,
        'L/s',
        [ls * 10, ls / 10, ls + 1.5, Math.max(0.5, ls - 1.5), ls * 2],
        2
      )
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'unidades_caudales',
      subtipoLabel: 'Equivalencia de caudales',
      enunciado: `Un hidrante suministra ${formatNumberEs(lmin)} L/min. ¿Cuál es su caudal en litros por segundo (L/s)?`,
      ...opts,
      explicacion: `Un minuto tiene 60 segundos: ${formatNumberEs(lmin)} ÷ 60 = ${formatNumberEs(ls)} L/s.`,
    };
  }

  const hours = rng.int(1, 3);
  const mins = rng.pick([15, 20, 25, 35, 40, 45]);
  const secs = rng.pick([10, 20, 30, 40, 50]);
  const answer = hours * 3600 + mins * 60 + secs;

  const opts = buildVerifiedOptions(
    rng,
    { label: formatUnit(answer, 's', 0) },
    buildValueDistractors(
      answer,
      's',
      [
        hours * 600 + mins * 60 + secs,
        answer + 60,
        answer - 60,
        answer + 360,
        answer - 360,
      ],
      0
    )
  );

  return {
    id,
    aptitud: 'calculo_numerico',
    subtipo: 'unidades_caudales',
    subtipoLabel: 'Conversión de tiempos',
    enunciado: `¿Cuántos segundos son ${hours} h ${mins} min ${secs} s?`,
    ...opts,
    explicacion: `${hours} × 3.600 = ${formatNumberEs(hours * 3600)} s; ${mins} × 60 = ${formatNumberEs(mins * 60)} s; más ${secs} s = ${formatNumberEs(answer)} s.`,
  };
}

function genEcuacionesRapidas(rng: SeededRng, id: string): PsicoQuestion {
  const variant = rng.pick(['lineal', 'fraccion', 'reparto'] as const);

  if (variant === 'lineal') {
    const a = rng.pick([3, 4, 5, 6]);
    const c = rng.pick([1, 2, 3].filter((v) => v < a));
    const x = rng.int(4, 19);
    const b = rng.int(5, 24);
    // a*x - b = c*x + d  =>  d = (a - c)*x - b
    const d = (a - c) * x - b;
    const rhsSign = d >= 0 ? `+ ${d}` : `− ${Math.abs(d)}`;

    // Errores típicos: error de signo al pasar b o c
    const signErr1 = Math.max(1, Math.round(Math.abs((d - b) / (a - c))));
    const signErr2 = Math.max(1, Math.round(Math.abs((d + b) / (a + c))));

    const opts = buildVerifiedOptions(
      rng,
      { label: String(x) },
      [
        { label: String(signErr1) },
        { label: String(signErr2) },
        { label: String(x + 1) },
        { label: String(x - 1) },
        { label: String(x + 2) },
        { label: String(x + 3) },
      ]
    );

    const cTerm = c === 1 ? 'x' : `${c}x`;
    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'ecuaciones_rapidas',
      subtipoLabel: 'Ecuación rápida',
      enunciado: `Resuelve el valor de x en la ecuación: ${a}x − ${b} = ${cTerm} ${rhsSign}`,
      ...opts,
      explicacion: `Agrupando términos: (${a} − ${c})x = ${d} + ${b} ⇒ ${a - c}x = ${d + b} ⇒ x = ${d + b} ÷ ${a - c} = ${x}.`,
    };
  }

  if (variant === 'fraccion') {
    const denom = rng.pick([4, 5, 6, 8]);
    const numer = rng.pick([2, 3, 5].filter((n) => n < denom));
    const unitPart = rng.pick([60, 80, 120, 150, 200, 250, 300, 400]);
    const total = denom * unitPart;
    const used = numer * unitPart;
    const remaining = total - used;

    const opts = buildVerifiedOptions(
      rng,
      { label: formatUnit(remaining, 'L', 0) },
      buildValueDistractors(
        remaining,
        'L',
        [used, remaining + unitPart, Math.max(10, remaining - unitPart), total / 2],
        0
      )
    );

    return {
      id,
      aptitud: 'calculo_numerico',
      subtipo: 'ecuaciones_rapidas',
      subtipoLabel: 'Fracciones operativas',
      enunciado: `Una cisterna contiene ${formatNumberEs(total)} litros de agua. Si se consumen ${numer}/${denom} de su capacidad, ¿cuántos litros quedan en la cisterna?`,
      ...opts,
      explicacion: `Se consumen (${numer}/${denom}) × ${formatNumberEs(total)} = ${formatNumberEs(used)} L. Quedan ${denom - numer}/${denom}, es decir: ${formatNumberEs(total)} − ${formatNumberEs(used)} = ${formatNumberEs(remaining)} L.`,
    };
  }

  // Reparto proporcional (A tiene k veces B)
  const k = rng.pick([2, 3, 4]);
  const bVal = rng.int(12, 45);
  const aVal = k * bVal;
  const sum = aVal + bVal;
  const askLarger = rng.bool(0.5);
  const answer = askLarger ? aVal : bVal;

  const opts = buildVerifiedOptions(
    rng,
    { label: String(answer) },
    [
      { label: String(askLarger ? bVal : aVal) },
      { label: String(Math.round(sum / k)) },
      { label: String(answer + k) },
      { label: String(Math.max(1, answer - k)) },
      { label: String(answer + 5) },
    ]
  );

  const multLabel = k === 2 ? 'el doble' : k === 3 ? 'el triple' : 'el cuádruple';
  return {
    id,
    aptitud: 'calculo_numerico',
    subtipo: 'ecuaciones_rapidas',
    subtipoLabel: 'Planteamiento rápido',
    enunciado: `Dos parques de bomberos suman ${sum} tramos de manguera. El parque A dispone exactamente de ${multLabel} que el parque B. ¿Cuántos tramos tiene el parque ${askLarger ? 'A' : 'B'}?`,
    ...opts,
    explicacion: `Si B = x, entonces A = ${k}x. Luego x + ${k}x = ${sum} ⇒ ${k + 1}x = ${sum} ⇒ B = ${bVal} y A = ${aVal}. La respuesta pedida es ${answer}.`,
  };
}

const SUBTYPE_GENERATORS = [
  genPorcentajesEncadenados,
  genReglaTresDirecta,
  genReglaTresInversa,
  genUnidadesCaudales,
  genEcuacionesRapidas,
] as const;

export function generateCalculoNumericoItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const generator = SUBTYPE_GENERATORS[Math.abs(index + rng.int(0, 4)) % SUBTYPE_GENERATORS.length];
  const question = generator(rng, `psico-cal-${seed}-${index}`);
  assertValidPsicoQuestion(question);
  return question;
}
