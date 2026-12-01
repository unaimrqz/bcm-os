import { type FormEvent, useState } from 'react';
import { AlertCircle, Flame, Loader2, Lock, Moon, Sun } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { Theme } from '../../lib/theme';

interface LoginViewProps {
  theme: Theme;
  onToggleTheme: () => void;
}

export function LoginView({ theme, onToggleTheme }: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isSupabaseConfigured || submitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Introduce tu correo y contraseña.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    const { error } = await supabase.auth.signInWithPassword({
      email: trimmedEmail,
      password,
    });

    if (error) {
      setErrorMessage(
        error.message === 'Invalid login credentials'
          ? 'Credenciales incorrectas.'
          : error.message
      );
    }

    setSubmitting(false);
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <div className="flex items-center justify-end px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={
            theme === 'light'
              ? 'Activar modo oscuro'
              : 'Activar modo claro'
          }
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary transition-colors hover:border-edge-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          {theme === 'light' ? (
            <Moon className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Sun className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>
      </div>

      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 pb-12 pt-4">
        <div className="mb-6 flex items-center gap-2.5">
          <Flame className="h-5 w-5 text-accent" strokeWidth={1.75} />
          <span className="text-base font-semibold tracking-tight text-ink">
            BCM-OS
          </span>
          <span className="text-xs text-ink-muted">· CBCM</span>
        </div>

        <section className="rounded-lg border border-edge bg-surface p-5 sm:p-6">
          <div className="mb-5 space-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-ink">
              Iniciar sesión
            </h1>
            <p className="text-sm text-ink-secondary">
              Acceso privado al sistema de estudio.
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="mb-5 rounded-md border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              Configura <code className="font-mono text-xs">VITE_SUPABASE_URL</code> y{' '}
              <code className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</code> en{' '}
              <code className="font-mono text-xs">.env</code> para habilitar el acceso.
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                strokeWidth={1.75}
              />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="bcm-email"
                className="block text-xs font-medium text-ink-secondary"
              >
                Correo electrónico
              </label>
              <input
                id="bcm-email"
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                required
                disabled={!isSupabaseConfigured || submitting}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@ejemplo.com"
                className="min-h-12 w-full rounded-md border border-edge bg-canvas px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bcm-password"
                className="block text-xs font-medium text-ink-secondary"
              >
                Contraseña
              </label>
              <input
                id="bcm-password"
                type="password"
                name="password"
                autoComplete="current-password"
                required
                disabled={!isSupabaseConfigured || submitting}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="min-h-12 w-full rounded-md border border-edge bg-canvas px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-edge-strong focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>

            <button
              type="submit"
              disabled={!isSupabaseConfigured || submitting}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                  Verificando...
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" strokeWidth={1.75} />
                  Entrar
                </>
              )}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
