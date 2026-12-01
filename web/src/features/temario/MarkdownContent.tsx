import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownContentProps {
  content: string;
  variant?: 'reading' | 'callout';
}

const readingComponents: Components = {
  h1: ({ children }) => (
    <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-5 mb-2 text-base font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-4 mb-1.5 text-[15px] font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h5 className="mt-3.5 mb-1.5 text-sm font-semibold text-ink first:mt-0">
      {children}
    </h5>
  ),
  p: ({ children }) => (
    <p className="mb-3.5 text-[15px] leading-relaxed text-ink last:mb-0 sm:text-base">
      {children}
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
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3.5 border-l-2 border-edge-strong pl-4 text-[15px] leading-relaxed text-ink-secondary sm:text-base">
      {children}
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
    <th className="px-3 py-2 font-semibold whitespace-nowrap">{children}</th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 align-top text-ink">{children}</td>
  ),
};

const calloutComponents: Components = {
  p: ({ children }) => (
    <p className="mb-2 text-sm leading-relaxed last:mb-0">{children}</p>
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
  li: ({ children }) => <li>{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  code: ({ children }) => (
    <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
      {children}
    </code>
  ),
};

export function MarkdownContent({
  content,
  variant = 'reading',
}: MarkdownContentProps) {
  return (
    <div className="min-w-0 break-words">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={
          variant === 'callout' ? calloutComponents : readingComponents
        }
      >
        {content}
      </Markdown>
    </div>
  );
}
