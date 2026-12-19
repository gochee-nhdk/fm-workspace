import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  enablePinVaultProtection,
  unlockVaultWithSecret,
  changePinVaultProtection,
  wrapVaultKeyForRecovery,
  disablePinVaultProtection,
  unlockAndDisablePinWithRecovery,
  hasWrappedMasterKey,
  lockVault,
  wipeVaultKeys,
} from '../services/localSecretVault';
import { VAULT_KEY_DB_NAME, type LockCredentialMode } from '../services/storage/vaultKeyStore';
import { closeDatabaseConnection } from '../services/storage/indexedDb';
import { attachmentService } from '../services/attachmentService';

export type { LockCredentialMode };

interface SecurityState {
  isLockEnabled: boolean;
  lockMode: LockCredentialMode;
  pinHash: string | null;
  recoveryKeyHash: string | null;
  isLocked: boolean;
  autoLockMinutes: number; // 0 = never, 5, 15, 30
  lastActiveTimestamp: number;
  failedAttempts: number;
  lockoutUntil: number; // epoch ms when lockout expires

  // Actions
  setPin: (secret: string, mode?: LockCredentialMode, currentSecret?: string) => Promise<void>;
  disableLock: (currentSecret: string) => Promise<boolean>;
  verifyPin: (secret: string) => Promise<boolean>;
  lockNow: () => void;
  unlock: (secret: string) => Promise<boolean>;
  generateRecoveryKey: (currentSecret: string) => Promise<string>;
  unlockWithRecoveryKey: (recoveryKey: string) => Promise<boolean>;
  wipeAndResetAllLocalData: () => Promise<void>;
  setAutoLockMinutes: (minutes: number) => void;
  recordActivity: () => void;
  checkAutoLock: () => void;
}

// Per-device unique salt — generated once, stored independently from PIN hash
const DEVICE_SALT_KEY = 'fm_device_salt_v1';
const PIN_PBKDF2_ITERATIONS = 600_000;
const MIN_LEGACY_PBKDF2_ITERATIONS = 100_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function computeLockoutDurationMs(attempts: number): number {
  if (attempts < 3) return 0;
  if (attempts === 3) return 15_000;       // 15 seconds
  if (attempts === 4) return 30_000;       // 30 seconds
  if (attempts === 5) return 60_000;       // 1 minute
  if (attempts === 6) return 5 * 60_000;   // 5 minutes
  return 15 * 60_000;                      // 15 minutes max backoff
}

function normalizeRecoveryKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function createRandomRecoveryKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let chars = '';
  for (let i = 0; i < bytes.length; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `FM-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

let inMemoryDeviceSalt: string | null = null;

function createRandomSaltHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getOrCreateDeviceSalt(): string {
  if (typeof localStorage === 'undefined') {
    return (inMemoryDeviceSalt ??= 'fm_fallback_memory_salt');
  }
  try {
    let salt = localStorage.getItem(DEVICE_SALT_KEY);
    if (!salt) {
      salt = inMemoryDeviceSalt ?? createRandomSaltHex();
      try {
        localStorage.setItem(DEVICE_SALT_KEY, salt);
      } catch {
        // Storage quota or private mode; retain salt in memory for this session
      }
    }
    inMemoryDeviceSalt = salt;
    return salt;
  } catch {
    return (inMemoryDeviceSalt ??= createRandomSaltHex());
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Legacy SHA-256 hash for backward-compatible verification of pre-PBKDF2 PINs
async function legacySha256(message: string): Promise<string> {
  const deviceSalt = getOrCreateDeviceSalt();
  const msgBuffer = new TextEncoder().encode(message + '::FM_WORKSPACE::' + deviceSalt);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compute PBKDF2-HMAC-SHA256 hash (default 600,000 iterations per OWASP 2023)
async function hashSecretPBKDF2(
  secret: string,
  domainPrefix: string,
  iterations = PIN_PBKDF2_ITERATIONS
): Promise<string> {
  const deviceSalt = getOrCreateDeviceSalt();
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(domainPrefix + deviceSalt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hex = Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `pbkdf2$${iterations}$${hex}`;
}

async function hashPinPBKDF2(secret: string, iterations = PIN_PBKDF2_ITERATIONS): Promise<string> {
  return hashSecretPBKDF2(secret, 'FM_WORKSPACE_PIN::', iterations);
}

async function hashRecoveryKeyPBKDF2(rawKey: string, iterations = PIN_PBKDF2_ITERATIONS): Promise<string> {
  return hashSecretPBKDF2(normalizeRecoveryKey(rawKey), 'FM_WORKSPACE_RECOVERY::', iterations);
}

function parsePbkdf2Iterations(storedHash: string): number | null {
  const match = storedHash.match(/^pbkdf2\$(\d+)\$[0-9a-f]{64}$/i);
  if (!match) return null;
  const iters = Number(match[1]);
  if (!Number.isInteger(iters) || iters < MIN_LEGACY_PBKDF2_ITERATIONS || iters > MAX_PBKDF2_ITERATIONS) {
    return null;
  }
  return iters;
}

async function verifyStoredHash(
  secret: string,
  storedHash: string | null,
  domain: 'PIN' | 'RECOVERY'
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!storedHash) return { valid: false, needsUpgrade: false };
  if (storedHash.startsWith('pbkdf2$')) {
    const iters = parsePbkdf2Iterations(storedHash);
    if (!iters) return { valid: false, needsUpgrade: false };
    const computed =
      domain === 'PIN'
        ? await hashPinPBKDF2(secret, iters)
        : await hashRecoveryKeyPBKDF2(secret, iters);
    const valid = timingSafeEqual(computed, storedHash);
    return { valid, needsUpgrade: valid && iters < PIN_PBKDF2_ITERATIONS };
  }
  if (domain === 'PIN') {
    const legacyComputed = await legacySha256(secret);
    const valid = timingSafeEqual(legacyComputed, storedHash);
    return { valid, needsUpgrade: valid };
  }
  return { valid: false, needsUpgrade: false };
}

async function deleteAllIndexedDBDatabases(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const dbNames = new Set<string>([
    'FM_WORKSPACE_DB',
    'fm_live_text_cache',
    'FM_AUTO_SNAPSHOTS_DB',
    VAULT_KEY_DB_NAME,
  ]);

  try {
    const idbWithDatabases = indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof idbWithDatabases.databases === 'function') {
      const existing = await idbWithDatabases.databases();
      for (const db of existing) {
        if (db.name) dbNames.add(db.name);
      }
    }
  } catch {
    // Fallback to known DB names if indexedDB.databases() is unsupported
  }

  await Promise.all(
    Array.from(dbNames).map(
      (name) =>
        new Promise<void>((resolve) => {
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch {
            resolve();
          }
        })
    )
  );
}

export const useSecurityStore = create<SecurityState>()(
  persist(
    (set, get) => ({
      isLockEnabled: false,
      lockMode: 'pin',
      pinHash: null,
      recoveryKeyHash: null,
      isLocked: false,
      autoLockMinutes: 0,
      lastActiveTimestamp: Date.now(),
      failedAttempts: 0,
      lockoutUntil: 0,

      setPin: async (secret: string, mode: LockCredentialMode = 'pin', currentSecret?: string) => {
        let resetRecoveryHash = false;
        if (get().isLockEnabled) {
          if (currentSecret) {
            const changed = await changePinVaultProtection(currentSecret, secret, mode);
            if (!changed) {
              throw new Error('Không thể xác thực mã bảo vệ hiện tại để đổi mật khẩu kho.');
            }
          } else if (await hasWrappedMasterKey()) {
            throw new Error('Vui lòng nhập mã bảo vệ hiện tại trước khi đổi mật khẩu kho.');
          } else {
            await enablePinVaultProtection(secret, mode);
            resetRecoveryHash = true;
          }
        } else {
          await enablePinVaultProtection(secret, mode);
          resetRecoveryHash = true;
        }

        const hash = await hashPinPBKDF2(secret);
        set((state) => ({
          isLockEnabled: true,
          lockMode: mode,
          pinHash: hash,
          recoveryKeyHash: resetRecoveryHash ? null : state.recoveryKeyHash,
          isLocked: false,
          failedAttempts: 0,
          lockoutUntil: 0,
          lastActiveTimestamp: Date.now(),
        }));
      },

      disableLock: async (currentSecret: string) => {
        const { valid } = await verifyStoredHash(currentSecret, get().pinHash, 'PIN');
        if (!valid) return false;
        const unwrapped = await disablePinVaultProtection(currentSecret);
        if (!unwrapped) return false;
        set({
          isLockEnabled: false,
          lockMode: 'pin',
          pinHash: null,
          recoveryKeyHash: null,
          isLocked: false,
          failedAttempts: 0,
          lockoutUntil: 0,
        });
        return true;
      },

      verifyPin: async (secret: string) => {
        const { valid } = await verifyStoredHash(secret, get().pinHash, 'PIN');
        return valid;
      },

      lockNow: () => {
        if (get().isLockEnabled) {
          lockVault();
          set({ isLocked: true });
        }
      },

      unlock: async (secret: string) => {
        const now = Date.now();
        if (now < get().lockoutUntil) {
          return false;
        }

        const wrappedExists = await hasWrappedMasterKey();
        let valid = false;
        let needsHashUpgrade = false;

        if (wrappedExists) {
          // Cryptographic unlock: succeeds ONLY if AES-KW unwrapKey succeeds with the real PIN/passphrase
          const unwrappedOk = await unlockVaultWithSecret(secret);
          if (unwrappedOk) {
            valid = true;
            const hashCheck = await verifyStoredHash(secret, get().pinHash, 'PIN');
            needsHashUpgrade = !hashCheck.valid || hashCheck.needsUpgrade;
          }
        } else {
          // Legacy pre-v2 PIN migration path: verify stored hash then immediately wrap master key
          const hashCheck = await verifyStoredHash(secret, get().pinHash, 'PIN');
          if (hashCheck.valid) {
            await enablePinVaultProtection(secret, get().lockMode || 'pin');
            valid = true;
            needsHashUpgrade = true;
          }
        }

        if (valid) {
          const upgradedHash = needsHashUpgrade ? await hashPinPBKDF2(secret) : get().pinHash;
          set({
            isLocked: false,
            pinHash: upgradedHash,
            failedAttempts: 0,
            lockoutUntil: 0,
            lastActiveTimestamp: now,
          });
          return true;
        }

        const nextAttempts = get().failedAttempts + 1;
        const backoffMs = computeLockoutDurationMs(nextAttempts);
        set({
          failedAttempts: nextAttempts,
          lockoutUntil: backoffMs > 0 ? now + backoffMs : 0,
        });
        return false;
      },

      generateRecoveryKey: async (currentSecret: string) => {
        const { valid } = await verifyStoredHash(currentSecret, get().pinHash, 'PIN');
        if (!valid) {
          throw new Error('Mã bảo vệ hiện tại không chính xác.');
        }
        const key = createRandomRecoveryKey();
        const wrapped = await wrapVaultKeyForRecovery(currentSecret, normalizeRecoveryKey(key));
        if (!wrapped) {
          throw new Error('Không thể bọc khóa kho bằng Mã Khôi Phục.');
        }
        const hash = await hashRecoveryKeyPBKDF2(key);
        set({ recoveryKeyHash: hash });
        return key;
      },

      unlockWithRecoveryKey: async (recoveryKey: string) => {
        const now = Date.now();
        if (now < get().lockoutUntil) {
          return false;
        }

        const storedHash = get().recoveryKeyHash;
        if (!storedHash || !recoveryKey.trim()) return false;

        const recordFailedAttempt = () => {
          const nextAttempts = get().failedAttempts + 1;
          const backoffMs = computeLockoutDurationMs(nextAttempts);
          set({
            failedAttempts: nextAttempts,
            lockoutUntil: backoffMs > 0 ? now + backoffMs : 0,
          });
        };

        const { valid } = await verifyStoredHash(recoveryKey, storedHash, 'RECOVERY');
        if (!valid) {
          recordFailedAttempt();
          return false;
        }

        const unwrapped = await unlockAndDisablePinWithRecovery(normalizeRecoveryKey(recoveryKey));
        if (!unwrapped) {
          recordFailedAttempt();
          return false;
        }

        set({
          isLocked: false,
          isLockEnabled: false,
          lockMode: 'pin',
          pinHash: null,
          recoveryKeyHash: null,
          failedAttempts: 0,
          lockoutUntil: 0,
          lastActiveTimestamp: now,
        });
        return true;
      },

      wipeAndResetAllLocalData: async () => {
        // 1. Close active IndexedDB handles first so deleteDatabase is never blocked (`onblocked`)
        closeDatabaseConnection();
        const { closeLiveTextCacheDb } = await import('../services/liveTextService');
        await closeLiveTextCacheDb();
        // 2. Revoke all cached in-memory blob object URLs
        attachmentService.revokeAllObjectUrls();
        // 3. Destroy vault keys & delete all IndexedDB databases
        await wipeVaultKeys();
        await deleteAllIndexedDBDatabases();
        // 4. Purge Service Worker CacheStorage & unregister workers
        try {
          if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
            const cacheNames = await caches.keys();
            await Promise.all(cacheNames.map((name) => caches.delete(name).catch(() => false)));
          }
          if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
          }
        } catch {
          // Ignore cache/SW errors in restricted or headless environments
        }
        // 5. Clear localStorage & sessionStorage
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.clear();
          }
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.clear();
          }
        } catch {
          // Ignore storage access errors in restricted environments
        }
        set({
          isLockEnabled: false,
          lockMode: 'pin',
          pinHash: null,
          recoveryKeyHash: null,
          isLocked: false,
          autoLockMinutes: 0,
          failedAttempts: 0,
          lockoutUntil: 0,
          lastActiveTimestamp: Date.now(),
        });
      },

      setAutoLockMinutes: (minutes: number) => {
        set({ autoLockMinutes: minutes });
      },

      recordActivity: () => {
        if (get().isLocked) return;
        const now = Date.now();
        if (now - get().lastActiveTimestamp > 30_000) {
          set({ lastActiveTimestamp: now });
        }
      },

      checkAutoLock: () => {
        const state = get();
        if (!state.isLockEnabled || state.isLocked || state.autoLockMinutes <= 0) {
          return;
        }
        const elapsedMinutes = (Date.now() - state.lastActiveTimestamp) / (1000 * 60);
        if (elapsedMinutes >= state.autoLockMinutes) {
          lockVault();
          set({ isLocked: true });
        }
      },
    }),
    {
      name: 'fm_local_security_v1',
      // Security: `isLocked` is NEVER persisted to localStorage.
      // Whenever `isLockEnabled` is true, every page reload starts locked until the vault key is unwrapped.
      partialize: (state) => ({
        isLockEnabled: state.isLockEnabled,
        lockMode: state.lockMode,
        pinHash: state.pinHash,
        recoveryKeyHash: state.recoveryKeyHash,
        autoLockMinutes: state.autoLockMinutes,
        lastActiveTimestamp: state.lastActiveTimestamp,
        failedAttempts: state.failedAttempts,
        lockoutUntil: state.lockoutUntil,
      }),
      onRehydrateStorage: () => (state) => {
        if (state && state.isLockEnabled) {
          state.isLocked = true;
          lockVault();
        }
      },
    }
  )
);
