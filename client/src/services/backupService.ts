import { recordBackupTimestamp } from './backupHealth';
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

import { STORES, idbGetAll, idbPut, idbBulkPut, idbClear } from './storage/indexedDb';
import { noteService } from './noteService';
import { registerSnapshotPayloadProvider } from './autoBackupManager';
import { cryptoService } from './cryptoService';
import { sealSecret, unsealSecret } from './localSecretVault';
import { sanitizeUrl } from '@/lib/utils';
import { useNoteStore } from '@/stores/note-store';
import { useUiStore, type Theme } from '@/stores/ui-store';
import DOMPurify from 'dompurify';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  SupplierItem,
  ProcurementIssueItem,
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
const MAX_JSON_DEPTH = 20;
const BACKUP_FILE_EXT = '.fmbackup';
const BACKUP_MIME = 'application/json';
const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_THEMES = new Set<Theme>(['light', 'dark', 'auto_time', 'system']);

/**
 * Rewrite all `data-file-id="..."` (and single-quoted) references inside note HTML
 * according to an `oldId -> newId` remap table so attachments never break after dedup or merge.
 */
export function rewriteAttachmentIdsInHtml(html: string, idMap: Map<string, string>): string {
  if (!html || typeof html !== 'string' || idMap.size === 0) return html;
  return html.replace(/\bdata-file-id=(["'])([^"']+)\1/gi, (match, quote: string, oldId: string) => {
    const nextId = idMap.get(oldId);
    return nextId ? `data-file-id=${quote}${nextId}${quote}` : match;
  });
}

/**
 * Rewrite `data-file-id` references in note HTML and matching image IDs across a list of notes.
 */
export function rewriteNotesAttachmentIds(notes: QuickNoteItem[], idMap: Map<string, string>): QuickNoteItem[] {
  if (idMap.size === 0) return notes;
  return notes.map((note) => {
    const nextContent = rewriteAttachmentIdsInHtml(note.content, idMap);
    let imagesChanged = false;
    const nextImages = Array.isArray(note.images)
      ? note.images.map((img) => {
          const remapped = img?.id ? idMap.get(img.id) : undefined;
          if (remapped && remapped !== img.id) {
            imagesChanged = true;
            return { ...img, id: remapped };
          }
          return img;
        })
      : note.images;

    if (nextContent === note.content && !imagesChanged) return note;
    return {
      ...note,
      content: nextContent,
      ...(imagesChanged ? { images: nextImages } : {}),
    };
  });
}

const SENSITIVE_SETTINGS_KEY_RE = /api.?key|secret|password|smtp|token|pin|recovery|vault/i;

export function collectExportSettings(): FMBackupPayload['settings'] & Record<string, unknown> {
  let theme: string = 'system';
  const extraSettings: Record<string, unknown> = {};

  try {
    const liveTheme = useUiStore.getState()?.theme;
    if (typeof liveTheme === 'string' && ALLOWED_THEMES.has(liveTheme as Theme)) {
      theme = liveTheme;
    }
  } catch (_) {}

  try {
    if (typeof localStorage !== 'undefined') {
      const uiPref = localStorage.getItem('fm-ui-preferences');
      if (uiPref) {
        const parsed = safeJsonParse<any>(uiPref);
        if (parsed?.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state)) {
          for (const [k, v] of Object.entries(parsed.state)) {
            if (!DANGEROUS_PROTO_KEYS.has(k) && !SENSITIVE_SETTINGS_KEY_RE.test(k) && v !== undefined) {
              extraSettings[k] = v;
            }
          }
          if (typeof parsed.state.theme === 'string' && ALLOWED_THEMES.has(parsed.state.theme as Theme)) {
            theme = parsed.state.theme;
          }
        }
      }
    }
  } catch (_) {}

  return { ...extraSettings, theme };
}

/**
 * Enforce commercial backup security policy for Account passwords:
 * - When `includeAccountPasswords` is true (default), a non-empty passphrase is REQUIRED
 *   so plaintext passwords are NEVER written to an unencrypted .fmbackup file.
 * - When encrypted, passwords are unsealed from the local device vault so the AES-GCM-256
 *   encrypted backup remains portable across devices.
 * - When `includeAccountPasswords` is false, all account password fields are stripped.
 */
