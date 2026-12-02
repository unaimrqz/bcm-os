import { useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Landmark,
  Loader2,
  PlayCircle,
  Radio,
  RotateCcw,
} from 'lucide-react';
import type { RadarItemStatus } from '../../lib/database.types';
import { RadarMarkdown } from './RadarMarkdown';
import {
  RADAR_CATEGORIA_META,
  formatRadarItemDateLabel,
  formatTemaCode,
  isUnreadStatus,
  sanitizeExternalUrl,
  type RadarEnrichedItem,
} from './types';

interface RadarItemRowProps {
  entry: RadarEnrichedItem;
  busy: boolean;
  onChangeStatus: (itemId: string, nextStatus: RadarItemStatus) => void;
}

const COLLAPSE_THRESHOLD_CHARS = 650;

export function RadarItemRow({
  entry,
  busy,
  onChangeStatus,
}: RadarItemRowProps) {
  const { item, fuente, tema, isOfficial, effectiveDate } = entry;
  const unread = isUnreadStatus(item.status);
  const isArchived = item.status === 'archived';
  const safeUrl = sanitizeExternalUrl(item.url_origen);

  const isLongSummary = item.resumen_md.length > COLLAPSE_THRESHOLD_CHARS;
  const [expanded, setExpanded] = useState(false);

  const leftBorderClass = isOfficial
    ? 'border-l-[3px] border-l-accent'
    : unread
      ? 'border-l-[3px] border-l-[#D97706] dark:border-l-[#B45309]'
      : 'border-l-[3px] border-l-edge-strong';

  const sourceLabel = fuente
    ? fuente.nombre
    : isOfficial
      ? 'Fuente oficial'
      : 'Academia / YouTube';

  const SourceIcon =
    fuente?.tipo === 'bocm'
      ? FileText
      : fuente?.tipo === 'youtube_channel'
        ? PlayCircle
        : isOfficial
          ? Landmark
          : Radio;

  const categoriaMeta = RADAR_CATEGORIA_META[item.categoria];
  const displayMarkdown =
    isLongSummary && !expanded
      ? `${item.resumen_md.slice(0, COLLAPSE_THRESHOLD_CHARS).trimEnd()}…`
      : item.resumen_md;

  return (
    <article
      className={`px-4 py-4 transition-colors sm:px-5 ${leftBorderClass} ${
        isArchived ? 'bg-canvas' : 'bg-surface'
      }`}
    >
      {/* Cabecera compacta de metadatos */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {unread && (
            <span
              aria-label="Sin leer"
              title="Sin leer"
              className={`h-2 w-2 shrink-0 rounded-full ${
                isOfficial
                  ? 'bg-accent'
                  : 'bg-[#D97706] dark:bg-[#F59E0B]'
              }`}
            />
          )}

          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
              isOfficial
                ? 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]'
                : 'bg-[#FFFBEB] text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]'
            }`}
          >
            <SourceIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span className="max-w-[180px] truncate sm:max-w-[260px]">
              {sourceLabel}
            </span>
          </span>

          <span className="rounded-md bg-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary">
            {categoriaMeta.shortLabel}
          </span>

          {item.prioridad === 1 && (
            <span className="rounded-md bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B91C1C] tabular-nums dark:bg-[#261315] dark:text-[#FCA5A5]">
              P1 · Crítica
            </span>
          )}

          {item.tema_sugerido_id !== null && (
            <span
              title={
                tema
                  ? `${formatTemaCode(tema.id)} · ${tema.titulo}`
                  : formatTemaCode(item.tema_sugerido_id)
              }
              className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-muted tabular-nums"
            >
              {formatTemaCode(item.tema_sugerido_id)}
            </span>
          )}
        </div>

        <time
          dateTime={effectiveDate ?? undefined}
          title={
            item.published_at !== null
              ? 'Fecha de publicación'
              : 'Fecha de detección por el Radar (sin fecha oficial publicada)'
          }
          className="shrink-0 font-mono text-xs text-ink-muted tabular-nums"
        >
          {formatRadarItemDateLabel(item)}
        </time>
      </div>

      {/* Título */}
      <h3
        className={`mt-2 text-[15px] font-semibold tracking-tight sm:text-base ${
          isArchived ? 'text-ink-secondary' : 'text-ink'
        }`}
      >
        {item.titulo}
      </h3>

      {/* Resumen Markdown */}
      <div className="mt-2">
        <RadarMarkdown content={displayMarkdown} />

        {isLongSummary && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Mostrar menos</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Ver resumen completo</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Acciones en 1 clic (siempre visibles, ergonómicas en móvil) */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
        <div className="flex flex-wrap items-center gap-2">
          {safeUrl && (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <ExternalLink className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
              <span>Abrir original</span>
            </a>
          )}

          {item.status === 'approved' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F0FDF4] px-2 py-1 text-xs font-medium text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]">
              <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Revisado</span>
            </span>
          )}

          {item.status === 'archived' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-2 py-1 text-xs font-medium text-ink-muted">
              <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Archivado</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unread ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onChangeStatus(item.id, 'approved')}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge-strong bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Check className="h-3.5 w-3.5 text-[#15803D] dark:text-[#86EFAC]" strokeWidth={1.75} />
                )}
                <span>Marcar leído</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => onChangeStatus(item.id, 'archived')}
                aria-label="Archivar aviso"
                title="Archivar aviso"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="hidden sm:inline">Archivar</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onChangeStatus(item.id, 'pending')}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>Marcar sin leer</span>
              </button>

              {item.status !== 'archived' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeStatus(item.id, 'archived')}
                  aria-label="Archivar aviso"
                  title="Archivar aviso"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="hidden sm:inline">Archivar</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}
