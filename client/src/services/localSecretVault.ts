/**
 * Local Secret Vault v2 (Commercial-Grade AES-GCM-256 + AES-KW PIN Wrapping)
 *
 * Security architecture:
 * - All new secrets are encrypted with Web Crypto AES-GCM-256 and a random 96-bit IV (`fmv2:<b64>`).
 * - When PIN/Passphrase lock is OFF: the AES-GCM master key is stored in IndexedDB (`FM_VAULT_KEYS`)
 *   as a non-extractable `CryptoKey` handle (cannot be exported by JS).
 * - When PIN/Passphrase lock is ON: the raw/unwrapped master key is DELETED from IndexedDB; only an
 *   AES-KW wrapped blob encrypted via PBKDF2-HMAC-SHA256 (600,000 iterations) remains on disk.
 *   Unlocking requires cryptographically unwrapping the master key using the real PIN/passphrase.
 * - Legacy `fmv1:` XOR entries are read-only for automatic transparent migration to `fmv2:`.
 */

import {
  VAULT_KEY_SLOTS,
  WrappedMasterKeyRecord,
  LockCredentialMode,
  getVaultKeyRecord,
  putVaultKeyRecord,
  deleteVaultKeyRecord,
  clearVaultKeyStore,
} from './storage/vaultKeyStore';
import { STORES, idbGetAll, idbPut } from './storage/indexedDb';
import type { AccountItem, QuickNoteItem } from '../types/workspace';

export const VAULT_V2_PREFIX = 'fmv2:';
const LEGACY_V1_PREFIX = 'fmv1:';
export const VAULT_UNLOCKED_EVENT = 'fm:vault-unlocked';
export const VAULT_LOCKED_EVENT = 'fm:vault-locked';

export const VAULT_PBKDF2_ITERATIONS = 600_000;
const MIN_WRAP_ITERATIONS = 100_000;
const MAX_WRAP_ITERATIONS = 2_000_000;
const IV_BYTES = 12;

const MANAGED_LOCALSTORAGE_SECRET_KEYS = [
  'fm_gemini_api_keys_pool',
  'fm_gemini_keys_pool',
  'fm_gemini_api_key',
  'gemini_api_key',
  'fm_local_smtp_config_v1',
  'fm_user_smtp_vault',
  'fm_quick_notes_cache',
];

const MANAGED_LOCALSTORAGE_SECRET_PREFIXES = ['fm_quick_notes_cache_'];

function getManagedLocalStorageSecretKeys(): string[] {
  const keys = new Set<string>(MANAGED_LOCALSTORAGE_SECRET_KEYS);
  if (
    typeof localStorage !== 'undefined' &&
    typeof localStorage.length === 'number' &&
    typeof localStorage.key === 'function'
  ) {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (MANAGED_LOCALSTORAGE_SECRET_PREFIXES.some((prefix) => k.startsWith(prefix))) {
          keys.add(k);
          continue;
        }
        const val = localStorage.getItem(k);
        if (val && (val.startsWith(VAULT_V2_PREFIX) || val.startsWith(LEGACY_V1_PREFIX))) {
          keys.add(k);
        }
      }
    } catch {
      // Ignore storage enumeration errors in restricted environments
    }
  }
  return Array.from(keys);
}

let activeVaultKey: CryptoKey | null = null;
let vaultLockedByPolicy = false;
let initPromise: Promise<boolean> | null = null;
const unlockedSecretCache = new Map<string, string>();
const pendingWrites = new Set<Promise<void>>();
const keyWriteVersions = new Map<string, number>();
let vaultEpoch = 0;

function bumpKeyWriteVersion(storageKey: string): number {
  const next = (keyWriteVersions.get(storageKey) ?? 0) + 1;
  keyWriteVersions.set(storageKey, next);
  return next;
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API (SubtleCrypto) is unavailable in this environment');
  }
  return globalThis.crypto.subtle;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

