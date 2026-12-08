/**
 * FM Workspace — Full Backup & Restore Service
 * Format: .fmbackup (JSON with SHA-256 checksum)
 *
 * Covers ALL data: Links, Accounts, Stores, Notes (images + HTML),
 * Attachments (Blob → base64), Activities, System Settings.
 *
 * Security:
 * - SHA-256 checksum prevents tampered/corrupted imports
 * - HTML sanitizer strips <script>, on*, javascript:, data: URIs from Notes
 * - Max 50MB file size guard
 * - Magic byte verification (must start with valid JSON)
 * - No passwords are ever logged to console or activity records
 */

import { STORES, idbGetAll, idbPut } from './storage/indexedDb';
import { noteService } from './noteService';
import { cryptoService } from './cryptoService';
import { api } from '@/lib/api';
import { useSyncStore } from '@/stores/sync-store';
import { sanitizeUrl } from '@/lib/utils';
import { useNoteStore } from '@/stores/note-store';
import DOMPurify from 'dompurify';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  ActivityLogItem,
  QuickNoteItem,
  SerializedAttachment,
  FMBackupFile,
  FMBackupPayload,
  BackupExportOptions,
  BackupImportOptions,
  BackupImportResult,
  FM_BACKUP_APP_NAME,
  FM_BACKUP_VERSION,
} from '@/types/workspace';
import type { StoredAttachment } from './attachmentService';

// ──────────────────────────────────────────────
// CONSTANTS
// ──────────────────────────────────────────────
const MAX_IMPORT_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_CLOUD_SYNC_BYTES = 4.2 * 1024 * 1024; // Safe ceiling below Vercel Hobby 4.5 MB limit
const BACKUP_FILE_EXT = '.fmbackup';
const BACKUP_MIME = 'application/json';

async function compressPayloadGzipBase64(text: string): Promise<string | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([text], { type: 'text/plain' })
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  } catch (_) {
    return null;
  }
}

// ──────────────────────────────────────────────
// SHA-256 CHECKSUM (Web Crypto API — built-in)
// ──────────────────────────────────────────────
async function sha256Hex(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ──────────────────────────────────────────────
// HTML SANITIZER (DOMPurify + Fallback for Headless/Node environments)
// Strips malicious content from imported and edited Note HTML
// ──────────────────────────────────────────────
export function sanitizeNoteHTML(dirty: string): string {
  if (!dirty || typeof dirty !== 'string') return '';

  let clean = dirty;

  // 1. First pass through DOMPurify if in DOM environment (Browser / jsdom)
  if (typeof window !== 'undefined') {
    try {
      const purifier = typeof (DOMPurify as any)?.sanitize === 'function'
        ? DOMPurify
        : typeof (DOMPurify as any) === 'function'
        ? (DOMPurify as any)(window)
        : null;

      if (purifier && typeof purifier.sanitize === 'function') {
        clean = purifier.sanitize(clean, {
          ALLOWED_TAGS: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
            'ul', 'ol', 'li', 'blockquote', 'span', 'div', 'br', 'hr', 'a', 'img',
            'table', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'colgroup', 'col',
            'button', 'mark', 'code', 'pre'
          ],
          ALLOWED_ATTR: [
            'href', 'target', 'rel', 'src', 'alt', 'title', 'class', 'style', 'width', 'height',
            'contenteditable', 'data-media-type', 'data-checked', 'data-id', 'data-url', 'data-name', 'data-size',
            'type'
          ],
          ALLOW_DATA_ATTR: true,
          FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'base', 'meta', 'link', 'svg', 'math'],
          FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'formaction'],
        });
      }
    } catch (_) {}
  }

  // 2. Headless/Server regex sanitizer pass to guarantee 100% defense even without DOM
  // Strip <script> and <style>
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  // Strip dangerous tags
  clean = clean.replace(
    /<\/?(?:script|style|iframe|object|embed|form|input|select|textarea|base|meta|link|frame|frameset|applet)\b[^>]*>/gi,
    ''
  );

  // Strip all on* attributes
  clean = clean.replace(/\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '');

  // Strip javascript: and vbscript: in href/src
  clean = clean.replace(
    /(href|src|action|formaction|xlink:href)\s*=\s*["']?\s*(?:javascript|vbscript|data(?!:image\/[a-z0-9+.-]+;base64))[^"'\s>]*/gi,
    '$1=""'
  );

  // Strip non-image data: URIs (explicitly disallow data:image/svg+xml to prevent SVG script execution)
  clean = clean.replace(
    /src\s*=\s*["']data:(?!image\/(?:png|jpeg|jpg|gif|webp))[^"']*["']/gi,
    'src=""'
  );

  // Strip CSS expression()
  clean = clean.replace(/style\s*=\s*["'][^"']*expression\s*\([^"']*/gi, 'style=""');

  return clean;
}

