import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== MOTION GUARDIAN & ALWAYS-ON ANIMATION TESTS ===');

// 1. Verify index.css no longer collapses animations to 0.01ms under prefers-reduced-motion
const indexCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf8');
assert.ok(
  !/prefers-reduced-motion\s*:\s*reduce[\s\S]*?animation-duration\s*:\s*0\.01ms/i.test(indexCss),
  'index.css must NOT contain prefers-reduced-motion 0.01ms override'
);
console.log('[PASS] 1. index.css does not disable animations under prefers-reduced-motion');

// 2. Verify LiveTextOverlay.tsx no longer disables scan beam under prefers-reduced-motion
const liveTextOverlay = fs.readFileSync(
  path.resolve(__dirname, '../components/notes/LiveTextOverlay.tsx'),
  'utf8'
);
assert.ok(
  !/prefers-reduced-motion\s*:\s*reduce/i.test(liveTextOverlay),
  'LiveTextOverlay.tsx must NOT disable scan animation under prefers-reduced-motion'
);
console.log('[PASS] 2. LiveTextOverlay.tsx keeps scan beam & ready pulse always active');

// 3. Verify useAnimatedPresence.ts and useLiquidTilt.ts do not gate on prefers-reduced-motion
const animatedPresence = fs.readFileSync(
  path.resolve(__dirname, '../hooks/useAnimatedPresence.ts'),
  'utf8'
);
assert.ok(
  !/prefers-reduced-motion/i.test(animatedPresence),
  'useAnimatedPresence.ts must NOT collapse exit duration on prefers-reduced-motion'
);
const liquidTilt = fs.readFileSync(
  path.resolve(__dirname, '../hooks/useLiquidTilt.ts'),
  'utf8'
);
assert.ok(
  !/prefers-reduced-motion/i.test(liquidTilt),
  'useLiquidTilt.ts must NOT disable tilt on prefers-reduced-motion'
);
console.log('[PASS] 3. Motion hooks (useAnimatedPresence, useLiquidTilt) ignore OS reduced-motion');

// 4. Verify MotionGuardian patches window.matchMedia so prefers-reduced-motion always returns false
const fakeWindow: any = {
  matchMedia: (q: string) => ({
    matches: q.includes('reduce'),
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
};
(globalThis as any).window = fakeWindow;

const { motionGuardian } = await import('./motionGuardian');
motionGuardian.enforceMotion();

const mql = fakeWindow.matchMedia('(prefers-reduced-motion: reduce)');
assert.strictEqual(mql.matches, false, 'matchMedia(prefers-reduced-motion: reduce) must return false');
console.log('[PASS] 4. motionGuardian.enforceMotion() forces prefers-reduced-motion matches = false');

console.log('=== ALL MOTION GUARDIAN TESTS PASSED ===');
