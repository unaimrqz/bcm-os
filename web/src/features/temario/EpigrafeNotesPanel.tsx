import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Lightbulb,
  Loader2,
  NotebookPen,
  RotateCcw,
  StickyNote,
} from 'lucide-react';
import { AUTOSAVE_DEBOUNCE_MS } from './constants';
import type { SaveNotesResult, SaveStatus } from './types';

interface EpigrafeNotesPanelProps {
  epigrafeId: string;
  codigoJerarquico: string;
  initialNotas: string | null;
  initialMnemotecnia: string | null;
  onSave: (
    epigrafeId: string,
    notasPersonales: string | null,
    mnemotecnia: string | null
  ) => Promise<SaveNotesResult>;
}

function normalizeForStorage(value: string): string | null {
  return value.trim() === '' ? null : value;
}

export function EpigrafeNotesPanel({
  epigrafeId,
  codigoJerarquico,
  initialNotas,
  initialMnemotecnia,
  onSave,
}: EpigrafeNotesPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [notas, setNotas] = useState(initialNotas ?? '');
  const [mnemotecnia, setMnemotecnia] = useState(initialMnemotecnia ?? '');
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const lastSavedRef = useRef({
    notas: normalizeForStorage(initialNotas ?? ''),
    mnemotecnia: normalizeForStorage(initialMnemotecnia ?? ''),
  });
  const latestDraftRef = useRef({
    notas: initialNotas ?? '',
    mnemotecnia: initialMnemotecnia ?? '',
  });
  const timerRef = useRef<number | null>(null);
  const saveSeqRef = useRef(0);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  // Sincroniza si cambian los datos iniciales desde servidor (ej. al recargar)
  useEffect(() => {
    const incomingNotas = initialNotas ?? '';
    const incomingMnemo = initialMnemotecnia ?? '';
    const normalizedNotas = normalizeForStorage(incomingNotas);
    const normalizedMnemo = normalizeForStorage(incomingMnemo);

    if (
      normalizedNotas !== lastSavedRef.current.notas ||
      normalizedMnemo !== lastSavedRef.current.mnemotecnia
    ) {
      lastSavedRef.current = {
        notas: normalizedNotas,
        mnemotecnia: normalizedMnemo,
      };
      latestDraftRef.current = {
        notas: incomingNotas,
        mnemotecnia: incomingMnemo,
      };
      setNotas(incomingNotas);
      setMnemotecnia(incomingMnemo);
      setSaveStatus('idle');
      setErrorMessage(null);
    }
  }, [epigrafeId, initialNotas, initialMnemotecnia]);

  const clearDebounce = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const persistNow = useCallback(async () => {
    clearDebounce();

    const nextNotas = normalizeForStorage(latestDraftRef.current.notas);
    const nextMnemo = normalizeForStorage(latestDraftRef.current.mnemotecnia);

    if (
      nextNotas === lastSavedRef.current.notas &&
      nextMnemo === lastSavedRef.current.mnemotecnia
    ) {
      return;
    }

    const seq = ++saveSeqRef.current;
    setSaveStatus('saving');
    setErrorMessage(null);

    const result = await onSaveRef.current(epigrafeId, nextNotas, nextMnemo);

    if (seq !== saveSeqRef.current) return;

    if (result.ok) {
      lastSavedRef.current = { notas: nextNotas, mnemotecnia: nextMnemo };
      setSaveStatus('saved');
      setErrorMessage(null);
    } else {
      setSaveStatus('error');
      setErrorMessage(result.error ?? 'No se pudieron guardar los cambios.');
    }
  }, [clearDebounce, epigrafeId]);

  const scheduleAutosave = useCallback(() => {
    clearDebounce();
    setSaveStatus('pending');
    setErrorMessage(null);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void persistNow();
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [clearDebounce, persistNow]);

  // Guarda cualquier cambio pendiente al desmontar (ej. al cambiar de tema)
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
        const nextNotas = normalizeForStorage(latestDraftRef.current.notas);
        const nextMnemo = normalizeForStorage(
          latestDraftRef.current.mnemotecnia
        );
        if (
          nextNotas !== lastSavedRef.current.notas ||
          nextMnemo !== lastSavedRef.current.mnemotecnia
        ) {
          void onSaveRef.current(epigrafeId, nextNotas, nextMnemo);
        }
      }
    };
  }, [epigrafeId]);

  const handleNotasChange = (value: string) => {
    setNotas(value);
    latestDraftRef.current.notas = value;
    scheduleAutosave();
  };

  const handleMnemoChange = (value: string) => {
    setMnemotecnia(value);
    latestDraftRef.current.mnemotecnia = value;
    scheduleAutosave();
  };

  const handleBlur = () => {
    if (timerRef.current !== null) {
      void persistNow();
    }
  };

  const hasNotas = notas.trim().length > 0;
  const hasMnemo = mnemotecnia.trim().length > 0;
  const panelId = `epigrafe-notes-${epigrafeId}`;

  return (
    <div className="mt-5">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md bg-subtle px-3.5 py-2 text-left transition-colors hover:bg-edge/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas dark:hover:bg-edge/70"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <NotebookPen
            className="h-4 w-4 shrink-0 text-ink-secondary"
            strokeWidth={1.75}
          />
          <span className="text-sm font-medium text-ink">
            Notas y mnemotecnia
          </span>

          {hasNotas && (
            <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
              Notas
            </span>
          )}
          {hasMnemo && (
            <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
              Mnemotecnia
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {saveStatus === 'saving' && (
            <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              <span className="hidden sm:inline">Guardando</span>
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D] dark:text-[#86EFAC]">
              <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Guardado</span>
            </span>
          )}
          {saveStatus === 'error' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] dark:text-[#FCA5A5]">
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Error</span>
            </span>
          )}

          <ChevronDown
            className={`h-4 w-4 text-ink-muted transition-transform duration-150 ${
              expanded ? 'rotate-180' : ''
            }`}
            strokeWidth={1.75}
          />
        </div>
      </button>

      {expanded && (
        <div
          id={panelId}
          className="mt-2 space-y-4 rounded-lg bg-subtle p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-2.5">
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              Apuntes · Epígrafe {codigoJerarquico}
            </span>

            <div className="flex items-center gap-2 text-xs" aria-live="polite">
              {saveStatus === 'idle' && (
                <span className="text-ink-muted">Autoguardado activo</span>
              )}
              {saveStatus === 'pending' && (
                <span className="text-ink-muted">Cambios pendientes...</span>
              )}
              {saveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    strokeWidth={1.75}
                  />
                  Guardando en Supabase...
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1 font-medium text-[#15803D] dark:text-[#86EFAC]">
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Guardado
                </span>
              )}
              {saveStatus === 'error' && (
                <div className="flex items-center gap-2 text-[#B91C1C] dark:text-[#FCA5A5]">
                  <span>{errorMessage ?? 'Error al guardar'}</span>
                  <button
                    type="button"
                    onClick={() => void persistNow()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
                  >
                    <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                    Reintentar
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`notas-${epigrafeId}`}
              className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary"
            >
              <StickyNote className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
              Notas personales
            </label>
            <textarea
              id={`notas-${epigrafeId}`}
              rows={4}
              value={notas}
              onChange={(e) => handleNotasChange(e.target.value)}
              onBlur={handleBlur}
              placeholder="Apuntes propios, artículos clave, plazos, fórmulas o matices de tribunal..."
              className="w-full resize-y rounded-md border border-edge bg-surface px-3 py-2.5 text-base leading-relaxed text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 sm:text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`mnemo-${epigrafeId}`}
              className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary"
            >
              <Lightbulb className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
              Mnemotecnia
            </label>
            <textarea
              id={`mnemo-${epigrafeId}`}
              rows={3}
              value={mnemotecnia}
              onChange={(e) => handleMnemoChange(e.target.value)}
              onBlur={handleBlur}
              placeholder="Acrónimos, reglas de memoria o asociaciones rápidas para este epígrafe..."
              className="w-full resize-y rounded-md border border-edge bg-surface px-3 py-2.5 text-base leading-relaxed text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 sm:text-sm"
            />
          </div>
        </div>
      )}
    </div>
  );
}
