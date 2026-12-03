import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Clock,
  Eye,
  Play,
  Target,
  Timer,
  Trash2,
} from 'lucide-react';
import {
  formatDecimalEs,
  formatHumanDuration,
  formatSessionDate,
} from '../scoring';
import { generatePsicoSessionQuestions } from './generators';
import { PsicoResultsView, type PsicoReviewFilter } from './PsicoResultsView';
import { PsicoRunner } from './PsicoRunner';
import {
  buildPsicoSessionRecord,
  computePsicoGlobalAnalytics,
  deletePsicoSession,
  loadPsicoHistory,
  savePsicoSession,
} from './storage';
import {
  PSICO_APTITUD_META,
  PSICO_APTITUD_ORDER,
  PSICO_QUESTION_COUNTS,
  PSICO_SIMULACRO_MINUTES,
  PSICO_SIMULACRO_RESERVA,
  PSICO_SIMULACRO_TITULARES,
  PSICO_SIMULACRO_TOTAL,
  PSICO_TARGET_SEC_PER_QUESTION,
  type PsicoAnswerDraft,
  type PsicoAptitudId,
  type PsicoCorrectionMode,
  type PsicoQuestion,
  type PsicoReviewedItem,
  type PsicoSessionMode,
  type PsicoSessionRecord,
  type PsicoTrainingConfig,
} from './types';

interface PsicotecnicosViewProps {
  isActive: boolean;
  onFocusModeChange?: (focused: boolean) => void;
}

type PsicoScreen =
  | { kind: 'hub' }
  | {
      kind: 'running';
      runId: number;
      mode: PsicoSessionMode;
      correctionMode: PsicoCorrectionMode;
      questions: PsicoQuestion[];
      startedAtIso: string;
    }
  | {
      kind: 'results';
      session: PsicoSessionRecord;
      initialFilter: PsicoReviewFilter;
    };

const DEFAULT_TRAINING_CONFIG: PsicoTrainingConfig = {
  selectedAptitudes: [...PSICO_APTITUD_ORDER],
  questionCount: 20,
  correctionMode: 'estudio',
};

