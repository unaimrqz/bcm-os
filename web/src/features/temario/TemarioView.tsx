import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  HelpCircle,
  List,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  getMasteryToneClasses,
  type FailedQuoteHighlight,
} from '../../lib/learningEngine';
import { countOcclusionTargetsInMarkdown } from './activeReading';
import { BLOQUE_META, formatTemaNumber } from './constants';
import { EpigrafeCard } from './EpigrafeCard';
import { TemaSidebar } from './TemaSidebar';
import type {
  BloqueFilter,
  EpigrafeTestTarget,
  TemarioNavigationTarget,
} from './types';
import { useTemario } from './useTemario';

interface TemarioViewProps {
  isActive?: boolean;
  navigationTarget?: TemarioNavigationTarget | null;
  onStartEpigrafeTest?: (target: EpigrafeTestTarget) => void;
}

export function TemarioView({
  isActive = true,
  navigationTarget = null,
  onStartEpigrafeTest,
}: TemarioViewProps) {
  const {
    catalog,
    detail,
    learningAnalytics,
    selectedTemaId,
    selectedTema,
    epigrafesCountByTema,
    selectTema,
    refreshCatalog,
    refreshTemaDetail,
    refreshAnalytics,
    saveEpigrafeNotes,
  } = useTemario();

  const [searchQuery, setSearchQuery] = useState('');
  const [bloqueFilter, setBloqueFilter] = useState<BloqueFilter>('todos');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileFocusSearch, setMobileFocusSearch] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [occlusionEnabled, setOcclusionEnabled] = useState(false);
  const [occlusionAllRevealed, setOcclusionAllRevealed] = useState(false);
  const [occlusionEpoch, setOcclusionEpoch] = useState(0);
  const [pendingEpigrafeId, setPendingEpigrafeId] = useState<string | null>(
    null
  );
  const [highlightedEpigrafeId, setHighlightedEpigrafeId] = useState<
    string | null
  >(null);

  const closeMobileDrawer = useCallback(() => {
    setMobileDrawerOpen(false);
    setMobileFocusSearch(false);
  }, []);

  const openMobileDrawer = useCallback((focusSearch = false) => {
    setMobileFocusSearch(focusSearch);
    setMobileDrawerOpen(true);
  }, []);

  // Cierra el drawer móvil con Escape y bloquea el scroll del documento
  useEffect(() => {
    if (!mobileDrawerOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMobileDrawer();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileDrawerOpen, closeMobileDrawer]);

  const scrollToEpigrafe = useCallback((epigrafeId: string) => {
    const element = document.getElementById(`epigrafe-${epigrafeId}`);
    if (!element) return false;
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHighlightedEpigrafeId(epigrafeId);
    return true;
  }, []);

  // Limpia el resaltado suave tras navegar a un epígrafe
  useEffect(() => {
    if (!highlightedEpigrafeId) return;
    const timeout = window.setTimeout(() => {
      setHighlightedEpigrafeId(null);
    }, 1800);
    return () => window.clearTimeout(timeout);
  }, [highlightedEpigrafeId]);

  // Ejecuta el scroll diferido cuando terminan de cargar los epígrafes del tema
  useEffect(() => {
    if (!isActive || !pendingEpigrafeId || detail.status !== 'ready') return;
    const exists = detail.epigrafes.some((ep) => ep.id === pendingEpigrafeId);
    if (!exists) {
      setPendingEpigrafeId(null);
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      scrollToEpigrafe(pendingEpigrafeId);
      setPendingEpigrafeId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isActive, pendingEpigrafeId, detail, scrollToEpigrafe]);

  const handleSelectTema = useCallback(
    (temaId: number, epigrafeId?: string) => {
      closeMobileDrawer();
      setTocOpen(false);

      if (temaId === selectedTemaId) {
        if (epigrafeId) {
          scrollToEpigrafe(epigrafeId);
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      selectTema(temaId);
      if (epigrafeId) {
        setPendingEpigrafeId(epigrafeId);
      } else {
        setPendingEpigrafeId(null);
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [closeMobileDrawer, scrollToEpigrafe, selectTema, selectedTemaId]
  );

  // Navegación externa (ej: desde el Motor de Tests hacia un epígrafe concreto)
  const handledNavNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!navigationTarget || !isActive) return;
    if (handledNavNonceRef.current === navigationTarget.nonce) return;
    handledNavNonceRef.current = navigationTarget.nonce;

    closeMobileDrawer();
    setTocOpen(false);
    if (navigationTarget.temaId !== selectedTemaId) {
      selectTema(navigationTarget.temaId);
    }
    setPendingEpigrafeId(navigationTarget.epigrafeId);
  }, [
    navigationTarget,
    isActive,
    selectedTemaId,
    selectTema,
    closeMobileDrawer,
  ]);

  const { prevTema, nextTema } = useMemo(() => {
    if (catalog.status !== 'ready' || selectedTemaId === null) {
      return { prevTema: null, nextTema: null };
    }
    const idx = catalog.temas.findIndex((t) => t.id === selectedTemaId);
    if (idx === -1) return { prevTema: null, nextTema: null };
    return {
      prevTema: idx > 0 ? catalog.temas[idx - 1] : null,
      nextTema: idx < catalog.temas.length - 1 ? catalog.temas[idx + 1] : null,
    };
  }, [catalog, selectedTemaId]);

  const correctionsCount = useMemo(() => {
    if (detail.status !== 'ready') return 0;
    return detail.epigrafes.filter((ep) =>
      Boolean(ep.correccion_oficial?.trim())
    ).length;
  }, [detail]);

  const selectedTemaMastery = useMemo(() => {
    if (!learningAnalytics || selectedTemaId === null) return null;
    return learningAnalytics.temasById[selectedTemaId] ?? null;
  }, [learningAnalytics, selectedTemaId]);

  const temaFailedQuotes = useMemo<FailedQuoteHighlight[]>(() => {
    if (!learningAnalytics || selectedTemaId === null) return [];
    return learningAnalytics.failedQuotesByTema[selectedTemaId] ?? [];
  }, [learningAnalytics, selectedTemaId]);

  const unlinkedTemaFailedQuotes = useMemo<FailedQuoteHighlight[]>(
    () => temaFailedQuotes.filter((q) => !q.epigrafeId),
    [temaFailedQuotes]
  );

  const temaOcclusionCount = useMemo(() => {
    if (detail.status !== 'ready') return 0;
    let total = 0;
    for (const ep of detail.epigrafes) {
      if (ep.contenido_md) total += countOcclusionTargetsInMarkdown(ep.contenido_md);
      if (ep.correccion_oficial) {
        total += countOcclusionTargetsInMarkdown(ep.correccion_oficial);
      }
    }
    return total;
  }, [detail]);

  // Al cambiar de tema, volver a estado oculto cuando Modo Oclusión está activo
  useEffect(() => {
    setOcclusionAllRevealed(false);
    setOcclusionEpoch((e) => e + 1);
  }, [selectedTemaId]);

  if (catalog.status === 'loading') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
          <Loader2
            className="h-4 w-4 animate-spin text-accent"
            strokeWidth={1.75}
          />
          <span>Cargando temario oficial...</span>
        </div>
      </div>
    );
  }

  if (catalog.status === 'error') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              strokeWidth={1.75}
            />
            <div className="space-y-1">
              <p className="font-medium">No se pudo cargar el temario</p>
              <p className="text-xs opacity-90">{catalog.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshCatalog()}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (catalog.temas.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <div className="rounded-lg border border-edge bg-surface p-6 text-sm text-ink-secondary">
          No hay registros en la tabla{' '}
          <code className="font-mono text-xs text-ink">temas</code>. Ejecuta{' '}
          <code className="font-mono text-xs text-ink">docs/DATABASE.sql</code>{' '}
          en Supabase para cargar los 35 temas oficiales.
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col lg:flex-row">
      {/* Barra móvil fija bajo la cabecera para elegir tema o buscar */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 border-b border-edge bg-surface lg:hidden">
        <div className="flex items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => openMobileDrawer(false)}
            aria-label="Abrir selector de temas"
            className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-edge bg-canvas px-3 text-left transition-colors hover:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div className="flex min-w-0 items-center gap-2">
              <List
                className="h-4 w-4 shrink-0 text-ink-muted"
                strokeWidth={1.75}
              />
              {selectedTema ? (
                <>
                  <span className="shrink-0 font-mono text-xs font-semibold text-accent tabular-nums dark:text-red-400">
                    T{formatTemaNumber(selectedTema.id)}
                  </span>
                  <span className="truncate text-sm font-medium text-ink">
                    {selectedTema.titulo}
                  </span>
                </>
              ) : (
                <span className="text-sm text-ink-secondary">
                  Seleccionar tema
                </span>
              )}
            </div>
            <ChevronDown
              className="h-4 w-4 shrink-0 text-ink-muted"
              strokeWidth={1.75}
            />
          </button>

          <button
            type="button"
            onClick={() => openMobileDrawer(true)}
            aria-label="Buscar tema o epígrafe"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-edge bg-canvas text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Search className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Drawer móvil (opaco, sin backdrop-blur) */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navegación del temario"
        >
          <div
            onClick={closeMobileDrawer}
            aria-hidden="true"
            className="fixed inset-0 bg-black/45"
          />

          <div className="relative z-10 flex h-full w-[min(22rem,90vw)] flex-col border-r border-edge bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xs">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-edge px-4">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-semibold tracking-tight text-ink">
                  Temario oficial
                </span>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {catalog.temas.length} temas
                </span>
              </div>
              <button
                type="button"
                onClick={closeMobileDrawer}
                aria-label="Cerrar menú de temas"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <TemaSidebar
              temas={catalog.temas}
              epigrafeIndex={catalog.epigrafeIndex}
              epigrafesCountByTema={epigrafesCountByTema}
              temaMasteryById={learningAnalytics?.temasById}
              selectedTemaId={selectedTemaId}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              bloqueFilter={bloqueFilter}
              onBloqueFilterChange={setBloqueFilter}
              onSelectTema={handleSelectTema}
              autoFocusSearch={mobileFocusSearch}
            />
          </div>
        </div>
      )}

      {/* Barra lateral fija en escritorio */}
      <aside className="hidden lg:sticky lg:top-[calc(3.5rem+env(safe-area-inset-top))] lg:flex lg:h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] lg:w-80 lg:shrink-0 lg:flex-col lg:border-r lg:border-edge lg:bg-surface">
        <TemaSidebar
          temas={catalog.temas}
          epigrafeIndex={catalog.epigrafeIndex}
          epigrafesCountByTema={epigrafesCountByTema}
          temaMasteryById={learningAnalytics?.temasById}
          selectedTemaId={selectedTemaId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          bloqueFilter={bloqueFilter}
          onBloqueFilterChange={setBloqueFilter}
          onSelectTema={handleSelectTema}
        />
      </aside>

      {/* Área principal de lectura */}
      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
          {selectedTema && (
            <>
              <header className="border-b border-edge pb-5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    <span className="font-semibold uppercase tracking-wider">
                      {BLOQUE_META[selectedTema.bloque].codigo}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{BLOQUE_META[selectedTema.bloque].titulo}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Tema {formatTemaNumber(selectedTema.id)}
                    </span>
                    <span className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums">
                      v{selectedTema.version_pdf ?? '2026'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (selectedTemaId !== null) {
                        void refreshTemaDetail(selectedTemaId);
                        void refreshAnalytics(true);
                      }
                    }}
                    disabled={detail.status === 'loading'}
                    aria-label="Recargar tema actual"
                    title="Recargar epígrafes"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        detail.status === 'loading' ? 'animate-spin' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="hidden sm:inline">Actualizar</span>
                  </button>
                </div>

                <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                  {selectedTema.titulo}
                </h1>

                {detail.status === 'ready' &&
                  detail.temaId === selectedTema.id && (
                    <div className="mt-3 space-y-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-secondary">
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                          <BookOpen
                            className="h-3.5 w-3.5 text-ink-muted"
                            strokeWidth={1.75}
                          />
                          {detail.epigrafes.length === 1
                            ? '1 epígrafe'
                            : `${detail.epigrafes.length} epígrafes`}
                        </span>

                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                          <HelpCircle
                            className="h-3.5 w-3.5 text-ink-muted"
                            strokeWidth={1.75}
                          />
                          {detail.totalActiveQuestions === 1
                            ? '1 pregunta activa'
                            : `${detail.totalActiveQuestions} preguntas activas`}
                        </span>

                        {(() => {
                          const temaPct =
                            selectedTemaMastery?.masteryPct ?? null;
                          const tone = getMasteryToneClasses(temaPct);
                          return (
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${tone.badge}`}
                            >
                              {temaPct !== null
                                ? `Dominio ${temaPct}%`
                                : 'Sin evaluar'}
                            </span>
                          );
                        })()}

                        {temaFailedQuotes.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-mono text-[11px] font-medium text-[#B91C1C] tabular-nums dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]">
                            {temaFailedQuotes.length === 1
                              ? '1 zona fallada en test'
                              : `${temaFailedQuotes.length} zonas falladas en test`}
                          </span>
                        )}

                        {correctionsCount > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#92400E] tabular-nums dark:bg-[#231C0E] dark:text-[#FCD34D]">
                            <AlertTriangle
                              className="h-3.5 w-3.5"
                              strokeWidth={1.75}
                            />
                            {correctionsCount === 1
                              ? '1 corrección 2026'
                              : `${correctionsCount} correcciones 2026`}
                          </span>
                        )}
                      </div>

                      {/* Barra de Lectura Activa: Modo Oclusión Activa (Recuerdo) */}
                      {detail.epigrafes.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={occlusionEnabled}
                              onClick={() => {
                                setOcclusionEnabled((prev) => {
                                  const next = !prev;
                                  if (next) {
                                    setOcclusionAllRevealed(false);
                                    setOcclusionEpoch((e) => e + 1);
                                  }
                                  return next;
                                });
                              }}
                              className={`inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                occlusionEnabled
                                  ? 'border-accent bg-accent text-white hover:bg-accent-hover'
                                  : 'border-edge bg-canvas text-ink hover:border-edge-strong hover:bg-subtle'
                              }`}
                            >
                              {occlusionEnabled ? (
                                <EyeOff
                                  className="h-3.5 w-3.5"
                                  strokeWidth={1.75}
                                />
                              ) : (
                                <Eye
                                  className="h-3.5 w-3.5 text-ink-muted"
                                  strokeWidth={1.75}
                                />
                              )}
                              <span>Modo Oclusión Activa (Recuerdo)</span>
                            </button>

                            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                              {occlusionEnabled
                                ? `${temaOcclusionCount} ${
                                    temaOcclusionCount === 1
                                      ? 'dato enmascarado'
                                      : 'datos enmascarados'
                                  }`
                                : 'Enmascara plazos, artículos y modales'}
                            </span>
                          </div>

                          {occlusionEnabled && temaOcclusionCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setOcclusionAllRevealed((prev) => !prev);
                                setOcclusionEpoch((e) => e + 1);
                              }}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              {occlusionAllRevealed ? (
                                <>
                                  <EyeOff
                                    className="h-3.5 w-3.5"
                                    strokeWidth={1.75}
                                  />
                                  <span>Ocultar todo</span>
                                </>
                              ) : (
                                <>
                                  <Eye
                                    className="h-3.5 w-3.5"
                                    strokeWidth={1.75}
                                  />
                                  <span>Revelar todo</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
              </header>

              {/* Estado de carga de epígrafes */}
              {detail.status === 'loading' && (
                <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-ink-secondary">
                  <Loader2
                    className="h-4 w-4 animate-spin text-accent"
                    strokeWidth={1.75}
                  />
                  <span>Cargando epígrafes del tema...</span>
                </div>
              )}

              {/* Estado de error al cargar epígrafes */}
              {detail.status === 'error' && (
                <div
                  role="alert"
                  className="mt-6 flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      strokeWidth={1.75}
                    />
                    <div className="space-y-1">
                      <p className="font-medium">
                        No se pudieron cargar los epígrafes
                      </p>
                      <p className="text-xs opacity-90">{detail.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshTemaDetail(selectedTema.id)}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Reintentar
                  </button>
                </div>
              )}

              {/* Contenido del tema listo */}
              {detail.status === 'ready' &&
                detail.temaId === selectedTema.id && (
                  <>
                    {detail.epigrafes.length === 0 ? (
                      <section className="mt-6 rounded-lg border border-edge bg-surface px-5 py-10 text-center sm:px-8">
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md bg-subtle text-ink-muted">
                          <BookOpen className="h-5 w-5" strokeWidth={1.75} />
                        </div>
                        <h2 className="mt-4 text-base font-semibold tracking-tight text-ink">
                          Este tema aún no tiene epígrafes cargados
                        </h2>
                        <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-secondary">
                          El contenido de{' '}
                          <span className="font-medium text-ink">
                            Tema {formatTemaNumber(selectedTema.id)} —{' '}
                            {selectedTema.titulo}
                          </span>{' '}
                          aparecerá aquí automáticamente cuando se ejecute la
                          ingesta del PDF oficial en Supabase.
                        </p>
                        <div className="mt-4 inline-block max-w-full overflow-x-auto rounded-md bg-subtle px-3 py-1.5 font-mono text-xs text-ink-secondary">
                          python -m pipelines.pdf_ingestor --temas{' '}
                          {selectedTema.id}
                        </div>
                        <div className="mt-5">
                          <button
                            type="button"
                            onClick={() =>
                              void refreshTemaDetail(selectedTema.id)
                            }
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                          >
                            <RefreshCw
                              className="h-4 w-4"
                              strokeWidth={1.75}
                            />
                            Comprobar de nuevo
                          </button>
                        </div>
                      </section>
                    ) : (
                      <div className="mt-5">
                        {/* Índice rápido desplegable del tema */}
                        {detail.epigrafes.length >= 2 && (
                          <div className="mb-6 rounded-lg border border-edge bg-surface">
                            <button
                              type="button"
                              onClick={() => setTocOpen((prev) => !prev)}
                              aria-expanded={tocOpen}
                              className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                Índice del tema ({detail.epigrafes.length})
                              </span>
                              <ChevronDown
                                className={`h-4 w-4 text-ink-muted transition-transform duration-150 ${
                                  tocOpen ? 'rotate-180' : ''
                                }`}
                                strokeWidth={1.75}
                              />
                            </button>

                            {tocOpen && (
                              <ol className="divide-y divide-edge border-t border-edge">
                                {detail.epigrafes.map((ep) => {
                                  const hasErrata = Boolean(
                                    ep.correccion_oficial?.trim()
                                  );
                                  const epMastery =
                                    learningAnalytics?.epigrafesById[ep.id] ??
                                    null;
                                  const epPct = epMastery?.masteryPct ?? null;
                                  const epTone = getMasteryToneClasses(epPct);
                                  return (
                                    <li key={ep.id}>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setTocOpen(false);
                                          scrollToEpigrafe(ep.id);
                                        }}
                                        className="flex min-h-10 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                      >
                                        <span className="flex min-w-0 items-baseline gap-2.5">
                                          <span className="shrink-0 font-mono text-xs text-ink-muted tabular-nums">
                                            {ep.codigo_jerarquico}
                                          </span>
                                          <span className="truncate">
                                            {ep.titulo}
                                          </span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-2">
                                          {epPct !== null && (
                                            <span
                                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums ${epTone.badge}`}
                                            >
                                              {epPct}%
                                            </span>
                                          )}
                                          {hasErrata && (
                                            <AlertTriangle
                                              aria-label="Tiene corrección oficial 2026"
                                              className="h-3.5 w-3.5 text-[#B45309] dark:text-[#F59E0B]"
                                              strokeWidth={1.75}
                                            />
                                          )}
                                          {ep.pagina_pdf !== null && (
                                            <span className="font-mono text-xs text-ink-muted tabular-nums">
                                              p. {ep.pagina_pdf}
                                            </span>
                                          )}
                                        </span>
                                      </button>
                                    </li>
                                  );
                                })}
                              </ol>
                            )}
                          </div>
                        )}

                        {/* Lista editorial de epígrafes */}
                        <div className="divide-y divide-edge">
                          {detail.epigrafes.map((epigrafe) => {
                            const ownFailed =
                              learningAnalytics?.failedQuotesByEpigrafe[
                                epigrafe.id
                              ] ?? [];
                            const combinedFailed =
                              unlinkedTemaFailedQuotes.length > 0
                                ? [...ownFailed, ...unlinkedTemaFailedQuotes]
                                : ownFailed;

                            return (
                              <EpigrafeCard
                                key={epigrafe.id}
                                epigrafe={epigrafe}
                                questionCount={
                                  detail.questionCountsByEpigrafe[
                                    epigrafe.id
                                  ] ?? 0
                                }
                                mastery={
                                  learningAnalytics?.epigrafesById[
                                    epigrafe.id
                                  ] ?? null
                                }
                                failedQuotes={combinedFailed}
                                epigrafeOwnFailedQuotes={ownFailed}
                                occlusionEnabled={occlusionEnabled}
                                occlusionDefaultRevealed={occlusionAllRevealed}
                                occlusionEpoch={occlusionEpoch}
                                highlighted={
                                  highlightedEpigrafeId === epigrafe.id
                                }
                                onSaveNotes={saveEpigrafeNotes}
                                onStartEpigrafeTest={onStartEpigrafeTest}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}

              {/* Navegación secuencial anterior / siguiente tema */}
              <nav
                aria-label="Navegación entre temas"
                className="mt-10 grid grid-cols-1 gap-2.5 border-t border-edge pt-6 sm:grid-cols-2"
              >
                {prevTema ? (
                  <button
                    type="button"
                    onClick={() => handleSelectTema(prevTema.id)}
                    className="flex min-h-12 items-center gap-3 rounded-lg border border-edge bg-surface px-4 py-3 text-left transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <ChevronLeft
                      className="h-4 w-4 shrink-0 text-ink-muted"
                      strokeWidth={1.75}
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-ink-muted tabular-nums">
                        Anterior · Tema {formatTemaNumber(prevTema.id)}
                      </div>
                      <div className="truncate text-sm font-medium text-ink">
                        {prevTema.titulo}
                      </div>
                    </div>
                  </button>
                ) : (
                  <div className="hidden sm:block" />
                )}

                {nextTema && (
                  <button
                    type="button"
                    onClick={() => handleSelectTema(nextTema.id)}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-lg border border-edge bg-surface px-4 py-3 text-right transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11px] text-ink-muted tabular-nums">
                        Siguiente · Tema {formatTemaNumber(nextTema.id)}
                      </div>
                      <div className="truncate text-sm font-medium text-ink">
                        {nextTema.titulo}
                      </div>
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-ink-muted"
                      strokeWidth={1.75}
                    />
                  </button>
                )}
              </nav>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
