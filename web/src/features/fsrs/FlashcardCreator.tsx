import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  FileJson,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Tema } from '../../lib/database.types';
import {
  createManualFlashcard,
  fetchEpigrafesByTema,
  importFlashcardsBatch,
} from './api';
import {
  formatTemaNumber,
  type FsrsEnrichedCard,
  type FsrsEpigrafeOption,
  type ValidatedFlashcardImport,
} from './types';

interface FlashcardCreatorProps {
  temas: Tema[];
  existingCards: FsrsEnrichedCard[];
  onCardsAdded: () => Promise<void> | void;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SAMPLE_DECK_JSON = JSON.stringify(
  [
    {
      tema_id: 6,
      codigo_jerarquico: '1',
      anverso:
        '¿Qué norma aprueba el Plan Territorial de Protección Civil de la Comunidad de Madrid (PLATERCAM)?',
      reverso:
        'Decreto 85/1992, de 17 de diciembre (actualizado por Decreto 60/2019).',
    },
    {
      tema_id: 4,
      codigo_jerarquico: '1',
      anverso:
        'Según el DL 1/2006, la escala ejecutiva del CBCM comprende la categoría de {{c1::Bombero Especialista}}.',
      reverso:
        'Escala ejecutiva u operativa — Grupo C, Subgrupo C1 (Bombero Especialista Conductor).',
    },
  ],
  null,
  2
);

interface JsonValidationIssue {
  index: number;
  message: string;
}

interface ParsedDeckValidation {
  syntaxError: string | null;
  validItems: ValidatedFlashcardImport[];
  issues: JsonValidationIssue[];
}

function validateDeckJson(raw: string): ParsedDeckValidation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { syntaxError: null, validItems: [], issues: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      syntaxError:
        err instanceof Error
          ? `JSON inválido: ${err.message}`
          : 'No se pudo parsear el texto JSON.',
      validItems: [],
      issues: [],
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      syntaxError: 'El formato raíz debe ser un array JSON ([{ ... }]).',
      validItems: [],
      issues: [],
    };
  }

  if (parsed.length === 0) {
    return {
      syntaxError: 'El array JSON está vacío.',
      validItems: [],
      issues: [],
    };
  }

  const validItems: ValidatedFlashcardImport[] = [];
  const issues: JsonValidationIssue[] = [];

  parsed.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push({
        index: idx + 1,
        message: 'El elemento no es un objeto JSON.',
      });
      return;
    }

    const record = entry as Record<string, unknown>;
    const anverso =
      typeof record.anverso === 'string'
        ? record.anverso.trim()
        : typeof record.front === 'string'
          ? record.front.trim()
          : '';
    const reverso =
      typeof record.reverso === 'string'
        ? record.reverso.trim()
        : typeof record.back === 'string'
          ? record.back.trim()
          : '';

    if (!anverso) {
      issues.push({
        index: idx + 1,
        message: 'Falta el campo "anverso" (texto no vacío).',
      });
      return;
    }

    if (!reverso) {
      issues.push({
        index: idx + 1,
        message: 'Falta el campo "reverso" (texto no vacío).',
      });
      return;
    }

    let epigrafeId: string | null = null;
    if (
      typeof record.epigrafe_id === 'string' &&
      record.epigrafe_id.trim().length > 0
    ) {
      const candidate = record.epigrafe_id.trim();
      if (!UUID_REGEX.test(candidate)) {
        issues.push({
          index: idx + 1,
          message: 'El campo "epigrafe_id" no tiene formato UUID válido.',
        });
        return;
      }
      epigrafeId = candidate;
    }

    let temaId: number | null = null;
    if (record.tema_id !== undefined && record.tema_id !== null && record.tema_id !== '') {
      const num = Number(record.tema_id);
      if (!Number.isInteger(num) || num < 1 || num > 35) {
        issues.push({
          index: idx + 1,
          message: 'El campo "tema_id" debe ser un entero entre 1 y 35.',
        });
        return;
      }
      temaId = num;
    }

    const codigoJerarquico =
      typeof record.codigo_jerarquico === 'string' &&
      record.codigo_jerarquico.trim().length > 0
        ? record.codigo_jerarquico.trim()
        : null;

    validItems.push({
      anverso,
      reverso,
      epigrafe_id: epigrafeId,
      tema_id: temaId,
      codigo_jerarquico: codigoJerarquico,
    });
  });

  return { syntaxError: null, validItems, issues };
}

