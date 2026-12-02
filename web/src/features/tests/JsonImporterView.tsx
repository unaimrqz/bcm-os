import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  FileJson,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  OpcionRespuesta,
  PreguntaDificultad,
  PreguntaOrigen,
} from '../../lib/database.types';
import { insertValidatedPreguntas } from './api';
import {
  ORIGEN_LABELS,
  formatTemaNumber,
  type ValidatedImportPregunta,
} from './types';

interface JsonImporterViewProps {
  onImported: () => void;
}

const VALID_CORRECTA = new Set<OpcionRespuesta>(['A', 'B', 'C', 'D']);
const VALID_ORIGEN = new Set<PreguntaOrigen>([
  'oficial_tribunal',
  'ia_trampa',
  'radar_academia',
  'propia',
]);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SAMPLE_JSON = JSON.stringify(
  [
    {
      tema_id: 6,
      epigrafe_id: null,
      enunciado:
        'Según el PLATERCAM, ¿qué órgano ejerce la dirección del Plan en Situación Operativa 2?',
      opcion_a: 'El Alcalde del municipio afectado.',
      opcion_b:
        'El Consejero competente en materia de Protección Civil de la Comunidad de Madrid.',
      opcion_c: 'El Jefe de Guardia del Parque Central.',
      opcion_d: 'El Delegado del Gobierno en la Comunidad de Madrid.',
      correcta: 'B',
      explicacion:
        'En Situación Operativa 2 la dirección corresponde a la Comunidad de Madrid a través del titular de la Consejería competente en Protección Civil.',
      cita_literal:
        'Corresponde la Dirección del PLATERCAM al Consejero competente en materia de protección civil.',
      origen: 'propia',
      es_trampa_literal: false,
      dificultad: 3,
    },
  ],
  null,
  2
);

interface ValidationIssue {
  index: number;
  message: string;
}

interface ParseValidationResult {
  syntaxError: string | null;
  validItems: ValidatedImportPregunta[];
  issues: ValidationIssue[];
}

function validateJsonPayload(rawText: string): ParseValidationResult {
  const trimmed = rawText.trim();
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
          : 'No se pudo parsear el texto como JSON.',
      validItems: [],
      issues: [],
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      syntaxError:
        'El formato raíz debe ser un array JSON ([{ ... }, { ... }]).',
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

  const validItems: ValidatedImportPregunta[] = [];
  const issues: ValidationIssue[] = [];

  parsed.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push({
        index: idx + 1,
        message: 'El elemento no es un objeto JSON.',
      });
      return;
    }

    const row = entry as Record<string, unknown>;
    const rowErrors: string[] = [];

    const temaIdRaw =
      typeof row.tema_id === 'string'
        ? Number.parseInt(row.tema_id, 10)
        : row.tema_id;
    if (
      typeof temaIdRaw !== 'number' ||
      !Number.isInteger(temaIdRaw) ||
      temaIdRaw < 1 ||
      temaIdRaw > 35
    ) {
      rowErrors.push('tema_id debe ser un entero entre 1 y 35');
    }

    let epigrafeId: string | null = null;
    if (row.epigrafe_id !== undefined && row.epigrafe_id !== null && row.epigrafe_id !== '') {
      if (typeof row.epigrafe_id !== 'string' || !UUID_REGEX.test(row.epigrafe_id.trim())) {
        rowErrors.push('epigrafe_id debe ser un UUID válido o null');
      } else {
        epigrafeId = row.epigrafe_id.trim();
      }
    }

    const requiredTextFields = [
      'enunciado',
      'opcion_a',
      'opcion_b',
      'opcion_c',
      'opcion_d',
      'explicacion',
    ] as const;

    for (const field of requiredTextFields) {
      if (typeof row[field] !== 'string' || !row[field].trim()) {
        rowErrors.push(`${field} es obligatorio`);
      }
    }

    const correctaRaw =
      typeof row.correcta === 'string' ? row.correcta.trim().toUpperCase() : '';
    if (!VALID_CORRECTA.has(correctaRaw as OpcionRespuesta)) {
      rowErrors.push('correcta debe ser A, B, C o D');
    }

    let origen: PreguntaOrigen = 'propia';
    if (row.origen !== undefined && row.origen !== null && row.origen !== '') {
      if (
        typeof row.origen !== 'string' ||
        !VALID_ORIGEN.has(row.origen as PreguntaOrigen)
      ) {
        rowErrors.push(
          'origen debe ser oficial_tribunal, ia_trampa, radar_academia o propia'
        );
      } else {
        origen = row.origen as PreguntaOrigen;
      }
    }

    let esTrampa = false;
    if (row.es_trampa_literal !== undefined && row.es_trampa_literal !== null) {
      if (typeof row.es_trampa_literal !== 'boolean') {
        rowErrors.push('es_trampa_literal debe ser boolean');
      } else {
        esTrampa = row.es_trampa_literal;
      }
    }

    let dificultad: PreguntaDificultad = 3;
    if (row.dificultad !== undefined && row.dificultad !== null) {
      const difNum =
        typeof row.dificultad === 'string'
          ? Number.parseInt(row.dificultad, 10)
          : row.dificultad;
      if (
        typeof difNum !== 'number' ||
        !Number.isInteger(difNum) ||
        difNum < 1 ||
        difNum > 5
      ) {
        rowErrors.push('dificultad debe ser un entero entre 1 y 5');
      } else {
        dificultad = difNum as PreguntaDificultad;
      }
    }

    let citaLiteral: string | null = null;
    if (row.cita_literal !== undefined && row.cita_literal !== null) {
      if (typeof row.cita_literal !== 'string') {
        rowErrors.push('cita_literal debe ser texto o null');
      } else {
        citaLiteral = row.cita_literal.trim() || null;
      }
    }

    if (rowErrors.length > 0) {
      issues.push({
        index: idx + 1,
        message: rowErrors.join('; '),
      });
      return;
    }

    validItems.push({
      tema_id: temaIdRaw as number,
      epigrafe_id: epigrafeId,
      enunciado: (row.enunciado as string).trim(),
      opcion_a: (row.opcion_a as string).trim(),
      opcion_b: (row.opcion_b as string).trim(),
      opcion_c: (row.opcion_c as string).trim(),
      opcion_d: (row.opcion_d as string).trim(),
      correcta: correctaRaw as OpcionRespuesta,
      explicacion: (row.explicacion as string).trim(),
      cita_literal: citaLiteral,
      origen,
      es_trampa_literal: esTrampa,
      dificultad,
    });
  });

  return { syntaxError: null, validItems, issues };
}

