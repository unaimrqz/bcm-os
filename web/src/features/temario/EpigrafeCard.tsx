import {
  AlertTriangle,
  ClipboardCheck,
  FileText,
  HelpCircle,
} from 'lucide-react';
import { EpigrafeNotesPanel } from './EpigrafeNotesPanel';
import { MarkdownContent } from './MarkdownContent';
import type { EpigrafeReaderRow, SaveNotesResult } from './types';

interface EpigrafeCardProps {
  epigrafe: EpigrafeReaderRow;
  questionCount: number;
  highlighted?: boolean;
  onSaveNotes: (
    epigrafeId: string,
    notasPersonales: string | null,
    mnemotecnia: string | null
  ) => Promise<SaveNotesResult>;
}

export function EpigrafeCard({
  epigrafe,
  questionCount,
  highlighted = false,
  onSaveNotes,
}: EpigrafeCardProps) {
  const hasCorrection = Boolean(epigrafe.correccion_oficial?.trim());
  const questionLabel =
    questionCount === 1 ? '1 pregunta' : `${questionCount} preguntas`;

  return (
    <article
      id={`epigrafe-${epigrafe.id}`}
      className={`scroll-mt-32 py-7 first:pt-2 last:pb-2 lg:scroll-mt-20 ${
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
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
            {epigrafe.pagina_pdf !== null && (
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                PDF p. {epigrafe.pagina_pdf}
              </span>
            )}

            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
              {questionLabel}
            </span>
          </div>

          <button
            type="button"
            disabled
            aria-disabled="true"
            title="Lanzar test por epígrafe estará disponible en T1.4"
            className="inline-flex min-h-10 cursor-not-allowed items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-muted opacity-70 sm:min-h-9"
          >
            <ClipboardCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Test del epígrafe</span>
            <span className="rounded bg-subtle px-1 py-0.5 font-mono text-[10px] text-ink-muted tabular-nums">
              T1.4
            </span>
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
          />
        </aside>
      )}

      <MarkdownContent content={epigrafe.contenido_md} variant="reading" />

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
