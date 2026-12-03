import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CircleSlash,
  Clock,
  Flag,
  Play,
  XCircle,
} from 'lucide-react';
import {
  formatDecimalEs,
  formatHumanDuration,
  formatMsShort,
  formatSessionDate,
} from '../scoring';
import { PsicoStimulusBlock, PsicoSvgBox } from './PsicoSvg';
import { summarizePsicoItems } from './storage';
import {
  PSICO_APTITUD_META,
  PSICO_OPTION_LETTERS,
  PSICO_TARGET_SEC_PER_QUESTION,
  type PsicoAptitudId,
  type PsicoSessionRecord,
} from './types';

export type PsicoReviewFilter =
  | 'todas'
  | 'fallos'
  | 'blancos'
  | 'dudosas'
  | 'aciertos';

interface PsicoResultsViewProps {
  session: PsicoSessionRecord;
  initialFilter?: PsicoReviewFilter;
  onBack: () => void;
  onTrainAptitud: (aptitud: PsicoAptitudId) => void;
}

export function PsicoResultsView({
  session,
  initialFilter = 'todas',
  onBack,
  onTrainAptitud,
}: PsicoResultsViewProps) {
  const [filter, setFilter] = useState<PsicoReviewFilter>(() => {
    if (initialFilter === 'fallos' && session.score.fallos === 0) return 'todas';
    return initialFilter;
  });

  const doubtfulCount = useMemo(
    () => session.items.filter((i) => i.marcadaDudosa).length,
    [session.items]
  );

  const reserveSplit = useMemo(() => {
    if (session.modo !== 'simulacro_cam') return null;
    const titulares = session.items.filter((i) => !i.question.esReserva);
    const reservas = session.items.filter((i) => Boolean(i.question.esReserva));
    if (reservas.length === 0) return null;
    return {
      titulares: summarizePsicoItems(titulares),
      reservas: summarizePsicoItems(reservas),
    };
  }, [session]);

  const filteredItems = useMemo(() => {
    return session.items
      .map((item, idx) => ({ item, number: idx + 1 }))
      .filter(({ item }) => {
        switch (filter) {
          case 'fallos':
            return item.respuestaDada !== null && !item.esCorrecta;
          case 'blancos':
            return item.respuestaDada === null;
          case 'dudosas':
            return item.marcadaDudosa;
          case 'aciertos':
            return item.respuestaDada !== null && Boolean(item.esCorrecta);
          case 'todas':
            return true;
        }
      });
  }, [session.items, filter]);

  const avgSec = session.avgTimeMs / 1000;
  const paceGood = avgSec <= PSICO_TARGET_SEC_PER_QUESTION;
  const paceWarn =
    avgSec > PSICO_TARGET_SEC_PER_QUESTION && avgSec <= 75;

  const filterTabs: Array<{
    key: PsicoReviewFilter;
    label: string;
    count: number;
  }> = [
    { key: 'todas', label: 'Todas', count: session.score.total },
    { key: 'fallos', label: 'Fallos', count: session.score.fallos },
    { key: 'blancos', label: 'En blanco', count: session.score.blancos },
    { key: 'dudosas', label: 'Dudosas', count: doubtfulCount },
    { key: 'aciertos', label: 'Aciertos', count: session.score.aciertos },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Volver a Psicotécnicos</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <span className="rounded bg-subtle px-2 py-0.5 font-medium text-ink-secondary">
            {session.modo === 'simulacro_cam'
              ? 'Simulacro Oficial CAM (40+4)'
              : `Entrenamiento · ${session.correctionMode === 'estudio' ? 'Estudio' : 'Examen'}`}
          </span>
          <span className="font-mono tabular-nums">
            {formatSessionDate(session.finishedAt)}
          </span>
        </div>
      </div>

      {/* Marcador oficial CAM */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Nota oficial CAM (A − F/3)
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-semibold tracking-tight text-ink tabular-nums sm:text-4xl">
                {formatDecimalEs(session.score.notaSobre10, 2)}
              </span>
              <span className="font-mono text-base text-ink-muted tabular-nums">
                / 10
              </span>
            </div>
            <div className="mt-1 text-xs text-ink-secondary tabular-nums">
              Puntuación neta:{' '}
              <span className="font-mono font-medium text-ink">
                {formatDecimalEs(session.score.puntuacionNeta, 2)}
              </span>{' '}
              / {session.score.total}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
            <div>
              <div className="text-ink-muted">Ritmo medio</div>
              <div
                className={`mt-0.5 font-mono text-sm font-semibold ${
                  paceGood
                    ? 'text-[#15803D] dark:text-[#86EFAC]'
                    : paceWarn
                      ? 'text-[#92400E] dark:text-[#FCD34D]'
                      : 'text-[#B91C1C] dark:text-[#FCA5A5]'
                }`}
              >
                {formatDecimalEs(avgSec, 1)} s/preg
              </div>
              <div className="text-[11px] text-ink-muted">
                Objetivo ≤ {PSICO_TARGET_SEC_PER_QUESTION} s
              </div>
            </div>

            <div>
              <div className="text-ink-muted">Duración</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-ink">
                {formatHumanDuration(session.duracionSegundos)}
              </div>
              <div className="text-[11px] text-ink-muted">
                {Math.round(session.score.porcentajeContestadas)}% contestadas
              </div>
            </div>
          </div>
        </div>

        {/* Contadores A / F / B */}
        <div className="grid grid-cols-3 divide-x divide-edge text-center">
          <div className="p-3.5">
            <div className="font-mono text-lg font-semibold text-[#15803D] tabular-nums dark:text-[#86EFAC]">
              {session.score.aciertos}
            </div>
            <div className="text-xs text-ink-muted">Aciertos</div>
          </div>
          <div className="p-3.5">
            <div className="font-mono text-lg font-semibold text-[#B91C1C] tabular-nums dark:text-[#FCA5A5]">
              {session.score.fallos}
            </div>
            <div className="text-xs text-ink-muted">Fallos (−1/3)</div>
          </div>
          <div className="p-3.5">
            <div className="font-mono text-lg font-semibold text-ink-secondary tabular-nums">
              {session.score.blancos}
            </div>
            <div className="text-xs text-ink-muted">En blanco</div>
          </div>
        </div>

        {/* Desglose Titulares (1-40) vs Reserva (41-44) en Simulacro CAM */}
        {reserveSplit && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-subtle px-5 py-3 text-xs text-ink-secondary tabular-nums">
            <span>
              Titulares (1–40):{' '}
              <strong className="font-mono text-ink">
                {formatDecimalEs(reserveSplit.titulares.notaSobre10, 2)} / 10
              </strong>{' '}
              ({reserveSplit.titulares.aciertos}A · {reserveSplit.titulares.fallos}F ·{' '}
              {reserveSplit.titulares.blancos}B)
            </span>
            <span>
              Reserva (R1–R4):{' '}
              <strong className="font-mono text-ink">
                {reserveSplit.reservas.aciertos}A · {reserveSplit.reservas.fallos}F ·{' '}
                {reserveSplit.reservas.blancos}B
              </strong>
            </span>
          </div>
        )}
      </section>

      {/* Desglose por aptitud */}
      <section className="divide-y divide-edge rounded-lg border border-edge bg-surface">
        <div className="px-4 py-3 sm:px-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Desglose por aptitud
          </h2>
        </div>

        {session.byAptitud.map((row) => {
          const meta = PSICO_APTITUD_META[row.aptitud];
          const secPerQ = row.avgTimeMs / 1000;
          const barColor =
            row.precisionPct >= 75
              ? 'bg-[#15803D] dark:bg-[#86EFAC]'
              : row.precisionPct >= 50
                ? 'bg-[#92400E] dark:bg-[#FCD34D]'
                : 'bg-[#B91C1C] dark:bg-[#FCA5A5]';

          return (
            <div
              key={row.aptitud}
              className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                      {meta.code}
                    </span>
                    <span className="truncate text-sm font-medium text-ink">
                      {meta.shortLabel}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                    {row.precisionPct}%
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className={`h-full ${barColor}`}
                    style={{ width: `${row.precisionPct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink-muted tabular-nums">
                  <span>
                    {row.aciertos}A / {row.fallos}F / {row.blancos}B
                  </span>
                  <span>Nota: {formatDecimalEs(row.notaSobre10, 2)}</span>
                  <span>Ritmo: {formatDecimalEs(secPerQ, 1)} s/preg</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onTrainAptitud(row.aptitud)}
                className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-edge bg-canvas px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
              >
                <Play className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Entrenar</span>
              </button>
            </div>
          );
        })}
      </section>

      {/* Revisión detallada */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-ink">
            Revisión y explicaciones
          </h2>

          <div className="flex flex-wrap gap-1.5">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors tabular-nums ${
                  filter === tab.key
                    ? 'border-edge-strong bg-surface text-ink'
                    : 'border-edge bg-subtle text-ink-secondary hover:text-ink'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] text-ink-muted">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="rounded-lg border border-edge bg-surface p-6 text-center text-sm text-ink-secondary">
            No hay preguntas en este filtro.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredItems.map(({ item, number }) => {
              const q = item.question;
              const meta = PSICO_APTITUD_META[q.aptitud];
              const isCorrect = item.respuestaDada !== null && Boolean(item.esCorrecta);
              const isWrong = item.respuestaDada !== null && !item.esCorrecta;
              const hasSvgs = Boolean(q.optionSvgs);

              return (
                <article
                  key={`${q.id}-${number}`}
                  className="divide-y divide-edge rounded-lg border border-edge bg-surface"
                >
                  <div className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                          #{number}
                        </span>
                        <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                          {meta.code}
                        </span>
                        <span className="text-xs text-ink-muted">
                          {q.subtipoLabel}
                        </span>
                        {q.esReserva && (
                          <span className="rounded bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[11px] text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                            R{q.reservaNumero}
                          </span>
                        )}
                        {item.marcadaDudosa && (
                          <span className="inline-flex items-center gap-1 rounded bg-[#FFFBEB] px-1.5 py-0.5 text-[11px] text-[#92400E] dark:bg-[#231C0E] dark:text-[#FCD34D]">
                            <Flag className="h-3 w-3" strokeWidth={1.75} />
                            Dudosa
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs tabular-nums">
                        <span className="inline-flex items-center gap-1 font-mono text-ink-muted">
                          <Clock className="h-3 w-3" strokeWidth={1.75} />
                          {formatMsShort(item.tiempoMs)}
                        </span>
                        {isCorrect && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#15803D] dark:text-[#86EFAC]">
                            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Acierto
                          </span>
                        )}
                        {isWrong && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
                            <XCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Fallo
                          </span>
                        )}
                        {item.respuestaDada === null && (
                          <span className="inline-flex items-center gap-1 font-medium text-ink-muted">
                            <CircleSlash className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Blanco
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-sm font-medium leading-relaxed text-ink">
                      {q.enunciado}
                    </p>

                    {q.visual && <PsicoStimulusBlock visual={q.visual} compact />}

                    <div
                      className={
                        hasSvgs
                          ? 'grid grid-cols-2 gap-2 sm:grid-cols-4'
                          : 'grid grid-cols-1 gap-1.5 sm:grid-cols-2'
                      }
                    >
                      {PSICO_OPTION_LETTERS.map((letter) => {
                        const isAns = q.correcta === letter;
                        const isGiven = item.respuestaDada === letter;
                        let cls = 'bg-subtle text-ink-secondary';
                        if (isAns) {
                          cls =
                            'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]';
                        } else if (isGiven && !isAns) {
                          cls =
                            'bg-[#FEF2F2] text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]';
                        }

                        return (
                          <div
                            key={letter}
                            className={`flex rounded-md px-3 py-2 text-xs ${
                              hasSvgs
                                ? 'flex-col items-center gap-1.5'
                                : 'items-center gap-2'
                            } ${cls}`}
                          >
                            <span className="font-mono font-semibold">
                              {letter}.
                            </span>
                            {q.optionSvgs ? (
                              <PsicoSvgBox
                                svg={q.optionSvgs[letter]}
                                className="w-16 [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:max-h-16 [&>svg]:w-full"
                              />
                            ) : (
                              <span className="min-w-0 flex-1">
                                {q.opciones[letter]}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-subtle px-4 py-3 text-xs leading-relaxed text-ink sm:px-5">
                    <span className="font-semibold text-ink-secondary">
                      Regla ({q.correcta}):{' '}
                    </span>
                    {q.explicacion}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