export async function prepareAccountsForBackup(
  rawAccounts: AccountItem[],
  options: Pick<BackupExportOptions, 'includeAccountPasswords' | 'passphrase'> = {}
): Promise<AccountItem[]> {
  const includeAccountPasswords = options.includeAccountPasswords !== false;
  const hasPassphrase = Boolean(options.passphrase && options.passphrase.trim().length > 0);

  if (includeAccountPasswords && !hasPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm mật khẩu tài khoản. Hãy nhập mật khẩu bảo vệ hoặc bỏ chọn "Kèm mật khẩu tài khoản".'
    );
  }

  if (!includeAccountPasswords) {
    return rawAccounts.map((acc) => ({ ...acc, password: '' }));
  }

  return Promise.all(
    rawAccounts.map(async (acc) => {
      let plainPassword = '';
      if (acc.password) {
        try {
          plainPassword = await unsealSecret(acc.password);
        } catch {
          plainPassword = '';
        }
      }
      return { ...acc, password: plainPassword };
    })
  );
}

function assertSafeJsonDepth(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new Error('Cấu trúc dữ liệu JSON quá sâu hoặc không hợp lệ.');
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeJsonDepth(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    assertSafeJsonDepth((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function safeJsonParse<T = unknown>(raw: string): T {
  const parsed = JSON.parse(raw, (key, value) => {
    if (DANGEROUS_PROTO_KEYS.has(key)) return undefined;
    return value;
  });
  assertSafeJsonDepth(parsed);
  return parsed as T;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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

function decodeHtmlEntitiesForSchemeCheck(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/[\u0000-\u0020\u007F-\u009F\u200B-\u200D\uFEFF]+/g, '')
    .toLowerCase();
}

function isDangerousUriValue(rawVal: string): boolean {
  const normalized = decodeHtmlEntitiesForSchemeCheck(rawVal);
  if (!normalized) return false;
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('file:') ||
    normalized.startsWith('blob:')
  ) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    // Only allow safe raster image data URIs (explicitly disallow data:image/svg+xml and data:text/html)
    return !/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(normalized);
  }
  return false;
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
            'svg', 'line', 'path', 'circle', 'rect', 'polyline', 'polygon', 'button', 'mark', 'code', 'pre'
          ],
          ALLOWED_ATTR: [
            'href', 'target', 'rel', 'src', 'alt', 'title', 'class', 'style', 'width', 'height',
            'contenteditable', 'data-media-type', 'data-checked', 'data-id', 'data-url', 'data-name', 'data-size',
            'data-file-id', 'data-file-url', 'data-file-name', 'data-file-ext', 'data-file-size', 'download',
            'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill', 'viewBox', 'type',
            'x1', 'y1', 'x2', 'y2', 'd', 'cx', 'cy', 'r', 'x', 'y', 'rx', 'ry', 'points'
          ],
          ALLOW_DATA_ATTR: true,
          FORBID_TAGS: [
            'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea',
            'base', 'meta', 'link', 'frame', 'frameset', 'applet', 'template', 'noscript', 'marquee',
            'math', 'mtext', 'mglyph', 'malignmark', 'annotation-xml',
            'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'use', 'handler', 'discard', 'feimage'
          ],
          FORBID_ATTR: [
            'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onbegin', 'onend',
            'onanimationstart', 'ontoggle', 'formaction', 'srcdoc', 'xlink:href', 'dynsrc', 'lowsrc'
          ],
        });
      }
    } catch (_) {}
  }

  // 2. Headless/Defense-in-depth sanitizer pass to guarantee 100% defense even without DOM
  // Strip dangerous block tags including their inner contents
  clean = clean.replace(/<(script|style|math|foreignobject|noscript|template|iframe|object|applet)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // Strip any remaining dangerous opening/closing/self-closing tags (HTML, SVG animation/use, MathML)
  clean = clean.replace(
    /<\/?(?:script|style|iframe|object|embed|form|input|select|textarea|base|meta|link|frame|frameset|applet|template|noscript|marquee|math|mtext|mglyph|malignmark|annotation-xml|foreignobject|animate|animatetransform|animatemotion|set|use|handler|discard|feimage)\b[^>]*>/gi,
    ''
  );

  // Strip all on* event handler attributes and dangerous attributes (srcdoc, xlink:href, formaction, dynsrc, lowsrc)
  clean = clean.replace(
    /\s+(?:on[a-z0-9_-]+|srcdoc|xlink:href|formaction|dynsrc|lowsrc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi,
    ''
  );

  // Inspect and neutralize dangerous URI schemes in href/src/action (handles entity encoding, whitespace, data:image/svg+xml)
  clean = clean.replace(
    /\b(href|src|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (fullMatch, attrName: string, dq?: string, sq?: string, uq?: string) => {
      const rawVal = dq ?? sq ?? uq ?? '';
      if (isDangerousUriValue(rawVal)) {
        return `${attrName}=""`;
      }
      return fullMatch;
    }
  );

  // Strip dangerous CSS constructs inside style attributes (expression, url(), -moz-binding, behavior, @import, javascript:)
  clean = clean.replace(
    /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (fullMatch, dq?: string, sq?: string) => {
      const styleVal = dq ?? sq ?? '';
      if (/(?:expression\s*\(|url\s*\(|-moz-binding|behavior\s*:|@import|javascript\s*:)/i.test(styleVal)) {
        return 'style=""';
      }
      return fullMatch;
    }
  );

  return clean;
}

// ──────────────────────────────────────────────
// BLOB ↔ BASE64 HELPERS
// ──────────────────────────────────────────────
async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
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
  const { includeActivities = true, includeAccountPasswords = true } = options;
  const trimmedPassphrase = options.passphrase?.trim() || '';

  if (includeAccountPasswords && !trimmedPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm mật khẩu tài khoản. Hãy nhập mật khẩu bảo vệ hoặc bỏ chọn "Kèm mật khẩu tài khoản".'
    );
  }

  // 1. Collect all data from IndexedDB & noteService in parallel (guarantees both IDB + localStorage cache)
  const [links, rawAccounts, stores, suppliers, issues, allNotes, rawActivities, rawAttachments] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    idbGetAll<SupplierItem>(STORES.SUPPLIERS).catch(() => [] as SupplierItem[]),
    idbGetAll<ProcurementIssueItem>(STORES.ISSUES).catch(() => [] as ProcurementIssueItem[]),
    noteService.getAllNotes(),
    includeActivities ? idbGetAll<ActivityLogItem>(STORES.ACTIVITIES) : Promise.resolve([]),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
  ]);

  const accounts = await prepareAccountsForBackup(rawAccounts, {
    includeAccountPasswords,
    passphrase: trimmedPassphrase,
  });

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  // 2. Serialize attachments: Blob → base64 with BUG-012 SHA-256 deduplication + oldId -> newId remap
  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Map<string, string>(); // hash -> canonical attachment id
  const exportAttachmentIdRemap = new Map<string, string>(); // dropped dup id -> canonical id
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
      const existingCanonicalId = seenAttachmentHashes.get(hash);
      if (existingCanonicalId) {
        if (att.id && att.id !== existingCanonicalId) {
          exportAttachmentIdRemap.set(att.id, existingCanonicalId);
        }
        continue; // BUG-012: Avoid duplicate attachment storage
      }
      seenAttachmentHashes.set(hash, att.id);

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

  // Rewrite any note HTML data-file-id references that pointed to deduplicated attachment IDs
  // Strip note passwords when exporting unencrypted (includeAccountPasswords === false)
  const remappedNotes = rewriteNotesAttachmentIds(allNotes, exportAttachmentIdRemap).map((n) =>
    includeAccountPasswords ? n : { ...n, password: '' }
  );

  // 3. Collect full settings (non-sensitive)
  const settings = collectExportSettings();

  // 4. Build payload (includes lightweight Supplier Hard-Rules & Open Issues)
  const payload: FMBackupPayload = {
    links,
    accounts, // passwords included — user's own data on their machine
    stores,
    suppliers,
    issues,
    notes: remappedNotes,
    attachments,
    activities: rawActivities,
    settings,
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
        suppliers: suppliers.length,
        issues: issues.length,
        notes: textNotes.length,
        todos: todoNotes.length,
        attachments: attachments.length,
      },
    },
    payload: finalPayloadStr,
  };

  // 7. Trigger download (compact JSON reduces .fmbackup size significantly)
  const blob = new Blob([JSON.stringify(backupFile)], { type: BACKUP_MIME });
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
  recordBackupTimestamp();
}

