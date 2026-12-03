import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CornerDownRight,
  FileSearch,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { Tema, TemaBloque } from '../../lib/database.types';
import {
  getMasteryToneClasses,
  type TemaMasteryMetrics,
} from '../../lib/learningEngine';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import {
  buildIlikePattern,
  extractSearchSnippet,
  MIN_SEARCH_QUERY_LENGTH,
  splitTextBySearchTerm,
} from '../../lib/textSearch';
import {
  BLOQUE_META,
  BLOQUE_ORDER,
  formatTemaNumber,
  normalizeSearchText,
} from './constants';
import type {
  BloqueFilter,
  EpigrafeIndexItem,
  GlobalContentSearchResult,
  TemaSearchResult,
} from './types';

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
  onSelectTema: (
    temaId: number,
    epigrafeId?: string,
    highlightTerm?: string
  ) => void;
  autoFocusSearch?: boolean;
}

const MAX_VISIBLE_MATCHED_EPIGRAFES = 6;
const GLOBAL_SEARCH_DEBOUNCE_MS = 350;
const GLOBAL_SEARCH_LIMIT = 25;

type SidebarSearchMode = 'titulos' | 'contenido';

type ContentSearchState =
  | { status: 'idle' }
  | { status: 'loading'; query: string }
  | { status: 'error'; query: string; message: string }
  | {
      status: 'ready';
      query: string;
      results: GlobalContentSearchResult[];
    };