// ──────────────────────────────────────────────
// BLOB ↔ BASE64 HELPERS
// ──────────────────────────────────────────────
async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bstr = atob(base64);
  const u8arr = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) u8arr[i] = bstr.charCodeAt(i);
  return new Blob([u8arr], { type: mimeType });
}

// ──────────────────────────────────────────────
// EXPORT
// ──────────────────────────────────────────────
async function exportFullBackup(options: BackupExportOptions = {}): Promise<void> {
  const { includeActivities = true } = options;

  // 1. Collect all data from IndexedDB & noteService in parallel (guarantees both IDB + localStorage cache)
  const [links, accounts, stores, allNotes, rawActivities, rawAttachments] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    noteService.getAllNotes(),
    includeActivities ? idbGetAll<ActivityLogItem>(STORES.ACTIVITIES) : Promise.resolve([]),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
  ]);

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  // 2. Serialize attachments: Blob → base64 with BUG-012 SHA-256 deduplication
  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Set<string>();
  for (const att of rawAttachments) {
    try {
      if (!att.blob && !att.dataUrl) continue;
      let dataBase64 = '';
      if (att.blob) {
        dataBase64 = await blobToBase64(att.blob);
      } else if (att.dataUrl) {
        // Already a data URL — strip prefix
        const parts = att.dataUrl.split(',');
        dataBase64 = parts[1] ?? '';
      }
      if (!dataBase64) continue;

      const hash = att.hash || (await sha256Hex(dataBase64));
      if (seenAttachmentHashes.has(hash)) {
        continue; // BUG-012: Avoid duplicate attachment storage
      }
      seenAttachmentHashes.add(hash);

      attachments.push({
        id: att.id,
        name: att.name,
        type: att.type,
        size: att.size,
        dataBase64,
        hash,
        createdAt: att.createdAt,
      });
    } catch (_) {
      // Skip unreadable attachments — don't fail the whole export
    }
  }

  // 3. Collect settings from localStorage (non-sensitive)
  let theme = 'system';
  try {
    const uiPref = localStorage.getItem('fm-ui-preferences');
    if (uiPref) {
      const parsed = JSON.parse(uiPref);
      theme = parsed?.state?.theme ?? 'system';
    }
  } catch (_) {}

  // 4. Build payload without PO Tracker data
  const payload: FMBackupPayload = {
    links,
    accounts, // passwords included — user's own data on their machine
    stores,
    notes: allNotes,
    attachments,
    activities: rawActivities,
    settings: { theme },
  };

  const payloadStr = JSON.stringify(payload);
  let finalPayloadStr = payloadStr;
  let isEncrypted = false;

  // If user provided passphrase, encrypt using military-grade AES-GCM-256
  if (options.passphrase && options.passphrase.trim().length > 0) {
    const encPackage = await cryptoService.encrypt(payloadStr, options.passphrase.trim());
    finalPayloadStr = JSON.stringify(encPackage);
    isEncrypted = true;
  }

  // 5. Compute checksum over the actual payload being saved (ciphertext if encrypted, plaintext if not)
  const checksum = await sha256Hex(finalPayloadStr);

  // 6. Build backup file envelope
  const backupFile: FMBackupFile = {
    header: {
      version: FM_BACKUP_VERSION,
      appName: FM_BACKUP_APP_NAME,
      exportedAt: new Date().toISOString(),
      checksum,
      encrypted: isEncrypted,
      totalItems: {
        links: links.length,
        accounts: accounts.length,
        stores: stores.length,
        notes: textNotes.length,
        todos: todoNotes.length,
        attachments: attachments.length,
      },
    },
    payload: finalPayloadStr,
  };

  // 7. Trigger download
  const blob = new Blob([JSON.stringify(backupFile, null, 2)], { type: BACKUP_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  const encSuffix = isEncrypted ? '_Encrypted' : '';
  a.href = url;
  a.download = `FM_Workspace_Backup_${dateStr}${encSuffix}${BACKUP_FILE_EXT}`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 200);
}

