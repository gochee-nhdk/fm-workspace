import { create } from 'zustand';

export type SyncStatus = 'idle' | 'saving' | 'synced' | 'offline' | 'conflict' | 'error';

interface SyncState {
  status: SyncStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  revision: number | null;
  setStatus: (status: SyncStatus, error?: string | null) => void;
  markSynced: (revision?: number | null) => void;
  setRevision: (revision: number | null) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  status: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
  lastSyncedAt: null,
  lastError: null,
  revision: null,
  setStatus: (status, error = null) => set({ status, lastError: error }),
  markSynced: (revision) =>
    set((prev) => ({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
      revision: typeof revision === 'number' ? revision : prev.revision,
    })),
  setRevision: (revision) => set({ revision }),
}));
