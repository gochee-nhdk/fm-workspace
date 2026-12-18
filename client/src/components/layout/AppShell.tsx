import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  SFSquareGrid2x2,
  SFGearshapeFill,
  SFMagnifyingglass,
  SFLine3Horizontal,
  SFTablecells,
  SFArrowDownDocument,
  SFMoonFill,
  SFSunMaxFill,
  SFSidebarLeft,
  SFSquareAndPencil,
} from '@/components/ui/AppleIcon';
import { SFLock } from 'sf-symbols-lib';
import { QuickNoteFloatingButton } from '@/components/notes/QuickNoteFloatingButton';

const CommandPalette = React.lazy(() =>
  import('@/components/ui/command-palette').then((m) => ({ default: m.CommandPalette }))
);
const ExcelImportModal = React.lazy(() =>
  import('@/components/excel/ExcelImportModal').then((m) => ({ default: m.ExcelImportModal }))
);
const QuickNoteWindow = React.lazy(() =>
  import('@/components/notes/QuickNoteWindow').then((m) => ({ default: m.QuickNoteWindow }))
);
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { useNoteStore } from '@/stores/note-store';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { useSecurityStore } from '@/stores/security-store';
import { LocalLockScreen } from '@/components/security/LocalLockScreen';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { cn } from '@/lib/utils';
import { dataService } from '@/services/dataService';
import {
  getBackupHealthStatus,
  BACKUP_RECORDED_EVENT,
  type BackupHealthStatus,
} from '@/services/backupHealth';

const navItems = [
  { to: '/', label: 'Bàn làm việc chính', icon: <SFSquareGrid2x2 size={16} /> },
  { to: '/settings', label: 'Cài đặt & Dữ liệu', icon: <SFGearshapeFill size={16} /> },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Bàn làm việc',
  '/settings': 'Cài đặt & Dữ liệu',
};