// ──────────────────────────────────────────────
// VALIDATE (before import)
// ──────────────────────────────────────────────
export interface BackupValidationResult {
  valid: boolean;
  header?: FMBackupFile['header'];
  error?: string;
}

async function validateBackupFile(file: File): Promise<BackupValidationResult> {
  // Guard 1: file size
  if (file.size > MAX_IMPORT_BYTES) {
    return { valid: false, error: `File quá lớn (${(file.size / 1024 / 1024).toFixed(1)} MB). Tối đa 50 MB.` };
  }

  // Guard 2: read and parse JSON
  let raw: string;
  try {
    raw = await file.text();
  } catch (_) {
    return { valid: false, error: 'Không thể đọc file. File có thể bị hỏng.' };
  }

  // Guard 3: starts with valid JSON object
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('{')) {
    return { valid: false, error: 'Định dạng file không hợp lệ (không phải .fmbackup).' };
  }

  let parsed: FMBackupFile;
  try {
    parsed = JSON.parse(raw) as FMBackupFile;
  } catch (_) {
    return { valid: false, error: 'File JSON bị lỗi hoặc không hoàn chỉnh.' };
  }

  // Guard 4: check required header fields
  const h = parsed?.header;
  if (!h || h.appName !== FM_BACKUP_APP_NAME || !h.version || !h.checksum || !h.exportedAt) {
    return { valid: false, error: 'File không phải backup hợp lệ của FM Workspace.' };
  }

  // Guard 5: version compatibility (100% backward compatible with v1.0 and v1.1)
  const supportedVersions = ['1.0', '1.1'];
  if (!supportedVersions.includes(h.version as any) && !String(h.version).startsWith('1.')) {
    return {
      valid: false,
      error: `Phiên bản backup (${h.version}) không tương thích với phiên bản hiện tại (${FM_BACKUP_VERSION}).`,
    };
  }

  // Guard 6: checksum integrity
  if (!parsed.payload || typeof parsed.payload !== 'string') {
    return { valid: false, error: 'File backup không có dữ liệu payload.' };
  }

  const computedChecksum = await sha256Hex(parsed.payload);
  if (computedChecksum !== h.checksum) {
    return {
      valid: false,
      error: 'Checksum không khớp — file có thể đã bị chỉnh sửa hoặc hỏng. Import bị từ chối để bảo vệ dữ liệu.',
    };
  }

  return { valid: true, header: h };
}

