import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  Clock,
  ExternalLink,
  Flag,
  Grid2x2,
  Quote,
  Send,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import type { OpcionRespuesta, Pregunta } from '../../lib/database.types';
import { formatMinutesSeconds } from './scoring';
import {
  OPCION_LETTERS,
  ORIGEN_LABELS,
  SIMULACRO_CAM_MINUTES,
  formatTemaNumber,
  getPreguntaOptionText,
  type AnswerDraft,
  type CorrectionMode,
  type EpigrafeMeta,
  type TestSelectionMode,
} from './types';

interface TestRunnerProps {
  questions: Pregunta[];
  epigrafesMap: Map<string, EpigrafeMeta>;
  correctionMode: CorrectionMode;
  selectionMode: TestSelectionMode;
  isActive: boolean;
  onFinish: (result: {
    drafts: Record<string, AnswerDraft>;
    duracionSegundos: number;
  }) => void;
  onAbort: () => void;
  onPeekEpigrafe: (epigrafeId: string, temaId: number) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

function createInitialDrafts(
  questions: readonly Pregunta[]
): Record<string, AnswerDraft> {
  const drafts: Record<string, AnswerDraft> = {};
  for (const q of questions) {
    drafts[q.id] = {
      respuesta: null,
      marcadaDudosa: false,
      confirmed: false,
      tiempoMs: 0,
    };
  }
  return drafts;
}

export function TestRunner({
  questions,
  epigrafesMap,
  correctionMode,
  selectionMode,
  isActive,
  onFinish,
  onAbort,
  onPeekEpigrafe,
  onOpenInTemario,
}: TestRunnerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, AnswerDraft>>(() =>
    createInitialDrafts(questions)
  );
  const [gridOpen, setGridOpen] = useState(false);
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);
  const [confirmAbortOpen, setConfirmAbortOpen] = useState(false);

  const examDurationSeconds = useMemo(() => {
    if (selectionMode === 'simulacro_cam') {
      return SIMULACRO_CAM_MINUTES * 60;
    }
    // Ritmo oficial CAM: 1 minuto por pregunta en modo Examen
    return Math.max(60, questions.length * 60);
  }, [selectionMode, questions.length]);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [currentQuestionLiveSec, setCurrentQuestionLiveSec] = useState(0);

  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  const elapsedSecondsRef = useRef(elapsedSeconds);
  elapsedSecondsRef.current = elapsedSeconds;

  const questionStartMsRef = useRef<number | null>(Date.now());
  const submittedRef = useRef(false);

  const currentQuestion = questions[currentIndex];
  const currentDraft = drafts[currentQuestion.id];
  const currentEpigrafe = currentQuestion.epigrafe_id
    ? (epigrafesMap.get(currentQuestion.epigrafe_id) ?? null)
    : null;

  const flushCurrentQuestionTime = useCallback((): Record<
    string,
    AnswerDraft
  > => {
    const startMs = questionStartMsRef.current;
    const q = questions[currentIndexRef.current];
    if (!q || startMs === null) {
      return draftsRef.current;
    }

    const existing = draftsRef.current[q.id];
    const delta = Math.max(0, Date.now() - startMs);
    questionStartMsRef.current = Date.now();

    if (!existing || (correctionMode === 'estudio' && existing.confirmed)) {
      return draftsRef.current;
    }

    const updated: Record<string, AnswerDraft> = {
      ...draftsRef.current,
      [q.id]: {
        ...existing,
        tiempoMs: existing.tiempoMs + delta,
      },
    };
    draftsRef.current = updated;
    setDrafts(updated);
    return updated;
  }, [questions, correctionMode]);

