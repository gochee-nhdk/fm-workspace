import { useRef, useEffect } from 'react';

export interface LiquidTiltOptions {
  maxTilt?: number; // max tilt degrees (default: 2.5)
  perspective?: number; // perspective in px (default: 1000)
  scale?: number; // scale on hover (default: 1.01)
  speed?: number; // transition speed in ms (default: 300)
  disabled?: boolean;
}

export function useLiquidTilt<T extends HTMLElement = HTMLDivElement>(options: LiquidTiltOptions = {}) {
  const ref = useRef<T>(null);
  const {
    maxTilt = 2.5,
    perspective = 1000,
    scale = 1.01,
    speed = 300,
    disabled = false,
  } = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;

    // Respect reduced motion and skip hover-tilt on coarse (touch) pointers
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      if (
        window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        window.matchMedia('(pointer: coarse)').matches
      ) {
        return;
      }
    }

    let rafId = 0;
    let active = false;
    let eventDirty = false;
    let lastEvent: MouseEvent | null = null;
    let lastTime = 0;
    let currentX = 0;
    let currentY = 0;
    let currentScale = 1;
    let targetX = 0;
    let targetY = 0;
    let targetScale = 1;

    const render = (now: number) => {
      rafId = 0;
      const dt = lastTime ? Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.05) : 1 / 120;
      lastTime = now;

      if (active && eventDirty && lastEvent) {
        eventDirty = false;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const x = lastEvent.clientX - rect.left;
          const y = lastEvent.clientY - rect.top;
          targetX = ((x - rect.width / 2) / (rect.width / 2)) * maxTilt;
          targetY = -((y - rect.height / 2) / (rect.height / 2)) * maxTilt;
          targetScale = scale;
          el.style.setProperty('--mouse-x', `${((x / rect.width) * 100).toFixed(1)}%`);
          el.style.setProperty('--mouse-y', `${((y / rect.height) * 100).toFixed(1)}%`);
        }
      } else if (!active) {
        targetX = 0;
        targetY = 0;
        targetScale = 1;
        lastEvent = null;
      }

      // Frame-rate independent exponential smoothing (consistent across 60Hz/120Hz/240Hz)
      const tauMs = Math.max(speed * 0.25, 16);
      const alpha = 1 - Math.exp((-dt * 1000) / tauMs);
      currentX += (targetX - currentX) * alpha;
      currentY += (targetY - currentY) * alpha;
      currentScale += (targetScale - currentScale) * alpha;

      const isSettledAtRest =
        !active &&
        Math.abs(currentX) <= 0.01 &&
        Math.abs(currentY) <= 0.01 &&
        Math.abs(currentScale - 1) <= 0.0005;

      if (isSettledAtRest) {
        currentX = 0;
        currentY = 0;
        currentScale = 1;
        lastTime = 0;
        el.style.transform = '';
        el.style.willChange = 'auto';
        return;
      }

      const isSettledWhileActive =
        active &&
        !eventDirty &&
        Math.abs(targetX - currentX) <= 0.01 &&
        Math.abs(targetY - currentY) <= 0.01 &&
        Math.abs(targetScale - currentScale) <= 0.0005;

      el.style.willChange = 'transform';
      el.style.transform = `perspective(${perspective}px) rotateX(${currentY.toFixed(2)}deg) rotateY(${currentX.toFixed(2)}deg) scale3d(${currentScale.toFixed(4)}, ${currentScale.toFixed(4)}, ${currentScale.toFixed(4)})`;

      if (isSettledWhileActive) {
        // Stop spinning rAF while cursor rests stationary on the card
        lastTime = 0;
        return;
      }

      rafId = requestAnimationFrame(render);
    };

    const schedule = () => {
      if (!rafId) {
        lastTime = 0;
        rafId = requestAnimationFrame(render);
      }
    };

    const handleMouseMove = (event: MouseEvent) => {
      active = true;
      eventDirty = true;
      lastEvent = event;
      schedule();
    };

    const handleMouseLeave = () => {
      active = false;
      eventDirty = false;
      lastEvent = null;
      schedule();
    };

    el.addEventListener('mousemove', handleMouseMove, { passive: true });
    el.addEventListener('mouseleave', handleMouseLeave, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener('mousemove', handleMouseMove);
      el.removeEventListener('mouseleave', handleMouseLeave);
      el.style.willChange = 'auto';
      el.style.transform = '';
    };
  }, [maxTilt, perspective, scale, speed, disabled]);

  return ref;
}
