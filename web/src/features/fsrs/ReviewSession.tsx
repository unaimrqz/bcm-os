import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  Lightbulb,
  Loader2,
  Quote,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { FsrsCardRow, OpcionRespuesta } from '../../lib/database.types';
import {
  computeCardRetrievability,
  formatFsrsInterval,
  formatPercentEs,
  previewFsrsSchedule,
  Rating,
  type Grade,
} from '../../lib/fsrs';
import { persistFsrsCardReview } from './api';
import {
  formatClozeFront,
  formatClozeRevealed,
  formatTemaNumber,
  FSRS_STATE_LABELS,
  getPreguntaOptionText,
  hasClozeSyntax,
  OPCION_LETTERS,
  ORIGEN_LABELS,
  type FsrsEnrichedCard,
} from './types';

interface ReviewSessionProps {
  initialQueue: FsrsEnrichedCard[];
  scopeLabel: string;
  requestRetention: number;
  onCardReviewed: (updatedRow: FsrsCardRow) => void;
  onExit: () => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

interface SessionGradeSummary {
  total: number;
  again: number;
  hard: number;
  good: number;
  easy: number;
}

const GRADE_CONFIG: Array<{
  grade: Grade;
  label: string;
  shortcut: string;
  buttonClass: string;
  intervalClass: string;
}> = [
  {
    grade: Rating.Again,
    label: 'Otra vez',
    shortcut: '1',
    buttonClass:
      'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:border-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] dark:hover:border-[#FCA5A5]',
    intervalClass: 'text-[#B91C1C] dark:text-[#FCA5A5]',
  },
  {
    grade: Rating.Hard,
    label: 'Difícil',
    shortcut: '2',
    buttonClass:
      'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:border-[#B45309] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D] dark:hover:border-[#FCD34D]',
    intervalClass: 'text-[#92400E] dark:text-[#FCD34D]',
  },
  {
    grade: Rating.Good,
    label: 'Bien',
    shortcut: '3',
    buttonClass:
      'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] hover:border-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC] dark:hover:border-[#86EFAC]',
    intervalClass: 'text-[#15803D] dark:text-[#86EFAC]',
  },
  {
    grade: Rating.Easy,
    label: 'Fácil',
    shortcut: '4',
    buttonClass:
      'border-edge bg-surface text-ink hover:border-edge-strong hover:bg-subtle',
    intervalClass: 'text-ink-secondary',
  },
];

const cardMarkdownComponents: Components = {
  p: ({ children }) => (
    <p className="mb-2.5 text-[15px] leading-relaxed text-ink last:mb-0 sm:text-base">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-ink marker:text-ink-muted sm:text-base">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed text-ink marker:font-mono marker:text-xs marker:text-ink-muted sm:text-base">
      {children}
    </ol>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  code: ({ children }) => (
    <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-xs text-ink">
      {children}
    </code>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2.5 border-l-2 border-edge-strong pl-3 text-sm leading-relaxed text-ink-secondary">
      {children}
    </blockquote>
  ),
};

export function ReviewSession({
  initialQueue,
  scopeLabel,
  requestRetention,
  onCardReviewed,
  onExit,
  onOpenInTemario,
}: ReviewSessionProps) {
  const [queue] = useState<FsrsEnrichedCard[]>(initialQueue);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState<OpcionRespuesta | null>(
    null
  );
  const [savingGrade, setSavingGrade] = useState<Grade | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reviewAnchorDate, setReviewAnchorDate] = useState<Date>(
    () => new Date()
  );
  const [summary, setSummary] = useState<SessionGradeSummary>({
    total: 0,
    again: 0,
    hard: 0,
    good: 0,
    easy: 0,
  });

  const currentItem = queue[currentIndex] ?? null;
  const isComplete = currentIndex >= queue.length;

  // Reiniciar fecha de referencia al cambiar de tarjeta o al revelar
  useEffect(() => {
    setReviewAnchorDate(new Date());
    setSaveError(null);
  }, [currentIndex, revealed]);

  const schedulePreview = useMemo(() => {
    if (!currentItem) return null;
    return previewFsrsSchedule(
      currentItem.card,
      reviewAnchorDate,
      requestRetention
    );
  }, [currentItem, reviewAnchorDate, requestRetention]);

  const currentRetrievability = useMemo(() => {
    if (!currentItem) return null;
    return computeCardRetrievability(currentItem.card, reviewAnchorDate);
  }, [currentItem, reviewAnchorDate]);

  const handleReveal = useCallback(() => {
    if (savingGrade !== null) return;
    setRevealed(true);
  }, [savingGrade]);

  const handleRate = useCallback(
    async (grade: Grade) => {
      if (!currentItem || !schedulePreview || savingGrade !== null) return;

      const scheduled = schedulePreview[grade];
      if (!scheduled) return;

      setSavingGrade(grade);
      setSaveError(null);

      try {
        const persistedRow = await persistFsrsCardReview(
          currentItem.card.id,
          scheduled.card
        );

        onCardReviewed(persistedRow);

        setSummary((prev) => ({
          total: prev.total + 1,
          again: prev.again + (grade === Rating.Again ? 1 : 0),
          hard: prev.hard + (grade === Rating.Hard ? 1 : 0),
          good: prev.good + (grade === Rating.Good ? 1 : 0),
          easy: prev.easy + (grade === Rating.Easy ? 1 : 0),
        }));

        setCurrentIndex((prev) => prev + 1);
        setRevealed(false);
        setSelectedOption(null);
        window.scrollTo({ top: 0, behavior: 'auto' });
      } catch (err) {
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Error al guardar el repaso en Supabase.'
        );
      } finally {
        setSavingGrade(null);
      }
    },
    [currentItem, schedulePreview, savingGrade, onCardReviewed]
  );

