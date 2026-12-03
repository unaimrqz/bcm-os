import {
  assertValidPsicoQuestion,
  buildVerifiedOptions,
  createRng,
  type SeededRng,
} from '../prng.ts';
import type { PsicoQuestion } from '../types.ts';

// ---------------------------------------------------------------------------
// 1. Motivos estrictamente quirales (sin ejes de simetría ni rotación trivial)
//    Coordenadas en lienzo local 0..100 (centro 50,50)
// ---------------------------------------------------------------------------

interface ChiralMotif {
  id: string;
  name: string;
  innerSvg: string;
}

const CHIRAL_MOTIFS: readonly ChiralMotif[] = [
  {
    id: 'l_beacon',
    name: 'escuadra con punto de referencia',
    innerSvg:
      '<path d="M24 22 V78 H64" fill="none" stroke="var(--text-primary)" stroke-width="6.5" stroke-linecap="square" stroke-linejoin="miter"/>' +
      '<circle cx="72" cy="28" r="8.5" fill="var(--accent)"/>' +
      '<rect x="46" y="42" width="16" height="16" fill="none" stroke="var(--text-primary)" stroke-width="4"/>',
  },
  {
    id: 'flag_notch',
    name: 'banderín asimétrico con muesca',
    innerSvg:
      '<line x1="28" y1="80" x2="28" y2="20" stroke="var(--text-primary)" stroke-width="6" stroke-linecap="square"/>' +
      '<polygon points="31,20 78,34 31,52" fill="var(--text-primary)"/>' +
      '<circle cx="64" cy="70" r="8" fill="none" stroke="var(--accent)" stroke-width="5"/>',
  },
  {
    id: 'hook_arrow',
    name: 'flecha acodada con testigo',
    innerSvg:
      '<path d="M24 72 V30 H68" fill="none" stroke="var(--text-primary)" stroke-width="6" stroke-linecap="square"/>' +
      '<polygon points="62,18 82,30 62,42" fill="var(--text-primary)"/>' +
      '<rect x="48" y="56" width="18" height="18" fill="var(--accent)"/>',
  },
  {
    id: 'step_gauge',
    name: 'bloque escalonado con círculo',
    innerSvg:
      '<path d="M20 76 H52 V44 H76" fill="none" stroke="var(--text-primary)" stroke-width="6.5" stroke-linecap="square"/>' +
      '<circle cx="30" cy="30" r="9" fill="var(--accent)"/>' +
      '<polygon points="64,62 80,78 64,78" fill="var(--text-primary)"/>',
  },
];

function wrapTileSvg(inner: string, label?: string): string {
  const badge = label
    ? `<text x="10" y="18" font-family="ui-monospace,monospace" font-size="12" font-weight="600" fill="var(--text-muted)">${label}</text>`
    : '';
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Figura geométrica">' +
    '<rect x="2" y="2" width="96" height="96" rx="8" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="2"/>' +
    badge +
    inner +
    '</svg>'
  );
}

function renderRotatedMotif(motif: ChiralMotif, angleDeg: number): string {
  const norm = ((angleDeg % 360) + 360) % 360;
  return `<g transform="rotate(${norm} 50 50)">${motif.innerSvg}</g>`;
}

// ---------------------------------------------------------------------------
// Subtipo 1: Secuencias de rotaciones (90° / 180° / 270°)
// ---------------------------------------------------------------------------

