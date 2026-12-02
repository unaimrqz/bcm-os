import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import type { TemaBloque } from '../../lib/database.types';
import {
  LEARNING_BLOQUE_LABELS,
  LEARNING_BLOQUE_ORDER,
  formatAvgSeconds,
  formatNotaCamEs,
  formatTemaCode,
  getMasteryToneClasses,
  type LearningAnalyticsSnapshot,
  type TemaMasteryMetrics,
} from '../../lib/learningEngine';

export interface MasteryAttackTarget {
  temaId: number;
  epigrafeId?: string | null;
  codigoJerarquico?: string | null;
  titulo?: string | null;
}

interface MasteryMapPanelProps {
  snapshot: LearningAnalyticsSnapshot | null;
  loading: boolean;
  error: string | null;
  starting: boolean;
  onRefresh: () => void;
  onAttackTarget: (target: MasteryAttackTarget) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

type BloqueFilter = 'todos' | TemaBloque;
type SortMode = 'orden' | 'roi';

export function MasteryMapPanel({
  snapshot,
  loading,
  error,
  starting,
  onRefresh,
  onAttackTarget,
  onOpenInTemario,
}: MasteryMapPanelProps) {
  const [bloqueFilter, setBloqueFilter] = useState<BloqueFilter>('todos');
  const [sortMode, setSortMode] = useState<SortMode>('orden');
  const [expandedTemaId, setExpandedTemaId] = useState<number | null>(null);

  const visibleTemas = useMemo(() => {
    if (!snapshot) return [];
    const filtered =
      bloqueFilter === 'todos'
        ? snapshot.temas
        : snapshot.temas.filter((t) => t.bloque === bloqueFilter);

    if (sortMode === 'roi') {
      return [...filtered].sort((a, b) => {
        if (b.roiScore !== a.roiScore) return b.roiScore - a.roiScore;
        const aM = a.masteryPct ?? 50;
        const bM = b.masteryPct ?? 50;
        if (aM !== bM) return aM - bM;
        return a.temaId - b.temaId;
      });
    }

    return [...filtered].sort((a, b) => a.temaId - b.temaId);
  }, [snapshot, bloqueFilter, sortMode]);

  if (loading && !snapshot) {
    return (
      <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
        <Loader2
          className="h-4 w-4 animate-spin text-accent"
          strokeWidth={1.75}
        />
        <span>Calculando Mapa de Dominio de los 35 temas...</span>
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0"
            strokeWidth={1.75}
          />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          Reintentar
        </button>
      </div>
    );
  }

  if (!snapshot) return null;

  const globalTone = getMasteryToneClasses(snapshot.globalMasteryPct);

  return (
    <div className="space-y-4">
      {/* Cabecera KPI + objetivo prioritario en 1 clic */}
      <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
        <dl className="grid grid-cols-2 divide-y divide-edge sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">
              Dominio global
            </dt>
            <dd className="mt-0.5 flex items-baseline gap-1.5">
              <span
                className={`font-mono text-xl font-semibold tabular-nums ${globalTone.text}`}
              >
                {snapshot.globalMasteryPct !== null
                  ? `${snapshot.globalMasteryPct}%`
                  : '—'}
              </span>
              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                {snapshot.totalEvaluatedTemas}/35 temas
              </span>
            </dd>
          </div>

          <div className="border-l border-edge p-3.5 sm:border-l-0">
            <dt className="text-[11px] font-medium text-ink-muted">
              Nota neta CAM
            </dt>
            <dd className="mt-0.5 font-mono text-xl font-semibold text-ink tabular-nums">
              {snapshot.globalNotaCam !== null
                ? `${formatNotaCamEs(snapshot.globalNotaCam)}`
                : '—'}
              {snapshot.globalNotaCam !== null && (
                <span className="text-xs font-normal text-ink-muted"> /10</span>
              )}
            </dd>
          </div>

          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">
              Tiempo medio / preg.
            </dt>
            <dd className="mt-0.5 font-mono text-xl font-semibold text-ink tabular-nums">
              {formatAvgSeconds(snapshot.globalAvgTimeMs)}
            </dd>
          </div>

          <div className="border-l border-edge p-3.5 sm:border-l-0">
            <dt className="text-[11px] font-medium text-ink-muted">
              Fallos alta confianza
            </dt>
            <dd
              className={`mt-0.5 font-mono text-xl font-semibold tabular-nums ${
                snapshot.totalHighConfidenceErrors > 0
                  ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'text-ink'
              }`}
            >
              {snapshot.totalHighConfidenceErrors}
            </dd>
          </div>
        </dl>

        {snapshot.topWeakestTarget && (
          <div className="flex flex-col gap-3 bg-canvas/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <Crosshair
                  className="h-3.5 w-3.5 text-accent dark:text-red-400"
                  strokeWidth={1.75}
                />
                <span>Mayor retorno (ROI) ahora</span>
              </div>
              <p className="truncate text-sm font-medium text-ink">
                <span className="font-mono text-xs text-ink-secondary tabular-nums">
                  T{formatTemaCode(snapshot.topWeakestTarget.temaId)}
                  {snapshot.topWeakestTarget.codigoJerarquico
                    ? ` · ${snapshot.topWeakestTarget.codigoJerarquico}`
                    : ''}
                </span>{' '}
                {snapshot.topWeakestTarget.epigrafeTitulo ??
                  snapshot.topWeakestTarget.temaTitulo}
              </p>
            </div>

            <button
              type="button"
              disabled={starting}
              onClick={() =>
                onAttackTarget({
                  temaId: snapshot.topWeakestTarget!.temaId,
                  epigrafeId: snapshot.topWeakestTarget!.epigrafeId,
                  codigoJerarquico: snapshot.topWeakestTarget!.codigoJerarquico,
                  titulo:
                    snapshot.topWeakestTarget!.epigrafeTitulo ??
                    snapshot.topWeakestTarget!.temaTitulo,
                })
              }
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Atacar punto más débil</span>
            </button>
          </div>
        )}
      </section>

      {/* Filtros de bloque + ordenación */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filtrar por bloque"
          className="inline-flex flex-wrap gap-1"
        >
          {(
            [
              { key: 'todos', label: 'Todos (35)' },
              { key: 'legislacion', label: 'B.I Leg.' },
              { key: 'tecnico', label: 'B.II Téc.' },
              { key: 'operativo', label: 'B.III Op.' },
            ] as const
          ).map((opt) => {
            const active = bloqueFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setBloqueFilter(opt.key)}
                aria-pressed={active}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-accent bg-surface text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() =>
            setSortMode((prev) => (prev === 'orden' ? 'roi' : 'orden'))
          }
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>
            {sortMode === 'orden' ? 'Orden: 01–35' : 'Orden: Prioridad ROI'}
          </span>
        </button>
      </div>

      {/* Matriz tabular-nums de los 35 temas */}
      <section className="overflow-hidden rounded-lg border border-edge bg-surface">
        {/* Cabecera de columnas en escritorio */}
        <div className="hidden grid-cols-[minmax(0,1fr)_7.5rem_4.25rem_4.25rem_3.75rem_5.5rem] items-center gap-3 border-b border-edge bg-subtle px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted md:grid">
          <span>Tema</span>
          <span>Dominio</span>
          <span className="text-right">CAM</span>
          <span className="text-right">Tiempo</span>
          <span className="text-right">Ofic.</span>
          <span className="text-right">Acción</span>
        </div>

        <div className="divide-y divide-edge">
          {sortMode === 'orden' && bloqueFilter === 'todos'
            ? LEARNING_BLOQUE_ORDER.map((bloque) => {
                const groupTemas = visibleTemas.filter(
                  (t) => t.bloque === bloque
                );
                if (groupTemas.length === 0) return null;
                return (
                  <div key={bloque} className="divide-y divide-edge">
                    <div className="bg-subtle/70 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      {LEARNING_BLOQUE_LABELS[bloque].codigo} ·{' '}
                      {LEARNING_BLOQUE_LABELS[bloque].titulo}
                    </div>
                    {groupTemas.map((tema) => (
                      <TemaMasteryRow
                        key={tema.temaId}
                        tema={tema}
                        expanded={expandedTemaId === tema.temaId}
                        starting={starting}
                        onToggleExpand={() =>
                          setExpandedTemaId((prev) =>
                            prev === tema.temaId ? null : tema.temaId
                          )
                        }
                        onAttackTarget={onAttackTarget}
                        onOpenInTemario={onOpenInTemario}
                      />
                    ))}
                  </div>
                );
              })
            : visibleTemas.map((tema) => (
                <TemaMasteryRow
                  key={tema.temaId}
                  tema={tema}
                  expanded={expandedTemaId === tema.temaId}
                  starting={starting}
                  onToggleExpand={() =>
                    setExpandedTemaId((prev) =>
                      prev === tema.temaId ? null : tema.temaId
                    )
                  }
                  onAttackTarget={onAttackTarget}
                  onOpenInTemario={onOpenInTemario}
                />
              ))}
        </div>
      </section>
    </div>
  );
}

interface TemaMasteryRowProps {
  tema: TemaMasteryMetrics;
  expanded: boolean;
  starting: boolean;
  onToggleExpand: () => void;
  onAttackTarget: (target: MasteryAttackTarget) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

function TemaMasteryRow({
  tema,
  expanded,
  starting,
  onToggleExpand,
  onAttackTarget,
  onOpenInTemario,
}: TemaMasteryRowProps) {
  const tone = getMasteryToneClasses(tema.masteryPct);
  const canAttack = tema.activeQuestions > 0;
  const epigrafesWithQuestions = useMemo(
    () =>
      tema.epigrafes
        .filter((e) => e.activeQuestions > 0)
        .sort((a, b) => b.roiScore - a.roiScore),
    [tema.epigrafes]
  );

  const handleQuickAttack = () => {
    if (!canAttack) return;
    if (tema.weakestEpigrafe && tema.weakestEpigrafe.activeQuestions >= 3) {
      onAttackTarget({
        temaId: tema.temaId,
        epigrafeId: tema.weakestEpigrafe.epigrafeId,
        codigoJerarquico: tema.weakestEpigrafe.codigoJerarquico,
        titulo: tema.weakestEpigrafe.titulo,
      });
      return;
    }
    onAttackTarget({
      temaId: tema.temaId,
      epigrafeId: null,
      titulo: tema.titulo,
    });
  };

  return (
    <div>
      {/* Fila principal responsive */}
      <div className="px-4 py-2.5 transition-colors hover:bg-subtle/50">
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1fr)_7.5rem_4.25rem_4.25rem_3.75rem_5.5rem] md:items-center md:gap-3">
          {/* Identificador y título */}
          <div className="flex min-w-0 items-start gap-2">
            <button
              type="button"
              onClick={onToggleExpand}
              disabled={epigrafesWithQuestions.length === 0}
              aria-expanded={expanded}
              aria-label={`Desglosar epígrafes del tema ${formatTemaCode(tema.temaId)}`}
              className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted transition-colors hover:bg-subtle hover:text-ink disabled:opacity-30"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="shrink-0 font-mono text-xs font-semibold text-ink-muted tabular-nums">
                  {formatTemaCode(tema.temaId)}
                </span>
                <span className="truncate text-sm font-medium text-ink">
                  {tema.titulo}
                </span>
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
                {tema.highConfidenceErrors > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono font-medium text-[#B91C1C] tabular-nums dark:text-[#FCA5A5]">
                    <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                    {tema.highConfidenceErrors} alta conf.
                  </span>
                )}
                {tema.weakestEpigrafe && (
                  <span className="truncate font-mono tabular-nums">
                    Débil: {tema.weakestEpigrafe.codigoJerarquico}
                  </span>
                )}
                <span className="font-mono tabular-nums">
                  {tema.activeQuestions} preg.
                </span>
              </div>
            </div>
          </div>

          {/* Barra de dominio % */}
          <div className="flex items-center gap-2 pl-7 md:pl-0">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
              <div
                className={`h-full rounded-full ${tone.bar}`}
                style={{
                  width: `${tema.masteryPct !== null ? Math.max(4, tema.masteryPct) : 0}%`,
                }}
              />
            </div>
            <span
              className={`w-9 shrink-0 text-right font-mono text-xs font-semibold tabular-nums ${tone.text}`}
            >
              {tema.masteryPct !== null ? `${tema.masteryPct}%` : '—'}
            </span>
          </div>

          {/* Métricas en móvil (inline) / escritorio (columnas) */}
          <div className="flex items-center justify-between gap-2 pl-7 md:contents md:pl-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums md:contents">
              <span className="text-ink-secondary md:text-right">
                <span className="text-ink-muted md:hidden">CAM </span>
                {formatNotaCamEs(tema.notaCamMedia)}
              </span>

              <span className="text-ink-secondary md:text-right">
                <span className="text-ink-muted md:hidden">T </span>
                {formatAvgSeconds(tema.avgTimeMs)}
              </span>

              <span
                className={`md:text-right ${
                  tema.officialQuestions > 0
                    ? 'font-medium text-ink'
                    : 'text-ink-muted'
                }`}
                title={`${tema.officialQuestions} preguntas de examen oficial`}
              >
                <span className="text-ink-muted md:hidden">Of. </span>
                {tema.officialQuestions}
              </span>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!canAttack || starting}
                onClick={handleQuickAttack}
                title={
                  canAttack
                    ? tema.weakestEpigrafe &&
                      tema.weakestEpigrafe.activeQuestions >= 3
                      ? `Atacar epígrafe más débil (${tema.weakestEpigrafe.codigoJerarquico})`
                      : `Hacer test del Tema ${formatTemaCode(tema.temaId)}`
                    : 'Sin preguntas activas en este tema'
                }
                className={`inline-flex min-h-9 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40 ${
                  canAttack
                    ? 'border-edge bg-surface text-ink hover:border-edge-strong hover:bg-subtle'
                    : 'border-edge bg-canvas text-ink-muted'
                }`}
              >
                <Play
                  className="h-3 w-3 text-accent dark:text-red-400"
                  strokeWidth={1.75}
                />
                <span>Atacar</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Desglose expandible por epígrafe (sin tarjetas anidadas con borde) */}
      {expanded && epigrafesWithQuestions.length > 0 && (
        <div className="divide-y divide-edge border-t border-edge bg-canvas/80 pl-7 pr-4">
          <div className="flex items-center justify-between py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <span>Epígrafes por prioridad ROI</span>
            <button
              type="button"
              disabled={starting}
              onClick={() =>
                onAttackTarget({
                  temaId: tema.temaId,
                  epigrafeId: null,
                  titulo: tema.titulo,
                })
              }
              className="font-medium normal-case text-accent hover:underline dark:text-red-400"
            >
              Test tema completo ({tema.activeQuestions})
            </button>
          </div>

          {epigrafesWithQuestions.map((ep) => {
            const epTone = getMasteryToneClasses(ep.masteryPct);
            return (
              <div
                key={ep.epigrafeId}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="shrink-0 font-mono text-xs font-semibold text-ink-muted tabular-nums">
                      {ep.codigoJerarquico}
                    </span>
                    <span className="truncate text-xs font-medium text-ink">
                      {ep.titulo}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-muted tabular-nums">
                    <span className={`font-semibold ${epTone.text}`}>
                      {ep.masteryPct !== null
                        ? `${ep.masteryPct}%`
                        : 'Sin evaluar'}
                    </span>
                    <span>· ROI {ep.roiScore}</span>
                    <span>· {ep.officialQuestions} of.</span>
                    <span>· {ep.activeQuestions} preg.</span>
                    {ep.highConfidenceErrors > 0 && (
                      <span className="font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                        · {ep.highConfidenceErrors} alta conf.
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onOpenInTemario && (
                    <button
                      type="button"
                      onClick={() => onOpenInTemario(ep.temaId, ep.epigrafeId)}
                      title="Abrir epígrafe en Temario"
                      className="inline-flex min-h-8 items-center gap-1 rounded-md border border-edge bg-surface px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
                    >
                      <BookOpen className="h-3 w-3" strokeWidth={1.75} />
                      <span>Leer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={starting}
                    onClick={() =>
                      onAttackTarget({
                        temaId: ep.temaId,
                        epigrafeId: ep.epigrafeId,
                        codigoJerarquico: ep.codigoJerarquico,
                        titulo: ep.titulo,
                      })
                    }
                    className="inline-flex min-h-8 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle disabled:opacity-40"
                  >
                    <Play
                      className="h-3 w-3 text-accent dark:text-red-400"
                      strokeWidth={1.75}
                    />
                    <span>Test</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