function HighlightedSnippet({
  snippet,
  query,
}: {
  snippet: string;
  query: string;
}) {
  const segments = useMemo(
    () => splitTextBySearchTerm(snippet, query),
    [snippet, query]
  );

  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === 'match' ? (
          <mark key={idx} data-search-match="true">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </>
  );
}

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
  const contentSearchSeqRef = useRef(0);

  const [searchMode, setSearchMode] = useState<SidebarSearchMode>('titulos');
  const [contentSearch, setContentSearch] = useState<ContentSearchState>({
    status: 'idle',
  });

  useEffect(() => {
    if (autoFocusSearch) {
      searchInputRef.current?.focus();
    }
  }, [autoFocusSearch]);

  const trimmedQuery = searchQuery.trim();
  const isSearchActive = trimmedQuery.length >= MIN_SEARCH_QUERY_LENGTH;

  // Volver a modo títulos al vaciar la búsqueda
  useEffect(() => {
    if (!isSearchActive) {
      setSearchMode('titulos');
      setContentSearch({ status: 'idle' });
    }
  }, [isSearchActive]);

  // Búsqueda global bajo demanda en Supabase (debounced 350ms, límite 25)
  useEffect(() => {
    if (!isSearchActive) return;

    if (!isSupabaseConfigured) {
      setContentSearch({
        status: 'error',
        query: trimmedQuery,
        message: 'Supabase no está configurado en el entorno.',
      });
      return;
    }

    const seq = ++contentSearchSeqRef.current;
    setContentSearch({ status: 'loading', query: trimmedQuery });

    const timer = window.setTimeout(async () => {
      const pattern = buildIlikePattern(trimmedQuery);
      const { data, error } = await supabase
        .from('epigrafes')
        .select(
          'id, tema_id, codigo_jerarquico, titulo, contenido_md, pagina_pdf'
        )
        .ilike('contenido_md', pattern)
        .order('tema_id', { ascending: true })
        .order('orden', { ascending: true })
        .limit(GLOBAL_SEARCH_LIMIT);

      if (seq !== contentSearchSeqRef.current) return;

      if (error) {
        setContentSearch({
          status: 'error',
          query: trimmedQuery,
          message: error.message,
        });
        return;
      }

      const results: GlobalContentSearchResult[] = (data ?? []).map((row) => ({
        id: row.id,
        tema_id: row.tema_id,
        codigo_jerarquico: row.codigo_jerarquico,
        titulo: row.titulo,
        pagina_pdf: row.pagina_pdf,
        snippet: extractSearchSnippet(row.contenido_md, trimmedQuery, 145),
      }));

      setContentSearch({
        status: 'ready',
        query: trimmedQuery,
        results,
      });
    }, GLOBAL_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isSearchActive, trimmedQuery]);

  const temasById = useMemo(() => {
    const map = new Map<number, Tema>();
    for (const tema of temas) {
      map.set(tema.id, tema);
    }
    return map;
  }, [temas]);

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

  const contentCount =
    contentSearch.status === 'ready' ? contentSearch.results.length : null;

  const renderContentSearchSection = (standalone: boolean) => {
    if (!isSearchActive) return null;

    return (
      <section
        aria-label="En el contenido de los 35 temas"
        className={standalone ? '' : 'border-t border-edge pt-4'}
      >
        <div className="mb-2 flex items-center justify-between gap-2 px-2.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <FileSearch className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>En el contenido (35 temas)</span>
          </span>

          {contentSearch.status === 'loading' && (
            <Loader2
              className="h-3.5 w-3.5 animate-spin text-accent"
              strokeWidth={1.75}
            />
          )}
          {contentSearch.status === 'ready' && (
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              {contentSearch.results.length >= GLOBAL_SEARCH_LIMIT
                ? `${GLOBAL_SEARCH_LIMIT} máx.`
                : contentSearch.results.length}
            </span>
          )}
        </div>

        {contentSearch.status === 'loading' && (
          <div className="flex items-center gap-2 px-2.5 py-4 text-xs text-ink-secondary">
            <Loader2
              className="h-3.5 w-3.5 animate-spin text-accent"
              strokeWidth={1.75}
            />
            <span>Buscando en los 35 temas...</span>
          </div>
        )}

        {contentSearch.status === 'error' && (
          <div
            role="alert"
            className="mx-1.5 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
          >
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              strokeWidth={1.75}
            />
            <span>{contentSearch.message}</span>
          </div>
        )}

        {contentSearch.status === 'ready' &&
          contentSearch.results.length === 0 && (
            <p className="px-2.5 py-4 text-xs text-ink-muted">
              Sin coincidencias en el texto completo para &ldquo;
              {contentSearch.query}&rdquo;.
            </p>
          )}

        {contentSearch.status === 'ready' &&
          contentSearch.results.length > 0 && (
            <ul className="space-y-1">
              {contentSearch.results.map((item) => {
                const temaTitle = temasById.get(item.tema_id)?.titulo;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() =>
                        onSelectTema(item.tema_id, item.id, contentSearch.query)
                      }
                      title={
                        temaTitle
                          ? `Tema ${formatTemaNumber(item.tema_id)} · ${temaTitle}`
                          : undefined
                      }
                      className="block w-full rounded-md border border-transparent px-2.5 py-2 text-left transition-colors hover:border-edge hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                          <span className="shrink-0 font-semibold text-accent dark:text-red-400">
                            T{formatTemaNumber(item.tema_id)}
                          </span>
                          <span className="shrink-0 text-ink-muted">
                            {item.codigo_jerarquico}
                          </span>
                        </div>
                        {item.pagina_pdf !== null && (
                          <span className="shrink-0 font-mono text-[10px] text-ink-muted tabular-nums">
                            p. {item.pagina_pdf}
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 truncate text-xs font-medium text-ink">
                        {item.titulo}
                      </p>

                      {item.snippet && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-secondary">
                          <HighlightedSnippet
                            snippet={item.snippet}
                            query={contentSearch.query}
                          />
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
      </section>
    );
  };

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
            placeholder="Buscar tema, epígrafe o texto..."
            aria-label="Buscar por título o contenido en los 35 temas"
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

        {isSearchActive ? (
          <div
            role="tablist"
            aria-label="Ámbito de búsqueda"
            className="grid grid-cols-2 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={searchMode === 'titulos'}
              onClick={() => setSearchMode('titulos')}
              className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                searchMode === 'titulos'
                  ? 'bg-ink text-canvas'
                  : 'bg-subtle text-ink-secondary hover:text-ink'
              }`}
            >
              <span>Títulos</span>
              <span className="font-mono text-[11px] opacity-80 tabular-nums">
                {totalMatches}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={searchMode === 'contenido'}
              onClick={() => setSearchMode('contenido')}
              className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                searchMode === 'contenido'
                  ? 'bg-ink text-canvas'
                  : 'bg-subtle text-ink-secondary hover:text-ink'
              }`}
            >
              <span>En contenido</span>
              {contentSearch.status === 'loading' ? (
                <Loader2
                  className="h-3 w-3 animate-spin"
                  strokeWidth={1.75}
                />
              ) : contentCount !== null ? (
                <span className="font-mono text-[11px] opacity-80 tabular-nums">
                  {contentCount >= GLOBAL_SEARCH_LIMIT
                    ? `${GLOBAL_SEARCH_LIMIT}+`
                    : contentCount}
                </span>
              ) : null}
            </button>
          </div>
        ) : (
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
        )}
      </div>

      <nav
        aria-label="Temas del temario oficial"
        className="min-h-0 flex-1 overflow-y-auto px-2 py-3"
      >
        {isSearchActive && searchMode === 'contenido' ? (
          renderContentSearchSection(true)
        ) : totalMatches === 0 ? (
          isSearchActive ? (
            <div className="space-y-4">
              {renderContentSearchSection(true)}
              {contentSearch.status === 'ready' &&
                contentSearch.results.length === 0 && (
                  <div className="px-3 py-4 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        onSearchChange('');
                        onBloqueFilterChange('todos');
                      }}
                      className="inline-flex min-h-10 items-center justify-center rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
                    >
                      Mostrar todos los temas
                    </button>
                  </div>
                )}
            </div>
          ) : (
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
          )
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

            {isSearchActive && renderContentSearchSection(false)}
          </div>
        )}
      </nav>
    </div>
  );
}
