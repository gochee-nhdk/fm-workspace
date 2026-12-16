import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== WCAG REDUCED-MOTION & LOW-POWER MODE TESTS ===');

// 1. Verify index.css restores WCAG 2.2 SC 2.3.3 @media (prefers-reduced-motion: reduce)
const indexCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf8');
assert.ok(
  /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)[\s\S]*?animation-duration\s*:\s*0\.01ms/i.test(indexCss),
  'index.css must contain @media (prefers-reduced-motion: reduce) collapsing animations to 0.01ms'
);
console.log('[PASS] 1. index.css restores @media (prefers-reduced-motion: reduce) for WCAG 2.2 SC 2.3.3');

// 2. Verify index.css disables backdrop-filter and hides ambient layers under data-low-power="true"
assert.ok(
  /html\[data-low-power="true"\][\s\S]*?backdrop-filter\s*:\s*none\s*!important/i.test(indexCss),
  'index.css must disable backdrop-filter when html[data-low-power="true"]'
);
assert.ok(
  /html\[data-low-power="true"\]\s*\.ambient-canvas-mesh[\s\S]*?display\s*:\s*none\s*!important/i.test(indexCss),
  'index.css must hide ambient canvas layers when html[data-low-power="true"]'
);
console.log('[PASS] 2. index.css enforces low-power mode rules (no backdrop-filter, hidden ambient layers)');

// 3. Verify main.tsx no longer calls motionGuardian.enforceMotion()
const mainTsx = fs.readFileSync(path.resolve(__dirname, '../main.tsx'), 'utf8');
assert.ok(
  !/motionGuardian\.enforceMotion\s*\(/i.test(mainTsx),
  'main.tsx must NOT call motionGuardian.enforceMotion()'
);
console.log('[PASS] 3. main.tsx does not call motionGuardian.enforceMotion()');

// 4. Verify motionGuardian does NOT hijack window.matchMedia
let reducedMotionMatches = true;
const fakeWindow: any = {
  matchMedia: (q: string) => ({
    matches: q.includes('reduce') ? reducedMotionMatches : false,
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
};
const fakeDocument: any = {
  documentElement: {
    dataset: {} as Record<string, string>,
  },
};
(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDocument;

const { motionGuardian, shouldReduceMotion, triggerLiquidSpringClick } = await import('./motionGuardian');
motionGuardian.enforceMotion();

const mql = fakeWindow.matchMedia('(prefers-reduced-motion: reduce)');
assert.strictEqual(mql.matches, true, 'matchMedia(prefers-reduced-motion: reduce) must remain true');
assert.strictEqual(shouldReduceMotion(), true, 'shouldReduceMotion() must return true when OS prefers reduced motion');
console.log('[PASS] 4. motionGuardian preserves native window.matchMedia(prefers-reduced-motion: reduce)');

// 5. Verify triggerLiquidSpringClick respects prefers-reduced-motion and data-low-power="true"
let animateCalls = 0;
const fakeButton: any = {
  animate: () => {
    animateCalls += 1;
  },
};

// 5a. Reduced motion enabled -> must NOT animate
reducedMotionMatches = true;
fakeDocument.documentElement.dataset = {};
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 0, 'triggerLiquidSpringClick must skip animation when prefers-reduced-motion: reduce');

// 5b. Low-power mode enabled -> must NOT animate
reducedMotionMatches = false;
fakeDocument.documentElement.dataset = { lowPower: 'true' };
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 0, 'triggerLiquidSpringClick must skip animation when data-low-power="true"');

// 5c. Normal mode -> SHOULD animate
reducedMotionMatches = false;
fakeDocument.documentElement.dataset = {};
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 1, 'triggerLiquidSpringClick should animate in normal mode');
console.log('[PASS] 5. triggerLiquidSpringClick respects reduced-motion and low-power mode');

// 6. Verify detectDefaultLowPowerMode() in ui-store.ts
Object.defineProperty(globalThis, 'navigator', {
  value: { hardwareConcurrency: 8 },
  configurable: true,
});
const { detectDefaultLowPowerMode } = await import('../stores/ui-store');

reducedMotionMatches = false;
assert.strictEqual(detectDefaultLowPowerMode(), false, '8 cores + normal motion -> lowPowerMode defaults false');

reducedMotionMatches = true;
assert.strictEqual(detectDefaultLowPowerMode(), true, 'prefers-reduced-motion: reduce -> lowPowerMode defaults true');

reducedMotionMatches = false;
Object.defineProperty(globalThis, 'navigator', {
  value: { hardwareConcurrency: 4 },
  configurable: true,
});
assert.strictEqual(detectDefaultLowPowerMode(), true, 'hardwareConcurrency <= 4 -> lowPowerMode defaults true');
console.log('[PASS] 6. detectDefaultLowPowerMode() defaults correctly for reduced-motion & <= 4 CPU cores');

console.log('=== ALL WCAG REDUCED-MOTION & LOW-POWER MODE TESTS PASSED ===');
