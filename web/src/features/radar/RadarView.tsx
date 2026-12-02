import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Radio,
  RefreshCw,
  Rss,
  Search,
  X,
} from 'lucide-react';
import type {
  RadarFuente,
  RadarItemStatus,
} from '../../lib/database.types';
import {
  fetchRadarWorkspaceData,
  updateRadarItemStatus,
} from './api';
import { RadarItemRow } from './RadarItemRow';
import { SourcesManager } from './SourcesManager';
import {
  RADAR_CATEGORIAS,
  RADAR_CATEGORIA_META,
  compareRadarFuentes,
  compareRadarItemsByDateDesc,
  formatTemaCode,
  isOfficialRadarItem,
  isUnreadStatus,
  type RadarCategoriaFilter,
  type RadarReadFilter,
  type RadarSubTab,
  type RadarWorkspaceData,
} from './types';

interface RadarViewProps {
  isActive?: boolean;
  onUnreadOfficialCountChange?: (count: number) => void;
}

export function RadarView({
  isActive = true,
  onUnreadOfficialCountChange,
}: RadarViewProps) {
  const [workspaceState, setWorkspaceState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; data: RadarWorkspaceData }
  >({ status: 'loading' });

  const [subTab, setSubTab] = useState<RadarSubTab>('feed');
  const [readFilter, setReadFilter] = useState<RadarReadFilter>('todos');
  const [categoriaFilter, setCategoriaFilter] =
    useState<RadarCategoriaFilter>('todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const [updatingItemIds, setUpdatingItemIds] = useState<Set<string>>(
    () => new Set()
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setWorkspaceState((prev) =>
        prev.status === 'ready' ? prev : { status: 'loading' }
      );
    }

    try {
      const data = await fetchRadarWorkspaceData();
      setWorkspaceState({ status: 'ready', data });
    } catch (err) {
      setWorkspaceState((prev) => {
        if (silent && prev.status === 'ready') return prev;
        return {
          status: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el Radar desde Supabase.',
        };
      });
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  // Refresco silencioso al volver a activar la pestaña
  useEffect(() => {
    if (isActive && workspaceState.status === 'ready') {
      void loadWorkspace(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  const metrics = useMemo(() => {
    if (workspaceState.status !== 'ready') {
      return {
        totalItems: 0,
        unreadTotal: 0,
        unreadOfficial: 0,
        activeFuentes: 0,
        totalFuentes: 0,
      };
    }

    let unreadTotal = 0;
    let unreadOfficial = 0;
    for (const entry of workspaceState.data.items) {
      if (isUnreadStatus(entry.item.status)) {
        unreadTotal += 1;
        if (entry.isOfficial) {
          unreadOfficial += 1;
        }
      }
    }

    const activeFuentes = workspaceState.data.fuentes.filter((f) =>
      Boolean(f.activo)
    ).length;

    return {
      totalItems: workspaceState.data.items.length,
      unreadTotal,
      unreadOfficial,
      activeFuentes,
      totalFuentes: workspaceState.data.fuentes.length,
    };
  }, [workspaceState]);

  // Sincronizar badge de alertas oficiales sin leer en App.tsx
  useEffect(() => {
    if (workspaceState.status === 'ready' && onUnreadOfficialCountChange) {
      onUnreadOfficialCountChange(metrics.unreadOfficial);
    }
  }, [workspaceState.status, metrics.unreadOfficial, onUnreadOfficialCountChange]);

  // Conteos por categoría teniendo en cuenta el filtro de lectura actual
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (workspaceState.status !== 'ready') return counts;

    for (const entry of workspaceState.data.items) {
      if (readFilter === 'sin_leer' && !isUnreadStatus(entry.item.status)) {
        continue;
      }
      const key = entry.item.categoria;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [workspaceState, readFilter]);

  const filteredItems = useMemo(() => {
    if (workspaceState.status !== 'ready') return [];
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return workspaceState.data.items.filter((entry) => {
      if (readFilter === 'sin_leer' && !isUnreadStatus(entry.item.status)) {
        return false;
      }
      if (
        categoriaFilter !== 'todas' &&
        entry.item.categoria !== categoriaFilter
      ) {
        return false;
      }
      if (normalizedQuery) {
        const haystack = [
          entry.item.titulo,
          entry.item.resumen_md,
          entry.fuente?.nombre ?? '',
          entry.tema ? `${formatTemaCode(entry.tema.id)} ${entry.tema.titulo}` : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) {
          return false;
        }
      }
      return true;
    });
  }, [workspaceState, readFilter, categoriaFilter, searchQuery]);

  const handleChangeItemStatus = useCallback(
    async (itemId: string, nextStatus: RadarItemStatus) => {
      setActionError(null);
      setUpdatingItemIds((prev) => {
        const next = new Set(prev);
        next.add(itemId);
        return next;
      });

      try {
        const updated = await updateRadarItemStatus(itemId, nextStatus);
        setWorkspaceState((prev) => {
          if (prev.status !== 'ready') return prev;
          return {
            status: 'ready',
            data: {
              ...prev.data,
              items: prev.data.items
                .map((entry) =>
                  entry.item.id === updated.id
                    ? { ...entry, item: updated }
                    : entry
                )
                .sort((a, b) => compareRadarItemsByDateDesc(a.item, b.item)),
            },
          };
        });
      } catch (err) {
        setActionError(
          err instanceof Error
            ? err.message
            : 'No se pudo actualizar el estado del aviso.'
        );
      } finally {
        setUpdatingItemIds((prev) => {
          const next = new Set(prev);
          next.delete(itemId);
          return next;
        });
      }
    },
    []
  );

  const handleFuenteUpdated = useCallback((updated: RadarFuente) => {
    setWorkspaceState((prev) => {
      if (prev.status !== 'ready') return prev;
      const nextFuentes = prev.data.fuentes
        .map((f) => (f.id === updated.id ? updated : f))
        .sort(compareRadarFuentes);
      const nextItems = prev.data.items.map((entry) => {
        if (entry.item.fuente_id !== updated.id) return entry;
        return {
          ...entry,
          fuente: updated,
          isOfficial: isOfficialRadarItem(entry.item, updated),
        };
      });
      return {
        status: 'ready',
        data: {
          ...prev.data,
          fuentes: nextFuentes,
          items: nextItems,
        },
      };
    });
  }, []);

  const handleFuenteCreated = useCallback((created: RadarFuente) => {
    setWorkspaceState((prev) => {
      if (prev.status !== 'ready') return prev;
      return {
        status: 'ready',
        data: {
          ...prev.data,
          fuentes: [...prev.data.fuentes, created].sort(compareRadarFuentes),
        },
      };
    });
  }, []);

  const hasActiveFilters =
    readFilter !== 'todos' ||
    categoriaFilter !== 'todas' ||
    searchQuery.trim().length > 0;

  const clearFilters = () => {
    setReadFilter('todos');
    setCategoriaFilter('todas');
    setSearchQuery('');
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      {/* Cabecera */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            Radar
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Monitorización oficial de Sede CAM, ASEM 112 y BOCM junto a resúmenes
            de academias y YouTube.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadWorkspace(true)}
          disabled={refreshing}
          aria-label="Actualizar Radar"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            strokeWidth={1.75}
          />
          <span className="hidden sm:inline">Actualizar</span>
        </button>
      </header>

      {workspaceState.status === 'loading' && (
        <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
          <Loader2
            className="h-4 w-4 animate-spin text-accent"
            strokeWidth={1.75}
          />
          <span>Cargando avisos del Radar...</span>
        </div>
      )}

      {workspaceState.status === 'error' && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              strokeWidth={1.75}
            />
            <span>{workspaceState.message}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadWorkspace(false)}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Reintentar</span>
          </button>
        </div>
      )}

      {workspaceState.status === 'ready' && (
        <>
          {/* Resumen numérico compacto */}
          <section
            aria-label="Resumen del Radar"
            className="grid grid-cols-3 divide-x divide-edge rounded-lg border border-edge bg-surface"
          >
            <div className="px-3 py-3 sm:px-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Oficial sin leer
              </p>
              <p
                className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                  metrics.unreadOfficial > 0
                    ? 'text-accent dark:text-red-400'
                    : 'text-ink'
                }`}
              >
                {metrics.unreadOfficial}
              </p>
            </div>

            <div className="px-3 py-3 sm:px-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Sin leer
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">
                {metrics.unreadTotal}
              </p>
            </div>

            <div className="px-3 py-3 sm:px-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Fuentes activas
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">
                {metrics.activeFuentes}/{metrics.totalFuentes}
              </p>
            </div>
          </section>

          {/* Sub-navegación: Bandeja / Fuentes monitorizadas */}
          <nav
            aria-label="Secciones del Radar"
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-edge bg-subtle p-1"
          >
            <button
              type="button"
              onClick={() => setSubTab('feed')}
              aria-current={subTab === 'feed' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                subTab === 'feed'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Radio className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Bandeja</span>
              <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                {metrics.totalItems}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('fuentes')}
              aria-current={subTab === 'fuentes' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                subTab === 'fuentes'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Rss className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Fuentes monitorizadas</span>
              <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums sm:inline">
                {metrics.activeFuentes}/{metrics.totalFuentes}
              </span>
            </button>
          </nav>

          {subTab === 'feed' && (
            <section className="space-y-3.5">
              {/* Filtros compactos + buscador rápido */}
              <div className="space-y-2.5 rounded-lg border border-edge bg-surface p-3 sm:p-3.5">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  {/* Estado de lectura: Todos / Sin leer */}
                  <div
                    role="group"
                    aria-label="Filtrar por estado de lectura"
                    className="inline-flex shrink-0 rounded-md bg-subtle p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => setReadFilter('todos')}
                      aria-pressed={readFilter === 'todos'}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
                        readFilter === 'todos'
                          ? 'bg-surface text-ink'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      <span>Todos</span>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {metrics.totalItems}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReadFilter('sin_leer')}
                      aria-pressed={readFilter === 'sin_leer'}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
                        readFilter === 'sin_leer'
                          ? 'bg-surface text-ink'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      <span>Sin leer</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          metrics.unreadTotal > 0
                            ? 'text-accent dark:text-red-400'
                            : 'text-ink-muted'
                        }`}
                      >
                        {metrics.unreadTotal}
                      </span>
                    </button>
                  </div>

                  {/* Buscador rápido */}
                  <div className="relative min-w-0 flex-1">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      strokeWidth={1.75}
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar por título, fuente, resumen o tema..."
                      aria-label="Buscar avisos en el Radar"
                      className="min-h-11 w-full rounded-md border border-edge bg-canvas py-2 pr-9 pl-9 text-base text-ink placeholder:text-ink-muted focus:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:min-h-10 sm:text-sm"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Limpiar búsqueda"
                        className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Filtros por categoría (valores exactos de RadarItemCategoria) */}
                <div
                  role="group"
                  aria-label="Filtrar por categoría"
                  className="flex flex-wrap items-center gap-1.5 border-t border-edge pt-2.5"
                >
                  <button
                    type="button"
                    onClick={() => setCategoriaFilter('todas')}
                    aria-pressed={categoriaFilter === 'todas'}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                      categoriaFilter === 'todas'
                        ? 'border-edge-strong bg-subtle text-ink'
                        : 'border-transparent bg-canvas text-ink-secondary hover:border-edge hover:text-ink'
                    }`}
                  >
                    <span>Todas</span>
                  </button>

                  {RADAR_CATEGORIAS.map((cat) => {
                    const active = categoriaFilter === cat;
                    const count = categoryCounts.get(cat) ?? 0;
                    const meta = RADAR_CATEGORIA_META[cat];

                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoriaFilter(cat)}
                        aria-pressed={active}
                        title={meta.label}
                        className={`inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-edge-strong bg-subtle text-ink'
                            : 'border-transparent bg-canvas text-ink-secondary hover:border-edge hover:text-ink'
                        }`}
                      >
                        <span>{meta.shortLabel}</span>
                        {count > 0 && (
                          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Error de mutación inline */}
              {actionError && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
                >
                  <span className="inline-flex items-center gap-2">
                    <AlertCircle
                      className="h-4 w-4 shrink-0"
                      strokeWidth={1.75}
                    />
                    <span>{actionError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    aria-label="Cerrar error"
                    className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              )}

              {/* Leyenda discreta + contador de resultados */}
              {metrics.totalItems > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-ink-muted">
                  <span className="font-mono tabular-nums">
                    {filteredItems.length} de {metrics.totalItems}{' '}
                    {metrics.totalItems === 1 ? 'aviso' : 'avisos'}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-1 rounded-full bg-accent" />
                      <span>Oficial (CAM / ASEM / BOCM)</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-1 rounded-full bg-[#D97706] dark:bg-[#B45309]" />
                      <span>Academias / YouTube</span>
                    </span>
                  </div>
                </div>
              )}

              {/* Lista del Feed o Estados Vacíos */}
              {metrics.totalItems === 0 ? (
                <div className="rounded-lg border border-edge bg-surface px-5 py-12 text-center">
                  <Radio
                    className="mx-auto h-6 w-6 text-ink-muted"
                    strokeWidth={1.75}
                  />
                  <h2 className="mt-3 text-sm font-semibold text-ink">
                    Sin avisos en el Radar todavía
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-ink-secondary">
                    Las alertas oficiales de Sede CAM, ASEM 112 y BOCM junto a
                    los resúmenes de academias aparecerán aquí automáticamente
                    cuando se ejecute el cron diario de GitHub Actions.
                  </p>
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setSubTab('fuentes')}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-surface px-4 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                    >
                      <Rss className="h-4 w-4 text-ink-muted" strokeWidth={1.75} />
                      <span>Ver fuentes monitorizadas</span>
                    </button>
                  </div>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="rounded-lg border border-edge bg-surface px-5 py-10 text-center">
                  <p className="text-sm font-semibold text-ink">
                    No hay avisos que coincidan con estos filtros
                  </p>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Prueba a cambiar la categoría, el estado de lectura o el
                    término de búsqueda.
                  </p>
                  {hasActiveFilters && (
                    <div className="mt-4 flex justify-center">
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Limpiar filtros</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-edge bg-surface divide-y divide-edge">
                  {filteredItems.map((entry) => (
                    <RadarItemRow
                      key={entry.item.id}
                      entry={entry}
                      busy={updatingItemIds.has(entry.item.id)}
                      onChangeStatus={(itemId, nextStatus) => {
                        void handleChangeItemStatus(itemId, nextStatus);
                      }}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {subTab === 'fuentes' && (
            <SourcesManager
              fuentes={workspaceState.data.fuentes}
              onFuenteUpdated={handleFuenteUpdated}
              onFuenteCreated={handleFuenteCreated}
            />
          )}
        </>
      )}
    </div>
  );
}
