/**
 * Persistent Storage Service
 * Activates browser's navigator.storage.persist() API
 * to prevent browser from silently clearing IndexedDB / LocalStorage
 * when disk space is tight or cache cleanup occurs.
 */

export interface StorageStatus {
  isPersisted: boolean;
  supported: boolean;
  quotaBytes?: number;
  usageBytes?: number;
  usagePercent?: number;
  isSecureContext?: boolean;
}

export type PersistenceResult = 
  | { success: true; message: string }
  | { success: false; reason: 'unsupported' | 'insecure_context' | 'browser_denied' | 'error'; message: string };

export const persistentStorage = {
  /**
   * Request persistent storage from the browser.
   * If granted, IndexedDB and LocalStorage are shielded from automatic eviction.
   */
  async requestPersistence(options?: { allowNotificationPrompt?: boolean }): Promise<PersistenceResult> {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) {
      return {
        success: false,
        reason: 'unsupported',
        message: 'Trình duyệt này không hỗ trợ Storage Persistence API.',
      };
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return {
        success: false,
        reason: 'insecure_context',
        message: 'Trình duyệt yêu cầu kết nối an toàn (HTTPS hoặc localhost) để cấp quyền lưu trữ bền vững.',
      };
    }

    try {
      // First check if already persisted
      if (navigator.storage.persisted) {
        const already = await navigator.storage.persisted();
        if (already) {
          return {
            success: true,
            message: 'Quyền khóa lưu trữ vĩnh viễn đã được kích hoạt từ trước!',
          };
        }
      }

      // Check via Permissions API if available
      if (typeof navigator.permissions !== 'undefined' && navigator.permissions.query) {
        try {
          const status = await navigator.permissions.query({ name: 'persistent-storage' as any });
          if (status && status.state === 'granted') {
            return {
              success: true,
              message: '🛡️ Trình duyệt đã cấp quyền: Bộ nhớ được bảo vệ vĩnh viễn, không bao giờ bị xóa tự động!',
            };
          }
        } catch (_) {}
      }

      // Execute navigator.storage.persist()
      let isPersisted = await navigator.storage.persist();

      // Only request Notification permission when explicitly triggered by user action (never on app startup)
      if (
        !isPersisted &&
        options?.allowNotificationPrompt &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        try {
          const notifPerm = await Notification.requestPermission();
          if (notifPerm === 'granted') {
            isPersisted = await navigator.storage.persist();
          }
        } catch (_) {}
      }

      if (isPersisted) {
        return {
          success: true,
          message: '🛡️ Trình duyệt đã cấp quyền: Bộ nhớ được bảo vệ vĩnh viễn, không bao giờ bị xóa tự động!',
        };
      }

      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('fm_persistent_shield_enabled');
      }
      return {
        success: false,
        reason: 'browser_denied',
        message: 'Trình duyệt chưa cấp quyền lưu trữ vĩnh viễn. Hãy thêm trang vào dấu trang (Bookmark) hoặc cài đặt PWA rồi thử lại.',
      };
    } catch (err: any) {
      console.warn('Failed to request storage persistence:', err);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('fm_persistent_shield_enabled');
      }
      return {
        success: false,
        reason: 'error',
        message: err?.message || 'Không thể yêu cầu quyền lưu trữ vĩnh viễn từ trình duyệt.',
      };
    }
  },

  /**
   * Check if current origin already has persistent storage permissions,
   * plus current quota usage.
   */
  async getStatus(): Promise<StorageStatus> {
    const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : true;

    if (typeof navigator === 'undefined' || !navigator.storage) {
      return { isPersisted: false, supported: false, isSecureContext };
    }

    let isPersisted = false;
    try {
      if (navigator.storage.persisted) {
        isPersisted = await navigator.storage.persisted();
      }
    } catch (_) {}

    let quotaBytes: number | undefined;
    let usageBytes: number | undefined;
    let usagePercent: number | undefined;

    try {
      if (navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        quotaBytes = estimate.quota;
        usageBytes = estimate.usage;
        if (quotaBytes && usageBytes) {
          usagePercent = Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10);
        }
      }
    } catch (_) {}

    return {
      isPersisted,
      supported: true,
      quotaBytes,
      usageBytes,
      usagePercent,
      isSecureContext,
    };
  },

  /**
   * Format bytes to readable MB / GB
   */
  formatBytes(bytes?: number): string {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1024) {
      return `${mb.toFixed(1)} MB`;
    }
    const gb = mb / 1024;
    return `${gb.toFixed(2)} GB`;
  },
};