function genRotacion(rng: SeededRng, id: string): PsicoQuestion {
  const motif = rng.pick(CHIRAL_MOTIFS);
  const stepDeg = rng.pick([90, 270, 90, 270, 180]);
  const startDeg = rng.pick([0, 90, 180, 270]);

  if (stepDeg === 180) {
    // Combinar rotación 180° del motivo con un punto exterior que rota +90° horario
    // para garantizar 4 estados completamente distintos en las opciones A-D
    const dotStep = rng.pick([90, 270]);
    const dotStart = rng.pick([0, 90, 180, 270]);

    const renderFrame = (mDeg: number, dDeg: number): string => {
      const mNorm = ((mDeg % 360) + 360) % 360;
      const dNorm = ((dDeg % 360) + 360) % 360;
      return (
        `<g transform="rotate(${mNorm} 50 50) scale(0.76) translate(15.8 15.8)">${motif.innerSvg}</g>` +
        `<g transform="rotate(${dNorm} 50 50)"><circle cx="50" cy="10" r="5" fill="var(--text-primary)"/></g>`
      );
    };

    const frames: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const mA = (startDeg + i * 180) % 360;
      const dA = (dotStart + i * dotStep) % 360;
      const x = 10 + i * 112;
      frames.push(
        `<g transform="translate(${x} 10)">` +
          '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="2"/>' +
          `<g transform="scale(0.96)">${renderFrame(mA, dA)}</g>` +
          `<text x="8" y="16" font-family="ui-monospace,monospace" font-size="11" font-weight="600" fill="var(--text-muted)">${i + 1}</text>` +
          '</g>'
      );
    }
    frames.push(
      '<g transform="translate(346 10)">' +
        '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
        '<text x="48" y="57" text-anchor="middle" font-family="ui-monospace,monospace" font-size="26" font-weight="700" fill="var(--accent)">?</text>' +
        '</g>'
    );

    const promptSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 452 116" role="img" aria-label="Secuencia de rotación">' +
      frames.join('') +
      '</svg>';

    const ansM = (startDeg + 3 * 180) % 360;
    const ansD = (dotStart + 3 * dotStep) % 360;
    const correctChoice = {
      label: `Figura ${ansM}°`,
      svg: wrapTileSvg(renderFrame(ansM, ansD)),
      canonicalKey: `rot180-${motif.id}-m${ansM}-d${ansD}`,
    };

    const distractorStates: Array<[number, number]> = [
      [(ansM + 180) % 360, ansD],
      [ansM, (ansD + 180) % 360],
      [(ansM + 90) % 360, ansD],
      [ansM, (ansD + 90) % 360],
      [(ansM + 180) % 360, (ansD + 90) % 360],
    ];

    const opts = buildVerifiedOptions(
      rng,
      correctChoice,
      distractorStates.map(([m, d]) => ({
        label: `Figura ${m}°`,
        svg: wrapTileSvg(renderFrame(m, d)),
        canonicalKey: `rot180-${motif.id}-m${m}-d${d}`,
      }))
    );

    const dotDirText = dotStep === 90 ? '90° horario' : '90° antihorario (270° horario)';
    return {
      id,
      aptitud: 'espacial_abstracto',
      subtipo: 'rotacion',
      subtipoLabel: 'Rotación compuesta (180° + 90°)',
      enunciado:
        'Observa los tres pasos de la secuencia. ¿Qué figura ocupa la cuarta posición (?)?',
      visual: {
        kind: 'svg',
        svg: promptSvg,
        caption: 'Secuencia de giros consecutivos (1 → 2 → 3 → ?)',
      },
      ...opts,
      explicacion: `Regla doble: la figura central gira 180° en cada paso (alternando ${startDeg}° y ${(startDeg + 180) % 360}°), mientras el punto perimetral avanza ${dotDirText}. En la posición 4 la figura queda a ${ansM}° y el punto en ${ansD}°.`,
    };
  }

  // Rotación pura +90° (horario) o +270° (90° antihorario)
  const frames: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const angle = (startDeg + i * stepDeg) % 360;
    const x = 10 + i * 112;
    frames.push(
      `<g transform="translate(${x} 10)">` +
        '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="2"/>' +
        `<g transform="scale(0.96)">${renderRotatedMotif(motif, angle)}</g>` +
        `<text x="8" y="16" font-family="ui-monospace,monospace" font-size="11" font-weight="600" fill="var(--text-muted)">${i + 1}</text>` +
        '</g>'
    );
  }
  frames.push(
    '<g transform="translate(346 10)">' +
      '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
      '<text x="48" y="57" text-anchor="middle" font-family="ui-monospace,monospace" font-size="26" font-weight="700" fill="var(--accent)">?</text>' +
      '</g>'
  );

  const promptSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 452 116" role="img" aria-label="Secuencia de rotación">' +
    frames.join('') +
    '</svg>';

  const ansAngle = (startDeg + 3 * stepDeg) % 360;
  const otherAngles = ([0, 90, 180, 270] as const).filter((a) => a !== ansAngle);

  const opts = buildVerifiedOptions(
    rng,
    {
      label: `Giro ${ansAngle}°`,
      svg: wrapTileSvg(renderRotatedMotif(motif, ansAngle)),
      canonicalKey: `rot-${motif.id}-${ansAngle}`,
    },
    otherAngles.map((a) => ({
      label: `Giro ${a}°`,
      svg: wrapTileSvg(renderRotatedMotif(motif, a)),
      canonicalKey: `rot-${motif.id}-${a}`,
    }))
  );

  const dirDesc =
    stepDeg === 90
      ? '90° en sentido horario'
      : '90° en sentido antihorario (270° horario)';

  return {
    id,
    aptitud: 'espacial_abstracto',
    subtipo: 'rotacion',
    subtipoLabel: stepDeg === 90 ? 'Rotación 90° horario' : 'Rotación 270° (90° antihorario)',
    enunciado:
      'La figura gira un ángulo constante en cada paso. ¿Qué opción completa la secuencia?',
    visual: {
      kind: 'svg',
      svg: promptSvg,
      caption: 'Secuencia de rotación paso a paso (1 → 2 → 3 → ?)',
    },
    ...opts,
    explicacion: `En cada paso la ${motif.name} rota exactamente ${dirDesc}. Partiendo de ${startDeg}° tras tres giros alcanza ${ansAngle}°.`,
  };
}

