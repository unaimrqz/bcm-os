import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { FailedQuoteHighlight } from '../../lib/learningEngine';
import { MarkdownFigure } from '../../lib/MarkdownFigure';
import { preprocessTemarioMarkdown } from '../../lib/markdownPreprocess';
import {
  MIN_SEARCH_QUERY_LENGTH,
  normalizeSearchTerm,
  splitTextBySearchTerm,
} from '../../lib/textSearch';
import {
  OCCLUSION_CATEGORY_LABELS,
  splitTextByFailedQuotes,
  tokenizeOcclusionSegments,
  type OcclusionCategory,
} from './activeReading';

interface MarkdownContentProps {
  content: string;
  variant?: 'reading' | 'callout';
  occlusionEnabled?: boolean;
  occlusionDefaultRevealed?: boolean;
  occlusionEpoch?: number;
  failedQuotes?: readonly FailedQuoteHighlight[];
  searchQuery?: string;
}

interface OcclusionChipProps {
  text: string;
  category: OcclusionCategory;
  defaultRevealed: boolean;
  epoch: number;
}

function OcclusionChip({
  text,
  category,
  defaultRevealed,
  epoch,
}: OcclusionChipProps) {
  const [revealed, setRevealed] = useState(defaultRevealed);

  useEffect(() => {
    setRevealed(defaultRevealed);
  }, [defaultRevealed, epoch]);

  return (
    <button
      type="button"
      onClick={() => setRevealed((prev) => !prev)}
      aria-pressed={revealed}
      aria-label={
        revealed
          ? `Ocultar dato clave (${text})`
          : `Revelar ${OCCLUSION_CATEGORY_LABELS[category]}`
      }
      title={
        revealed
          ? 'Pulsa para ocultar de nuevo'
          : `Pulsa para revelar (${OCCLUSION_CATEGORY_LABELS[category]})`
      }
      className={
        revealed
          ? 'mx-0.5 inline rounded border border-[#BBF7D0] bg-[#F0FDF4] px-1.5 py-0.5 align-baseline font-medium text-[#15803D] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]'
          : 'mx-0.5 inline-flex min-h-6 items-center rounded border border-edge-strong bg-subtle px-2 py-0.5 align-baseline font-mono text-[11px] font-medium text-ink-secondary transition-colors hover:border-accent hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
      }
    >
      {revealed ? text : OCCLUSION_CATEGORY_LABELS[category]}
    </button>
  );
}

interface TransformOptions {
  occlusionEnabled: boolean;
  occlusionDefaultRevealed: boolean;
  occlusionEpoch: number;
  failedQuotes: readonly FailedQuoteHighlight[];
  searchQuery: string;
}

function renderStringWithSearch(
  text: string,
  searchQuery: string,
  keyPrefix: string
): ReactNode {
  if (!searchQuery) return text;
  const segments = splitTextBySearchTerm(text, searchQuery);
  if (segments.length === 1 && segments[0].kind === 'text') {
    return text;
  }

  return segments.map((seg, idx) => {
    if (seg.kind === 'text') {
      return <span key={`${keyPrefix}-st-${idx}`}>{seg.text}</span>;
    }
    return (
      <mark key={`${keyPrefix}-sm-${idx}`} data-search-match="true">
        {seg.text}
      </mark>
    );
  });
}

function renderStringWithOcclusion(
  text: string,
  options: TransformOptions,
  keyPrefix: string
): ReactNode {
  if (!options.occlusionEnabled) {
    return renderStringWithSearch(text, options.searchQuery, keyPrefix);
  }
  const segments = tokenizeOcclusionSegments(text);
  if (segments.length === 1 && segments[0].kind === 'text') {
    return renderStringWithSearch(text, options.searchQuery, keyPrefix);
  }

  return segments.map((seg, idx) => {
    if (seg.kind === 'text') {
      return (
        <span key={`${keyPrefix}-t-${idx}`}>
          {renderStringWithSearch(
            seg.text,
            options.searchQuery,
            `${keyPrefix}-t-${idx}`
          )}
        </span>
      );
    }
    return (
      <OcclusionChip
        key={`${keyPrefix}-o-${idx}`}
        text={seg.text}
        category={seg.category}
        defaultRevealed={options.occlusionDefaultRevealed}
        epoch={options.occlusionEpoch}
      />
    );
  });
}