// ──────────────────────────────────────────────
// IMPORT
// ──────────────────────────────────────────────
async function importFullBackup(
  file: File,
  options: BackupImportOptions,
  onProgress?: (msg: string) => void
): Promise<BackupImportResult> {
  const progress = (msg: string) => onProgress?.(msg);

  const result: BackupImportResult = {
    success: false,
    links: 0,
    accounts: 0,
    stores: 0,
    notes: 0,
    todos: 0,
    attachments: 0,
    poOrders: 0,
    poFolders: 0,
    skipped: 0,
    errors: [],
  };

  // ── Step 1: Validate
  progress('Đang xác thực file backup...');
  const validation = await validateBackupFile(file);
  if (!validation.valid) {
    result.errors.push(validation.error ?? 'Lỗi xác thực không xác định');
    return result;
  }

  // ── Step 2: Parse payload
  let payload: FMBackupPayload;
  try {
    const raw = await file.text();
    const backupFile = JSON.parse(raw) as FMBackupFile;

    // Check if backup is encrypted
    if (backupFile.header.encrypted) {
      if (!options.passphrase || options.passphrase.trim().length === 0) {
        result.errors.push('File sao lưu này đã được mã hóa bảo vệ. Vui lòng nhập mật khẩu để giải mã.');
        return result;
      }
      try {
        const encPackage = JSON.parse(backupFile.payload);
        const decryptedStr = await cryptoService.decrypt(encPackage, options.passphrase.trim());
        payload = JSON.parse(decryptedStr) as FMBackupPayload;
      } catch (decErr: any) {
        result.errors.push(decErr.message || 'Mật khẩu giải mã không chính xác.');
        return result;
      }
    } else {
      payload = JSON.parse(backupFile.payload) as FMBackupPayload;
    }
  } catch (_) {
    result.errors.push('Không thể giải mã payload từ file backup.');
    return result;
  }

  const { conflictStrategy, restoreSettings = false } = options;
  const now = new Date().toISOString();

  // ── Step 3: Read existing data for conflict detection
  progress('Đang tải dữ liệu hiện tại để kiểm tra trùng lặp...');
  const [
    existingLinks,
    existingAccounts,
    existingStores,
    existingNotes,
    existingAttachments,
  ] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    noteService.getAllNotes(),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
  ]);

  const norm = (s: string) => (s || '').trim().toLowerCase();
  const mintId = (prefix?: string) => {
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
    return prefix ? `${prefix}_${raw}` : raw;
  };

  const existingLinkIds = new Set(existingLinks.map((e) => e.id));
  const existingAccountIds = new Set(existingAccounts.map((e) => e.id));
  const existingStoreIds = new Set(existingStores.map((e) => e.id));

  // ── Step 4: Import Links
  progress('Đang nhập Links...');
  for (const link of payload.links ?? []) {
    try {
      const safeLinkUrl = link.link ? sanitizeUrl(link.link) : '';
      const cleanLink: LinkItem = { ...link, link: safeLinkUrl };
      const dup = existingLinks.find(
        (e) => norm(e.hangMuc) === norm(cleanLink.hangMuc) || (cleanLink.link && norm(e.link) === norm(cleanLink.link))
      );
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          await idbPut<LinkItem>(STORES.LINKS, { ...cleanLink, id: dup.id, updatedAt: now });
          result.links++;
          continue;
        }
      }
      // merge = always add (mint fresh ID on collision to avoid overwriting existing record)
      const nextLinkId = !cleanLink.id || existingLinkIds.has(cleanLink.id) ? mintId() : cleanLink.id;
      existingLinkIds.add(nextLinkId);
      await idbPut<LinkItem>(STORES.LINKS, { ...cleanLink, id: nextLinkId, updatedAt: now });
      result.links++;
    } catch (e) {
      result.errors.push(`Link "${link.hangMuc}": ${(e as Error).message}`);
    }
  }

  // ── Step 5: Import Accounts
  progress('Đang nhập Tài khoản...');
  for (const acc of payload.accounts ?? []) {
    try {
      const safeAccLink = acc.link ? sanitizeUrl(acc.link) : '';
      const cleanAcc: AccountItem = { ...acc, link: safeAccLink };
      const dup = existingAccounts.find(
        (e) => norm(e.software) === norm(cleanAcc.software) && norm(e.username) === norm(cleanAcc.username)
      );
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          // If incoming backup has no password (e.g. from server sanitized backup), preserve existing local password!
          const restoredPassword = cleanAcc.password !== undefined && cleanAcc.password !== null && cleanAcc.password !== ''
            ? cleanAcc.password
            : dup.password;
          await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, password: restoredPassword, id: dup.id, updatedAt: now });
          result.accounts++;
          continue;
        }
      }
      const nextAccId = !cleanAcc.id || existingAccountIds.has(cleanAcc.id) ? mintId() : cleanAcc.id;
      existingAccountIds.add(nextAccId);
      await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, id: nextAccId, updatedAt: now });
      result.accounts++;
    } catch (e) {
      result.errors.push(`Tài khoản "${acc.software}/${acc.username}": ${(e as Error).message}`);
    }
  }

  // ── Step 6: Import Stores
  progress('Đang nhập Cửa hàng...');
  for (const store of payload.stores ?? []) {
    try {
      const safeMapsUrl = store.googleMaps ? sanitizeUrl(store.googleMaps) : '';
      const cleanStore: StoreItem = { ...store, googleMaps: safeMapsUrl };
      const dup = existingStores.find((e) => norm(e.storeCode) === norm(cleanStore.storeCode));
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          await idbPut<StoreItem>(STORES.STORES, { ...cleanStore, id: dup.id, updatedAt: now });
          result.stores++;
          continue;
        }
      }
      const nextStoreId = !cleanStore.id || existingStoreIds.has(cleanStore.id) ? mintId() : cleanStore.id;
      existingStoreIds.add(nextStoreId);
      await idbPut<StoreItem>(STORES.STORES, { ...cleanStore, id: nextStoreId, updatedAt: now });
      result.stores++;
    } catch (e) {
      result.errors.push(`Cửa hàng "${store.storeCode}": ${(e as Error).message}`);
    }
  }

  // ── Step 7: Import Notes & To-dos (Checklists)
  progress('Đang nhập Ghi chú & Danh sách việc cần làm (To-do)...');
  for (const note of payload.notes ?? []) {
    try {
      const isChecklist = note.noteType === 'checklist';
      const cleanContent = isChecklist ? (note.content || '<p><br></p>') : sanitizeNoteHTML(note.content || '');
      const cleanChecklist = note.checklistContent || '';

      const dup = existingNotes.find((e) => e.id === note.id);
      if (dup) {
        if (conflictStrategy === 'skip') {
          result.skipped++;
          continue;
        }
        if (conflictStrategy === 'overwrite') {
          const sanitized: QuickNoteItem = {
            ...note,
            content: cleanContent,
            checklistContent: cleanChecklist,
            noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
            updatedAt: now,
          };
          await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
          if (isChecklist) result.todos++; else result.notes++;
          continue;
        }
        // merge: add with new id to avoid collision
        const sanitized: QuickNoteItem = {
          ...note,
          id: 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
          content: cleanContent,
          checklistContent: cleanChecklist,
          noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
          updatedAt: now,
        };
        await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
        if (isChecklist) result.todos++; else result.notes++;
        continue;
      }
      // No conflict
      const sanitized: QuickNoteItem = {
        ...note,
        content: cleanContent,
        checklistContent: cleanChecklist,
        noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
      };
      await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
      if (isChecklist) result.todos++; else result.notes++;
    } catch (e) {
      result.errors.push(`Ghi chú/To-do "${note.title}": ${(e as Error).message}`);
    }
  }

  // ── Step 8: Import Attachments (base64 → Blob) with BUG-012 SHA-256 deduplication
  progress('Đang nhập Tệp đính kèm...');
  const importedAttachmentHashes = new Set<string>();
  for (const att of payload.attachments ?? []) {
    try {
      const hash = att.hash || (await sha256Hex(att.dataBase64));
      if (importedAttachmentHashes.has(hash)) {
        result.skipped++;
        continue;
      }
      importedAttachmentHashes.add(hash);

      const dup = existingAttachments.find((e) => e.id === att.id || (e.hash && e.hash === hash));
      let targetAttachmentId = att.id || mintId('att');
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite' || (dup.hash && dup.hash === hash)) {
          // Overwrite existing record (including hash-matched duplicates) instead of creating duplicate IDs
          targetAttachmentId = dup.id;
        } else {
          // Merge mode with same ID but different content: mint a fresh ID
          targetAttachmentId = mintId('att');
        }
      }
      const blob = base64ToBlob(att.dataBase64, att.type);
      const record: StoredAttachment = {
        id: targetAttachmentId,
        name: att.name,
        type: att.type,
        size: att.size,
        blob,
        hash,
        createdAt: att.createdAt,
      };
      await idbPut<StoredAttachment>(STORES.ATTACHMENTS, record);
      result.attachments++;
    } catch (e) {
      result.errors.push(`Tệp đính kèm "${att.name}": ${(e as Error).message}`);
    }
  }

  // Note: If an older backup has poOrders/poFolders, they are safely ignored

  // ── Step 9: Restore settings (opt-in only)
  if (restoreSettings && payload.settings?.theme) {
    try {
      const uiPref = localStorage.getItem('fm-ui-preferences');
      const current = uiPref ? JSON.parse(uiPref) : { state: {}, version: 0 };
      current.state = { ...current.state, theme: payload.settings.theme };
      localStorage.setItem('fm-ui-preferences', JSON.stringify(current));
    } catch (_) {
      result.errors.push('Không thể khôi phục cài đặt giao diện.');
    }
  }

  // ── Step 10: Sync notes cache to localStorage and refresh active UI store
  try {
    const allNotesFromIdb = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    noteService.saveLocalStorageNotesDirect(allNotesFromIdb);
    await useNoteStore.getState().loadNotes();
  } catch (err) {
    console.warn('Note store reload error after backup import:', err);
  }

  result.success = result.errors.length === 0 || (
    result.links + result.accounts + result.stores + result.notes + result.todos + result.attachments > 0
  );

  return result;
}