// ---------------------------------------------------------------------------
// Subtipo 2: Simetrías axiales (eje vertical, horizontal o diagonal)
// ---------------------------------------------------------------------------

type SymmetryAxis = 'vertical' | 'horizontal' | 'diag_main';

const AXIS_INFO: Record<
  SymmetryAxis,
  { label: string; transform: string; lineSvg: string; desc: string }
> = {
  vertical: {
    label: 'Eje vertical',
    transform: 'translate(100 0) scale(-1 1)',
    lineSvg:
      '<line x1="50" y1="6" x2="50" y2="94" stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 3"/>',
    desc: 'simetría especular izquierda-derecha respecto al eje vertical',
  },
  horizontal: {
    label: 'Eje horizontal',
    transform: 'translate(0 100) scale(1 -1)',
    lineSvg:
      '<line x1="6" y1="50" x2="94" y2="50" stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 3"/>',
    desc: 'simetría especular arriba-abajo respecto al eje horizontal',
  },
  diag_main: {
    label: 'Eje diagonal (\\)',
    transform: 'matrix(0 1 1 0 0 0)',
    lineSvg:
      '<line x1="8" y1="8" x2="92" y2="92" stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 3"/>',
    desc: 'simetría especular intercambiando coordenadas (x, y) ↔ (y, x) respecto a la diagonal principal',
  },
};

function genSimetriaAxial(rng: SeededRng, id: string): PsicoQuestion {
  const motif = rng.pick(CHIRAL_MOTIFS);
  const baseRot = rng.pick([0, 90, 180, 270]);
  const axis = rng.pick(['vertical', 'horizontal', 'diag_main'] as const);
  const info = AXIS_INFO[axis];

  const baseGroup = `<g transform="rotate(${baseRot} 50 50)">${motif.innerSvg}</g>`;

  const promptSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 116" role="img" aria-label="Simetría axial">' +
    '<g transform="translate(12 10)">' +
    '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="2"/>' +
    `<g transform="scale(0.96)">${baseGroup}</g>` +
    '</g>' +
    '<g transform="translate(115 10)">' +
    (axis === 'vertical'
      ? '<line x1="10" y1="4" x2="10" y2="92" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="5 4"/>'
      : axis === 'horizontal'
        ? '<line x1="0" y1="48" x2="20" y2="48" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="4 3"/>'
        : '<line x1="2" y1="16" x2="18" y2="80" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="5 4"/>') +
    '</g>' +
    '<g transform="translate(142 10)">' +
    '<rect x="0" y="0" width="96" height="96" rx="8" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
    `<g transform="scale(0.96)">${info.lineSvg}</g>` +
    '<text x="48" y="57" text-anchor="middle" font-family="ui-monospace,monospace" font-size="24" font-weight="700" fill="var(--accent)">?</text>' +
    '</g>' +
    '</svg>';

  const applyD4 = (op: string): string => {
    switch (op) {
      case 'vertical':
        return `<g transform="${AXIS_INFO.vertical.transform}">${baseGroup}</g>`;
      case 'horizontal':
        return `<g transform="${AXIS_INFO.horizontal.transform}">${baseGroup}</g>`;
      case 'diag_main':
        return `<g transform="${AXIS_INFO.diag_main.transform}">${baseGroup}</g>`;
      case 'rot180':
        return `<g transform="rotate(180 50 50)">${baseGroup}</g>`;
      case 'rot90':
        return `<g transform="rotate(90 50 50)">${baseGroup}</g>`;
      default:
        return baseGroup;
    }
  };

  const allOps = ['vertical', 'horizontal', 'diag_main', 'rot180', 'rot90'] as const;
  const distractors = allOps.filter((op) => op !== axis);

  const opts = buildVerifiedOptions(
    rng,
    {
      label: `Reflejo (${info.label})`,
      svg: wrapTileSvg(applyD4(axis)),
      canonicalKey: `sym-${motif.id}-r${baseRot}-${axis}`,
    },
    distractors.map((op) => ({
      label: `Opción ${op}`,
      svg: wrapTileSvg(applyD4(op)),
      canonicalKey: `sym-${motif.id}-r${baseRot}-${op}`,
    }))
  );

  return {
    id,
    aptitud: 'espacial_abstracto',
    subtipo: 'simetria_axial',
    subtipoLabel: `Simetría axial (${info.label.toLowerCase()})`,
    enunciado: `¿Qué figura corresponde al reflejo exacto de la figura original aplicando ${info.label.toLowerCase()}?`,
    visual: {
      kind: 'svg',
      svg: promptSvg,
      caption: `${info.label}: reflejo especular respecto a la línea discontinua`,
    },
    ...opts,
    explicacion: `Aplicando ${info.desc}, todos los elementos (el trazo principal y el punto acento rojo) invierten su posición respecto al eje sin perder proporciones ni rotar erróneamente 180°.`,
  };
}

