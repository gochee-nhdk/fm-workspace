import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { NotFoundPage } from '@/components/ui/NotFoundPage';
import { UnifiedWorkspacePage } from '@/features/workspace/UnifiedWorkspacePage';

const SettingsPage = React.lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

export default function RoutesConfig() {
  return (
    <Routes>
      <Route path="/" element={<AppShell />}>
        {/* Main Workspace (All-in-One Sheet View) */}
        <Route index element={<UnifiedWorkspacePage />} />

        {/* Unified Settings & Data Hub (Lazy-loaded route chunk) */}
        <Route
          path="settings"
          element={
            <React.Suspense fallback={null}>
              <SettingsPage />
            </React.Suspense>
          }
        />

        {/* Backward-compatible redirects */}
        <Route path="links" element={<Navigate to="/?tab=links" replace />} />
        <Route path="accounts" element={<Navigate to="/?tab=accounts" replace />} />
        <Route path="stores" element={<Navigate to="/?tab=stores" replace />} />
        <Route path="data-manager" element={<Navigate to="/settings" replace />} />

        {/* 404 Fallback within AppShell */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
