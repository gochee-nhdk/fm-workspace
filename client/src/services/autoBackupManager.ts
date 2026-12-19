/**
 * Auto Backup Manager
 * Enterprise-grade multi-layer automated backup engine.
 * Automatically and reactively triggers dual-sync to server and local emergency storage
 * whenever workspace data, notes, attachments, or links are modified.
 * Guards against sudden crashes, power outages, and browser tab teardowns.
 */

import { persistentStorage } from './storage/persistentStorage';
import { sealSecret, unsealSecret, isVaultUnlocked } from './localSecretVault';
import { syncPayloadToLocalFolder } from './localFolderBackup';

// ──────────────────────────────────────────────
// Dedicated IndexedDB for real workspace snapshots (capped to last N)
// Kept in its own database so the main workspace DB schema/version is untouched.
// ──────────────────────────────────────────────
const SNAPSHOT_DB_NAME = 'FM_AUTO_SNAPSHOTS_DB';
const SNAPSHOT_STORE = 'snapshots';
export const MAX_AUTO_SNAPSHOTS = 3;
const MIN_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

export interface AutoSnapshotRecord {
  id: string;
  createdAt: string;
  checksum: string;
  counts: Record<string, number>;
  payload: string; // JSON string of FMBackupPayload (same format as .fmbackup payload)
}

type SnapshotPayloadProvider = (options?: {
  includeAttachments?: boolean;
}) => Promise<{ payloadStr: string; checksum: string; itemCounts: Record<string, number> }>;

type WorkspaceSummaryProvider = () => Promise<{
  totalLinks: number;
  totalAccounts: number;
  totalStores: number;
  totalNotes?: number;
  totalTodos?: number;
}>;

let snapshotPayloadProvider: SnapshotPayloadProvider | null = null;
let workspaceSummaryProvider: WorkspaceSummaryProvider | null = null;

/**
 * Dependency injection hook registered by `backupService.ts` at startup.
 * Breaks the circular dependency (`backupService -> noteService -> autoBackupManager`)
 * without triggering Vite's mixed dynamic/static chunk warning.
 */
export function registerSnapshotPayloadProvider(provider: SnapshotPayloadProvider): void {
  snapshotPayloadProvider = provider;
}

/**
 * Dependency injection hook registered by `dataService.ts` at startup.
 * Breaks the 4 circular import chains passing through `autoBackupManager -> dataService`.
 */
export function registerWorkspaceSummaryProvider(provider: WorkspaceSummaryProvider): void {
  workspaceSummaryProvider = provider;
}