// ---------------------------------------------------------------------------
// Subtipo 3: Matrices 3×3 de patrones geométricos (Cuadrado latino / XOR 2×2)
// ---------------------------------------------------------------------------

type MatrixShape = 'circle' | 'square' | 'triangle';
type MatrixFill = 'outline' | 'solid' | 'dot';

function renderMatrixCellSymbol(shape: MatrixShape, fill: MatrixFill): string {
  const stroke = 'var(--text-primary)';
  const solidFill = fill === 'solid' ? 'var(--text-primary)' : 'none';
  const dotFill = 'var(--accent)';

  let base = '';
  if (shape === 'circle') {
    base = `<circle cx="50" cy="50" r="26" fill="${solidFill}" stroke="${stroke}" stroke-width="5"/>`;
  } else if (shape === 'square') {
    base = `<rect x="25" y="25" width="50" height="50" fill="${solidFill}" stroke="${stroke}" stroke-width="5"/>`;
  } else {
    base = `<polygon points="50,22 78,74 22,74" fill="${solidFill}" stroke="${stroke}" stroke-width="5" stroke-linejoin="miter"/>`;
  }

  if (fill === 'dot') {
    const cy = shape === 'triangle' ? 58 : 50;
    base += `<circle cx="50" cy="${cy}" r="8" fill="${dotFill}"/>`;
  }
  return base;
}

const SHAPE_ES: Record<MatrixShape, string> = {
  circle: 'círculo',
  square: 'cuadrado',
  triangle: 'triángulo',
};

const FILL_ES: Record<MatrixFill, string> = {
  outline: 'vacío',
  solid: 'relleno',
  dot: 'con punto central',
};

