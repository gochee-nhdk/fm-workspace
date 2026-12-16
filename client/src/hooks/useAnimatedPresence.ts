import { useState, useEffect } from 'react';
import { motionTokens } from '@/lib/motion';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
}

/**
 * useAnimatedPresence - Apple Fluid Motion Lifecycle Hook
 * Keeps components rendered in the DOM for a specified duration while `isExiting === true`
 * so closing/exit animations always complete smoothly before unmounting.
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
      const effectiveDuration = Math.max(0, durationMs);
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