function renderTextNode(
  text: string,
  options: TransformOptions,
  keyPrefix: string
): ReactNode {
  if (!text) return text;

  const quoteSegments =
    options.failedQuotes.length > 0
      ? splitTextByFailedQuotes(text, options.failedQuotes)
      : [{ kind: 'text' as const, text }];

  if (quoteSegments.length === 1 && quoteSegments[0].kind === 'text') {
    return renderStringWithOcclusion(text, options, keyPrefix);
  }

  return quoteSegments.map((seg, idx) => {
    if (seg.kind === 'text') {
      return (
        <span key={`${keyPrefix}-qt-${idx}`}>
          {renderStringWithOcclusion(
            seg.text,
            options,
            `${keyPrefix}-qt-${idx}`
          )}
        </span>
      );
    }

    return (
      <mark
        key={`${keyPrefix}-qf-${idx}`}
        title={
          seg.quote.isHighConfidenceError
            ? 'Fragmento fallado en test (alta confianza)'
            : 'Fragmento fallado en test'
        }
        className="rounded-sm bg-[#FEF2F2] px-1 py-0.5 text-ink underline decoration-[#FECACA] decoration-2 underline-offset-2 dark:bg-[#261315] dark:text-ink dark:decoration-[#7F1D1D]"
      >
        {renderStringWithOcclusion(seg.text, options, `${keyPrefix}-qf-${idx}`)}
        <span className="ml-1 inline-flex items-center rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 align-baseline font-mono text-[10px] font-medium leading-none text-[#B91C1C] no-underline dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]">
          Fallada en test
        </span>
      </mark>
    );
  });
}

function enhanceChildren(
  children: ReactNode,
  options: TransformOptions,
  keyPrefix: string
): ReactNode {
  if (
    !options.occlusionEnabled &&
    options.failedQuotes.length === 0 &&
    !options.searchQuery
  ) {
    return children;
  }

  return Children.map(children, (child, idx) => {
    const childKey = `${keyPrefix}-${idx}`;
    if (typeof child === 'string') {
      return renderTextNode(child, options, childKey);
    }

    if (isValidElement(child)) {
      // No alterar bloques de código, botones, chips, figuras o marcas ya procesadas
      if (
        child.type === 'code' ||
        child.type === 'pre' ||
        child.type === 'button' ||
        child.type === 'mark' ||
        child.type === 'img' ||
        child.type === OcclusionChip ||
        child.type === MarkdownFigure
      ) {
        return child;
      }

      const element = child as ReactElement<{ children?: ReactNode }>;
      if (element.props && element.props.children !== undefined) {
        return cloneElement(element, {
          children: enhanceChildren(element.props.children, options, childKey),
        });
      }
    }

    return child;
  });
}

