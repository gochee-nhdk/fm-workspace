import React, { useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { CloseButton } from '@/components/ui/close-button';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import {
  pushOverlay,
  popOverlay,
  isTopOverlay,
  acquireBodyScrollLock,
  releaseBodyScrollLock,
} from '@/lib/modalStack';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  width?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  width = 'md'
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit + 10);
  const lastChildrenRef = useRef<React.ReactNode | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Preserve non-null children during the exit animation so forms don't flash blank
  if (isOpen && children) {
    lastChildrenRef.current = children;
  }

  const handleClose = useCallback(() => {
    if (isExiting) return;
    onClose();
  }, [isExiting, onClose]);

  const overlayTokenRef = useRef<symbol>(Symbol('Drawer'));

  // Save/restore focus and ref-counted body scroll lock while drawer is open
  useEffect(() => {
    if (!shouldRender) return;
    const token = overlayTokenRef.current;
    pushOverlay(token);
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acquireBodyScrollLock();

    const panel = drawerPanelRef.current;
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

  // Escape key listener (topmost overlay only) + Tab focus trap
  useEffect(() => {
    if (!shouldRender || isExiting) return;
    const token = overlayTokenRef.current;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopOverlay(token)) return;
      if (e.key === 'Escape') {
        if (document.querySelector('[role="listbox"]')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }
      if (e.key === 'Tab' && drawerPanelRef.current) {
        const focusable = Array.from(
          drawerPanelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === drawerPanelRef.current)) {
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
  }, [shouldRender, isExiting, handleClose]);

  if (!shouldRender) return null;

  const widths = {
    sm: 'max-w-md',
    md: 'max-w-[540px]',
    lg: 'max-w-2xl',
    xl: 'max-w-3xl',
    '2xl': 'max-w-6xl',
    full: 'max-w-[94vw]'
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Bảng chức năng'}
      className="fixed inset-0 z-[9995] overflow-hidden flex items-end sm:items-center justify-center p-0 sm:p-6 select-none"
    >
      {/* Full-screen Liquid Glass backdrop blur */}
      <div
        className={cn(
          'fixed inset-0 bg-black/40 dark:bg-black/60 backdrop-blur-xl sm:backdrop-blur-2xl',
          isExiting ? 'liquid-backdrop-exit pointer-events-none' : 'liquid-backdrop-enter pointer-events-auto'
        )}
        onClick={handleClose}
      />
      {/* Centered Floating Glass Dialog on Desktop / Fluid Bottom Sheet on Mobile */}
      <div
        ref={drawerPanelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative w-full bg-white/95 dark:bg-[#1c1c22]/95 backdrop-blur-2xl shadow-[0_24px_80px_rgba(0,0,0,0.25),inset_0_1.5px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_28px_84px_rgba(0,0,0,0.6),inset_0_1.5px_1px_rgba(255,255,255,0.12)] border-t sm:border border-black/[0.08] dark:border-white/[0.12] rounded-t-[28px] sm:rounded-[24px] rounded-b-none sm:rounded-b-[24px] flex flex-col max-h-[92vh] sm:max-h-[90vh] overflow-hidden z-10 pb-[env(safe-area-inset-bottom,0px)] outline-none',
          widths[width],
          isExiting ? 'apple-drawer-surface-exit pointer-events-none' : 'apple-drawer-surface-enter pointer-events-auto'
        )}
      >
        {/* Mobile Sheet Drag Indicator Handle */}
        <div className="sm:hidden w-10 h-1.5 rounded-full bg-black/20 dark:bg-white/20 mx-auto mt-2.5 -mb-1 shrink-0" />
        <div className="px-4 sm:px-6 py-3.5 sm:py-5 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between shrink-0 bg-[#fbfbfd]/80 dark:bg-white/[0.03] backdrop-blur-md">
          <div>
            {title && (
              <h3 className="text-[17px] sm:text-[19px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
                {title}
              </h3>
            )}
            {description && (
              <p className="text-[12.5px] sm:text-[13px] text-[#76767b] dark:text-[#a1a1a6] mt-0.5 leading-normal">
                {description}
              </p>
            )}
          </div>
          <CloseButton onClick={handleClose} size="md" />
        </div>
        <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1">
          {isExiting && lastChildrenRef.current ? lastChildrenRef.current : children}
        </div>
      </div>
    </div>,
    document.body
  );
};
