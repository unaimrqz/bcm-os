import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Landmark,
  Loader2,
  PlayCircle,
  Plus,
  Rss,
  X,
} from 'lucide-react';
import type { RadarFuente, RadarFuenteTipo } from '../../lib/database.types';
import { createRadarFuente, toggleRadarFuenteActivo } from './api';
import {
  RADAR_FUENTE_TIPOS,
  RADAR_FUENTE_TIPO_META,
  formatRadarDate,
  isOfficialSourceTipo,
  resolveSourceExternalUrl,
  sanitizeExternalUrl,
} from './types';

interface SourcesManagerProps {
  fuentes: RadarFuente[];
  onFuenteUpdated: (updated: RadarFuente) => void;
  onFuenteCreated: (created: RadarFuente) => void;
}

export function SourcesManager({
  fuentes,
  onFuenteUpdated,
  onFuenteCreated,
}: SourcesManagerProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [nombre, setNombre] = useState('');
  const [tipo, setTipo] = useState<RadarFuenteTipo>('web_oficial');
  const [urlOrChannel, setUrlOrChannel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [togglingIds, setTogglingIds] = useState<Set<string>>(() => new Set());
  const [toggleError, setToggleError] = useState<string | null>(null);

  const activeCount = fuentes.filter((f) => Boolean(f.activo)).length;
  const selectedMeta = RADAR_FUENTE_TIPO_META[tipo];

  const handleToggle = async (fuente: RadarFuente) => {
    setToggleError(null);
    const nextActivo = !Boolean(fuente.activo);

    setTogglingIds((prev) => {
      const next = new Set(prev);
      next.add(fuente.id);
      return next;
    });

    try {
      const updated = await toggleRadarFuenteActivo(fuente.id, nextActivo);
      onFuenteUpdated(updated);
    } catch (err) {
      setToggleError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado de la fuente.'
      );
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(fuente.id);
        return next;
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const trimmedName = nombre.trim();
    const trimmedTarget = urlOrChannel.trim();

    if (!trimmedName) {
      setFormError('Indica un nombre identificador para la fuente.');
      return;
    }

    if (!trimmedTarget) {
      setFormError('Indica la URL o el identificador del canal.');
      return;
    }

    if (
      (tipo === 'web_oficial' || tipo === 'bocm') &&
      !sanitizeExternalUrl(trimmedTarget)
    ) {
      setFormError(
        'Las fuentes oficiales y del BOCM deben ser una URL válida con http:// o https://.'
      );
      return;
    }

    const duplicate = fuentes.some(
      (f) => f.url_o_channel_id.trim().toLowerCase() === trimmedTarget.toLowerCase()
    );
    if (duplicate) {
      setFormError('Esta URL o canal ya está registrada en las fuentes monitorizadas.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createRadarFuente({
        nombre: trimmedName,
        tipo,
        url_o_channel_id: trimmedTarget,
      });
      onFuenteCreated(created);
      setNombre('');
      setUrlOrChannel('');
      setFormSuccess(`Fuente "${created.nombre}" añadida y activada.`);
      setShowAddForm(false);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'No se pudo registrar la fuente en Supabase.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-4">
      {/* Cabecera compacta + acción añadir */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">
            Fuentes monitorizadas
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            <span className="font-mono tabular-nums text-ink">
              {activeCount}/{fuentes.length}
            </span>{' '}
            activas en el cron diario de ingesta.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((prev) => !prev);
            setFormError(null);
            setFormSuccess(null);
          }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-edge bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          {showAddForm ? (
            <>
              <X className="h-4 w-4" strokeWidth={1.75} />
              <span>Cerrar formulario</span>
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>Añadir fuente</span>
            </>
          )}
        </button>
      </div>

      {/* Confirmación de creación */}
      {formSuccess && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{formSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setFormSuccess(null)}
            aria-label="Cerrar aviso"
            className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Error de toggle */}
      {toggleError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{toggleError}</span>
          </span>
          <button
            type="button"
            onClick={() => setToggleError(null)}
            aria-label="Cerrar error"
            className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Formulario mínimo para añadir nueva URL o canal */}
      {showAddForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3.5 rounded-lg border border-edge bg-surface p-4 sm:p-5"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Nueva fuente de radar
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink-secondary">
                Nombre
              </span>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej. Sede CAM — Bombero Conductor"
                required
                className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 text-base text-ink placeholder:text-ink-muted focus:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:text-sm"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink-secondary">
                Tipo de fuente
              </span>
              <select
                value={tipo}
                onChange={(e) => setTipo(e.target.value as RadarFuenteTipo)}
                className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 text-base text-ink focus:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:text-sm"
              >
                {RADAR_FUENTE_TIPOS.map((itemTipo) => (
                  <option key={itemTipo} value={itemTipo}>
                    {RADAR_FUENTE_TIPO_META[itemTipo].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-ink-secondary">
              URL o Channel ID
            </span>
            <input
              type="text"
              value={urlOrChannel}
              onChange={(e) => setUrlOrChannel(e.target.value)}
              placeholder={selectedMeta.placeholder}
              required
              className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 font-mono text-base text-ink placeholder:text-ink-muted focus:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:text-sm"
            />
            <span className="block text-xs text-ink-muted">
              {selectedMeta.hint}
            </span>
          </label>

          {formError && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>{formError}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setFormError(null);
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-edge bg-surface px-4 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-accent px-4 text-xs font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>Guardar fuente</span>
            </button>
          </div>
        </form>
      )}

      {/* Listado de fuentes */}
      {fuentes.length === 0 ? (
        <div className="rounded-lg border border-edge bg-surface px-5 py-10 text-center">
          <Rss
            className="mx-auto h-6 w-6 text-ink-muted"
            strokeWidth={1.75}
          />
          <p className="mt-2.5 text-sm font-semibold text-ink">
            Sin fuentes configuradas
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-ink-secondary">
            Añade las URLs oficiales de Sede CAM, ASEM 112, BOCM o canales de
            YouTube para que el pipeline diario monitorice novedades.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-edge bg-surface divide-y divide-edge">
          {fuentes.map((fuente) => {
            const isActive = Boolean(fuente.activo);
            const isBusy = togglingIds.has(fuente.id);
            const isOfficial = isOfficialSourceTipo(fuente.tipo);
            const typeMeta = RADAR_FUENTE_TIPO_META[fuente.tipo];
            const externalUrl = resolveSourceExternalUrl(fuente);
            const Icon =
              fuente.tipo === 'bocm'
                ? FileText
                : fuente.tipo === 'youtube_channel'
                  ? PlayCircle
                  : Landmark;

            return (
              <div
                key={fuente.id}
                className={`flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${
                  isOfficial
                    ? 'border-l-[3px] border-l-accent'
                    : 'border-l-[3px] border-l-[#D97706] dark:border-l-[#B45309]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isOfficial
                            ? 'text-accent dark:text-red-400'
                            : 'text-[#92400E] dark:text-[#FCD34D]'
                        }`}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{fuente.nombre}</span>
                    </span>

                    <span className="rounded-md bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                      {typeMeta.shortLabel}
                    </span>

                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                        isActive
                          ? 'bg-[#F0FDF4] text-[#15803D] dark:bg-[#102217] dark:text-[#86EFAC]'
                          : 'bg-subtle text-ink-muted'
                      }`}
                    >
                      {isActive ? 'Activa' : 'Pausada'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-muted">
                    {externalUrl ? (
                      <a
                        href={externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 truncate transition-colors hover:text-ink"
                      >
                        <span className="truncate">{fuente.url_o_channel_id}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                      </a>
                    ) : (
                      <span className="truncate">{fuente.url_o_channel_id}</span>
                    )}
                  </div>

                  <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                    Última comprobación:{' '}
                    {fuente.ultima_revision
                      ? formatRadarDate(fuente.ultima_revision)
                      : 'Sin revisar todavía'}
                  </p>
                </div>

                {/* Toggle táctil de activación */}
                <div className="flex shrink-0 items-center justify-between border-t border-edge pt-2.5 sm:justify-end sm:border-t-0 sm:pt-0">
                  <span className="text-xs text-ink-secondary sm:hidden">
                    Monitorización automática
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    aria-label={`${isActive ? 'Desactivar' : 'Activar'} fuente ${fuente.nombre}`}
                    disabled={isBusy}
                    onClick={() => void handleToggle(fuente)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
                  >
                    {isBusy && (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin text-ink-muted"
                        strokeWidth={1.75}
                      />
                    )}
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                        isActive
                          ? 'border-accent bg-accent'
                          : 'border-edge-strong bg-subtle'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full transition-transform ${
                          isActive
                            ? 'translate-x-5.5 bg-white'
                            : 'translate-x-1 bg-ink-muted'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