export function PsicotecnicosView({
  isActive,
  onFocusModeChange,
}: PsicotecnicosViewProps) {
  const [history, setHistory] = useState<PsicoSessionRecord[]>(() =>
    loadPsicoHistory()
  );
  const [config, setConfig] = useState<PsicoTrainingConfig>(
    DEFAULT_TRAINING_CONFIG
  );
  const [screen, setScreen] = useState<PsicoScreen>({ kind: 'hub' });
  const runSeqRef = useRef(0);

  useEffect(() => {
    onFocusModeChange?.(screen.kind !== 'hub');
  }, [screen.kind, onFocusModeChange]);

  const analytics = useMemo(
    () => computePsicoGlobalAnalytics(history),
    [history]
  );

  const launchSession = useCallback(
    (params: {
      mode: PsicoSessionMode;
      correctionMode: PsicoCorrectionMode;
      aptitudes?: PsicoAptitudId[];
      count?: number;
    }) => {
      const questions = generatePsicoSessionQuestions({
        mode: params.mode,
        aptitudes: params.aptitudes,
        count: params.count,
      });

      const runId = ++runSeqRef.current;
      setScreen({
        kind: 'running',
        runId,
        mode: params.mode,
        correctionMode: params.correctionMode,
        questions,
        startedAtIso: new Date().toISOString(),
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    []
  );

  const handleStartSimulacro = () => {
    launchSession({
      mode: 'simulacro_cam',
      correctionMode: 'examen',
    });
  };

  const handleStartTraining = () => {
    if (config.selectedAptitudes.length === 0) return;
    launchSession({
      mode: 'entrenamiento',
      correctionMode: config.correctionMode,
      aptitudes: config.selectedAptitudes,
      count: config.questionCount,
    });
  };

  const handleTrainSingleAptitud = useCallback(
    (aptitud: PsicoAptitudId) => {
      setConfig((prev) => ({
        ...prev,
        selectedAptitudes: [aptitud],
        questionCount: 20,
        correctionMode: 'estudio',
      }));
      launchSession({
        mode: 'entrenamiento',
        correctionMode: 'estudio',
        aptitudes: [aptitud],
        count: 20,
      });
    },
    [launchSession]
  );

  const handleFinishSession = useCallback(
    (result: {
      drafts: Record<string, PsicoAnswerDraft>;
      duracionSegundos: number;
    }) => {
      if (screen.kind !== 'running') return;

      const finishedAtIso = new Date().toISOString();
      const items: PsicoReviewedItem[] = screen.questions.map((question) => {
        const draft = result.drafts[question.id];
        const respuestaDada = draft?.respuesta ?? null;
        const esCorrecta =
          respuestaDada === null ? null : respuestaDada === question.correcta;

        return {
          question,
          respuestaDada,
          esCorrecta,
          marcadaDudosa: Boolean(draft?.marcadaDudosa),
          tiempoMs: draft?.tiempoMs ?? 0,
        };
      });

      const record = buildPsicoSessionRecord({
        modo: screen.mode,
        correctionMode: screen.correctionMode,
        createdAt: screen.startedAtIso,
        finishedAt: finishedAtIso,
        duracionSegundos: result.duracionSegundos,
        items,
      });

      const updatedHistory = savePsicoSession(record);
      setHistory(updatedHistory);
      setScreen({
        kind: 'results',
        session: record,
        initialFilter: 'todas',
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [screen]
  );

  const toggleAptitud = (apt: PsicoAptitudId) => {
    setConfig((prev) => {
      const exists = prev.selectedAptitudes.includes(apt);
      const next = exists
        ? prev.selectedAptitudes.filter((a) => a !== apt)
        : [...prev.selectedAptitudes, apt];
      return { ...prev, selectedAptitudes: next };
    });
  };

  const handleDeleteSession = (sessionId: string) => {
    setHistory(deletePsicoSession(sessionId));
  };

  if (screen.kind === 'running') {
    return (
      <PsicoRunner
        key={screen.runId}
        questions={screen.questions}
        mode={screen.mode}
        correctionMode={screen.correctionMode}
        isActive={isActive}
        onFinish={handleFinishSession}
        onAbort={() => {
          setScreen({ kind: 'hub' });
          window.scrollTo({ top: 0, behavior: 'auto' });
        }}
      />
    );
  }

  if (screen.kind === 'results') {
    return (
      <PsicoResultsView
        session={screen.session}
        initialFilter={screen.initialFilter}
        onBack={() => {
          setScreen({ kind: 'hub' });
          window.scrollTo({ top: 0, behavior: 'auto' });
        }}
        onTrainAptitud={handleTrainSingleAptitud}
      />
    );
  }

  const weakestMeta = PSICO_APTITUD_META[analytics.weakestAptitud];
  const avgPace = analytics.averageSecPerQuestion;
  const paceColor =
    avgPace === null
      ? 'text-ink-muted'
      : avgPace <= PSICO_TARGET_SEC_PER_QUESTION
        ? 'text-[#15803D] dark:text-[#86EFAC]'
        : avgPace <= 75
          ? 'text-[#92400E] dark:text-[#FCD34D]'
          : 'text-[#B91C1C] dark:text-[#FCA5A5]';

  return (
    <div className="space-y-6">
      {/* 1. Panel compacto de analítica y diagnóstico por 6 aptitudes */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="grid grid-cols-3 divide-x divide-edge">
          <div className="p-3.5 sm:p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Nota media CAM
            </div>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-lg font-semibold text-ink sm:text-xl">
                {analytics.averageNotaCam !== null
                  ? formatDecimalEs(analytics.averageNotaCam, 2)
                  : '—'}
              </span>
              <span className="text-xs text-ink-muted">/ 10</span>
            </div>
            <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {analytics.totalSessions}{' '}
              {analytics.totalSessions === 1 ? 'sesión' : 'sesiones'}
            </div>
          </div>

          <div className="p-3.5 sm:p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Velocidad media
            </div>
            <div
              className={`mt-1 font-mono text-lg font-semibold tabular-nums sm:text-xl ${paceColor}`}
            >
              {avgPace !== null ? `${formatDecimalEs(avgPace, 1)} s` : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              Obj. {PSICO_TARGET_SEC_PER_QUESTION} s/preg
            </div>
          </div>

          <div className="p-3.5 sm:p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Precisión global
            </div>
            <div className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums sm:text-xl">
              {analytics.globalAccuracyPct !== null
                ? `${analytics.globalAccuracyPct}%`
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {analytics.totalQuestions} ítems
            </div>
          </div>
        </div>

        {/* Barras de precisión de las 6 aptitudes */}
        <div className="space-y-3 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Precisión y ritmo por aptitud
            </h2>
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              Meta ≤ {PSICO_TARGET_SEC_PER_QUESTION}s
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {analytics.aptitudStats.map((stat) => {
              const meta = PSICO_APTITUD_META[stat.aptitud];
              const isWeakest = stat.aptitud === analytics.weakestAptitud;
              const pct = stat.precisionPct;
              const sec =
                stat.avgTimeMs !== null ? stat.avgTimeMs / 1000 : null;
              const barColor =
                pct === null
                  ? 'bg-edge'
                  : pct >= 75
                    ? 'bg-[#15803D] dark:bg-[#86EFAC]'
                    : pct >= 50
                      ? 'bg-[#92400E] dark:bg-[#FCD34D]'
                      : 'bg-[#B91C1C] dark:bg-[#FCA5A5]';

              return (
                <div
                  key={stat.aptitud}
                  className="space-y-1.5 rounded-md bg-subtle px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
                        {meta.code}
                      </span>
                      <span className="truncate text-xs font-medium text-ink">
                        {meta.shortLabel}
                      </span>
                      {isWeakest && analytics.totalSessions > 0 && (
                        <span className="shrink-0 rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-medium text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]">
                          Prioridad
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-xs font-semibold text-ink tabular-nums">
                      {pct !== null ? `${pct}%` : '—'}
                    </span>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className={`h-full transition-all ${barColor}`}
                      style={{ width: `${pct ?? 0}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between font-mono text-[11px] text-ink-muted tabular-nums">
                    <span>{stat.total} ítems</span>
                    <span>
                      {sec !== null
                        ? `${formatDecimalEs(sec, 1)} s/preg`
                        : 'Sin datos'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Botón directo: Entrenar aptitud más débil */}
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-ink">
              Foco recomendado: {weakestMeta.label}
            </div>
            <p className="text-xs text-ink-muted">
              {analytics.totalSessions === 0
                ? 'Empieza con 20 ítems en modo Estudio para calibrar tu perfil.'
                : analytics.weakestReason === 'unpracticed'
                  ? 'Aptitud aún sin muestra registrada en tu historial.'
                  : analytics.weakestReason === 'slowest_pace'
                    ? 'Ritmo superior al objetivo de 60 s/pregunta.'
                    : 'Menor porcentaje de acierto acumulado entre las 6 aptitudes.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => handleTrainSingleAptitud(analytics.weakestAptitud)}
            className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-md border border-edge-strong bg-canvas px-4 text-sm font-semibold text-ink transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Target className="h-4 w-4 text-accent dark:text-red-400" strokeWidth={1.75} />
            <span>Entrenar aptitud más débil</span>
          </button>
        </div>
      </section>

      {/* 2. Modo Simulacro Oficial CAM (40 + 4 · 44:00 min) */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="space-y-2 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-ink">
              Simulacro Oficial CAM
            </h2>
            <span className="rounded bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-ink tabular-nums">
              {PSICO_SIMULACRO_TITULARES}+{PSICO_SIMULACRO_RESERVA} ·{' '}
              {PSICO_SIMULACRO_MINUTES}:00 min
            </span>
          </div>
          <p className="text-sm text-ink-secondary">
            Ejercicio completo en condiciones reales de tribunal: {PSICO_SIMULACRO_TOTAL}{' '}
            preguntas ({PSICO_SIMULACRO_TITULARES} titulares y {PSICO_SIMULACRO_RESERVA} de
            reserva) repartidas en las 6 aptitudes, cronómetro global de{' '}
            <span className="font-mono text-xs text-ink tabular-nums">44:00</span>,
            posibilidad explícita de dejar en blanco y corrección oficial{' '}
            <span className="font-mono text-xs text-ink">A − F/3</span> al finalizar.
          </p>
        </div>

        <div className="p-4 sm:px-5">
          <button
            type="button"
            onClick={handleStartSimulacro}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            <Timer className="h-4 w-4" strokeWidth={1.75} />
            <span>
              Iniciar Simulacro Oficial CAM ({PSICO_SIMULACRO_TOTAL} preguntas ·{' '}
              {PSICO_SIMULACRO_MINUTES}:00)
            </span>
          </button>
        </div>
      </section>

      {/* 3. Modo Entrenamiento Dirigido */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-ink">
                Entrenamiento Dirigido
              </h2>
              <p className="text-xs text-ink-secondary">
                Selecciona una o varias aptitudes, volumen de preguntas y tipo de
                corrección.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    selectedAptitudes: [...PSICO_APTITUD_ORDER],
                  }))
                }
                className="font-medium text-ink-secondary hover:text-ink"
              >
                Todas
              </button>
              <span className="text-ink-muted">·</span>
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    selectedAptitudes: [],
                  }))
                }
                className="font-medium text-ink-secondary hover:text-ink"
              >
                Limpiar
              </button>
            </div>
          </div>

          {/* Selector de las 6 aptitudes */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PSICO_APTITUD_ORDER.map((aptId) => {
              const meta = PSICO_APTITUD_META[aptId];
              const selected = config.selectedAptitudes.includes(aptId);
              return (
                <button
                  key={aptId}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleAptitud(aptId)}
                  className={`flex min-h-12 items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    selected
                      ? 'border-edge-strong bg-subtle text-ink'
                      : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      selected
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge-strong bg-surface'
                    }`}
                  >
                    {selected && <Check className="h-3 w-3" strokeWidth={2.25} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-semibold text-ink-muted">
                        {meta.code}
                      </span>
                      <span className="truncate text-sm font-medium text-ink">
                        {meta.shortLabel}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-ink-muted">
                      {meta.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Número de preguntas + Modo Estudio/Examen */}
          <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                N.º de preguntas
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {PSICO_QUESTION_COUNTS.map((count) => {
                  const active = config.questionCount === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setConfig((prev) => ({ ...prev, questionCount: count }))
                      }
                      className={`min-h-11 rounded-md border font-mono text-sm font-semibold tabular-nums transition-colors ${
                        active
                          ? 'border-accent bg-subtle text-ink ring-1 ring-accent'
                          : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Corrección
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={config.correctionMode === 'estudio'}
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, correctionMode: 'estudio' }))
                  }
                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors sm:text-sm ${
                    config.correctionMode === 'estudio'
                      ? 'border-accent bg-subtle font-semibold text-ink ring-1 ring-accent'
                      : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
                  }`}
                >
                  <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Estudio</span>
                </button>
                <button
                  type="button"
                  aria-pressed={config.correctionMode === 'examen'}
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, correctionMode: 'examen' }))
                  }
                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors sm:text-sm ${
                    config.correctionMode === 'examen'
                      ? 'border-accent bg-subtle font-semibold text-ink ring-1 ring-accent'
                      : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
                  }`}
                >
                  <Clock className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Examen</span>
                </button>
              </div>
            </div>
          </div>

          <p className="text-xs text-ink-muted">
            {config.correctionMode === 'estudio'
              ? 'Modo Estudio: corrección inmediata tras cada ítem con la regla matemática o lógica paso a paso.'
              : `Modo Examen: corrección al finalizar con temporizador al ritmo oficial CAM (${config.questionCount}:00 min).`}
          </p>
        </div>

        <div className="p-4 sm:px-5">
          {config.selectedAptitudes.length === 0 && (
            <div className="mb-3 flex items-center gap-2 rounded-md bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Selecciona al menos una aptitud para iniciar el entrenamiento.</span>
            </div>
          )}

          <button
            type="button"
            disabled={config.selectedAptitudes.length === 0}
            onClick={handleStartTraining}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-ink px-4 text-sm font-semibold text-canvas transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Play className="h-4 w-4" strokeWidth={1.75} />
            <span className="tabular-nums">
              Comenzar entrenamiento ({config.questionCount} preg. ·{' '}
              {config.selectedAptitudes.length}{' '}
              {config.selectedAptitudes.length === 1 ? 'aptitud' : 'aptitudes'})
            </span>
          </button>
        </div>
      </section>

      {/* 4. Historial reciente en localStorage */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="flex items-center justify-between px-4 py-3 sm:px-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Historial reciente de psicotécnicos
          </h2>
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            {history.length} guardadas
          </span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-center text-sm text-ink-secondary">
            Aún no has completado ninguna sesión de psicotécnicos. Tus resultados
            se guardan localmente en este dispositivo.
          </div>
        ) : (
          history.map((session) => {
            const paceSec = session.avgTimeMs / 1000;
            return (
              <div
                key={session.id}
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-semibold text-ink tabular-nums">
                      {formatDecimalEs(session.score.notaSobre10, 2)}
                      <span className="text-xs font-normal text-ink-muted">
                        {' '}
                        / 10
                      </span>
                    </span>
                    <span className="rounded bg-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary">
                      {session.modo === 'simulacro_cam'
                        ? 'Simulacro CAM 40+4'
                        : `Entrenamiento (${session.score.total})`}
                    </span>
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      {formatSessionDate(session.finishedAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-ink-muted tabular-nums">
                    <span className="text-[#15803D] dark:text-[#86EFAC]">
                      {session.score.aciertos}A
                    </span>
                    <span className="text-[#B91C1C] dark:text-[#FCA5A5]">
                      {session.score.fallos}F
                    </span>
                    <span>{session.score.blancos}B</span>
                    <span>·</span>
                    <span>{formatDecimalEs(paceSec, 1)} s/preg</span>
                    <span>·</span>
                    <span>{formatHumanDuration(session.duracionSegundos)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {session.score.fallos > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setScreen({
                          kind: 'results',
                          session,
                          initialFilter: 'fallos',
                        });
                        window.scrollTo({ top: 0, behavior: 'auto' });
                      }}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 text-xs font-medium text-[#B91C1C] transition-colors hover:opacity-90 dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
                    >
                      <span>Revisar fallos ({session.score.fallos})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setScreen({
                        kind: 'results',
                        session,
                        initialFilter: 'todas',
                      });
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-canvas px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
                  >
                    <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Detalle</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteSession(session.id)}
                    aria-label="Eliminar sesión del historial"
                    title="Eliminar sesión del historial"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-edge bg-canvas text-ink-muted transition-colors hover:border-edge-strong hover:text-[#B91C1C] dark:hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
