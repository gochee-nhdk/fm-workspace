import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SFTrash, SFSquareOnSquare, SFArrowUpRightSquare } from 'sf-symbols-lib';

interface BatchActionBarProps {
  selectedCount: number;
  onBatchCopy?: () => void;
  onBatchOpenLinks?: () => void;
  onBatchDelete: () => void;
  onClearSelection: () => void;
}

export const BatchActionBar: React.FC<BatchActionBarProps> = React.memo(
  ({ selectedCount, onBatchCopy, onBatchOpenLinks, onBatchDelete, onClearSelection }) => {
    const [centerX, setCenterX] = useState<number | null>(null);

    useEffect(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      const updateCenter = () => {
        const mainEl = document.querySelector('main');
        if (mainEl) {
          const rect = mainEl.getBoundingClientRect();
          if (rect.width > 0) {
            setCenterX(rect.left + rect.width / 2);
            return;
          }
        }
        setCenterX(window.innerWidth / 2);
      };

      updateCenter();

      const mainEl = document.querySelector('main');
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateCenter) : null;
      if (ro && mainEl) ro.observe(mainEl);
      window.addEventListener('resize', updateCenter);

      return () => {
        ro?.disconnect();
        window.removeEventListener('resize', updateCenter);
      };
    }, []);

    if (typeof document === 'undefined') return null;

    const isVisible = selectedCount > 0;

    return createPortal(
      <div
        aria-hidden={!isVisible}
        style={centerX !== null ? { left: `${centerX}px` } : undefined}
        className={`fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] ${
          centerX === null ? 'left-1/2' : ''
        } -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)] transition-[transform,opacity,visibility] duration-300 ease-spring ${
          isVisible
            ? 'translate-y-0 opacity-100 scale-100 pointer-events-auto visible'
            : 'translate-y-16 opacity-0 scale-95 pointer-events-none invisible'
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-3 px-2.5 sm:px-4 py-2 rounded-full bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-xl border border-black/10 dark:border-white/15 shadow-[0_12px_36px_-6px_rgba(0,0,0,0.14),0_2px_10px_-2px_rgba(0,0,0,0.06)] dark:shadow-[0_16px_44px_-6px_rgba(0,0,0,0.6)] text-[13px] whitespace-nowrap">
          <span className="flex items-center gap-2 font-medium text-[#1d1d1f] dark:text-white pl-0.5">
            <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#0071e3] dark:bg-[#0A84FF] text-white flex items-center justify-center text-[11px] font-bold tabular-nums">
              {selectedCount}
            </span>
            <span className="hidden sm:inline font-semibold">đã chọn</span>
          </span>

          <div className="h-4 w-px bg-black/12 dark:bg-white/15" />

          {onBatchOpenLinks && (
            <button
              type="button"
              tabIndex={isVisible ? 0 : -1}
              disabled={!isVisible}
              onClick={onBatchOpenLinks}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full bg-emerald-500/14 dark:bg-emerald-400/18 hover:bg-emerald-500/22 text-emerald-700 dark:text-emerald-300 active:scale-95 transition-[transform,opacity,background-color,color] duration-150 ease-spring font-semibold text-[12.5px] cursor-pointer touch-manipulation"
              title="Mở đồng loạt các link đã chọn trong tab mới"
            >
              <SFArrowUpRightSquare size={13} />
              <span>Mở<span className="hidden sm:inline"> ({selectedCount})</span></span>
            </button>
          )}

          {onBatchCopy && (
            <button
              type="button"
              tabIndex={isVisible ? 0 : -1}
              disabled={!isVisible}
              onClick={onBatchCopy}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/18 hover:bg-[#0071e3]/20 text-[#0066cc] dark:text-[#2997ff] active:scale-95 transition-[transform,opacity,background-color,color] duration-150 ease-spring font-semibold text-[12.5px] cursor-pointer touch-manipulation"
              title="Sao chép danh sách các mục đã chọn (chuẩn gửi Zalo / Email)"
            >
              <SFSquareOnSquare size={13} />
              <span>Sao chép</span>
            </button>
          )}

          <button
            type="button"
            tabIndex={isVisible ? 0 : -1}
            disabled={!isVisible}
            onClick={onBatchDelete}
            className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 font-medium text-[12.5px] cursor-pointer touch-manipulation shadow-xs"
          >
            <SFTrash size={13} />
            <span>Xóa<span className="hidden sm:inline"> {selectedCount} mục</span></span>
          </button>

          <button
            type="button"
            tabIndex={isVisible ? 0 : -1}
            disabled={!isVisible}
            onClick={onClearSelection}
            className="px-2 sm:px-2.5 py-1 rounded-full text-xs text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-95 transition-[transform,opacity,background-color,color] duration-150 cursor-pointer touch-manipulation font-medium"
          >
            Bỏ chọn<span className="hidden sm:inline"> (Esc)</span>
          </button>
        </div>
      </div>,
      document.body
    );
  }
);