  const submitSession = useCallback(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    const finalDrafts = flushCurrentQuestionTime();
    onFinish({
      drafts: finalDrafts,
      duracionSegundos: elapsedSecondsRef.current,
    });
  }, [flushCurrentQuestionTime, onFinish]);

  // Pausa limpia del cronómetro por pregunta al cambiar de pestaña global (ej. consultar Temario)
  useEffect(() => {
    if (!isActive) {
      flushCurrentQuestionTime();
      questionStartMsRef.current = null;
      return;
    }
    const q = questions[currentIndexRef.current];
    const isLocked =
      correctionMode === 'estudio' && Boolean(draftsRef.current[q.id]?.confirmed);
    questionStartMsRef.current = isLocked ? null : Date.now();
  }, [isActive, flushCurrentQuestionTime, questions, correctionMode]);

  // Tick de 1 segundo para cronómetro global y por pregunta
  useEffect(() => {
    if (!isActive || submittedRef.current) return;

    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (correctionMode === 'examen' && next >= examDurationSeconds) {
          window.setTimeout(() => submitSession(), 0);
        }
        return next;
      });

      const q = questions[currentIndexRef.current];
      const draft = q ? draftsRef.current[q.id] : undefined;
      if (draft && questionStartMsRef.current !== null) {
        const liveMs =
          draft.tiempoMs + Math.max(0, Date.now() - questionStartMsRef.current);
        setCurrentQuestionLiveSec(Math.floor(liveMs / 1000));
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [
    isActive,
    correctionMode,
    examDurationSeconds,
    questions,
    submitSession,
  ]);

  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (nextIdx < 0 || nextIdx >= questions.length) return;
      flushCurrentQuestionTime();
      setCurrentIndex(nextIdx);
      const nextQ = questions[nextIdx];
      const nextDraft = draftsRef.current[nextQ.id];
      const isLocked =
        correctionMode === 'estudio' && Boolean(nextDraft?.confirmed);
      questionStartMsRef.current = isLocked ? null : Date.now();
      setCurrentQuestionLiveSec(
        Math.floor((nextDraft?.tiempoMs ?? 0) / 1000)
      );
      setGridOpen(false);
    },
    [flushCurrentQuestionTime, questions, correctionMode]
  );

  const handleSelectOption = (option: OpcionRespuesta) => {
    if (correctionMode === 'estudio' && currentDraft.confirmed) return;

    setDrafts((prev) => {
      const existing = prev[currentQuestion.id];
      // Pulsar la opción ya marcada la desmarca (deja en blanco antes de confirmar)
      const nextRespuesta = existing.respuesta === option ? null : option;
      const updated = {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          respuesta: nextRespuesta,
        },
      };
      draftsRef.current = updated;
      return updated;
    });
  };

  const handleConfirmEstudio = (forceBlank = false) => {
    if (correctionMode !== 'estudio' || currentDraft.confirmed) return;

    const flushed = flushCurrentQuestionTime();
    const existing = flushed[currentQuestion.id];
    const nextRespuesta = forceBlank ? null : existing.respuesta;
    questionStartMsRef.current = null;

    const updated: Record<string, AnswerDraft> = {
      ...flushed,
      [currentQuestion.id]: {
        ...existing,
        respuesta: nextRespuesta,
        confirmed: true,
      },
    };
    draftsRef.current = updated;
    setDrafts(updated);
  };

  const handleLeaveBlankExam = () => {
    if (correctionMode !== 'examen') return;
    setDrafts((prev) => {
      const existing = prev[currentQuestion.id];
      const updated = {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          respuesta: null,
        },
      };
      draftsRef.current = updated;
      return updated;
    });
  };

  const handleToggleDudosa = () => {
    setDrafts((prev) => {
      const existing = prev[currentQuestion.id];
      const updated = {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          marcadaDudosa: !existing.marcadaDudosa,
        },
      };
      draftsRef.current = updated;
      return updated;
    });
  };

  const stats = useMemo(() => {
    let answered = 0;
    let blank = 0;
    let doubtful = 0;
    let confirmedCount = 0;

    for (const q of questions) {
      const d = drafts[q.id];
      if (!d) continue;
      if (d.respuesta !== null) answered += 1;
      else blank += 1;
      if (d.marcadaDudosa) doubtful += 1;
      if (d.confirmed) confirmedCount += 1;
    }

    return { answered, blank, doubtful, confirmedCount };
  }, [questions, drafts]);

  const remainingSeconds =
    correctionMode === 'examen'
      ? Math.max(0, examDurationSeconds - elapsedSeconds)
      : null;

  const isTimerDanger =
    remainingSeconds !== null && remainingSeconds <= 60;
  const isTimerWarn =
    remainingSeconds !== null &&
    remainingSeconds > 60 &&
    remainingSeconds <= 300;

  const showEstudioFeedback =
    correctionMode === 'estudio' && currentDraft.confirmed;
  const isCurrentCorrect =
    currentDraft.respuesta !== null &&
    currentDraft.respuesta === currentQuestion.correcta;

  const progressPct = ((currentIndex + 1) / questions.length) * 100;

  return (
    <div className="mx-auto max-w-3xl px-4 pb-8 sm:px-6">
      {/* Barra superior compacta sticky */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 -mx-4 mb-5 border-b border-edge bg-surface px-4 sm:-mx-6 sm:px-6">
        <div className="flex min-h-12 items-center justify-between gap-2 py-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmAbortOpen(true)}
              aria-label="Salir del test"
              title="Salir del test"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-edge bg-canvas text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <div className="font-mono text-sm font-semibold text-ink tabular-nums">
              {String(currentIndex + 1).padStart(2, '0')}
              <span className="text-ink-muted">
                /{String(questions.length).padStart(2, '0')}
              </span>
            </div>

            <span className="hidden rounded-md bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary sm:inline">
              {correctionMode === 'estudio' ? 'Estudio' : 'Examen'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Cronómetro global */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums ${
                isTimerDanger
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]'
                  : isTimerWarn
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]'
                    : 'border-edge bg-canvas text-ink'
              }`}
              title={
                correctionMode === 'examen'
                  ? 'Tiempo restante del examen'
                  : 'Tiempo total de la sesión'
              }
            >
              <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>
                {remainingSeconds !== null
                  ? formatMinutesSeconds(remainingSeconds)
                  : formatMinutesSeconds(elapsedSeconds)}
              </span>
            </div>

            {/* Navegador de rejilla */}
            <button
              type="button"
              onClick={() => setGridOpen((prev) => !prev)}
              aria-expanded={gridOpen}
              aria-label="Abrir rejilla de preguntas"
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                gridOpen
                  ? 'border-accent bg-subtle text-ink'
                  : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
              }`}
            >
              <Grid2x2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="font-mono tabular-nums">
                {stats.answered}/{questions.length}
              </span>
            </button>

            {/* Botón entregar */}
            <button
              type="button"
              onClick={() => setConfirmFinishOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Entregar</span>
            </button>
          </div>
        </div>

        {/* Barra de progreso plana */}
        <div className="h-0.5 w-full bg-subtle">
          <div
            className="h-full bg-accent transition-[width] duration-150"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Panel desplegable de rejilla de preguntas */}
        {gridOpen && (
          <div className="border-t border-edge py-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <span className="font-semibold uppercase tracking-wider">
                Navegador rápido
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span>Contestadas: {stats.answered}</span>
                <span>En blanco: {stats.blank}</span>
                <span>Dudosas: {stats.doubtful}</span>
              </div>
            </div>

            <div className="grid max-h-56 grid-cols-7 gap-1.5 overflow-y-auto sm:grid-cols-10">
              {questions.map((q, idx) => {
                const d = drafts[q.id];
                const isCurrent = idx === currentIndex;
                const isEstudioChecked =
                  correctionMode === 'estudio' && d.confirmed;
                const isRight =
                  isEstudioChecked &&
                  d.respuesta !== null &&
                  d.respuesta === q.correcta;
                const isWrong =
                  isEstudioChecked &&
                  d.respuesta !== null &&
                  d.respuesta !== q.correcta;

                let cellStyle =
                  'border-edge bg-canvas text-ink-secondary hover:border-edge-strong';
                if (isRight) {
                  cellStyle =
                    'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]';
                } else if (isWrong) {
                  cellStyle =
                    'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]';
                } else if (d.respuesta !== null) {
                  cellStyle =
                    'border-edge-strong bg-subtle font-semibold text-ink';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => goToIndex(idx)}
                    aria-label={`Ir a pregunta ${idx + 1}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`relative flex min-h-10 items-center justify-center rounded-md border font-mono text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${cellStyle} ${
                      isCurrent
                        ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface'
                        : ''
                    }`}
                  >
                    <span>{idx + 1}</span>
                    {d.marcadaDudosa && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[#B45309] dark:bg-[#F59E0B]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Metadatos de la pregunta */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-subtle px-2 py-0.5 font-mono font-semibold text-ink-secondary tabular-nums">
            T{formatTemaNumber(currentQuestion.tema_id)}
          </span>
          {currentEpigrafe && (
            <span className="font-mono tabular-nums">
              Ep. {currentEpigrafe.codigo_jerarquico}
            </span>
          )}
          <span aria-hidden="true">·</span>
          <span>{ORIGEN_LABELS[currentQuestion.origen]}</span>
          {currentQuestion.dificultad !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Dif. {currentQuestion.dificultad}/5
              </span>
            </>
          )}
        </div>

        <span
          className="font-mono text-xs text-ink-muted tabular-nums"
          title="Tiempo en esta pregunta"
        >
          {formatMinutesSeconds(currentQuestionLiveSec)}
        </span>
      </div>

      {/* Enunciado */}
      <div className="mb-5">
        <h2 className="text-[15px] font-medium leading-relaxed text-ink sm:text-base">
          {currentQuestion.enunciado}
        </h2>
      </div>

      {/* Opciones A / B / C / D (min-h-12 obligatorio) */}
      <div className="space-y-2" role="radiogroup" aria-label="Opciones de respuesta">
        {OPCION_LETTERS.map((letter) => {
          const text = getPreguntaOptionText(currentQuestion, letter);
          const isSelected = currentDraft.respuesta === letter;
          const isCorrectOption = currentQuestion.correcta === letter;

          let containerClasses =
            'border-edge bg-surface text-ink hover:border-edge-strong hover:bg-subtle';
          let badgeClasses =
            'border-edge bg-subtle text-ink-secondary';

          if (showEstudioFeedback) {
            if (isCorrectOption) {
              containerClasses =
                'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]';
              badgeClasses =
                'border-[#BBF7D0] bg-[#15803D] text-white dark:border-[#1E3A28] dark:bg-[#15803D] dark:text-white';
            } else if (isSelected && !isCorrectOption) {
              containerClasses =
                'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]';
              badgeClasses =
                'border-[#FECACA] bg-[#B91C1C] text-white dark:border-[#4A2125] dark:bg-[#B91C1C] dark:text-white';
            } else {
              containerClasses =
                'border-edge bg-surface text-ink-muted opacity-70';
              badgeClasses = 'border-edge bg-subtle text-ink-muted';
            }
          } else if (isSelected) {
            containerClasses = 'border-accent bg-subtle text-ink';
            badgeClasses = 'border-accent bg-accent text-white';
          }

          return (
            <button
              key={letter}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={showEstudioFeedback}
              onClick={() => handleSelectOption(letter)}
              className={`flex min-h-12 w-full items-start gap-3 rounded-md border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-default ${containerClasses}`}
            >
              <span
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border font-mono text-xs font-semibold ${badgeClasses}`}
              >
                {letter}
              </span>
              <span className="min-w-0 flex-1 text-[15px] leading-snug sm:text-base">
                {text}
              </span>
              {showEstudioFeedback && isCorrectOption && (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  strokeWidth={1.75}
                />
              )}
              {showEstudioFeedback && isSelected && !isCorrectOption && (
                <XCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  strokeWidth={1.75}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Acciones de la pregunta (Dudosa + En blanco + Comprobar en modo Estudio) */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleDudosa}
            aria-pressed={currentDraft.marcadaDudosa}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              currentDraft.marcadaDudosa
                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]'
                : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
            }`}
          >
            <Flag className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>
              {currentDraft.marcadaDudosa ? 'Marcada dudosa' : 'Dudosa'}
            </span>
          </button>

          {correctionMode === 'examen' && (
            <button
              type="button"
              onClick={handleLeaveBlankExam}
              disabled={currentDraft.respuesta === null}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CircleSlash className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Dejar en blanco</span>
            </button>
          )}
        </div>

        {correctionMode === 'estudio' && !currentDraft.confirmed && (
          <div className="flex flex-1 items-center justify-end gap-2 sm:flex-none">
            <button
              type="button"
              onClick={() => handleConfirmEstudio(true)}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-3.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <CircleSlash className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Dejar en blanco</span>
            </button>

            <button
              type="button"
              disabled={currentDraft.respuesta === null}
              onClick={() => handleConfirmEstudio(false)}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Comprobar</span>
            </button>
          </div>
        )}
      </div>

      {/* Feedback inmediato en modo Estudio */}
      {showEstudioFeedback && (
        <section
          aria-live="polite"
          className="mt-5 rounded-lg border border-edge bg-surface divide-y divide-edge"
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm font-semibold ${
              currentDraft.respuesta === null
                ? 'bg-subtle text-ink-secondary'
                : isCurrentCorrect
                  ? 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]'
                  : 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]'
            }`}
          >
            <div className="flex items-center gap-2">
              {currentDraft.respuesta === null ? (
                <>
                  <CircleSlash className="h-4 w-4" strokeWidth={1.75} />
                  <span>
                    En blanco (0 ptos) · Correcta:{' '}
                    <span className="font-mono">{currentQuestion.correcta}</span>
                  </span>
                </>
              ) : isCurrentCorrect ? (
                <>
                  <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                  <span>Correcta (+1,00)</span>
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4" strokeWidth={1.75} />
                  <span>
                    Incorrecta (-0,33) · Correcta:{' '}
                    <span className="font-mono">{currentQuestion.correcta}</span>
                  </span>
                </>
              )}
            </div>

            {currentQuestion.es_trampa_literal && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Trampa literal</span>
              </span>
            )}
          </div>

          <div className="space-y-3.5 px-4 py-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Explicación
              </div>
              <p className="text-sm leading-relaxed text-ink">
                {currentQuestion.explicacion}
              </p>
            </div>

            {currentQuestion.cita_literal?.trim() && (
              <blockquote className="rounded-r-md border-l-[3px] border-l-edge-strong bg-subtle px-3.5 py-2.5">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <Quote className="h-3 w-3" strokeWidth={1.75} />
                  <span>Cita literal oficial</span>
                </div>
                <p className="text-sm leading-relaxed text-ink-secondary">
                  «{currentQuestion.cita_literal.trim()}»
                </p>
              </blockquote>
            )}

            {currentQuestion.epigrafe_id && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="min-w-0 text-xs text-ink-muted">
                  <span className="font-mono font-semibold text-ink-secondary tabular-nums">
                    T{formatTemaNumber(currentQuestion.tema_id)}
                    {currentEpigrafe
                      ? ` · ${currentEpigrafe.codigo_jerarquico}`
                      : ''}
                  </span>
                  {currentEpigrafe && (
                    <span className="ml-1.5">{currentEpigrafe.titulo}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onPeekEpigrafe(
                        currentQuestion.epigrafe_id!,
                        currentQuestion.tema_id
                      )
                    }
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Ver aquí</span>
                  </button>

                  {onOpenInTemario && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInTemario(
                          currentQuestion.tema_id,
                          currentQuestion.epigrafe_id!
                        )
                      }
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <ExternalLink
                        className="h-3.5 w-3.5"
                        strokeWidth={1.75}
                      />
                      <span>Abrir en Temario</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Navegación inferior Anterior / Siguiente */}
      <nav
        aria-label="Navegación entre preguntas"
        className="mt-6 grid grid-cols-2 gap-2.5 border-t border-edge pt-4"
      >
        <button
          type="button"
          disabled={currentIndex === 0}
          onClick={() => goToIndex(currentIndex - 1)}
          className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Anterior</span>
        </button>

        {currentIndex < questions.length - 1 ? (
          <button
            type="button"
            onClick={() => goToIndex(currentIndex + 1)}
            className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Siguiente</span>
            <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmFinishOpen(true)}
            className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Send className="h-4 w-4" strokeWidth={1.75} />
            <span>Finalizar test</span>
          </button>
        )}
      </nav>

      {/* Modal confirmar entrega */}
      {confirmFinishOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar entrega del test"
        >
          <div
            onClick={() => setConfirmFinishOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 bg-black/45"
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border border-edge bg-surface p-5 shadow-xs">
            <h3 className="text-base font-semibold tracking-tight text-ink">
              ¿Entregar y corregir el test?
            </h3>
            <p className="mt-1.5 text-sm text-ink-secondary">
              Se calculará la puntuación oficial CAM (
              <span className="font-mono text-xs text-ink">A - F/3</span>) y se
              guardarán los resultados en tu historial.
            </p>

            <dl className="mt-4 grid grid-cols-3 gap-2 rounded-md bg-subtle p-3 text-center">
              <div>
                <dt className="text-[11px] text-ink-muted">Contestadas</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
                  {stats.answered}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-muted">En blanco</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
                  {stats.blank}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-ink-muted">Dudosas</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-[#92400E] tabular-nums dark:text-[#FCD34D]">
                  {stats.doubtful}
                </dd>
              </div>
            </dl>

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmFinishOpen(false)}
                className="min-h-11 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle"
              >
                Seguir revisando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmFinishOpen(false);
                  submitSession();
                }}
                className="min-h-11 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
              >
                Entregar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar abandono */}
      {confirmAbortOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar salida del test"
        >
          <div
            onClick={() => setConfirmAbortOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 bg-black/45"
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border border-edge bg-surface p-5 shadow-xs">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E] dark:text-[#FCD34D]"
                strokeWidth={1.75}
              />
              <div>
                <h3 className="text-base font-semibold tracking-tight text-ink">
                  ¿Abandonar esta sesión sin guardar?
                </h3>
                <p className="mt-1 text-sm text-ink-secondary">
                  Perderás el progreso actual de las {questions.length}{' '}
                  preguntas si sales sin entregar.
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmAbortOpen(false)}
                className="min-h-11 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle"
              >
                Continuar test
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAbortOpen(false);
                  onAbort();
                }}
                className="min-h-11 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 text-sm font-medium text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
              >
                Salir sin guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
