import { STORES, idbGetAll, idbGetById, idbPut, idbDelete } from './storage/indexedDb';
import { formatFileSize } from './noteImageService';
import { autoBackupManager } from './autoBackupManager';

export interface StoredAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  blob?: Blob;
  dataUrl?: string;
  hash?: string;
  createdAt: string;
}

// In-memory LRU URL cache for instantaneous zero-latency preview & download (capped to prevent Blob RAM leaks)
const MAX_OBJECT_URL_CACHE = 60;
const objectUrlCache = new Map<string, string>();

function setCachedObjectUrl(id: string, url: string): void {
  if (objectUrlCache.has(id)) {
    objectUrlCache.delete(id);
  }
  objectUrlCache.set(id, url);
  while (objectUrlCache.size > MAX_OBJECT_URL_CACHE) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = objectUrlCache.get(oldestKey);
    objectUrlCache.delete(oldestKey);
    if (oldestUrl) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch (_) {}
    }
  }
}

export function revokeAllCachedAttachmentUrls(): void {
  for (const url of objectUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }
  objectUrlCache.clear();
}

/**
 * Computes SHA-256 checksum for a Blob or File using Web Crypto API.
 */
export async function computeBlobSha256(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    // Fallback pseudo-hash for non-crypto test environments
    return `hash_${blob.size}_${blob.type || 'bin'}`;
  }
}

export const attachmentService = {
  /**
   * Save a heavy file or blob directly into IndexedDB without blocking the main UI thread.
   * BUG-012: Calculates SHA-256 hash to deduplicate files (e.g. FM_FOR WORK.xlsx uploaded multiple times).
   * Returns a lightweight ID and formatted size string to embed in HTML.
   */
  async saveAttachment(file: File | Blob, name: string): Promise<{ id: string; size: number; sizeStr: string; url: string }> {
    const hash = await computeBlobSha256(file);

    // BUG-012: Check if an identical attachment already exists in IndexedDB
    try {
      const existingAttachments = await idbGetAll<StoredAttachment>(STORES.ATTACHMENTS);
      const duplicate = existingAttachments.find((a) => Boolean(a.hash && a.hash === hash));

      if (duplicate) {
        // Reuse the existing attachment record to avoid duplicate blob storage
        let bUrl = objectUrlCache.get(duplicate.id);
        if (!bUrl) {
          try {
            const rawBlob = duplicate.blob || file;
            bUrl = URL.createObjectURL(rawBlob);
            setCachedObjectUrl(duplicate.id, bUrl);
          } catch (_) {}
        }

        return {
          id: duplicate.id,
          size: duplicate.size,
          sizeStr: formatFileSize(duplicate.size),
          url: bUrl || '',
        };
      }
    } catch (_) {}

    const id = 'att_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
    const record: StoredAttachment = {
      id,
      name,
      type: file.type || 'application/octet-stream',
      size: file.size,
      blob: file,
      hash,
      createdAt: new Date().toISOString(),
    };

    await idbPut<StoredAttachment>(STORES.ATTACHMENTS, record);

    // Trigger reactive auto-backup whenever new attachment is committed
    autoBackupManager.scheduleSync(2500);

    // Cache the object URL in memory
    let bUrl = '';
    try {
      bUrl = URL.createObjectURL(file);
      setCachedObjectUrl(id, bUrl);
    } catch (_) {}

    return {
      id,
      size: file.size,
      sizeStr: formatFileSize(file.size),
      url: bUrl,
    };
  },

  /**
   * Retrieves an attachment's raw Blob directly from IndexedDB.
   */
  async getAttachmentBlob(id: string): Promise<{ blob: Blob; name: string; size: number; type: string; sizeStr: string } | null> {
    try {
      const record = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, id);
      if (!record) return null;

      let blob = record.blob;
      if (!blob && record.dataUrl) {
        try {
          const parts = record.dataUrl.split(',');
          const mime = parts[0].match(/:(.*?);/)?.[1] || record.type || 'application/octet-stream';
          const bstr = atob(parts[1]);
          const u8arr = new Uint8Array(bstr.length);
          for (let i = 0; i < bstr.length; i++) u8arr[i] = bstr.charCodeAt(i);
          blob = new Blob([u8arr], { type: mime });
        } catch (_) {}
      }

      if (!blob) return null;

      return {
        blob,
        name: record.name,
        size: record.size,
        type: record.type || blob.type || 'application/octet-stream',
        sizeStr: formatFileSize(record.size),
      };
    } catch (err) {
      console.error('Lỗi khi truy xuất Blob từ IndexedDB:', err);
      return null;
    }
  },

  /**
   * Retrieves an attachment by ID from IndexedDB with fresh reliable Blob URL generation.
   */
  async getAttachment(id: string): Promise<{ blob: Blob; url: string; name: string; size: number; sizeStr?: string } | null> {
    try {
      const res = await this.getAttachmentBlob(id);
      if (!res) return null;

      // Always create a fresh Blob URL for guaranteed freshness and zero revocation collisions
      const freshUrl = URL.createObjectURL(res.blob);
      return {
        blob: res.blob,
        url: freshUrl,
        name: res.name,
        size: res.size,
        sizeStr: res.sizeStr,
      };
    } catch (err) {
      console.error('Lỗi khi truy xuất tệp từ IndexedDB:', err);
      return null;
    }
  },

  /**
   * Directly triggers download for an attachment
   */
  async downloadAttachment(id: string, fallbackName?: string): Promise<void> {
    const att = await this.getAttachment(id);
    if (!att) return;
    const a = document.createElement('a');
    a.href = att.url;
    a.download = fallbackName || att.name || 'tep_tin';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (document.body.contains(a)) {
        document.body.removeChild(a);
      }
      URL.revokeObjectURL(att.url);
    }, 1000);
  },

  /**
   * Delete an attachment from IndexedDB and release its object URL.
   */
  async deleteAttachment(id: string): Promise<boolean> {
    const cachedUrl = objectUrlCache.get(id);
    if (cachedUrl) {
      URL.revokeObjectURL(cachedUrl);
      objectUrlCache.delete(id);
    }
    try {
      await idbDelete(STORES.ATTACHMENTS, id);
      autoBackupManager.scheduleSync(2500);
      return true;
    } catch (_) {
      return false;
    }
  },
};
