import { BrowserRouter } from 'react-router-dom';
import toast, { Toaster, resolveValue, useToasterStore } from 'react-hot-toast';
import { Suspense, useEffect, useRef, useState } from 'react';
import { SFCheckmarkCircleFill, SFExclamationmarkCircle, SFInfoCircle, SFArrowClockwise } from 'sf-symbols-lib';
import { Analytics } from '@vercel/analytics/react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import RoutesConfig from './routes';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { useNoteStore } from '@/stores/note-store';
import { reminderService } from '@/services/reminderService';
import { warmupBackend } from '@/lib/api';
import { startApiKeyHealthMonitor } from '@/services/apiKeyHealth';

/**
 * ThemeSync — listens to the store theme, resolves system/auto preference,
 * and syncs the `dark` class on <html> with a smooth Apple crossfade transition.
 * Also reacts to OS preference changes in real-time so theme auto-updates when
 * user changes system setting.
 */
function ThemeSync() {
  const theme = useUiStore((state) => state.theme);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    const applyTheme = () => {
      const resolved = resolveTheme(theme);
      const root = document.documentElement;
      const isCurrentlyDark = root.classList.contains('dark');
      const willBeDark = resolved === 'dark';

      // On initial mount, apply without triggering a transition jump
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        if (willBeDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
        return;
      }

      // Passive theme switch (e.g. system preference or auto-time change)
      if (isCurrentlyDark !== willBeDark) {
        if (!root.dataset.themeTransition) {
          root.classList.add('theme-transition');
          window.setTimeout(() => {
            root.classList.remove('theme-transition');
          }, 240);
        }
        if (willBeDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      }
    };

    applyTheme();

    if (theme === 'auto_time') {
      const interval = setInterval(applyTheme, 30_000);
      return () => clearInterval(interval);
    }

    if (theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
      return () => mq.removeEventListener('change', applyTheme);
    }
  }, [theme]);

  return null;
}

function WorkspaceDataBootstrap() {
  const loadNotes = useNoteStore((s) => s.loadNotes);

  useEffect(() => {
    // Load local IndexedDB notes immediately
    loadNotes().catch(() => {});

    // Wake up Render stateless proxy early (fire-and-forget)
    warmupBackend();

    // Start background reminder watcher & real-time API key health monitor
    const stopWatcher = reminderService.startMonitoring();
    const stopKeyMonitor = startApiKeyHealthMonitor();
    return () => {
      stopWatcher();
      stopKeyMonitor();
    };
  }, [loadNotes]);

  return null;
}

function LowPowerSync() {
  const lowPowerMode = useUiStore((state) => state.lowPowerMode);
  const lowPowerModeUserSet = useUiStore((state) => state.lowPowerModeUserSet);
  const syncAutoLowPowerMode = useUiStore((state) => state.syncAutoLowPowerMode);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-low-power', lowPowerMode ? 'true' : 'false');
  }, [lowPowerMode]);

  useEffect(() => {
    if (lowPowerModeUserSet || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => syncAutoLowPowerMode();
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [lowPowerModeUserSet, syncAutoLowPowerMode]);

  return null;
}

function ServiceWorkerUpdater() {
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      window.location.protocol !== 'https:'
    ) {
      return;
    }

    let refreshing = false;
    const handleControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const promptUpdate = (waitingWorker: ServiceWorker) => {
      toast(
        (t) => (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-3 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]"
          >
            <span className="font-medium">Đã có bản cập nhật mới cho FM Workspace.</span>
            <button
              type="button"
              onClick={() => {
                toast.dismiss(t.id);
                waitingWorker.postMessage({ type: 'SKIP_WAITING' });
              }}
              className="px-3 py-1 rounded-full text-[12px] font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] shrink-0 transition-colors cursor-pointer"
            >
              Tải lại
            </button>
          </div>
        ),
        { id: 'sw-update-available', duration: Infinity }
      );
    };

    let isDisposed = false;
    let activeReg: ServiceWorkerRegistration | null = null;
    let activeInstallingWorker: ServiceWorker | null = null;

    const handleStateChange = () => {
      if (
        !isDisposed &&
        activeInstallingWorker &&
        activeInstallingWorker.state === 'installed' &&
        navigator.serviceWorker.controller
      ) {
        promptUpdate(activeInstallingWorker);
      }
    };

    const handleUpdateFound = () => {
      if (isDisposed || !activeReg) return;
      if (activeInstallingWorker) {
        activeInstallingWorker.removeEventListener('statechange', handleStateChange);
      }
      const newWorker = activeReg.installing;
      if (!newWorker) return;
      activeInstallingWorker = newWorker;
      newWorker.addEventListener('statechange', handleStateChange);
    };

    const registerSw = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        if (isDisposed) return;
        activeReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          promptUpdate(reg.waiting);
        }
        reg.addEventListener('updatefound', handleUpdateFound);
      } catch {
        // Non-blocking SW registration
      }
    };

    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }

    return () => {
      isDisposed = true;
      if (activeReg) {
        activeReg.removeEventListener('updatefound', handleUpdateFound);
      }
      if (activeInstallingWorker) {
        activeInstallingWorker.removeEventListener('statechange', handleStateChange);
      }
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      window.removeEventListener('load', registerSw);
    };
  }, []);

  return null;
}

const MAX_VISIBLE_TOASTS = 3;