function buildReadingComponents(options: TransformOptions): Components {
  return {
    h1: ({ children }) => (
      <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
        {enhanceChildren(children, options, 'h1')}
      </h3>
    ),
    h2: ({ children }) => (
      <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
        {enhanceChildren(children, options, 'h2')}
      </h3>
    ),
    h3: ({ children }) => (
      <h4 className="mt-4 mb-1.5 text-[15px] font-semibold tracking-tight text-ink first:mt-0">
        {enhanceChildren(children, options, 'h3')}
      </h4>
    ),
    h4: ({ children }) => (
      <h5 className="mt-3.5 mb-1.5 text-sm font-semibold text-ink first:mt-0">
        {enhanceChildren(children, options, 'h4')}
      </h5>
    ),
    p: ({ children }) => (
      <p className="mb-3.5 text-[15px] leading-relaxed text-ink last:mb-0 sm:text-base">
        {enhanceChildren(children, options, 'p')}
      </p>
    ),
    ul: ({ children }) => (
      <ul className="my-3 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink marker:text-ink-muted sm:text-base">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="my-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink marker:font-mono marker:text-xs marker:text-ink-muted sm:text-base">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="pl-0.5">{enhanceChildren(children, options, 'li')}</li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-3.5 border-l-2 border-edge-strong pl-4 text-[15px] leading-relaxed text-ink-secondary sm:text-base">
        {enhanceChildren(children, options, 'bq')}
      </blockquote>
    ),
    hr: () => <hr className="my-5 border-edge" />,
    strong: ({ children }) => (
      <strong className="font-semibold text-ink">{children}</strong>
    ),
    em: ({ children }) => <em className="italic">{children}</em>,
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="underline decoration-edge-strong underline-offset-2 transition-colors hover:text-accent hover:decoration-accent dark:hover:text-red-400"
      >
        {children}
      </a>
    ),
    img: ({ src, alt, title }) => (
      <MarkdownFigure src={src} alt={alt} title={title} />
    ),
    code: ({ className, children }) => {
      const isBlock = Boolean(className);
      if (isBlock) {
        return (
          <code className="block font-mono text-[13px] leading-relaxed text-ink">
            {children}
          </code>
        );
      }
      return (
        <code className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[13px] text-ink">
          {children}
        </code>
      );
    },
    pre: ({ children }) => (
      <pre className="my-3.5 overflow-x-auto rounded-md bg-subtle p-3.5">
        {children}
      </pre>
    ),
    table: ({ children }) => (
      <div className="my-4 overflow-x-auto rounded-md border border-edge">
        <table className="w-full border-collapse text-left text-sm tabular-nums">
          {children}
        </table>
      </div>
    ),
    thead: ({ children }) => (
      <thead className="border-b border-edge bg-subtle text-xs font-semibold text-ink-secondary">
        {children}
      </thead>
    ),
    tbody: ({ children }) => (
      <tbody className="divide-y divide-edge bg-surface">{children}</tbody>
    ),
    tr: ({ children }) => <tr>{children}</tr>,
    th: ({ children }) => (
      <th className="px-3 py-2 font-semibold whitespace-nowrap">
        {enhanceChildren(children, options, 'th')}
      </th>
    ),
    td: ({ children }) => (
      <td className="px-3 py-2 align-top text-ink">
        {enhanceChildren(children, options, 'td')}
      </td>
    ),
  };
}

function buildCalloutComponents(options: TransformOptions): Components {
  return {
    p: ({ children }) => (
      <p className="mb-2 text-sm leading-relaxed last:mb-0">
        {enhanceChildren(children, options, 'cp')}
      </p>
    ),
    ul: ({ children }) => (
      <ul className="my-1.5 list-disc space-y-1 pl-4 text-sm leading-relaxed">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="my-1.5 list-decimal space-y-1 pl-4 text-sm leading-relaxed">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li>{enhanceChildren(children, options, 'cli')}</li>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold">{children}</strong>
    ),
    img: ({ src, alt, title }) => (
      <MarkdownFigure src={src} alt={alt} title={title} />
    ),
    code: ({ children }) => (
      <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
        {children}
      </code>
    ),
  };
}

export function MarkdownContent({
  content,
  variant = 'reading',
  occlusionEnabled = false,
  occlusionDefaultRevealed = false,
  occlusionEpoch = 0,
  failedQuotes = [],
  searchQuery = '',
}: MarkdownContentProps) {
  const effectiveSearchQuery = useMemo(() => {
    const trimmed = searchQuery.trim();
    return normalizeSearchTerm(trimmed).length >= MIN_SEARCH_QUERY_LENGTH
      ? trimmed
      : '';
  }, [searchQuery]);

  const components = useMemo(() => {
    const options: TransformOptions = {
      occlusionEnabled,
      occlusionDefaultRevealed,
      occlusionEpoch,
      failedQuotes,
      searchQuery: effectiveSearchQuery,
    };
    return variant === 'callout'
      ? buildCalloutComponents(options)
      : buildReadingComponents(options);
  }, [
    variant,
    occlusionEnabled,
    occlusionDefaultRevealed,
    occlusionEpoch,
    failedQuotes,
    effectiveSearchQuery,
  ]);

  const processedContent = useMemo(
    () => preprocessTemarioMarkdown(content),
    [content]
  );

  return (
    <div className="min-w-0 break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {processedContent}
      </Markdown>
    </div>
  );
}