// ──────────────────────────────────────────────
// VALIDATE (before import)
// ──────────────────────────────────────────────
export interface BackupValidationResult {
  valid: boolean;
  header?: FMBackupFile['header'];
  parsed?: FMBackupFile;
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
    parsed = safeJsonParse<FMBackupFile>(raw);
  } catch (_) {
    return { valid: false, error: 'File JSON bị lỗi hoặc không hoàn chỉnh.' };
  }

  // Guard 4: check required header fields
  const h = parsed?.header;
  if (
    !h ||
    typeof h !== 'object' ||
    h.appName !== FM_BACKUP_APP_NAME ||
    !h.version ||
    typeof h.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(h.checksum) ||
    !h.exportedAt
  ) {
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

  // Guard 6: checksum integrity (constant-time SHA-256 comparison)
  if (!parsed.payload || typeof parsed.payload !== 'string') {
    return { valid: false, error: 'File backup không có dữ liệu payload.' };
  }

  const computedChecksum = await sha256Hex(parsed.payload);
  if (!constantTimeEqual(computedChecksum.toLowerCase(), h.checksum.toLowerCase())) {
    return {
      valid: false,
      error: 'Checksum không khớp — file có thể đã bị chỉnh sửa hoặc hỏng. Import bị từ chối để bảo vệ dữ liệu.',
    };
  }

  return { valid: true, header: h, parsed };
}