  // Atajos de teclado en escritorio: Espacio/Enter para revelar, 1-4 para calificar
  useEffect(() => {
    if (isComplete) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (!revealed) {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          handleReveal();
        }
        return;
      }

      if (savingGrade !== null) return;

      if (event.key === '1') {
        event.preventDefault();
        void handleRate(Rating.Again);
      } else if (event.key === '2') {
        event.preventDefault();
        void handleRate(Rating.Hard);
      } else if (event.key === '3') {
        event.preventDefault();
        void handleRate(Rating.Good);
      } else if (event.key === '4') {
        event.preventDefault();
        void handleRate(Rating.Easy);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isComplete, revealed, savingGrade, handleReveal, handleRate]);

  if (isComplete) {
    return (
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
          <div className="space-y-2 p-5 sm:p-6">
            <div className="inline-flex items-center gap-1.5 rounded-md bg-[#F0FDF4] px-2.5 py-1 text-xs font-medium text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]">
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Sesión FSRS completada</span>
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
              Cola finalizada · {scopeLabel}
            </h1>
            <p className="text-sm text-ink-secondary">
              Todas las calificaciones han quedado persistidas en Supabase y sus
              próximos intervalos han sido recalculados por{' '}
              <span className="font-mono text-xs text-ink">ts-fsrs</span>.
            </p>
          </div>

          <dl className="grid grid-cols-2 divide-y divide-edge sm:grid-cols-5 sm:divide-y-0 sm:divide-x">
            <div className="col-span-2 p-4 sm:col-span-1">
              <dt className="text-[11px] font-medium text-ink-muted">
                Repasadas
              </dt>
              <dd className="mt-0.5 font-mono text-xl font-semibold text-ink tabular-nums">
                {summary.total}
              </dd>
            </div>
            <div className="p-4">
              <dt className="text-[11px] font-medium text-ink-muted">
                Otra vez
              </dt>
              <dd className="mt-0.5 font-mono text-xl font-semibold text-[#B91C1C] tabular-nums dark:text-[#FCA5A5]">
                {summary.again}
              </dd>
            </div>
            <div className="border-l border-edge p-4 sm:border-l-0">
              <dt className="text-[11px] font-medium text-ink-muted">Difícil</dt>
              <dd className="mt-0.5 font-mono text-xl font-semibold text-[#92400E] tabular-nums dark:text-[#FCD34D]">
                {summary.hard}
              </dd>
            </div>
            <div className="p-4">
              <dt className="text-[11px] font-medium text-ink-muted">Bien</dt>
              <dd className="mt-0.5 font-mono text-xl font-semibold text-[#15803D] tabular-nums dark:text-[#86EFAC]">
                {summary.good}
              </dd>
            </div>
            <div className="border-l border-edge p-4 sm:border-l-0">
              <dt className="text-[11px] font-medium text-ink-muted">Fácil</dt>
              <dd className="mt-0.5 font-mono text-xl font-semibold text-ink tabular-nums">
                {summary.easy}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2.5 p-4 sm:px-6">
            <button
              type="button"
              onClick={onExit}
              className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:flex-none"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
              <span>Volver al panel FSRS</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (!currentItem) return null;

  const { card, pregunta, epigrafe, tema } = currentItem;
  const isPregunta = card.tipo === 'pregunta' && Boolean(pregunta);
  const progressPct =
    queue.length > 0 ? Math.round((currentIndex / queue.length) * 100) : 0;

  const rawFront = card.anverso ?? '';
  const rawBack = card.reverso ?? '';
  const frontHasCloze = !isPregunta && hasClozeSyntax(rawFront);
  const effectiveTemaId = tema?.id ?? pregunta?.tema_id ?? epigrafe?.tema_id ?? null;
  const effectiveEpigrafeId = epigrafe?.id ?? card.epigrafe_id ?? pregunta?.epigrafe_id ?? null;

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-7.5rem)] max-w-3xl flex-col px-4 pt-4 pb-4 sm:px-6 md:min-h-[calc(100dvh-4rem)] md:pt-6">
      {/* Barra superior compacta de sesión */}
      <div className="mb-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Salir</span>
          </button>

