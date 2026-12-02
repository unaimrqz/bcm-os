import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import {
  computeCardRetrievability,
  formatPercentEs,
  isFsrsCardOverdue,
  isFsrsCardPending,
} from '../../lib/fsrs';
import { deleteFsrsCard } from './api';
import {
  formatDueRelative,
  formatTemaNumber,
  FSRS_STATE_LABELS,
  type FsrsEnrichedCard,
} from './types';

interface DeckBrowserProps {
  cards: FsrsEnrichedCard[];
  onCardDeleted: (cardId: string) => void;
  onOpenInTemario?: (temaId: number, epigrafeId: string) => void;
}

type TypeFilter = 'todas' | 'pregunta' | 'flashcard_cloze';
type StatusFilter = 'todas' | 'pendientes' | 'nuevas' | 'programadas';

export function DeckBrowser({
  cards,
  onCardDeleted,
  onOpenInTemario,
}: DeckBrowserProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('todas');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('todas');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const now = useMemo(() => new Date(), [cards]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    return cards.filter((item) => {
      if (item.card.tipo === 'pregunta' && !item.pregunta) return false;

      if (typeFilter !== 'todas' && item.card.tipo !== typeFilter) {
        return false;
      }

      if (statusFilter === 'pendientes' && !isFsrsCardPending(item.card, now)) {
        return false;
      }
      if (statusFilter === 'nuevas' && item.card.state !== 0) {
        return false;
      }
      if (statusFilter === 'programadas' && isFsrsCardPending(item.card, now)) {
        return false;
      }

      if (!q) return true;

      const haystack = [
        item.pregunta?.enunciado ?? '',
        item.card.anverso ?? '',
        item.card.reverso ?? '',
        item.tema ? `t${formatTemaNumber(item.tema.id)} ${item.tema.titulo}` : '',
        item.epigrafe
          ? `${item.epigrafe.codigo_jerarquico} ${item.epigrafe.titulo}`
          : '',
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [cards, query, typeFilter, statusFilter, now]);

  const handleDelete = async (cardId: string) => {
    setDeletingId(cardId);
    setDeleteError(null);
    try {
      await deleteFsrsCard(cardId);
      onCardDeleted(cardId);
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : 'No se pudo eliminar la tarjeta.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
      {/* Controles de filtrado */}
      <div className="space-y-3 p-4">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar en enunciado, anverso, tema o epígrafe..."
            className="min-h-11 w-full rounded-md border border-edge bg-canvas py-2 pr-3 pl-9 text-base text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['todas', 'Todas'],
                ['pregunta', 'Preguntas'],
                ['flashcard_cloze', 'Flashcards'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter(key)}
                aria-pressed={typeFilter === key}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  typeFilter === key
                    ? 'border-accent bg-subtle text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['todas', 'Estado: Todos'],
                ['pendientes', 'Pendientes'],
                ['nuevas', 'Nuevas'],
                ['programadas', 'Programadas'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                aria-pressed={statusFilter === key}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  statusFilter === key
                    ? 'border-edge-strong bg-subtle text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {deleteError && (
        <div
          role="alert"
          className="flex items-center gap-2 bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>{deleteError}</span>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-ink-secondary">
          No hay tarjetas que coincidan con el filtro actual.
        </div>
      ) : (
        <div className="divide-y divide-edge">
          {filtered.slice(0, 120).map((item) => {
            const { card, pregunta, epigrafe, tema } = item;
            const isOverdue = isFsrsCardOverdue(card, now);
            const r = computeCardRetrievability(card, now);
            const titleText =
              card.tipo === 'pregunta' && pregunta
                ? pregunta.enunciado
                : (card.anverso ?? '(Sin texto)');
            const effectiveTemaId =
              tema?.id ?? pregunta?.tema_id ?? epigrafe?.tema_id ?? null;
            const effectiveEpigrafeId =
              epigrafe?.id ?? card.epigrafe_id ?? pregunta?.epigrafe_id ?? null;

            return (
              <div
                key={card.id}
                className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded bg-subtle px-1.5 py-0.5 font-mono font-medium text-ink-secondary">
                      {card.tipo === 'pregunta' ? 'Pregunta' : 'Flashcard'}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono font-medium tabular-nums ${
                        isOverdue
                          ? 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]'
                          : card.state === 0
                            ? 'bg-subtle text-ink'
                            : 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]'
                      }`}
                    >
                      {formatDueRelative(card.due, card.state, now)}
                    </span>
                    <span className="font-mono text-ink-muted">
                      {FSRS_STATE_LABELS[card.state]}
                    </span>
                    {effectiveTemaId !== null && (
                      <span className="font-mono text-ink-muted tabular-nums">
                        · T{formatTemaNumber(effectiveTemaId)}
                        {epigrafe ? ` (${epigrafe.codigo_jerarquico})` : ''}
                      </span>
                    )}
                  </div>

                  <p className="line-clamp-2 text-sm leading-snug text-ink">
                    {titleText}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink-muted tabular-nums">
                    <span>Reps: {card.reps}</span>
                    <span>Lapses: {card.lapses}</span>
                    {card.stability > 0 && (
                      <span>
                        S: {card.stability.toFixed(1).replace('.', ',')}d
                      </span>
                    )}
                    {card.difficulty > 0 && (
                      <span>
                        D: {card.difficulty.toFixed(1).replace('.', ',')}
                      </span>
                    )}
                    {r !== null && <span>R: {formatPercentEs(r, 0)}</span>}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {effectiveTemaId !== null &&
                    effectiveEpigrafeId &&
                    onOpenInTemario && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenInTemario(effectiveTemaId, effectiveEpigrafeId)
                        }
                        title="Abrir epígrafe en Temario"
                        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
                      >
                        <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span className="sm:hidden">Temario</span>
                      </button>
                    )}

                  <button
                    type="button"
                    disabled={deletingId === card.id}
                    onClick={() => void handleDelete(card.id)}
                    aria-label="Eliminar tarjeta de FSRS"
                    title="Eliminar tarjeta de FSRS"
                    className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-md border border-edge bg-surface text-ink-muted transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:hover:border-[#4A2125] dark:hover:bg-[#261315] dark:hover:text-[#FCA5A5] disabled:opacity-50"
                  >
                    {deletingId === card.id ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                </div>
              </div>
            );
          })}

          {filtered.length > 120 && (
            <div className="px-4 py-3 text-center font-mono text-xs text-ink-muted tabular-nums">
              Mostrando 120 de {filtered.length} tarjetas. Usa el buscador para
              acotar.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
