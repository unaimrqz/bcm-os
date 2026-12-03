import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Brain,
  ClipboardCheck,
  FileJson,
  History,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  Pregunta,
  SesionTest,
  SesionTestModo,
  Tema,
} from '../../lib/database.types';
import {
  fetchLearningAnalyticsSnapshot,
  invalidateLearningAnalytics,
  subscribeLearningAnalyticsInvalidation,
  type LearningAnalyticsSnapshot,
} from '../../lib/learningEngine';
import {
  fetchEpigrafesMetaByIds,
  fetchHistorySessionDetail,
  fetchQuestionsByIds,
  fetchRecentSessions,
  fetchTestCatalog,
  loadQuestionsForSession,
  saveCompletedSession,
} from './api';
import { EpigrafeDrawer } from './EpigrafeDrawer';
import { JsonImporterView } from './JsonImporterView';
import {
  MasteryMapPanel,
  type MasteryAttackTarget,
} from './MasteryMapPanel';
import { OptimalSessionBanner } from './OptimalSessionBanner';
import { PsicotecnicosView } from './psicotecnicos';
import { calculateCamScore, shuffleArray } from './scoring';
import { TestConfigurator } from './TestConfigurator';
import { TestHistoryView } from './TestHistoryView';
import { TestResultsView, type ReviewFilter } from './TestResultsView';
import { TestRunner } from './TestRunner';
import {
  mapSelectionModeToDbModo,
  type AnswerDraft,
  type CompletedSessionData,
  type CorrectionMode,
  type EpigrafeFilterTarget,
  type EpigrafeMeta,
  type ReviewedQuestionItem,
  type TestCatalogData,
  type TestConfig,
  type TestSelectionMode,
  type TestsHubTab,
} from './types';

export interface EpigrafeTestTrigger extends EpigrafeFilterTarget {
  nonce: number;
}

export interface MasteryAttackTrigger extends MasteryAttackTarget {
  nonce: number;
}

interface TestsViewProps {
  isActive?: boolean;
  epigrafeTrigger?: EpigrafeTestTrigger | null;
  attackTrigger?: MasteryAttackTrigger | null;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
  onFsrsEnqueued?: () => void;
}

type ScreenState =
  | { kind: 'hub' }
  | {
      kind: 'running';
      runId: number;
      questions: Pregunta[];
      epigrafesMap: Map<string, EpigrafeMeta>;
      correctionMode: CorrectionMode;
      selectionMode: TestSelectionMode;
      dbModo: SesionTestModo;
      startedAtIso: string;
    }
  | {
      kind: 'results';
      session: CompletedSessionData;
      initialFilter: ReviewFilter;
      isHistorical: boolean;
    };

const DEFAULT_CONFIG: TestConfig = {
  selectionMode: 'tema',
  selectedTemaIds: [],
  selectedBloque: 'legislacion',
  epigrafeTarget: null,
  origenFilter: 'todos',
  questionLimit: 20,
  correctionMode: 'estudio',
};

