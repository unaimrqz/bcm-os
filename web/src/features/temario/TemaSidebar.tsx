import { useEffect, useMemo, useRef } from 'react';
import { CornerDownRight, Search, X } from 'lucide-react';
import type { Tema, TemaBloque } from '../../lib/database.types';
import {
  getMasteryToneClasses,
  type TemaMasteryMetrics,
} from '../../lib/learningEngine';
import {
  BLOQUE_META,
  BLOQUE_ORDER,
  formatTemaNumber,
  normalizeSearchText,
} from './constants';
import type { BloqueFilter, EpigrafeIndexItem, TemaSearchResult } from './types';

interface TemaSidebarProps {
  temas: Tema[];
  epigrafeIndex: EpigrafeIndexItem[];
  epigrafesCountByTema: Record<number, number>;
  temaMasteryById?: Record<number, TemaMasteryMetrics>;
  selectedTemaId: number | null;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  bloqueFilter: BloqueFilter;
  onBloqueFilterChange: (bloque: BloqueFilter) => void;
  onSelectTema: (temaId: number, epigrafeId?: string) => void;
  autoFocusSearch?: boolean;
}

const MAX_VISIBLE_MATCHED_EPIGRAFES = 6;

export function TemaSidebar({
  temas,
  epigrafeIndex,
  epigrafesCountByTema,
  temaMasteryById,
  selectedTemaId,
  searchQuery,
  onSearchChange,
  bloqueFilter,
  onBloqueFilterChange,
  onSelectTema,
  autoFocusSearch = false,
}: TemaSidebarProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocusSearch) {
      searchInputRef.current?.focus();
    }
  }, [autoFocusSearch]);

  const epigrafesByTema = useMemo(() => {
    const map = new Map<number, EpigrafeIndexItem[]>();
    for (const ep of epigrafeIndex) {
      const list = map.get(ep.tema_id);
      if (list) {
        list.push(ep);
      } else {
        map.set(ep.tema_id, [ep]);
      }
    }
    return map;
  }, [epigrafeIndex]);

  const normalizedQuery = useMemo(
    () => normalizeSearchText(searchQuery),
    [searchQuery]
  );

  const groupedResults = useMemo(() => {
    const groups: Record<TemaBloque, TemaSearchResult[]> = {
      legislacion: [],
      tecnico: [],
      operativo: [],
    };

    for (const tema of temas) {
      if (bloqueFilter !== 'todos' && tema.bloque !== bloqueFilter) continue;

      const temaEpigrafes = epigrafesByTema.get(tema.id) ?? [];

      if (!normalizedQuery) {
        groups[tema.bloque].push({ tema, matchedEpigrafes: [] });
        continue;
      }

      const paddedId = formatTemaNumber(tema.id);
      const searchableTema = normalizeSearchText(
        `tema ${tema.id} tema ${paddedId} t${paddedId} ${tema.titulo}`
      );
      const titleMatches = searchableTema.includes(normalizedQuery);

      const matchedEpigrafes = temaEpigrafes.filter((ep) => {
        const searchableEp = normalizeSearchText(
          `${ep.codigo_jerarquico} ${ep.titulo}`
        );
        return searchableEp.includes(normalizedQuery);
      });

      if (titleMatches || matchedEpigrafes.length > 0) {
        groups[tema.bloque].push({ tema, matchedEpigrafes });
      }
    }

    return groups;
  }, [temas, bloqueFilter, epigrafesByTema, normalizedQuery]);

  const totalMatches =
    groupedResults.legislacion.length +
    groupedResults.tecnico.length +
    groupedResults.operativo.length;

  const visibleBloques = useMemo(
    () =>
      BLOQUE_ORDER.filter((bloque) => groupedResults[bloque].length > 0),
    [groupedResults]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2.5 border-b border-edge p-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.75}
          />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar tema o epígrafe..."
            aria-label="Buscar por título de tema o epígrafe"
            className="min-h-11 w-full rounded-md border border-edge bg-canvas py-2 pr-9 pl-9 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 sm:text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Limpiar búsqueda"
              className="absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Filtrar por bloque"
          className="grid grid-cols-4 gap-1"
        >
          {(
            [
              { key: 'todos', label: 'Todos' },
              { key: 'legislacion', label: 'Leg.' },
              { key: 'tecnico', label: 'Téc.' },
              { key: 'operativo', label: 'Op.' },
            ] as const
          ).map((item) => {
            const active = bloqueFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onBloqueFilterChange(item.key)}
                className={`min-h-9 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'bg-ink text-canvas'
                    : 'bg-subtle text-ink-secondary hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <nav
        aria-label="Temas del temario oficial"
        className="min-h-0 flex-1 overflow-y-auto px-2 py-3"
      >
        {totalMatches === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-sm font-medium text-ink">Sin resultados</p>
            <p className="mt-1 text-xs text-ink-muted">
              No se encontraron temas ni epígrafes para &ldquo;{searchQuery}
              &rdquo;.
            </p>
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                onBloqueFilterChange('todos');
              }}
              className="mt-3 inline-flex min-h-10 items-center justify-center rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
            >
              Mostrar todos los temas
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {visibleBloques.map((bloque) => {
              const items = groupedResults[bloque];
              const meta = BLOQUE_META[bloque];

              return (
                <section key={bloque} aria-label={meta.titulo}>
                  <div className="mb-1.5 flex items-center justify-between px-2.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      {meta.codigo} · {meta.titulo}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {items.length}
                    </span>
                  </div>

                  <ol className="space-y-0.5">
                    {items.map(({ tema, matchedEpigrafes }) => {
                      const isSelected = tema.id === selectedTemaId;
                      const epCount = epigrafesCountByTema[tema.id] ?? 0;
                      const temaMastery = temaMasteryById?.[tema.id] ?? null;
                      const masteryPct = temaMastery?.masteryPct ?? null;
                      const masteryTone = getMasteryToneClasses(masteryPct);
                      const visibleMatches = matchedEpigrafes.slice(
                        0,
                        MAX_VISIBLE_MATCHED_EPIGRAFES
                      );
                      const hiddenMatchesCount =
                        matchedEpigrafes.length - visibleMatches.length;

                      return (
                        <li key={tema.id}>
                          <button
                            type="button"
                            onClick={() => onSelectTema(tema.id)}
                            aria-current={isSelected ? 'page' : undefined}
                            className={`flex min-h-11 w-full items-start gap-2.5 rounded-md border-l-2 px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                              isSelected
                                ? 'border-l-accent bg-subtle text-ink'
                                : 'border-l-transparent text-ink-secondary hover:bg-subtle/70 hover:text-ink'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-5 shrink-0 font-mono text-xs tabular-nums ${
                                isSelected
                                  ? 'font-semibold text-accent dark:text-red-400'
                                  : 'text-ink-muted'
                              }`}
                            >
                              {formatTemaNumber(tema.id)}
                            </span>

                            <span
                              className={`min-w-0 flex-1 text-[13px] leading-snug ${
                                isSelected ? 'font-medium text-ink' : ''
                              }`}
                            >
                              {tema.titulo}
                            </span>

                            <span className="mt-0.5 flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                              {masteryPct !== null ? (
                                <span
                                  title={`Dominio estimado: ${masteryPct}%`}
                                  className={`rounded px-1 py-0.5 text-[10px] font-semibold leading-none ${masteryTone.badge}`}
                                >
                                  {masteryPct}%
                                </span>
                              ) : epCount > 0 ? (
                                <span
                                  title={`${epCount} epígrafes cargados`}
                                  className="text-ink-muted"
                                >
                                  {epCount}
                                </span>
                              ) : null}
                            </span>
                          </button>

                          {visibleMatches.length > 0 && (
                            <ul className="mt-0.5 mb-1.5 ml-5 space-y-0.5 border-l border-edge pl-2">
                              {visibleMatches.map((ep) => (
                                <li key={ep.id}>
                                  <button
                                    type="button"
                                    onClick={() => onSelectTema(tema.id, ep.id)}
                                    className="flex min-h-9 w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                  >
                                    <CornerDownRight
                                      className="mt-0.5 h-3 w-3 shrink-0 text-ink-muted"
                                      strokeWidth={1.75}
                                    />
                                    <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                                      {ep.codigo_jerarquico}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">
                                      {ep.titulo}
                                    </span>
                                  </button>
                                </li>
                              ))}
                              {hiddenMatchesCount > 0 && (
                                <li className="px-2 py-1 font-mono text-[11px] text-ink-muted tabular-nums">
                                  +{hiddenMatchesCount} epígrafes más
                                </li>
                              )}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </section>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );
}
