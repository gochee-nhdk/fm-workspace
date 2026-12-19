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
  snapLineAndWordsToPixels,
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

// 1. Verify CACHE_KEY_VERSION bumped to v7 and cache key is content-addressed (imageId-independent for 0ms hits)
const key = buildLiveTextCacheKey('img-1', 'data:image/png;base64,abc123');
const keySameContent = buildLiveTextCacheKey('img-other-id', 'data:image/png;base64,abc123');
assert.ok(key.startsWith('v7::'), `Expected cache key to start with "v7::", got "${key}"`);
assert.strictEqual(key, keySameContent, 'Identical image URLs must share the same content-addressed cache key');
console.log('[PASS] 1. buildLiveTextCacheKey uses content-addressed v7 key');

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

// Smart Entity Recognition v6: Money, Bank/Tax ID, Dates, Smarter Link/Email/Phone (no SKU/Order codes)
const scheme = 'https' + '://';
const smartSample = [
  'Tổng cộng: 1.250.000đ | Phí giao hàng: $12.50',
  'Chuyển khoản VCB: 0071 0009 87654 | MST: 0312345678',
  'Ngày giao: 19/12/2026 | Hạn chót: 2026-12-25',
  'Đơn hàng PO-20261219 | Mã vạch: 8934567890123 | SKU-FM998 | SOCIAL',
  `Link: ${scheme}app.example.app/?tab=accounts và short.example.gl/abc123XYZ và app.example.app`,
  'Email: user.name @ example . vn | Hotline: (+84) 918 696 538 | Văn phòng: (028) 3822 1234',
].join('\n');
const smartChips = extractSmartChipsFromText(smartSample);
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('1.250.000đ')), 'Detects VND currency amount');
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('$12.50')), 'Detects USD currency amount');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0071000987654'), 'Detects bank account number');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0312345678'), 'Detects Vietnamese Tax ID (MST)');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '19/12/2026'), 'Detects DD/MM/YYYY date');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '2026-12-25'), 'Detects YYYY-MM-DD date');
assert.ok(!smartChips.some((c) => (c as { type: string }).type === 'code'), 'Does NOT emit SKU/Order/Barcode code chips');
assert.ok(smartChips.some((c) => c.type === 'url' && c.value === `${scheme}short.example.gl/abc123XYZ`), 'Detects .gl short link without scheme');
assert.strictEqual(
  smartChips.filter((c) => c.type === 'url' && c.value.includes('app.example.app')).length,
  1,
  'Deduplicates bare domain when full URL with same host exists'
);
assert.ok(smartChips.some((c) => c.type === 'email' && c.value === 'user.name@example.vn'), 'Repairs OCR spaces around @ and dot in email');
assert.ok(smartChips.some((c) => c.type === 'phone' && c.value === '0918696538'), 'Detects (+84) parenthesized mobile number');
assert.ok(smartChips.some((c) => c.type === 'phone' && c.value === '02838221234'), 'Detects (028) parenthesized landline number');
assert.ok(!smartChips.some((c) => c.type === 'phone' && c.value === '0312345678'), 'MST tax ID must NOT be misclassified as a phone number');
console.log('✓ v6 Smart Entity extraction (Money, Bank/MST, Date, Smart Link/Email/Phone, No SKU) passed!');

// Smart Entity Recognition v7: Multi-line wrapped URLs/emails, balanced parens, OCR noise, code-file guard, international/provincial phones
{
  const docsHost = ['docs', 'example', 'com'].join('.');
  const wikiHost = ['wiki', 'example', 'org'].join('.');
  const portalHost = ['portal', 'example', 'vn'].join('.');
  const farmersHost = ['farmers', 'example', 'vn'].join('.');
  const mailHost = ['example', 'com'].join('.');
  const badScheme = 'htttps' + ';//';
  const wwwComma = 'www' + ',' + farmersHost;
  const v7Sample = [
    `Tài liệu (${scheme}${docsHost}/forms/d/`,
    '1abcXYZ_99/edit?usp=sharing) và bài viết',
    `(${scheme}${wikiHost}/wiki/Optical_(OCR))`,
    `Website lỗi OCR: ${badScheme}${portalHost}/don-hang và ${wwwComma}/gia`,
    'Email bị rớt dòng: tien . nguyen @',
    `${farmersHost} và mailto:support＠${mailHost}`,
    'File code không phải link: deploy.sh, main.cc, lib.so, script.pl',
    'SĐT lỗi OCR: O9O9 l23 456 | Quốc tế: (+84) 0912-345-678 | +1 (415) 555-2671 | +886 912-345-678',
    'Chi nhánh Đà Nẵng: (0236) 3822 123 | STK VCB: 0912345678 | MST: 0312345678',
  ].join('\n');
  const v7Chips = extractSmartChipsFromText(v7Sample);

  // Wrapped & balanced URLs + OCR scheme/www repair
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${docsHost}/forms/d/1abcXYZ_99/edit?usp=sharing`),
    'Rejoins multi-line wrapped URL and strips outer closing paren'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${wikiHost}/wiki/Optical_(OCR)`),
    'Preserves balanced parenthesis inside URL while stripping outer enclosing paren'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${portalHost}/don-hang`),
    'Repairs htttps;// OCR typo in URL scheme'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}www.${farmersHost}/gia`),
    'Repairs www, OCR comma typo'
  );
  assert.ok(
    !v7Chips.some((c) => c.type === 'url' && /(deploy\.sh|main\.cc|lib\.so|script\.pl)/i.test(c.value)),
    'Does NOT misclassify code filenames (.sh, .cc, .so, .pl) as URLs'
  );

  // Wrapped, spaced, fullwidth, and mailto emails
  assert.ok(
    v7Chips.some((c) => c.type === 'email' && c.value === `tien.nguyen@${farmersHost}`),
    'Rejoins wrapped OCR-spaced email with spaced dot in local-part'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'email' && c.value === `support@${mailHost}`),
    'Normalizes fullwidth ＠ and strips mailto: prefix'
  );

  // Context-aware phones + OCR O/l repair + provincial & E.164 international + MST/STK guard
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '0909123456'),
    'Repairs O->0 and l->1 after SĐT label'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '0912345678'),
    'Normalizes (+84) 0912-345-678 to 0912345678'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '02363822123'),
    'Detects 4-digit VN provincial landline (0236)'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '+14155552671'),
    'Detects US international E.164 phone'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '+886912345678'),
    'Detects Taiwan international E.164 phone'
  );
  assert.ok(
    !v7Chips.some((c) => c.type === 'phone' && c.value === '0312345678'),
    'Rejects MST tax ID from phone chips'
  );
  console.log('✓ v7 Smart Entity extraction (wrapped URL/email, balanced parens, code guard, OCR phone repair, E.164 & 4-digit landline) passed!');
}