export function FlashcardCreator({
  temas,
  existingCards,
  onCardsAdded,
}: FlashcardCreatorProps) {
  const [mode, setMode] = useState<'manual' | 'json'>('manual');

  // Formulario manual
  const [selectedTemaId, setSelectedTemaId] = useState<string>('');
  const [epigrafes, setEpigrafes] = useState<FsrsEpigrafeOption[]>([]);
  const [loadingEpigrafes, setLoadingEpigrafes] = useState(false);
  const [selectedEpigrafeId, setSelectedEpigrafeId] = useState<string>('');
  const [anverso, setAnverso] = useState('');
  const [reverso, setReverso] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSuccess, setManualSuccess] = useState<string | null>(null);

  // Importador JSON
  const [jsonText, setJsonText] = useState('');
  const [importingJson, setImportingJson] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonSuccess, setJsonSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const parsedTemaId = Number.parseInt(selectedTemaId, 10);
    if (!Number.isFinite(parsedTemaId)) {
      setEpigrafes([]);
      setSelectedEpigrafeId('');
      return;
    }

    let cancelled = false;
    setLoadingEpigrafes(true);
    setSelectedEpigrafeId('');

    fetchEpigrafesByTema(parsedTemaId)
      .then((rows) => {
        if (!cancelled) {
          setEpigrafes(rows);
          if (rows.length > 0) {
            setSelectedEpigrafeId(rows[0].id);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEpigrafes([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingEpigrafes(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedTemaId]);

  const jsonValidation = useMemo(() => validateDeckJson(jsonText), [jsonText]);

  const handleManualSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setManualError(null);
    setManualSuccess(null);

    if (!anverso.trim() || !reverso.trim()) {
      setManualError('Completa tanto el anverso como el reverso de la tarjeta.');
      return;
    }

    setSavingManual(true);
    try {
      await createManualFlashcard({
        anverso,
        reverso,
        epigrafeId: selectedEpigrafeId || null,
      });

      setAnverso('');
      setReverso('');
      setManualSuccess('Flashcard añadida a la cola FSRS.');
      await onCardsAdded();
    } catch (err) {
      setManualError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la flashcard en Supabase.'
      );
    } finally {
      setSavingManual(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setJsonError(null);
    setJsonSuccess(null);

    const reader = new FileReader();
    reader.onload = () => {
      setJsonText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      setJsonError('No se pudo leer el archivo seleccionado.');
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleJsonImport = async () => {
    if (jsonValidation.validItems.length === 0) return;
    setImportingJson(true);
    setJsonError(null);
    setJsonSuccess(null);

    try {
      const result = await importFlashcardsBatch(
        jsonValidation.validItems,
        existingCards
      );

      const parts: string[] = [
        `${result.inserted} tarjeta${result.inserted === 1 ? '' : 's'} añadida${result.inserted === 1 ? '' : 's'} a FSRS`,
      ];
      if (result.skippedDuplicates > 0) {
        parts.push(`${result.skippedDuplicates} duplicada${result.skippedDuplicates === 1 ? '' : 's'} omitida${result.skippedDuplicates === 1 ? '' : 's'}`);
      }
      if (result.unresolvedEpigrafes > 0) {
        parts.push(
          `${result.unresolvedEpigrafes} sin epígrafe coincidente (guardadas como libres)`
        );
      }

      setJsonSuccess(parts.join(' · '));
      if (result.inserted > 0) {
        setJsonText('');
        await onCardsAdded();
      }
    } catch (err) {
      setJsonError(
        err instanceof Error
          ? err.message
          : 'Error al importar el mazo en Supabase.'
      );
    } finally {
      setImportingJson(false);
    }
  };

  return (
    <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
      {/* Cabecera con selector Manual / JSON */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Añadir tarjetas atómicas
        </h2>

        <div className="inline-flex rounded-md border border-edge bg-canvas p-0.5">
          <button
            type="button"
            onClick={() => setMode('manual')}
            aria-pressed={mode === 'manual'}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
              mode === 'manual'
                ? 'bg-surface text-ink'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Manual</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('json')}
            aria-pressed={mode === 'json'}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
              mode === 'json'
                ? 'bg-surface text-ink'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <FileJson className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Importar JSON</span>
          </button>
        </div>
      </div>

      {mode === 'manual' ? (
        <form onSubmit={(e) => void handleManualSubmit(e)} className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="fsrs-create-tema"
                className="block text-xs font-medium text-ink-secondary"
              >
                Tema (opcional)
              </label>
              <select
                id="fsrs-create-tema"
                value={selectedTemaId}
                onChange={(e) => {
                  setSelectedTemaId(e.target.value);
                  setManualSuccess(null);
                }}
                className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 text-base text-ink transition-colors hover:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
              >
                <option value="">Sin vincular (flashcard libre)</option>
                {temas.map((tema) => (
                  <option key={tema.id} value={tema.id}>
                    T{formatTemaNumber(tema.id)} · {tema.titulo}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="fsrs-create-epigrafe"
                className="block text-xs font-medium text-ink-secondary"
              >
                Epígrafe vinculado
              </label>
              <select
                id="fsrs-create-epigrafe"
                value={selectedEpigrafeId}
                disabled={!selectedTemaId || loadingEpigrafes}
                onChange={(e) => setSelectedEpigrafeId(e.target.value)}
                className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 text-base text-ink transition-colors hover:border-edge-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 sm:text-sm"
              >
                {!selectedTemaId ? (
                  <option value="">Elige un tema primero</option>
                ) : loadingEpigrafes ? (
                  <option value="">Cargando epígrafes...</option>
                ) : epigrafes.length === 0 ? (
                  <option value="">Sin epígrafes cargados en este tema</option>
                ) : (
                  <>
                    <option value="">Sin epígrafe concreto</option>
                    {epigrafes.map((ep) => (
                      <option key={ep.id} value={ep.id}>
                        {ep.codigo_jerarquico} · {ep.titulo}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="fsrs-create-anverso"
                className="text-xs font-medium text-ink-secondary"
              >
                Anverso (pregunta, plazo o cloze)
              </label>
              <span className="font-mono text-[11px] text-ink-muted">
                Opcional: {'{{c1::hueco}}'}
              </span>
            </div>
            <textarea
              id="fsrs-create-anverso"
              rows={3}
              value={anverso}
              onChange={(e) => {
                setAnverso(e.target.value);
                setManualSuccess(null);
              }}
              placeholder="Ej: Plazo de prescripción de las faltas muy graves según el DL 1/2006..."
              className="w-full rounded-md border border-edge bg-canvas px-3 py-2.5 text-base leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="fsrs-create-reverso"
              className="block text-xs font-medium text-ink-secondary"
            >
              Reverso (respuesta exacta o referencia normativa)
            </label>
            <textarea
              id="fsrs-create-reverso"
              rows={3}
              value={reverso}
              onChange={(e) => {
                setReverso(e.target.value);
                setManualSuccess(null);
              }}
              placeholder="Ej: 3 años (art. 45 DL 1/2006). Graves: 2 años. Leves: 6 meses."
              className="w-full rounded-md border border-edge bg-canvas px-3 py-2.5 text-base leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
            />
          </div>

          {manualError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>{manualError}</span>
            </div>
          )}

          {manualSuccess && (
            <div className="flex items-start gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2.5 text-xs text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]">
              <CheckCircle2
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>{manualSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-ink-muted">
              Se guarda como{' '}
              <span className="font-mono text-ink-secondary">
                flashcard_cloze
              </span>{' '}
              en estado Nueva.
            </p>
            <button
              type="submit"
              disabled={savingManual || !anverso.trim() || !reverso.trim()}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {savingManual ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="h-4 w-4" strokeWidth={1.75} />
              )}
              <span>Añadir a cola FSRS</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs leading-relaxed text-ink-secondary">
              Pega un array JSON con{' '}
              <span className="font-mono text-ink">anverso</span> y{' '}
              <span className="font-mono text-ink">reverso</span>. Opcionalmente
              incluye <span className="font-mono text-ink">epigrafe_id</span> o{' '}
              <span className="font-mono text-ink">
                tema_id + codigo_jerarquico
              </span>
              .
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-edge-strong hover:bg-subtle"
              >
                <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Cargar .json</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonText(SAMPLE_DECK_JSON);
                  setJsonError(null);
                  setJsonSuccess(null);
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink"
              >
                <ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Ejemplo</span>
              </button>
              {jsonText && (
                <button
                  type="button"
                  onClick={() => {
                    setJsonText('');
                    setJsonError(null);
                    setJsonSuccess(null);
                  }}
                  aria-label="Limpiar JSON"
                  className="inline-flex min-h-10 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={7}
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              setJsonError(null);
              setJsonSuccess(null);
            }}
            spellCheck={false}
            placeholder='[{"anverso": "...", "reverso": "...", "tema_id": 6, "codigo_jerarquico": "1.1"}]'
            className="w-full rounded-md border border-edge bg-canvas px-3 py-2.5 font-mono text-base leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-xs"
          />

          {jsonValidation.syntaxError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>{jsonValidation.syntaxError}</span>
            </div>
          )}

          {jsonValidation.issues.length > 0 && (
            <div className="space-y-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs text-[#92400E] dark:border-[#42351A] dark:bg-[#231C0E] dark:text-[#FCD34D]">
              <div className="font-semibold">
                {jsonValidation.issues.length} incidencia
                {jsonValidation.issues.length === 1 ? '' : 's'} detectada
                {jsonValidation.issues.length === 1 ? '' : 's'}:
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {jsonValidation.issues.slice(0, 5).map((issue) => (
                  <li key={`${issue.index}-${issue.message}`}>
                    Elemento #{issue.index}: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {jsonError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>{jsonError}</span>
            </div>
          )}

          {jsonSuccess && (
            <div className="flex items-start gap-2 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2.5 text-xs text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]">
              <CheckCircle2
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>{jsonSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              Válidas listas para importar: {jsonValidation.validItems.length}
            </span>

            <button
              type="button"
              disabled={importingJson || jsonValidation.validItems.length === 0}
              onClick={() => void handleJsonImport()}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {importingJson ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <FileJson className="h-4 w-4" strokeWidth={1.75} />
              )}
              <span className="tabular-nums">
                Importar ({jsonValidation.validItems.length})
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
