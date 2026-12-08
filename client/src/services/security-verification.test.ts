import { safeEvaluateMath } from './mathNotesService.js';
import { sanitizeUrl, formatUserError } from '../lib/utils.js';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

console.log('=== VERIFYING SANITIZE URL ===');
assert(sanitizeUrl('javascript:alert(1)') === '', 'Failed to block javascript:');
assert(sanitizeUrl('java\0script:alert(1)') === '', 'Failed to block null-byte javascript:');
assert(sanitizeUrl('jav\tascript:alert(1)') === '', 'Failed to block tab javascript:');
assert(sanitizeUrl('&#x6a;avascript:alert(1)') === '', 'Failed to block hex-entity javascript:');
assert(sanitizeUrl('java%0ascript:alert(1)') === '', 'Failed to block percent-encoded javascript:');
assert(sanitizeUrl('data:text/html,<script>alert(1)</script>') === '', 'Failed to block data:');
assert(sanitizeUrl('blob:https://evil.com') === '', 'Failed to block blob:');
assert(sanitizeUrl('file:///etc/passwd') === '', 'Failed to block file:');
assert(sanitizeUrl('https://farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed safe https');
assert(sanitizeUrl('farmersmarket.vn') === 'https://farmersmarket.vn', 'Failed domain prefix');
console.log('[PASS] sanitizeUrl: 10/10 test vectors blocked/sanitized correctly');

console.log('=== VERIFYING FORMAT USER ERROR ===');
assert(
  formatUserError(new Error('Failed to fetch'), 'Lỗi mặc định').includes('kết nối mạng'),
  'Failed to localize Failed to fetch'
);
assert(
  formatUserError(new Error('QuotaExceededError'), 'Lỗi mặc định').includes('Bộ nhớ trình duyệt'),
  'Failed to localize QuotaExceededError'
);
assert(
  formatUserError(new Error('Email này đã tồn tại'), 'Lỗi mặc định') === 'Email này đã tồn tại',
  'Failed to preserve Vietnamese message'
);
console.log('[PASS] formatUserError: 3/3 localization vectors passed');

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
console.log('[PASS] safeEvaluateMath: 11/11 mathematical and security vectors passed');
console.log('=== ALL HARDENING CHECKS VERIFIED SUCCESSFULLY ===');
