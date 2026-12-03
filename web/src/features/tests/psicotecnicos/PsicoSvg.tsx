import type { PsicoVisualStimulus } from './types';

interface PsicoSvgBoxProps {
  svg: string;
  className?: string;
}

/**
 * Renderiza los SVGs deterministas generados internamente por el motor de psicotécnicos.
 * Todos los SVGs consumen tokens CSS de DESIGN_SYSTEM.md (--bg-surface, --text-primary, etc.).
 */
export function PsicoSvgBox({ svg, className = '' }: PsicoSvgBoxProps) {
  return (
    <div
      className={className}
      // SVG generado de forma determinista y sin entrada de usuario
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

interface PsicoStimulusBlockProps {
  visual: PsicoVisualStimulus;
  compact?: boolean;
}

export function PsicoStimulusBlock({
  visual,
  compact = false,
}: PsicoStimulusBlockProps) {
  if (visual.kind === 'sequence_strip') {
    return (
      <div className="space-y-2 rounded-md bg-subtle p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {visual.tokens.map((token, idx) => {
            const isMissing = token === '?';
            return (
              <span
                key={`${token}-${idx}`}
                className={`inline-flex min-w-10 items-center justify-center rounded-md px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums sm:text-base ${
                  isMissing
                    ? 'border border-dashed border-accent bg-surface text-accent dark:text-red-400'
                    : 'bg-surface text-ink'
                }`}
              >
                {token}
              </span>
            );
          })}
        </div>
        {visual.note && (
          <p className="font-mono text-[11px] leading-relaxed text-ink-muted">
            {visual.note}
          </p>
        )}
      </div>
    );
  }

  if (visual.kind === 'svg') {
    return (
      <div className="space-y-2 rounded-md bg-subtle p-3 sm:p-4">
        <PsicoSvgBox
          svg={visual.svg}
          className={`mx-auto w-full [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:w-full ${
            compact ? 'max-w-xs' : 'max-w-md'
          }`}
        />
        {visual.caption && (
          <p className="text-center text-xs text-ink-muted">{visual.caption}</p>
        )}
      </div>
    );
  }

  if (visual.kind === 'code_pair') {
    return (
      <div className="space-y-2 rounded-md bg-subtle p-3.5 sm:p-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="w-20 shrink-0 text-xs font-medium text-ink-muted">
            {visual.labelA}
          </span>
          <code className="overflow-x-auto rounded bg-surface px-3 py-1.5 font-mono text-base font-semibold tracking-widest text-ink tabular-nums">
            {visual.codeA}
          </code>
        </div>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="w-20 shrink-0 text-xs font-medium text-ink-muted">
            {visual.labelB}
          </span>
          <code className="overflow-x-auto rounded bg-surface px-3 py-1.5 font-mono text-base font-semibold tracking-widest text-ink tabular-nums">
            {visual.codeB}
          </code>
        </div>
      </div>
    );
  }

  if (visual.kind === 'code_single') {
    return (
      <div className="flex flex-col gap-1.5 rounded-md bg-subtle p-3.5 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
        <span className="text-xs font-medium text-ink-muted">
          {visual.label}
        </span>
        <code className="overflow-x-auto rounded bg-surface px-3 py-1.5 font-mono text-base font-semibold tracking-widest text-ink tabular-nums">
          {visual.code}
        </code>
      </div>
    );
  }

  if (visual.kind === 'symbol_matrix') {
    return (
      <div className="space-y-2 rounded-md bg-subtle p-3.5 sm:p-4">
        <div className="flex items-center justify-between text-xs text-ink-muted">
          <span>Objetivo de recuento</span>
          <span className="rounded bg-surface px-2 py-0.5 font-mono text-sm font-semibold text-accent dark:text-red-400">
            {visual.targetSymbol}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="mx-auto border-collapse font-mono text-sm sm:text-base">
            <tbody>
              {visual.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  <td className="pr-2.5 text-right text-[11px] text-ink-muted tabular-nums">
                    F{rIdx + 1}
                  </td>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="h-8 w-8 border border-edge bg-surface text-center font-semibold text-ink sm:h-9 sm:w-9"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // lookup_table
  return (
    <div className="space-y-3 rounded-md bg-subtle p-3.5 sm:p-4">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-center font-mono text-sm tabular-nums">
          <tbody>
            <tr>
              {visual.pairs.map((p) => (
                <th
                  key={`sym-${p.symbol}`}
                  className="border border-edge bg-surface px-2 py-1.5 font-semibold text-ink"
                >
                  {p.symbol}
                </th>
              ))}
            </tr>
            <tr>
              {visual.pairs.map((p) => (
                <td
                  key={`dig-${p.symbol}`}
                  className="border border-edge bg-canvas px-2 py-1.5 text-ink-secondary"
                >
                  {p.digit}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface px-3 py-2">
        <span className="text-xs font-medium text-ink-muted">
          {visual.queryLabel}
        </span>
        <span className="font-mono text-base font-semibold tracking-widest text-ink">
          {visual.query}
        </span>
      </div>
    </div>
  );
}