interface WorkspaceRollbackSnapshot {
  links: LinkItem[];
  accounts: AccountItem[];
  stores: StoreItem[];
  suppliers: SupplierItem[];
  issues: ProcurementIssueItem[];
  notes: QuickNoteItem[];
  activities: ActivityLogItem[];
  attachments: StoredAttachment[];
  uiPreferencesRaw: string | null;
  theme: Theme;
}

async function restoreWorkspaceSnapshot(snapshot: WorkspaceRollbackSnapshot): Promise<void> {
  const restoreStore = async <T>(storeName: (typeof STORES)[keyof typeof STORES], items: T[]) => {
    await idbClear(storeName);
    if (items.length > 0) {
      await idbBulkPut<T>(storeName, items);
    }
  };

  await restoreStore(STORES.LINKS, snapshot.links);
  await restoreStore(STORES.ACCOUNTS, snapshot.accounts);
  await restoreStore(STORES.STORES, snapshot.stores);
  await restoreStore(STORES.SUPPLIERS, snapshot.suppliers);
  await restoreStore(STORES.ISSUES, snapshot.issues);
  await restoreStore(STORES.NOTES, snapshot.notes);
  await restoreStore(STORES.ACTIVITIES, snapshot.activities);
  await restoreStore(STORES.ATTACHMENTS, snapshot.attachments);

  try {
    if (typeof localStorage !== 'undefined') {
      if (snapshot.uiPreferencesRaw !== null) {
        localStorage.setItem('fm-ui-preferences', snapshot.uiPreferencesRaw);
      } else {
        localStorage.removeItem('fm-ui-preferences');
      }
    }
  } catch (_) {}

  try {
    useUiStore.getState().setTheme(snapshot.theme);
  } catch (_) {}

  try {
    noteService.saveLocalStorageNotesDirect(snapshot.notes);
  } catch (_) {}
}

