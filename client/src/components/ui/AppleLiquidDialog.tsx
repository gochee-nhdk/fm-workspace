import React, { useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import {
  pushOverlay,
  popOverlay,
  isTopOverlay,
  acquireBodyScrollLock,
  releaseBodyScrollLock,
} from '@/lib/modalStack';

export interface AppleLiquidDialogProps {
  isOpen: boolean;
  onClose: () => void;
  zIndex?: number;
  backdropClassName?: string;
  overlayClassName?: string;
  containerClassName?: string;
  contentClassName?: string;
  children: React.ReactNode | ((props: { handleClose: () => void; isClosing: boolean }) => React.ReactNode);
  title?: string;
  ariaLabel?: string;
  closeOnEsc?: boolean;
  closeOnBackdropClick?: boolean;
}

/**
 * AppleLiquidDialog - macOS 27 Apple Liquid Glass Modal Container
 * Driven by `useAnimatedPresence` with physical spring entrance/exit animations
 * (apple-modal-enter / apple-modal-exit) and liquid glass backdrop transitions
 * (liquid-backdrop-enter / liquid-backdrop-exit).
 */
export const AppleLiquidDialog: React.FC<AppleLiquidDialogProps> = ({
  isOpen,
  onClose,
  zIndex = 10005,
  backdropClassName,
  overlayClassName,
  containerClassName,
  contentClassName,
  children,
  title,
  ariaLabel,
  closeOnEsc = true,
  closeOnBackdropClick = true,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit + 10);
  const lastChildrenRef = useRef<React.ReactNode | null>(null);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const overlayTokenRef = useRef<symbol>(Symbol('AppleLiquidDialog'));

  const handleClose = useCallback(() => {
    if (isExiting) return;
    onClose();
  }, [isExiting, onClose]);

  // Keep last non-null children rendered during the exit animation
  if (isOpen && children) {
    lastChildrenRef.current = typeof children === 'function' ? children({ handleClose, isClosing: false }) : children;
  }

  // Save/restore focus and ref-counted body scroll lock while dialog is rendered
  useEffect(() => {
    if (!shouldRender) return;
    const token = overlayTokenRef.current;
    pushOverlay(token);
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acquireBodyScrollLock();

    // Move focus inside dialog if nothing inside already has focus
    const panel = dialogPanelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    return () => {
      popOverlay(token);
      releaseBodyScrollLock();
      const prevEl = previousFocusRef.current;
      if (prevEl && prevEl.isConnected) {
        prevEl.focus({ preventScroll: true });
      }
      previousFocusRef.current = null;
    };
  }, [shouldRender]);

  // Escape key handler (topmost dialog only) + Tab focus trap
  useEffect(() => {
    if (!shouldRender || isExiting) return;
    const token = overlayTokenRef.current;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopOverlay(token)) return;
      if (e.key === 'Escape' && closeOnEsc) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }
      if (e.key === 'Tab' && dialogPanelRef.current) {
        const focusable = Array.from(
          dialogPanelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogPanelRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [shouldRender, isExiting, handleClose, closeOnEsc]);

  if (!shouldRender) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || title || 'Cửa sổ'}
      onClick={closeOnBackdropClick && !isExiting ? handleClose : undefined}
      style={{ zIndex }}
      className={cn(
        'fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/40 dark:bg-black/60 backdrop-blur-xl sm:backdrop-blur-2xl select-none',
        isExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter pointer-events-auto',
        backdropClassName,
        overlayClassName
      )}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'outline-none',
          isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter pointer-events-auto',
          containerClassName,
          contentClassName
        )}
      >
        {isExiting && lastChildrenRef.current
          ? lastChildrenRef.current
          : typeof children === 'function'
            ? children({ handleClose, isClosing: isExiting })
            : children}
      </div>
    </div>,
    document.body
  );
};
