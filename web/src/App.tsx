import { useCallback, useRef, useState } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  Flame,
  Layers,
  Loader2,
  LogOut,
  Moon,
  Radio,
  Sun,
} from 'lucide-react';
import { LoginView, useAuth } from './features/auth';
import {
  TemarioView,
  type EpigrafeTestTarget,
  type TemarioNavigationTarget,
} from './features/temario';
import { TestsView, type EpigrafeTestTrigger } from './features/tests';
import { useTheme } from './lib/theme';

type AppTab = 'temario' | 'tests';

interface NavItem {
  id: AppTab | 'fsrs' | 'radar';
  label: string;
  icon: typeof BookOpen;
  disabled?: boolean;
  comingSoonTag?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'temario', label: 'Temario', icon: BookOpen },
  { id: 'tests', label: 'Tests', icon: ClipboardCheck },
  {
    id: 'fsrs',
    label: 'FSRS',
    icon: Layers,
    disabled: true,
    comingSoonTag: 'T1.5',
  },
  {
    id: 'radar',
    label: 'Radar',
    icon: Radio,
    disabled: true,
    comingSoonTag: 'S2',
  },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const auth = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>('temario');
  const [testsMounted, setTestsMounted] = useState(false);
  const [epigrafeTrigger, setEpigrafeTrigger] =
    useState<EpigrafeTestTrigger | null>(null);
  const [temarioNavTarget, setTemarioNavTarget] =
    useState<TemarioNavigationTarget | null>(null);

  const navNonceRef = useRef(0);

  const handleSelectTab = useCallback((tab: AppTab) => {
    if (tab === 'tests') {
      setTestsMounted(true);
    }
    setActiveTab(tab);
  }, []);

  const handleStartEpigrafeTest = useCallback((target: EpigrafeTestTarget) => {
    setTestsMounted(true);
    setEpigrafeTrigger({
      ...target,
      nonce: ++navNonceRef.current,
    });
    setActiveTab('tests');
  }, []);

  const handleOpenInTemario = useCallback(
    (temaId: number, epigrafeId: string) => {
      setTemarioNavTarget({
        temaId,
        epigrafeId,
        nonce: ++navNonceRef.current,
      });
      setActiveTab('temario');
    },
    []
  );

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
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <Flame
                className="h-4 w-4 shrink-0 text-accent"
                strokeWidth={1.75}
              />
              <span className="text-sm font-semibold tracking-tight text-ink">
                BCM-OS
              </span>
              <span className="hidden text-xs text-ink-muted lg:inline">
                · Bomberos Comunidad de Madrid
              </span>
            </div>

            {/* Navegación por pestañas en escritorio */}
            <nav
              aria-label="Navegación principal"
              className="hidden items-center gap-1 md:flex"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = !item.disabled && activeTab === item.id;

                if (item.disabled) {
                  return (
                    <span
                      key={item.id}
                      aria-disabled="true"
                      title={`Próximamente (${item.comingSoonTag})`}
                      className="inline-flex min-h-9 cursor-not-allowed items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-ink-muted opacity-60"
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>{item.label}</span>
                      {item.comingSoonTag && (
                        <span className="rounded bg-subtle px-1 py-0.5 font-mono text-[10px] tabular-nums">
                          {item.comingSoonTag}
                        </span>
                      )}
                    </span>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id as AppTab)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
                      isActive
                        ? 'border-edge bg-subtle text-ink'
                        : 'border-transparent text-ink-secondary hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${
                        isActive
                          ? 'text-accent dark:text-red-400'
                          : 'text-ink-muted'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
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

      {/* Contenido principal con espacio reservado en móvil para la barra inferior */}
      <div className="pb-16 md:pb-0">
        <div className={activeTab === 'temario' ? 'block' : 'hidden'}>
          <TemarioView
            isActive={activeTab === 'temario'}
            navigationTarget={temarioNavTarget}
            onStartEpigrafeTest={handleStartEpigrafeTest}
          />
        </div>

        {testsMounted && (
          <div className={activeTab === 'tests' ? 'block' : 'hidden'}>
            <TestsView
              isActive={activeTab === 'tests'}
              epigrafeTrigger={epigrafeTrigger}
              onOpenInTemario={handleOpenInTemario}
            />
          </div>
        )}
      </div>

      {/* Barra inferior fija en móvil con safe-area-inset-bottom */}
      <nav
        aria-label="Navegación móvil"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="grid h-14 grid-cols-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = !item.disabled && activeTab === item.id;

            if (item.disabled) {
              return (
                <span
                  key={item.id}
                  aria-disabled="true"
                  className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-ink-muted opacity-50"
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  <span>{item.label}</span>
                </span>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id as AppTab)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                  isActive
                    ? 'text-accent dark:text-red-400'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.75} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
