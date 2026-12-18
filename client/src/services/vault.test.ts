import {
  VAULT_V2_PREFIX,
  VAULT_PBKDF2_ITERATIONS,
  initVault,
  lockVault,
  isVaultUnlocked,
  sealSecret,
  unsealSecret,
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
  flushPendingVaultWrites,
  migrateLegacySecrets,
  enablePinVaultProtection,
  unlockVaultWithSecret,
  changePinVaultProtection,
  wrapVaultKeyForRecovery,
  unlockAndDisablePinWithRecovery,
  disablePinVaultProtection,
  wipeVaultKeys,
  __resetVaultMemoryForTests,
} from './localSecretVault.js';

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
  } else {
    console.error(`[FAIL] ${message}`);
    process.exit(1);
  }
}

// Helper to create a legacy fmv1: XOR payload for testing transparent migration
function makeLegacyV1Ciphertext(plaintext: string): string {
  const salt = 'local::fm-workspace-vault';
  const rawBytes = new TextEncoder().encode(plaintext);
  const nonce = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const nonceSeed = `${salt}:${Array.from(nonce).join(',')}`;
  const out = new Uint8Array(nonce.length + rawBytes.length);
  out.set(nonce, 0);
  for (let i = 0; i < rawBytes.length; i++) {
    let h = 0x811c9dc5 ^ i;
    for (let j = 0; j < nonceSeed.length; j++) {
      h ^= nonceSeed.charCodeAt(j);
      h = Math.imul(h, 0x01000193);
    }
    out[nonce.length + i] = rawBytes[i] ^ ((h >>> 0) & 0xff);
  }
  return `fmv1:${Buffer.from(out).toString('base64')}`;
}