function WorkspaceToaster() {
  const [bounds, setBounds] = useState<{ left: number; right: number }>({ left: 16, right: 16 });
  const { toasts } = useToasterStore();

  // Prevent toast flooding: keep at most MAX_VISIBLE_TOASTS visible at once
  useEffect(() => {
    toasts
      .filter((t) => t.visible)
      .filter((_, idx) => idx >= MAX_VISIBLE_TOASTS)
      .forEach((t) => toast.dismiss(t.id));
  }, [toasts]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let observedMain: Element | null = null;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => updateBounds()) : null;

    const updateBounds = () => {
      const mainEl = document.querySelector('main');
      if (ro && mainEl !== observedMain) {
        if (observedMain) ro.unobserve(observedMain);
        if (mainEl) ro.observe(mainEl);
        observedMain = mainEl;
      }
      if (mainEl) {
        const rect = mainEl.getBoundingClientRect();
        if (rect.width > 0 && rect.width < window.innerWidth) {
          const nextLeft = Math.max(16, Math.round(rect.left) + 16);
          const nextRight = Math.max(16, Math.round(window.innerWidth - rect.right) + 16);
          setBounds((prev) =>
            prev.left === nextLeft && prev.right === nextRight
              ? prev
              : { left: nextLeft, right: nextRight }
          );
          return;
        }
      }
      setBounds((prev) => (prev.left === 16 && prev.right === 16 ? prev : { left: 16, right: 16 }));
    };

    updateBounds();
    const raf = requestAnimationFrame(updateBounds);
    let pendingMutationRaf: number | null = null;
    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            // Fast path: skip full-document querySelector while <main> is still mounted & observed
            if (observedMain && observedMain.isConnected) return;
            if (pendingMutationRaf !== null) return;
            pendingMutationRaf = requestAnimationFrame(() => {
              pendingMutationRaf = null;
              if (document.querySelector('main') !== observedMain) {
                updateBounds();
              }
            });
          })
        : null;
    mo?.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', updateBounds);

    return () => {
      cancelAnimationFrame(raf);
      if (pendingMutationRaf !== null) cancelAnimationFrame(pendingMutationRaf);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', updateBounds);
    };
  }, []);

  return (
    <Toaster
      position="top-center"
      gutter={8}
      containerClassName="apple-toaster-container"
      containerStyle={{
        top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
        left: `${bounds.left}px`,
        right: `${bounds.right}px`,
        zIndex: 99999,
      }}
      toastOptions={{
        duration: 2500,
      }}
    >
      {(t) => {
        const isSuccess = t.type === 'success';
        const isError = t.type === 'error';
        const isLoading = t.type === 'loading';
        const resolvedMsg = resolveValue(t.message, t);
        const isCustomReactNode = typeof resolvedMsg !== 'string' && typeof resolvedMsg !== 'number';

        return (
          <div
            onClick={() => toast.dismiss(t.id)}
            className={`liquid-glass-macos27-toast ${isCustomReactNode ? 'toast-rich' : ''} group cursor-pointer select-none ${
              t.visible ? 'apple-toast-enter' : 'apple-toast-exit pointer-events-none'
            }`}
          >
            {/* Refractive dynamic shimmer sweep across glass surface */}
            <div className="apple-toast-shimmer" />

            {isCustomReactNode ? (
              // Custom Rich Notification (e.g. reminder alerts with actions)
              <div className="z-10 w-full min-w-0">{resolvedMsg}</div>
            ) : (
              // Standard Apple HUD Toast with Refractive Lens Glyph
              <>
                <div
                  className={`shrink-0 flex items-center justify-center w-6 h-6 rounded-full border transition-transform duration-200 group-hover:scale-110 ${
                    isSuccess
                      ? 'bg-gradient-to-b from-[#34c759] to-[#248a3d] text-white border-white/60 shadow-[0_2px_8px_rgba(52,199,89,0.45)]'
                      : isError
                      ? 'bg-gradient-to-b from-[#ff3b30] to-[#c71e14] text-white border-white/60 shadow-[0_2px_8px_rgba(255,59,48,0.45)]'
                      : isLoading
                      ? 'bg-gradient-to-b from-[#007aff] to-[#005bb5] text-white border-white/60 shadow-[0_2px_8px_rgba(0,122,255,0.45)]'
                      : 'bg-gradient-to-b from-[#0071e3] to-[#005bb5] text-white border-white/60 shadow-[0_2px_8px_rgba(0,113,227,0.45)]'
                  }`}
                >
                  {isSuccess && <SFCheckmarkCircleFill size={15} />}
                  {isError && <SFExclamationmarkCircle size={15} />}
                  {isLoading && <SFArrowClockwise size={15} className="animate-spin" />}
                  {!isSuccess && !isError && !isLoading && <SFInfoCircle size={15} />}
                </div>

                {/* Apple Typography Message Label - Balanced Wrap & Optical Alignment */}
                <span className="text-[13px] leading-snug font-medium text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight z-10 break-words whitespace-normal max-w-[380px]">
                  {resolvedMsg}
                </span>
              </>
            )}
          </div>
        );
      }}
    </Toaster>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeSync />
      <LowPowerSync />
      <WorkspaceDataBootstrap />
      <ServiceWorkerUpdater />
      <ErrorBoundary>
        <Suspense fallback={null}>
          <RoutesConfig />
        </Suspense>
      </ErrorBoundary>
      {import.meta.env.VITE_ENABLE_VERCEL_ANALYTICS === 'true' && <Analytics />}
      <WorkspaceToaster />
    </BrowserRouter>
  );
}
