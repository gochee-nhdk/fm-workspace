/**
 * Auto Backup Manager
 * Enterprise-grade multi-layer automated backup engine.
 * Automatically and reactively triggers dual-sync to server and local emergency storage
 * whenever workspace data, notes, attachments, or links are modified.
 * Guards against sudden crashes, power outages, and browser tab teardowns.
 */

import { backupService } from './backupService';
import { persistentStorage } from './storage/persistentStorage';
import { useSyncStore } from '@/stores/sync-store';
import toast from 'react-hot-toast';

class AutoBackupManager {
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private isSyncing = false;
  private pendingResync = false;
  private initialized = false;
  private lastBackupTime: Date | null = null;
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
      window.requestIdleCallback(() => {
        this.triggerSync('auto').catch(() => {});
      }, { timeout: 15000 });
    } else {
      setTimeout(() => {
        this.triggerSync('auto').catch(() => {});
      }, 10000);
    }

    // 3. Periodic snapshot every 3 minutes (continuous background heartbeat)
    this.intervalTimer = setInterval(() => {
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
   * Execute sync immediately with local emergency redundancy and server dispatch
   */
  async triggerSync(type: 'auto' | 'manual' | 'snapshot' = 'auto'): Promise<boolean> {
    if (this.isSyncing) {
      this.pendingResync = true;
      return false;
    }

    // In Local-First mode (no real JWT token), skip unauthenticated server sync to avoid 401 errors
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    if (!token || token === 'cloud-web-session') {
      return false;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      useSyncStore.getState().setStatus('offline');
      return false;
    }

    this.isSyncing = true;
    this.pendingResync = false;
    useSyncStore.getState().setStatus('saving');
    this.notify();

    try {
      const res = await backupService.syncToServer(type);
      if (res.success) {
        this.lastBackupTime = new Date();
        useSyncStore.getState().markSynced(res.revision);
      } else if (res.conflict) {
        useSyncStore.getState().setStatus('conflict', res.message || 'Xung đột đồng bộ');
        toast.error(res.message || 'Phát hiện xung đột đồng bộ từ thiết bị khác. Hãy mở Cài đặt → Sao lưu để đồng bộ lại.', {
          id: 'fm-sync-conflict',
          duration: 6000,
        });
      } else if (res.message) {
        const isSizeError = res.message.includes('4.5 MB');
        useSyncStore.getState().setStatus('error', res.message);
        if (isSizeError) {
          toast.error(res.message, { id: 'fm-sync-size-limit', duration: 7000 });
        }
      }
      return res.success;
    } catch (err: any) {
      console.warn('[AutoBackup] Background auto-sync attempt failed (will retry):', err);
      useSyncStore.getState().setStatus('error', err?.message || 'Lỗi đồng bộ');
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

  getIsSyncing(): boolean {
    return this.isSyncing;
  }
}

export const autoBackupManager = new AutoBackupManager();
