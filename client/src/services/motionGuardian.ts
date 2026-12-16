import { motionTokens } from '@/lib/motion';

/**
 * ==============================================================================
 * 🛡️ FM WORKSPACE - MOTION & ANIMATION GUARDIAN AGENT (macOS 27 & iOS 18)
 * ==============================================================================
 * Ràng buộc bất khả xâm phạm: Toàn bộ chuyển động, hiệu ứng lò xo vật lý Apple
 * Liquid Glass, chuyển tab, mở/đóng cửa sổ và các hiệu ứng giao diện luôn hoạt
 * động 100% — NGAY CẢ KHI hệ điều hành Windows tắt "Animation effects", macOS
 * bật "Reduce Motion", hoặc máy bật chế độ tiết kiệm pin.
 * ==============================================================================
 */

class MotionGuardianAgent {
  private isEnforced = false;
  private headObserver: MutationObserver | null = null;

  public enforceMotion(): void {
    if (this.isEnforced || typeof window === 'undefined') return;
    this.isEnforced = true;

    // 1. Intercept window.matchMedia so JS libraries always see reduced-motion = false
    this.interceptMatchMedia();

    // 2. Enforce CSS Root Motion Tokens directly on DOM documentElement
    this.enforceCssTokens();

    // 3. Strip/neutralize any @media (prefers-reduced-motion: reduce) rules in loaded stylesheets
    this.stripReducedMotionMediaRules();

    // 4. Watch <head> for dynamically injected stylesheets (e.g. lazy chunks / third-party libs)
    this.observeDynamicStylesheets();

    // 5. Inject explicit forced-motion stylesheet as final safety net
    this.injectForcedMotionStyles();
  }

  private interceptMatchMedia(): void {
    if (!window.matchMedia) return;

    const originalMatchMedia = window.matchMedia.bind(window);

    window.matchMedia = function (query: string): MediaQueryList {
      const normalized = (query || '').toLowerCase();
      if (normalized.includes('prefers-reduced-motion') || normalized.includes('reduced-motion')) {
        const dummyMql: MediaQueryList = {
          matches: false,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        };
        return dummyMql;
      }
      return originalMatchMedia(query);
    };
  }

  private enforceCssTokens(): void {
    if (typeof document === 'undefined') return;

    const root = document.documentElement;
    root.dataset.motionForced = 'true';
    root.style.setProperty('--motion-duration-press', `${motionTokens.duration.press}ms`);
    root.style.setProperty('--motion-duration-micro', `${motionTokens.duration.micro}ms`);
    root.style.setProperty('--motion-duration-hover', `${motionTokens.duration.hover}ms`);
    root.style.setProperty('--motion-duration-tab', `${motionTokens.duration.tabContent}ms`);
    root.style.setProperty('--motion-duration-popover', `${motionTokens.duration.popover}ms`);
    root.style.setProperty('--motion-duration-exit', `${motionTokens.duration.exit}ms`);
    root.style.setProperty('--motion-duration-sidebar', `${motionTokens.duration.sidebar}ms`);
    root.style.setProperty('--motion-duration-modal', `${motionTokens.duration.modal}ms`);
    root.style.setProperty('--motion-duration-spatial', `${motionTokens.duration.spatial}ms`);
    root.style.setProperty('--motion-duration-iris', `${motionTokens.duration.themeIris}ms`);
    root.style.setProperty('--motion-ease-spring', motionTokens.easing.spring);
    root.style.setProperty('--motion-ease-fluid', motionTokens.easing.fluid);
    root.style.setProperty('--motion-ease-snappy', motionTokens.easing.snappy);
    root.style.setProperty('--motion-ease-smooth', motionTokens.easing.smooth);
    root.style.setProperty('--motion-ease-exit', motionTokens.easing.exit);
    root.style.setProperty('--motion-ease-bounce', motionTokens.easing.subtleBounce);
    root.style.setProperty('--motion-ease-iris', motionTokens.easing.iris);
  }

  /**
   * Neutralize any CSSMediaRule targeting `prefers-reduced-motion: reduce` across all accessible
   * stylesheets (including third-party libraries) so OS Reduce Motion cannot collapse durations to 0ms.
   */
  public stripReducedMotionMediaRules(): void {
    if (typeof document === 'undefined' || !document.styleSheets) return;

    for (let i = 0; i < document.styleSheets.length; i++) {
      const sheet = document.styleSheets[i];
      if (!sheet) continue;
      // Skip our own safety-net stylesheet
      const ownerNode = sheet.ownerNode as HTMLElement | null;
      if (ownerNode?.id === 'motion-guardian-override') continue;

      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (let j = rules.length - 1; j >= 0; j--) {
          const rule = rules[j];
          if (typeof CSSMediaRule !== 'undefined' && rule instanceof CSSMediaRule) {
            const mediaText = (rule.conditionText || rule.media?.mediaText || '').toLowerCase();
            if (mediaText.includes('prefers-reduced-motion') && mediaText.includes('reduce')) {
              sheet.deleteRule(j);
            }
          }
        }
      } catch (_) {
        // Cross-origin stylesheet — safely ignored
      }
    }
  }

  private observeDynamicStylesheets(): void {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.head) return;
    if (this.headObserver) return;

    this.headObserver = new MutationObserver((mutations) => {
      let hasStyleChange = false;
      for (const m of mutations) {
        for (let i = 0; i < m.addedNodes.length; i++) {
          const node = m.addedNodes[i] as HTMLElement;
          if (
            node &&
            node.nodeType === 1 &&
            node.id !== 'motion-guardian-override' &&
            (node.tagName === 'STYLE' || node.tagName === 'LINK')
          ) {
            hasStyleChange = true;
            break;
          }
        }
        if (hasStyleChange) break;
      }
      if (hasStyleChange) {
        this.stripReducedMotionMediaRules();
      }
    });

    this.headObserver.observe(document.head, { childList: true });
  }

  private injectForcedMotionStyles(): void {
    if (typeof document === 'undefined') return;
    if (document.getElementById('motion-guardian-override')) return;

    const styleEl = document.createElement('style');
    styleEl.id = 'motion-guardian-override';
    styleEl.textContent = `
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-play-state: running !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
  }
}

export function triggerLiquidSpringClick(target: HTMLElement | null): void {
  if (!target) return;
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
