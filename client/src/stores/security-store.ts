import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SecurityState {
  isLockEnabled: boolean;
  pinHash: string | null;
  recoveryKeyHash: string | null;
  isLocked: boolean;
  autoLockMinutes: number; // 0 = never, 5, 15, 30
  lastActiveTimestamp: number;
  failedAttempts: number;
  lockoutUntil: number; // epoch ms when PIN lockout expires

  // Actions
  setPin: (pin: string) => Promise<void>;
  disableLock: (currentPin: string) => Promise<boolean>;
  verifyPin: (pin: string) => Promise<boolean>;
  lockNow: () => void;
  unlock: (pin: string) => Promise<boolean>;
  generateRecoveryKey: () => Promise<string>;
  unlockWithRecoveryKey: (recoveryKey: string) => Promise<boolean>;
  wipeAndResetAllLocalData: () => Promise<void>;
  setAutoLockMinutes: (minutes: number) => void;
  recordActivity: () => void;
  checkAutoLock: () => void;
}

// Per-device unique salt — generated once, stored independently from PIN hash
// This ensures rainbow table attacks against the stored hash are infeasible
const DEVICE_SALT_KEY = 'fm_device_salt_v1';
const PIN_PBKDF2_ITERATIONS = 100_000;
const PIN_PBKDF2_PREFIX = `pbkdf2$${PIN_PBKDF2_ITERATIONS}$`;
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

function getOrCreateDeviceSalt(): string {
  if (typeof localStorage === 'undefined') {
    return 'fm_fallback_memory_salt';
  }
  let salt = localStorage.getItem(DEVICE_SALT_KEY);
  if (!salt) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    salt = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEVICE_SALT_KEY, salt);
  }
  return salt;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Legacy SHA-256 hash for backward-compatible verification of existing PINs
async function legacySha256(message: string): Promise<string> {
  const deviceSalt = getOrCreateDeviceSalt();
  const msgBuffer = new TextEncoder().encode(message + '::FM_WORKSPACE::' + deviceSalt);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compute PBKDF2-HMAC-SHA256 hash (100,000 iterations) with per-device salt
async function hashSecretPBKDF2(secret: string, domainPrefix: string): Promise<string> {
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
      iterations: PIN_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hex = Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${PIN_PBKDF2_PREFIX}${hex}`;
}

async function hashPinPBKDF2(pin: string): Promise<string> {
  return hashSecretPBKDF2(pin, 'FM_WORKSPACE_PIN::');
}

async function hashRecoveryKeyPBKDF2(rawKey: string): Promise<string> {
  return hashSecretPBKDF2(normalizeRecoveryKey(rawKey), 'FM_WORKSPACE_RECOVERY::');
}

async function deleteAllIndexedDBDatabases(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const dbNames = new Set<string>(['FM_WORKSPACE_DB', 'fm_live_text_cache', 'FM_AUTO_SNAPSHOTS_DB']);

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

async function verifyStoredPinHash(pin: string, storedHash: string | null): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!storedHash) return { valid: false, needsUpgrade: false };
  if (storedHash.startsWith('pbkdf2$')) {
    const computed = await hashPinPBKDF2(pin);
    return { valid: timingSafeEqual(computed, storedHash), needsUpgrade: false };
  }
  const legacyComputed = await legacySha256(pin);
  const valid = timingSafeEqual(legacyComputed, storedHash);
  return { valid, needsUpgrade: valid };
}

export const useSecurityStore = create<SecurityState>()(
  persist(
    (set, get) => ({
      isLockEnabled: false,
      pinHash: null,
      recoveryKeyHash: null,
      isLocked: false,
      autoLockMinutes: 0,
      lastActiveTimestamp: Date.now(),
      failedAttempts: 0,
      lockoutUntil: 0,

      setPin: async (pin: string) => {
        const hash = await hashPinPBKDF2(pin);
        set({
          isLockEnabled: true,
          pinHash: hash,
          isLocked: false,
          failedAttempts: 0,
          lockoutUntil: 0,
          lastActiveTimestamp: Date.now(),
        });
      },

      disableLock: async (currentPin: string) => {
        const { valid } = await verifyStoredPinHash(currentPin, get().pinHash);
        if (valid) {
          set({
            isLockEnabled: false,
            pinHash: null,
            recoveryKeyHash: null,
            isLocked: false,
            failedAttempts: 0,
            lockoutUntil: 0,
          });
          return true;
        }
        return false;
      },

      verifyPin: async (pin: string) => {
        const { valid } = await verifyStoredPinHash(pin, get().pinHash);
        return valid;
      },

      lockNow: () => {
        if (get().isLockEnabled) {
          set({ isLocked: true });
        }
      },

      unlock: async (pin: string) => {
        const now = Date.now();
        if (now < get().lockoutUntil) {
          return false;
        }

        const { valid, needsUpgrade } = await verifyStoredPinHash(pin, get().pinHash);
        if (valid) {
          const upgradedHash = needsUpgrade ? await hashPinPBKDF2(pin) : get().pinHash;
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

      generateRecoveryKey: async () => {
        const key = createRandomRecoveryKey();
        const hash = await hashRecoveryKeyPBKDF2(key);
        set({ recoveryKeyHash: hash });
        return key;
      },

      unlockWithRecoveryKey: async (recoveryKey: string) => {
        const storedHash = get().recoveryKeyHash;
        if (!storedHash || !recoveryKey.trim()) return false;
        const computed = await hashRecoveryKeyPBKDF2(recoveryKey);
        if (timingSafeEqual(computed, storedHash)) {
          set({
            isLocked: false,
            isLockEnabled: false,
            pinHash: null,
            recoveryKeyHash: null,
            failedAttempts: 0,
            lockoutUntil: 0,
            lastActiveTimestamp: Date.now(),
          });
          return true;
        }
        return false;
      },

      wipeAndResetAllLocalData: async () => {
        await deleteAllIndexedDBDatabases();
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
        // Throttle updates: only write to store if >30 seconds have elapsed since last recorded activity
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
          set({ isLocked: true });
        }
      },
    }),
    {
      name: 'fm_local_security_v1',
      partialize: (state) => ({
        isLockEnabled: state.isLockEnabled,
        pinHash: state.pinHash,
        recoveryKeyHash: state.recoveryKeyHash,
        isLocked: state.isLocked,
        autoLockMinutes: state.autoLockMinutes,
        lastActiveTimestamp: state.lastActiveTimestamp,
        failedAttempts: state.failedAttempts,
        lockoutUntil: state.lockoutUntil,
      }),
    }
  )
);
