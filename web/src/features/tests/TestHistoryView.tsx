import {
  AlertCircle,
  Clock,
  Eye,
  History,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { SesionTest } from '../../lib/database.types';
import {
  formatDecimalEs,
  formatHumanDuration,
  formatSessionDate,
} from './scoring';
import { formatTemaNumber, SESION_MODO_LABELS } from './types';

interface TestHistoryViewProps {
  sessions: SesionTest[];
  loading: boolean;
  error: string | null;
  loadingSessionId: string | null;
  onRefresh: () => void;
  onOpenSession: (sesion: SesionTest, onlyFallos: boolean) => void;
}

export function TestHistoryView({
  sessions,
  loading,
  error,
  loadingSessionId,
  onRefresh,
  onOpenSession,
}: TestHistoryViewProps) {
  if (loading && sessions.length === 0) {
    return (
      <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
        <Loader2
          className="h-4 w-4 animate-spin text-accent"
          strokeWidth={1.75}
        />
        <span>Cargando historial de sesiones...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#FECACA] bg-surface px-3 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#14161A] dark:text-[#FCA5A5]"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          Reintentar
        </button>
      </div>
    );
  }

  if (sessions.length === 0) {
    return (
      <div className="rounded-lg border border-edge bg-surface px-6 py-12 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md bg-subtle text-ink-muted">
          <History className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <h2 className="mt-3 text-base font-semibold tracking-tight text-ink">
          Sin sesiones registradas todavía
        </h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-secondary">
          Completa tu primer test para guardar la nota oficial CAM y revisar tus
          fallos desde aquí.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted tabular-nums">
          Últimas {sessions.length}{' '}
          {sessions.length === 1 ? 'sesión' : 'sesiones'}
        </span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            strokeWidth={1.75}
          />
          <span>Actualizar</span>
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-edge bg-surface divide-y divide-edge">
        {sessions.map((sesion) => {
          const aciertos = sesion.aciertos ?? 0;
          const fallos = sesion.fallos ?? 0;
          const blancos = sesion.blancos ?? 0;
          const nota = sesion.nota_sobre_10 ?? 0;
          const isOpening = loadingSessionId === sesion.id;
          const temasLabel =
            sesion.temas_incluidos && sesion.temas_incluidos.length > 0
              ? sesion.temas_incluidos.length <= 4
                ? sesion.temas_incluidos
                    .map((id) => `T${formatTemaNumber(id)}`)
                    .join(', ')
                : `${sesion.temas_incluidos.length} temas`
              : 'General';

          return (
            <div
              key={sesion.id}
              className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-subtle px-2 py-0.5 text-xs font-semibold text-ink">
                    {SESION_MODO_LABELS[sesion.modo]}
                  </span>
                  <span className="font-mono text-xs text-ink-secondary tabular-nums">
                    {temasLabel}
                  </span>
                  <span className="text-xs text-ink-muted tabular-nums">
                    · {formatSessionDate(sesion.finished_at ?? sesion.created_at)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
                  <span className="font-semibold text-ink">
                    {formatDecimalEs(nota, 2)} / 10
                  </span>
                  <span className="text-[#15803D] dark:text-[#86EFAC]">
                    {aciertos}A
                  </span>
                  <span className="text-[#B91C1C] dark:text-[#FCA5A5]">
                    {fallos}F
                  </span>
                  <span className="text-ink-muted">{blancos}B</span>
                  <span className="text-ink-muted">
                    ({sesion.total_preguntas} preg.)
                  </span>
                  <span className="inline-flex items-center gap-1 text-ink-muted">
                    <Clock className="h-3 w-3" strokeWidth={1.75} />
                    {formatHumanDuration(sesion.duracion_segundos)}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {fallos > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(loadingSessionId)}
                    onClick={() => onOpenSession(sesion, true)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:opacity-50 dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5] sm:min-h-9"
                  >
                    {isOpening ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    <span className="tabular-nums">
                      Revisar fallos ({fallos})
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={Boolean(loadingSessionId)}
                  onClick={() => onOpenSession(sesion, false)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle disabled:opacity-50 sm:min-h-9"
                >
                  {isOpening ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                  <span>Ver sesión</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
