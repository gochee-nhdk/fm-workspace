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
const memoryCacheByKey = new Map<string, QuickNoteItem[]>();
let pendingMirrorTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMirrorPayload: { key: string; notes: QuickNoteItem[] } | null = null;

// Helper to generate unique ID
const generateId = (): string => {
  return 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
};

// Safe in-memory + localStorage sync helpers (eliminates repeated synchronous JSON.parse on every save)
const getLocalStorageNotes = (): QuickNoteItem[] => {
  const key = getLocalStorageKey();
  const cachedMem = memoryCacheByKey.get(key);
  if (cachedMem) return cachedMem;
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(key);
    const parsed: QuickNoteItem[] = raw ? JSON.parse(raw) : [];
    memoryCacheByKey.set(key, parsed);
    return parsed;
  } catch (_) {
    return [];
  }
};

const flushLocalStorageNotesNow = (key: string, notes: QuickNoteItem[]): void => {
  if (typeof localStorage === 'undefined') return;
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

const saveLocalStorageNotes = (notes: QuickNoteItem[], immediate = false): void => {
  const key = getLocalStorageKey();
  memoryCacheByKey.set(key, notes);
  if (typeof localStorage === 'undefined') return;
  if (immediate) {
    if (pendingMirrorTimer) {
      clearTimeout(pendingMirrorTimer);
      pendingMirrorTimer = null;
    }
    pendingMirrorPayload = null;
    flushLocalStorageNotesNow(key, notes);
    return;
  }
  pendingMirrorPayload = { key, notes };
  if (pendingMirrorTimer) return;
  pendingMirrorTimer = setTimeout(() => {
    pendingMirrorTimer = null;
    const payload = pendingMirrorPayload;
    pendingMirrorPayload = null;
    if (payload) {
      flushLocalStorageNotesNow(payload.key, payload.notes);
    }
  }, 1200);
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
    if (idbItems && idbItems.length > 0) {
      const mergedMap = new Map<string, QuickNoteItem>();
      
      // Seed with cached notes (sanitized)
      for (const item of cached) {
        mergedMap.set(item.id, {
          ...item,
          content: sanitizeNoteHTML(item.content || ''),
        });
      }

      // Overwrite/merge with IDB notes based on newest timestamp (always sanitize HTML regardless of noteType)
      for (const item of idbItems) {
        const sanitizedItem = {
          ...item,
          content: sanitizeNoteHTML(item.content || (item.noteType === 'checklist' ? '<p><br></p>' : '')),
        };
        const existingCached = mergedMap.get(item.id);
        if (!existingCached) {
          mergedMap.set(item.id, sanitizedItem);
        } else {
          // Compare updatedAt timestamps: fresher note wins
          const itemTime = new Date(item.updatedAt || 0).getTime();
          const cacheTime = new Date(existingCached.updatedAt || 0).getTime();
          const isItemFresher = itemTime >= cacheTime;
          const winner = isItemFresher ? sanitizedItem : existingCached;
          mergedMap.set(item.id, {
            ...existingCached,
            ...sanitizedItem,
            title: winner.title || sanitizedItem.title,
            content: winner.content,
            checklistContent: winner.checklistContent !== undefined ? winner.checklistContent : sanitizedItem.checklistContent,
            noteType: winner.noteType || sanitizedItem.noteType,
            pinned: winner.pinned !== undefined ? winner.pinned : sanitizedItem.pinned,
            color: winner.color || sanitizedItem.color,
            tags: winner.tags || sanitizedItem.tags,
            images: (winner.images && winner.images.length > 0) ? winner.images : existingCached.images,
          });
        }
      }

      const mergedList = Array.from(mergedMap.values());
      saveLocalStorageNotes(mergedList);
      return this.sortNotes(mergedList);
    }

    // Fallback to cache if IDB is empty or offline
    return this.sortNotes(cached);
  },

  /**
   * Self-Healing Migration: Automatically repairs legacy blob: URLs in notes & attachments.
   * Converts raw Blobs from STORES.ATTACHMENTS into permanent base64 data URLs via FileReader,
   * and replaces broken blob: URLs in note content and image attachments.
   */
  async selfHealBlobImages(): Promise<{ healedNotes: number; healedAttachments: number }> {
    let healedNotes = 0;
    let healedAttachments = 0;

    if (typeof window === 'undefined') return { healedNotes, healedAttachments };

    try {
      // 1. Scan and heal STORES.ATTACHMENTS
      const attachments = await idbGetAll<any>(STORES.ATTACHMENTS);
      const attachmentMap = new Map<string, string>();

      for (const att of attachments) {
        let dataUrl = att.dataUrl;
        if (!dataUrl && att.blob instanceof Blob) {
          try {
            dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(att.blob);
            });
            att.dataUrl = dataUrl;
            await idbPut(STORES.ATTACHMENTS, att);
            healedAttachments++;
          } catch (_) {}
        }
        if (dataUrl) {
          if (att.id) attachmentMap.set(att.id, dataUrl);
          if (att.name) attachmentMap.set(att.name, dataUrl);
        }
      }

      // 2. Scan and heal STORES.NOTES
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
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

    // Anti-loss guard: If existing note has content (> 0) and incoming content is undefined or empty string,
    // ensure we don't accidentally wipe existing content unless explicit clear flag is provided or note is checklist
    const incomingType = data.noteType ?? existing?.noteType;
    let contentToSave = data.content !== undefined ? data.content : (existing?.content ?? '');
    if (
      incomingType !== 'checklist' &&
      existing &&
      existing.content &&
      existing.content.trim().length > 0 &&
      (contentToSave === '' || contentToSave === '<p><br></p>') &&
      data.content !== ''
    ) {
      contentToSave = existing.content;
    }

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
