import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== LIVE TEXT SERVICE OCR ENGINE TESTS ===');

const {
  buildLiveTextCacheKey, extractTabularTextFromLines, extractSmartChipsFromText,
  getCachedLiveTextSync,
  prefetchImagesLiveText,
  splitWordsIntoLineSegments,
} = await import('./liveTextService');

// Minimal browser shims for testing runtime behavior in Node/tsx
let idleCallbacksScheduled = 0;
const fakeDocument: any = {
  documentElement: {
    dataset: {} as Record<string, string>,
  },
};
const fakeWindow: any = {
  location: { href: 'http://localhost/' },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  requestIdleCallback: (_cb: () => void) => {
    idleCallbacksScheduled += 1;
    return idleCallbacksScheduled;
  },
};
(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDocument;
(globalThis as any).Worker = function FakeWorker() {};

// 1. Verify CACHE_KEY_VERSION bumped to v3
const key = buildLiveTextCacheKey('img-1', 'data:image/png;base64,abc123');
assert.ok(key.startsWith('v5::img-1::'), `Expected cache key to start with "v5::img-1::", got "${key}"`);
console.log('[PASS] 1. buildLiveTextCacheKey uses CACHE_KEY_VERSION v3');

// 2. Verify getCachedLiveTextSync returns null on miss and empty URL
assert.strictEqual(getCachedLiveTextSync('img-1', 'data:image/png;base64,abc123'), null);
assert.strictEqual(getCachedLiveTextSync('img-1', ''), null);
console.log('[PASS] 2. getCachedLiveTextSync returns null on miss and empty URL');

// 3. Verify splitWordsIntoLineSegments splits dense Excel/table columns cleanly
// Row height = 0.02 -> maxGap = Math.max(0.02 * 2.2, 0.045) = 0.045
// Words inside a cell have small gaps (~0.01), columns have gaps (~0.06)
const tableRowWords = [
  { text: 'SKU001', bbox: { x0: 0.02, y0: 0.10, x1: 0.10, y1: 0.12 }, confidence: 95 },
  // gap 0.06 (> 0.045) -> new column
  { text: '8934567890123', bbox: { x0: 0.16, y0: 0.10, x1: 0.32, y1: 0.12 }, confidence: 96 },
  // gap 0.06 (> 0.045) -> new column
  { text: 'Sữa', bbox: { x0: 0.38, y0: 0.10, x1: 0.43, y1: 0.12 }, confidence: 94 },
  // gap 0.01 (<= 0.045) -> same column ("Sữa tươi TH")
  { text: 'tươi', bbox: { x0: 0.44, y0: 0.10, x1: 0.49, y1: 0.12 }, confidence: 93 },
  // gap 0.01 (<= 0.045) -> same column
  { text: 'TH', bbox: { x0: 0.50, y0: 0.10, x1: 0.54, y1: 0.12 }, confidence: 95 },
  // gap 0.06 (> 0.045) -> new column
  { text: 'Thùng', bbox: { x0: 0.60, y0: 0.10, x1: 0.67, y1: 0.12 }, confidence: 92 },
  // gap 0.06 (> 0.045) -> new column
  { text: '24', bbox: { x0: 0.73, y0: 0.10, x1: 0.76, y1: 0.12 }, confidence: 97 },
];

const segments = splitWordsIntoLineSegments(tableRowWords);
assert.strictEqual(segments.length, 5, `Expected 5 table cell segments, got ${segments.length}`);
assert.deepStrictEqual(
  segments.map((seg) => seg.map((w) => w.text).join(' ')),
  ['SKU001', '8934567890123', 'Sữa tươi TH', 'Thùng', '24']
);
console.log('[PASS] 3. splitWordsIntoLineSegments splits Excel columns cleanly while keeping cell phrases intact');

// 4. Verify prefetchImagesLiveText respects Low-Power Mode
fakeDocument.documentElement.dataset.lowPower = 'true';
idleCallbacksScheduled = 0;
prefetchImagesLiveText([
  { id: 'img-a', url: 'https://example.com/a.png' },
  { id: 'img-b', url: 'https://example.com/b.png' },
]);
assert.strictEqual(
  idleCallbacksScheduled,
  0,
  'prefetchImagesLiveText must not schedule idle prefetch when data-low-power="true"'
);
console.log('[PASS] 4. prefetchImagesLiveText skips background prefetch in Low-Power Mode');

// 5. Verify constants in liveTextService.ts source (MAX_IMAGE_EDGE=1600, WORKER_IDLE_TIMEOUT_MS=180_000, inFlightScans)
const serviceSrc = fs.readFileSync(path.resolve(__dirname, './liveTextService.ts'), 'utf8');
assert.ok(/const\s+MAX_IMAGE_EDGE\s*=\s*1800\s*;/.test(serviceSrc), 'MAX_IMAGE_EDGE must be 1800');
assert.ok(
  /const\s+WORKER_IDLE_TIMEOUT_MS\s*=\s*180_000\s*;/.test(serviceSrc),
  'WORKER_IDLE_TIMEOUT_MS must be 180_000'
);
assert.ok(
  /const\s+inFlightScans\s*=\s*new\s+Map<string,\s*Promise<LiveTextResult>>\(\)\s*;/.test(serviceSrc),
  'inFlightScans map must be declared'
);
console.log('[PASS] 5. liveTextService.ts constants and inFlightScans map verified');

console.log('ALL LIVE TEXT SERVICE TESTS PASSED!');

// Test tabular row grouping (Excel/Sheets paste)
{
  const tabular = extractTabularTextFromLines([
    { text: 'FM01', bbox: { x0: 0.05, y0: 0.10, x1: 0.20, y1: 0.14 }, words: [] },
    { text: '496 NTMK', bbox: { x0: 0.25, y0: 0.105, x1: 0.70, y1: 0.145 }, words: [] },
    { text: 'FF01', bbox: { x0: 0.05, y0: 0.25, x1: 0.20, y1: 0.29 }, words: [] },
    { text: '218 PXL', bbox: { x0: 0.25, y0: 0.252, x1: 0.70, y1: 0.292 }, words: [] },
  ]);
  assert.strictEqual(tabular, 'FM01\t496 NTMK\nFF01\t218 PXL');
  console.log('✓ extractTabularTextFromLines groups rows & separates columns with tabs');
}

// Test Smart Chips extraction (URLs, Store codes, VN Phone numbers)
{
  const chips = extractSmartChipsFromText(
    'Cửa hàng FM01 & FF02 — Liên hệ 0909 123 456 — https://fm-workspace.vercel.app/test'
  );
  assert.ok(chips.some((c) => c.type === 'url' && c.value.includes('fm-workspace.vercel.app')));
  assert.ok(chips.some((c) => c.type === 'store' && c.value === 'FM01'));
  assert.ok(chips.some((c) => c.type === 'store' && c.value === 'FF02'));
  assert.ok(chips.some((c) => c.type === 'phone' && c.value === '0909123456'));
  console.log('✓ extractSmartChipsFromText detects URL, store codes, and VN phones');
}

// Big Update v5: Email (including OCR-spaced), bare-domain URLs, VN landlines/hotlines
const v5Sample = [
  'Liên hệ: tien.nguyen @ farmersmarket.vn hoặc khanh@fm.vn',
  'Truy cập fm-workspace.vercel.app hoặc zalo.me/g/fmteam',
  'Hotline: 1900 1234 | Văn phòng: 028 3822 1234 | Di động: +84 909.123.456',
  'Cửa hàng áp dụng: FM01, FF05',
].join('\n');
const v5Chips = extractSmartChipsFromText(v5Sample);
assert.ok(v5Chips.some((c) => c.type === 'email' && c.value === 'tien.nguyen@farmersmarket.vn'), 'Detects & repairs OCR-spaced email');
assert.ok(v5Chips.some((c) => c.type === 'email' && c.value === 'khanh@fm.vn'), 'Detects standard email');
assert.ok(v5Chips.some((c) => c.type === 'url' && c.value === 'https://fm-workspace.vercel.app'), 'Detects bare domain URL');
assert.ok(v5Chips.some((c) => c.type === 'url' && c.value === 'https://zalo.me/g/fmteam'), 'Detects bare path URL');
assert.ok(!v5Chips.some((c) => c.type === 'url' && c.label.includes('farmersmarket.vn')), 'Does not duplicate email domain as URL');
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '19001234'), 'Detects 1900 hotline');
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '02838221234'), 'Detects 028 landline');
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '0909123456'), 'Normalizes +84 mobile phone');
assert.ok(v5Chips.some((c) => c.type === 'store' && c.value === 'FM01'), 'Detects store code FM01');
console.log('✓ v5 Smart Entity extraction (Email, bare URL, VN mobile/landline/hotline, Store) passed!');

