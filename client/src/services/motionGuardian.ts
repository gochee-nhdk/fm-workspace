import { motionTokens } from '../lib/motion';

/**
 * ==============================================================================
 * FM WORKSPACE - ACCESSIBLE MOTION HELPER (WCAG 2.2 SC 2.3.3 Compliant)
 * ==============================================================================
 * Respects OS `prefers-reduced-motion: reduce` and the app's Low-Power Mode
 * (`data-low-power="true"`). Never hijacks `window.matchMedia` or strips
 * accessibility media queries.
 * ==============================================================================
 */

export function shouldReduceMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof document !== 'undefined') {
    if (document.documentElement.dataset.lowPower === 'true') return true;
    if (document.documentElement.dataset.lowPower === 'false') return false;
  }
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return false;
}

class MotionGuardianAgent {
  /**
   * WCAG-compliant no-op retained for backward compatibility.
   * Does not override `window.matchMedia` or strip `prefers-reduced-motion` rules.
   */
  public enforceMotion(): void {
    // Intentionally respects OS prefers-reduced-motion and Low-Power Mode.
  }

  public shouldReduceMotion(): boolean {
    return shouldReduceMotion();
  }
}

export function triggerLiquidSpringClick(target: HTMLElement | null): void {
  if (!target || shouldReduceMotion()) return;
  try {
    target.animate(
      [
        { transform: 'scale3d(1, 1, 1)' },
        { transform: 'scale3d(0.952, 0.952, 1)' },
        { transform: 'scale3d(1.028, 1.028, 1)' },
        { transform: 'scale3d(1, 1, 1)' },
      ],
      {
        duration: motionTokens.duration.modal,
        easing: motionTokens.easing.spring,
        fill: 'none',
      }
    );
  } catch (_) {}
}

export const motionGuardian = new MotionGuardianAgent();
