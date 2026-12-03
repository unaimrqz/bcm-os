import { useMemo } from 'react';
import {
  AlertTriangle,
  ClipboardCheck,
  FileText,
  HelpCircle,
  Quote,
} from 'lucide-react';
import {
  getMasteryToneClasses,
  type EpigrafeMasteryMetrics,
  type FailedQuoteHighlight,
} from '../../lib/learningEngine';
import { getUnmatchedEpigrafeFailedQuotes } from './activeReading';
import { EpigrafeNotesPanel } from './EpigrafeNotesPanel';
import { MarkdownContent } from './MarkdownContent';
import type {
  EpigrafeReaderRow,
  EpigrafeTestTarget,
  SaveNotesResult,
} from './types';

interface EpigrafeCardProps {
  epigrafe: EpigrafeReaderRow;
  questionCount: number;
  mastery?: EpigrafeMasteryMetrics | null;
  failedQuotes?: readonly FailedQuoteHighlight[];
  epigrafeOwnFailedQuotes?: readonly FailedQuoteHighlight[];
  occlusionEnabled?: boolean;
  occlusionDefaultRevealed?: boolean;
  occlusionEpoch?: number;
  searchQuery?: string;
  highlighted?: boolean;
  onSaveNotes: (
    epigrafeId: string,
    notasPersonales: string | null,
    mnemotecnia: string | null
  ) => Promise<SaveNotesResult>;
  onStartEpigrafeTest?: (target: EpigrafeTestTarget) => void;
}

