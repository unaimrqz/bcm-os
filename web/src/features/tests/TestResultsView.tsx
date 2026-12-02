import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CircleSlash,
  Clock,
  ExternalLink,
  Flag,
  Gauge,
  Layers,
  Loader2,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { Pregunta, Tema } from '../../lib/database.types';
import {
  enqueueQuestionsToFsrs,
  type EnqueueQuestionsResult,
} from '../../lib/fsrs';
import {
  computeMetacognitiveCalibration,
  formatAvgSeconds,
  invalidateLearningAnalytics,
} from '../../lib/learningEngine';
import {
  computeSessionBreakdowns,
  formatDecimalEs,
  formatHumanDuration,
  formatMsShort,
  formatSessionDate,
  summarizeReviewedItems,
} from './scoring';
import {
  OPCION_LETTERS,
  ORIGEN_LABELS,
  SESION_MODO_LABELS,
  formatTemaNumber,
  getPreguntaOptionText,
  type CompletedSessionData,
  type ReviewedQuestionItem,
} from './types';

export type ReviewFilter =
  | 'todas'
  | 'fallos'
  | 'blancos'
  | 'dudosas'
  | 'aciertos';

interface TestResultsViewProps {
  session: CompletedSessionData;
  temasById: Map<number, Tema>;
  initialFilter?: ReviewFilter;
  saving?: boolean;
  isHistoricalView?: boolean;
  onRetrySave?: () => void;
  onRepeatFailed?: (failedQuestions: Pregunta[]) => void;
  onBackToConfigurator: () => void;
  onBackToHistory?: () => void;
  onPeekEpigrafe: (epigrafeId: string, temaId: number) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
  onFsrsEnqueued?: () => void;
}

