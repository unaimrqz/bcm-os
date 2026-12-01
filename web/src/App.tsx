import { BookOpen, Flame, Loader2, LogOut, Moon, Sun } from 'lucide-react';
import { LoginView, useAuth } from './features/auth';
import { TemarioView } from './features/temario';
import { useTheme } from './lib/theme';

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const auth = useAuth();

  if (auth.loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-ink-secondary">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2
            className="h-4 w-4 animate-spin text-accent"
            strokeWidth={1.75}
          />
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
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Flame
              className="h-4 w-4 shrink-0 text-accent"
              strokeWidth={1.75}
            />
            <span className="text-sm font-semibold tracking-tight text-ink">
              BCM-OS
            </span>
            <span className="hidden text-xs text-ink-muted sm:inline">
              · Bomberos Comunidad de Madrid
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-subtle px-2.5 py-1 text-xs font-medium text-ink-secondary">
              <BookOpen
                className="h-3.5 w-3.5 text-ink-muted"
                strokeWidth={1.75}
              />
              <span>Temario</span>
            </span>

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

      <TemarioView />
    </div>
  );
}