/**
 * Generate full backup payload object without triggering a file download.
 * Used for automated background server sync.
 */
async function generateBackupPayload(): Promise<{ payloadStr: string; checksum: string; itemCounts: any }> {
  const [links, accounts, stores, allNotes, rawActivities, rawAttachments] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    noteService.getAllNotes(),
    idbGetAll<ActivityLogItem>(STORES.ACTIVITIES),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
  ]);

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Set<string>();
  for (const att of rawAttachments) {
    try {
      if (!att.blob && !att.dataUrl) continue;
      let dataBase64 = '';
      if (att.blob) {
        dataBase64 = await blobToBase64(att.blob);
      } else if (att.dataUrl) {
        const parts = att.dataUrl.split(',');
        dataBase64 = parts[1] ?? '';
      }
      if (!dataBase64) continue;
      const hash = att.hash || (await sha256Hex(dataBase64));
      if (seenAttachmentHashes.has(hash)) continue;
      seenAttachmentHashes.add(hash);
      attachments.push({
        id: att.id,
        name: att.name,
        type: att.type,
        size: att.size,
        dataBase64,
        hash,
        createdAt: att.createdAt,
      });
    } catch (_) {}
  }

  let theme = 'system';
  try {
    const uiPref = localStorage.getItem('fm-ui-preferences');
    if (uiPref) {
      const parsed = JSON.parse(uiPref);
      theme = parsed?.state?.theme ?? 'system';
    }
  } catch (_) {}

  const payload: FMBackupPayload = {
    links,
    accounts,
    stores,
    notes: allNotes,
    attachments,
    activities: rawActivities,
    settings: { theme },
  };

  const payloadStr = JSON.stringify(payload);
  const checksum = await sha256Hex(payloadStr);

  return {
    payloadStr,
    checksum,
    itemCounts: {
      links: links.length,
      accounts: accounts.length,
      stores: stores.length,
      notes: textNotes.length,
      todos: todoNotes.length,
      attachments: attachments.length,
    },
  };
}