export function TestResultsView({
  session,
  temasById,
  initialFilter = 'todas',
  saving = false,
  isHistoricalView = false,
  onRetrySave,
  onRepeatFailed,
  onBackToConfigurator,
  onBackToHistory,
  onPeekEpigrafe,
  onOpenInTemario,
  onFsrsEnqueued,
}: TestResultsViewProps) {
  const score = useMemo(
    () => summarizeReviewedItems(session.items),
    [session.items]
  );

  const breakdowns = useMemo(
    () => computeSessionBreakdowns(session.items, temasById),
    [session.items, temasById]
  );

  const calibration = useMemo(
    () =>
      computeMetacognitiveCalibration(
        session.items.map((item) => ({
          preguntaId: item.pregunta.id,
          respuestaDada: item.respuestaDada,
          esCorrecta: item.esCorrecta,
          marcadaDudosa: item.marcadaDudosa,
          tiempoMs: item.tiempoMs,
        }))
      ),
    [session.items]
  );

  const [breakdownTab, setBreakdownTab] = useState<'tema' | 'epigrafe'>('tema');
  const [filter, setFilter] = useState<ReviewFilter>(() => {
    if (initialFilter === 'fallos' && score.fallos === 0) return 'todas';
    return initialFilter;
  });

  const [fsrsStatus, setFsrsStatus] = useState<
    | { kind: 'idle' }
    | { kind: 'sending' }
    | { kind: 'done'; result: EnqueueQuestionsResult }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  useEffect(() => {
    setFsrsStatus({ kind: 'idle' });
  }, [session.sesionId, session.finishedAt]);

  const doubtfulCount = useMemo(
    () => session.items.filter((i) => i.marcadaDudosa).length,
    [session.items]
  );

  const filteredItems = useMemo(() => {
    return session.items
      .map((item, idx) => ({ item, index: idx + 1 }))
      .filter(({ item }) => {
        switch (filter) {
          case 'fallos':
            return item.respuestaDada !== null && !item.esCorrecta;
          case 'blancos':
            return item.respuestaDada === null;
          case 'dudosas':
            return item.marcadaDudosa;
          case 'aciertos':
            return item.respuestaDada !== null && Boolean(item.esCorrecta);
          case 'todas':
            return true;
        }
      });
  }, [session.items, filter]);

  const failedQuestions = useMemo(
    () =>
      session.items
        .filter((i) => i.respuestaDada !== null && !i.esCorrecta)
        .map((i) => i.pregunta),
    [session.items]
  );

  const fsrsCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ preguntaId: string; epigrafeId: string | null }> = [];
    for (const item of session.items) {
      const isFailed = item.respuestaDada !== null && !item.esCorrecta;
      if (!isFailed && !item.marcadaDudosa) continue;
      if (seen.has(item.pregunta.id)) continue;
      seen.add(item.pregunta.id);
      list.push({
        preguntaId: item.pregunta.id,
        epigrafeId: item.pregunta.epigrafe_id,
      });
    }
    return list;
  }, [session.items]);

  const handleSendToFsrs = async () => {
    if (fsrsCandidates.length === 0 || fsrsStatus.kind === 'sending') return;
    setFsrsStatus({ kind: 'sending' });
    try {
      const result = await enqueueQuestionsToFsrs(fsrsCandidates);
      setFsrsStatus({ kind: 'done', result });
      invalidateLearningAnalytics();
      onFsrsEnqueued?.();
    } catch (err) {
      setFsrsStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudieron enviar las preguntas a FSRS.',
      });
    }
  };

  const filterOptions: Array<{
    key: ReviewFilter;
    label: string;
    count: number;
  }> = [
    { key: 'todas', label: 'Todas', count: score.total },
    { key: 'fallos', label: 'Fallos', count: score.fallos },
    { key: 'blancos', label: 'En blanco', count: score.blancos },
    { key: 'dudosas', label: 'Dudosas', count: doubtfulCount },
    { key: 'aciertos', label: 'Aciertos', count: score.aciertos },
  ];

  const activeBreakdownRows =
    breakdownTab === 'tema' ? breakdowns.byTema : breakdowns.byEpigrafe;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      {/* Cabecera de navegación */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={
            isHistoricalView && onBackToHistory
              ? onBackToHistory
              : onBackToConfigurator
          }
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>
            {isHistoricalView ? 'Volver al historial' : 'Nuevo test'}
          </span>
        </button>

        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <span className="rounded-md bg-subtle px-2 py-0.5 font-medium text-ink-secondary">
            {SESION_MODO_LABELS[session.modo]}
          </span>
          <span className="font-mono tabular-nums">
            {formatSessionDate(session.finishedAt || session.createdAt)}
          </span>
        </div>
      </div>

      {/* Marcador oficial CAM */}
      <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Nota oficial CAM (penalización -1/3)
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-semibold tracking-tight text-ink tabular-nums sm:text-4xl">
                {formatDecimalEs(score.notaSobre10, 2)}
              </span>
              <span className="font-mono text-base text-ink-muted tabular-nums">
                / 10
              </span>
            </div>
            <p className="mt-1.5 font-mono text-xs text-ink-secondary tabular-nums">
              Puntuación neta: {score.aciertos} − {score.fallos}/3 ={' '}
              <strong className="text-ink">
                {formatDecimalEs(score.puntuacionNeta, 2)}
              </strong>{' '}
              / {score.total}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isHistoricalView && (
              <>
                {saving ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-subtle px-2.5 py-1 text-xs text-ink-secondary">
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.75}
                    />
                    Guardando en Supabase...
                  </span>
                ) : session.saved ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[#F0FDF4] px-2.5 py-1 text-xs font-medium text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Guardado en Supabase
                  </span>
                ) : session.saveError ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[#FEF2F2] px-2.5 py-1 text-xs font-medium text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]">
                      <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Error al guardar
                    </span>
                    {onRetrySave && (
                      <button
                        type="button"
                        onClick={onRetrySave}
                        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink hover:bg-subtle"
                      >
                        <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
                        Reintentar
                      </button>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        {/* Métricas clave */}
        <dl className="grid grid-cols-2 divide-y divide-edge sm:grid-cols-5 sm:divide-y-0 sm:divide-x">
          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">Aciertos</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold text-[#15803D] tabular-nums dark:text-[#86EFAC]">
              {score.aciertos}
            </dd>
          </div>
          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">Fallos</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold text-[#B91C1C] tabular-nums dark:text-[#FCA5A5]">
              {score.fallos}
            </dd>
          </div>
          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">
              En blanco
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold text-ink-secondary tabular-nums">
              {score.blancos}
            </dd>
          </div>
          <div className="p-3.5">
            <dt className="text-[11px] font-medium text-ink-muted">
              % Acierto
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold text-ink tabular-nums">
              {formatDecimalEs(score.porcentajeAcierto, 1)}%
            </dd>
          </div>
          <div className="col-span-2 p-3.5 sm:col-span-1">
            <dt className="text-[11px] font-medium text-ink-muted">Tiempo</dt>
            <dd className="mt-0.5 inline-flex items-center gap-1 font-mono text-lg font-semibold text-ink tabular-nums">
              <Clock
                className="h-3.5 w-3.5 text-ink-muted"
                strokeWidth={1.75}
              />
              <span>{formatHumanDuration(session.duracionSegundos)}</span>
            </dd>
          </div>
        </dl>

        {session.saveError && (
          <div className="bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]">
            {session.saveError}
          </div>
        )}
      </section>

      {/* Acciones rápidas tras corregir */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-2">
          {failedQuestions.length > 0 && onRepeatFailed && (
            <button
              type="button"
              onClick={() => onRepeatFailed(failedQuestions)}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
              <span className="tabular-nums">
                Repetir solo fallos ({failedQuestions.length})
              </span>
            </button>
          )}

          {fsrsCandidates.length > 0 && (
            <button
              type="button"
              disabled={fsrsStatus.kind === 'sending'}
              onClick={() => void handleSendToFsrs()}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${
                fsrsStatus.kind === 'done'
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]'
                  : 'border-edge bg-surface text-ink hover:border-edge-strong hover:bg-subtle'
              }`}
            >
              {fsrsStatus.kind === 'sending' ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : fsrsStatus.kind === 'done' ? (
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Layers
                  className="h-4 w-4 text-accent dark:text-red-400"
                  strokeWidth={1.75}
                />
              )}
              <span className="tabular-nums">
                {fsrsStatus.kind === 'sending'
                  ? 'Enviando a FSRS...'
                  : fsrsStatus.kind === 'done'
                    ? 'Enviado a FSRS'
                    : `Enviar fallos y dudosas a FSRS (${fsrsCandidates.length})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onBackToConfigurator}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Configurar nuevo test</span>
          </button>
        </div>

        {fsrsStatus.kind === 'done' && (
          <div className="flex items-center gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2 text-xs text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span className="font-mono tabular-nums">
              {fsrsStatus.result.added > 0
                ? `${fsrsStatus.result.added} ${
                    fsrsStatus.result.added === 1
                      ? 'pregunta añadida'
                      : 'preguntas añadidas'
                  } a la cola FSRS`
                : 'Todas las preguntas ya estaban en la cola FSRS'}
              {fsrsStatus.result.added > 0 &&
              fsrsStatus.result.alreadyInQueue > 0
                ? ` · ${fsrsStatus.result.alreadyInQueue} ya en cola`
                : ''}
              .
            </span>
          </div>
        )}

        {fsrsStatus.kind === 'error' && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>{fsrsStatus.message}</span>
          </div>
        )}
      </div>

      {/* Calibración Metacognitiva (fluidez + efecto hipercorrección) */}
      {session.items.length > 0 && (
        <section
          aria-label="Calibración Metacognitiva"
          className="rounded-lg border border-edge bg-surface divide-y divide-edge"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2">
              <Gauge
                className="h-4 w-4 text-accent dark:text-red-400"
                strokeWidth={1.75}
              />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Calibración Metacognitiva
              </h2>
            </div>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              Media: {formatAvgSeconds(calibration.avgTimeMs)} / preg.
            </span>
          </div>

          <dl className="grid grid-cols-2 divide-y divide-edge sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
            <div className="p-3.5">
              <dt className="text-[11px] font-medium text-ink-muted">
                Aciertos rápidos
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span className="font-mono text-lg font-semibold text-[#15803D] tabular-nums dark:text-[#86EFAC]">
                  {calibration.fastConfidentCorrect}
                </span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {calibration.fastHitSharePct !== null
                    ? `${calibration.fastHitSharePct}%`
                    : '≤25s'}
                </span>
              </dd>
            </div>

            <div className="border-l border-edge p-3.5 sm:border-l-0">
              <dt className="text-[11px] font-medium text-ink-muted">
                Aciertos lentos / dudosos
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span className="font-mono text-lg font-semibold text-[#92400E] tabular-nums dark:text-[#FCD34D]">
                  {calibration.slowOrDoubtfulCorrect}
                </span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  &gt;25s / duda
                </span>
              </dd>
            </div>

            <div className="p-3.5">
              <dt className="text-[11px] font-medium text-ink-muted">
                Fallos alta confianza
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-lg font-semibold tabular-nums ${
                    calibration.highConfidenceErrors > 0
                      ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                      : 'text-ink-muted'
                  }`}
                >
                  {calibration.highConfidenceErrors}
                </span>
                <span className="font-mono text-[11px] text-ink-muted">
                  hipercorr.
                </span>
              </dd>
            </div>

            <div className="border-l border-edge p-3.5 sm:border-l-0">
              <dt className="text-[11px] font-medium text-ink-muted">
                Fallos dudosos
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span className="font-mono text-lg font-semibold text-ink-secondary tabular-nums">
                  {calibration.doubtfulErrors}
                </span>
                {calibration.avgErrorTimeMs !== null && (
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {formatAvgSeconds(calibration.avgErrorTimeMs)}
                  </span>
                )}
              </dd>
            </div>
          </dl>

          {calibration.highConfidenceErrors > 0 && (
            <div className="flex items-start gap-2 bg-[#FEF2F2]/70 px-4 py-2.5 text-xs text-[#B91C1C] dark:bg-[#261315]/70 dark:text-[#FCA5A5]">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>
                <strong className="font-mono tabular-nums">
                  {calibration.highConfidenceErrors}
                </strong>{' '}
                {calibration.highConfidenceErrors === 1
                  ? 'fallo cometido sin marcar duda (exceso de confianza)'
                  : 'fallos cometidos sin marcar duda (exceso de confianza)'}
                : prioridad máxima por efecto hipercorrección en tu próxima
                Sesión Óptima y cola FSRS.
              </span>
            </div>
          )}
        </section>
      )}

      {/* Desglose por Tema / Epígrafe */}
      {session.items.length > 0 && (
        <section className="rounded-lg border border-edge bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Desglose de resultados
            </h2>
            <div className="inline-flex rounded-md border border-edge bg-canvas p-0.5">
              <button
                type="button"
                onClick={() => setBreakdownTab('tema')}
                className={`min-h-8 rounded px-2.5 text-xs font-medium transition-colors ${
                  breakdownTab === 'tema'
                    ? 'bg-surface text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Por tema ({breakdowns.byTema.length})
              </button>
              <button
                type="button"
                onClick={() => setBreakdownTab('epigrafe')}
                className={`min-h-8 rounded px-2.5 text-xs font-medium transition-colors ${
                  breakdownTab === 'epigrafe'
                    ? 'bg-surface text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Por epígrafe ({breakdowns.byEpigrafe.length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-edge">
            {activeBreakdownRows.map((row) => (
              <div
                key={row.key}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="shrink-0 font-mono text-xs font-semibold text-ink-muted tabular-nums">
                      {row.code}
                    </span>
                    <span className="truncate text-sm font-medium text-ink">
                      {row.label}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
                  <span className="text-[#15803D] dark:text-[#86EFAC]">
                    {row.aciertos}A
                  </span>
                  <span className="text-[#B91C1C] dark:text-[#FCA5A5]">
                    {row.fallos}F
                  </span>
                  <span className="text-ink-muted">{row.blancos}B</span>
                  <span className="rounded bg-subtle px-2 py-0.5 font-semibold text-ink">
                    {formatDecimalEs(row.notaSobre10, 2)}/10
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Revisión detallada de preguntas */}
      <section className="space-y-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Revisión de preguntas
          </h2>

          <div className="flex flex-wrap gap-1.5">
            {filterOptions.map((opt) => {
              const active = filter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setFilter(opt.key)}
                  aria-pressed={active}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-accent bg-surface text-ink'
                      : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="rounded-lg border border-edge bg-surface px-4 py-10 text-center text-sm text-ink-secondary">
            No hay preguntas en la categoría seleccionada.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredItems.map(({ item, index }) => (
              <ReviewedQuestionCard
                key={`${item.pregunta.id}-${index}`}
                item={item}
                index={index}
                onPeekEpigrafe={onPeekEpigrafe}
                onOpenInTemario={onOpenInTemario}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface ReviewedQuestionCardProps {
  item: ReviewedQuestionItem;
  index: number;
  onPeekEpigrafe: (epigrafeId: string, temaId: number) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

function ReviewedQuestionCard({
  item,
  index,
  onPeekEpigrafe,
  onOpenInTemario,
}: ReviewedQuestionCardProps) {
  const { pregunta, epigrafe, respuestaDada, esCorrecta, marcadaDudosa } = item;

  const isBlank = respuestaDada === null;
  const isCorrect = !isBlank && Boolean(esCorrecta);

  return (
    <article className="rounded-lg border border-edge bg-surface divide-y divide-edge">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-semibold text-ink tabular-nums">
            #{String(index).padStart(2, '0')}
          </span>

          {isBlank ? (
            <span className="inline-flex items-center gap-1 rounded bg-subtle px-2 py-0.5 font-medium text-ink-secondary">
              <CircleSlash className="h-3 w-3" strokeWidth={1.75} />
              En blanco
            </span>
          ) : isCorrect ? (
            <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2 py-0.5 font-medium text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]">
              <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
              Acierto ({respuestaDada})
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1 rounded bg-[#FEF2F2] px-2 py-0.5 font-medium text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]">
                <XCircle className="h-3 w-3" strokeWidth={1.75} />
                Fallo ({respuestaDada} → {pregunta.correcta})
              </span>
              {!marcadaDudosa && (
                <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]">
                  <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                  Alta confianza
                </span>
              )}
            </>
          )}

          {marcadaDudosa && (
            <span className="inline-flex items-center gap-1 rounded bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
              <Flag className="h-3 w-3" strokeWidth={1.75} />
              Dudosa
            </span>
          )}

          {pregunta.es_trampa_literal && (
            <span className="inline-flex items-center gap-1 rounded bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
              <ShieldAlert className="h-3 w-3" strokeWidth={1.75} />
              Trampa literal
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono text-ink-muted tabular-nums">
          <span>T{formatTemaNumber(pregunta.tema_id)}</span>
          {epigrafe && <span>· {epigrafe.codigo_jerarquico}</span>}
          <span>· {ORIGEN_LABELS[pregunta.origen]}</span>
          {item.tiempoMs !== null && (
            <span>· {formatMsShort(item.tiempoMs)}</span>
          )}
        </div>
      </header>

      <div className="space-y-3.5 px-4 py-4">
        <p className="text-[15px] font-medium leading-relaxed text-ink">
          {pregunta.enunciado}
        </p>

        <ul className="space-y-1.5">
          {OPCION_LETTERS.map((letter) => {
            const text = getPreguntaOptionText(pregunta, letter);
            const isCorrectOpt = pregunta.correcta === letter;
            const isChosenOpt = respuestaDada === letter;

            let rowClass = 'bg-canvas text-ink-secondary';
            if (isCorrectOpt) {
              rowClass =
                'bg-[#F0FDF4] text-[#15803D] font-medium dark:bg-[#102217] dark:text-[#86EFAC]';
            } else if (isChosenOpt && !isCorrectOpt) {
              rowClass =
                'bg-[#FEF2F2] text-[#B91C1C] font-medium dark:bg-[#261315] dark:text-[#FCA5A5]';
            }

            return (
              <li
                key={letter}
                className={`flex items-start gap-2.5 rounded-md px-3 py-2 text-sm ${rowClass}`}
              >
                <span className="shrink-0 font-mono text-xs font-semibold">
                  {letter})
                </span>
                <span className="min-w-0 flex-1 leading-snug">{text}</span>
              </li>
            );
          })}
        </ul>

        <div className="space-y-2.5 pt-1">
          <div className="text-sm leading-relaxed text-ink-secondary">
            <span className="font-semibold text-ink">Explicación: </span>
            {pregunta.explicacion}
          </div>

          {pregunta.cita_literal?.trim() && (
            <blockquote className="rounded-r-md border-l-[3px] border-l-edge-strong bg-subtle px-3.5 py-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <Quote className="h-3 w-3" strokeWidth={1.75} />
                <span>Cita literal oficial</span>
              </div>
              <p className="text-sm leading-relaxed text-ink-secondary">
                «{pregunta.cita_literal.trim()}»
              </p>
            </blockquote>
          )}

          {pregunta.epigrafe_id && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-ink-muted">
                <span className="font-mono font-semibold text-ink-secondary tabular-nums">
                  Tema {formatTemaNumber(pregunta.tema_id)}
                  {epigrafe ? ` · ${epigrafe.codigo_jerarquico}` : ''}
                </span>
                {epigrafe ? ` — ${epigrafe.titulo}` : ''}
              </span>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onPeekEpigrafe(pregunta.epigrafe_id!, pregunta.tema_id)
                  }
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle"
                >
                  <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Ver en Temario</span>
                </button>

                {onOpenInTemario && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenInTemario(pregunta.tema_id, pregunta.epigrafe_id!)
                    }
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
                  >
                    <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Abrir módulo</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
