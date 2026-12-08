import { safeEvaluateMath } from './mathNotesService.js';
import { sanitizeUrl } from '../lib/utils.js';
import { cryptoService } from './cryptoService.js';
import { sanitizeNoteHTML } from './backupService.js';

function assertOrThrow(cond: boolean, msg: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

console.log('=== VERIFYING SANITIZE URL ===');
assertOrThrow(sanitizeUrl('javascript:alert(1)') === '', 'Failed to block javascript:');
assertOrThrow(sanitizeUrl('java\0script:alert(1)') === '', 'Failed to block null-byte javascript:');
assertOrThrow(sanitizeUrl('jav\tascript:alert(1)') === '', 'Failed to block tab javascript:');
assertOrThrow(sanitizeUrl('data:text/html,<script>alert(1)</script>') === '', 'Failed to block data:');
assertOrThrow(sanitizeUrl('blob:https://evil.com') === '', 'Failed to block blob:');
assertOrThrow(sanitizeUrl('file:///etc/passwd') === '', 'Failed to block file:');
assertOrThrow(sanitizeUrl('https://farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed safe https');
assertOrThrow(sanitizeUrl('farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed domain prefix');
console.log('[PASS] sanitizeUrl: 8/8 test vectors blocked/sanitized correctly');

console.log('=== VERIFYING SAFE MATH AST EVALUATOR (ZERO NEW FUNCTION / EVAL) ===');
assertOrThrow(safeEvaluateMath('10 + 20') === 30, '10 + 20 failed');
assertOrThrow(safeEvaluateMath('50k + 20k') === 70000, '50k + 20k failed');
assertOrThrow(safeEvaluateMath('200 + 10%') === 220, '200 + 10% failed');
assertOrThrow(safeEvaluateMath('100 - 15%') === 85, '100 - 15% failed');
assertOrThrow(safeEvaluateMath('sqrt(16) * 5') === 20, 'sqrt failed');
assertOrThrow(safeEvaluateMath('min(10, 5, 20) + max(1, 2)') === 7, 'min/max failed');
assertOrThrow(safeEvaluateMath('gia * soluong', { gia: '50k', soluong: '4' }) === 200000, 'variables failed');
assertOrThrow(safeEvaluateMath('console.log(1)') === null, 'code injection was not blocked');
assertOrThrow(safeEvaluateMath('process.exit()') === null, 'process call was not blocked');
assertOrThrow(safeEvaluateMath('alert(1)') === null, 'alert call was not blocked');
assertOrThrow(safeEvaluateMath('window.location') === null, 'window access was not blocked');
console.log('[PASS] safeEvaluateMath: 11/11 mathematical and security vectors passed');

console.log('=== VERIFYING HTML SANITIZER (SVG XSS BLOCK) ===');
const svgPayload = '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+" /><p>Safe</p>';
const sanitizedSvg = sanitizeNoteHTML(svgPayload);
assertOrThrow(!sanitizedSvg.includes('image/svg+xml'), 'Failed to block data:image/svg+xml');
assertOrThrow(sanitizedSvg.includes('Safe'), 'Lost safe paragraph');
console.log('[PASS] sanitizeNoteHTML: SVG data URI vector blocked');

(async () => {
  console.log('=== VERIFYING CLIENT CRYPTO (PBKDF2 600K + AES-GCM AAD v2) ===');
  const pkg = await cryptoService.encrypt('FM-Secret-Payload-2026', 'StrongPass#2026');
  assertOrThrow(pkg.iterations === 600000, `Expected 600000 iterations, got ${pkg.iterations}`);
  assertOrThrow(pkg.aadVersion === 2, 'Expected aadVersion === 2');
  const plain = await cryptoService.decrypt(pkg, 'StrongPass#2026');
  assertOrThrow(plain === 'FM-Secret-Payload-2026', 'Round-trip decrypt mismatch');

  let downgradeRejected = false;
  try {
    await cryptoService.decrypt({ ...pkg, iterations: 10000 }, 'StrongPass#2026');
  } catch {
    downgradeRejected = true;
  }
  assertOrThrow(downgradeRejected, 'Failed to reject 10,000 iteration downgrade');

  let wrongPassRejected = false;
  try {
    await cryptoService.decrypt(pkg, 'WrongPassword');
  } catch {
    wrongPassRejected = true;
  }
  assertOrThrow(wrongPassRejected, 'Failed to reject wrong passphrase');
  console.log('[PASS] cryptoService: 600k PBKDF2 + AAD v2 + downgrade/wrong-pass checks passed');
  console.log('=== ALL HARDENING CHECKS VERIFIED SUCCESSFULLY ===');
})();
