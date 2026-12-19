import { safeEvaluateMath } from './mathNotesService.js';
import { sanitizeUrl } from '../lib/utils.js';
import { cryptoService } from './cryptoService.js';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`[FAIL] ${message}`);
    process.exit(1);
  }
}

async function assertRejects(fn: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await fn();
  } catch {
    return;
  }
  console.error(`[FAIL] Expected rejection: ${message}`);
  process.exit(1);
}

async function runSecurityVerification() {
  console.log('=== VERIFYING SANITIZE URL ===');
  assert(sanitizeUrl('javascript:alert(1)') === '', 'Failed to block javascript:');
  assert(sanitizeUrl('java\0script:alert(1)') === '', 'Failed to block null-byte javascript:');
  assert(sanitizeUrl('jav\tascript:alert(1)') === '', 'Failed to block tab javascript:');
  assert(sanitizeUrl('&#106;avascript:alert(1)') === '', 'Failed to block decimal entity javascript:');
  assert(sanitizeUrl('vbscript:msgbox(1)') === '', 'Failed to block vbscript:');
  assert(sanitizeUrl('data:text/html,<script>alert(1)</script>') === '', 'Failed to block data:text/html');
  assert(sanitizeUrl('data:image/svg+xml,<svg onload=alert(1)>') === '', 'Failed to block data:image/svg+xml');
  assert(sanitizeUrl('blob:https://evil.com') === '', 'Failed to block blob:');
  assert(sanitizeUrl('file:///etc/passwd') === '', 'Failed to block file:');
  assert(sanitizeUrl('https://farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed safe https');
  assert(sanitizeUrl('farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed domain prefix');
  assert(sanitizeUrl('//farmersmarket.vn/po') === 'https://farmersmarket.vn/po', 'Failed protocol-relative https');
  console.log('[PASS] sanitizeUrl: 12/12 test vectors blocked/sanitized correctly');

  console.log('=== VERIFYING SAFE MATH AST EVALUATOR (ZERO NEW FUNCTION / EVAL) ===');
  assert(safeEvaluateMath('10 + 20') === 30, '10 + 20 failed');
  assert(safeEvaluateMath('50k + 20k') === 70000, '50k + 20k failed');
  assert(safeEvaluateMath('200 + 10%') === 220, '200 + 10% failed');
  assert(safeEvaluateMath('100 - 15%') === 85, '100 - 15% failed');
  assert(safeEvaluateMath('sqrt(16) * 5') === 20, 'sqrt failed');
  assert(safeEvaluateMath('min(10, 5, 20) + max(1, 2)') === 7, 'min/max failed');
  assert(safeEvaluateMath('gia * soluong', { gia: '50k', soluong: '4' }) === 200000, 'variables failed');
  assert(safeEvaluateMath('console.log(1)') === null, 'code injection was not blocked');
  assert(safeEvaluateMath('process.exit()') === null, 'process call was not blocked');
  assert(safeEvaluateMath('alert(1)') === null, 'alert call was not blocked');
  assert(safeEvaluateMath('window.location') === null, 'window access was not blocked');
  assert(safeEvaluateMath('constructor.constructor("return 1")()') === null, 'constructor escape was not blocked');
  assert(safeEvaluateMath('__proto__') === null, '__proto__ access was not blocked');
  console.log('[PASS] safeEvaluateMath: 13/13 mathematical and security vectors passed');

  console.log('=== VERIFYING AES-GCM-256 + PBKDF2 CRYPTO SERVICE ===');
  const secretPlaintext = JSON.stringify({
    note: 'Đơn hàng Farmers Market 🍎 — PO #FM-2026-009',
    credentials: { user: 'procurement@farmersmarket.vn' },
  });
  const passphrase = 'Strong-Passphrase!2026#FM';

  const pkg1 = await cryptoService.encrypt(secretPlaintext, passphrase);
  const pkg2 = await cryptoService.encrypt(secretPlaintext, passphrase);
  assert(pkg1.algorithm === 'AES-GCM-256' && pkg1.kdf === 'PBKDF2', 'Encrypted package metadata must match AES-GCM-256/PBKDF2');
  assert(pkg1.iterations === 600000, 'New encrypted packages must use 600,000 PBKDF2-HMAC-SHA256 iterations (OWASP 2026)');
  assert(pkg1.salt !== pkg2.salt && pkg1.iv !== pkg2.iv && pkg1.ciphertext !== pkg2.ciphertext, 'Each encryption must use fresh random salt & IV');

  const decrypted = await cryptoService.decrypt(pkg1, passphrase);
  assert(decrypted === secretPlaintext, 'Decrypted plaintext must match original exactly');

  // Backward-compatibility check: legacy 100,000-iteration packages must still decrypt cleanly
  const legacySalt = crypto.getRandomValues(new Uint8Array(16));
  const legacyIv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const legacyKeyMat = await crypto.subtle.importKey('raw', enc.encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']);
  const legacyAesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: legacySalt, iterations: 100000, hash: 'SHA-256' },
    legacyKeyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const legacyCt = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: legacyIv }, legacyAesKey, enc.encode('legacy-backup-2025'));
  const toB64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...(buf instanceof Uint8Array ? buf : new Uint8Array(buf))));
  const legacyDecrypted = await cryptoService.decrypt(
    { algorithm: 'AES-GCM-256', kdf: 'PBKDF2', iterations: 100000, salt: toB64(legacySalt), iv: toB64(legacyIv), ciphertext: toB64(legacyCt) },
    passphrase
  );
  assert(legacyDecrypted === 'legacy-backup-2025', 'Legacy 100k-iteration backups must remain decryptable');

  // Wrong passphrase rejection
  await assertRejects(
    () => cryptoService.decrypt(pkg1, 'Wrong-Passphrase!'),
    'Wrong passphrase must be rejected'
  );

  // Tampered ciphertext (bit-flip) rejection
  const flippedCipher = pkg1.ciphertext.slice(0, -4) + (pkg1.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, ciphertext: flippedCipher }, passphrase),
    'Tampered ciphertext must fail AES-GCM authentication'
  );

  // Tampered IV rejection
  const flippedIv = pkg1.iv.slice(0, -2) + (pkg1.iv.endsWith('AA') ? 'BB' : 'AA');
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iv: flippedIv }, passphrase),
    'Tampered IV must fail AES-GCM authentication'
  );

  // Invalid KDF iterations (0, too low, too high) rejection
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 0 }, passphrase),
    'Zero KDF iterations must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 100 }, passphrase),
    'Too-low KDF iterations (< 10,000) must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 99_000_000 }, passphrase),
    'Too-high KDF iterations (> 1,000,000) must be rejected (DoS guard)'
  );

  // Malformed algorithm / salt / IV / base64 rejection
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, algorithm: 'AES-CBC' as any }, passphrase),
    'Unsupported algorithm must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iv: 'AAAA' }, passphrase),
    'Invalid IV byte length must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, ciphertext: 'not!valid!base64!!!' }, passphrase),
    'Malformed base64 ciphertext must be rejected'
  );

  // Deterministic SHA-256 verification
  const hashA = await cryptoService.sha256('farmers-market-integrity');
  const hashB = await cryptoService.sha256('farmers-market-integrity');
  assert(hashA === hashB && /^[a-f0-9]{64}$/.test(hashA), 'SHA-256 must be deterministic 64-char hex');
  console.log('[PASS] cryptoService: 11/11 AES-GCM-256 / PBKDF2 / tamper / DoS vectors passed');

  console.log('=== ALL HARDENING CHECKS VERIFIED SUCCESSFULLY ===');
}

runSecurityVerification().catch((err) => {
  console.error('❌ Security verification failed:', err);
  process.exit(1);
});
