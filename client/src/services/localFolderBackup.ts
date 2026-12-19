/**
 * Local Folder Auto-Backup (File System Access API — 0đ)
 * Mirrors workspace backups to a user-selected local folder (or Google Drive / OneDrive Desktop folder)
 * so clearing browser site data never causes total data loss.
 *
 * Security rule: Auto-mirrored files ALWAYS strip plaintext account passwords.
 */

const HANDLE_DB_NAME = 'FM_LOCAL_BACKUP_HANDLE_DB';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'primary';
const LATEST_BACKUP_FILENAME = 'FM_Workspace_AutoBackup_Latest.fmbackup';
const META_STORAGE_KEY = 'fm_local_folder_backup_meta';

interface DirectoryHandleLike {
  name: string;
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export interface LocalFolderBackupStatus {
  supported: boolean;
  connected: boolean;
  folderName: string | null;
  permission: 'granted' | 'prompt' | 'denied' | 'none';
  lastSyncedAt: string | null;
  lastError: string | null;
}

export function isLocalFolderBackupSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function handleTx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openHandleDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, mode);
      const req = run(tx.objectStore(HANDLE_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Handle transaction aborted'));
    });
  } finally {
    db.close();
  }
}

async function getStoredHandle(): Promise<DirectoryHandleLike | null> {
  try {
    const handle = await handleTx<DirectoryHandleLike | undefined>('readonly', (s) => s.get(HANDLE_KEY));
    return handle || null;
  } catch {
    return null;
  }
}

function readMeta(): { lastSyncedAt: string | null; lastError: string | null } {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(META_STORAGE_KEY) : null;
    if (!raw) return { lastSyncedAt: null, lastError: null };
    const parsed = JSON.parse(raw);
    return {
      lastSyncedAt: typeof parsed?.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      lastError: typeof parsed?.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return { lastSyncedAt: null, lastError: null };
  }
}

function writeMeta(meta: { lastSyncedAt: string | null; lastError: string | null }): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
    }
  } catch {}
}

/**
 * Scrubs plaintext account passwords before writing an automated backup to disk.
 */
export function scrubAccountPasswordsFromPayload(payloadStr: string): string {
  const parsed = JSON.parse(payloadStr);
  if (Array.isArray(parsed?.accounts)) {
    parsed.accounts = parsed.accounts.map((acc: Record<string, unknown>) => ({
      ...acc,
      password: '',
    }));
  }
  return JSON.stringify(parsed);
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getLocalFolderStatus(): Promise<LocalFolderBackupStatus> {
  const supported = isLocalFolderBackupSupported();
  const meta = readMeta();
  if (!supported) {
    return {
      supported: false,
      connected: false,
      folderName: null,
      permission: 'none',
      ...meta,
    };
  }
  const handle = await getStoredHandle();
  if (!handle) {
    return {
      supported: true,
      connected: false,
      folderName: null,
      permission: 'none',
      ...meta,
    };
  }
  let permission: LocalFolderBackupStatus['permission'] = 'prompt';
  try {
    if (handle.queryPermission) {
      permission = await handle.queryPermission({ mode: 'readwrite' });
    }
  } catch {
    permission = 'prompt';
  }
  return {
    supported: true,
    connected: true,
    folderName: handle.name || 'Thư mục đã chọn',
    permission,
    ...meta,
  };
}

export async function pickLocalBackupFolder(): Promise<LocalFolderBackupStatus> {
  if (!isLocalFolderBackupSupported()) {
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ File System Access API (hãy dùng Chrome hoặc Edge trên máy tính).');
  }
  const handle = (await (window as any).showDirectoryPicker({
    id: 'fm-workspace-backup',
    mode: 'readwrite',
  })) as DirectoryHandleLike;

  if (handle.requestPermission) {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    if (state !== 'granted') {
      throw new Error('Bạn chưa cấp quyền ghi file vào thư mục đã chọn.');
    }
  }

  await handleTx('readwrite', (s) => s.put(handle, HANDLE_KEY));
  writeMeta({ lastSyncedAt: readMeta().lastSyncedAt, lastError: null });
  return getLocalFolderStatus();
}

export async function disconnectLocalBackupFolder(): Promise<void> {
  try {
    await handleTx('readwrite', (s) => s.delete(HANDLE_KEY));
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(META_STORAGE_KEY);
    }
  } catch {}
}

/**
 * Mirror a scrubbed `.fmbackup` file to the connected local folder.
 * When `requestPermissionIfNeeded` is true (user-initiated click), prompts for permission if expired.
 */
export async function syncPayloadToLocalFolder(
  payloadStr: string,
  itemCounts: Record<string, number>,
  options: { requestPermissionIfNeeded?: boolean } = {}
): Promise<boolean> {
  if (!isLocalFolderBackupSupported()) return false;
  const handle = await getStoredHandle();
  if (!handle) return false;

  try {
    let perm: 'granted' | 'denied' | 'prompt' = 'granted';
    if (handle.queryPermission) {
      perm = await handle.queryPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      if (options.requestPermissionIfNeeded && handle.requestPermission) {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      } else {
        return false;
      }
    }
    if (perm !== 'granted') return false;

    const scrubbedPayload = scrubAccountPasswordsFromPayload(payloadStr);
    const checksum = await sha256Hex(scrubbedPayload);
    const nowIso = new Date().toISOString();

    const backupFile = {
      header: {
        appName: 'FM_WORKSPACE',
        version: '1.1',
        exportedAt: nowIso,
        checksum,
        encrypted: false,
        itemCounts,
      },
      payload: scrubbedPayload,
    };

    const fileHandle = await handle.getFileHandle(LATEST_BACKUP_FILENAME, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(backupFile));
    await writable.close();

    writeMeta({ lastSyncedAt: nowIso, lastError: null });
    return true;
  } catch (err: any) {
    writeMeta({
      lastSyncedAt: readMeta().lastSyncedAt,
      lastError: err?.message || 'Không thể ghi file sao lưu vào thư mục cục bộ.',
    });
    return false;
  }
}

export const LOCAL_BACKUP_HANDLE_DB_NAME = HANDLE_DB_NAME;
