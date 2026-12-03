import {
  Children,
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownFigure } from '../../lib/MarkdownFigure';
import { preprocessTemarioMarkdown } from '../../lib/markdownPreprocess';
import {
  MIN_SEARCH_QUERY_LENGTH,
  normalizeSearchTerm,
  splitTextBySearchTerm,
} from '../../lib/textSearch';
import { fetchEpigrafeFull } from './api';
import { formatTemaNumber, type EpigrafeFull } from './types';

interface EpigrafeDrawerProps {
  epigrafeId: string | null;
  temaTitle?: string | null;
  onClose: () => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

function renderHighlightedText(
  text: string,
  searchQuery: string,
  keyPrefix: string
): ReactNode {
  if (!searchQuery) return text;
  const segments = splitTextBySearchTerm(text, searchQuery);
  if (segments.length === 1 && segments[0].kind === 'text') {
    return text;
  }

  return segments.map((seg, idx) =>
    seg.kind === 'match' ? (
      <mark key={`${keyPrefix}-m-${idx}`} data-search-match="true">
        {seg.text}
      </mark>
    ) : (
      <span key={`${keyPrefix}-t-${idx}`}>{seg.text}</span>
    )
  );
}

function enhanceDrawerChildren(
  children: ReactNode,
  searchQuery: string,
  keyPrefix: string
): ReactNode {
  if (!searchQuery) return children;

  return Children.map(children, (child, idx) => {
    const childKey = `${keyPrefix}-${idx}`;
    if (typeof child === 'string') {
      return renderHighlightedText(child, searchQuery, childKey);
    }

    if (isValidElement(child)) {
      if (
        child.type === 'code' ||
        child.type === 'pre' ||
        child.type === 'button' ||
        child.type === 'mark' ||
        child.type === 'img' ||
        child.type === MarkdownFigure
      ) {
        return child;
      }

      const element = child as ReactElement<{ children?: ReactNode }>;
      if (element.props && element.props.children !== undefined) {
        return cloneElement(element, {
          children: enhanceDrawerChildren(
            element.props.children,
            searchQuery,
            childKey
          ),
        });
      }
    }

    return child;
  });
}

function buildDrawerMarkdownComponents(searchQuery: string): Components {
  return {
    h1: ({ children }) => (
      <h4 className="mt-4 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
        {enhanceDrawerChildren(children, searchQuery, 'h1')}
      </h4>
    ),
    h2: ({ children }) => (
      <h4 className="mt-4 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
        {enhanceDrawerChildren(children, searchQuery, 'h2')}
      </h4>
    ),
    h3: ({ children }) => (
      <h5 className="mt-3.5 mb-1.5 text-sm font-semibold text-ink first:mt-0">
        {enhanceDrawerChildren(children, searchQuery, 'h3')}
      </h5>
    ),
    p: ({ children }) => (
      <p className="mb-3 text-[15px] leading-relaxed text-ink last:mb-0">
        {enhanceDrawerChildren(children, searchQuery, 'p')}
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
    li: ({ children }) => (
      <li>{enhanceDrawerChildren(children, searchQuery, 'li')}</li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-3 border-l-2 border-edge-strong pl-3.5 text-sm leading-relaxed text-ink-secondary">
        {enhanceDrawerChildren(children, searchQuery, 'bq')}
      </blockquote>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-ink">{children}</strong>
    ),
    img: ({ src, alt, title }) => (
      <MarkdownFigure src={src} alt={alt} title={title} />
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
    th: ({ children }) => (
      <th className="px-2.5 py-1.5">
        {enhanceDrawerChildren(children, searchQuery, 'th')}
      </th>
    ),
    td: ({ children }) => (
      <td className="px-2.5 py-1.5 align-top">
        {enhanceDrawerChildren(children, searchQuery, 'td')}
      </td>
    ),
  };
}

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

  const [drawerSearchQuery, setDrawerSearchQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  const bodyContainerRef = useRef<HTMLDivElement | null>(null);
  const matchElementsRef = useRef<HTMLElement[]>([]);

  const effectiveSearchQuery = useMemo(() => {
    const trimmed = drawerSearchQuery.trim();
    return normalizeSearchTerm(trimmed).length >= MIN_SEARCH_QUERY_LENGTH
      ? trimmed
      : '';
  }, [drawerSearchQuery]);

  const markdownComponents = useMemo(
    () => buildDrawerMarkdownComponents(effectiveSearchQuery),
    [effectiveSearchQuery]
  );

  const processedContent = useMemo(
    () =>
      state.status === 'ready' && state.epigrafe
        ? preprocessTemarioMarkdown(state.epigrafe.contenido_md)
        : '',
    [state]
  );

  // Reiniciar búsqueda local al cambiar de epígrafe
  useEffect(() => {
    setDrawerSearchQuery('');
    matchElementsRef.current = [];
    setMatchCount(0);
    setActiveMatchIndex(0);
  }, [epigrafeId]);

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

  const focusMatch = useCallback((index: number, shouldScroll: boolean) => {
    const elements = matchElementsRef.current;
    for (const el of elements) {
      el.removeAttribute('data-search-active');
    }

    if (elements.length === 0) {
      setActiveMatchIndex(0);
      return;
    }

    const safeIdx =
      ((index % elements.length) + elements.length) % elements.length;
    const target = elements[safeIdx];
    target.setAttribute('data-search-active', 'true');
    setActiveMatchIndex(safeIdx);

    if (shouldScroll) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  useEffect(() => {
    if (
      !effectiveSearchQuery ||
      state.status !== 'ready' ||
      !state.epigrafe
    ) {
      for (const el of matchElementsRef.current) {
        el.removeAttribute('data-search-active');
      }
      matchElementsRef.current = [];
      setMatchCount(0);
      setActiveMatchIndex(0);
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      const container = bodyContainerRef.current;
      if (!container) return;

      const marks = Array.from(
        container.querySelectorAll<HTMLElement>('mark[data-search-match="true"]')
      );
      matchElementsRef.current = marks;
      setMatchCount(marks.length);

      if (marks.length > 0) {
        focusMatch(0, true);
      } else {
        setActiveMatchIndex(0);
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [effectiveSearchQuery, state, focusMatch]);

  const handleStepMatch = useCallback(
    (delta: number) => {
      if (matchElementsRef.current.length === 0) return;
      focusMatch(activeMatchIndex + delta, true);
    },
    [activeMatchIndex, focusMatch]
  );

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

        {/* Barra compacta de búsqueda dentro del epígrafe para contrastar artículos/cifras */}
        {state.status === 'ready' && state.epigrafe && (
          <div className="flex shrink-0 items-center gap-1.5 border-b border-edge bg-canvas px-4 py-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={drawerSearchQuery}
                onChange={(e) => setDrawerSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleStepMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder="Buscar artículo, plazo o cifra..."
                aria-label="Buscar palabra clave en el epígrafe"
                className="min-h-10 w-full rounded-md border border-edge bg-surface py-1.5 pr-8 pl-8 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 sm:min-h-9 sm:text-sm"
              />
              {drawerSearchQuery && (
                <button
                  type="button"
                  onClick={() => setDrawerSearchQuery('')}
                  aria-label="Limpiar búsqueda en el epígrafe"
                  className="absolute top-1/2 right-1 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-ink-muted hover:bg-subtle hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>

            {effectiveSearchQuery && (
              <>
                <span
                  aria-live="polite"
                  className="shrink-0 font-mono text-xs text-ink-secondary tabular-nums"
                >
                  {matchCount > 0
                    ? `${activeMatchIndex + 1} / ${matchCount}`
                    : '0 / 0'}
                </span>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStepMatch(-1)}
                    disabled={matchCount === 0}
                    aria-label="Coincidencia anterior"
                    title="Anterior (Shift+Enter)"
                    className="inline-flex h-10 w-9 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40 sm:h-9"
                  >
                    <ChevronUp className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepMatch(1)}
                    disabled={matchCount === 0}
                    aria-label="Coincidencia siguiente"
                    title="Siguiente (Enter)"
                    className="inline-flex h-10 w-9 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40 sm:h-9"
                  >
                    <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <div
          ref={bodyContainerRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
        >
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
                    {renderHighlightedText(
                      state.epigrafe.correccion_oficial,
                      effectiveSearchQuery,
                      'corr'
                    )}
                  </p>
                </aside>
              )}

              {processedContent.trim() ? (
                <div className="min-w-0 break-words">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={markdownComponents}
                  >
                    {processedContent}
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