function installMockLocalStorage() {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

async function runTests() {
  console.log('=== LOCAL SECRET VAULT V2 (AES-GCM-256 + AES-KW PIN WRAPPING) TESTS ===\n');

  const store = installMockLocalStorage();
  await wipeVaultKeys();
  __resetVaultMemoryForTests();

  // 1. Default PBKDF2 work factor matches OWASP 2023 (600,000 iterations)
  assert(
    VAULT_PBKDF2_ITERATIONS === 600_000,
    '1.1: Default PBKDF2 work factor is 600,000 iterations (OWASP 2023)'
  );

  // 2. Unlocked device vault roundtrip + random 96-bit IV uniqueness
  const initialized = await initVault({ isLockEnabled: false });
  assert(initialized && isVaultUnlocked(), '2.1: initVault initializes unlocked non-extractable device key');

  const secret = 'AIzaSy_Test_Secret_Key_2026!@#';
  const sealed1 = await sealSecret(secret);
  const sealed2 = await sealSecret(secret);
  assert(sealed1.startsWith(VAULT_V2_PREFIX), '2.2: sealSecret outputs fmv2: AES-GCM-256 format');
  assert(!sealed1.includes(secret), '2.3: Ciphertext does not contain plaintext');
  assert(sealed1 !== sealed2, '2.4: Random 96-bit IV guarantees distinct ciphertexts for identical plaintext');
  assert((await unsealSecret(sealed1)) === secret, '2.5: unsealSecret decrypts fmv2: accurately');
  assert((await unsealSecret(sealed2)) === secret, '2.6: Second ciphertext decrypts identically');

  // 3. Authenticated encryption tamper detection (AES-GCM tag)
  const rawPayload = Buffer.from(sealed1.slice(VAULT_V2_PREFIX.length), 'base64');
  rawPayload[rawPayload.length - 1] ^= 0xff;
  const tampered = `${VAULT_V2_PREFIX}${rawPayload.toString('base64')}`;
  let tamperRejected = false;
  try {
    await unsealSecret(tampered);
  } catch {
    tamperRejected = true;
  }
  assert(tamperRejected, '3.1: Tampered AES-GCM ciphertext is cryptographically rejected');

  // 4. Transparent one-way migration from legacy fmv1: XOR -> fmv2: AES-GCM-256
  const legacySmtp = JSON.stringify({ user: 'buyer@farmersmarket.vn', pass: 'app-pass-16chars' });
  store.set('fm_local_smtp_config_v1', makeLegacyV1Ciphertext(legacySmtp));
  const migratedCount = await migrateLegacySecrets();
  const upgradedRaw = store.get('fm_local_smtp_config_v1') || '';
  assert(migratedCount >= 1, '4.1: migrateLegacySecrets detects and upgrades legacy fmv1: entries');
  assert(upgradedRaw.startsWith(VAULT_V2_PREFIX), '4.2: Migrated entry is stored as fmv2: AES-GCM-256');
  assert((await unsealSecret(upgradedRaw)) === legacySmtp, '4.3: Migrated fmv2: decrypts to exact original secret');

  // 5. Synchronous RAM cache writes fmv2: to localStorage and never leaks ciphertext
  await setCachedLocalSecret('fm_gemini_api_key', 'AIzaSyCachedKey987654321');
  await flushPendingVaultWrites();
  const rawLsVal = store.get('fm_gemini_api_key') || '';
  assert(rawLsVal.startsWith(VAULT_V2_PREFIX), '5.1: setCachedLocalSecret persists fmv2: ciphertext to localStorage');
  assert(
    getCachedLocalSecret('fm_gemini_api_key') === 'AIzaSyCachedKey987654321',
    '5.2: getCachedLocalSecret returns plaintext from unlocked RAM cache'
  );

  // 6. Cryptographic PIN / Passphrase Wrapping (AES-KW + PBKDF2)
  // Use 100k iterations in test for speed while testing exact AES-KW wrap/unwrap mechanics
  await enablePinVaultProtection('246810', 'pin', 100_000);
  const sealedUnderPin = await sealSecret('BravoERP$SuperSecret99');

  // Lock vault — clears key & RAM cache
  lockVault();
  assert(!isVaultUnlocked(), '6.1: lockVault clears active key from memory');
  assert(
    getCachedLocalSecret('fm_gemini_api_key') === '',
    '6.2: Locked vault returns empty string for cached secrets'
  );

  let lockedDecryptFailed = false;
  try {
    await unsealSecret(sealedUnderPin);
  } catch {
    lockedDecryptFailed = true;
  }
  assert(lockedDecryptFailed, '6.3: Locked vault refuses to decrypt fmv2: secrets');

  // Wrong PIN cannot unwrap AES-KW master key
  const wrongPinOk = await unlockVaultWithSecret('999999');
  assert(!wrongPinOk && !isVaultUnlocked(), '6.4: Wrong PIN fails AES-KW unwrapKey and keeps vault locked');

  // Correct PIN unwraps AES-KW master key and restores all secrets
  const rightPinOk = await unlockVaultWithSecret('246810');
  assert(rightPinOk && isVaultUnlocked(), '6.5: Correct PIN cryptographically unwraps master key');
  assert(
    (await unsealSecret(sealedUnderPin)) === 'BravoERP$SuperSecret99',
    '6.6: Secrets encrypted before locking decrypt cleanly after PIN unlock'
  );
  assert(
    getCachedLocalSecret('fm_gemini_api_key') === 'AIzaSyCachedKey987654321',
    '6.7: Re-encrypted localStorage secrets hydrate cleanly after PIN unlock'
  );

  // 7. Atomic Change PIN -> Alphanumeric Passphrase
  const changed = await changePinVaultProtection('246810', 'FarmersMarket#2026!', 'passphrase', 100_000);
  assert(changed, '7.1: changePinVaultProtection atomically re-wraps master key with strong Passphrase');
  lockVault();
  assert(!(await unlockVaultWithSecret('246810')), '7.2: Old PIN is rejected after switching to Passphrase');
  assert(
    await unlockVaultWithSecret('FarmersMarket#2026!'),
    '7.3: New Passphrase unwraps master key and preserves prior secrets'
  );
  assert(
    (await unsealSecret(sealedUnderPin)) === 'BravoERP$SuperSecret99',
    '7.4: Prior encrypted secrets remain decryptable after Passphrase rotation'
  );

  // 8. Recovery Key wrapping & data-preserving recovery
  const recoveryCode = 'FMABCD1234EFGH5678';
  const wrappedRecovery = await wrapVaultKeyForRecovery('FarmersMarket#2026!', recoveryCode, 100_000);
  assert(wrappedRecovery, '8.1: wrapVaultKeyForRecovery wraps active master key with Recovery Key');
  lockVault();
  assert(
    !(await unlockAndDisablePinWithRecovery('FMWRONGRECOVERYKEY')),
    '8.2: Wrong Recovery Key cannot unwrap master key'
  );
  assert(
    await unlockAndDisablePinWithRecovery(recoveryCode),
    '8.3: Valid Recovery Key unwraps master key and disables PIN lock'
  );
  assert(
    (await unsealSecret(sealedUnderPin)) === 'BravoERP$SuperSecret99',
    '8.4: Recovery Key preserves 100% of encrypted secrets without data loss'
  );

  // 9. Re-enable PIN then disable cleanly with current PIN
  await enablePinVaultProtection('135790', 'pin', 100_000);
  assert(!(await disablePinVaultProtection('000000')), '9.1: Wrong PIN cannot disable lock');
  assert(await disablePinVaultProtection('135790'), '9.2: Correct PIN unwraps and restores device master key');

  // 10. Rapid concurrent writes & delete-vs-write race protection + dynamic fmv2: hydration
  void setCachedLocalSecret('fm_custom_secret_test', 'v1_stale');
  void setCachedLocalSecret('fm_custom_secret_test', 'v2_latest');
  void setCachedLocalSecret('fm_delete_race_test', 'should_not_resurrect');
  removeCachedLocalSecret('fm_delete_race_test');
  await flushPendingVaultWrites();

  assert(!store.has('fm_delete_race_test'), '10.1: Pending async write cannot resurrect a removed key');
  __resetVaultMemoryForTests();
  await initVault({ isLockEnabled: false });
  assert(
    getCachedLocalSecret('fm_custom_secret_test') === 'v2_latest',
    '10.2: Latest concurrent write wins and dynamically hydrates on reload'
  );

  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  console.log('\n=== ALL LOCAL SECRET VAULT V2 SECURITY TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Vault test failed:', err);
  process.exit(1);
});