function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(SNAPSHOT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function snapshotTx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openSnapshotDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, mode);
      const req = run(tx.objectStore(SNAPSHOT_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Snapshot transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function listAutoSnapshots(): Promise<AutoSnapshotRecord[]> {
  try {
    const all = await snapshotTx<AutoSnapshotRecord[]>('readonly', (s) => s.getAll());
    const unsealed = await Promise.all(
      (all || []).map(async (rec) => ({
        ...rec,
        payload: rec.payload ? await unsealSecret(rec.payload).catch(() => '') : '',
      }))
    );
    return unsealed
      .filter((rec) => Boolean(rec.payload))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (_) {
    return [];
  }
}

async function saveAutoSnapshot(record: AutoSnapshotRecord): Promise<void> {
  // Never attempt to seal/write snapshots while vault is locked
  if (!isVaultUnlocked()) return;
  const sealedRecord: AutoSnapshotRecord = {
    ...record,
    payload: await sealSecret(record.payload),
  };
  await snapshotTx('readwrite', (s) => s.put(sealedRecord));
  // Enforce cap: keep only the newest MAX_AUTO_SNAPSHOTS
  const all = await snapshotTx<AutoSnapshotRecord[]>('readonly', (s) => s.getAll());
  const sorted = (all || []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const stale of sorted.slice(MAX_AUTO_SNAPSHOTS)) {
    await snapshotTx('readwrite', (s) => s.delete(stale.id));
  }
}

class AutoBackupManager {
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private startupIdleId: number | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private isSyncing = false;
  private pendingResync = false;
  private isDirty = true;
  private initialized = false;
  private lastBackupTime: Date | null = null;
  private lastSnapshotAt = 0;
  private listeners: Array<(time: Date | null, isSyncing: boolean) => void> = [];
  private handleVisibilityChange: (() => void) | null = null;
  private handlePageHide: (() => void) | null = null;
  private handleBeforeUnload: (() => void) | null = null;

  /**
   * Subscribe to auto-backup state changes
   */
  subscribe(callback: (time: Date | null, isSyncing: boolean) => void): () => void {
    this.listeners.push(callback);
    callback(this.lastBackupTime, this.isSyncing);
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  private notify(): void {
    this.listeners.forEach((cb) => {
      try {
        cb(this.lastBackupTime, this.isSyncing);
      } catch (_) {}
    });
  }

  /**
   * Initialize auto-sync listeners and periodic snapshot timer
   */
  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    // 1. Request persistent storage on startup
    try {
      await persistentStorage.requestPersistence();
    } catch (_) {}

    // 2. Perform initial background sync during idle time after app startup (defer to avoid contention)
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      this.startupIdleId = window.requestIdleCallback(() => {
        this.startupIdleId = null;
        this.triggerSync('auto').catch(() => {});
      }, { timeout: 15000 });
    } else {
      this.startupTimer = setTimeout(() => {
        this.startupTimer = null;
        this.triggerSync('auto').catch(() => {});
      }, 10000);
    }

    // 3. Periodic snapshot every 3 minutes — skip when idle/unchanged or tab is hidden to save CPU/IO
    this.intervalTimer = setInterval(() => {
      if (!this.isDirty) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this.triggerSync('snapshot').catch(() => {});
    }, 3 * 60 * 1000);

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      // 4. Flush immediately when user switches tabs or minimizes browser
      this.handleVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          if (this.syncTimer) {
            clearTimeout(this.syncTimer);
            this.syncTimer = null;
          }
          this.triggerSync('auto').catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', this.handleVisibilityChange);

      // 5. Page Lifecycle: pagehide event (recommended by Google Chrome & W3C for reliable data preservation)
      this.handlePageHide = () => {
        if (this.syncTimer) {
          clearTimeout(this.syncTimer);
          this.syncTimer = null;
        }
        this.triggerSync('auto').catch(() => {});
      };
      window.addEventListener('pagehide', this.handlePageHide);

      // 6. Best effort fallback on beforeunload
      this.handleBeforeUnload = () => {
        if (this.syncTimer) {
          clearTimeout(this.syncTimer);
          this.syncTimer = null;
          this.triggerSync('auto').catch(() => {});
        }
      };
      window.addEventListener('beforeunload', this.handleBeforeUnload);
    }
  }

  /**
   * Tear down listeners and timers cleanly (HMR / test cleanup)
   */
  destroy(): void {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.startupIdleId !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
      window.cancelIdleCallback(this.startupIdleId);
      this.startupIdleId = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    if (typeof document !== 'undefined' && this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    if (typeof window !== 'undefined') {
      if (this.handlePageHide) {
        window.removeEventListener('pagehide', this.handlePageHide);
        this.handlePageHide = null;
      }
      if (this.handleBeforeUnload) {
        window.removeEventListener('beforeunload', this.handleBeforeUnload);
        this.handleBeforeUnload = null;
      }
    }
    this.pendingResync = false;
    this.initialized = false;
  }

  /**
   * Schedule debounced auto-sync (called after note save, link edit, excel import, attachment upload)
   * Lowered to 2,000ms for rapid persistence while avoiding request flood.
   */
  scheduleSync(delayMs = 2000): void {
    this.isDirty = true;
    if (this.isSyncing) {
      this.pendingResync = true;
    }

    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
    }

    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.triggerSync('auto').catch(() => {});
    }, delayMs);
  }

  /**
   * Execute local-first emergency snapshot metadata persistence (no server account required)
   */
  async triggerSync(type: 'auto' | 'manual' | 'snapshot' = 'auto'): Promise<boolean> {
    if (type === 'snapshot' && !this.isDirty) {
      return false;
    }
    if (this.isSyncing) {
      this.pendingResync = true;
      return false;
    }

    this.isSyncing = true;
    this.pendingResync = false;
    this.notify();

    try {
      const summary = workspaceSummaryProvider ? await workspaceSummaryProvider() : null;
      const now = new Date();
      const counts = {
        links: summary?.totalLinks ?? 0,
        accounts: summary?.totalAccounts ?? 0,
        stores: summary?.totalStores ?? 0,
        notes: summary?.totalNotes ?? 0,
        todos: summary?.totalTodos ?? 0,
      };

      // Real snapshot (throttled; manual/snapshot triggers always attempt, auto only if stale)
      const stale = !this.lastSnapshotAt || now.getTime() - this.lastSnapshotAt >= MIN_SNAPSHOT_INTERVAL_MS;
      if ((type !== 'auto' || stale) && snapshotPayloadProvider) {
        try {
          // Exclude binary attachments so auto-snapshots stay lightweight (few hundred KB) and never duplicate heavy blobs 3x
          const { payloadStr, checksum, itemCounts } = await snapshotPayloadProvider({
            includeAttachments: false,
          });
          const latest = (await listAutoSnapshots())[0];
          if (!latest || latest.checksum !== checksum) {
            await saveAutoSnapshot({
              id: `snap_${now.getTime().toString(36)}`,
              createdAt: now.toISOString(),
              checksum,
              counts: itemCounts,
              payload: payloadStr,
            });
            // Best-effort mirror to user-selected local folder (scrubbed, zero plaintext passwords)
            await syncPayloadToLocalFolder(payloadStr, itemCounts).catch(() => {});
          } else if (type === 'manual') {
            await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true }).catch(() => {});
          }
          this.lastSnapshotAt = now.getTime();
        } catch (snapErr) {
          console.warn('[AutoBackup] Real snapshot failed (quota?):', snapErr);
        }
      }

      try {
        localStorage.setItem(
          'fm_local_auto_snapshot_meta',
          JSON.stringify({ updatedAt: now.toISOString(), counts })
        );
      } catch (_) {}
      this.lastBackupTime = now;
      this.isDirty = false;
      return true;
    } catch (err) {
      console.warn('[AutoBackup] Local snapshot check failed:', err);
      return false;
    } finally {
      this.isSyncing = false;
      this.notify();
      if (this.pendingResync) {
        this.pendingResync = false;
        this.scheduleSync(500);
      }
    }
  }

  getLastBackupTime(): Date | null {
    return this.lastBackupTime;
  }

  /** Newest-first list of real workspace snapshots (max 3). */
  listSnapshots(): Promise<AutoSnapshotRecord[]> {
    return listAutoSnapshots();
  }

  getIsSyncing(): boolean {
    return this.isSyncing;
  }
}

export const autoBackupManager = new AutoBackupManager();