function genMatriz3x3Latin(rng: SeededRng, id: string): PsicoQuestion {
  const shapes: MatrixShape[] = rng.shuffle(['circle', 'square', 'triangle'] as const);
  const fills: MatrixFill[] = rng.shuffle(['outline', 'solid', 'dot'] as const);
  const shiftFillDir = rng.pick([1, 2]); // desplazamiento distinto al de forma

  const grid: Array<Array<{ shape: MatrixShape; fill: MatrixFill }>> = [];
  for (let r = 0; r < 3; r += 1) {
    const row: Array<{ shape: MatrixShape; fill: MatrixFill }> = [];
    for (let c = 0; c < 3; c += 1) {
      row.push({
        shape: shapes[(r + c) % 3],
        fill: fills[(r * shiftFillDir + c) % 3],
      });
    }
    grid.push(row);
  }

  const cellsSvg: string[] = [];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const x = 10 + c * 92;
      const y = 10 + r * 92;
      if (r === 2 && c === 2) {
        cellsSvg.push(
          `<g transform="translate(${x} ${y})">` +
            '<rect x="0" y="0" width="84" height="84" rx="6" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
            '<text x="42" y="51" text-anchor="middle" font-family="ui-monospace,monospace" font-size="24" font-weight="700" fill="var(--accent)">?</text>' +
            '</g>'
        );
      } else {
        const cell = grid[r][c];
        cellsSvg.push(
          `<g transform="translate(${x} ${y})">` +
            '<rect x="0" y="0" width="84" height="84" rx="6" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="1.75"/>' +
            `<g transform="scale(0.84)">${renderMatrixCellSymbol(cell.shape, cell.fill)}</g>` +
            '</g>'
        );
      }
    }
  }

  const promptSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 288 288" role="img" aria-label="Matriz 3 por 3 de patrones geométricos">' +
    cellsSvg.join('') +
    '</svg>';

  const ans = grid[2][2];
  const allCombos: Array<{ shape: MatrixShape; fill: MatrixFill }> = [];
  for (const s of ['circle', 'square', 'triangle'] as const) {
    for (const f of ['outline', 'solid', 'dot'] as const) {
      if (s === ans.shape && f === ans.fill) continue;
      allCombos.push({ shape: s, fill: f });
    }
  }

  // Distractores inteligentes: misma forma con otro relleno, otro relleno con misma forma
  const preferredDistractors = [
    ...allCombos.filter((x) => x.shape === ans.shape),
    ...allCombos.filter((x) => x.fill === ans.fill),
    ...rng.shuffle(allCombos),
  ];

  const opts = buildVerifiedOptions(
    rng,
    {
      label: `${SHAPE_ES[ans.shape]} ${FILL_ES[ans.fill]}`,
      svg: wrapTileSvg(renderMatrixCellSymbol(ans.shape, ans.fill)),
      canonicalKey: `lat-${ans.shape}-${ans.fill}`,
    },
    preferredDistractors.map((d) => ({
      label: `${SHAPE_ES[d.shape]} ${FILL_ES[d.fill]}`,
      svg: wrapTileSvg(renderMatrixCellSymbol(d.shape, d.fill)),
      canonicalKey: `lat-${d.shape}-${d.fill}`,
    }))
  );

  return {
    id,
    aptitud: 'espacial_abstracto',
    subtipo: 'matriz_3x3',
    subtipoLabel: 'Matriz 3×3 (cuadrado latino)',
    enunciado:
      'Analiza el patrón por filas y columnas en la matriz 3×3. ¿Qué celda completa la esquina inferior derecha (?)?',
    visual: {
      kind: 'svg',
      svg: promptSvg,
      caption: 'Matriz 3×3: cada fila y columna sigue la misma ley de distribución',
    },
    ...opts,
    explicacion: `En cada fila y columna aparecen una sola vez cada forma (círculo, cuadrado, triángulo) y cada estilo (vacío, relleno, con punto). En la 3.ª fila falta la forma ${SHAPE_ES[ans.shape]} y el estilo ${FILL_ES[ans.fill]}.`,
  };
}

function renderSubgrid2x2(mask: number): string {
  // bits: 0=TL, 1=TR, 2=BL, 3=BR
  const coords = [
    [16, 16],
    [52, 16],
    [16, 52],
    [52, 52],
  ] as const;
  return coords
    .map(([x, y], bit) => {
      const active = (mask & (1 << bit)) !== 0;
      return `<rect x="${x}" y="${y}" width="32" height="32" rx="3" fill="${active ? 'var(--text-primary)' : 'var(--bg-subtle)'}" stroke="var(--border-strong)" stroke-width="2"/>`;
    })
    .join('');
}

