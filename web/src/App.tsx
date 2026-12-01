import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Flame,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { LoginView, useAuth } from './features/auth';
import type { Tema, TemaBloque } from './lib/database.types';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { useTheme } from './lib/theme';

const BLOQUE_META: Record<
  TemaBloque,
  { codigo: string; titulo: string; corto: string }
> = {
  legislacion: {
    codigo: 'Bloque I',
    titulo: 'Legislación',
    corto: 'Legislación',
  },
  tecnico: {
    codigo: 'Bloque II',
    titulo: 'Técnico',
    corto: 'Técnico',
  },
  operativo: {
    codigo: 'Bloque III',
    titulo: 'Operativo',
    corto: 'Operativo',
  },
};

const BLOQUE_ORDER: TemaBloque[] = ['legislacion', 'tecnico', 'operativo'];

type BloqueFilter = 'todos' | TemaBloque;

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; temas: Tema[] };

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const auth = useAuth();
  const [bloqueActivo, setBloqueActivo] = useState<BloqueFilter>('todos');
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const fetchTemas = useCallback(async () => {
    if (!isSupabaseConfigured || !auth.session) return;

    setState({ status: 'loading' });
    const { data, error } = await supabase
      .from('temas')
      .select('*')
      .order('id', { ascending: true });

    if (error) {
      setState({ status: 'error', message: error.message });
      return;
    }

    setState({ status: 'ready', temas: data ?? [] });
  }, [auth.session]);

  useEffect(() => {
    if (!auth.session) return;
    void fetchTemas();
  }, [auth.session, fetchTemas]);

  const countsByBloque = useMemo(() => {
    const counts: Record<TemaBloque, number> = {
      legislacion: 0,
      tecnico: 0,
      operativo: 0,
    };
    if (state.status !== 'ready') return counts;
    for (const tema of state.temas) {
      counts[tema.bloque] += 1;
    }
    return counts;
  }, [state]);

  const visibleBloques = useMemo(
    () =>
      bloqueActivo === 'todos'
        ? BLOQUE_ORDER
        : BLOQUE_ORDER.filter((b) => b === bloqueActivo),
    [bloqueActivo]
  );

  if (auth.loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-ink-secondary">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-accent" strokeWidth={1.75} />
          <span>Cargando sesión...</span>
        </div>
      </div>
    );
  }

  if (!auth.session) {
    return <LoginView theme={theme} onToggleTheme={toggleTheme} />;
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-edge bg-surface pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Flame className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
            <span className="text-sm font-semibold tracking-tight text-ink">
              BCM-OS
            </span>
            <span className="hidden text-xs text-ink-muted sm:inline">
              · Bomberos Comunidad de Madrid
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {state.status === 'ready' && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-subtle px-2.5 py-1 text-xs font-medium text-ink-secondary tabular-nums">
                <BookOpen className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                {state.temas.length}/35
              </span>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'light'
                  ? 'Activar modo oscuro'
                  : 'Activar modo claro'
              }
              title={theme === 'light' ? 'Modo oscuro' : 'Modo claro'}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-transparent text-ink-secondary transition-colors hover:border-edge hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              {theme === 'light' ? (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={() => void auth.signOut()}
              disabled={auth.signingOut}
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
            >
              {auth.signingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
              )}
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">
              Temario oficial
            </h1>
            <p className="text-sm text-ink-secondary">
              Bombero Especialista Conductor · 35 temas estructurados por bloque.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchTemas()}
            disabled={state.status === 'loading'}
            className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-md border border-edge bg-surface px-3.5 text-sm font-medium text-ink-secondary transition-colors hover:border-edge-strong hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-50 sm:self-auto"
          >
            <RefreshCw
              className={`h-4 w-4 ${state.status === 'loading' ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            Actualizar
          </button>
        </div>

        {state.status === 'loading' && (
          <div className="flex items-center justify-center gap-2.5 rounded-lg border border-edge bg-surface py-16 text-sm text-ink-secondary">
            <Loader2 className="h-4 w-4 animate-spin text-accent" strokeWidth={1.75} />
            <span>Cargando temas desde Supabase...</span>
          </div>
        )}

        {state.status === 'error' && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <div className="space-y-1">
              <p className="font-medium">No se pudo leer la tabla temas</p>
              <p className="text-xs opacity-90">{state.message}</p>
            </div>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="space-y-6">
            <nav
              aria-label="Filtrar por bloque"
              className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
            >
              <button
                type="button"
                onClick={() => setBloqueActivo('todos')}
                className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
                  bloqueActivo === 'todos'
                    ? 'border-ink bg-ink text-canvas'
                    : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:text-ink'
                }`}
              >
                <span>Todos</span>
                <span className="font-mono text-xs tabular-nums opacity-75">
                  {state.temas.length}
                </span>
              </button>

              {BLOQUE_ORDER.map((bloque) => {
                const active = bloqueActivo === bloque;
                return (
                  <button
                    key={bloque}
                    type="button"
                    onClick={() => setBloqueActivo(bloque)}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
                      active
                        ? 'border-ink bg-ink text-canvas'
                        : 'border-edge bg-surface text-ink-secondary hover:border-edge-strong hover:text-ink'
                    }`}
                  >
                    <span>{BLOQUE_META[bloque].corto}</span>
                    <span className="font-mono text-xs tabular-nums opacity-75">
                      {countsByBloque[bloque]}
                    </span>
                  </button>
                );
              })}
            </nav>

            {state.temas.length === 0 ? (
              <div className="rounded-lg border border-edge bg-surface p-6 text-sm text-ink-secondary">
                No hay registros en la tabla{' '}
                <code className="font-mono text-xs text-ink">temas</code>. Ejecuta{' '}
                <code className="font-mono text-xs text-ink">docs/DATABASE.sql</code>{' '}
                en Supabase para cargar los 35 temas oficiales.
              </div>
            ) : (
              <div className="space-y-8">
                {visibleBloques.map((bloque) => {
                  const temasBloque = state.temas.filter(
                    (t) => t.bloque === bloque
                  );
                  const meta = BLOQUE_META[bloque];

                  return (
                    <section key={bloque} className="space-y-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2">
                          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                            {meta.codigo}
                          </h2>
                          <span className="text-sm font-semibold text-ink">
                            {meta.titulo}
                          </span>
                        </div>
                        <span className="font-mono text-xs text-ink-muted tabular-nums">
                          {temasBloque.length} temas
                        </span>
                      </div>

                      <ol className="divide-y divide-edge overflow-hidden rounded-lg border border-edge bg-surface">
                        {temasBloque.map((tema) => (
                          <li
                            key={tema.id}
                            className="flex min-h-12 items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-subtle"
                          >
                            <div className="flex min-w-0 items-baseline gap-3.5">
                              <span className="w-6 shrink-0 font-mono text-xs font-medium text-ink-muted tabular-nums">
                                {String(tema.id).padStart(2, '0')}
                              </span>
                              <span className="text-sm font-medium leading-snug text-ink sm:text-[15px]">
                                {tema.titulo}
                              </span>
                            </div>

                            <span className="shrink-0 font-mono text-xs text-ink-muted tabular-nums">
                              v{tema.version_pdf ?? '2026'}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
