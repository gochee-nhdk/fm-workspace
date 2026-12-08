import React, { Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ErrorBoundary } from '@/components/ui';
import { NotFoundPage } from '@/components/ui/NotFoundPage';

const OverviewPage = React.lazy(() =>
  import('@/features/overview/OverviewPage').then((m) => ({ default: m.OverviewPage }))
);
const UnifiedWorkspacePage = React.lazy(() =>
  import('@/features/workspace/UnifiedWorkspacePage').then((m) => ({ default: m.UnifiedWorkspacePage }))
);
const NotesPage = React.lazy(() =>
  import('@/features/notes/NotesPage').then((m) => ({ default: m.NotesPage }))
);
const SettingsPage = React.lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const RouteFallback: React.FC = () => (
  <div className="w-full py-16 flex items-center justify-center">
    <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-surface border border-hairline text-[13px] text-ink-secondary shadow-2xs">
      <span className="w-3.5 h-3.5 rounded-full border-2 border-[#0071e3] border-t-transparent animate-spin" />
      <span>Đang tải giao diện...</span>
    </div>
  </div>
);

export default function RoutesConfig() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<AppShell />}>
            {/* Default Overview Dashboard */}
            <Route index element={<OverviewPage />} />

            {/* Main Workspace (All-in-One Sheet View) */}
            <Route path="workspace" element={<UnifiedWorkspacePage />} />

            {/* Full-Page Notes & Checklists */}
            <Route path="notes" element={<NotesPage />} />

            {/* Unified Settings & Data Hub */}
            <Route path="settings" element={<SettingsPage />} />

            {/* Backward-compatible redirects */}
            <Route path="links" element={<Navigate to="/workspace?tab=links" replace />} />
            <Route path="accounts" element={<Navigate to="/workspace?tab=accounts" replace />} />
            <Route path="stores" element={<Navigate to="/workspace?tab=stores" replace />} />
            <Route path="data-manager" element={<Navigate to="/settings?tab=backup" replace />} />

            {/* 404 Fallback within AppShell */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
