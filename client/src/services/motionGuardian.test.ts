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

// 7. Performance & 120fps Compositor Anti-Regression Guards
const quickNoteBtn = fs.readFileSync(
  path.resolve(__dirname, '../components/notes/QuickNoteFloatingButton.tsx'),
  'utf8'
);
assert.ok(
  !/animate-ping/.test(quickNoteBtn) && !/backdrop-blur-\[36px\]/.test(quickNoteBtn),
  'QuickNoteFloatingButton must not run infinite animate-ping or 36px backdrop-blur'
);

const motionTs = fs.readFileSync(path.resolve(__dirname, '../lib/motion.ts'), 'utf8');
const stepFnMatch = motionTs.match(/const step = \(now: number\) => \{[\s\S]*?state\.rafId = requestAnimationFrame\(step\);\s*\};/);
assert.ok(stepFnMatch, 'useAppleTabSpring step() function must exist in motion.ts');
assert.ok(
  !/pill\.style\.(?:width|height)\s*=/.test(stepFnMatch![0]),
  'useAppleTabSpring rAF step() must NOT mutate pill.style.width/height (causes layout thrashing)'
);

const appShellTsx = fs.readFileSync(
  path.resolve(__dirname, '../components/layout/AppShell.tsx'),
  'utf8'
);
assert.ok(
  /\(isNoteOpen\s*\|\|\s*hasOpenedQuickNote\)\s*&&[\s\S]*?<QuickNoteWindow\s*\/>/.test(appShellTsx),
  'AppShell.tsx must lazy-mount QuickNoteWindow immediately on first open without a useEffect delay frame'
);
assert.ok(
  /requestIdleCallback/.test(appShellTsx),
  'AppShell.tsx must prefetch frequently opened lazy chunks during browser idle time'
);

const useAnimatedPresenceTs = fs.readFileSync(
  path.resolve(__dirname, '../hooks/useAnimatedPresence.ts'),
  'utf8'
);
assert.ok(
  /shouldRender:\s*isOpen\s*\|\|\s*mounted/.test(useAnimatedPresenceTs) &&
    /shouldReduceMotion\(\)/.test(useAnimatedPresenceTs),
  'useAnimatedPresence must render on frame 0 (isOpen || mounted) and collapse exit delay under reduced motion'
);

const stickyHeaderMatch = indexCss.match(/\.sticky-liquid-header\s*\{[^}]*\}/);
assert.ok(
  stickyHeaderMatch && !/backdrop-filter\s*:\s*blur\(24px\)/i.test(stickyHeaderMatch[0]),
  '.sticky-liquid-header must not run heavy blur(24px) behind a 98.5% opaque background'
);

const workspaceTablesTsx = fs.readFileSync(
  path.resolve(__dirname, '../features/workspace/components/WorkspaceTables.tsx'),
  'utf8'
);
assert.ok(
  !/backdrop-blur-/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must not apply backdrop-blur on the full-viewport data table container'
);
assert.ok(
  /\{activeTab === 'links' &&/.test(workspaceTablesTsx) &&
    /\{activeTab === 'accounts' &&/.test(workspaceTablesTsx) &&
    /\{activeTab === 'stores' &&/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must render only the active tab panel instead of reconciling all 3 tabs on every click'
);
assert.ok(
  /copiedKey\s*&&\s*copiedKey\.endsWith\(item\.id\)/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must scope copiedKey per row to avoid full-table re-render cascades on copy'
);

const dataServiceTs = fs.readFileSync(path.resolve(__dirname, './dataService.ts'), 'utf8');
assert.ok(
  !/await\s+this\.logActivity\s*\(/.test(dataServiceTs),
  'dataService.ts must not block CRUD mutations on await this.logActivity()'
);

// Scan all .tsx files under client/src to prevent reintroducing backdrop-blur-3xl / backdrop-blur-[36px]
const walkTsx = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsx(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
};
const srcRoot = path.resolve(__dirname, '..');
const heavyBlurFiles = walkTsx(srcRoot).filter((f) =>
  /backdrop-blur-(?:3xl|\[36px\])/.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  heavyBlurFiles.length,
  0,
  `Disallowed heavy backdrop-blur-3xl/[36px] found in: ${heavyBlurFiles.join(', ')}`
);
console.log('[PASS] 7. 120fps Compositor, Zero-Delay Click & Anti-Lag Regression Guards passed');

console.log('=== ALL WCAG REDUCED-MOTION, LOW-POWER & ANTI-LAG PERFORMANCE TESTS PASSED ===');
