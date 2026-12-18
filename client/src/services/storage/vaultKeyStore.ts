/**
 * Vault Key Store (IndexedDB + In-Memory Fallback for Headless/Node Tests)
 * Stores the non-extractable AES-GCM-256 master CryptoKey when PIN lock is disabled,
 * or AES-KW wrapped master key blobs (derived via PBKDF2-HMAC-SHA256, 600,000 iterations)
 * when PIN / Passphrase protection is enabled.
 */

export const VAULT_KEY_DB_NAME = 'FM_VAULT_KEYS';
const VAULT_KEY_STORE_NAME = 'keys';

export const VAULT_KEY_SLOTS = {
  MASTER_KEY: 'master_key',
  WRAPPED_MASTER_KEY: 'wrapped_master_key',
  RECOVERY_WRAPPED_MASTER_KEY: 'recovery_wrapped_master_key',
} as const;

export type VaultKeySlot = (typeof VAULT_KEY_SLOTS)[keyof typeof VAULT_KEY_SLOTS];

export type LockCredentialMode = 'pin' | 'passphrase';

export interface WrappedMasterKeyRecord {
  version: 2;
  algorithm: 'AES-KW-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64 (16+ bytes)
  wrapped: string; // base64 AES-KW wrapped 32-byte AES-GCM key
  mode?: LockCredentialMode;
  createdAt: string;
}

// In-memory fallback for Node.js test environments where IndexedDB is unavailable
const memoryKeyStore = new Map<string, unknown>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openVaultKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(VAULT_KEY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_KEY_STORE_NAME)) {
        db.createObjectStore(VAULT_KEY_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open vault key database'));
  });
}

async function runKeyStoreTx<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openVaultKeyDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(VAULT_KEY_STORE_NAME, mode);
      const req = action(tx.objectStore(VAULT_KEY_STORE_NAME));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error || req.error);
      tx.onabort = () => reject(tx.error || new Error('Vault key transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function getVaultKeyRecord<T = unknown>(slot: VaultKeySlot): Promise<T | null> {
  if (!hasIndexedDb()) {
    return (memoryKeyStore.get(slot) as T | undefined) ?? null;
  }
  try {
    const val = await runKeyStoreTx<T | undefined>('readonly', (store) => store.get(slot));
    return val ?? null;
  } catch {
    return (memoryKeyStore.get(slot) as T | undefined) ?? null;
  }
}

export async function putVaultKeyRecord(slot: VaultKeySlot, value: unknown): Promise<void> {
  if (!hasIndexedDb()) {
    memoryKeyStore.set(slot, value);
    return;
  }
  await runKeyStoreTx('readwrite', (store) => store.put(value, slot));
}

export async function deleteVaultKeyRecord(slot: VaultKeySlot): Promise<void> {
  memoryKeyStore.delete(slot);
  if (!hasIndexedDb()) return;
  try {
    await runKeyStoreTx('readwrite', (store) => store.delete(slot));
  } catch {
    // Ignore delete errors if DB does not exist
  }
}

export async function clearVaultKeyStore(): Promise<void> {
  memoryKeyStore.clear();
  if (!hasIndexedDb()) return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(VAULT_KEY_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
