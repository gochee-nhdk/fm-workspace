import { STORES, idbGetAll, idbGetById, idbPut, idbDelete, getActiveDbName } from './storage/indexedDb';
import { QuickNoteItem, QuickNoteColor } from '@/types/workspace';
import { autoBackupManager } from './autoBackupManager';
import { sanitizeNoteHTML } from './backupService';
import { attachmentService } from './attachmentService';
import {
  sealSecret,
  unsealSecret,
  isVaultUnlocked,
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
} from './localSecretVault';

const LOCAL_STORAGE_KEY_PREFIX = 'fm_quick_notes_cache';
const getLocalStorageKey = (): string => {
  const dbName = getActiveDbName();
  return dbName === 'FM_WORKSPACE_DB' ? LOCAL_STORAGE_KEY_PREFIX : `${LOCAL_STORAGE_KEY_PREFIX}_${dbName}`;
};

const selfHealedDbs = new Set<string>();
const noteMutationLocks = new Map<string, Promise<unknown>>();
let cacheMutationTail: Promise<unknown> = Promise.resolve();

async function withNoteLock<T>(noteId: string, task: () => Promise<T>): Promise<T> {
  const previous = noteMutationLocks.get(noteId) || Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  noteMutationLocks.set(noteId, next);
  try {
    return await next;
  } finally {
    if (noteMutationLocks.get(noteId) === next) {
      noteMutationLocks.delete(noteId);
    }
  }
}

async function withCacheLock<T>(task: () => Promise<T> | T): Promise<T> {
  const next = cacheMutationTail.catch(() => undefined).then(task);
  cacheMutationTail = next;
  return next;
}

export function extractAttachmentIdsFromNote(note: QuickNoteItem | null | undefined): string[] {
  if (!note) return [];
  const ids = new Set<string>();
  if (Array.isArray(note.images)) {
    for (const img of note.images) {
      if (img?.id) ids.add(img.id);
    }
  }
  if (typeof note.content === 'string') {
    const matches = note.content.matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi);
    for (const m of matches) {
      if (m[2]) ids.add(m[2]);
    }
  }
  return Array.from(ids);
}

const RASTER_IMAGE_MIME_RE = /^image\/(png|jpeg|jpg|gif|webp|bmp|avif)$/i;
const RASTER_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const NON_IMAGE_DOC_EXT_RE = /\.(xlsx?|pdf|docx?|pptx?|csv|zip|rar|7z|txt|json|xml|svg)$/i;

/**
 * Returns true only for safe raster image attachments.
 * Explicitly excludes .xlsx, .pdf, .docx and other non-image documents so they are never converted to base64 data URLs.
 */
export function isRasterImageAttachment(att: { type?: string; name?: string; blob?: Blob } | null | undefined): boolean {
  if (!att) return false;
  const mime = (att.type || (att.blob instanceof Blob ? att.blob.type : '') || '').trim().toLowerCase();
  const name = (att.name || '').trim().toLowerCase();

  if (mime) {
    return RASTER_IMAGE_MIME_RE.test(mime);
  }
  if (name) {
    if (NON_IMAGE_DOC_EXT_RE.test(name)) return false;
    return RASTER_IMAGE_EXT_RE.test(name);
  }
  return false;
}

// Helper to generate unique ID
const generateId = (): string => {
  return 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
};