function genMatriz3x3Xor(rng: SeededRng, id: string): PsicoQuestion {
  // Cada fila: col3 = col1 XOR col2 (con máscaras no triviales 1..14)
  const validPairs: Array<[number, number]> = [];
  for (let a = 1; a <= 14; a += 1) {
    for (let b = 1; b <= 14; b += 1) {
      const c = a ^ b;
      if (a !== b && c >= 1 && c <= 14 && c !== a && c !== b) {
        validPairs.push([a, b]);
      }
    }
  }
  const chosen = rng.shuffle(validPairs).slice(0, 3);
  const rows = chosen.map(([a, b]) => [a, b, a ^ b]);

  const cellsSvg: string[] = [];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const x = 10 + c * 92;
      const y = 10 + r * 92;
      if (r === 2 && c === 2) {
        cellsSvg.push(
          `<g transform="translate(${x} ${y})">` +
            '<rect x="0" y="0" width="84" height="84" rx="6" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
            '<text x="42" y="51" text-anchor="middle" font-family="ui-monospace,monospace" font-size="24" font-weight="700" fill="var(--accent)">?</text>' +
            '</g>'
        );
      } else {
        cellsSvg.push(
          `<g transform="translate(${x} ${y})">` +
            '<rect x="0" y="0" width="84" height="84" rx="6" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="1.75"/>' +
            `<g transform="scale(0.84)">${renderSubgrid2x2(rows[r][c])}</g>` +
            '</g>'
        );
      }
    }
  }

  const promptSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 288 288" role="img" aria-label="Matriz 3 por 3 lógica">' +
    cellsSvg.join('') +
    '</svg>';

  const aLast = rows[2][0];
  const bLast = rows[2][1];
  const ansMask = rows[2][2];

  // Distractores realistas: OR, AND, complemento, o 1 bit desplazado
  const rawDistractors = [
    aLast | bLast,
    aLast & bLast,
    ansMask ^ 0b1111,
    ansMask ^ 0b0001,
    ansMask ^ 0b0010,
    ansMask ^ 0b0100,
    ansMask ^ 0b1000,
  ].filter((m) => m >= 1 && m <= 14 && m !== ansMask);

  const maskToText = (m: number): string => {
    const names = ['SI', 'SD', 'II', 'ID'];
    const active = names.filter((_, i) => (m & (1 << i)) !== 0);
    return active.join('+') || 'Vacía';
  };

  const opts = buildVerifiedOptions(
    rng,
    {
      label: `Cuadrantes ${maskToText(ansMask)}`,
      svg: wrapTileSvg(renderSubgrid2x2(ansMask)),
      canonicalKey: `xor-${ansMask}`,
    },
    rawDistractors.map((m) => ({
      label: `Cuadrantes ${maskToText(m)}`,
      svg: wrapTileSvg(renderSubgrid2x2(m)),
      canonicalKey: `xor-${m}`,
    }))
  );

  return {
    id,
    aptitud: 'espacial_abstracto',
    subtipo: 'matriz_3x3',
    subtipoLabel: 'Matriz 3×3 (superposición XOR)',
    enunciado:
      'En cada fila, las dos primeras cuadrículas se combinan para generar la tercera. ¿Cuál completa la 3.ª fila (?)?',
    visual: {
      kind: 'svg',
      svg: promptSvg,
      caption: 'Operación lógica por filas (Col 1 ⊕ Col 2 = Col 3)',
    },
    ...opts,
    explicacion: `Regla de diferencia simétrica (XOR) por filas: un cuadrante queda sombreado en la 3.ª columna solo si estaba sombreado en una de las dos primeras, pero no en ambas. En la fila 3 resultan activos los cuadrantes ${maskToText(ansMask)}.`,
  };
}

// ---------------------------------------------------------------------------
// Subtipo 4: Fichas de dominó (aritmética mod 7)
// ---------------------------------------------------------------------------

const PIP_POSITIONS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  0: [],
  1: [[28, 25]],
  2: [
    [15, 13],
    [41, 37],
  ],
  3: [
    [15, 13],
    [28, 25],
    [41, 37],
  ],
  4: [
    [15, 13],
    [41, 13],
    [15, 37],
    [41, 37],
  ],
  5: [
    [15, 13],
    [41, 13],
    [28, 25],
    [15, 37],
    [41, 37],
  ],
  6: [
    [15, 12],
    [41, 12],
    [15, 25],
    [41, 25],
    [15, 38],
    [41, 38],
  ],
};

function renderDominoHalfPips(val: number, yOffset: number): string {
  const pips = PIP_POSITIONS[val] ?? [];
  return pips
    .map(
      ([cx, cy]) =>
        `<circle cx="${cx}" cy="${cy + yOffset}" r="4.2" fill="var(--text-primary)"/>`
    )
    .join('');
}

function renderDominoTileInner(top: number, bottom: number): string {
  return (
    '<rect x="2" y="2" width="52" height="100" rx="7" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="2"/>' +
    '<line x1="8" y1="52" x2="48" y2="52" stroke="var(--border-strong)" stroke-width="2"/>' +
    renderDominoHalfPips(top, 2) +
    renderDominoHalfPips(bottom, 52)
  );
}

