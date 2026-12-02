import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  Check,
  Clock,
  FileJson,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Timer,
} from 'lucide-react';
import type { PreguntaOrigen, TemaBloque } from '../../lib/database.types';
import { getMatchingQuestionIds } from './api';
import {
  BLOQUE_LABELS,
  BLOQUE_ORDER,
  ORIGEN_LABELS,
  SIMULACRO_CAM_MINUTES,
  SIMULACRO_CAM_TOTAL,
  formatTemaNumber,
  type CorrectionMode,
  type OrigenFilter,
  type QuestionLimit,
  type TestCatalogData,
  type TestConfig,
  type TestSelectionMode,
} from './types';

interface TestConfiguratorProps {
  catalog: TestCatalogData;
  config: TestConfig;
  starting: boolean;
  startError: string | null;
  onChangeConfig: (next: TestConfig) => void;
  onStartTest: () => void;
  onOpenImporter: () => void;
}

const QUESTION_LIMITS: Array<{ value: QuestionLimit; label: string }> = [
  { value: 10, label: '10' },
  { value: 20, label: '20' },
  { value: 30, label: '30' },
  { value: 50, label: '50' },
  { value: 'all', label: 'Todas' },
];

const ORIGEN_OPTIONS: Array<{ value: OrigenFilter; label: string }> = [
  { value: 'todos', label: 'Todos' },
  { value: 'oficial_tribunal', label: ORIGEN_LABELS.oficial_tribunal },
  { value: 'ia_trampa', label: ORIGEN_LABELS.ia_trampa },
  { value: 'radar_academia', label: ORIGEN_LABELS.radar_academia },
  { value: 'propia', label: ORIGEN_LABELS.propia },
];