// ──────────────────────────────────────────────
// IMPORT
// ──────────────────────────────────────────────
async function importFullBackup(
  fileOrParsed: File | FMBackupFile,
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

  // ── Step 1: Validate (single-pass: reuse already-validated FMBackupFile when provided)
  let backupFile: FMBackupFile;
  const isFileInput =
    typeof fileOrParsed === 'object' &&
    fileOrParsed !== null &&
    typeof (fileOrParsed as File).text === 'function';

  if (isFileInput) {
    progress('Đang xác thực file backup...');
    const validation = await validateBackupFile(fileOrParsed as File);
    if (!validation.valid || !validation.parsed) {
      result.errors.push(validation.error ?? 'Lỗi xác thực không xác định');
      return result;
    }
    backupFile = validation.parsed;
  } else {
    const candidate = fileOrParsed as FMBackupFile;
    if (!candidate?.header || typeof candidate.payload !== 'string') {
      result.errors.push('Dữ liệu backup đã phân tích không hợp lệ.');
      return result;
    }
    backupFile = candidate;
  }

  // ── Step 2: Decrypt & parse payload (prototype-pollution & depth protected) BEFORE any writes
  let payload: FMBackupPayload;
  try {
    if (backupFile.header.encrypted) {
      if (!options.passphrase || options.passphrase.trim().length === 0) {
        result.errors.push('File sao lưu này đã được mã hóa bảo vệ. Vui lòng nhập mật khẩu để giải mã.');
        return result;
      }
      try {
        const encPackage = safeJsonParse<any>(backupFile.payload);
        const decryptedStr = await cryptoService.decrypt(encPackage, options.passphrase.trim());
        payload = safeJsonParse<FMBackupPayload>(decryptedStr);
      } catch (decErr: any) {
        result.errors.push(decErr.message || 'Mật khẩu giải mã không chính xác.');
        return result;
      }
    } else {
      payload = safeJsonParse<FMBackupPayload>(backupFile.payload);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid backup payload structure');
    }
  } catch (_) {
    result.errors.push('Không thể giải mã payload từ file backup.');
    return result;
  }

  const { conflictStrategy, restoreSettings = false } = options;
  const now = new Date().toISOString();

  // ── Step 3: Capture full pre-import rollback snapshot & conflict baseline
  progress('Đang tạo bản chụp an toàn trước khi nhập...');
  const [
    existingLinks,
    existingAccounts,
    existingStores,
    existingSuppliers,
    existingIssues,
    existingNotes,
    existingActivities,
    existingAttachments,
  ] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    idbGetAll<SupplierItem>(STORES.SUPPLIERS).catch(() => [] as SupplierItem[]),
    idbGetAll<ProcurementIssueItem>(STORES.ISSUES).catch(() => [] as ProcurementIssueItem[]),
    idbGetAll<QuickNoteItem>(STORES.NOTES),
    idbGetAll<ActivityLogItem>(STORES.ACTIVITIES),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
  ]);

  let uiPreferencesRaw: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      uiPreferencesRaw = localStorage.getItem('fm-ui-preferences');
    }
  } catch (_) {}

  let previousTheme: Theme = 'system';
  try {
    previousTheme = useUiStore.getState().theme;
  } catch (_) {}

  const rollbackSnapshot: WorkspaceRollbackSnapshot = {
    links: existingLinks.map((x) => ({ ...x })),
    accounts: existingAccounts.map((x) => ({ ...x })),
    stores: existingStores.map((x) => ({ ...x })),
    suppliers: existingSuppliers.map((x) => ({ ...x })),
    issues: existingIssues.map((x) => ({ ...x })),
    notes: existingNotes.map((x) => ({ ...x })),
    activities: existingActivities.map((x) => ({ ...x })),
    attachments: existingAttachments.map((x) => ({ ...x })),
    uiPreferencesRaw,
    theme: previousTheme,
  };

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
  const existingActivityIds = new Set(existingActivities.map((e) => e.id));

  try {
    // ── Step 4: Import Links
    progress('Đang nhập Links...');
    for (const link of Array.isArray(payload.links) ? payload.links : []) {
      if (!link || typeof link !== 'object') continue;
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
      const nextLinkId = !cleanLink.id || existingLinkIds.has(cleanLink.id) ? mintId() : cleanLink.id;
      existingLinkIds.add(nextLinkId);
      await idbPut<LinkItem>(STORES.LINKS, { ...cleanLink, id: nextLinkId, updatedAt: now });
      result.links++;
    }

    // ── Step 5: Import Accounts (always seal passwords with local device AES-GCM-256 vault)
    progress('Đang nhập Tài khoản...');
    for (const acc of Array.isArray(payload.accounts) ? payload.accounts : []) {
      if (!acc || typeof acc !== 'object') continue;
      const safeAccLink = acc.link ? sanitizeUrl(acc.link) : '';
      const rawIncomingPassword = typeof acc.password === 'string' ? acc.password : '';
      const sealedIncomingPassword = rawIncomingPassword
        ? await sealSecret(rawIncomingPassword)
        : '';
      const cleanAcc: AccountItem = { ...acc, link: safeAccLink, password: sealedIncomingPassword };
      const dup = existingAccounts.find(
        (e) => norm(e.software) === norm(cleanAcc.software) && norm(e.username) === norm(cleanAcc.username)
      );
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          // If incoming backup stripped passwords (unencrypted export), preserve existing local sealed password!
          const restoredPassword = sealedIncomingPassword ? sealedIncomingPassword : dup.password;
          await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, password: restoredPassword, id: dup.id, updatedAt: now });
          result.accounts++;
          continue;
        }
      }
      const nextAccId = !cleanAcc.id || existingAccountIds.has(cleanAcc.id) ? mintId() : cleanAcc.id;
      existingAccountIds.add(nextAccId);
      await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, id: nextAccId, updatedAt: now });
      result.accounts++;
    }

    // ── Step 6: Import Stores
    progress('Đang nhập Cửa hàng...');
    for (const store of Array.isArray(payload.stores) ? payload.stores : []) {
      if (!store || typeof store !== 'object') continue;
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
    }

    // ── Step 7: Import Attachments BEFORE Notes so we can build oldId -> newId remap for data-file-id
    progress('Đang nhập Tệp đính kèm...');
    const importedAttachmentHashes = new Map<string, string>(); // hash -> canonical targetAttachmentId
    const importAttachmentIdRemap = new Map<string, string>(); // old att.id -> new targetAttachmentId
    for (const att of Array.isArray(payload.attachments) ? payload.attachments : []) {
      if (!att || typeof att !== 'object' || typeof att.dataBase64 !== 'string' || !att.dataBase64) continue;
      // Always recompute SHA-256 from actual dataBase64 instead of trusting a potentially forged hash
      const hash = await sha256Hex(att.dataBase64);
      const batchCanonicalId = importedAttachmentHashes.get(hash);
      if (batchCanonicalId) {
        if (att.id && att.id !== batchCanonicalId) {
          importAttachmentIdRemap.set(att.id, batchCanonicalId);
        }
        result.skipped++;
        continue;
      }

      const dup = existingAttachments.find((e) => e.id === att.id || (e.hash && e.hash === hash));
      let targetAttachmentId = att.id || mintId('att');
      if (dup) {
        if (conflictStrategy === 'skip') {
          if (dup.hash && dup.hash === hash && att.id && att.id !== dup.id) {
            importAttachmentIdRemap.set(att.id, dup.id);
          }
          importedAttachmentHashes.set(hash, dup.id);
          result.skipped++;
          continue;
        }
        if (conflictStrategy === 'overwrite' || (dup.hash && dup.hash === hash)) {
          // Overwrite existing record (including hash-matched duplicates) instead of creating duplicate IDs
          targetAttachmentId = dup.id;
        } else {
          // Merge mode with same ID but different content: mint a fresh ID
          targetAttachmentId = mintId('att');
        }
      }

      if (att.id && att.id !== targetAttachmentId) {
        importAttachmentIdRemap.set(att.id, targetAttachmentId);
      }
      importedAttachmentHashes.set(hash, targetAttachmentId);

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
    }

    // ── Step 8: Import Notes & To-dos (Checklists) with remapped data-file-id references
    progress('Đang nhập Ghi chú & Danh sách việc cần làm (To-do)...');
    for (const note of Array.isArray(payload.notes) ? payload.notes : []) {
      if (!note || typeof note !== 'object') continue;
      const isChecklist = note.noteType === 'checklist';
      // Always sanitize note HTML regardless of noteType to prevent checklist-mode XSS bypass
      const sanitizedHtml = sanitizeNoteHTML(note.content || (isChecklist ? '<p><br></p>' : '')) || (isChecklist ? '<p><br></p>' : '');
      const cleanContent = rewriteAttachmentIdsInHtml(sanitizedHtml, importAttachmentIdRemap);
      const cleanChecklist = typeof note.checklistContent === 'string' ? note.checklistContent : '';
      const remappedImages = Array.isArray(note.images)
        ? note.images.map((img) => {
            const nextImgId = img?.id ? importAttachmentIdRemap.get(img.id) : undefined;
            return nextImgId ? { ...img, id: nextImgId } : img;
          })
        : note.images;

      const dup = existingNotes.find((e) => e.id === note.id);
      if (dup) {
        if (conflictStrategy === 'skip') {
          result.skipped++;
          continue;
        }
        const sealedNotePassword = note.password ? await sealSecret(note.password) : note.password;
        if (conflictStrategy === 'overwrite') {
          const sanitized: QuickNoteItem = {
            ...note,
            password: sealedNotePassword,
            content: cleanContent,
            checklistContent: cleanChecklist,
            images: remappedImages,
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
          password: sealedNotePassword,
          content: cleanContent,
          checklistContent: cleanChecklist,
          images: remappedImages,
          noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
          updatedAt: now,
        };
        await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
        if (isChecklist) result.todos++; else result.notes++;
        continue;
      }
      // No conflict
      const sealedNotePassword = note.password ? await sealSecret(note.password) : note.password;
      const sanitized: QuickNoteItem = {
        ...note,
        password: sealedNotePassword,
        content: cleanContent,
        checklistContent: cleanChecklist,
        images: remappedImages,
        noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
      };
      await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
      if (isChecklist) result.todos++; else result.notes++;
    }

    // ── Step 9: Restore full activities array
    progress('Đang nhập Lịch sử hoạt động...');
    for (const act of Array.isArray(payload.activities) ? payload.activities : []) {
      if (!act || typeof act !== 'object') continue;
      const dup = existingActivities.find((e) => e.id === act.id);
      if (dup) {
        if (conflictStrategy === 'skip') {
          result.skipped++;
          continue;
        }
        if (conflictStrategy === 'overwrite') {
          await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: dup.id });
          continue;
        }
        const nextActId = mintId('act');
        existingActivityIds.add(nextActId);
        await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: nextActId });
        continue;
      }
      const nextActId = !act.id || existingActivityIds.has(act.id) ? mintId('act') : act.id;
      existingActivityIds.add(nextActId);
      await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: nextActId });
    }

    // ── Step 9b: Import Suppliers & Procurement Issues (backward-compatible optional arrays)
    const supplierIdMap = new Map<string, string>();
    const incomingSuppliers = Array.isArray(payload.suppliers) ? payload.suppliers : [];
    if (incomingSuppliers.length > 0) {
      const existingSupById = new Map(existingSuppliers.map((s) => [s.id, s]));
      let supImported = 0;
      for (const sup of incomingSuppliers) {
        if (!sup || typeof sup !== 'object' || !sup.name) continue;
        const safeZaloUrl = sup.zaloUrl ? sanitizeUrl(sup.zaloUrl) || undefined : undefined;
        const cleanSup: SupplierItem = { ...sup, zaloUrl: safeZaloUrl };
        const dup = cleanSup.id ? existingSupById.get(cleanSup.id) : undefined;
        if (dup) {
          if (conflictStrategy === 'skip') {
            supplierIdMap.set(cleanSup.id, dup.id);
            result.skipped++;
            continue;
          }
          const targetId = conflictStrategy === 'overwrite' ? dup.id : mintId('sup');
          supplierIdMap.set(cleanSup.id, targetId);
          await idbPut<SupplierItem>(STORES.SUPPLIERS, { ...cleanSup, id: targetId, updatedAt: now });
          supImported++;
          continue;
        }
        const targetId = cleanSup.id || mintId('sup');
        if (cleanSup.id) supplierIdMap.set(cleanSup.id, targetId);
        await idbPut<SupplierItem>(STORES.SUPPLIERS, { ...cleanSup, id: targetId, updatedAt: now });
        supImported++;
      }
      result.suppliers = supImported;
    }

    const incomingIssues = Array.isArray(payload.issues) ? payload.issues : [];
    if (incomingIssues.length > 0) {
      const existingIssueById = new Map(existingIssues.map((i) => [i.id, i]));
      let issueImported = 0;
      for (const iss of incomingIssues) {
        if (!iss || typeof iss !== 'object' || !iss.title) continue;
        const remappedSupplierId =
          iss.supplierId && supplierIdMap.has(iss.supplierId)
            ? supplierIdMap.get(iss.supplierId)
            : iss.supplierId;
        const cleanIss: ProcurementIssueItem = {
          ...iss,
          supplierId: remappedSupplierId,
          storeCodes: Array.isArray(iss.storeCodes) ? iss.storeCodes : [],
          sourceSnippet: iss.sourceSnippet ? String(iss.sourceSnippet).slice(0, 500) : undefined,
          zaloChatLabel: iss.zaloChatLabel ? String(iss.zaloChatLabel).slice(0, 120) : undefined,
        };
        const dup = cleanIss.id ? existingIssueById.get(cleanIss.id) : undefined;
        if (dup) {
          if (conflictStrategy === 'skip') {
            result.skipped++;
            continue;
          }
          const targetId = conflictStrategy === 'overwrite' ? dup.id : mintId('iss');
          await idbPut<ProcurementIssueItem>(STORES.ISSUES, { ...cleanIss, id: targetId, updatedAt: now });
          issueImported++;
          continue;
        }
        await idbPut<ProcurementIssueItem>(STORES.ISSUES, { ...cleanIss, id: cleanIss.id || mintId('iss'), updatedAt: now });
        issueImported++;
      }
      result.issues = issueImported;
    }

    // Note: If an older backup has poOrders/poFolders, they are safely ignored

    // ── Step 10: Restore full settings (opt-in only, allowlisted theme + live Zustand sync)
    if (restoreSettings && payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
      const safeSettings: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(payload.settings as Record<string, unknown>)) {
        if (DANGEROUS_PROTO_KEYS.has(k) || v === undefined) continue;
        if (k === 'theme') {
          if (typeof v === 'string' && ALLOWED_THEMES.has(v as Theme)) {
            safeSettings.theme = v;
          }
          continue;
        }
        safeSettings[k] = v;
      }

      if (Object.keys(safeSettings).length > 0) {
        if (typeof localStorage !== 'undefined') {
          const uiPref = localStorage.getItem('fm-ui-preferences');
          const current = uiPref ? safeJsonParse<any>(uiPref) : { state: {}, version: 0 };
          current.state = { ...(current.state || {}), ...safeSettings };
          localStorage.setItem('fm-ui-preferences', JSON.stringify(current));
        }

        if (typeof safeSettings.theme === 'string' && ALLOWED_THEMES.has(safeSettings.theme as Theme)) {
          useUiStore.getState().setTheme(safeSettings.theme as Theme);
        }
      }
    }
  } catch (writeErr: any) {
    // Automatic rollback on write error or QuotaExceededError so existing workspace data remains intact
    progress('Phát hiện lỗi ghi dữ liệu — đang hoàn tác về trạng thái trước khi nhập...');
    try {
      await restoreWorkspaceSnapshot(rollbackSnapshot);
    } catch (rollbackErr: any) {
      console.error('Rollback failed after import error:', rollbackErr);
      result.errors.push(`Lỗi hoàn tác dữ liệu: ${rollbackErr?.message || String(rollbackErr)}`);
    }

    result.links = 0;
    result.accounts = 0;
    result.stores = 0;
    result.notes = 0;
    result.todos = 0;
    result.attachments = 0;
    result.skipped = 0;
    result.success = false;

    const isQuota =
      writeErr?.name === 'QuotaExceededError' ||
      String(writeErr?.message || '').toLowerCase().includes('quota');
    result.errors.unshift(
      isQuota
        ? 'Bộ nhớ trình duyệt đã đầy (QuotaExceededError). Đã tự động hoàn tác giữ nguyên dữ liệu cũ.'
        : `Lỗi ghi dữ liệu trong quá trình nhập (${writeErr?.message || 'không xác định'}). Đã tự động hoàn tác giữ nguyên dữ liệu cũ.`
    );
    return result;
  }

  // ── Step 11: Sync notes cache to localStorage and refresh active UI store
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
 * Generate backup payload object without triggering a file download.
 * Set `includeAttachments: false` for lightweight automated snapshots in `FM_AUTO_SNAPSHOTS_DB`
 * so heavy binary attachments remain solely in `STORES.ATTACHMENTS` and are never duplicated 3x.
 */
