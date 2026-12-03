import {
  AlertTriangle,
  Clock,
  Layers,
  Loader2,
  Play,
  Shuffle,
  Target,
} from 'lucide-react';
import {
  LEARNING_BLOQUE_LABELS,
  LEARNING_BLOQUE_ORDER,
  type OptimalDailySessionPlan,
} from '../../lib/learningEngine';

interface OptimalSessionBannerProps {
  plan: OptimalDailySessionPlan | null;
  loading: boolean;
  starting: boolean;
  onStartOptimal: () => void;
  onOpenMasteryMap: () => void;
}

export function OptimalSessionBanner({
  plan,
  loading,
  starting,
  onStartOptimal,
  onOpenMasteryMap,
}: OptimalSessionBannerProps) {
  if (loading && !plan) {
    return (
      <section
        aria-label="Sesión Óptima del Día"
        className="flex items-center gap-2.5 rounded-lg border border-edge bg-surface px-4 py-3.5 text-xs text-ink-secondary"
      >
        <Loader2
          className="h-4 w-4 animate-spin text-accent"
          strokeWidth={1.75}
        />
        <span>Calculando Sesión Óptima del Día (ROI + interleaving)...</span>
      </section>
    );
  }

  if (!plan || plan.counts.total === 0) {
    return null;
  }

  const activeBloques = LEARNING_BLOQUE_ORDER.filter(
    (b) => plan.bloqueDistribution[b] > 0
  );

  return (
    <section
      aria-label="Sesión Óptima del Día"
      className="rounded-lg border border-edge bg-surface divide-y divide-edge"
    >
      <div className="flex flex-col gap-3.5 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent dark:text-red-400">
              <Shuffle className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Sesión Óptima del Día</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums">
              <Clock className="h-3 w-3 text-ink-muted" strokeWidth={1.75} />~
              {plan.estimatedMinutes} min
            </span>
          </div>

          <p className="text-sm text-ink-secondary">
            Entrelazado automático (Bloques I, II y III) priorizando fallos de
            alta confianza, repaso vencido y epígrafes de mayor ROI oficial.
          </p>

          {activeBloques.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
              <span>Distribución:</span>
              {activeBloques.map((bloque) => (
                <span key={bloque} className="text-ink-secondary">
                  {LEARNING_BLOQUE_LABELS[bloque].short}:{' '}
                  <strong className="font-semibold text-ink">
                    {plan.bloqueDistribution[bloque]}
                  </strong>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-2 sm:items-end">
          <button
            type="button"
            disabled={starting}
            onClick={onStartOptimal}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {starting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                <span>Cargando...</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4" strokeWidth={1.75} />
                <span className="tabular-nums">
                  Lanzar óptima ({plan.counts.total})
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenMasteryMap}
            className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-auto"
          >
            <Target className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
            <span>Ver Mapa de Dominio (35 temas)</span>
          </button>
        </div>
      </div>

      {/* Desglose de composición en 3 columnas limpias */}
      <dl className="grid grid-cols-3 divide-x divide-edge bg-canvas/60 text-xs">
        <div className="px-3 py-2.5 sm:px-4">
          <dt
            title="Hipercorrección / Fallos"
            className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted"
          >
            <AlertTriangle
              className={`h-3 w-3 shrink-0 ${
                plan.counts.hipercorreccion > 0
                  ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'text-ink-muted'
              }`}
              strokeWidth={1.75}
            />
            <span className="whitespace-nowrap">Fallos</span>
          </dt>
          <dd
            className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
              plan.counts.hipercorreccion > 0
                ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                : 'text-ink-muted'
            }`}
          >
            {plan.counts.hipercorreccion}
          </dd>
        </div>

        <div className="px-3 py-2.5 sm:px-4">
          <dt
            title="Repaso / Fluidez"
            className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted"
          >
            <Layers
              className={`h-3 w-3 shrink-0 ${
                plan.counts.repaso > 0
                  ? 'text-[#92400E] dark:text-[#FCD34D]'
                  : 'text-ink-muted'
              }`}
              strokeWidth={1.75}
            />
            <span className="whitespace-nowrap">Repaso</span>
          </dt>
          <dd
            className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
              plan.counts.repaso > 0
                ? 'text-[#92400E] dark:text-[#FCD34D]'
                : 'text-ink-muted'
            }`}
          >
            {plan.counts.repaso}
          </dd>
        </div>

        <div className="px-3 py-2.5 sm:px-4">
          <dt
            title="Nuevas alto ROI"
            className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted"
          >
            <Target
              className="h-3 w-3 shrink-0 text-ink-muted"
              strokeWidth={1.75}
            />
            <span className="whitespace-nowrap">Alto ROI</span>
          </dt>
          <dd className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
            {plan.counts.altoRoi}
          </dd>
        </div>
      </dl>
    </section>
  );
}
