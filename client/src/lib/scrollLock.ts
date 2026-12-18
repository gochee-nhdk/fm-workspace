/**
 * Reference-counted body scroll lock to prevent nested dialogs, drawers,
 * and overlays from clobbering `document.body.style.overflow` on unmount.
 */
let lockCount = 0;
let savedOverflow = '';

export function acquireBodyScrollLock(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }
  if (lockCount === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0 && typeof document !== 'undefined') {
      document.body.style.overflow = savedOverflow;
    }
  };
}
