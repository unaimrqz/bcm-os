import {
  Activity,
  ChevronRight,
  Clock,
  Filter,
  Layers,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import {
  formatPercentEs,
  RETENTION_OPTIONS,
} from '../../lib/fsrs';
import {
  formatTemaNumber,
  type FsrsFilterScope,
  type RetentionOverviewStats,
} from './types';

interface RetentionOverviewProps {
  stats: RetentionOverviewStats;
  scope: FsrsFilterScope;
  requestRetention: number;
  onChangeRetention: (next: number) => void;
  onSelectScope: (scope: FsrsFilterScope) => void;
  onStartReviewWithScope: (scope: FsrsFilterScope) => void;
}

function getRetentionColorClass(r: number | null): string {
  if (r === null) return 'text-ink-muted';
  if (r >= 0.88) return 'text-[#15803D] dark:text-[#86EFAC]';
  if (r >= 0.78) return 'text-[#92400E] dark:text-[#FCD34D]';
  return 'text-[#B91C1C] dark:text-[#FCA5A5]';
}

export function RetentionOverview({
  stats,
  scope,
  requestRetention,
  onChangeRetention,
  onSelectScope,
  onStartReviewWithScope,
}: RetentionOverviewProps) {
  const selectValue =
    scope.kind === 'all'
      ? 'all'
      : scope.kind === 'bloque'
        ? `bloque:${scope.bloque}`
        : scope.kind === 'tema'
          ? `tema:${scope.temaId}`
          : 'sin_asignar';

  const handleSelectChange = (raw: string) => {
    if (raw === 'all') {
      onSelectScope({ kind: 'all' });
    } else if (raw === 'sin_asignar') {
      onSelectScope({ kind: 'sin_asignar' });
    } else if (raw.startsWith('bloque:')) {
      const bloque = raw.replace('bloque:', '') as
        | 'legislacion'
        | 'tecnico'
        | 'operativo';
      onSelectScope({ kind: 'bloque', bloque });
    } else if (raw.startsWith('tema:')) {
      const temaId = Number.parseInt(raw.replace('tema:', ''), 10);
      if (Number.isFinite(temaId)) {
        onSelectScope({ kind: 'tema', temaId });
      }
    }
  };

  return (
    <section
      aria-label="Panel de retención y dominio FSRS"
      className="rounded-lg border border-edge bg-surface divide-y divide-edge"
    >
      {/* Cabecera compacta + retención objetivo */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
        <div className="flex items-center gap-2">
          <Activity
            className="h-4 w-4 text-accent dark:text-red-400"
            strokeWidth={1.75}
          />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Retención y cola diaria
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">Objetivo R:</span>
          </span>
          <div
            role="group"
            aria-label="Retención objetivo FSRS"
            className="inline-flex rounded-md border border-edge bg-canvas p-0.5"
          >
            {RETENTION_OPTIONS.map((opt) => {
              const active = Math.abs(requestRetention - opt) < 0.005;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onChangeRetention(opt)}
                  aria-pressed={active}
                  className={`min-h-8 rounded px-2 font-mono text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? 'bg-surface text-ink'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {Math.round(opt * 100)}%
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4 KPIs en tabular-nums */}
      <dl className="grid grid-cols-2 divide-y divide-edge sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
        <div className="p-3.5 sm:p-4">
          <dt className="text-[11px] font-medium text-ink-muted">
            Pendientes hoy
          </dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                stats.pendingToday > 0
                  ? 'text-accent dark:text-red-400'
                  : 'text-ink'
              }`}
            >
              {stats.pendingToday}
            </span>
            {stats.overdueCount > 0 && (
              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                {stats.overdueCount} venc.
              </span>
            )}
          </dd>
        </div>

        <div className="border-l border-edge p-3.5 sm:border-l-0 sm:p-4">
          <dt className="text-[11px] font-medium text-ink-muted">Nuevas</dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {stats.newCount}
            </span>
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              de {stats.totalCards}
            </span>
          </dd>
        </div>

        <div className="p-3.5 sm:p-4">
          <dt className="text-[11px] font-medium text-ink-muted">
            Repasadas hoy
          </dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-[#15803D] tabular-nums dark:text-[#86EFAC]">
              {stats.reviewedToday}
            </span>
          </dd>
        </div>

        <div className="border-l border-edge p-3.5 sm:border-l-0 sm:p-4">
          <dt className="text-[11px] font-medium text-ink-muted">
            Retención media (R)
          </dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${getRetentionColorClass(
                stats.avgRetrievability
              )}`}
            >
              {stats.avgRetrievability !== null
                ? formatPercentEs(stats.avgRetrievability, 1)
                : '—'}
            </span>
            {stats.avgStabilityDays !== null && (
              <span className="hidden font-mono text-[11px] text-ink-muted tabular-nums sm:inline">
                S {stats.avgStabilityDays.toFixed(1).replace('.', ',')}d
              </span>
            )}
          </dd>
        </div>
      </dl>

      {/* Resumen compacto por bloque */}
      <div className="grid grid-cols-1 divide-y divide-edge sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
        {stats.byBloque.map((row) => {
          const isSelected =
            scope.kind === 'bloque' && scope.bloque === row.bloque;

          return (
            <div
              key={row.bloque}
              className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                isSelected ? 'bg-subtle' : 'bg-surface'
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  onSelectScope(
                    isSelected
                      ? { kind: 'all' }
                      : { kind: 'bloque', bloque: row.bloque }
                  )
                }
                className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[11px] font-semibold text-ink-muted">
                    {row.codigo}
                  </span>
                  {row.avgRetrievability !== null && (
                    <span
                      className={`font-mono text-[11px] font-medium tabular-nums ${getRetentionColorClass(
                        row.avgRetrievability
                      )}`}
                    >
                      · R {Math.round(row.avgRetrievability * 100)}%
                    </span>
                  )}
                </div>
                <div className="truncate text-sm font-medium text-ink">
                  {row.titulo}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                  <span
                    className={
                      row.overdue > 0
                        ? 'font-semibold text-[#B91C1C] dark:text-[#FCA5A5]'
                        : 'text-ink-muted'
                    }
                  >
                    {row.overdue} venc.
                  </span>
                  <span className="text-ink-muted">·</span>
                  <span className="text-ink-secondary">
                    {row.newCount} nuevas
                  </span>
                  <span className="text-ink-muted">·</span>
                  <span className="text-ink-muted">{row.total} tot.</span>
                </div>
              </button>

              <button
                type="button"
                disabled={row.pending === 0}
                onClick={() =>
                  onStartReviewWithScope({ kind: 'bloque', bloque: row.bloque })
                }
                aria-label={`Repasar ${row.titulo} (${row.pending} pendientes)`}
                className={`inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40 ${
                  row.pending > 0
                    ? 'border-edge bg-surface text-ink hover:border-edge-strong hover:bg-subtle'
                    : 'border-edge bg-canvas text-ink-muted'
                }`}
              >
                <Play className="h-3 w-3" strokeWidth={1.75} />
                <span className="font-mono tabular-nums">{row.pending}</span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Selector rápido por bloque o tema */}
      <div className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Filter
            className="h-4 w-4 shrink-0 text-ink-muted"
            strokeWidth={1.75}
          />
          <label htmlFor="fsrs-scope-select" className="sr-only">
            Filtrar cola de repaso por bloque o tema
          </label>
          <select
            id="fsrs-scope-select"
            value={selectValue}
            onChange={(e) => handleSelectChange(e.target.value)}
            className="min-h-11 w-full min-w-0 rounded-md border border-edge bg-canvas px-3 text-base text-ink transition-colors hover:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
          >
            <option value="all">
              Todos los bloques ({stats.pendingToday} pendientes ·{' '}
              {stats.totalCards} total)
            </option>
            <optgroup label="Por bloque">
              {stats.byBloque.map((b) => (
                <option key={b.bloque} value={`bloque:${b.bloque}`}>
                  {b.codigo} · {b.titulo} ({b.pending} pend. / {b.overdue}{' '}
                  venc.)
                </option>
              ))}
            </optgroup>
            {stats.byTema.length > 0 && (
              <optgroup label="Por tema">
                {stats.byTema.map((t) => (
                  <option key={t.tema.id} value={`tema:${t.tema.id}`}>
                    T{formatTemaNumber(t.tema.id)} · {t.tema.titulo} (
                    {t.pending} pend. / {t.total} tot.)
                  </option>
                ))}
              </optgroup>
            )}
            {stats.unassignedTotal > 0 && (
              <option value="sin_asignar">
                Flashcards libres sin epígrafe ({stats.unassignedPending} pend.
                / {stats.unassignedTotal} tot.)
              </option>
            )}
          </select>
        </div>

        {scope.kind !== 'all' && (
          <button
            type="button"
            onClick={() => onSelectScope({ kind: 'all' })}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Ver todo</span>
          </button>
        )}

        {stats.pendingToday > 0 && (
          <button
            type="button"
            onClick={() => onStartReviewWithScope(scope)}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-edge bg-subtle px-3.5 text-xs font-semibold text-ink transition-colors hover:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:hidden"
          >
            <Clock className="h-3.5 w-3.5 text-accent dark:text-red-400" strokeWidth={1.75} />
            <span>Ir al repaso</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        )}
      </div>
    </section>
  );
}