export function TestsView({
  isActive = true,
  epigrafeTrigger = null,
  attackTrigger = null,
  onOpenInTemario,
  onFsrsEnqueued,
}: TestsViewProps) {
  const [catalogState, setCatalogState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; data: TestCatalogData }
  >({ status: 'loading' });

  const [analyticsSnapshot, setAnalyticsSnapshot] =
    useState<LearningAnalyticsSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const [hubTab, setHubTab] = useState<TestsHubTab>('configurar');
  const [psicoFocused, setPsicoFocused] = useState(false);
  const [config, setConfig] = useState<TestConfig>(DEFAULT_CONFIG);
  const [screen, setScreen] = useState<ScreenState>({ kind: 'hub' });
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);

  // Historial
  const [historySessions, setHistorySessions] = useState<SesionTest[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [openingHistoryId, setOpeningHistoryId] = useState<string | null>(null);

  // Drawer de consulta rápida de epígrafe
  const [drawerTarget, setDrawerTarget] = useState<{
    epigrafeId: string;
    temaId: number;
  } | null>(null);

  const runSeqRef = useRef(0);
  const handledTriggerNonceRef = useRef<number | null>(null);
  const handledAttackNonceRef = useRef<number | null>(null);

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
          : 'No se pudo calcular la analítica de dominio.'
      );
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setCatalogState((prev) =>
      prev.status === 'ready' ? prev : { status: 'loading' }
    );
    try {
      const data = await fetchTestCatalog();
      setCatalogState({ status: 'ready', data });

      // Si es la primera carga y no hay temas elegidos, preseleccionar los que tienen preguntas (o Tema 1)
      setConfig((prev) => {
        if (prev.selectedTemaIds.length > 0) return prev;
        const temasWithQuestions = Array.from(
          new Set(data.activeQuestions.map((q) => q.tema_id))
        ).sort((a, b) => a - b);
        const initialSelection =
          temasWithQuestions.length > 0
            ? temasWithQuestions
            : data.temas.length > 0
              ? [data.temas[0].id]
              : [];
        return {
          ...prev,
          selectedTemaIds: initialSelection,
        };
      });
    } catch (err) {
      setCatalogState({
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el banco de preguntas.',
      });
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const rows = await fetchRecentSessions(30);
      setHistorySessions(rows);
    } catch (err) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el historial de sesiones.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    void loadHistory();
    void loadAnalytics(false);
  }, [loadCatalog, loadHistory, loadAnalytics]);

  useEffect(() => {
    return subscribeLearningAnalyticsInvalidation(() => {
      void loadAnalytics(true);
    });
  }, [loadAnalytics]);

  // Recepción del botón "Test del epígrafe" desde el módulo Temario
  useEffect(() => {
    if (!epigrafeTrigger) return;
    if (handledTriggerNonceRef.current === epigrafeTrigger.nonce) return;
    handledTriggerNonceRef.current = epigrafeTrigger.nonce;

    setConfig((prev) => ({
      ...prev,
      selectionMode: 'epigrafe',
      epigrafeTarget: {
        epigrafeId: epigrafeTrigger.epigrafeId,
        temaId: epigrafeTrigger.temaId,
        codigoJerarquico: epigrafeTrigger.codigoJerarquico,
        titulo: epigrafeTrigger.titulo,
      },
      origenFilter: 'todos',
      questionLimit: 'all',
    }));
    setHubTab('configurar');
    setStartError(null);
    setScreen({ kind: 'hub' });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [epigrafeTrigger]);

  const temasById = useMemo(() => {
    const map = new Map<number, Tema>();
    if (catalogState.status === 'ready') {
      for (const tema of catalogState.data.temas) {
        map.set(tema.id, tema);
      }
    }
    return map;
  }, [catalogState]);

  const handleStartTest = async () => {
    if (catalogState.status !== 'ready') return;
    setStarting(true);
    setStartError(null);

    try {
      const { questions, epigrafesMap } = await loadQuestionsForSession(
        config,
        catalogState.data
      );

      if (questions.length === 0) {
        setStartError(
          'No se encontraron preguntas activas para la configuración elegida.'
        );
        return;
      }

      const runId = ++runSeqRef.current;
      setScreen({
        kind: 'running',
        runId,
        questions,
        epigrafesMap,
        correctionMode:
          config.selectionMode === 'simulacro_cam'
            ? 'examen'
            : config.correctionMode,
        selectionMode: config.selectionMode,
        dbModo: mapSelectionModeToDbModo(config.selectionMode),
        startedAtIso: new Date().toISOString(),
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      setStartError(
        err instanceof Error
          ? err.message
          : 'Error al cargar las preguntas del test.'
      );
    } finally {
      setStarting(false);
    }
  };

  const handleStartOptimalSession = useCallback(async () => {
    if (!analyticsSnapshot || analyticsSnapshot.optimalSession.questionIds.length === 0) {
      return;
    }

    setStarting(true);
    setStartError(null);

    try {
      // fetchQuestionsByIds conserva el orden entrelazado exacto de optimalSession.questionIds
      const { questions, epigrafesMap } = await fetchQuestionsByIds(
        analyticsSnapshot.optimalSession.questionIds
      );

      if (questions.length === 0) {
        setStartError(
          'No se pudieron cargar las preguntas de la Sesión Óptima.'
        );
        return;
      }

      const runId = ++runSeqRef.current;
      setScreen({
        kind: 'running',
        runId,
        questions,
        epigrafesMap,
        correctionMode: 'estudio',
        selectionMode: 'bloque',
        dbModo: 'mixto',
        startedAtIso: new Date().toISOString(),
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      setStartError(
        err instanceof Error
          ? err.message
          : 'Error al iniciar la Sesión Óptima del Día.'
      );
    } finally {
      setStarting(false);
    }
  }, [analyticsSnapshot]);

  const handleAttackTarget = useCallback(
    async (target: MasteryAttackTarget) => {
      if (catalogState.status !== 'ready') return;
      setStarting(true);
      setStartError(null);

      try {
        const candidateIds = catalogState.data.activeQuestions
          .filter((q) =>
            target.epigrafeId
              ? q.epigrafe_id === target.epigrafeId
              : q.tema_id === target.temaId
          )
          .map((q) => q.id);

        if (candidateIds.length === 0) {
          setStartError(
            'No hay preguntas activas disponibles para el objetivo seleccionado.'
          );
          return;
        }

        const selectedIds = shuffleArray(candidateIds).slice(0, 20);
        const { questions, epigrafesMap } =
          await fetchQuestionsByIds(selectedIds);

        if (questions.length === 0) {
          setStartError(
            'No se pudieron cargar las preguntas del objetivo seleccionado.'
          );
          return;
        }

        const runId = ++runSeqRef.current;
        setScreen({
          kind: 'running',
          runId,
          questions,
          epigrafesMap,
          correctionMode: 'estudio',
          selectionMode: target.epigrafeId ? 'epigrafe' : 'tema',
          dbModo: 'tema',
          startedAtIso: new Date().toISOString(),
        });
        window.scrollTo({ top: 0, behavior: 'auto' });
      } catch (err) {
        setStartError(
          err instanceof Error
            ? err.message
            : 'Error al iniciar el test dirigido.'
        );
      } finally {
        setStarting(false);
      }
    },
    [catalogState]
  );

  // Recepción de ataque en 1 clic desde el Mapa de Dominio en FSRS
  useEffect(() => {
    if (!attackTrigger || catalogState.status !== 'ready') return;
    if (handledAttackNonceRef.current === attackTrigger.nonce) return;
    handledAttackNonceRef.current = attackTrigger.nonce;
    void handleAttackTarget(attackTrigger);
  }, [attackTrigger, catalogState.status, handleAttackTarget]);

  const persistSessionData = useCallback(
    async (sessionData: CompletedSessionData) => {
      const counts = { aciertos: 0, fallos: 0, blancos: 0 };
      for (const item of sessionData.items) {
        if (item.respuestaDada === null) counts.blancos += 1;
        else if (item.esCorrecta) counts.aciertos += 1;
        else counts.fallos += 1;
      }
      const score = calculateCamScore(counts);

      setSavingSession(true);
      try {
        const savedRow = await saveCompletedSession({
          modo: sessionData.modo,
          temasIncluidos: sessionData.temasIncluidos,
          totalPreguntas: score.total,
          aciertos: score.aciertos,
          fallos: score.fallos,
          blancos: score.blancos,
          notaSobre10: score.notaSobre10,
          duracionSegundos: sessionData.duracionSegundos,
          createdAt: sessionData.createdAt,
          finishedAt: sessionData.finishedAt,
          respuestas: sessionData.items.map((item) => ({
            pregunta_id: item.pregunta.id,
            respuesta_dada: item.respuestaDada,
            es_correcta: item.esCorrecta,
            marcada_dudosa: item.marcadaDudosa,
            tiempo_ms: item.tiempoMs ?? 0,
          })),
        });

        setScreen((prev) => {
          if (prev.kind !== 'results') return prev;
          return {
            ...prev,
            session: {
              ...prev.session,
              sesionId: savedRow.id,
              saved: true,
              saveError: null,
            },
          };
        });

        // Invalidar motor analítico y refrescar historial + catálogo
        invalidateLearningAnalytics();
        void loadHistory();
        void loadCatalog();
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'No se pudo persistir la sesión en Supabase.';
        setScreen((prev) => {
          if (prev.kind !== 'results') return prev;
          return {
            ...prev,
            session: {
              ...prev.session,
              saved: false,
              saveError: message,
            },
          };
        });
      } finally {
        setSavingSession(false);
      }
    },
    [loadCatalog, loadHistory]
  );

  const handleFinishTest = useCallback(
    (result: {
      drafts: Record<string, AnswerDraft>;
      duracionSegundos: number;
    }) => {
      if (screen.kind !== 'running') return;

      const finishedAtIso = new Date().toISOString();
      const items: ReviewedQuestionItem[] = screen.questions.map((pregunta) => {
        const draft = result.drafts[pregunta.id];
        const respuestaDada = draft?.respuesta ?? null;
        const esCorrecta =
          respuestaDada === null ? null : respuestaDada === pregunta.correcta;

        return {
          pregunta,
          epigrafe: pregunta.epigrafe_id
            ? (screen.epigrafesMap.get(pregunta.epigrafe_id) ?? null)
            : null,
          respuestaDada,
          esCorrecta,
          marcadaDudosa: Boolean(draft?.marcadaDudosa),
          tiempoMs: draft?.tiempoMs ?? 0,
        };
      });

      const temasIncluidos = Array.from(
        new Set(screen.questions.map((q) => q.tema_id))
      ).sort((a, b) => a - b);

      const sessionData: CompletedSessionData = {
        sesionId: null,
        saved: false,
        saveError: null,
        modo: screen.dbModo,
        temasIncluidos,
        duracionSegundos: result.duracionSegundos,
        createdAt: screen.startedAtIso,
        finishedAt: finishedAtIso,
        items,
      };

      setScreen({
        kind: 'results',
        session: sessionData,
        initialFilter: 'todas',
        isHistorical: false,
      });
      window.scrollTo({ top: 0, behavior: 'auto' });

      void persistSessionData(sessionData);
    },
    [screen, persistSessionData]
  );

  const handleRepeatFailed = async (failedQuestions: Pregunta[]) => {
    if (failedQuestions.length === 0) return;

    const epIds = failedQuestions
      .map((q) => q.epigrafe_id)
      .filter((id): id is string => Boolean(id));
    const epigrafesMap = await fetchEpigrafesMetaByIds(epIds);

    const runId = ++runSeqRef.current;
    setScreen({
      kind: 'running',
      runId,
      questions: failedQuestions,
      epigrafesMap,
      correctionMode: 'estudio',
      selectionMode: 'fallos',
      dbModo: 'fallos',
      startedAtIso: new Date().toISOString(),
    });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenHistorySession = async (
    sesion: SesionTest,
    onlyFallos: boolean
  ) => {
    setOpeningHistoryId(sesion.id);
    setHistoryError(null);

    try {
      const detail = await fetchHistorySessionDetail(sesion);
      const completed: CompletedSessionData = {
        sesionId: sesion.id,
        saved: true,
        saveError: null,
        modo: sesion.modo,
        temasIncluidos: sesion.temas_incluidos ?? [],
        duracionSegundos: sesion.duracion_segundos ?? 0,
        createdAt: sesion.created_at ?? '',
        finishedAt: sesion.finished_at ?? sesion.created_at ?? '',
        items: detail.items,
      };

      setScreen({
        kind: 'results',
        session: completed,
        initialFilter: onlyFallos ? 'fallos' : 'todas',
        isHistorical: true,
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el detalle de la sesión.'
      );
    } finally {
      setOpeningHistoryId(null);
    }
  };

  const handlePeekEpigrafe = useCallback(
    (epigrafeId: string, temaId: number) => {
      setDrawerTarget({ epigrafeId, temaId });
    },
    []
  );

  const drawerTemaTitle = drawerTarget
    ? (temasById.get(drawerTarget.temaId)?.titulo ?? null)
    : null;

  return (
    <>
      {screen.kind === 'running' && (
        <TestRunner
          key={screen.runId}
          questions={screen.questions}
          epigrafesMap={screen.epigrafesMap}
          correctionMode={screen.correctionMode}
          selectionMode={screen.selectionMode}
          isActive={isActive}
          onFinish={handleFinishTest}
          onAbort={() => {
            setScreen({ kind: 'hub' });
            window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onPeekEpigrafe={handlePeekEpigrafe}
          onOpenInTemario={onOpenInTemario}
        />
      )}

      {screen.kind === 'results' && (
        <TestResultsView
          session={screen.session}
          temasById={temasById}
          initialFilter={screen.initialFilter}
          saving={savingSession}
          isHistoricalView={screen.isHistorical}
          onRetrySave={
            !screen.isHistorical
              ? () => void persistSessionData(screen.session)
              : undefined
          }
          onRepeatFailed={(qs) => void handleRepeatFailed(qs)}
          onBackToConfigurator={() => {
            setHubTab('configurar');
            setScreen({ kind: 'hub' });
            window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onBackToHistory={() => {
            setHubTab('historial');
            setScreen({ kind: 'hub' });
            window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onPeekEpigrafe={handlePeekEpigrafe}
          onOpenInTemario={onOpenInTemario}
          onFsrsEnqueued={onFsrsEnqueued}
        />
      )}

      {screen.kind === 'hub' && (
        <div
          className={
            hubTab === 'psicotecnicos' && psicoFocused
              ? ''
              : `mx-auto space-y-6 px-4 py-6 sm:px-6 sm:py-8 ${
                  hubTab === 'dominio' ? 'max-w-5xl' : 'max-w-3xl'
                }`
          }
        >
          {!(hubTab === 'psicotecnicos' && psicoFocused) && (
            <header className="space-y-4 border-b border-edge pb-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <h1 className="min-w-0 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                    Motor de Tests CAM
                  </h1>

                  <button
                    type="button"
                    onClick={() => {
                      void loadCatalog();
                      void loadHistory();
                      void loadAnalytics(true);
                    }}
                    aria-label="Actualizar banco, dominio e historial"
                    title="Actualizar banco, dominio e historial"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-auto sm:px-3"
                  >
                    <RefreshCw
                      className={`h-4 w-4 sm:h-3.5 sm:w-3.5 ${
                        analyticsLoading ? 'animate-spin' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="hidden sm:inline">Actualizar</span>
                  </button>
                </div>

                <p className="text-sm text-ink-secondary">
                  Corrección oficial con penalización{' '}
                  <span className="font-mono text-xs text-ink">-1/3</span> y
                  trazabilidad directa al epígrafe.
                </p>
              </div>

              {/* Sub-navegación interna: Nuevo test / Psicotécnicos / Dominio / Historial / Importar */}
              <nav
                aria-label="Secciones de Tests"
                className="grid grid-cols-6 gap-1.5 rounded-lg border border-edge bg-subtle p-1 sm:grid-cols-5"
              >
                <button
                  type="button"
                  onClick={() => {
                    setPsicoFocused(false);
                    setHubTab('configurar');
                  }}
                  aria-current={hubTab === 'configurar' ? 'page' : undefined}
                  className={`col-span-3 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:col-span-1 sm:text-sm ${
                    hubTab === 'configurar'
                      ? 'bg-surface text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Nuevo test</span>
                </button>

                <button
                  type="button"
                  onClick={() => setHubTab('psicotecnicos')}
                  aria-current={hubTab === 'psicotecnicos' ? 'page' : undefined}
                  className={`col-span-3 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors sm:col-span-1 sm:text-sm ${
                    hubTab === 'psicotecnicos'
                      ? 'bg-surface text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Brain className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Psicotécnicos</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPsicoFocused(false);
                    setHubTab('dominio');
                  }}
                  aria-current={hubTab === 'dominio' ? 'page' : undefined}
                  className={`col-span-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium transition-colors sm:col-span-1 sm:px-2 sm:text-sm ${
                    hubTab === 'dominio'
                      ? 'bg-surface text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <BarChart3 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Dominio</span>
                  {analyticsSnapshot?.globalMasteryPct !== null &&
                    analyticsSnapshot?.globalMasteryPct !== undefined && (
                      <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums md:inline">
                        {analyticsSnapshot.globalMasteryPct}%
                      </span>
                    )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPsicoFocused(false);
                    setHubTab('historial');
                  }}
                  aria-current={hubTab === 'historial' ? 'page' : undefined}
                  className={`col-span-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium transition-colors sm:col-span-1 sm:px-2 sm:text-sm ${
                    hubTab === 'historial'
                      ? 'bg-surface text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <History className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Historial</span>
                  {historySessions.length > 0 && (
                    <span className="hidden rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums md:inline">
                      {historySessions.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPsicoFocused(false);
                    setHubTab('importar');
                  }}
                  aria-current={hubTab === 'importar' ? 'page' : undefined}
                  className={`col-span-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium transition-colors sm:col-span-1 sm:px-2 sm:text-sm ${
                    hubTab === 'importar'
                      ? 'bg-surface text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <FileJson className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Importar</span>
                </button>
              </nav>
            </header>
          )}

          {hubTab === 'psicotecnicos' && (
            <PsicotecnicosView
              isActive={isActive && hubTab === 'psicotecnicos'}
              onFocusModeChange={setPsicoFocused}
            />
          )}

          {hubTab === 'configurar' && (
            <>
              <OptimalSessionBanner
                plan={analyticsSnapshot?.optimalSession ?? null}
                loading={analyticsLoading}
                starting={starting}
                onStartOptimal={() => void handleStartOptimalSession()}
                onOpenMasteryMap={() => setHubTab('dominio')}
              />

              {catalogState.status === 'loading' && (
                <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
                  <Loader2
                    className="h-4 w-4 animate-spin text-accent"
                    strokeWidth={1.75}
                  />
                  <span>Cargando banco de preguntas...</span>
                </div>
              )}

              {catalogState.status === 'error' && (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      strokeWidth={1.75}
                    />
                    <span>{catalogState.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadCatalog()}
                    className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Reintentar
                  </button>
                </div>
              )}

              {catalogState.status === 'ready' && (
                <TestConfigurator
                  catalog={catalogState.data}
                  config={config}
                  starting={starting}
                  startError={startError}
                  onChangeConfig={(next) => {
                    setStartError(null);
                    setConfig(next);
                  }}
                  onStartTest={() => void handleStartTest()}
                  onOpenImporter={() => setHubTab('importar')}
                />
              )}
            </>
          )}

          {hubTab === 'dominio' && (
            <>
              {startError && (
                <div
                  role="alert"
                  className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
                >
                  {startError}
                </div>
              )}
              <MasteryMapPanel
                snapshot={analyticsSnapshot}
                loading={analyticsLoading}
                error={analyticsError}
                starting={starting}
                onRefresh={() => void loadAnalytics(true)}
                onAttackTarget={(target) => void handleAttackTarget(target)}
                onOpenInTemario={onOpenInTemario}
              />
            </>
          )}

          {hubTab === 'historial' && (
            <TestHistoryView
              sessions={historySessions}
              loading={historyLoading}
              error={historyError}
              loadingSessionId={openingHistoryId}
              onRefresh={() => void loadHistory()}
              onOpenSession={(sesion, onlyFallos) =>
                void handleOpenHistorySession(sesion, onlyFallos)
              }
            />
          )}

          {hubTab === 'importar' && (
            <JsonImporterView
              onImported={() => {
                invalidateLearningAnalytics();
                void loadCatalog();
              }}
            />
          )}
        </div>
      )}

      <EpigrafeDrawer
        epigrafeId={drawerTarget?.epigrafeId ?? null}
        temaTitle={drawerTemaTitle}
        onClose={() => setDrawerTarget(null)}
        onOpenInTemario={onOpenInTemario}
      />
    </>
  );
}
