import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  Clock,
  Flag,
  Grid2x2,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { formatMinutesSeconds } from '../scoring';
import { PsicoStimulusBlock, PsicoSvgBox } from './PsicoSvg';
import {
  PSICO_APTITUD_META,
  PSICO_OPTION_LETTERS,
  PSICO_SIMULACRO_MINUTES,
  PSICO_TARGET_SEC_PER_QUESTION,
  type PsicoAnswerDraft,
  type PsicoCorrectionMode,
  type PsicoOptionLetter,
  type PsicoQuestion,
  type PsicoSessionMode,
} from './types';

interface PsicoRunnerProps {
  questions: PsicoQuestion[];
  mode: PsicoSessionMode;
  correctionMode: PsicoCorrectionMode;
  isActive: boolean;
  onFinish: (result: {
    drafts: Record<string, PsicoAnswerDraft>;
    duracionSegundos: number;
  }) => void;
  onAbort: () => void;
}

function createInitialDrafts(
  questions: readonly PsicoQuestion[]
): Record<string, PsicoAnswerDraft> {
  const drafts: Record<string, PsicoAnswerDraft> = {};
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

export function PsicoRunner({
  questions,
  mode,
  correctionMode,
  isActive,
  onFinish,
  onAbort,
}: PsicoRunnerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, PsicoAnswerDraft>>(() =>
    createInitialDrafts(questions)
  );
  const [gridOpen, setGridOpen] = useState(false);
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);
  const [confirmAbortOpen, setConfirmAbortOpen] = useState(false);

  const examDurationSeconds = useMemo(() => {
    if (mode === 'simulacro_cam') {
      return PSICO_SIMULACRO_MINUTES * 60; // 44:00 exactos
    }
    return Math.max(60, questions.length * PSICO_TARGET_SEC_PER_QUESTION);
  }, [mode, questions.length]);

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
  const aptMeta = PSICO_APTITUD_META[currentQuestion.aptitud];
  const hasSvgOptions = Boolean(currentQuestion.optionSvgs);

  const flushCurrentQuestionTime = useCallback((): Record<
    string,
    PsicoAnswerDraft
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

    const updated: Record<string, PsicoAnswerDraft> = {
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

  const handleSelectOption = useCallback(
    (option: PsicoOptionLetter) => {
      const q = questions[currentIndexRef.current];
      const existing = draftsRef.current[q.id];
      if (!existing || (correctionMode === 'estudio' && existing.confirmed)) {
        return;
      }

      const nextRespuesta = existing.respuesta === option ? null : option;
      const updated = {
        ...draftsRef.current,
        [q.id]: {
          ...existing,
          respuesta: nextRespuesta,
        },
      };
      draftsRef.current = updated;
      setDrafts(updated);
    },
    [questions, correctionMode]
  );

  const handleConfirmEstudio = useCallback(
    (forceBlank = false) => {
      const q = questions[currentIndexRef.current];
      const current = draftsRef.current[q.id];
      if (correctionMode !== 'estudio' || !current || current.confirmed) return;

      const flushed = flushCurrentQuestionTime();
      const existing = flushed[q.id];
      const nextRespuesta = forceBlank ? null : existing.respuesta;
      questionStartMsRef.current = null;

      const updated: Record<string, PsicoAnswerDraft> = {
        ...flushed,
        [q.id]: {
          ...existing,
          respuesta: nextRespuesta,
          confirmed: true,
        },
      };
      draftsRef.current = updated;
      setDrafts(updated);
    },
    [questions, correctionMode, flushCurrentQuestionTime]
  );

  const handleLeaveBlank = useCallback(() => {
    const q = questions[currentIndexRef.current];
    const existing = draftsRef.current[q.id];
    if (!existing) return;

    if (correctionMode === 'estudio') {
      if (!existing.confirmed) {
        handleConfirmEstudio(true);
      }
      return;
    }

    const updated: Record<string, PsicoAnswerDraft> = {
      ...draftsRef.current,
      [q.id]: {
        ...existing,
        respuesta: null,
      },
    };
    draftsRef.current = updated;
    setDrafts(updated);
  }, [questions, correctionMode, handleConfirmEstudio]);

  const handleToggleDoubt = useCallback(() => {
    const q = questions[currentIndexRef.current];
    const existing = draftsRef.current[q.id];
    if (!existing) return;

    const updated: Record<string, PsicoAnswerDraft> = {
      ...draftsRef.current,
      [q.id]: {
        ...existing,
        marcadaDudosa: !existing.marcadaDudosa,
      },
    };
    draftsRef.current = updated;
    setDrafts(updated);
  }, [questions]);

  // Atajos de teclado en escritorio
  useEffect(() => {
    if (!isActive || confirmFinishOpen || confirmAbortOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'a') handleSelectOption('A');
      else if (key === 'b') handleSelectOption('B');
      else if (key === 'c') handleSelectOption('C');
      else if (key === 'd') handleSelectOption('D');
      else if (key === 'arrowleft') {
        if (currentIndexRef.current > 0) goToIndex(currentIndexRef.current - 1);
      } else if (key === 'arrowright') {
        if (currentIndexRef.current < questions.length - 1) {
          goToIndex(currentIndexRef.current + 1);
        }
      } else if (key === 'enter' && correctionMode === 'estudio') {
        const q = questions[currentIndexRef.current];
        const draft = draftsRef.current[q.id];
        if (!draft.confirmed && draft.respuesta !== null) {
          e.preventDefault();
          handleConfirmEstudio(false);
        } else if (draft.confirmed && currentIndexRef.current < questions.length - 1) {
          e.preventDefault();
          goToIndex(currentIndexRef.current + 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isActive,
    confirmFinishOpen,
    confirmAbortOpen,
    correctionMode,
    questions,
    handleSelectOption,
    handleConfirmEstudio,
    goToIndex,
  ]);

  const stats = useMemo(() => {
    let answered = 0;
    let doubtful = 0;
    for (const q of questions) {
      const d = drafts[q.id];
      if (d?.respuesta !== null) answered += 1;
      if (d?.marcadaDudosa) doubtful += 1;
    }
    return {
      answered,
      blank: questions.length - answered,
      doubtful,
    };
  }, [questions, drafts]);

  const remainingSeconds = Math.max(0, examDurationSeconds - elapsedSeconds);
  const timerUrgent = correctionMode === 'examen' && remainingSeconds <= 60;
  const timerWarning =
    correctionMode === 'examen' &&
    remainingSeconds > 60 &&
    remainingSeconds <= 300;
  const isRevealed = correctionMode === 'estudio' && currentDraft.confirmed;
  const isLast = currentIndex === questions.length - 1;
  const isOverPace = currentQuestionLiveSec > PSICO_TARGET_SEC_PER_QUESTION;

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
      {/* Barra superior compacta */}
      <div className="rounded-lg border border-edge bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmAbortOpen(true)}
              aria-label="Salir del ejercicio"
              title="Salir del ejercicio"
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-edge bg-canvas text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-sm font-semibold text-ink tabular-nums">
                  {currentIndex + 1} / {questions.length}
                </span>
                {mode === 'simulacro_cam' && (
                  <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums">
                    40+4 CAM
                  </span>
                )}
              </div>
              <div className="text-[11px] text-ink-muted tabular-nums">
                {stats.answered} resp. · {stats.blank} blanco
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Cronómetro global */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums ${
                timerUrgent
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]'
                  : timerWarning
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]'
                    : 'border-edge bg-subtle text-ink'
              }`}
              title={
                correctionMode === 'examen'
                  ? 'Tiempo restante del ejercicio'
                  : 'Tiempo transcurrido'
              }
            >
              <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {formatMinutesSeconds(
                  correctionMode === 'examen' ? remainingSeconds : elapsedSeconds
                )}
              </span>
            </div>

            {/* Tiempo pregunta actual vs 60s */}
            <div
              className={`hidden items-center rounded-md px-2 py-1.5 font-mono text-xs tabular-nums sm:inline-flex ${
                isOverPace
                  ? 'bg-[#FFFBEB] text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]'
                  : 'bg-subtle text-ink-muted'
              }`}
              title="Tiempo en esta pregunta (objetivo CAM: 60s)"
            >
              {currentQuestionLiveSec}s
            </div>

            <button
              type="button"
              onClick={() => setGridOpen((v) => !v)}
              aria-label="Mapa de preguntas"
              aria-expanded={gridOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-edge bg-canvas text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Grid2x2 className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => setConfirmFinishOpen(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Finalizar</span>
            </button>
          </div>
        </div>

        {/* Barra fina de progreso */}
        <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-subtle">
          <div
            className="h-full bg-accent transition-all duration-150"
            style={{
              width: `${Math.round(((currentIndex + 1) / questions.length) * 100)}%`,
            }}
          />
        </div>
      </div>

      {/* Mapa desplegable de preguntas */}
      {gridOpen && (
        <div className="rounded-lg border border-edge bg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Navegación rápida
            </span>
            <button
              type="button"
              onClick={() => setGridOpen(false)}
              className="text-xs font-medium text-ink-secondary hover:text-ink"
            >
              Cerrar
            </button>
          </div>
          <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-11">
            {questions.map((q, idx) => {
              const d = drafts[q.id];
              const isCurrent = idx === currentIndex;
              const isEstudioCorrect =
                correctionMode === 'estudio' &&
                d.confirmed &&
                d.respuesta !== null &&
                d.respuesta === q.correcta;
              const isEstudioWrong =
                correctionMode === 'estudio' &&
                d.confirmed &&
                d.respuesta !== null &&
                d.respuesta !== q.correcta;

              let cellStyle =
                'border-edge bg-canvas text-ink-secondary hover:border-edge-strong';
              if (isEstudioCorrect) {
                cellStyle =
                  'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]';
              } else if (isEstudioWrong) {
                cellStyle =
                  'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]';
              } else if (d.marcadaDudosa) {
                cellStyle =
                  'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]';
              } else if (d.respuesta !== null) {
                cellStyle = 'border-edge-strong bg-subtle font-semibold text-ink';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => goToIndex(idx)}
                  className={`relative flex h-9 items-center justify-center rounded-md border font-mono text-xs tabular-nums transition-colors ${cellStyle} ${
                    isCurrent ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface' : ''
                  }`}
                >
                  {q.esReserva ? `R${q.reservaNumero}` : idx + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Tarjeta principal de la pregunta */}
      <article className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="space-y-4 p-4 sm:p-6">
          {/* Metadatos de aptitud y reserva */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                {aptMeta.code}
              </span>
              <span className="text-xs font-medium text-ink-secondary">
                {aptMeta.shortLabel}
              </span>
              <span className="text-xs text-ink-muted">·</span>
              <span className="text-xs text-ink-muted">
                {currentQuestion.subtipoLabel}
              </span>
              {currentQuestion.esReserva && (
                <span className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                  Reserva {currentQuestion.reservaNumero}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleDoubt}
              aria-pressed={currentDraft.marcadaDudosa}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                currentDraft.marcadaDudosa
                  ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]'
                  : 'border-edge bg-canvas text-ink-secondary hover:border-edge-strong hover:text-ink'
              }`}
            >
              <Flag className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Dudosa</span>
            </button>
          </div>

          {/* Enunciado */}
          <h2 className="text-[15px] font-medium leading-relaxed text-ink sm:text-base">
            {currentQuestion.enunciado}
          </h2>

          {/* Estímulo visual (SVG, secuencia, códigos, matriz o tabla) */}
          {currentQuestion.visual && (
            <PsicoStimulusBlock visual={currentQuestion.visual} />
          )}

          {/* Opciones A / B / C / D */}
          <div
            className={
              hasSvgOptions ? 'grid grid-cols-2 gap-2.5' : 'space-y-2'
            }
          >
            {PSICO_OPTION_LETTERS.map((letter) => {
              const isSelected = currentDraft.respuesta === letter;
              const isCorrectOption = currentQuestion.correcta === letter;
              const optionText = currentQuestion.opciones[letter];
              const optionSvg = currentQuestion.optionSvgs?.[letter];

              let styleClass =
                'border-edge bg-canvas text-ink hover:border-edge-strong hover:bg-subtle';

              if (isRevealed) {
                if (isCorrectOption) {
                  styleClass =
                    'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]';
                } else if (isSelected && !isCorrectOption) {
                  styleClass =
                    'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]';
                } else {
                  styleClass = 'border-edge bg-canvas text-ink-muted opacity-75';
                }
              } else if (isSelected) {
                styleClass =
                  'border-accent bg-subtle text-ink ring-1 ring-accent';
              }

              return (
                <button
                  key={letter}
                  type="button"
                  disabled={isRevealed}
                  onClick={() => handleSelectOption(letter)}
                  aria-pressed={isSelected}
                  className={`flex min-h-12 w-full rounded-md border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    hasSvgOptions
                      ? 'flex-col items-center justify-between gap-2'
                      : 'items-center gap-3'
                  } ${styleClass}`}
                >
                  <div
                    className={`flex items-center gap-2 ${
                      hasSvgOptions ? 'w-full justify-between' : 'shrink-0'
                    }`}
                  >
                    <span
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded font-mono text-xs font-semibold ${
                        isSelected && !isRevealed
                          ? 'bg-accent text-white'
                          : 'bg-surface text-ink-secondary'
                      }`}
                    >
                      {letter}
                    </span>

                    {hasSvgOptions && isRevealed && isCorrectOption && (
                      <CheckCircle2
                        className="h-4 w-4 text-[#15803D] dark:text-[#86EFAC]"
                        strokeWidth={1.75}
                      />
                    )}
                    {hasSvgOptions && isRevealed && isSelected && !isCorrectOption && (
                      <XCircle
                        className="h-4 w-4 text-[#B91C1C] dark:text-[#FCA5A5]"
                        strokeWidth={1.75}
                      />
                    )}
                  </div>

                  {optionSvg ? (
                    <div className="flex w-full flex-col items-center gap-1.5">
                      <PsicoSvgBox
                        svg={optionSvg}
                        className="w-20 sm:w-24 [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:max-h-24 [&>svg]:w-full"
                      />
                      {currentQuestion.subtipo === 'domino' && (
                        <span className="font-mono text-xs text-ink-muted tabular-nums">
                          {optionText}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="min-w-0 flex-1 font-sans text-sm leading-snug sm:text-[15px]">
                      {optionText}
                    </span>
                  )}

                  {!hasSvgOptions && isRevealed && isCorrectOption && (
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#86EFAC]"
                      strokeWidth={1.75}
                    />
                  )}
                  {!hasSvgOptions && isRevealed && isSelected && !isCorrectOption && (
                    <XCircle
                      className="h-4 w-4 shrink-0 text-[#B91C1C] dark:text-[#FCA5A5]"
                      strokeWidth={1.75}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Controles explícitos: Dejar en blanco / Comprobar (Estudio) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {!isRevealed ? (
              <button
                type="button"
                onClick={handleLeaveBlank}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-canvas px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <CircleSlash className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>
                  {correctionMode === 'estudio'
                    ? 'Confirmar en blanco'
                    : 'Dejar en blanco'}
                </span>
              </button>
            ) : (
              <div className="text-xs font-medium text-ink-muted tabular-nums">
                Tiempo: {(currentDraft.tiempoMs / 1000).toFixed(1).replace('.', ',')}s
              </div>
            )}

            {correctionMode === 'estudio' && !isRevealed && (
              <button
                type="button"
                disabled={currentDraft.respuesta === null}
                onClick={() => handleConfirmEstudio(false)}
                className="inline-flex min-h-12 items-center gap-1.5 rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                <Check className="h-4 w-4" strokeWidth={1.75} />
                <span>Comprobar respuesta</span>
              </button>
            )}
          </div>
        </div>

        {/* Explicación inmediata en modo Estudio */}
        {isRevealed && (
          <div className="space-y-2 bg-subtle p-4 sm:px-6 sm:py-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
              {currentDraft.respuesta === null ? (
                <span className="text-ink-secondary">
                  En blanco (0 pts) · Correcta: {currentQuestion.correcta}
                </span>
              ) : currentDraft.respuesta === currentQuestion.correcta ? (
                <span className="text-[#15803D] dark:text-[#86EFAC]">
                  Acierto (+1,00) · Respuesta {currentQuestion.correcta}
                </span>
              ) : (
                <span className="text-[#B91C1C] dark:text-[#FCA5A5]">
                  Fallo (−0,33) · Correcta: {currentQuestion.correcta}
                </span>
              )}
            </div>
            <p className="text-sm leading-relaxed text-ink">
              {currentQuestion.explicacion}
            </p>
          </div>
        )}
      </article>

      {/* Navegación inferior ergonómica para pulgar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={currentIndex === 0}
          onClick={() => goToIndex(currentIndex - 1)}
          className="inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:flex-none"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Anterior</span>
        </button>

        {!isLast ? (
          <button
            type="button"
            onClick={() => goToIndex(currentIndex + 1)}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-4 text-sm font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:flex-none"
          >
            <span>Siguiente</span>
            <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmFinishOpen(true)}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:flex-none"
          >
            <Send className="h-4 w-4" strokeWidth={1.75} />
            <span>Finalizar y corregir</span>
          </button>
        )}
      </div>

      {/* Confirmación de finalizar */}
      {confirmFinishOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="psico-finish-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-lg border border-edge bg-surface p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E] dark:text-[#FCD34D]"
                strokeWidth={1.75}
              />
              <div className="space-y-1">
                <h3
                  id="psico-finish-title"
                  className="text-base font-semibold text-ink"
                >
                  ¿Finalizar y corregir el psicotécnico?
                </h3>
                <p className="text-sm text-ink-secondary tabular-nums">
                  Contestadas: {stats.answered} · En blanco: {stats.blank} ·
                  Dudosas: {stats.doubtful}. Se aplicará la penalización oficial
                  CAM (−1/3 por fallo).
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setConfirmFinishOpen(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-edge bg-canvas px-4 text-sm font-medium text-ink-secondary hover:text-ink"
              >
                Seguir revisando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmFinishOpen(false);
                  submitSession();
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover"
              >
                Corregir ahora
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmación de salir sin guardar */}
      {confirmAbortOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="psico-abort-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-lg border border-edge bg-surface p-5">
            <div className="space-y-1">
              <h3
                id="psico-abort-title"
                className="text-base font-semibold text-ink"
              >
                ¿Abandonar esta sesión?
              </h3>
              <p className="text-sm text-ink-secondary">
                Si sales sin finalizar, no se guardará el intento en tu historial
                de psicotécnicos.
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setConfirmAbortOpen(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-edge bg-canvas px-4 text-sm font-medium text-ink-secondary hover:text-ink"
              >
                Continuar ejercicio
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAbortOpen(false);
                  onAbort();
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover"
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
