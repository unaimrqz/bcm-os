import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { sanitizeExternalUrl } from './types';

interface RadarMarkdownProps {
  content: string;
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h4 className="mt-3 mb-1.5 text-sm font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h2: ({ children }) => (
    <h4 className="mt-3 mb-1.5 text-sm font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-2.5 mb-1 text-sm font-semibold text-ink first:mt-0">
      {children}
    </h5>
  ),
  p: ({ children }) => (
    <p className="mb-2 text-sm leading-relaxed text-ink-secondary last:mb-0">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-4 text-sm leading-relaxed text-ink-secondary marker:text-ink-muted">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-4 text-sm leading-relaxed text-ink-secondary marker:font-mono marker:text-xs marker:text-ink-muted">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-edge-strong pl-3 text-sm leading-relaxed text-ink-secondary">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-edge" />,
  strong: ({ children }) => (
    <strong className="font-semibold text-ink">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ href, children }) => {
    const safeHref = sanitizeExternalUrl(href);
    if (!safeHref) {
      return <span className="text-ink-secondary">{children}</span>;
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="text-ink underline decoration-edge-strong underline-offset-2 transition-colors hover:text-accent hover:decoration-accent dark:hover:text-red-400"
      >
        {children}
      </a>
    );
  },
  code: ({ className, children }) => {
    const isBlock = Boolean(className);
    if (isBlock) {
      return (
        <code className="block font-mono text-xs leading-relaxed text-ink">
          {children}
        </code>
      );
    }
    return (
      <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-xs text-ink">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md bg-subtle p-3">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-2.5 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs tabular-nums">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-edge bg-subtle text-[11px] font-semibold text-ink-secondary">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-edge">{children}</tbody>
  ),
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => (
    <th className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-2.5 py-1.5 align-top text-ink-secondary">{children}</td>
  ),
};

export function RadarMarkdown({ content }: RadarMarkdownProps) {
  return (
    <div className="min-w-0 break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </Markdown>
    </div>
  );
}