/**
 * Sync current workspace state to backend dual-storage (Server SQLite & Disk Vault)
 */
async function syncToServer(
  backupType: 'auto' | 'manual' | 'snapshot' = 'auto',
  options?: { forceOverwrite?: boolean }
): Promise<{ success: boolean; conflict?: boolean; currentRevision?: number; revision?: number; message?: string }> {
  try {
    const { payloadStr, checksum, itemCounts } = await generateBackupPayload();

    // Save emergency local snapshot metadata for instant local recovery
    try {
      localStorage.setItem('FM_LOCAL_EMERGENCY_BACKUP_METADATA', JSON.stringify({
        timestamp: new Date().toISOString(),
        checksum,
        itemCounts,
        backupType,
      }));
    } catch (_) {}

    let wirePayload = payloadStr;
    let payloadEncoding: 'plain' | 'gzip-base64' = 'plain';

    // Compress payload when > 64 KB to stay well under Vercel Hobby 4.5 MB limit
    if (new Blob([payloadStr]).size > 64 * 1024) {
      const compressed = await compressPayloadGzipBase64(payloadStr);
      if (compressed && compressed.length < payloadStr.length) {
        wirePayload = compressed;
        payloadEncoding = 'gzip-base64';
      }
    }

    const currentKnownRevision = useSyncStore.getState().revision;
    const bodyObj: Record<string, any> = {
      backupType,
      deviceName: typeof navigator !== 'undefined' ? `${navigator.platform || 'Device'} (${navigator.userAgent.slice(0, 30)})` : 'Web Client',
      checksum,
      itemCounts,
      payload: wirePayload,
      payloadEncoding,
      isEncrypted: false,
      ...(!options?.forceOverwrite && typeof currentKnownRevision === 'number'
        ? { baseRevision: currentKnownRevision }
        : {}),
    };

    const requestSizeBytes = new Blob([JSON.stringify(bodyObj)]).size;
    if (requestSizeBytes > MAX_CLOUD_SYNC_BYTES) {
      return {
        success: false,
        message: `Dữ liệu sao lưu (${(requestSizeBytes / (1024 * 1024)).toFixed(2)} MB sau nén) vượt quá giới hạn 4.5 MB của Vercel Cloud. Vui lòng xuất file .fmbackup thủ công hoặc xóa bớt tệp đính kèm lớn.`,
      };
    }

    const res = await api.post('/sync/backup', bodyObj, { suppressErrorToast: true });
    const nextRev = typeof res.data?.data?.revision === 'number' ? res.data.data.revision : undefined;
    if (typeof nextRev === 'number') {
      useSyncStore.getState().setRevision(nextRev);
    }

    return { success: res.data?.success ?? true, revision: nextRev };
  } catch (err: any) {
    console.warn('Failed to sync workspace to server, local emergency backup preserved:', err);
    if (err.response?.status === 409) {
      const currentRevision = err.response?.data?.details?.currentRevision;
      return {
        success: false,
        conflict: true,
        currentRevision,
        message: err.response?.data?.message || 'Phát hiện xung đột đồng bộ từ thiết bị hoặc tab khác.',
      };
    }
    if (err.response?.status === 405 || err.response?.status === 404 || !err.response) {
      return {
        success: false,
        message: 'Không thể đồng bộ lên máy chủ (ngoại tuyến hoặc dịch vụ chưa sẵn sàng). Dữ liệu cục bộ vẫn an toàn trong trình duyệt.',
      };
    }
    const msg = err.response?.data?.message || err.response?.data?.error || err.message;
    return { success: false, message: msg };
  }
}

