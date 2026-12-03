import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Database,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { FsrsCardRow, Tema } from '../../lib/database.types';
import {
  isFsrsCardOverdue,
  isFsrsCardPending,
  readStoredRetention,
  writeStoredRetention,
} from '../../lib/fsrs';
import {
  fetchLearningAnalyticsSnapshot,
  invalidateLearningAnalytics,
  subscribeLearningAnalyticsInvalidation,
  type LearningAnalyticsSnapshot,
} from '../../lib/learningEngine';
import { fetchFsrsWorkspaceData, type FsrsWorkspaceData } from './api';
import { DeckBrowser } from './DeckBrowser';
import { FlashcardCreator } from './FlashcardCreator';
import {
  FsrsMasteryMap,
  type FsrsAttackTestTarget,
} from './FsrsMasteryMap';
import { RetentionOverview } from './RetentionOverview';
import { ReviewSession } from './ReviewSession';
import {
  buildPriorityPendingQueue,
  computeRetentionOverview,
  formatDueRelative,
  formatTemaNumber,
  getScopeLabel,
  type FsrsEnrichedCard,
  type FsrsFilterScope,
  type FsrsHubTab,
} from './types';

interface FsrsViewProps {
  isActive?: boolean;
  refreshNonce?: number;
  onDueCountChange?: (dueCount: number) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
  onAttackInTests?: (target: FsrsAttackTestTarget) => void;
}

type ScreenState =
  | { kind: 'hub' }
  | {
      kind: 'reviewing';
      sessionId: number;
      queue: FsrsEnrichedCard[];
      scopeLabel: string;
    };

