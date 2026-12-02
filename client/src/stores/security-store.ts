import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SecurityState {
  isLockEnabled: boolean;
  pinHash: string | null;
  isLocked: boolean;
  autoLockMinutes: number; // 0 = never, 5, 15, 30
  lastActiveTimestamp: number;
  
  // Actions
  setPin: (pin: string) => Promise<void>;
  disableLock: (currentPin: string) => Promise<boolean>;
  verifyPin: (pin: string) => Promise<boolean>;
  lockNow: () => void;
  unlock: (pin: string) => Promise<boolean>;
  setAutoLockMinutes: (minutes: number) => void;
  recordActivity: () => void;
  checkAutoLock: () => void;
}

// Per-device unique salt — generated once, stored independently from PIN hash
// This ensures rainbow table attacks against the stored hash are infeasible
const DEVICE_SALT_KEY = 'fm_device_salt_v1';
const PIN_PBKDF2_ITERATIONS = 100_000;
const PIN_PBKDF2_PREFIX = `pbkdf2$${PIN_PBKDF2_ITERATIONS}$`;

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
async function hashPinPBKDF2(pin: string): Promise<string> {
  const deviceSalt = getOrCreateDeviceSalt();
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode('FM_WORKSPACE_PIN::' + deviceSalt),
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
      isLocked: false,
      autoLockMinutes: 0,
      lastActiveTimestamp: Date.now(),

      setPin: async (pin: string) => {
        const hash = await hashPinPBKDF2(pin);
        set({
          isLockEnabled: true,
          pinHash: hash,
          isLocked: false,
          lastActiveTimestamp: Date.now(),
        });
      },

      disableLock: async (currentPin: string) => {
        const { valid } = await verifyStoredPinHash(currentPin, get().pinHash);
        if (valid) {
          set({
            isLockEnabled: false,
            pinHash: null,
            isLocked: false,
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
        const { valid, needsUpgrade } = await verifyStoredPinHash(pin, get().pinHash);
        if (valid) {
          const upgradedHash = needsUpgrade ? await hashPinPBKDF2(pin) : get().pinHash;
          set({ isLocked: false, pinHash: upgradedHash, lastActiveTimestamp: Date.now() });
          return true;
        }
        return false;
      },

      setAutoLockMinutes: (minutes: number) => {
        set({ autoLockMinutes: minutes });
      },

      recordActivity: () => {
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
        isLocked: state.isLocked,
        autoLockMinutes: state.autoLockMinutes,
      }),
    }
  )
);
