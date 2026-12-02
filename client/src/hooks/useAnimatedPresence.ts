import { useState, useEffect } from 'react';
import { motionTokens } from '@/lib/motion';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * useAnimatedPresence - Apple Fluid Motion Lifecycle Hook
 * Keeps components rendered in the DOM for a specified duration while `isExiting === true`
 * so closing/exit animations can complete smoothly before unmounting.
 * Immediately unmounts when the user prefers reduced motion.
 */
export function useAnimatedPresence(
  isOpen: boolean,
  durationMs: number = motionTokens.duration.exit
): AnimatedPresenceState {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
    } else if (shouldRender) {
      const effectiveDuration = prefersReducedMotion() ? 0 : Math.max(0, durationMs);
      if (effectiveDuration === 0) {
        setShouldRender(false);
        setIsExiting(false);
        return;
      }
      setIsExiting(true);
      const timer = setTimeout(() => {
        setShouldRender(false);
        setIsExiting(false);
      }, effectiveDuration);
      return () => clearTimeout(timer);
    }
  }, [isOpen, durationMs, shouldRender]);

  return { shouldRender, isExiting };
}
