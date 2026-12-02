import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ExternalLink,
  FileText,
  Loader2,
  X,
} from 'lucide-react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { fetchEpigrafeFull } from './api';
import { formatTemaNumber, type EpigrafeFull } from './types';

interface EpigrafeDrawerProps {
  epigrafeId: string | null;
  temaTitle?: string | null;
  onClose: () => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h4 className="mt-4 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h2: ({ children }) => (
    <h4 className="mt-4 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-3.5 mb-1.5 text-sm font-semibold text-ink first:mt-0">
      {children}
    </h5>
  ),
  p: ({ children }) => (
    <p className="mb-3 text-[15px] leading-relaxed text-ink last:mb-0">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-ink marker:text-ink-muted">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2.5 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed text-ink marker:font-mono marker:text-xs marker:text-ink-muted">
      {children}
    </ol>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-edge-strong pl-3.5 text-sm leading-relaxed text-ink-secondary">
      {children}
    </blockquote>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  code: ({ children }) => (
    <code className="rounded bg-subtle px-1 py-0.5 font-mono text-xs text-ink">
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-md border border-edge">
      <table className="w-full border-collapse text-left text-xs tabular-nums">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-edge bg-subtle font-semibold text-ink-secondary">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-edge bg-surface">{children}</tbody>
  ),
  th: ({ children }) => <th className="px-2.5 py-1.5">{children}</th>,
  td: ({ children }) => <td className="px-2.5 py-1.5 align-top">{children}</td>,
};

export function EpigrafeDrawer({
  epigrafeId,
  temaTitle,
  onClose,
  onOpenInTemario,
}: EpigrafeDrawerProps) {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; epigrafe: EpigrafeFull | null }
  >({ status: 'loading' });

  useEffect(() => {
    if (!epigrafeId) return;

    let cancelled = false;
    setState({ status: 'loading' });

    fetchEpigrafeFull(epigrafeId)
      .then((epigrafe) => {
        if (!cancelled) {
          setState({ status: 'ready', epigrafe });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            message:
              err instanceof Error
                ? err.message
                : 'No se pudo cargar el epígrafe.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [epigrafeId]);

  useEffect(() => {
    if (!epigrafeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [epigrafeId, onClose]);

  if (!epigrafeId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Consulta rápida de epígrafe"
    >
      <div
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 bg-black/45"
      />

      <div className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-edge bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xs">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-edge px-4">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen
              className="h-4 w-4 shrink-0 text-ink-muted"
              strokeWidth={1.75}
            />
            <span className="truncate text-sm font-semibold tracking-tight text-ink">
              Referencia del temario
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar visor de epígrafe"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          {state.status === 'loading' && (
            <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-ink-secondary">
              <Loader2
                className="h-4 w-4 animate-spin text-accent"
                strokeWidth={1.75}
              />
              <span>Cargando epígrafe oficial...</span>
            </div>
          )}

          {state.status === 'error' && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                strokeWidth={1.75}
              />
              <span>{state.message}</span>
            </div>
          )}

          {state.status === 'ready' && !state.epigrafe && (
            <p className="py-10 text-center text-sm text-ink-secondary">
              No se encontró el epígrafe en la base de datos.
            </p>
          )}

          {state.status === 'ready' && state.epigrafe && (
            <div className="space-y-4">
              <div className="space-y-2 border-b border-edge pb-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  <span className="font-mono font-semibold text-accent tabular-nums dark:text-red-400">
                    Tema {formatTemaNumber(state.epigrafe.tema_id)}
                  </span>
                  {temaTitle && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{temaTitle}</span>
                    </>
                  )}
                  {state.epigrafe.pagina_pdf !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                        p. {state.epigrafe.pagina_pdf}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 shrink-0 rounded-md bg-subtle px-2 py-0.5 font-mono text-xs font-semibold text-ink-secondary tabular-nums">
                    {state.epigrafe.codigo_jerarquico}
                  </span>
                  <h3 className="text-base font-semibold leading-snug tracking-tight text-ink">
                    {state.epigrafe.titulo}
                  </h3>
                </div>
              </div>

              {state.epigrafe.correccion_oficial?.trim() && (
                <aside className="rounded-r-md border border-[#FDE68A] border-l-[3px] border-l-[#B45309] bg-[#FFFBEB] px-3.5 py-3 text-sm text-[#92400E] dark:border-[#42351A] dark:border-l-[#F59E0B] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Corrección oficial 2026</span>
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {state.epigrafe.correccion_oficial}
                  </p>
                </aside>
              )}

              {state.epigrafe.contenido_md.trim() ? (
                <div className="min-w-0 break-words">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={markdownComponents}
                  >
                    {state.epigrafe.contenido_md}
                  </Markdown>
                </div>
              ) : (
                <p className="text-sm text-ink-muted">
                  Este epígrafe es un encabezado de sección sin cuerpo propio.
                </p>
              )}
            </div>
          )}
        </div>

        {state.status === 'ready' && state.epigrafe && onOpenInTemario && (
          <footer className="shrink-0 border-t border-edge px-4 py-3">
            <button
              type="button"
              onClick={() => {
                if (!state.epigrafe) return;
                const { tema_id, id } = state.epigrafe;
                onClose();
                onOpenInTemario(tema_id, id);
              }}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-edge bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
              <span>Abrir epígrafe en Temario completo</span>
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
