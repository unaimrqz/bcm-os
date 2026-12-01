import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database as DatabaseIcon,
  Flame,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import type { Tema, TemaBloque } from './lib/database.types';

const BLOQUE_LABELS: Record<TemaBloque, { title: string; badgeClass: string }> = {
  legislacion: {
    title: 'Bloque I · Legislación',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  tecnico: {
    title: 'Bloque II · Técnico',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  operativo: {
    title: 'Bloque III · Operativo',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

const BLOQUE_ORDER: TemaBloque[] = ['legislacion', 'tecnico', 'operativo'];

type LoadState =
  | { status: 'unconfigured' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; temas: Tema[] };

export default function App() {
  const [state, setState] = useState<LoadState>(
    isSupabaseConfigured ? { status: 'loading' } : { status: 'unconfigured' }
  );

  const fetchTemas = async () => {
    if (!isSupabaseConfigured) {
      setState({ status: 'unconfigured' });
      return;
    }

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
  };

  useEffect(() => {
    void fetchTemas();
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/40">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">
                BCM-OS
              </h1>
              <p className="text-xs text-slate-400">
                Bomberos Comunidad de Madrid · Base del Sistema (T1.1)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300">
              <DatabaseIcon className="h-3.5 w-3.5 text-emerald-400" />
              Supabase:{' '}
              {state.status === 'ready'
                ? `${state.temas.length}/35 temas`
                : state.status === 'unconfigured'
                  ? 'Sin configurar'
                  : state.status === 'loading'
                    ? 'Conectando...'
                    : 'Error'}
            </span>

            {isSupabaseConfigured && (
              <button
                type="button"
                onClick={() => void fetchTemas()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Recargar
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {state.status === 'unconfigured' && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <div className="space-y-2">
                <h2 className="text-base font-semibold text-amber-200">
                  Faltan credenciales de Supabase en el entorno
                </h2>
                <p className="text-sm text-amber-100/80">
                  Copia <code className="rounded bg-slate-900/80 px-1.5 py-0.5">.env.example</code> a{' '}
                  <code className="rounded bg-slate-900/80 px-1.5 py-0.5">.env</code> en la raíz del
                  repositorio y define{' '}
                  <code className="rounded bg-slate-900/80 px-1.5 py-0.5">VITE_SUPABASE_URL</code> y{' '}
                  <code className="rounded bg-slate-900/80 px-1.5 py-0.5">
                    VITE_SUPABASE_ANON_KEY
                  </code>{' '}
                  para verificar la lectura de los 35 temas desde Supabase.
                </p>
              </div>
            </div>
          </div>
        )}

        {state.status === 'loading' && (
          <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/50 py-16 text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
            <span className="text-sm">Consultando tabla `temas` en Supabase...</span>
          </div>
        )}

        {state.status === 'error' && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-rose-200">
                  Error al leer `temas` desde Supabase
                </h2>
                <p className="text-sm text-rose-100/80">{state.message}</p>
              </div>
            </div>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="space-y-8">
            <div className="flex items-center justify-between rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                <div>
                  <p className="text-sm font-medium text-emerald-200">
                    Conexión con Supabase verificada
                  </p>
                  <p className="text-xs text-emerald-100/75">
                    Leídos {state.temas.length} registros de la tabla{' '}
                    <code className="rounded bg-slate-900/60 px-1">temas</code>.
                  </p>
                </div>
              </div>
              <BookOpen className="h-5 w-5 text-emerald-400/80" />
            </div>

            {BLOQUE_ORDER.map((bloque) => {
              const temasBloque = state.temas.filter((t) => t.bloque === bloque);
              const meta = BLOQUE_LABELS[bloque];
              return (
                <section key={bloque} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
                    >
                      {meta.title}
                    </span>
                    <span className="text-xs text-slate-400">
                      {temasBloque.length} temas
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {temasBloque.map((tema) => (
                      <article
                        key={tema.id}
                        className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-700"
                      >
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                            Tema {String(tema.id).padStart(2, '0')}
                          </span>
                          <span className="text-xs text-slate-500">
                            v{tema.version_pdf ?? '2026'}
                          </span>
                        </div>
                        <h3 className="text-sm font-medium text-slate-100">
                          {tema.titulo}
                        </h3>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