// Safe encrypted localStorage sync helpers (AES-GCM-256 via Vault v2; never writes plaintext notes or passwords)
const getLocalStorageNotes = (): QuickNoteItem[] => {
  try {
    const raw = getCachedLocalSecret(getLocalStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
};

const saveLocalStorageNotes = (notes: QuickNoteItem[]): void => {
  if (typeof localStorage === 'undefined' || !isVaultUnlocked()) return;
  const key = getLocalStorageKey();
  try {
    // Keep encrypted localStorage cache compact and NEVER persist note passwords in cache
    const lightweightNotes = notes.map((n) => ({
      ...n,
      password: '',
      content: n.content && n.content.length > 150000 ? n.content.replace(/data:image\/[^"'\s)]+/g, '') : n.content,
      images: n.images?.map((img) => ({
        ...img,
        url: img.url && img.url.startsWith('data:image') && img.url.length > 50000 ? '' : img.url,
      })),
    }));
    void setCachedLocalSecret(key, JSON.stringify(lightweightNotes));
  } catch (_) {
    try {
      const stripped = notes.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content ? n.content.slice(0, 10000) : '',
        updatedAt: n.updatedAt,
        pinned: n.pinned,
        color: n.color,
        tags: n.tags,
        noteType: n.noteType,
        password: '',
      }));
      void setCachedLocalSecret(key, JSON.stringify(stripped));
    } catch (_) {}
  }
};

async function unsealNotePassword(note: QuickNoteItem): Promise<QuickNoteItem> {
  if (!note.password) return note;
  try {
    const plain = await unsealSecret(note.password);
    return { ...note, password: plain };
  } catch {
    return { ...note, password: '' };
  }
}

/**
 * Deletes candidate attachment IDs that are no longer referenced by any remaining note in IDB.
 * Uses `attachmentService.deleteAttachment` so cached blob URLs are revoked simultaneously.
 */
export async function cleanupOrphanedAttachments(candidateAttachmentIds: string[]): Promise<string[]> {
  if (!Array.isArray(candidateAttachmentIds) || candidateAttachmentIds.length === 0) return [];
  const deleted: string[] = [];
  try {
    const remainingNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    const stillReferenced = new Set<string>();
    for (const n of remainingNotes) {
      for (const attId of extractAttachmentIdsFromNote(n)) {
        stillReferenced.add(attId);
      }
    }
    for (const attId of candidateAttachmentIds) {
      if (!stillReferenced.has(attId)) {
        const ok = await attachmentService.deleteAttachment(attId).catch(() => false);
        if (ok) deleted.push(attId);
      }
    }
  } catch (_) {}
  return deleted;
}

export const noteService = {
  /**
   * Retrieves all notes, sorted with pinned notes first, then latest updated first.
   * Uses IndexedDB as single source of truth; falls back to encrypted cache ONLY on IDB read failure.
   */
  async getAllNotes(): Promise<QuickNoteItem[]> {
    let idbItems: QuickNoteItem[] = [];
    let idbReadSucceeded = false;
    try {
      idbItems = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      idbReadSucceeded = true;
    } catch (err) {
      console.warn('IDB note fetch error, falling back to cache:', err);
    }

    // Trigger background self-healing migration for legacy blob: URLs once per DB per session
    if (typeof window !== 'undefined' && idbReadSucceeded) {
      const activeDb = getActiveDbName();
      if (!selfHealedDbs.has(activeDb)) {
        selfHealedDbs.add(activeDb);
        setTimeout(() => {
          this.selfHealBlobImages().catch(() => {});
        }, 500);
      }
    }

    if (idbReadSucceeded) {
      const unsealed = await Promise.all((idbItems || []).map(unsealNotePassword));
      return this.sortNotes(unsealed);
    }

    // Fallback to encrypted cache ONLY if IndexedDB failed/offline
    return this.sortNotes(getLocalStorageNotes());
  },

  /**
   * Self-Healing Migration: Automatically repairs legacy blob: URLs in notes & attachments.
   * - Never converts non-image files (.xlsx, .pdf, .docx, etc.) into base64 dataUrl.
   * - Never stores both `blob` and `dataUrl` side-by-side in IndexedDB (prevents 2.33x bloat),
   *   and cleans up any pre-existing dual blob+dataUrl records.
   */
  async selfHealBlobImages(): Promise<{ healedNotes: number; healedAttachments: number }> {
    let healedNotes = 0;
    let healedAttachments = 0;

    try {
      // 1. Scan STORES.NOTES first to know whether any note actually needs blob: URL healing
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      const hasNotesWithBlobUrls = notes.some(
        (n) =>
          (typeof n.content === 'string' && n.content.includes('blob:')) ||
          (Array.isArray(n.images) && n.images.some((img) => Boolean(img.url && img.url.startsWith('blob:'))))
      );

      const compactFlagKey = `fm_attachments_compacted_v1_${getActiveDbName()}`;
      const alreadyCompacted =
        typeof localStorage !== 'undefined' && localStorage.getItem(compactFlagKey) === 'true';

      // Fast-path: avoid loading every attachment blob into RAM on startup when no blob: URLs exist and legacy compaction already ran
      if (!hasNotesWithBlobUrls && alreadyCompacted) {
        return { healedNotes: 0, healedAttachments: 0 };
      }

      // 2. Scan STORES.ATTACHMENTS: deduplicate legacy blob+dataUrl bloat & build in-memory map for raster images only
      const attachments = await idbGetAll<any>(STORES.ATTACHMENTS);
      const attachmentMap = new Map<string, string>();

      for (const att of attachments) {
        const isImage = isRasterImageAttachment(att);

        // Clean up legacy records that stored BOTH blob and dataUrl side-by-side (2.33x bloat)
        if (att.blob instanceof Blob && att.dataUrl) {
          const existingDataUrl = att.dataUrl as string;
          const { dataUrl: _drop, ...compactAtt } = att;
          await idbPut(STORES.ATTACHMENTS, compactAtt);
          healedAttachments++;
          if (isImage && hasNotesWithBlobUrls) {
            if (att.id) attachmentMap.set(att.id, existingDataUrl);
            if (att.name) attachmentMap.set(att.name, existingDataUrl);
          }
          continue;
        }

        // Never convert non-image files (.xlsx, .pdf, .docx, etc.) into base64 dataUrl
        if (!isImage) {
          continue;
        }

        // Only build in-memory dataUrl when notes actually have broken blob: URLs to heal
        if (!hasNotesWithBlobUrls) {
          continue;
        }

        let dataUrl: string | undefined = typeof att.dataUrl === 'string' && att.dataUrl ? att.dataUrl : undefined;
        if (!dataUrl && att.blob instanceof Blob && typeof FileReader !== 'undefined') {
          try {
            dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(att.blob);
            });
            // Keep binary blob as single source of truth in IDB — do NOT persist dataUrl alongside blob
          } catch (_) {}
        }

        if (dataUrl) {
          if (att.id) attachmentMap.set(att.id, dataUrl);
          if (att.name) attachmentMap.set(att.name, dataUrl);
        }
      }

      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(compactFlagKey, 'true');
        } catch (_) {}
      }

      if (!hasNotesWithBlobUrls) {
        return { healedNotes, healedAttachments };
      }

      // 3. Heal STORES.NOTES
      for (const note of notes) {
        let changed = false;

        // Heal images array
        if (note.images && note.images.length > 0) {
          const healedImages = note.images.map((img) => {
            if (img.url && img.url.startsWith('blob:')) {
              const found = attachmentMap.get(img.id) || (img.name ? attachmentMap.get(img.name) : undefined);
              if (found) {
                changed = true;
                return { ...img, url: found };
              }
            }
            return img;
          });
          note.images = healedImages;
        }

        // Heal inline img tags with blob: src in note.content
        if (note.content && note.content.includes('blob:')) {
          const dataImages = (note.images || []).filter((img) => img.url?.startsWith('data:image/'));
          const fixedContent = note.content.replace(/src=["']blob:([^"']+)["']/gi, (match, blobSuffix) => {
            const fullBlobUrl = `blob:${blobSuffix}`;
            const exactImg = dataImages.find((img) => img.id && fullBlobUrl.includes(img.id));
            if (exactImg?.url) {
              changed = true;
              return `src="${exactImg.url}"`;
            }
            // Only replace with note's own image if unambiguous (single image on this note);
            // NEVER substitute an arbitrary unrelated attachment from STORES.ATTACHMENTS.
            if (dataImages.length === 1 && dataImages[0]?.url) {
              changed = true;
              return `src="${dataImages[0].url}"`;
            }
            return match;
          });

          if (fixedContent !== note.content) {
            note.content = fixedContent;
            changed = true;
          }
        }

        if (changed) {
          await idbPut<QuickNoteItem>(STORES.NOTES, note);
          healedNotes++;
        }
      }

      if (healedNotes > 0) {
        const updatedAll = await idbGetAll<QuickNoteItem>(STORES.NOTES);
        saveLocalStorageNotes(updatedAll);
      }
    } catch (err) {
      console.warn('selfHealBlobImages error:', err);
    }

    return { healedNotes, healedAttachments };
  },

  /**
   * Overwrites the localStorage cache directly with the given note items.
   * Crucial during backup restoration to prevent stale cache entries from resurrecting.
   */
  saveLocalStorageNotesDirect(notes: QuickNoteItem[]): void {
    saveLocalStorageNotes(notes);
  },

  /**
   * Clears the active user's localStorage notes cache (used on workspace clear/reset).
   */
  clearCache(): void {
    removeCachedLocalSecret(getLocalStorageKey());
  },

  /**
   * Helper to sort notes: pinned on top, then newest updatedAt
   */
  sortNotes(notes: QuickNoteItem[]): QuickNoteItem[] {
    return [...notes].sort((a, b) => {
      const aPinned = Boolean(a.pinned);
      const bPinned = Boolean(b.pinned);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  },

  /**
   * Get a single note by ID
   */
  async getNoteById(id: string): Promise<QuickNoteItem | null> {
    try {
      const note = await idbGetById<QuickNoteItem>(STORES.NOTES, id);
      if (note) return unsealNotePassword(note);
    } catch (_) {}
    const cached = getLocalStorageNotes();
    return cached.find((n) => n.id === id) || null;
  },

  /**
   * Create or update note with zero-delay auto-save and anti-loss guard
   */
  async saveNote(data: Partial<QuickNoteItem> & { id?: string }): Promise<QuickNoteItem> {
    const isNew = !data.id;
    const id = data.id || generateId();
    return withNoteLock(id, async () => {
    const now = new Date().toISOString();

    const cached = getLocalStorageNotes();
    const existingFromCache = cached.find((n) => n.id === id);
    const existing = isNew ? null : ((await this.getNoteById(id)) || existingFromCache);

    // Preserve existing content on partial updates (when data.content is undefined),
    // while allowing explicit empty clears ('' or '<p><br></p>') to save cleanly.
    const incomingType = data.noteType ?? existing?.noteType;
    let contentToSave = data.content !== undefined ? data.content : (existing?.content ?? '');

    // Strict Two-Compartment Isolation:
    // Ngăn Ghi chú (note): checklistContent LUÔN rỗng ('')
    // Ngăn To-do (checklist): content LUÔN '<p><br></p>', images rỗng, checklistContent CHỈ chứa các dòng to-do
    let rawChecklist = data.checklistContent !== undefined ? data.checklistContent : (existing?.checklistContent ?? '');
    if (incomingType === 'checklist') {
      contentToSave = '<p><br></p>';
      // Lọc sạch mọi dòng văn bản không phải checkbox trong checklistContent của to-do
      if (rawChecklist && rawChecklist.trim()) {
        const lines = rawChecklist.replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ').split('\n').map((l: string) => l.trim()).filter(Boolean);
        const validTodo = lines.filter((l: string) => /^(?:-\s*)?\[([ xX])\]/.test(l));
        rawChecklist = validTodo.length > 0 ? validTodo.join('\n') : '- [ ] ';
      }
    } else {
      rawChecklist = '';
    }

    // Preserve user title (allows clearing title completely while user is editing)
    const titleToSave = data.title !== undefined ? data.title : (existing?.title ?? 'Ghi chú mới');
    // Ensure all saved HTML content is sanitized against XSS
    const sanitizedContent = sanitizeNoteHTML(contentToSave);

    const prevAttachmentIds = existing ? extractAttachmentIdsFromNote(existing) : [];
    const plainPassword =
      data.password !== undefined ? data.password : (existing?.password ?? '');
    const sealedPassword = plainPassword ? await sealSecret(plainPassword) : '';

    const noteToSave: QuickNoteItem = {
      id,
      title: titleToSave,
      content: sanitizedContent,
      checklistContent: rawChecklist,
      pinned: data.pinned !== undefined ? Boolean(data.pinned) : (existing?.pinned ?? false),
      color: data.color ?? existing?.color ?? 'amber',
      tags: data.tags ?? existing?.tags ?? [],
      images: incomingType === 'checklist' ? [] : (data.images !== undefined ? data.images : (existing?.images ?? [])),
      reminderAt: data.reminderAt !== undefined ? data.reminderAt : (existing?.reminderAt ?? null),
      reminderEmail: data.reminderEmail !== undefined ? data.reminderEmail : (existing?.reminderEmail ?? null),
      reminderNotifyDesktop: data.reminderNotifyDesktop !== undefined ? data.reminderNotifyDesktop : (existing?.reminderNotifyDesktop ?? true),
      reminderNotifyEmail: data.reminderNotifyEmail !== undefined ? data.reminderNotifyEmail : (existing?.reminderNotifyEmail ?? false),
      reminderCompleted: data.reminderCompleted !== undefined ? data.reminderCompleted : (existing?.reminderCompleted ?? false),
      taskReminders: data.taskReminders !== undefined ? data.taskReminders : (existing?.taskReminders ?? []),
      emailProvider: data.emailProvider !== undefined ? data.emailProvider : (existing?.emailProvider ?? 'gmail'),
      noteType: data.noteType !== undefined ? data.noteType : (existing?.noteType ?? 'note'),
      isLocked: data.isLocked !== undefined ? Boolean(data.isLocked) : (existing?.isLocked ?? false),
      password: sealedPassword,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    // 1. Persist to IndexedDB first (propagate errors such as QuotaExceededError)
    try {
      await idbPut<QuickNoteItem>(STORES.NOTES, noteToSave);
    } catch (err) {
      console.error('Failed to save note to IDB:', err);
      throw err;
    }

    // 2. Clean up any attachments removed from this note during editing if no longer referenced elsewhere
    if (prevAttachmentIds.length > 0) {
      const nextIds = new Set(extractAttachmentIdsFromNote(noteToSave));
      const removedIds = prevAttachmentIds.filter((attId) => !nextIds.has(attId));
      if (removedIds.length > 0) {
        await cleanupOrphanedAttachments(removedIds);
      }
    }

    // 3. Serialize encrypted localStorage cache update across all notes (prevents multi-note race condition)
    await withCacheLock(() => {
      const latestCache = getLocalStorageNotes();
      const existsInCache = latestCache.some((n) => n.id === id);
      const updatedCache = isNew || !existsInCache
        ? [noteToSave, ...latestCache]
        : latestCache.map((n) => (n.id === id ? noteToSave : n));
      saveLocalStorageNotes(updatedCache);
    });

    // 4. Schedule background auto-snapshot
    autoBackupManager.scheduleSync();

    return { ...noteToSave, password: plainPassword };
    });
  },

  /**
   * Delete a note
   */
  async deleteNote(id: string): Promise<boolean> {
    return withNoteLock(id, async () => {
      const targetNote = await this.getNoteById(id).catch(() => null);
      const candidateAttachmentIds = extractAttachmentIdsFromNote(targetNote);

      // 1. Remove from IndexedDB first (propagate errors so UI doesn't falsely show deletion)
      try {
        await idbDelete(STORES.NOTES, id);
      } catch (err) {
        console.error('Failed to delete note from IDB:', err);
        throw err;
      }

      // 2. Serialize encrypted localStorage cache deletion across all notes
      await withCacheLock(() => {
        const cached = getLocalStorageNotes();
        saveLocalStorageNotes(cached.filter((n) => n.id !== id));
      });

      // 3. Clean up orphaned attachments & revoke their cached object URLs
      if (candidateAttachmentIds.length > 0) {
        await cleanupOrphanedAttachments(candidateAttachmentIds);
      }

      autoBackupManager.scheduleSync();
      return true;
    });
  },

  /**
   * Toggle pinned state
   */
  async togglePin(id: string): Promise<QuickNoteItem | null> {
    const note = await this.getNoteById(id);
    if (!note) return null;
    return this.saveNote({ ...note, pinned: !Boolean(note.pinned) });
  },

  /**
   * Change note color
   */
  async changeColor(id: string, color: QuickNoteColor): Promise<QuickNoteItem | null> {
    const note = await this.getNoteById(id);
    if (!note) return null;
    return this.saveNote({ ...note, color });
  },
};
