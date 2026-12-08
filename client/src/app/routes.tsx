import React, { Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ErrorBoundary, PageLoading } from '@/components/ui';
import { UnifiedWorkspacePage } from '@/features/workspace/UnifiedWorkspacePage';

const SettingsPage = React.lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const NotFoundPage = React.lazy(() =>
  import('@/components/ui/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);

export default function RoutesConfig() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<AppShell />}>
          {/* Main Workspace (All-in-One Sheet View) */}
          <Route index element={<UnifiedWorkspacePage />} />

          {/* Unified Settings & Data Hub (Lazy-loaded) */}
          <Route
            path="settings"
            element={
              <Suspense fallback={<PageLoading />}>
                <SettingsPage />
              </Suspense>
            }
          />

          {/* Backward-compatible redirects */}
          <Route path="links" element={<Navigate to="/?tab=links" replace />} />
          <Route path="accounts" element={<Navigate to="/?tab=accounts" replace />} />
          <Route path="stores" element={<Navigate to="/?tab=stores" replace />} />
          <Route path="data-manager" element={<Navigate to="/settings" replace />} />

          {/* 404 Fallback within AppShell */}
          <Route
            path="*"
            element={
              <Suspense fallback={<PageLoading />}>
                <NotFoundPage />
              </Suspense>
            }
          />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}