// ────────────────────────────────────────────────────────────────────────────
// Legacy v1 decoder (READ-ONLY — strictly for one-way migration to fmv2:)
// ────────────────────────────────────────────────────────────────────────────
function getLegacyOriginSalt(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}::fm-workspace-vault`;
  }
  return 'local::fm-workspace-vault';
}

function deriveLegacyStreamByte(seed: string, index: number): number {
  let h = 0x811c9dc5 ^ index;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & 0xff;
}

export function unsealLegacyV1Secret(stored: string | null | undefined): string {
  if (!stored || typeof stored !== 'string') return '';
  if (!stored.startsWith(LEGACY_V1_PREFIX)) {
    return stored.startsWith(VAULT_V2_PREFIX) ? '' : stored;
  }
  try {
    const payload = fromBase64(stored.slice(LEGACY_V1_PREFIX.length));
    if (payload.length < 8) return '';
    const nonce = payload.subarray(0, 8);
    const cipher = payload.subarray(8);
    const nonceSeed = `${getLegacyOriginSalt()}:${Array.from(nonce).join(',')}`;
    const plainBytes = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i++) {
      plainBytes[i] = cipher[i] ^ deriveLegacyStreamByte(nonceSeed, i);
    }
    return new TextDecoder().decode(plainBytes);
  } catch {
    return '';
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Web Crypto Key Generation & AES-KW Key Wrapping (PBKDF2-HMAC-SHA256)
// ────────────────────────────────────────────────────────────────────────────
async function generateMasterKey(extractable: boolean): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  domain: 'PIN' | 'RECOVERY'
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(`FM_VAULT_WRAP_${domain}::${secret}`),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

async function wrapMasterKeyWithSecret(
  extractableMasterKey: CryptoKey,
  secret: string,
  domain: 'PIN' | 'RECOVERY',
  mode?: LockCredentialMode,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<WrappedMasterKeyRecord> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const wrappingKey = await deriveWrappingKey(secret, salt, iterations, domain);
  const wrappedBuf = await getSubtle().wrapKey('raw', extractableMasterKey, wrappingKey, 'AES-KW');
  return {
    version: 2,
    algorithm: 'AES-KW-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: toBase64(salt),
    wrapped: toBase64(new Uint8Array(wrappedBuf)),
    ...(mode ? { mode } : {}),
    createdAt: new Date().toISOString(),
  };
}

async function unwrapMasterKeyWithSecret(
  record: WrappedMasterKeyRecord,
  secret: string,
  domain: 'PIN' | 'RECOVERY',
  extractable: boolean
): Promise<CryptoKey | null> {
  if (
    !record ||
    record.version !== 2 ||
    record.algorithm !== 'AES-KW-256' ||
    typeof record.salt !== 'string' ||
    typeof record.wrapped !== 'string'
  ) {
    return null;
  }
  const iterations = Number(record.iterations);
  if (!Number.isInteger(iterations) || iterations < MIN_WRAP_ITERATIONS || iterations > MAX_WRAP_ITERATIONS) {
    return null;
  }
  try {
    const salt = fromBase64(record.salt);
    const wrappedBytes = fromBase64(record.wrapped);
    if (salt.byteLength < 16 || wrappedBytes.byteLength < 32) return null;
    const wrappingKey = await deriveWrappingKey(secret, salt, iterations, domain);
    return await getSubtle().unwrapKey(
      'raw',
      wrappedBytes as BufferSource,
      wrappingKey,
      'AES-KW',
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt']
    );
  } catch {
    return null;
  }
}

async function toNonExtractableKey(extractableKey: CryptoKey): Promise<CryptoKey> {
  const raw = await getSubtle().exportKey('raw', extractableKey);
  return getSubtle().importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function dispatchVaultEvent(name: string): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(name));
  }
}

function isSecurityLockEnabledInStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('fm_local_security_v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.state?.isLockEnabled);
  } catch {
    return false;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Core Encrypt / Decrypt (AES-GCM-256)
// ────────────────────────────────────────────────────────────────────────────
async function encryptWithKey(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await getSubtle().encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(IV_BYTES + cipherBytes.byteLength);
  combined.set(iv, 0);
  combined.set(cipherBytes, IV_BYTES);
  return `${VAULT_V2_PREFIX}${toBase64(combined)}`;
}

async function decryptWithKey(key: CryptoKey, stored: string): Promise<string> {
  const payload = fromBase64(stored.slice(VAULT_V2_PREFIX.length));
  if (payload.byteLength < IV_BYTES + 16) {
    throw new Error('Dữ liệu mã hóa cục bộ bị cắt ngắn hoặc bị hỏng.');
  }
  const iv = payload.subarray(0, IV_BYTES);
  const ciphertext = payload.subarray(IV_BYTES);
  const plainBuf = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

// ────────────────────────────────────────────────────────────────────────────
// Vault Lifecycle & Migration
// ────────────────────────────────────────────────────────────────────────────
export function isVaultUnlocked(): boolean {
  return activeVaultKey !== null;
}

export async function hasWrappedMasterKey(): Promise<boolean> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  return Boolean(wrapped && wrapped.version === 2 && wrapped.wrapped);
}

export async function hasRecoveryWrappedMasterKey(): Promise<boolean> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);
  return Boolean(wrapped && wrapped.version === 2 && wrapped.wrapped);
}

export async function getWrappedCredentialMode(): Promise<LockCredentialMode | null> {
  const wrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  return wrapped?.mode ?? null;
}

async function hydrateUnlockedCache(): Promise<void> {
  unlockedSecretCache.clear();
  if (typeof localStorage === 'undefined' || !activeVaultKey) return;
  for (const key of getManagedLocalStorageSecretKeys()) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      if (raw.startsWith(VAULT_V2_PREFIX)) {
        const plain = await decryptWithKey(activeVaultKey, raw);
        unlockedSecretCache.set(key, plain);
      } else if (raw.startsWith(LEGACY_V1_PREFIX)) {
        const plain = unsealLegacyV1Secret(raw);
        unlockedSecretCache.set(key, plain);
      } else {
        unlockedSecretCache.set(key, raw);
      }
    } catch {
      // Skip unreadable/corrupt entry without crashing app boot
    }
  }
}

export async function migrateLegacySecrets(): Promise<number> {
  if (!activeVaultKey) return 0;
  let migrated = 0;

  // 1. Migrate managed localStorage secrets (fmv1: or legacy plaintext -> fmv2:)
  if (typeof localStorage !== 'undefined') {
    for (const key of getManagedLocalStorageSecretKeys()) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw || raw.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = raw.startsWith(LEGACY_V1_PREFIX) ? unsealLegacyV1Secret(raw) : raw;
        if (!plain) continue;
        const sealed = await encryptWithKey(activeVaultKey, plain);
        localStorage.setItem(key, sealed);
        unlockedSecretCache.set(key, plain);
        migrated++;
      } catch {
        // Keep original untouched on failure
      }
    }
  }

  // 2. Migrate IndexedDB account passwords & note passwords (fmv1: or legacy plaintext -> fmv2:)
  if (typeof indexedDB !== 'undefined') {
    try {
      const accounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
      for (const acc of accounts) {
        if (!acc.password || acc.password.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = acc.password.startsWith(LEGACY_V1_PREFIX)
          ? unsealLegacyV1Secret(acc.password)
          : acc.password;
        if (!plain) continue;
        const sealed = await encryptWithKey(activeVaultKey, plain);
        await idbPut<AccountItem>(STORES.ACCOUNTS, { ...acc, password: sealed });
        migrated++;
      }
    } catch {
      // Ignore if workspace DB isn't initialized yet
    }
    try {
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      for (const note of notes) {
        if (!note.password || note.password.startsWith(VAULT_V2_PREFIX)) continue;
        const plain = note.password.startsWith(LEGACY_V1_PREFIX)
          ? unsealLegacyV1Secret(note.password)
          : note.password;
        if (!plain) continue;
        const sealed = await encryptWithKey(activeVaultKey, plain);
        await idbPut<QuickNoteItem>(STORES.NOTES, { ...note, password: sealed });
        migrated++;
      }
    } catch {
      // Ignore if workspace DB isn't initialized yet
    }
  }

  return migrated;
}

export async function initVault(options?: { isLockEnabled?: boolean }): Promise<boolean> {
  const lockEnabled = options?.isLockEnabled ?? isSecurityLockEnabledInStorage();
  const hasWrapped = await hasWrappedMasterKey();

  if (lockEnabled || hasWrapped) {
    vaultLockedByPolicy = true;
    activeVaultKey = null;
    unlockedSecretCache.clear();
    return false;
  }

  if (activeVaultKey) {
    return true;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      vaultLockedByPolicy = false;
      let key = await getVaultKeyRecord<CryptoKey>(VAULT_KEY_SLOTS.MASTER_KEY);
      if (!key) {
        key = await generateMasterKey(false);
        await putVaultKeyRecord(VAULT_KEY_SLOTS.MASTER_KEY, key);
      }
      activeVaultKey = key;
      await hydrateUnlockedCache();
      await migrateLegacySecrets();
      dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
      return true;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export async function vaultReady(): Promise<boolean> {
  if (activeVaultKey) return true;
  return initVault();
}

export function lockVault(): void {
  vaultEpoch += 1;
  activeVaultKey = null;
  vaultLockedByPolicy = true;
  unlockedSecretCache.clear();
  dispatchVaultEvent(VAULT_LOCKED_EVENT);
}

export async function flushPendingVaultWrites(): Promise<void> {
  if (pendingWrites.size === 0) return;
  await Promise.allSettled(Array.from(pendingWrites));
}

export async function sealSecret(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  if (plaintext.startsWith(VAULT_V2_PREFIX)) return plaintext;

  if (!activeVaultKey) {
    if (vaultLockedByPolicy || isSecurityLockEnabledInStorage() || (await hasWrappedMasterKey())) {
      throw new Error('VAULT_LOCKED: Không thể mã hóa khi ứng dụng đang khóa.');
    }
    const ok = await initVault({ isLockEnabled: false });
    if (!ok || !activeVaultKey) {
      throw new Error('VAULT_LOCKED: Không thể khởi tạo khóa mã hóa cục bộ.');
    }
  }

  return encryptWithKey(activeVaultKey, plaintext);
}

export async function unsealSecret(stored: string | null | undefined): Promise<string> {
  if (!stored || typeof stored !== 'string') return '';

  if (stored.startsWith(VAULT_V2_PREFIX)) {
    if (!activeVaultKey) {
      if (!vaultLockedByPolicy && !isSecurityLockEnabledInStorage() && !(await hasWrappedMasterKey())) {
        await initVault({ isLockEnabled: false });
      }
    }
    if (!activeVaultKey) {
      throw new Error('VAULT_LOCKED: Ứng dụng đang khóa, không thể giải mã bí mật.');
    }
    return decryptWithKey(activeVaultKey, stored);
  }

  if (stored.startsWith(LEGACY_V1_PREFIX)) {
    return unsealLegacyV1Secret(stored);
  }

  return stored;
}

// ────────────────────────────────────────────────────────────────────────────
// Synchronous RAM Cache Layer for React UI Consumers (localStorage-backed)
// Never writes plaintext or fmv1: to localStorage; writes fmv2: asynchronously.
// ────────────────────────────────────────────────────────────────────────────
export function hasSealedLocalSecret(storageKey: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(storageKey);
    return Boolean(raw && raw.startsWith(VAULT_V2_PREFIX));
  } catch {
    return false;
  }
}

export function getCachedLocalSecret(storageKey: string): string {
  if (activeVaultKey && unlockedSecretCache.has(storageKey)) {
    return unlockedSecretCache.get(storageKey) || '';
  }
  if (vaultLockedByPolicy || isSecurityLockEnabledInStorage()) {
    return '';
  }
  if (typeof localStorage === 'undefined') return '';
  const raw = localStorage.getItem(storageKey);
  if (!raw) return '';
  if (raw.startsWith(VAULT_V2_PREFIX)) {
    // Vault is still initializing asynchronously; never leak ciphertext
    return '';
  }
  if (raw.startsWith(LEGACY_V1_PREFIX)) {
    return unsealLegacyV1Secret(raw);
  }
  return raw;
}

export function setCachedLocalSecret(storageKey: string, plaintext: string): Promise<void> {
  if (!plaintext) {
    removeCachedLocalSecret(storageKey);
    return Promise.resolve();
  }
  const writeVersion = bumpKeyWriteVersion(storageKey);
  const writeEpoch = vaultEpoch;
  unlockedSecretCache.set(storageKey, plaintext);
  const task = (async () => {
    try {
      const sealed = await sealSecret(plaintext);
      // Guard against out-of-order async writes, concurrent deletes, or vault lock/wipe
      if (vaultEpoch !== writeEpoch || keyWriteVersions.get(storageKey) !== writeVersion) {
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(storageKey, sealed);
      }
    } catch (err) {
      console.warn(`[LocalSecretVault] Failed to seal key "${storageKey}":`, err);
    }
  })();
  pendingWrites.add(task);
  task.finally(() => pendingWrites.delete(task));
  return task;
}

export function removeCachedLocalSecret(storageKey: string): void {
  bumpKeyWriteVersion(storageKey);
  unlockedSecretCache.delete(storageKey);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(storageKey);
    } catch {}
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Re-encryption & PIN / Passphrase Wrapping Operations
// ────────────────────────────────────────────────────────────────────────────
async function reencryptAllManagedSecrets(oldKey: CryptoKey | null, newKey: CryptoKey): Promise<void> {
  // 1. Re-encrypt managed localStorage secrets
  if (typeof localStorage !== 'undefined') {
    for (const storageKey of getManagedLocalStorageSecretKeys()) {
      try {
        let plain = unlockedSecretCache.get(storageKey);
        if (plain === undefined) {
          const raw = localStorage.getItem(storageKey);
          if (!raw) continue;
          if (raw.startsWith(VAULT_V2_PREFIX)) {
            if (!oldKey) continue;
            plain = await decryptWithKey(oldKey, raw);
          } else if (raw.startsWith(LEGACY_V1_PREFIX)) {
            plain = unsealLegacyV1Secret(raw);
          } else {
            plain = raw;
          }
        }
        if (!plain) continue;
        const resealed = await encryptWithKey(newKey, plain);
        localStorage.setItem(storageKey, resealed);
        unlockedSecretCache.set(storageKey, plain);
      } catch (err) {
        console.warn(`[LocalSecretVault] Could not re-encrypt ${storageKey}:`, err);
      }
    }
  }

  // 2. Re-encrypt IndexedDB account passwords & note passwords
  if (typeof indexedDB !== 'undefined') {
    try {
      const accounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
      for (const acc of accounts) {
        if (!acc.password) continue;
        let plain: string;
        if (acc.password.startsWith(VAULT_V2_PREFIX)) {
          if (!oldKey) continue;
          plain = await decryptWithKey(oldKey, acc.password);
        } else if (acc.password.startsWith(LEGACY_V1_PREFIX)) {
          plain = unsealLegacyV1Secret(acc.password);
        } else {
          plain = acc.password;
        }
        const resealed = await encryptWithKey(newKey, plain);
        await idbPut<AccountItem>(STORES.ACCOUNTS, { ...acc, password: resealed });
      }
    } catch {
      // Ignore if DB does not exist yet
    }
    try {
      const notes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
      for (const note of notes) {
        if (!note.password) continue;
        let plain: string;
        if (note.password.startsWith(VAULT_V2_PREFIX)) {
          if (!oldKey) continue;
          plain = await decryptWithKey(oldKey, note.password);
        } else if (note.password.startsWith(LEGACY_V1_PREFIX)) {
          plain = unsealLegacyV1Secret(note.password);
        } else {
          plain = note.password;
        }
        const resealed = await encryptWithKey(newKey, plain);
        await idbPut<QuickNoteItem>(STORES.NOTES, { ...note, password: resealed });
      }
    } catch {
      // Ignore if DB does not exist yet
    }
  }

  // 3. Re-encrypt auto-snapshots in FM_AUTO_SNAPSHOTS_DB if present
  if (typeof indexedDB !== 'undefined') {
    try {
      await reencryptAutoSnapshots(oldKey, newKey);
    } catch {
      // Ignore if snapshot DB does not exist yet
    }
  }
}

async function reencryptAutoSnapshots(oldKey: CryptoKey | null, newKey: CryptoKey): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('FM_AUTO_SNAPSHOTS_DB', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('snapshots')) {
        req.result.createObjectStore('snapshots', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  try {
    const records = await new Promise<Array<{ id: string; payload: string }>>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readonly');
      const req = tx.objectStore('snapshots').getAll();
      tx.oncomplete = () => resolve(req.result || []);
      tx.onerror = () => reject(tx.error || req.error);
    });

    for (const rec of records) {
      if (!rec || typeof rec.payload !== 'string' || !rec.payload) continue;
      let plain: string;
      if (rec.payload.startsWith(VAULT_V2_PREFIX)) {
        if (!oldKey) continue;
        plain = await decryptWithKey(oldKey, rec.payload);
      } else if (rec.payload.startsWith(LEGACY_V1_PREFIX)) {
        plain = unsealLegacyV1Secret(rec.payload);
      } else {
        plain = rec.payload;
      }
      const resealed = await encryptWithKey(newKey, plain);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('snapshots', 'readwrite');
        tx.objectStore('snapshots').put({ ...rec, payload: resealed });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } finally {
    db.close();
  }
}

/**
 * Enable cryptographic PIN/Passphrase protection:
 * Generates a fresh master key, wraps it via PBKDF2-600k + AES-KW, re-encrypts all local secrets,
 * and deletes any unprotected master key from IndexedDB.
 */
export async function enablePinVaultProtection(
  secret: string,
  mode: LockCredentialMode = 'pin',
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<void> {
  await flushPendingVaultWrites();

  // Capture old key (if any) so existing fmv2: secrets can be decrypted & re-encrypted
  const oldKey = activeVaultKey || (await getVaultKeyRecord<CryptoKey>(VAULT_KEY_SLOTS.MASTER_KEY));

  // Generate a fresh master key transiently extractable for wrapping, then convert to non-extractable runtime handle
  const transientMasterKey = await generateMasterKey(true);
  const wrappedRecord = await wrapMasterKeyWithSecret(transientMasterKey, secret, 'PIN', mode, iterations);
  const runtimeNonExtractableKey = await toNonExtractableKey(transientMasterKey);

  // Re-encrypt all secrets under the new master key BEFORE removing old master key
  await reencryptAllManagedSecrets(oldKey, runtimeNonExtractableKey);

  // Persist wrapped key and remove raw/unwrapped master key & any stale recovery wrapper
  await putVaultKeyRecord(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY, wrappedRecord);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.MASTER_KEY);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);

  activeVaultKey = runtimeNonExtractableKey;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
}

/**
 * Unlock vault by cryptographically unwrapping the AES-KW master key with PIN/Passphrase.
 * Returns true ONLY if unwrapKey succeeds.
 */
export async function unlockVaultWithSecret(secret: string): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    return false;
  }
  const unwrapped = await unwrapMasterKeyWithSecret(wrappedRecord, secret, 'PIN', false);
  if (!unwrapped) {
    return false;
  }

  activeVaultKey = unwrapped;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  await migrateLegacySecrets();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
  }
  return true;
}

/**
 * Change PIN/Passphrase atomically without needing to re-encrypt every record:
 * Unwraps the master key with currentSecret, re-wraps the same master key with newSecret.
 */
export async function changePinVaultProtection(
  currentSecret: string,
  newSecret: string,
  newMode: LockCredentialMode = 'pin',
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    // Legacy user had PIN enabled before vault v2 wrapping existed -> create wrapped key now
    await enablePinVaultProtection(newSecret, newMode, iterations);
    return true;
  }
  const transientMasterKey = await unwrapMasterKeyWithSecret(wrappedRecord, currentSecret, 'PIN', true);
  if (!transientMasterKey) return false;

  const newWrapped = await wrapMasterKeyWithSecret(transientMasterKey, newSecret, 'PIN', newMode, iterations);
  await putVaultKeyRecord(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY, newWrapped);
  activeVaultKey = await toNonExtractableKey(transientMasterKey);
  return true;
}

/**
 * Wrap the active master key with the user's Recovery Key so recovery preserves 100% of encrypted data.
 */
export async function wrapVaultKeyForRecovery(
  currentSecret: string,
  normalizedRecoveryKey: string,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    // Migrate legacy PIN user first so master key exists in wrapped form
    await enablePinVaultProtection(currentSecret, 'pin', iterations);
  }
  const currentWrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!currentWrapped) return false;

  const transientMasterKey = await unwrapMasterKeyWithSecret(currentWrapped, currentSecret, 'PIN', true);
  if (!transientMasterKey) return false;

  const recoveryWrapped = await wrapMasterKeyWithSecret(
    transientMasterKey,
    normalizedRecoveryKey,
    'RECOVERY',
    undefined,
    iterations
  );
  await putVaultKeyRecord(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY, recoveryWrapped);
  return true;
}

/**
 * Disable PIN protection and return to non-extractable device master key stored in IndexedDB.
 */
export async function disablePinVaultProtection(currentSecret: string): Promise<boolean> {
  const wrappedRecord = await getVaultKeyRecord<WrappedMasterKeyRecord>(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  if (!wrappedRecord) {
    vaultLockedByPolicy = false;
    await initVault({ isLockEnabled: false });
    return true;
  }
  const unwrappedNonExtractable = await unwrapMasterKeyWithSecret(wrappedRecord, currentSecret, 'PIN', false);
  if (!unwrappedNonExtractable) return false;

  await putVaultKeyRecord(VAULT_KEY_SLOTS.MASTER_KEY, unwrappedNonExtractable);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);

  activeVaultKey = unwrappedNonExtractable;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  return true;
}

/**
 * Unlock and disable PIN protection via Recovery Key while preserving all encrypted data.
 */
export async function unlockAndDisablePinWithRecovery(normalizedRecoveryKey: string): Promise<boolean> {
  const recoveryWrapped = await getVaultKeyRecord<WrappedMasterKeyRecord>(
    VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY
  );
  if (!recoveryWrapped) {
    // Legacy user without recovery-wrapped master key -> if no wrapped master key exists, unlock normally
    const hasWrapped = await hasWrappedMasterKey();
    if (!hasWrapped) {
      vaultLockedByPolicy = false;
      await initVault({ isLockEnabled: false });
      return true;
    }
    return false;
  }

  const unwrappedNonExtractable = await unwrapMasterKeyWithSecret(
    recoveryWrapped,
    normalizedRecoveryKey,
    'RECOVERY',
    false
  );
  if (!unwrappedNonExtractable) return false;

  await putVaultKeyRecord(VAULT_KEY_SLOTS.MASTER_KEY, unwrappedNonExtractable);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.WRAPPED_MASTER_KEY);
  await deleteVaultKeyRecord(VAULT_KEY_SLOTS.RECOVERY_WRAPPED_MASTER_KEY);

  activeVaultKey = unwrappedNonExtractable;
  vaultLockedByPolicy = false;
  await hydrateUnlockedCache();
  await migrateLegacySecrets();
  dispatchVaultEvent(VAULT_UNLOCKED_EVENT);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
  }
  return true;
}

/**
 * Completely destroy all vault keys and clear memory (called on Wipe & Reset).
 */
export async function wipeVaultKeys(): Promise<void> {
  vaultEpoch += 1;
  keyWriteVersions.clear();
  activeVaultKey = null;
  vaultLockedByPolicy = false;
  unlockedSecretCache.clear();
  await clearVaultKeyStore();
}

/**
 * Test-only reset helper to reset in-memory state between unit tests.
 */
export function __resetVaultMemoryForTests(): void {
  vaultEpoch += 1;
  keyWriteVersions.clear();
  activeVaultKey = null;
  vaultLockedByPolicy = false;
  initPromise = null;
  unlockedSecretCache.clear();
}

/**
 * @deprecated Legacy read-only compatibility alias. Use `unsealSecret()` / `getCachedLocalSecret()`.
 */
export function unsealLocalSecret(stored: string | null | undefined): string {
  return unsealLegacyV1Secret(stored);
}