function renderSingleDominoSvg(top: number, bottom: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 104" role="img" aria-label="Ficha de dominó ${top} arriba y ${bottom} abajo">` +
    renderDominoTileInner(top, bottom) +
    '</svg>'
  );
}

function mod7(n: number): number {
  return ((n % 7) + 7) % 7;
}

function genDomino(rng: SeededRng, id: string): PsicoQuestion {
  const topStart = rng.int(0, 6);
  const botStart = rng.int(0, 6);
  const topStep = rng.pick([1, 2, -1, -2, 3]);
  const botStep = rng.pick([-2, -1, 1, 2, 3].filter((s) => s !== topStep));

  const tiles: Array<{ top: number; bottom: number }> = [];
  for (let i = 0; i < 5; i += 1) {
    tiles.push({
      top: mod7(topStart + i * topStep),
      bottom: mod7(botStart + i * botStep),
    });
  }

  const shown = tiles.slice(0, 4);
  const ans = tiles[4];

  const promptParts = shown.map(
    (tile, i) =>
      `<g transform="translate(${10 + i * 70} 10)">${renderDominoTileInner(tile.top, tile.bottom)}</g>`
  );
  promptParts.push(
    '<g transform="translate(290 10)">' +
      '<rect x="2" y="2" width="52" height="100" rx="7" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="2" stroke-dasharray="5 4"/>' +
      '<line x1="8" y1="52" x2="48" y2="52" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      '<text x="28" y="34" text-anchor="middle" font-family="ui-monospace,monospace" font-size="18" font-weight="700" fill="var(--accent)">?</text>' +
      '<text x="28" y="84" text-anchor="middle" font-family="ui-monospace,monospace" font-size="18" font-weight="700" fill="var(--accent)">?</text>' +
      '</g>'
  );

  const promptSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 356 124" role="img" aria-label="Serie de fichas de dominó">' +
    promptParts.join('') +
    '</svg>';

  const distractorPairs: Array<[number, number]> = [
    [ans.bottom, ans.top], // invertida
    [mod7(ans.top + 1), ans.bottom],
    [ans.top, mod7(ans.bottom + 1)],
    [mod7(ans.top - 1), ans.bottom],
    [ans.top, mod7(ans.bottom - 1)],
    [mod7(ans.top + topStep), mod7(ans.bottom + botStep)],
  ];

  const opts = buildVerifiedOptions(
    rng,
    {
      label: `${ans.top} / ${ans.bottom}`,
      svg: renderSingleDominoSvg(ans.top, ans.bottom),
      canonicalKey: `dom-${ans.top}-${ans.bottom}`,
    },
    distractorPairs.map(([t, b]) => ({
      label: `${t} / ${b}`,
      svg: renderSingleDominoSvg(t, b),
      canonicalKey: `dom-${t}-${b}`,
    }))
  );

  const fmtStep = (s: number) => (s >= 0 ? `+${s}` : `${s}`);
  return {
    id,
    aptitud: 'espacial_abstracto',
    subtipo: 'domino',
    subtipoLabel: 'Serie de dominó',
    enunciado:
      '¿Qué ficha de dominó continúa la serie? (Ciclo estándar 0–6: tras el 6 sigue el 0).',
    visual: {
      kind: 'svg',
      svg: promptSvg,
      caption: 'Serie de fichas de dominó (parte superior / parte inferior independientes)',
    },
    ...opts,
    explicacion: `Parte superior (${shown.map((t) => t.top).join(', ')}): paso ${fmtStep(topStep)} en ciclo 0–6 → ${ans.top}. Parte inferior (${shown.map((t) => t.bottom).join(', ')}): paso ${fmtStep(botStep)} en ciclo 0–6 → ${ans.bottom}. Ficha resultante: ${ans.top} / ${ans.bottom}.`,
  };
}

const SUBTYPE_GENERATORS = [
  genRotacion,
  genSimetriaAxial,
  genMatriz3x3Latin,
  genMatriz3x3Xor,
  genDomino,
] as const;

export function generateEspacialAbstractoItem(
  seed: number,
  index = 0
): PsicoQuestion {
  const rng = createRng(seed);
  const generator = SUBTYPE_GENERATORS[Math.abs(index + rng.int(0, 4)) % SUBTYPE_GENERATORS.length];
  const question = generator(rng, `psico-esp-${seed}-${index}`);
  assertValidPsicoQuestion(question);
  return question;
}