export function TestConfigurator({
  catalog,
  config,
  starting,
  startError,
  onChangeConfig,
  onStartTest,
  onOpenImporter,
}: TestConfiguratorProps) {
  const [temaSearch, setTemaSearch] = useState('');

  const questionsFilteredByOrigin = useMemo(() => {
    if (config.origenFilter === 'todos') return catalog.activeQuestions;
    return catalog.activeQuestions.filter(
      (q) => q.origen === config.origenFilter
    );
  }, [catalog.activeQuestions, config.origenFilter]);

  const countByTema = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const q of questionsFilteredByOrigin) {
      counts[q.tema_id] = (counts[q.tema_id] ?? 0) + 1;
    }
    return counts;
  }, [questionsFilteredByOrigin]);

  const countByBloque = useMemo(() => {
    const temaToBloque = new Map<number, TemaBloque>();
    for (const tema of catalog.temas) {
      temaToBloque.set(tema.id, tema.bloque);
    }
    const counts: Record<TemaBloque, number> = {
      legislacion: 0,
      tecnico: 0,
      operativo: 0,
    };
    for (const q of questionsFilteredByOrigin) {
      const bloque = temaToBloque.get(q.tema_id);
      if (bloque) counts[bloque] += 1;
    }
    return counts;
  }, [catalog.temas, questionsFilteredByOrigin]);

  const countByEpigrafe = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const q of questionsFilteredByOrigin) {
      if (q.epigrafe_id) {
        counts[q.epigrafe_id] = (counts[q.epigrafe_id] ?? 0) + 1;
      }
    }
    return counts;
  }, [questionsFilteredByOrigin]);

  const countByOrigen = useMemo(() => {
    const counts: Record<PreguntaOrigen, number> = {
      oficial_tribunal: 0,
      ia_trampa: 0,
      radar_academia: 0,
      propia: 0,
    };
    for (const q of catalog.activeQuestions) {
      counts[q.origen] = (counts[q.origen] ?? 0) + 1;
    }
    return counts;
  }, [catalog.activeQuestions]);

  const trampasCount = useMemo(
    () =>
      questionsFilteredByOrigin.filter((q) => Boolean(q.es_trampa_literal))
        .length,
    [questionsFilteredByOrigin]
  );

  const failedMatchingCount = useMemo(() => {
    const failedSet = new Set(catalog.failedQuestionIds);
    return questionsFilteredByOrigin.filter((q) => failedSet.has(q.id)).length;
  }, [catalog.failedQuestionIds, questionsFilteredByOrigin]);

  const matchingIds = useMemo(
    () => getMatchingQuestionIds(config, catalog),
    [config, catalog]
  );

  const effectiveQuestionCount = useMemo(() => {
    if (matchingIds.length === 0) return 0;
    if (config.selectionMode === 'simulacro_cam') {
      return Math.min(SIMULACRO_CAM_TOTAL, matchingIds.length);
    }
    if (config.questionLimit === 'all') return matchingIds.length;
    return Math.min(config.questionLimit, matchingIds.length);
  }, [matchingIds.length, config.selectionMode, config.questionLimit]);

  const filteredTemas = useMemo(() => {
    const q = temaSearch.trim().toLowerCase();
    if (!q) return catalog.temas;
    return catalog.temas.filter(
      (t) =>
        t.titulo.toLowerCase().includes(q) ||
        String(t.id).includes(q) ||
        formatTemaNumber(t.id).includes(q)
    );
  }, [catalog.temas, temaSearch]);

  const temasByBloque = useMemo(() => {
    return BLOQUE_ORDER.map((bloque) => ({
      bloque,
      temas: filteredTemas.filter((t) => t.bloque === bloque),
    })).filter((g) => g.temas.length > 0);
  }, [filteredTemas]);

  const selectMode = (mode: TestSelectionMode) => {
    const nextCorrection: CorrectionMode =
      mode === 'simulacro_cam' ? 'examen' : config.correctionMode;

    // Si elige epígrafe y no hay ninguno seleccionado aún, preselecciona el primero disponible
    let nextEpigrafe = config.epigrafeTarget;
    if (
      mode === 'epigrafe' &&
      !nextEpigrafe &&
      catalog.epigrafesWithQuestions.length > 0
    ) {
      const first = catalog.epigrafesWithQuestions[0];
      nextEpigrafe = {
        epigrafeId: first.id,
        temaId: first.tema_id,
        codigoJerarquico: first.codigo_jerarquico,
        titulo: first.titulo,
      };
    }

    onChangeConfig({
      ...config,
      selectionMode: mode,
      correctionMode: nextCorrection,
      epigrafeTarget: nextEpigrafe,
    });
  };

  const toggleTema = (temaId: number) => {
    const exists = config.selectedTemaIds.includes(temaId);
    const next = exists
      ? config.selectedTemaIds.filter((id) => id !== temaId)
      : [...config.selectedTemaIds, temaId].sort((a, b) => a - b);
    onChangeConfig({ ...config, selectedTemaIds: next });
  };

  const selectAllTemasWithQuestions = () => {
    const ids = catalog.temas
      .filter((t) => (countByTema[t.id] ?? 0) > 0)
      .map((t) => t.id);
    onChangeConfig({ ...config, selectedTemaIds: ids });
  };

  const clearSelectedTemas = () => {
    onChangeConfig({ ...config, selectedTemaIds: [] });
  };

  const modeCards: Array<{
    mode: TestSelectionMode;
    label: string;
    subtitle: string;
    count: number;
    icon: typeof BookOpen;
  }> = [
    {
      mode: 'tema',
      label: 'Por tema',
      subtitle: '1 o varios temas',
      count: questionsFilteredByOrigin.length,
      icon: BookOpen,
    },
    {
      mode: 'bloque',
      label: 'Por bloque',
      subtitle: 'Legislación / Téc. / Op.',
      count: countByBloque[config.selectedBloque],
      icon: Layers,
    },
    {
      mode: 'epigrafe',
      label: 'Por epígrafe',
      subtitle: config.epigrafeTarget
        ? `T${formatTemaNumber(config.epigrafeTarget.temaId)} · ${config.epigrafeTarget.codigoJerarquico}`
        : 'Apartado exacto',
      count: config.epigrafeTarget
        ? (countByEpigrafe[config.epigrafeTarget.epigrafeId] ?? 0)
        : catalog.epigrafesWithQuestions.length,
      icon: Bookmark,
    },
    {
      mode: 'fallos',
      label: 'Fallos previos',
      subtitle: 'Preguntas falladas',
      count: failedMatchingCount,
      icon: RotateCcw,
    },
    {
      mode: 'trampas',
      label: 'Trampas literales',
      subtitle: 'Plazos, excepciones',
      count: trampasCount,
      icon: ShieldAlert,
    },
    {
      mode: 'simulacro_cam',
      label: 'Simulacro CAM',
      subtitle: `140+6 · ${SIMULACRO_CAM_MINUTES} min`,
      count: Math.min(SIMULACRO_CAM_TOTAL, questionsFilteredByOrigin.length),
      icon: Timer,
    },
  ];

  const isBankEmpty = catalog.activeQuestions.length === 0;

  return (
    <div className="space-y-6">
      {isBankEmpty && (
        <div className="rounded-lg border border-edge bg-surface p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                El banco de preguntas está vacío
              </h2>
              <p className="text-sm text-ink-secondary">
                Todavía no hay preguntas activas en la tabla{' '}
                <code className="font-mono text-xs text-ink">preguntas</code>.
                Puedes cargar un lote ahora mismo desde el importador JSON.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenImporter}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <FileJson className="h-4 w-4" strokeWidth={1.75} />
              <span>Importar JSON</span>
            </button>
          </div>
        </div>
      )}

      {/* 1. Modo de selección */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            1. Selección de preguntas
          </h2>
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            Banco activo: {catalog.activeQuestions.length}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {modeCards.map((item) => {
            const Icon = item.icon;
            const active = config.selectionMode === item.mode;
            return (
              <button
                key={item.mode}
                type="button"
                onClick={() => selectMode(item.mode)}
                aria-pressed={active}
                className={`flex min-h-[4.5rem] flex-col justify-between rounded-lg border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
                  active
                    ? 'border-accent bg-surface text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? 'text-accent dark:text-red-400'
                        : 'text-ink-muted'
                    }`}
                    strokeWidth={1.75}
                  />
                  <span className="font-mono text-xs font-medium text-ink-muted tabular-nums">
                    {item.count}
                  </span>
                </div>
                <div className="mt-2 min-w-0">
                  <div className="truncate text-sm font-semibold text-ink">
                    {item.label}
                  </div>
                  <div className="truncate text-xs text-ink-muted">
                    {item.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Panel contextual según modo */}
      {config.selectionMode === 'tema' && (
        <section className="rounded-lg border border-edge bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-4 py-3">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-semibold text-ink">
                Temas incluidos
              </span>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {config.selectedTemaIds.length} seleccionados
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAllTemasWithQuestions}
                className="min-h-9 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
              >
                Con preguntas
              </button>
              {config.selectedTemaIds.length > 0 && (
                <button
                  type="button"
                  onClick={clearSelectedTemas}
                  className="min-h-9 rounded-md border border-edge bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          <div className="border-b border-edge px-3 py-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={temaSearch}
                onChange={(e) => setTemaSearch(e.target.value)}
                placeholder="Filtrar temas por número o título..."
                className="min-h-11 w-full rounded-md border border-edge bg-canvas py-2 pr-3 pl-9 text-base text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-edge">
            {temasByBloque.map(({ bloque, temas }) => (
              <div key={bloque}>
                <div className="bg-subtle px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  {BLOQUE_LABELS[bloque].codigo} ·{' '}
                  {BLOQUE_LABELS[bloque].titulo}
                </div>
                <div className="divide-y divide-edge">
                  {temas.map((tema) => {
                    const selected = config.selectedTemaIds.includes(tema.id);
                    const count = countByTema[tema.id] ?? 0;
                    return (
                      <button
                        key={tema.id}
                        type="button"
                        onClick={() => toggleTema(tema.id)}
                        aria-pressed={selected}
                        className={`flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-subtle ${
                          selected ? 'bg-subtle/70' : ''
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              selected
                                ? 'border-accent bg-accent text-white'
                                : 'border-edge-strong bg-surface'
                            }`}
                          >
                            {selected && (
                              <Check className="h-3 w-3" strokeWidth={2.25} />
                            )}
                          </span>
                          <span className="shrink-0 font-mono text-xs font-semibold text-ink-muted tabular-nums">
                            {formatTemaNumber(tema.id)}
                          </span>
                          <span className="truncate text-sm text-ink">
                            {tema.titulo}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 font-mono text-xs tabular-nums ${
                            count > 0 ? 'text-ink-secondary' : 'text-ink-muted'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {config.selectionMode === 'bloque' && (
        <section className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {BLOQUE_ORDER.map((bloque) => {
            const active = config.selectedBloque === bloque;
            const count = countByBloque[bloque];
            return (
              <button
                key={bloque}
                type="button"
                onClick={() =>
                  onChangeConfig({ ...config, selectedBloque: bloque })
                }
                aria-pressed={active}
                className={`flex min-h-12 items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-accent bg-surface text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
                }`}
              >
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    {BLOQUE_LABELS[bloque].codigo}
                  </div>
                  <div className="text-sm font-semibold text-ink">
                    {BLOQUE_LABELS[bloque].titulo}
                  </div>
                </div>
                <span className="rounded-md bg-subtle px-2 py-0.5 font-mono text-xs font-medium text-ink-secondary tabular-nums">
                  {count}
                </span>
              </button>
            );
          })}
        </section>
      )}

      {config.selectionMode === 'epigrafe' && (
        <section className="rounded-lg border border-edge bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-ink">
              Epígrafe seleccionado
            </span>
            {config.epigrafeTarget && (
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {countByEpigrafe[config.epigrafeTarget.epigrafeId] ?? 0}{' '}
                preguntas
              </span>
            )}
          </div>

          {config.epigrafeTarget && (
            <div className="rounded-md bg-subtle px-3.5 py-2.5 text-sm">
              <div className="font-mono text-xs font-semibold text-accent tabular-nums dark:text-red-400">
                Tema {formatTemaNumber(config.epigrafeTarget.temaId)} ·{' '}
                {config.epigrafeTarget.codigoJerarquico}
              </div>
              <div className="mt-0.5 font-medium text-ink">
                {config.epigrafeTarget.titulo}
              </div>
            </div>
          )}

          {catalog.epigrafesWithQuestions.length > 0 ? (
            <div className="space-y-1.5">
              <label
                htmlFor="epigrafe-selector"
                className="block text-xs font-medium text-ink-secondary"
              >
                Cambiar epígrafe con preguntas disponibles
              </label>
              <select
                id="epigrafe-selector"
                value={config.epigrafeTarget?.epigrafeId ?? ''}
                onChange={(e) => {
                  const chosen = catalog.epigrafesWithQuestions.find(
                    (ep) => ep.id === e.target.value
                  );
                  if (!chosen) return;
                  onChangeConfig({
                    ...config,
                    epigrafeTarget: {
                      epigrafeId: chosen.id,
                      temaId: chosen.tema_id,
                      codigoJerarquico: chosen.codigo_jerarquico,
                      titulo: chosen.titulo,
                    },
                  });
                }}
                className="min-h-11 w-full rounded-md border border-edge bg-canvas px-3 text-base text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
              >
                {catalog.epigrafesWithQuestions.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    T{formatTemaNumber(ep.tema_id)} · {ep.codigo_jerarquico}{' '}
                    {ep.titulo} ({countByEpigrafe[ep.id] ?? 0})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="text-sm text-ink-secondary">
              No hay preguntas vinculadas a un{' '}
              <code className="font-mono text-xs text-ink">epigrafe_id</code>{' '}
              concreto todavía.
            </p>
          )}
        </section>
      )}

      {config.selectionMode === 'simulacro_cam' && (
        <section className="rounded-lg border border-edge bg-surface p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock
                className="h-4 w-4 text-accent dark:text-red-400"
                strokeWidth={1.75}
              />
              <span className="text-sm font-semibold text-ink">
                Condiciones del Simulacro Oficial CAM
              </span>
            </div>
            <span className="font-mono text-xs text-ink-secondary tabular-nums">
              140 + 6 reserva · {SIMULACRO_CAM_MINUTES} min · -1/3
            </span>
          </div>

          <p className="text-sm leading-relaxed text-ink-secondary">
            Evaluación continua en modo Examen con cuenta atrás de{' '}
            <span className="font-mono tabular-nums">
              {SIMULACRO_CAM_MINUTES}:00
            </span>{' '}
            y fórmula oficial{' '}
            <span className="font-mono text-xs text-ink">A - F/3</span>.
          </p>

          {matchingIds.length > 0 && matchingIds.length < SIMULACRO_CAM_TOTAL && (
            <div className="flex items-start gap-2 rounded-r-md border border-[#FDE68A] border-l-[3px] border-l-[#B45309] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] dark:border-[#42351A] dark:border-l-[#F59E0B] dark:bg-[#231C0E] dark:text-[#FCD34D]">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <span>
                El banco actual dispone de{' '}
                <strong className="font-mono tabular-nums">
                  {matchingIds.length}
                </strong>{' '}
                preguntas (menos de {SIMULACRO_CAM_TOTAL}). El simulacro se
                ajustará automáticamente al máximo disponible.
              </span>
            </div>
          )}
        </section>
      )}

      {/* 2. Filtro de origen */}
      <section className="space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          2. Origen de preguntas
        </h2>
        <div className="flex flex-wrap gap-2">
          {ORIGEN_OPTIONS.map((opt) => {
            const active = config.origenFilter === opt.value;
            const count =
              opt.value === 'todos'
                ? catalog.activeQuestions.length
                : countByOrigen[opt.value];
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  onChangeConfig({ ...config, origenFilter: opt.value })
                }
                aria-pressed={active}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'border-accent bg-surface text-ink'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
                }`}
              >
                <span>{opt.label}</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Cantidad y Modo de corrección */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            3. Número de preguntas
          </h2>
          {config.selectionMode === 'simulacro_cam' ? (
            <div className="flex min-h-11 items-center justify-between rounded-md border border-edge bg-subtle px-3.5 text-sm text-ink-secondary">
              <span>Simulacro oficial</span>
              <span className="font-mono font-semibold text-ink tabular-nums">
                {effectiveQuestionCount} / {SIMULACRO_CAM_TOTAL}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1.5">
              {QUESTION_LIMITS.map((opt) => {
                const active = config.questionLimit === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() =>
                      onChangeConfig({ ...config, questionLimit: opt.value })
                    }
                    aria-pressed={active}
                    className={`min-h-11 rounded-md border font-mono text-sm font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      active
                        ? 'border-accent bg-surface text-ink'
                        : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            4. Modo de corrección
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={config.selectionMode === 'simulacro_cam'}
              onClick={() =>
                onChangeConfig({ ...config, correctionMode: 'estudio' })
              }
              aria-pressed={config.correctionMode === 'estudio'}
              className={`min-h-11 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 ${
                config.correctionMode === 'estudio'
                  ? 'border-accent bg-surface text-ink'
                  : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
              }`}
            >
              <div className="text-sm font-semibold text-ink">Estudio</div>
              <div className="text-xs text-ink-muted">
                Corrección inmediata
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeConfig({ ...config, correctionMode: 'examen' })
              }
              aria-pressed={config.correctionMode === 'examen'}
              className={`min-h-11 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                config.correctionMode === 'examen'
                  ? 'border-accent bg-surface text-ink'
                  : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:bg-subtle'
              }`}
            >
              <div className="text-sm font-semibold text-ink">Examen</div>
              <div className="text-xs text-ink-muted">
                Corrección al entregar
              </div>
            </button>
          </div>
        </section>
      </div>

      {startError && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C] dark:border-[#4A2125] dark:bg-[#261315] dark:text-[#FCA5A5]"
        >
          {startError}
        </div>
      )}

      {/* CTA principal */}
      <div className="border-t border-edge pt-4">
        <button
          type="button"
          disabled={starting || effectiveQuestionCount === 0}
          onClick={onStartTest}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-5 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-50"
        >
          {starting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              <span>Preparando preguntas...</span>
            </>
          ) : effectiveQuestionCount > 0 ? (
            <>
              <Play className="h-4 w-4" strokeWidth={1.75} />
              <span className="tabular-nums">
                Iniciar{' '}
                {config.selectionMode === 'simulacro_cam'
                  ? 'simulacro'
                  : 'test'}{' '}
                ({effectiveQuestionCount}{' '}
                {effectiveQuestionCount === 1 ? 'pregunta' : 'preguntas'})
              </span>
            </>
          ) : (
            <span>Sin preguntas disponibles para esta selección</span>
          )}
        </button>

        {matchingIds.length > effectiveQuestionCount &&
          effectiveQuestionCount > 0 && (
            <p className="mt-2 text-center text-xs text-ink-muted tabular-nums">
              Se seleccionarán {effectiveQuestionCount} preguntas aleatorias de{' '}
              {matchingIds.length} coincidentes.
            </p>
          )}
      </div>
    </div>
  );
}