export const AppShell: React.FC = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { shouldRender: shouldRenderMobileMenu, isExiting: isMobileMenuClosing } = useAnimatedPresence(
    mobileMenuOpen,
    motionTokens.duration.exit
  );

  useEffect(() => {
    if (!shouldRenderMobileMenu) return;
    return acquireBodyScrollLock();
  }, [shouldRenderMobileMenu]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [hasOpenedCommandPalette, setHasOpenedCommandPalette] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [hasOpenedImportModal, setHasOpenedImportModal] = useState(false);

  useEffect(() => {
    if (commandPaletteOpen && !hasOpenedCommandPalette) {
      setHasOpenedCommandPalette(true);
    }
  }, [commandPaletteOpen, hasOpenedCommandPalette]);

  useEffect(() => {
    if (importModalOpen && !hasOpenedImportModal) {
      setHasOpenedImportModal(true);
    }
  }, [importModalOpen, hasOpenedImportModal]);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fm_sidebar_collapsed');
      if (saved !== null) return saved === 'true';
    } catch {
      // Ignore storage access errors in restricted/private browser contexts
    }
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1024) {
      return true;
    }
    return false;
  });

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fm_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  const theme = useUiStore((state) => state.theme);
  const lowPowerMode = useUiStore((state) => state.lowPowerMode);

  const toggleNote = useNoteStore((state) => state.toggleNote);
  // Count only text notes (excluding To-do checklists) to stay 100% consistent with QuickNoteFloatingButton badge
  const notesCount = useNoteStore((state) =>
    state.notes.reduce((acc, n) => (n.noteType !== 'checklist' ? acc + 1 : acc), 0)
  );

  const isLockEnabled = useSecurityStore((state) => state.isLockEnabled);
  const isLocked = useSecurityStore((state) => state.isLocked);
  const lockNow = useSecurityStore((state) => state.lockNow);
  const recordActivity = useSecurityStore((state) => state.recordActivity);
  const checkAutoLock = useSecurityStore((state) => state.checkAutoLock);

  const [backupHealth, setBackupHealth] = useState<BackupHealthStatus>(() =>
    getBackupHealthStatus(false)
  );

  const refreshBackupHealth = useCallback(async () => {
    try {
      const [linksList, accountsList, storesList] = await Promise.all([
        dataService.getLinks(),
        dataService.getAccounts(),
        dataService.getStores(),
      ]);
      const hasData =
        linksList.length + accountsList.length + storesList.length + notesCount > 0;
      setBackupHealth(getBackupHealthStatus(hasData));
    } catch {
      // Ignore transient IndexedDB read errors
    }
  }, [notesCount]);

  useEffect(() => {
    refreshBackupHealth();
    const onRefresh = () => {
      void refreshBackupHealth();
    };
    window.addEventListener('fm:workspace-refresh', onRefresh);
    window.addEventListener(BACKUP_RECORDED_EVENT, onRefresh);
    return () => {
      window.removeEventListener('fm:workspace-refresh', onRefresh);
      window.removeEventListener(BACKUP_RECORDED_EVENT, onRefresh);
    };
  }, [refreshBackupHealth]);

  const location = useLocation();
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement>(null);
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const handleScroll = () => {
      const scrolled = el.scrollTop > 12;
      setIsScrolled((prev) => (prev !== scrolled ? scrolled : prev));
    };
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, []);

  // Security: Activity monitor for auto-lock (throttled to save CPU & battery)
  useEffect(() => {
    let lastHandled = 0;
    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastHandled > 30_000) {
        lastHandled = now;
        recordActivity();
      }
    };
    window.addEventListener('mousemove', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('click', handleUserActivity, { passive: true });

    const interval = setInterval(() => {
      checkAutoLock();
    }, 15000); // Check auto-lock every 15s

    return () => {
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('click', handleUserActivity);
      clearInterval(interval);
    };
  }, [recordActivity, checkAutoLock]);

  const activeTabKey = location.pathname.startsWith('/settings')
    ? '/settings'
    : '/';
  const sidebarTrackRef = useRef<HTMLDivElement>(null);
  const sidebarPillRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(sidebarTrackRef, sidebarPillRef, activeTabKey, {
    stiffness: 640,
    damping: 38,
    mass: 0.40,
    allowDeformation: true,
    orientation: 'vertical',
  });

  const handleCloseMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  // ✅ Synchronize CSS variable --sidebar-width for exact visual centering of toasts & modals
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--sidebar-width',
      isSidebarCollapsed ? '72px' : '268px'
    );
  }, [isSidebarCollapsed]);

  // Scroll to top on route change
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [location.pathname]);

  // ✅ Global Ctrl+K / ⌘K, Ctrl+\, and Alt+N / Ctrl+J listeners
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      }
      // Alt + N (⌥N) or Ctrl + J (⌘J) for Quick Notes
      if ((e.altKey && e.key.toLowerCase() === 'n') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j')) {
        e.preventDefault();
        toggleNote();
      }
      if (e.key === 'Escape' && mobileMenuOpen) {
        handleCloseMobileMenu();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleNote, toggleSidebar, mobileMenuOpen, handleCloseMobileMenu]);

  // ✅ Listen for fm:open-import event dispatched from any child page
  useEffect(() => {
    const handleOpenImport = () => setImportModalOpen(true);
    window.addEventListener('fm:open-import', handleOpenImport);
    return () => window.removeEventListener('fm:open-import', handleOpenImport);
  }, []);


  // Logo click: scroll to top on '/' or navigate home via React Router
  const handleLogoClick = useCallback(
    (e?: React.MouseEvent) => {
      e?.preventDefault();
      if (location.pathname === '/') {
        mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        navigate('/');
      }
    },
    [location.pathname, navigate]
  );

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'FM Workspace';

  // Security: While locked, do NOT render workspace DOM, notes, or tables behind the lock screen
  if (isLocked) {
    return (
      <div className="h-screen w-full bg-[#f8f9fc] dark:bg-[#070709] relative overflow-hidden select-none">
        {!lowPowerMode && <div className="ambient-canvas-mesh" />}
        <LocalLockScreen />
      </div>
    );
  }

  return (
    <div className="h-screen w-full bg-[#f8f9fc] dark:bg-[#070709] flex flex-col md:flex-row text-[#1d1d1f] dark:text-[#f5f5f7] font-sans antialiased relative overflow-hidden select-none">
      {/* ─────────────────── Zero-GPU Ambient Canvas Mesh (hidden in Low-Power Mode) ─────────────────── */}
      {!lowPowerMode && <div className="ambient-canvas-mesh" />}

      {/* ─────────────────── visionOS Desktop Sidebar (Image 2) ─────────────────── */}
      <aside
        className={`hidden md:flex flex-col ${
          isSidebarCollapsed ? 'w-[72px]' : 'w-[268px]'
        } vision-glass-sidebar shrink-0 h-full select-none z-30 transition-[width] duration-sidebar ease-motion-spring relative overflow-hidden`}
      >

        {/* Workspace Brand Header */}
        <div
          className={`border-b border-black/[0.06] dark:border-white/10 flex items-center ${
            isSidebarCollapsed
              ? 'py-3 px-2 flex-col gap-2.5 justify-center'
              : 'h-[68px] px-3.5 justify-between gap-2.5'
          }`}
        >
          <button
            type="button"
            onClick={handleLogoClick}
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center' : 'gap-2.5 text-left min-w-0 flex-1'
            } group cursor-pointer outline-none focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 border-none select-none [-webkit-tap-highlight-color:transparent]`}
            title="Về trang chủ"
          >
            {/* Apple-grade crisp circular 3D glass logo (44px) */}
            <div className="w-11 h-11 rounded-full overflow-hidden bg-[#FAC426] flex items-center justify-center shadow-[0_4px_14px_rgba(250,196,38,0.38),0_1px_3px_rgba(0,0,0,0.06)] border-2 border-white dark:border-white/20 shrink-0 group-hover:scale-105 group-active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200">
              <img src="/logo.png" alt="Farmers Market" className="w-full h-full object-cover rounded-full pointer-events-none" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans">
                <span className="font-extrabold text-[14px] leading-tight tracking-tight text-[#1d1d1f] dark:text-white whitespace-nowrap group-hover:text-[#9A7200] group-active:text-[#7A5900] dark:group-hover:text-[#FAC426] transition-colors duration-150">
                  FARMERS MARKET
                </span>
                <span className="text-[9.5px] leading-tight font-bold text-[#0066cc] dark:text-[#2997ff] group-hover:text-[#9A7200] group-active:text-[#7A5900] dark:group-hover:text-[#FAC426] transition-colors duration-150 tracking-wider uppercase mt-1 whitespace-nowrap">
                  FM WORKSPACE
                </span>
              </div>
            )}
          </button>

          {/* Apple Sidebar Toggle Toolbar Button */}
          <button
            type="button"
            onClick={toggleSidebar}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-[#555558] dark:text-[#a1a1a6] hover:text-[#0088FF] dark:hover:text-[#0091FF] hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer outline-none shrink-0"
            title={isSidebarCollapsed ? 'Mở rộng thanh bên (Ctrl+\\)' : 'Thu gọn thanh bên (Ctrl+\\)'}
            aria-label={isSidebarCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          >
            <SFSidebarLeft size={16} className={`transition-transform duration-180 ease-spring ${isSidebarCollapsed ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {/* Navigation Items - Native macOS Sidebar Styling with fluid sliding active indicator */}
        <nav className="p-3 space-y-2 flex-1 overflow-y-auto select-none">
          {!isSidebarCollapsed && (
            <div className="px-3.5 py-1 text-[11px] font-bold uppercase tracking-tight text-[#1d1d1f] dark:text-white">
              Không gian làm việc
            </div>
          )}

          {/* Dedicated Tab Track Container with Apple Spring Sliding Pill */}
          <div ref={sidebarTrackRef} className="relative flex flex-col gap-1.5">
            {/* Fluid Apple Spring Sliding Indicator for Sidebar Tabs */}
            <div
              ref={sidebarPillRef}
              data-layout-id="active-sidebar-pill"
              aria-hidden="true"
              className={`absolute top-0 inset-x-0 mx-auto fm-primary-pill-surface rounded-full pointer-events-none z-0 ${
                isSidebarCollapsed ? 'w-10' : 'w-full'
              }`}
              style={{ opacity: 0 }}
            />

            {navItems.map((item) => {
              const showBackupAlert = item.to === '/settings' && backupHealth.isOverdue;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  data-tab-id={item.to}
                  title={
                    showBackupAlert
                      ? `${item.label} — ${backupHealth.label}`
                      : isSidebarCollapsed
                      ? item.label
                      : undefined
                  }
                  className={({ isActive }) =>
                    `relative z-10 flex items-center ${
                      isSidebarCollapsed ? 'justify-center w-10 h-10 aspect-square shrink-0 mx-auto px-0' : 'gap-3 px-3.5 h-10'
                    } rounded-full text-[13px] transition-colors duration-120 active:scale-[0.98] select-none ${
                      isActive
                        ? 'text-white font-semibold'
                        : 'text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] font-medium'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className={`p-1 rounded-lg transition-colors shrink-0 ${
                          isActive ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[#76767b] dark:text-[#8e8e93]'
                        }`}
                      >
                        {item.icon}
                      </span>
                      {showBackupAlert && isSidebarCollapsed && (
                        <span
                          className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full pointer-events-none ${
                            isActive
                              ? 'bg-amber-300 ring-[1.5px] ring-white/50'
                              : 'bg-amber-500 ring-[1.5px] ring-white/95 dark:ring-[#1c1c22]'
                          }`}
                          aria-label={backupHealth.label}
                        />
                      )}
                      {!isSidebarCollapsed && (
                        <>
                          <span className={`truncate whitespace-nowrap flex-1 ${isActive ? 'text-white font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]' : ''}`}>
                            {item.label}
                          </span>
                          {showBackupAlert && (
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isActive
                                  ? 'bg-amber-300 ring-2 ring-white/40'
                                  : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.55)]'
                              } ${!lowPowerMode ? 'animate-pulse' : ''}`}
                              title={backupHealth.label}
                              aria-label={backupHealth.label}
                            />
                          )}
                        </>
                      )}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        </nav>

        {/* Sidebar Bottom Controls */}
        <div className="p-3 border-t border-black/[0.06] dark:border-white/10 shrink-0 bg-white/45 dark:bg-[#1E1E1E]/45">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            title={isSidebarCollapsed ? 'Import / Export Excel' : undefined}
            className={`flex items-center ${
              isSidebarCollapsed ? 'justify-center w-11 h-11 aspect-square shrink-0 mx-auto px-0' : 'w-full gap-3 px-4 py-2.5'
            } rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white/80 dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring active:scale-[0.97] touch-manipulation cursor-pointer`}
          >
            <SFTablecells size={16} className="shrink-0 text-[#0088FF] dark:text-[#0091FF]" />
            {!isSidebarCollapsed && <span>Import / Export Excel</span>}
          </button>
        </div>
      </aside>

      {/* ─────────────────── Main Content Canvas ─────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative z-10 bg-[#f8f9fc] dark:bg-[#121216]">
        {/* Topbar: Hardware-Accelerated Translucent Liquid Glass Bar with Safe-Area Awareness */}
        <header
          className={cn(
            "min-h-[calc(3.75rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)] shrink-0 px-3 sm:px-6 border-b flex items-center justify-between z-20 transition-[background-color,border-color,box-shadow] duration-200 ease-out",
            isScrolled
              ? "bg-white/88 dark:bg-[#16161c]/88 backdrop-blur-xl border-black/[0.08] dark:border-white/10 shadow-[0_4px_20px_-2px_rgba(0,0,0,0.06),inset_0_-0.5px_0_rgba(255,255,255,0.1)] dark:shadow-[0_4px_20px_-2px_rgba(0,0,0,0.35),inset_0_-0.5px_0_rgba(255,255,255,0.05)]"
              : "bg-white/65 dark:bg-[#16161c]/65 backdrop-blur-lg border-black/[0.04] dark:border-white/[0.06]"
          )}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            {/* Mobile Menu Button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              title="Mở menu"
              aria-label="Mở menu điều hướng"
            >
              <SFLine3Horizontal size={20} />
            </button>

            {/* Mobile Circular Logo */}
            <button
              type="button"
              onClick={handleLogoClick}
              className="md:hidden w-8 h-8 rounded-full overflow-hidden bg-[#FAC426] flex items-center justify-center shadow-xs border border-white/80 dark:border-white/20 shrink-0 active:scale-95 transition-transform cursor-pointer focus:outline-none"
              title="Về trang chủ"
            >
              <img src="/logo.png" alt="Farmers Market" className="w-full h-full object-cover rounded-full" />
            </button>

            <div className="flex items-center gap-2 font-sans truncate min-w-0">
              <h2 className="text-[14px] sm:text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight truncate">
                {pageTitle}
              </h2>
            </div>
          </div>

          {/* Right Floating Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global Search Capsule (Spotlight pill - Icon on mobile, capsule on desktop) */}
            <button
              onClick={() => setCommandPaletteOpen(true)}
              className="liquid-lens-pill group relative flex items-center justify-center sm:justify-start gap-2.5 w-9 h-9 sm:w-44 md:w-52 lg:w-64 sm:h-9 sm:pl-3 sm:pr-2.5 text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white text-[13px] active:scale-[0.98] cursor-pointer"
              aria-label="Tìm kiếm nhanh (Ctrl+K)"
              title="Tìm kiếm nhanh (Ctrl+K)"
            >
              <div className="w-5 h-5 rounded-full bg-[#0088FF]/15 dark:bg-[#0091FF]/20 flex items-center justify-center text-[#0088FF] dark:text-[#0091FF] group-hover:scale-110 transition-transform shrink-0">
                <SFMagnifyingglass size={13} />
              </div>
              <span className="hidden sm:inline-block flex-1 text-left truncate font-normal text-[12.5px] opacity-90 group-hover:opacity-100">
                Tìm nhanh link, CH...
              </span>
              <kbd className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-md bg-white/80 dark:bg-white/10 border border-black/10 dark:border-white/10 text-[#76767b] dark:text-[#a1a1a6] shadow-2xs group-hover:border-[#0088FF]/30 transition-colors">
                Ctrl + K
              </kbd>
            </button>

            {/* Quick Import Button */}
            {location.pathname !== '/' && (
              <Button
                variant="liquiGlass"
                size="sm"
                onClick={() => setImportModalOpen(true)}
                className="hidden sm:inline-flex"
                icon={<SFArrowDownDocument size={14} className="text-emerald-600 dark:text-emerald-400" />}
                title="Nhập file Excel vào hệ thống"
              >
                Nhập
              </Button>
            )}

            {/* Local Privacy Lock Button (When PIN lock enabled) */}
            {isLockEnabled && (
              <button
                onClick={() => lockNow()}
                className="liquid-lens-circle w-9 h-9 sm:w-10 sm:h-10 group cursor-pointer"
                title="Khóa bảo vệ màn hình ngay"
                aria-label="Khóa màn hình làm việc"
              >
                <SFLock size={15} className="text-[#0071e3] dark:text-[#2997ff] group-hover:scale-110 transition-transform duration-200" />
              </button>
            )}

            {/* Quick Note Button — Hiển thị đồng nhất trên cả Desktop và Mobile */}
            <button
              onClick={() => toggleNote()}
              className="liquid-lens-circle w-9 h-9 sm:w-10 sm:h-10 group relative"
              title="Notes (Alt + N hoặc Ctrl + J)"
              aria-label="Mở hoặc đóng Notes"
            >
              <SFSquareAndPencil size={16} className="text-amber-500 dark:text-amber-400 group-hover:scale-110 transition-transform duration-200" />
              {notesCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 text-[9.5px] font-bold bg-amber-500 text-white rounded-full flex items-center justify-center shadow-xs border border-white dark:border-zinc-900 pointer-events-none">
                  {notesCount}
                </span>
              )}
            </button>

            {/* Theme Toggle — 3D Liquid Lens Circle Button with Expanding Circular Iris Transition */}
            <button
              data-theme-toggle="true"
              onClick={(e) => toggleThemeWithIris(undefined, e)}
              className="liquid-lens-circle w-9 h-9 sm:w-10 sm:h-10 group cursor-pointer"
              title={
                resolveTheme(theme) === 'dark'
                  ? 'Chế độ Tối — Nhấp để đổi sang Sáng'
                  : 'Chế độ Sáng — Nhấp để đổi sang Tối'
              }
              aria-label="Chuyển chế độ giao diện Sáng / Tối"
              aria-pressed={resolveTheme(theme) === 'dark'}
            >
              {resolveTheme(theme) === 'dark' ? (
                <SFSunMaxFill size={16} className="text-amber-400 filter drop-shadow-[0_0_8px_rgba(251,191,36,0.7)] group-hover:rotate-45 transition-transform duration-300" />
              ) : (
                <SFMoonFill size={16} className="text-[#0066cc] filter drop-shadow-[0_0_8px_rgba(0,102,204,0.5)] group-hover:-rotate-12 transition-transform duration-300" />
              )}
            </button>
          </div>
        </header>

        {/* Page Content Viewport */}
        <main ref={mainRef} className="flex-1 p-4 sm:p-5 lg:p-6 pb-24 sm:pb-24 lg:pb-24 overflow-y-auto overflow-x-hidden scroll-smooth">
          <div key={location.pathname} className="page-glide-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* ─────────────────── visionOS Mobile Drawer Menu (100% Desktop Parity & Spring Physics) ─────────────────── */}
      {shouldRenderMobileMenu &&
        createPortal(
          <div role="dialog" aria-modal="true" aria-label="Menu điều hướng" className="fixed inset-0 z-[9980] md:hidden">
            <div
              className={cn(
                "fixed inset-0 bg-black/50 backdrop-blur-md will-change-[opacity] [transform:translateZ(0)]",
                isMobileMenuClosing ? "liquid-backdrop-exit pointer-events-none" : "liquid-backdrop-enter pointer-events-auto"
              )}
              onClick={handleCloseMobileMenu}
            />
            <div
              className={cn(
                "fixed inset-y-0 left-0 w-[285px] max-w-[85vw] pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] bg-white/96 dark:bg-[#16161c]/96 shadow-2xl flex flex-col z-10 border-r border-black/[0.08] dark:border-white/10 select-none will-change-[transform] [transform:translateZ(0)]",
                isMobileMenuClosing ? "apple-drawer-exit pointer-events-none" : "apple-drawer-enter pointer-events-auto"
              )}
            >
              {/* Workspace Brand Header - Exact 1:1 Desktop Match */}
              <div className="h-[68px] px-3.5 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    handleCloseMobileMenu();
                    handleLogoClick(e);
                  }}
                  className="flex items-center gap-2.5 text-left min-w-0 flex-1 group cursor-pointer outline-none select-none [-webkit-tap-highlight-color:transparent]"
                  title="Về trang chủ"
                >
                  <div className="w-11 h-11 rounded-full overflow-hidden bg-[#FAC426] flex items-center justify-center shadow-[0_4px_14px_rgba(250,196,38,0.38),0_1px_3px_rgba(0,0,0,0.06)] border-2 border-white dark:border-white/20 shrink-0 group-hover:scale-105 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200">
                    <img src="/logo.png" alt="Farmers Market" className="w-full h-full object-cover rounded-full pointer-events-none" />
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col justify-center select-none font-sans">
                    <span className="font-extrabold text-[14px] leading-tight tracking-tight text-[#1d1d1f] dark:text-white whitespace-nowrap group-hover:text-[#9A7200] dark:group-hover:text-[#FAC426] transition-colors duration-150">
                      FARMERS MARKET
                    </span>
                    <span className="text-[9.5px] leading-tight font-bold text-[#0066cc] dark:text-[#2997ff] group-hover:text-[#9A7200] dark:group-hover:text-[#FAC426] transition-colors duration-150 tracking-wider uppercase mt-1 whitespace-nowrap">
                      FM WORKSPACE
                    </span>
                  </div>
                </button>
                <CloseButton
                  onClick={handleCloseMobileMenu}
                  size="md"
                  label="Đóng menu"
                  title="Đóng menu"
                />
              </div>

              {/* Navigation Items - Exact 1:1 Desktop macOS Sidebar with Apple Spring Sliding Pill */}
              <nav className="p-3 space-y-2 flex-1 overflow-y-auto select-none scrollbar-none">
                <div className="px-3.5 py-1 text-[11px] font-bold uppercase tracking-tight text-[#1d1d1f] dark:text-white">
                  Không gian làm việc
                </div>

                <div className="flex flex-col gap-1.5">
                  {navItems.map((item) => {
                    const showBackupAlert = item.to === '/settings' && backupHealth.isOverdue;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/'}
                        data-tab-id={item.to}
                        onClick={handleCloseMobileMenu}
                        title={showBackupAlert ? `${item.label} — ${backupHealth.label}` : undefined}
                        className={({ isActive }) =>
                          `relative flex items-center gap-3 px-3.5 h-11 rounded-full text-[13.5px] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.98] select-none ${
                            isActive
                              ? 'fm-primary-pill-surface text-white font-semibold shadow-[0_4px_16px_rgba(0,136,255,0.35)]'
                              : 'text-[#555558] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] font-medium'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <span
                              className={`p-1 rounded-lg transition-colors shrink-0 ${
                                isActive ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[#76767b] dark:text-[#8e8e93]'
                              }`}
                            >
                              {item.icon}
                            </span>
                            <span className={`truncate whitespace-nowrap flex-1 ${isActive ? 'text-white font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]' : ''}`}>
                              {item.label}
                            </span>
                            {showBackupAlert && (
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isActive
                                    ? 'bg-amber-300 ring-2 ring-white/40'
                                    : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.55)]'
                                } ${!lowPowerMode ? 'animate-pulse' : ''}`}
                                aria-label={backupHealth.label}
                              />
                            )}
                          </>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              </nav>

              {/* Sidebar Bottom Controls - Exact 1:1 Desktop Match */}
              <div className="p-3 border-t border-black/[0.06] dark:border-white/10 shrink-0 bg-white/45 dark:bg-[#1E1E1E]/45">
                <button
                  type="button"
                  onClick={() => {
                    handleCloseMobileMenu();
                    setImportModalOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-[13px] font-medium text-[#0088FF] dark:text-[#0091FF] liquid-lens-pill hover:!bg-white/80 dark:hover:!bg-white/[0.14] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring active:scale-[0.97] touch-manipulation cursor-pointer"
                >
                  <SFTablecells size={16} className="shrink-0 text-[#0088FF] dark:text-[#0091FF]" />
                  <span>Import / Export Excel</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Global Command Palette (Lazy-loaded on first open, kept mounted so close animation completes) */}
      {hasOpenedCommandPalette && (
        <React.Suspense fallback={null}>
          <CommandPalette
            isOpen={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            onOpenImportModal={() => setImportModalOpen(true)}
          />
        </React.Suspense>
      )}

      {/* Excel Import Modal (Lazy-loaded on first open, kept mounted so close animation completes) */}
      {hasOpenedImportModal && (
        <React.Suspense fallback={null}>
          <ExcelImportModal
            isOpen={importModalOpen}
            onClose={() => setImportModalOpen(false)}
            onSuccess={() => {
              setImportModalOpen(false);
              window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
            }}
          />
        </React.Suspense>
      )}

      {/* Quick Note Floating Capsule & Interactive Window (120fps Lazy-loaded) */}
      <ErrorBoundary compact fallbackTitle="Cửa sổ Ghi chú nhanh gặp sự cố">
        <React.Suspense fallback={null}>
          <QuickNoteWindow />
        </React.Suspense>
      </ErrorBoundary>
      <QuickNoteFloatingButton />

      {/* Local Privacy Screen Shield */}
      <LocalLockScreen />
    </div>
  );
};