          <div className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
            <span className="truncate font-medium text-ink-secondary">
              {scopeLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 font-mono font-semibold text-ink tabular-nums">
              {currentIndex + 1} / {queue.length}
            </span>
          </div>
        </div>

        {/* Barra de progreso fina */}
        <div
          aria-hidden="true"
          className="h-1 w-full overflow-hidden rounded-full bg-subtle"
        >
          <div
            className="h-full bg-accent transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Tarjeta principal plana (sin tarjetas anidadas) */}
      <article className="flex-1 rounded-lg border border-edge bg-surface divide-y divide-edge">
        {/* Metadatos: Tema, Epígrafe, Tipo y Estado FSRS */}
        <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {effectiveTemaId !== null ? (
              <span className="rounded bg-subtle px-2 py-0.5 font-mono font-semibold text-ink tabular-nums">
                T{formatTemaNumber(effectiveTemaId)}
              </span>
            ) : (
              <span className="rounded bg-subtle px-2 py-0.5 font-medium text-ink-secondary">
                Libre
              </span>
            )}

            {epigrafe && (
              <span className="truncate font-mono text-ink-secondary tabular-nums">
                {epigrafe.codigo_jerarquico} · {epigrafe.titulo}
              </span>
            )}

            {!epigrafe && tema && (
              <span className="truncate text-ink-secondary">{tema.titulo}</span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <span className="rounded bg-subtle px-2 py-0.5 text-ink-secondary">
              {isPregunta
                ? `Pregunta · ${ORIGEN_LABELS[pregunta!.origen]}`
                : 'Flashcard'}
            </span>
            <span className="rounded bg-subtle px-2 py-0.5 text-ink-muted">
              {FSRS_STATE_LABELS[card.state]}
            </span>
            {currentRetrievability !== null && (
              <span className="hidden rounded bg-subtle px-2 py-0.5 text-ink-muted sm:inline">
                R {formatPercentEs(currentRetrievability, 0)} · S{' '}
                {card.stability.toFixed(1).replace('.', ',')}d
              </span>
            )}
          </div>
        </header>

        {/* ANVERSO */}
        <div className="space-y-4 px-4 py-5 sm:px-6">
          {isPregunta && pregunta ? (
            <>
              <div className="space-y-2">
                {pregunta.es_trampa_literal && (
                  <span className="inline-flex items-center gap-1 rounded bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                    <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Trampa literal
                  </span>
                )}
                <p className="text-[15px] font-medium leading-relaxed text-ink sm:text-base">
                  {pregunta.enunciado}
                </p>
              </div>

              <div
                role="group"
                aria-label="Opciones de respuesta"
                className="grid gap-2"
              >
                {OPCION_LETTERS.map((letter) => {
                  const text = getPreguntaOptionText(pregunta, letter);
                  const isCorrectOpt = pregunta.correcta === letter;
                  const isChosen = selectedOption === letter;

                  let optClass =
                    'border-edge bg-canvas text-ink hover:border-edge-strong hover:bg-subtle';

                  if (revealed) {
                    if (isCorrectOpt) {
                      optClass =
                        'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] font-medium dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]';
                    } else if (isChosen && !isCorrectOpt) {
                      optClass =
                        'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] font-medium dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]';
                    } else {
                      optClass = 'border-edge bg-canvas text-ink-muted';
                    }
                  } else if (isChosen) {
                    optClass =
                      'border-edge-strong bg-subtle text-ink font-medium';
                  }

                  return (
                    <button
                      key={letter}
                      type="button"
                      disabled={revealed}
                      onClick={() =>
                        setSelectedOption((prev) =>
                          prev === letter ? null : letter
                        )
                      }
                      aria-pressed={isChosen}
                      className={`flex min-h-12 w-full items-start gap-3 rounded-md border px-4 py-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default ${optClass}`}
                    >
                      <span className="mt-0.5 shrink-0 font-mono text-xs font-semibold">
                        {letter})
                      </span>
                      <span className="min-w-0 flex-1 leading-snug">
                        {text}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Anverso
              </div>
              <div className="min-w-0 break-words">
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  components={cardMarkdownComponents}
                >
                  {frontHasCloze
                    ? revealed
                      ? formatClozeRevealed(rawFront)
                      : formatClozeFront(rawFront)
                    : rawFront || '(Sin anverso)'}
                </Markdown>
              </div>
            </div>
          )}
        </div>

        {/* REVERSO / EXPLICACIÓN (al revelar) */}
        {revealed && (
          <div className="space-y-3.5 px-4 py-5 sm:px-6">
            {isPregunta && pregunta ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2.5 py-1 font-medium text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>
                      Respuesta correcta:{' '}
                      <strong className="font-mono">{pregunta.correcta}</strong>
                    </span>
                  </span>

                  {selectedOption && (
                    <span
                      className={`rounded px-2 py-1 font-mono ${
                        selectedOption === pregunta.correcta
                          ? 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]'
                          : 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]'
                      }`}
                    >
                      Tu selección: {selectedOption}
                    </span>
                  )}
                </div>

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
              </>
            ) : (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Respuesta / Reverso
                </div>
                <div className="min-w-0 break-words">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={cardMarkdownComponents}
                  >
                    {rawBack || '(Sin reverso)'}
                  </Markdown>
                </div>
              </div>
            )}

            {/* Corrección oficial 2026 del epígrafe si existe */}
            {epigrafe?.correccion_oficial?.trim() && (
              <aside className="rounded-r-md border-l-[3px] border-l-[#B45309] bg-[#FFFBEB] px-3.5 py-2.5 text-sm text-[#92400E] dark:border-l-[#F59E0B] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Corrección oficial 2026</span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">
                  {epigrafe.correccion_oficial.trim()}
                </p>
              </aside>
            )}

            {/* Mnemotecnia del epígrafe si existe */}
            {epigrafe?.mnemotecnia?.trim() && (
              <aside className="rounded-md bg-subtle px-3.5 py-2.5 text-sm text-ink-secondary">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Mnemotecnia del epígrafe</span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-ink">
                  {epigrafe.mnemotecnia.trim()}
                </p>
              </aside>
            )}

            {/* Acceso rápido al epígrafe en Temario */}
            {effectiveTemaId !== null &&
              effectiveEpigrafeId &&
              onOpenInTemario && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-ink-muted">
                    <span className="font-mono font-semibold text-ink-secondary tabular-nums">
                      Tema {formatTemaNumber(effectiveTemaId)}
                      {epigrafe ? ` · ${epigrafe.codigo_jerarquico}` : ''}
                    </span>
                    {epigrafe ? ` — ${epigrafe.titulo}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenInTemario(effectiveTemaId, effectiveEpigrafeId)
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Abrir epígrafe en Temario</span>
                  </button>
                </div>
              )}
          </div>
        )}
      </article>

      {/* Error de guardado inline */}
      {saveError && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0"
            strokeWidth={1.75}
          />
          <span>{saveError}</span>
        </div>
      )}

      {/* Zona inferior anclada al pulgar (opaca, sin blur, botones min-h-12) */}
      <div className="sticky bottom-14 z-10 -mx-4 mt-4 border-t border-edge bg-canvas px-4 py-3 sm:-mx-6 sm:px-6 md:bottom-0">
        {!revealed ? (
          <button
            type="button"
            onClick={handleReveal}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            <Eye className="h-4 w-4" strokeWidth={1.75} />
            <span>Mostrar respuesta</span>
          </button>
        ) : (
          <div
            role="group"
            aria-label="Calificación FSRS"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {GRADE_CONFIG.map((cfg) => {
              const previewItem = schedulePreview?.[cfg.grade];
              const intervalLabel = previewItem
                ? formatFsrsInterval(reviewAnchorDate, previewItem.card.due)
                : '—';
              const isSavingThis = savingGrade === cfg.grade;

              return (
                <button
                  key={cfg.grade}
                  type="button"
                  disabled={savingGrade !== null}
                  onClick={() => void handleRate(cfg.grade)}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-md border px-4 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-60 ${cfg.buttonClass}`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold leading-tight">
                    {isSavingThis && (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                    )}
                    <span>{cfg.label}</span>
                  </span>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${cfg.intervalClass}`}
                  >
                    {intervalLabel}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
