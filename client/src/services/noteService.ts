import { STORES, idbGetAll, idbGetById, idbPut, idbDelete, getActiveDbName } from './storage/indexedDb';
import { QuickNoteItem, QuickNoteColor } from '@/types/workspace';
import { autoBackupManager } from './autoBackupManager';
import { sanitizeNoteHTML } from './backupService';

const LOCAL_STORAGE_KEY_PREFIX = 'fm_quick_notes_cache';
const getLocalStorageKey = (): string => {
  const dbName = getActiveDbName();
  return dbName === 'FM_WORKSPACE_DB' ? LOCAL_STORAGE_KEY_PREFIX : `${LOCAL_STORAGE_KEY_PREFIX}_${dbName}`;
};

const selfHealedDbs = new Set<string>();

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

// Safe localStorage sync helpers
const getLocalStorageNotes = (): QuickNoteItem[] => {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(getLocalStorageKey());
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
};

const saveLocalStorageNotes = (notes: QuickNoteItem[]): void => {
  if (typeof localStorage === 'undefined') return;
  const key = getLocalStorageKey();
  try {
    // Keep localStorage light without deleting actual user text content
    const lightweightNotes = notes.map((n) => ({
      ...n,
      // Strip oversized inline image data if exceeding 150KB to preserve localStorage quota
      content: n.content && n.content.length > 150000 ? n.content.replace(/data:image\/[^"'\s)]+/g, '') : n.content,
      images: n.images?.map((img) => ({
        ...img,
        url: img.url && img.url.startsWith('data:image') && img.url.length > 50000 ? '' : img.url,
      })),
    }));
    localStorage.setItem(key, JSON.stringify(lightweightNotes));
  } catch (_) {
    // If quota still exceeded, persist essential note info and truncated text, keeping IDB primary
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
      }));
      localStorage.setItem(key, JSON.stringify(stripped));
    } catch (_) {}
  }
};

export const noteService = {
  /**
   * Retrieves all notes, sorted with pinned notes first, then latest updated first.
   * Merges IDB with cache to ensure full content is never lost or overwritten.
   */
  async getAllNotes(): Promise<QuickNoteItem[]> {
    let idbItems: QuickNoteItem[] = [];
    try {
      idbItems = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    } catch (err) {
      console.warn('IDB note fetch error, falling back to cache:', err);
    }

    const cached = getLocalStorageNotes();

    // Trigger background self-healing migration for legacy blob: URLs once per DB per session
    if (typeof window !== 'undefined') {
      const activeDb = getActiveDbName();
      if (!selfHealedDbs.has(activeDb)) {
        selfHealedDbs.add(activeDb);
        setTimeout(() => {
          this.selfHealBlobImages().catch(() => {});
        }, 500);
      }
    }

    // If IDB has notes, merge with cache so any note having fuller content in IDB or cache is preserved
    // Read path is pure: no heavy DOMPurify sanitization and no synchronous localStorage writes
    if (idbItems && idbItems.length > 0) {
      const mergedMap = new Map<string, QuickNoteItem>();

      for (const item of cached) {
        mergedMap.set(item.id, item);
      }

      // Overwrite/merge with IDB notes based on newest timestamp
      for (const item of idbItems) {
        const existingCached = mergedMap.get(item.id);
        if (!existingCached) {
          mergedMap.set(item.id, item);
        } else {
          // Compare updatedAt timestamps: fresher note wins
          const itemTime = new Date(item.updatedAt || 0).getTime();
          const cacheTime = new Date(existingCached.updatedAt || 0).getTime();
          const isItemFresher = itemTime >= cacheTime;
          const winner = isItemFresher ? item : existingCached;
          mergedMap.set(item.id, {
            ...existingCached,
            ...item,
            title: winner.title || item.title,
            content: winner.content,
            checklistContent: winner.checklistContent !== undefined ? winner.checklistContent : item.checklistContent,
            noteType: winner.noteType || item.noteType,
            pinned: winner.pinned !== undefined ? winner.pinned : item.pinned,
            color: winner.color || item.color,
            tags: winner.tags || item.tags,
            images: (winner.images && winner.images.length > 0) ? winner.images : existingCached.images,
          });
        }
      }

      const mergedList = Array.from(mergedMap.values());
      return this.sortNotes(mergedList);
    }

    // Fallback to cache if IDB is empty or offline
    return this.sortNotes(cached);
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
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getLocalStorageKey());
      }
    } catch (_) {}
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
      if (note) return note;
    } catch (_) {}
    const cached = getLocalStorageNotes();
    return cached.find((n) => n.id === id) || null;
  },

  /**
   * Create or update note with zero-delay auto-save and anti-loss guard
   */
  async saveNote(data: Partial<QuickNoteItem> & { id?: string }): Promise<QuickNoteItem> {
    const now = new Date().toISOString();
    const isNew = !data.id;
    const id = data.id || generateId();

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
      password: data.password !== undefined ? data.password : (existing?.password ?? ''),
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

    // 2. Sync to localStorage cache (insert if not already cached even when isNew === false)
    const latestCache = getLocalStorageNotes();
    const existsInCache = latestCache.some((n) => n.id === id);
    const updatedCache = isNew || !existsInCache
      ? [noteToSave, ...latestCache]
      : latestCache.map((n) => (n.id === id ? noteToSave : n));
    saveLocalStorageNotes(updatedCache);

    // 3. Dual-Persistence: schedule background sync to server
    autoBackupManager.scheduleSync();

    return noteToSave;
  },

  /**
   * Delete a note
   */
  async deleteNote(id: string): Promise<boolean> {
    // 1. Remove from IndexedDB first (propagate errors so UI doesn't falsely show deletion)
    try {
      await idbDelete(STORES.NOTES, id);
    } catch (err) {
      console.error('Failed to delete note from IDB:', err);
      throw err;
    }

    // 2. Remove from localStorage cache
    const cached = getLocalStorageNotes();
    saveLocalStorageNotes(cached.filter((n) => n.id !== id));

    autoBackupManager.scheduleSync();
    return true;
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
