import { motionTokens } from '@/lib/motion';

/**
 * ==============================================================================
 * 🛡️ FM WORKSPACE - MOTION & ANIMATION GUARDIAN AGENT (macOS 27 & iOS 18)
 * ==============================================================================
 * Ràng buộc bất khả xâm phạm: Toàn bộ chuyển động, hiệu ứng lò xo vật lý Apple
 * Liquid Glass (120 FPS), chuyển tab, mở/đóng cửa sổ, và các hiệu ứng giao diện
 * BẮT BUỘC luôn hoạt động 100% bình thường, trơn tru và sinh động — NGAY CẢ KHI
 * cài đặt hệ thống của Windows ("Animation effects: Off") hoặc macOS ("Reduce Motion")
 * đang được bật.
 * ==============================================================================
 */

class MotionGuardianAgent {
  private isEnforced = false;

  public enforceMotion(): void {
    if (this.isEnforced || typeof window === 'undefined') return;
    this.isEnforced = true;

    // Enforce CSS Root Motion Tokens directly on DOM documentElement while respecting OS prefers-reduced-motion
    this.enforceCssTokens();
  }

  /**
   * Đảm bảo toàn bộ CSS Variables về duration và easing luôn tồn tại
   * trên documentElement để các component sử dụng nhất quán.
   */
  private enforceCssTokens(): void {
    if (typeof document === 'undefined') return;

    const root = document.documentElement;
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
}

/**
 * Kích hoạt xung lực lò xo vật lý tức thì (Web Animations API),
 * tự động tôn trọng prefers-reduced-motion của hệ điều hành.
 */
export function triggerLiquidSpringClick(target: HTMLElement | null): void {
  if (!target) return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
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