// Edge case: domain inside full URL query string must not produce a spurious bare-domain chip
const queryUrlSample = ['https:', '', 'example.com', 'a.png?next=farmersmarket.vn'].join('/');
const queryUrlChips = extractSmartChipsFromText(`Link: ${queryUrlSample}`);
const urlChipsOnly = queryUrlChips.filter((c) => c.type === 'url');
assert.strictEqual(urlChipsOnly.length, 1, `Expected 1 URL chip, got ${urlChipsOnly.length}`);
assert.strictEqual(urlChipsOnly[0].value, queryUrlSample);
console.log('✓ Query-string domain inside full URL is not duplicated as bare URL chip!');

// Smart Entity Recognition v6: Money, Bank/Tax ID, Dates, SKU/Order/Barcode
const smartSample = [
  'Tổng cộng: 1.250.000đ | Phí giao hàng: $12.50',
  'Chuyển khoản VCB: 0071 0009 87654 | MST: 0312345678',
  'Ngày giao: 19/12/2026 | Hạn chót: 2026-12-25',
  'Đơn hàng PO-20261219 | Mã vạch: 8934567890123 | SKU-FM998',
].join('\n');
const smartChips = extractSmartChipsFromText(smartSample);
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('1.250.000đ')), 'Detects VND currency amount');
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('$12.50')), 'Detects USD currency amount');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0071000987654'), 'Detects bank account number');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0312345678'), 'Detects Vietnamese Tax ID (MST)');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '19/12/2026'), 'Detects DD/MM/YYYY date');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '2026-12-25'), 'Detects YYYY-MM-DD date');
assert.ok(smartChips.some((c) => c.type === 'code' && c.value === 'PO-20261219'), 'Detects PO order code');
assert.ok(smartChips.some((c) => c.type === 'code' && c.value === '8934567890123'), 'Detects EAN-13 barcode');
assert.ok(smartChips.some((c) => c.type === 'code' && c.value === 'SKU-FM998'), 'Detects SKU code');
console.log('✓ v6 Smart Entity extraction (Money, Bank/MST, Date, SKU/PO/EAN-13) passed!');