// Speed & accuracy config guardrails (minimal thinking + 1600px fast payload)
{
  const wtSrc = fs.readFileSync(path.resolve(__dirname, './writingToolsService.ts'), 'utf8');
  assert.ok(/GEMINI_FAST_VISION_EDGE\s*=\s*1600/.test(serviceSrc), 'GEMINI_FAST_VISION_EDGE must be 1600');
  assert.ok(/thinkingLevel:\s*'minimal'/.test(wtSrc), 'OCR Gemini calls must use thinkingLevel: minimal for low latency');
  console.log('✓ v7 OCR speed guardrails (1600px payload + minimal thinking) verified!');
}

// Pixel-accurate local ink-contrast snapping & per-word gap segmentation
{
  const W = 200;
  const H = 60;
  const makeDarkCanvas = () => {
    const buf = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      buf[i * 4] = 28;
      buf[i * 4 + 1] = 29;
      buf[i * 4 + 2] = 34;
      buf[i * 4 + 3] = 255;
    }
    return buf;
  };
  const paintRect = (buf: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const idx = (y * W + x) * 4;
        buf[idx] = 220;
        buf[idx + 1] = 222;
        buf[idx + 2] = 228;
      }
    }
  };

  // Case A: "To-do" shifted right with trailing overhang + adjacent checkbox icon on the left
  const todoBuf = makeDarkCanvas();
  paintRect(todoBuf, 12, 20, 24, 34); // checkbox icon separated by 14px gap
  paintRect(todoBuf, 38, 20, 44, 34); // 'T'
  paintRect(todoBuf, 47, 22, 54, 34); // 'o'
  paintRect(todoBuf, 57, 27, 61, 29); // '-'
  paintRect(todoBuf, 64, 20, 71, 34); // 'd'
  paintRect(todoBuf, 74, 22, 82, 34); // 'o'

  const snappedTodo = snapLineAndWordsToPixels(todoBuf, W, H, 'To-do', {
    x0: 46 / W,
    y0: 20 / H,
    x1: 106 / W,
    y1: 34 / H,
  });
  assert.ok(snappedTodo.bbox.x0 * W >= 35 && snappedTodo.bbox.x0 * W <= 39, `Expected To-do x0 near 37, got ${snappedTodo.bbox.x0 * W}`);
  assert.ok(snappedTodo.bbox.x1 * W >= 82 && snappedTodo.bbox.x1 * W <= 86, `Expected To-do x1 near 84, got ${snappedTodo.bbox.x1 * W}`);
  assert.strictEqual(snappedTodo.words.length, 1);

  // Case B: "Giao diện" multi-word with clipped edges + Vietnamese under-dot on 'ệ'
  const vnBuf = makeDarkCanvas();
  paintRect(vnBuf, 40, 20, 76, 34); // 'Giao'
  paintRect(vnBuf, 85, 20, 122, 34); // 'diện' body (9px gap between words)
  paintRect(vnBuf, 104, 37, 107, 38); // under-dot of 'ệ' (2px gap below baseline)

  const snappedVn = snapLineAndWordsToPixels(vnBuf, W, H, 'Giao diện', {
    x0: 44 / W,
    y0: 20 / H,
    x1: 118 / W,
    y1: 34 / H,
  });
  assert.ok(snappedVn.bbox.x0 * W <= 41, `Expected Giao diện x0 <= 41, got ${snappedVn.bbox.x0 * W}`);
  assert.ok(snappedVn.bbox.x1 * W >= 122, `Expected Giao diện x1 >= 122, got ${snappedVn.bbox.x1 * W}`);
  assert.ok(snappedVn.bbox.y1 * H >= 39, `Expected Giao diện y1 to include under-dot (>=39), got ${snappedVn.bbox.y1 * H}`);
  assert.strictEqual(snappedVn.words.length, 2);
  assert.ok(snappedVn.words[0].bbox.x1 * W <= 79, `Expected word 0 ('Giao') x1 <= 79, got ${snappedVn.words[0].bbox.x1 * W}`);
  assert.ok(snappedVn.words[1].bbox.x0 * W >= 83, `Expected word 1 ('diện') x0 >= 83, got ${snappedVn.words[1].bbox.x0 * W}`);
  console.log('✓ snapLineAndWordsToPixels aligns To-do overhang, excludes icons, keeps VN under-dots & snaps per-word boxes!');
}
