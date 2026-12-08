/**
 * Shared modal/drawer stack & reference-counted body scroll lock.
 * Prevents Escape-key inversion on stacked dialogs and prevents body scroll-lock leaks
 * when nested overlays close out of order.
 */

const activeOverlayStack: symbol[] = [];
let scrollLockCount = 0;
let savedBodyOverflow = '';

export function pushOverlay(token: symbol): void {
  const idx = activeOverlayStack.indexOf(token);
  if (idx !== -1) {
    activeOverlayStack.splice(idx, 1);
  }
  activeOverlayStack.push(token);
}

export function popOverlay(token: symbol): void {
  const idx = activeOverlayStack.indexOf(token);
  if (idx !== -1) {
    activeOverlayStack.splice(idx, 1);
  }
}

export function isTopOverlay(token: symbol): boolean {
  return activeOverlayStack.length === 0 || activeOverlayStack[activeOverlayStack.length - 1] === token;
}

export function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

export function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}