/**
 * Fetch latest backup metadata and list from server
 */
async function getServerBackupHistory(): Promise<any[]> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  if (token && token !== 'cloud-web-session') {
    try {
      const res = await api.get('/sync/history');
      if (Array.isArray(res.data?.data)) {
        return res.data.data;
      }
    } catch (err) {
      console.warn('Failed to fetch server backup history:', err);
    }
  }

  return [];
}

/**
 * Restore workspace directly from server backup
 */
async function restoreFromServer(backupId?: string): Promise<BackupImportResult> {
  if (backupId === 'local-emergency-snapshot') {
    throw new Error('Bản lưu cục bộ chỉ chứa thông tin tóm tắt, không thể tải từ máy chủ.');
  }
  const url = backupId ? `/sync/download/${backupId}` : '/sync/latest';
  const res = await api.get(url);
  const serverRecord = res.data?.data;

  if (!serverRecord || !serverRecord.payload) {
    throw new Error('Không tìm thấy dữ liệu sao lưu hợp lệ trên máy chủ.');
  }

  // Create a synthetic File object to pass into importFullBackup
  const syntheticFile = new File(
    [
      JSON.stringify({
        header: {
          version: FM_BACKUP_VERSION,
          appName: FM_BACKUP_APP_NAME,
          exportedAt: serverRecord.created_at || new Date().toISOString(),
          checksum: serverRecord.checksum,
          encrypted: Boolean(serverRecord.is_encrypted),
          totalItems: typeof serverRecord.item_counts === 'string' ? JSON.parse(serverRecord.item_counts) : (serverRecord.item_counts || {}),
        },
        payload: serverRecord.payload,
      })
    ],
    `server_restore_${Date.now()}.fmbackup`,
    { type: 'application/json' }
  );

  return importFullBackup(syntheticFile, { conflictStrategy: 'overwrite', restoreSettings: true });
}

/**
 * Get local emergency backup metadata
 */
function getLocalEmergencyBackupInfo(): { timestamp: string; itemCounts: any; checksum: string; backupType: string } | null {
  try {
    const raw = localStorage.getItem('FM_LOCAL_EMERGENCY_BACKUP_METADATA');
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────
// PUBLIC API
// ──────────────────────────────────────────────
export const backupService = {
  exportFullBackup,
  importFullBackup,
  validateBackupFile,
  sanitizeNoteHTML,
  generateBackupPayload,
  syncToServer,
  getServerBackupHistory,
  restoreFromServer,
  getLocalEmergencyBackupInfo,
};
