import { useCallback, useEffect, useRef, useState } from 'react';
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
import { FsrsView, type FsrsAttackTestTarget } from './features/fsrs';
import {
  RadarView,
  fetchUnreadOfficialRadarCount,
} from './features/radar';
import {
  TemarioView,
  type EpigrafeTestTarget,
  type TemarioNavigationTarget,
} from './features/temario';
import {
  TestsView,
  type EpigrafeTestTrigger,
  type MasteryAttackTrigger,
} from './features/tests';
import { fetchFsrsDueCount } from './lib/fsrs';
import { useTheme } from './lib/theme';

type AppTab = 'temario' | 'tests' | 'fsrs' | 'radar';

interface NavItem {
  id: AppTab;
  label: string;
  icon: typeof BookOpen;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'temario', label: 'Temario', icon: BookOpen },
  { id: 'tests', label: 'Tests', icon: ClipboardCheck },
  { id: 'fsrs', label: 'FSRS', icon: Layers },
  { id: 'radar', label: 'Radar', icon: Radio },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const auth = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>('temario');
  const [testsMounted, setTestsMounted] = useState(false);
  const [fsrsMounted, setFsrsMounted] = useState(false);
  const [radarMounted, setRadarMounted] = useState(false);
  const [fsrsDueCount, setFsrsDueCount] = useState(0);
  const [radarUnreadOfficialCount, setRadarUnreadOfficialCount] = useState(0);
  const [fsrsRefreshNonce, setFsrsRefreshNonce] = useState(0);
  const [epigrafeTrigger, setEpigrafeTrigger] =
    useState<EpigrafeTestTrigger | null>(null);
  const [attackTrigger, setAttackTrigger] =
    useState<MasteryAttackTrigger | null>(null);
  const [temarioNavTarget, setTemarioNavTarget] =
    useState<TemarioNavigationTarget | null>(null);

  const navNonceRef = useRef(0);

  const refreshDueCount = useCallback(async () => {
    try {
      const count = await fetchFsrsDueCount();
      setFsrsDueCount(count);
    } catch {
      // Silencioso para no bloquear la navegación si falla el conteo auxiliar
    }
  }, []);

  const refreshRadarUnreadCount = useCallback(async () => {
    try {
      const count = await fetchUnreadOfficialRadarCount();
      setRadarUnreadOfficialCount(count);
    } catch {
      // Silencioso para no bloquear la navegación si falla el conteo auxiliar
    }
  }, []);

  useEffect(() => {
    if (!auth.session) {
      setFsrsDueCount(0);
      setRadarUnreadOfficialCount(0);
      return;
    }
    void refreshDueCount();
    void refreshRadarUnreadCount();
  }, [auth.session, refreshDueCount, refreshRadarUnreadCount]);

  const handleSelectTab = useCallback((tab: AppTab) => {
    if (tab === 'tests') {
      setTestsMounted(true);
    } else if (tab === 'fsrs') {
      setFsrsMounted(true);
    } else if (tab === 'radar') {
      setRadarMounted(true);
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

  const handleAttackInTests = useCallback((target: FsrsAttackTestTarget) => {
    setTestsMounted(true);
    setAttackTrigger({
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

  const handleFsrsEnqueued = useCallback(() => {
    setFsrsRefreshNonce((n) => n + 1);
    void refreshDueCount();
  }, [refreshDueCount]);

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

  const formattedDueBadge = fsrsDueCount > 99 ? '99+' : String(fsrsDueCount);
  const formattedRadarBadge =
    radarUnreadOfficialCount > 99 ? '99+' : String(radarUnreadOfficialCount);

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
                const isActive = activeTab === item.id;
                const showFsrsBadge = item.id === 'fsrs' && fsrsDueCount > 0;
                const showRadarBadge =
                  item.id === 'radar' && radarUnreadOfficialCount > 0;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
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
                    {showFsrsBadge && (
                      <span
                        aria-label={`${fsrsDueCount} tarjetas pendientes`}
                        className="rounded-full bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-white tabular-nums"
                      >
                        {formattedDueBadge}
                      </span>
                    )}
                    {showRadarBadge && (
                      <span
                        aria-label={`${radarUnreadOfficialCount} alertas oficiales sin leer`}
                        className="rounded-full bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-white tabular-nums"
                      >
                        {formattedRadarBadge}
                      </span>
                    )}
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
              attackTrigger={attackTrigger}
              onOpenInTemario={handleOpenInTemario}
              onFsrsEnqueued={handleFsrsEnqueued}
            />
          </div>
        )}

        {fsrsMounted && (
          <div className={activeTab === 'fsrs' ? 'block' : 'hidden'}>
            <FsrsView
              isActive={activeTab === 'fsrs'}
              refreshNonce={fsrsRefreshNonce}
              onDueCountChange={setFsrsDueCount}
              onOpenInTemario={handleOpenInTemario}
              onAttackInTests={handleAttackInTests}
            />
          </div>
        )}

        {radarMounted && (
          <div className={activeTab === 'radar' ? 'block' : 'hidden'}>
            <RadarView
              isActive={activeTab === 'radar'}
              onUnreadOfficialCountChange={setRadarUnreadOfficialCount}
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
            const isActive = activeTab === item.id;
            const showFsrsBadge = item.id === 'fsrs' && fsrsDueCount > 0;
            const showRadarBadge =
              item.id === 'radar' && radarUnreadOfficialCount > 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                  isActive
                    ? 'text-accent dark:text-red-400'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {showFsrsBadge && (
                    <span
                      aria-label={`${fsrsDueCount} tarjetas pendientes`}
                      className="absolute -top-1.5 -right-3 min-w-4 rounded-full bg-accent px-1 py-0.5 text-center font-mono text-[9px] font-semibold leading-none text-white tabular-nums"
                    >
                      {formattedDueBadge}
                    </span>
                  )}
                  {showRadarBadge && (
                    <span
                      aria-label={`${radarUnreadOfficialCount} alertas oficiales sin leer`}
                      className="absolute -top-1.5 -right-3 min-w-4 rounded-full bg-accent px-1 py-0.5 text-center font-mono text-[9px] font-semibold leading-none text-white tabular-nums"
                    >
                      {formattedRadarBadge}
                    </span>
                  )}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