export function JsonImporterView({ onImported }: JsonImporterViewProps) {
  const [rawJson, setRawJson] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<{
    inserted: number;
    skippedDuplicates: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo(() => validateJsonPayload(rawJson), [rawJson]);

  const temaBreakdown = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of validation.validItems) {
      counts.set(item.tema_id, (counts.get(item.tema_id) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a - b);
  }, [validation.validItems]);

  const canImport =
    !importing &&
    !validation.syntaxError &&
    validation.issues.length === 0 &&
    validation.validItems.length > 0;

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawJson(reader.result);
        setImportError(null);
        setImportSuccess(null);
      }
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  };

  const handleImport = async () => {
    if (!canImport) return;
    setImporting(true);
    setImportError(null);
    setImportSuccess(null);

    try {
      const result = await insertValidatedPreguntas(validation.validItems);
      setImportSuccess(result);
      setRawJson('');
      onImported();
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Error al insertar preguntas en Supabase.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-edge bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold tracking-tight text-ink">
              Importador rápido de preguntas JSON
            </h2>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Pega un array JSON con las claves de{' '}
              <code className="font-mono text-ink">preguntas</code> (
              <code className="font-mono">tema_id</code>,{' '}
              <code className="font-mono">epigrafe_id</code> opcional,{' '}
              <code className="font-mono">enunciado</code>,{' '}
              <code className="font-mono">opcion_a..d</code>,{' '}
              <code className="font-mono">correcta</code>,{' '}
              <code className="font-mono">explicacion</code>,{' '}
              <code className="font-mono">cita_literal</code>,{' '}
              <code className="font-mono">origen</code>,{' '}
              <code className="font-mono">es_trampa_literal</code>,{' '}
              <code className="font-mono">dificultad</code>).
            </p>
          </div>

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
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Archivo .json</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRawJson(SAMPLE_JSON);
                setImportError(null);
                setImportSuccess(null);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
            >
              <ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Plantilla</span>
            </button>

            {rawJson.trim() && (
              <button
                type="button"
                onClick={() => {
                  setRawJson('');
                  setImportError(null);
                  setImportSuccess(null);
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Limpiar</span>
              </button>
            )}
          </div>
        </div>

        <label htmlFor="json-questions-input" className="sr-only">
          Array JSON de preguntas
        </label>
        <textarea
          id="json-questions-input"
          value={rawJson}
          onChange={(e) => {
            setRawJson(e.target.value);
            setImportError(null);
            setImportSuccess(null);
          }}
          rows={10}
          spellCheck={false}
          placeholder='[ { "tema_id": 6, "enunciado": "...", "opcion_a": "...", "opcion_b": "...", "opcion_c": "...", "opcion_d": "...", "correcta": "B", "explicacion": "...", "origen": "propia" } ]'
          className="w-full rounded-md border border-edge bg-canvas p-3 font-mono text-base leading-relaxed text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-xs"
        />
      </div>

      {/* Resultado de validación */}
      {validation.syntaxError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{validation.syntaxError}</span>
        </div>
      )}

      {!validation.syntaxError &&
        (validation.validItems.length > 0 || validation.issues.length > 0) && (
          <section className="rounded-lg border border-edge bg-surface divide-y divide-edge">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                <FileJson
                  className="h-4 w-4 text-ink-muted"
                  strokeWidth={1.75}
                />
                <span>Vista previa de validación</span>
              </div>

              <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                <span className="text-[#15803D] dark:text-[#86EFAC]">
                  {validation.validItems.length} válidas
                </span>
                <span
                  className={
                    validation.issues.length > 0
                      ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                      : 'text-ink-muted'
                  }
                >
                  {validation.issues.length} errores
                </span>
              </div>
            </div>

            {validation.issues.length > 0 && (
              <div className="bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C] dark:bg-[#261315] dark:text-[#FCA5A5]">
                <div className="mb-1.5 font-semibold">
                  Corrige los siguientes elementos antes de importar:
                </div>
                <ul className="max-h-40 space-y-1 overflow-y-auto font-mono">
                  {validation.issues.slice(0, 20).map((issue) => (
                    <li key={`${issue.index}-${issue.message}`}>
                      Elemento #{issue.index}: {issue.message}
                    </li>
                  ))}
                  {validation.issues.length > 20 && (
                    <li>
                      ... y {validation.issues.length - 20} errores adicionales.
                    </li>
                  )}
                </ul>
              </div>
            )}

            {validation.validItems.length > 0 && (
              <div className="space-y-3 px-4 py-3.5">
                <div className="flex flex-wrap gap-1.5">
                  {temaBreakdown.map(([temaId, count]) => (
                    <span
                      key={temaId}
                      className="rounded-md bg-subtle px-2 py-0.5 font-mono text-xs text-ink-secondary tabular-nums"
                    >
                      T{formatTemaNumber(temaId)}: {count}
                    </span>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Muestra (primeras {Math.min(3, validation.validItems.length)})
                  </div>
                  <ol className="divide-y divide-edge rounded-md bg-canvas px-3">
                    {validation.validItems.slice(0, 3).map((item, idx) => (
                      <li key={idx} className="py-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-muted tabular-nums">
                          <span>T{formatTemaNumber(item.tema_id)}</span>
                          <span>· Resp: {item.correcta}</span>
                          <span>· {ORIGEN_LABELS[item.origen]}</span>
                          {item.es_trampa_literal && <span>· Trampa</span>}
                        </div>
                        <p className="mt-1 line-clamp-2 text-ink">
                          {item.enunciado}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            )}
          </section>
        )}

      {importError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{importError}</span>
        </div>
      )}

      {importSuccess && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-4 text-sm text-[#15803D] dark:border-[#1E3A28] dark:bg-[#102217] dark:text-[#86EFAC]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <div className="space-y-0.5">
            <p className="font-medium tabular-nums">
              Importación completada: {importSuccess.inserted}{' '}
              {importSuccess.inserted === 1
                ? 'pregunta insertada'
                : 'preguntas insertadas'}
              .
            </p>
            {importSuccess.skippedDuplicates > 0 && (
              <p className="text-xs opacity-90 tabular-nums">
                {importSuccess.skippedDuplicates}{' '}
                {importSuccess.skippedDuplicates === 1
                  ? 'duplicada omitida'
                  : 'duplicadas omitidas'}{' '}
                por hash de enunciado.
              </p>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={!canImport}
        onClick={() => void handleImport()}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-5 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-50"
      >
        {importing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
            <span>Insertando en Supabase...</span>
          </>
        ) : (
          <>
            <Upload className="h-4 w-4" strokeWidth={1.75} />
            <span className="tabular-nums">
              {validation.validItems.length > 0
                ? `Importar ${validation.validItems.length} ${
                    validation.validItems.length === 1
                      ? 'pregunta'
                      : 'preguntas'
                  } en Supabase`
                : 'Pega un JSON válido para importar'}
            </span>
          </>
        )}
      </button>
    </div>
  );
}
