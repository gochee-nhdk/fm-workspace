import { useState, useEffect } from 'react';
import { motionTokens } from '@/lib/motion';
import { shouldReduceMotion } from '@/services/motionGuardian';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
}

/**
 * useAnimatedPresence - Apple Fluid Motion Lifecycle Hook
 * Renders on the very first frame `isOpen` turns true (zero extra useEffect paint delay),
 * and keeps components mounted only for `durationMs` while closing (0ms in reduced-motion / low-power mode).
 */
export function useAnimatedPresence(
  isOpen: boolean,
  durationMs: number = motionTokens.duration.exit
): AnimatedPresenceState {
  const [mounted, setMounted] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      setIsExiting(false);
      return;
    }

    if (!mounted) return;

    const effectiveDuration = shouldReduceMotion() ? 0 : Math.max(0, durationMs);
    if (effectiveDuration === 0) {
      setMounted(false);
      setIsExiting(false);
      return;
    }

    setIsExiting(true);
    const timer = setTimeout(() => {
      setMounted(false);
      setIsExiting(false);
    }, effectiveDuration);
    return () => clearTimeout(timer);
  }, [isOpen, durationMs, mounted]);

  return {
    shouldRender: isOpen || mounted,
    isExiting: !isOpen && (isExiting || (mounted && !shouldReduceMotion() && durationMs > 0)),
  };
}