async function generateBackupPayload(
  options: { includeAttachments?: boolean } = {}
): Promise<{ payloadStr: string; checksum: string; itemCounts: any }> {
  const includeAttachments = options.includeAttachments !== false;

  const [links, rawAccounts, stores, suppliers, issues, allNotes, rawActivities, rawAttachments] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    idbGetAll<SupplierItem>(STORES.SUPPLIERS).catch(() => [] as SupplierItem[]),
    idbGetAll<ProcurementIssueItem>(STORES.ISSUES).catch(() => [] as ProcurementIssueItem[]),
    noteService.getAllNotes(),
    idbGetAll<ActivityLogItem>(STORES.ACTIVITIES),
    includeAttachments ? idbGetAll<StoredAttachment>(STORES.ATTACHMENTS) : Promise.resolve([] as StoredAttachment[]),
  ]);

  const accounts: AccountItem[] = await Promise.all(
    rawAccounts.map(async (acc) => ({
      ...acc,
      password: acc.password ? await unsealSecret(acc.password) : acc.password,
    }))
  );

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Map<string, string>();
  const exportAttachmentIdRemap = new Map<string, string>();
  if (includeAttachments) {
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
        const existingCanonicalId = seenAttachmentHashes.get(hash);
        if (existingCanonicalId) {
          if (att.id && att.id !== existingCanonicalId) {
            exportAttachmentIdRemap.set(att.id, existingCanonicalId);
          }
          continue;
        }
        seenAttachmentHashes.set(hash, att.id);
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
  }

  const remappedNotes = includeAttachments
    ? rewriteNotesAttachmentIds(allNotes, exportAttachmentIdRemap)
    : allNotes;
  const settings = collectExportSettings();

  const payload: FMBackupPayload = {
    links,
    accounts,
    stores,
    suppliers,
    issues,
    notes: remappedNotes,
    attachments,
    activities: rawActivities,
    settings,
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
      suppliers: suppliers.length,
      issues: issues.length,
      notes: textNotes.length,
      todos: todoNotes.length,
      attachments: attachments.length,
    },
  };
}

// ──────────────────────────────────────────────
// PUBLIC API (100% Local-First Export/Import)
// ──────────────────────────────────────────────
export const backupService = {
  exportFullBackup,
  importFullBackup,
  validateBackupFile,
  sanitizeNoteHTML,
  generateBackupPayload,
};

// Register payload provider for AutoBackupManager (eliminates circular dynamic import warning)
registerSnapshotPayloadProvider(generateBackupPayload);