export function EpigrafeCard({
  epigrafe,
  questionCount,
  mastery = null,
  failedQuotes = [],
  epigrafeOwnFailedQuotes = [],
  occlusionEnabled = false,
  occlusionDefaultRevealed = false,
  occlusionEpoch = 0,
  searchQuery = '',
  highlighted = false,
  onSaveNotes,
  onStartEpigrafeTest,
}: EpigrafeCardProps) {
  const hasCorrection = Boolean(epigrafe.correccion_oficial?.trim());
  const hasContent = Boolean(epigrafe.contenido_md?.trim());
  const isEmptySectionHeading = !hasContent && !hasCorrection;
  const isTopLevelHeading = !epigrafe.codigo_jerarquico.includes('.');
  const canLaunchTest = questionCount > 0 && Boolean(onStartEpigrafeTest);
  const questionLabel =
    questionCount === 1 ? '1 pregunta' : `${questionCount} preguntas`;

  const masteryPct = mastery?.masteryPct ?? null;
  const masteryTone = getMasteryToneClasses(masteryPct);

  const unmatchedFailedQuotes = useMemo(() => {
    if (epigrafeOwnFailedQuotes.length === 0) return [];
    const combinedMd = `${epigrafe.contenido_md ?? ''}\n${epigrafe.correccion_oficial ?? ''}`;
    return getUnmatchedEpigrafeFailedQuotes(combinedMd, epigrafeOwnFailedQuotes);
  }, [
    epigrafe.contenido_md,
    epigrafe.correccion_oficial,
    epigrafeOwnFailedQuotes,
  ]);

  const handleLaunchTest = () => {
    if (!canLaunchTest || !onStartEpigrafeTest) return;
    onStartEpigrafeTest({
      epigrafeId: epigrafe.id,
      temaId: epigrafe.tema_id,
      codigoJerarquico: epigrafe.codigo_jerarquico,
      titulo: epigrafe.titulo,
    });
  };

  if (isEmptySectionHeading) {
    const HeadingTag = isTopLevelHeading ? 'h2' : 'h3';

    return (
      <section
        id={`epigrafe-${epigrafe.id}`}
        className={`scroll-mt-44 pt-7 pb-3 first:pt-2 lg:scroll-mt-28 ${
          highlighted
            ? '-mx-3 rounded-lg bg-subtle/60 px-3 transition-colors'
            : ''
        }`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <span className="shrink-0 font-mono text-xs font-semibold text-ink-muted tabular-nums">
              {epigrafe.codigo_jerarquico}
            </span>
            <HeadingTag
              className={
                isTopLevelHeading
                  ? 'min-w-0 text-lg font-semibold leading-snug tracking-tight text-ink sm:text-xl'
                  : 'min-w-0 text-base font-semibold leading-snug tracking-tight text-ink'
              }
            >
              {epigrafe.titulo}
            </HeadingTag>
          </div>

          <div className="flex items-center gap-2.5">
            {epigrafe.pagina_pdf !== null && (
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                p. {epigrafe.pagina_pdf}
              </span>
            )}
            {masteryPct !== null && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${masteryTone.badge}`}
              >
                {masteryPct}%
              </span>
            )}
            {canLaunchTest && (
              <button
                type="button"
                onClick={handleLaunchTest}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
              >
                <ClipboardCheck
                  className="h-3.5 w-3.5 text-accent dark:text-red-400"
                  strokeWidth={1.75}
                />
                <span className="tabular-nums">Test ({questionCount})</span>
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <article
      id={`epigrafe-${epigrafe.id}`}
      className={`scroll-mt-44 py-7 first:pt-2 last:pb-2 lg:scroll-mt-28 ${
        highlighted
          ? '-mx-3 rounded-lg bg-subtle/60 px-3 transition-colors'
          : ''
      }`}
    >
      <header className="mb-4 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 shrink-0 rounded-md bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-ink-secondary tabular-nums">
            {epigrafe.codigo_jerarquico}
          </span>
          <h2 className="min-w-0 text-base font-semibold leading-snug tracking-tight text-ink sm:text-lg">
            {epigrafe.titulo}
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-muted">
            {epigrafe.pagina_pdf !== null && (
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                PDF p. {epigrafe.pagina_pdf}
              </span>
            )}

            {!canLaunchTest && (
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                {questionLabel}
              </span>
            )}

            {/* Micro-indicador de Dominio del epígrafe */}
            <span
              title={
                masteryPct !== null
                  ? `Dominio estimado del epígrafe (${mastery?.answeredAttempts ?? 0} respuestas)`
                  : 'Epígrafe aún sin respuestas evaluadas'
              }
              className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${masteryTone.badge}`}
            >
              {masteryPct !== null ? `Dominio ${masteryPct}%` : 'Sin evaluar'}
            </span>

            {mastery && mastery.failedDistinctQuestions > 0 && (
              <span className="inline-flex items-center rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#B91C1C] tabular-nums dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]">
                {mastery.failedDistinctQuestions === 1
                  ? '1 fallada'
                  : `${mastery.failedDistinctQuestions} falladas`}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={!canLaunchTest}
            aria-disabled={!canLaunchTest}
            onClick={handleLaunchTest}
            title={
              canLaunchTest
                ? `Hacer test de este epígrafe (${questionLabel})`
                : 'No hay preguntas activas vinculadas a este epígrafe'
            }
            className={
              canLaunchTest
                ? 'inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-9'
                : 'inline-flex min-h-10 cursor-not-allowed items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-muted opacity-60 sm:min-h-9'
            }
          >
            <ClipboardCheck
              className={`h-3.5 w-3.5 ${
                canLaunchTest ? 'text-accent dark:text-red-400' : ''
              }`}
              strokeWidth={1.75}
            />
            <span>Test del epígrafe</span>
            {canLaunchTest && (
              <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums">
                {questionCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {hasCorrection && epigrafe.correccion_oficial && (
        <aside
          aria-label="Corrección oficial 2026"
          className="mb-5 rounded-r-md border border-[#FDE68A] border-l-[3px] border-l-[#B45309] bg-[#FFFBEB] px-4 py-3 text-[#92400E] dark:border-[#42351A] dark:border-l-[#F59E0B] dark:bg-[#231C0E] dark:text-[#FCD34D]"
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle
                className="h-4 w-4 shrink-0"
                strokeWidth={1.75}
              />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Corrección oficial 2026
              </span>
            </div>
            <span className="font-mono text-[11px] opacity-80">
              00. Correcciones 2026.pdf
            </span>
          </div>
          <MarkdownContent
            content={epigrafe.correccion_oficial}
            variant="callout"
            occlusionEnabled={occlusionEnabled}
            occlusionDefaultRevealed={occlusionDefaultRevealed}
            occlusionEpoch={occlusionEpoch}
            failedQuotes={failedQuotes}
            searchQuery={searchQuery}
          />
        </aside>
      )}

      {hasContent && (
        <MarkdownContent
          content={epigrafe.contenido_md}
          variant="reading"
          occlusionEnabled={occlusionEnabled}
          occlusionDefaultRevealed={occlusionDefaultRevealed}
          occlusionEpoch={occlusionEpoch}
          failedQuotes={failedQuotes}
          searchQuery={searchQuery}
        />
      )}

      {/* Respaldo discreto para citas literales falladas del epígrafe que no coincidieron inline por formato */}
      {unmatchedFailedQuotes.length > 0 && (
        <aside
          aria-label="Citas falladas en test en este epígrafe"
          className="mt-4 space-y-2 rounded-r-md border border-[#FECACA] border-l-[3px] border-l-[#B91C1C] bg-[#FEF2F2] px-3.5 py-2.5 dark:border-[#4A2125] dark:border-l-[#F87171] dark:bg-[#261315]"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#B91C1C] dark:text-[#FCA5A5]">
            <Quote className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            <span>Fallada en test</span>
          </div>
          <ul className="space-y-1.5">
            {unmatchedFailedQuotes.map((q) => (
              <li
                key={q.preguntaId}
                className="text-xs leading-relaxed text-ink-secondary"
              >
                «{q.citaLiteral}»
              </li>
            ))}
          </ul>
        </aside>
      )}

      <EpigrafeNotesPanel
        epigrafeId={epigrafe.id}
        codigoJerarquico={epigrafe.codigo_jerarquico}
        initialNotas={epigrafe.notas_personales}
        initialMnemotecnia={epigrafe.mnemotecnia}
        onSave={onSaveNotes}
      />
    </article>
  );
}