export function FsrsView({
  isActive = true,
  refreshNonce = 0,
  onDueCountChange,
  onOpenInTemario,
  onAttackInTests,
}: FsrsViewProps) {
  const [workspaceState, setWorkspaceState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; data: FsrsWorkspaceData }
  >({ status: 'loading' });

  const [analyticsSnapshot, setAnalyticsSnapshot] =
    useState<LearningAnalyticsSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const [hubTab, setHubTab] = useState<FsrsHubTab>('cola');
  const [scope, setScope] = useState<FsrsFilterScope>({ kind: 'all' });
  const [requestRetention, setRequestRetention] = useState<number>(
    readStoredRetention
  );
  const [screen, setScreen] = useState<ScreenState>({ kind: 'hub' });
  const [refreshing, setRefreshing] = useState(false);

  const sessionSeqRef = useRef(0);
  const lastHandledNonceRef = useRef(refreshNonce);

  const loadAnalytics = useCallback(async (force = false) => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const snap = await fetchLearningAnalyticsSnapshot({ force });
      setAnalyticsSnapshot(snap);
    } catch (err) {
      setAnalyticsError(
        err instanceof Error
          ? err.message
          : 'No se pudo calcular el Mapa de Dominio.'
      );
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const loadWorkspace = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setWorkspaceState((prev) =>
        prev.status === 'ready' ? prev : { status: 'loading' }
      );
    }

    try {
      const data = await fetchFsrsWorkspaceData();
      setWorkspaceState({ status: 'ready', data });
    } catch (err) {
      setWorkspaceState((prev) => {
        if (silent && prev.status === 'ready') return prev;
        return {
          status: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'No se pudo cargar la cola FSRS desde Supabase.',
        };
      });
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(false);
    void loadAnalytics(false);
  }, [loadWorkspace, loadAnalytics]);

  useEffect(() => {
    return subscribeLearningAnalyticsInvalidation(() => {
      void loadAnalytics(true);
    });
  }, [loadAnalytics]);

  // Refrescar cuando Tests añade nuevas preguntas a FSRS o se solicita recarga
  useEffect(() => {
    if (refreshNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = refreshNonce;
    void loadWorkspace(true);
    void loadAnalytics(true);
  }, [refreshNonce, loadWorkspace, loadAnalytics]);

  // Refrescar silenciosamente al activar la pestaña si estamos en hub
  useEffect(() => {
    if (isActive && screen.kind === 'hub' && workspaceState.status === 'ready') {
      void loadWorkspace(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  const temasById = useMemo(() => {
    const map = new Map<number, Tema>();
    if (workspaceState.status === 'ready') {
      for (const tema of workspaceState.data.temas) {
        map.set(tema.id, tema);
      }
    }
    return map;
  }, [workspaceState]);

  const stats = useMemo(() => {
    if (workspaceState.status !== 'ready') return null;
    return computeRetentionOverview(
      workspaceState.data.cards,
      workspaceState.data.temas,
      new Date()
    );
  }, [workspaceState]);

  // Sincronizar badge global en App.tsx
  useEffect(() => {
    if (stats && onDueCountChange) {
      onDueCountChange(stats.pendingToday);
    }
  }, [stats, onDueCountChange]);

  const scopedPendingQueue = useMemo(() => {
    if (workspaceState.status !== 'ready') return [];
    return buildPriorityPendingQueue(
      workspaceState.data.cards,
      scope,
      new Date()
    );
  }, [workspaceState, scope]);

  const scopedCounts = useMemo(() => {
    const now = new Date();
    let overdue = 0;
    let newCards = 0;
    let preguntas = 0;
    let flashcards = 0;

    for (const item of scopedPendingQueue) {
      if (isFsrsCardOverdue(item.card, now)) overdue += 1;
      if (item.card.state === 0) newCards += 1;
      if (item.card.tipo === 'pregunta') preguntas += 1;
      else flashcards += 1;
    }

    return { overdue, newCards, preguntas, flashcards };
  }, [scopedPendingQueue]);

  const nextScheduledDueIso = useMemo(() => {
    if (workspaceState.status !== 'ready') return null;
    const now = new Date();
    let earliest: { iso: string; ms: number } | null = null;

    for (const item of workspaceState.data.cards) {
      if (isFsrsCardPending(item.card, now)) continue;
      const ms = new Date(item.card.due).getTime();
      if (Number.isNaN(ms)) continue;
      if (!earliest || ms < earliest.ms) {
        earliest = { iso: item.card.due, ms };
      }
    }
    return earliest?.iso ?? null;
  }, [workspaceState]);

  const handleChangeRetention = useCallback((next: number) => {
    const saved = writeStoredRetention(next);
    setRequestRetention(saved);
  }, []);

  const handleStartReview = useCallback(
    (targetScope: FsrsFilterScope) => {
      if (workspaceState.status !== 'ready') return;
      const queue = buildPriorityPendingQueue(
        workspaceState.data.cards,
        targetScope,
        new Date()
      );
      if (queue.length === 0) return;

      setScope(targetScope);
      const sessionId = ++sessionSeqRef.current;
      setScreen({
        kind: 'reviewing',
        sessionId,
        queue,
        scopeLabel: getScopeLabel(targetScope, temasById),
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [workspaceState, temasById]
  );

  const handleCardReviewed = useCallback((updatedRow: FsrsCardRow) => {
    setWorkspaceState((prev) => {
      if (prev.status !== 'ready') return prev;
      return {
        status: 'ready',
        data: {
          ...prev.data,
          cards: prev.data.cards.map((item) =>
            item.card.id === updatedRow.id
              ? { ...item, card: updatedRow }
              : item
          ),
        },
      };
    });
    invalidateLearningAnalytics();
  }, []);

  const handleCardDeleted = useCallback((cardId: string) => {
    setWorkspaceState((prev) => {
      if (prev.status !== 'ready') return prev;
      return {
        status: 'ready',
        data: {
          ...prev.data,
          cards: prev.data.cards.filter((item) => item.card.id !== cardId),
        },
      };
    });
    invalidateLearningAnalytics();
  }, []);

  const pendingFsrsByTema = useMemo(() => {
    const map: Record<number, number> = {};
    if (!stats) return map;
    for (const row of stats.byTema) {
      map[row.tema.id] = row.pending;
    }
    return map;
  }, [stats]);

  if (screen.kind === 'reviewing') {
    return (
      <ReviewSession
        key={screen.sessionId}
        initialQueue={screen.queue}
        scopeLabel={screen.scopeLabel}
        requestRetention={requestRetention}
        onCardReviewed={handleCardReviewed}
        onExit={() => {
          setScreen({ kind: 'hub' });
          window.scrollTo({ top: 0, behavior: 'auto' });
        }}
        onOpenInTemario={onOpenInTemario}
      />
    );
  }

  const scopeLabel = getScopeLabel(scope, temasById);

  return (
    <div
      className={`mx-auto space-y-5 px-4 py-6 sm:px-6 sm:py-8 ${
        hubTab === 'dominio' ? 'max-w-5xl' : 'max-w-3xl'
      }`}
    >
      {/* Cabecera */}
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="min-w-0 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
            Repaso Espaciado FSRS
          </h1>

          <button
            type="button"
            onClick={() => {
              void loadWorkspace(true);
              void loadAnalytics(true);
            }}
            disabled={refreshing}
            aria-label="Actualizar cola FSRS y dominio"
            title="Actualizar cola FSRS y dominio"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 sm:w-auto sm:px-3"
          >
            <RefreshCw
              className={`h-4 w-4 sm:h-3.5 sm:w-3.5 ${
                refreshing ? 'animate-spin' : ''
              }`}
              strokeWidth={1.75}
            />
            <span className="hidden sm:inline">Actualizar</span>
          </button>
        </div>

        <p className="text-sm text-ink-secondary">
          Algoritmo <span className="font-mono text-xs text-ink">ts-fsrs</span>{' '}
          para consolidar fallos de tests y flashcards del temario oficial.
        </p>
      </header>

      {workspaceState.status === 'loading' && (
        <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
          <Loader2
            className="h-4 w-4 animate-spin text-accent"
            strokeWidth={1.75}
          />
          <span>Cargando tarjetas FSRS...</span>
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
            Reintentar
          </button>
        </div>
      )}

      {workspaceState.status === 'ready' && stats && (
        <>
          {/* Panel de Retención y Dominio (compacto, arriba de la pestaña FSRS) */}
          <RetentionOverview
            stats={stats}
            scope={scope}
            requestRetention={requestRetention}
            onChangeRetention={handleChangeRetention}
            onSelectScope={(nextScope) => {
              setScope(nextScope);
              setHubTab('cola');
            }}
            onStartReviewWithScope={handleStartReview}
          />

          {/* Sub-navegación interna: Cola diaria / Dominio / Crear + JSON / Mazo */}
          <nav
            aria-label="Secciones de FSRS"
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-edge bg-subtle p-1 sm:grid-cols-4"
          >
            <button
              type="button"
              onClick={() => setHubTab('cola')}
              aria-current={hubTab === 'cola' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                hubTab === 'cola'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Layers className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Cola diaria</span>
              {scopedPendingQueue.length > 0 && (
                <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums sm:inline">
                  {scopedPendingQueue.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setHubTab('dominio')}
              aria-current={hubTab === 'dominio' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                hubTab === 'dominio'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <BarChart3 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Dominio</span>
              {analyticsSnapshot?.globalMasteryPct !== null &&
                analyticsSnapshot?.globalMasteryPct !== undefined && (
                  <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums sm:inline">
                    {analyticsSnapshot.globalMasteryPct}%
                  </span>
                )}
            </button>

            <button
              type="button"
              onClick={() => setHubTab('crear')}
              aria-current={hubTab === 'crear' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                hubTab === 'crear'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Crear</span>
            </button>

            <button
              type="button"
              onClick={() => setHubTab('mazo')}
              aria-current={hubTab === 'mazo' ? 'page' : undefined}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:text-sm ${
                hubTab === 'mazo'
                  ? 'bg-surface text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Database className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Mazo</span>
              <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums sm:inline">
                {stats.totalCards}
              </span>
            </button>
          </nav>

          {/* Vista 1: Cola diaria lista para repasar */}
          {hubTab === 'cola' && (
            <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
              <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      Sesión lista
                    </span>
                    <span className="rounded bg-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary">
                      {scopeLabel}
                    </span>
                  </div>

                  {scopedPendingQueue.length > 0 ? (
                    <>
                      <p className="font-mono text-lg font-semibold text-ink tabular-nums">
                        {scopedPendingQueue.length}{' '}
                        {scopedPendingQueue.length === 1
                          ? 'tarjeta pendiente'
                          : 'tarjetas pendientes'}
                      </p>
                      <p className="font-mono text-xs text-ink-secondary tabular-nums">
                        {scopedCounts.overdue} vencidas ·{' '}
                        {scopedCounts.newCards} nuevas ·{' '}
                        {scopedCounts.preguntas} preg. /{' '}
                        {scopedCounts.flashcards} flashc.
                      </p>
                    </>
                  ) : (
                    <div className="space-y-1">
                      <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#15803D] dark:text-[#86EFAC]">
                        <CheckCircle2
                          className="h-4 w-4"
                          strokeWidth={1.75}
                        />
                        <span>Al día en {scopeLabel}</span>
                      </p>
                      <p className="text-xs text-ink-secondary">
                        {nextScheduledDueIso
                          ? `Próximo repaso programado: ${formatDueRelative(nextScheduledDueIso, 2)}.`
                          : 'Añade flashcards manuales o envía fallos desde un test para iniciar la cola.'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {scopedPendingQueue.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => handleStartReview(scope)}
                      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:w-auto"
                    >
                      <Play className="h-4 w-4" strokeWidth={1.75} />
                      <span className="tabular-nums">
                        Empezar repaso ({scopedPendingQueue.length})
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setHubTab('crear')}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle sm:w-auto"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.75} />
                      <span>Crear flashcard</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Vista previa ordenada de las próximas tarjetas en cola */}
              {scopedPendingQueue.length > 0 && (
                <div className="divide-y divide-edge">
                  <div className="bg-subtle px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Orden de prioridad (vencidas primero, luego nuevas)
                  </div>

                  {scopedPendingQueue.slice(0, 6).map((item, idx) => {
                    const isOverdue = isFsrsCardOverdue(item.card);
                    const previewText =
                      item.card.tipo === 'pregunta' && item.pregunta
                        ? item.pregunta.enunciado
                        : (item.card.anverso ?? '(Sin anverso)');
                    const temaId =
                      item.tema?.id ??
                      item.pregunta?.tema_id ??
                      item.epigrafe?.tema_id ??
                      null;

                    return (
                      <div
                        key={item.card.id}
                        className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-0.5 shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <p className="line-clamp-1 text-sm text-ink">
                              {previewText}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink-muted tabular-nums">
                              <span>
                                {item.card.tipo === 'pregunta'
                                  ? 'Pregunta'
                                  : 'Flashcard'}
                              </span>
                              {temaId !== null && (
                                <>
                                  <span>·</span>
                                  <span>
                                    T{formatTemaNumber(temaId)}
                                    {item.epigrafe
                                      ? ` (${item.epigrafe.codigo_jerarquico})`
                                      : ''}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`shrink-0 rounded px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
                            isOverdue
                              ? 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]'
                              : 'bg-subtle text-ink-secondary'
                          }`}
                        >
                          {formatDueRelative(item.card.due, item.card.state)}
                        </span>
                      </div>
                    );
                  })}

                  {scopedPendingQueue.length > 6 && (
                    <div className="px-4 py-2.5 text-center font-mono text-xs text-ink-muted tabular-nums">
                      + {scopedPendingQueue.length - 6} tarjetas más en cola
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Vista 2: Mapa de Dominio de los 35 temas */}
          {hubTab === 'dominio' && (
            <FsrsMasteryMap
              snapshot={analyticsSnapshot}
              loading={analyticsLoading}
              error={analyticsError}
              pendingFsrsByTema={pendingFsrsByTema}
              onRefresh={() => void loadAnalytics(true)}
              onReviewTemaFsrs={(temaId) =>
                handleStartReview({ kind: 'tema', temaId })
              }
              onAttackInTests={onAttackInTests}
              onOpenInTemario={onOpenInTemario}
            />
          )}

          {/* Vista 3: Creación manual + importación JSON */}
          {hubTab === 'crear' && (
            <FlashcardCreator
              temas={workspaceState.data.temas}
              existingCards={workspaceState.data.cards}
              onCardsAdded={async () => {
                invalidateLearningAnalytics();
                await loadWorkspace(true);
              }}
            />
          )}

          {/* Vista 4: Explorador completo del mazo */}
          {hubTab === 'mazo' && (
            <DeckBrowser
              cards={workspaceState.data.cards}
              onCardDeleted={handleCardDeleted}
              onOpenInTemario={onOpenInTemario}
            />
          )}
        </>
      )}
    </div>
  );
}
