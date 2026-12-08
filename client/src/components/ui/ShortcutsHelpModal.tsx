import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { CloseButton } from '@/components/ui/close-button';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { MESSAGES_VI } from '@/lib/messages.vi';

interface ShortcutsHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: ['Ctrl', 'K'], label: 'Mở Tìm kiếm nhanh (Command Palette)' },
  { keys: ['Alt', 'N'], label: 'Bật / Tắt cửa sổ Ghi chú nhanh' },
  { keys: ['Ctrl', '\\'], label: 'Thu gọn / Mở rộng thanh điều hướng' },
  { keys: ['?'], label: 'Mở bảng tra cứu phím tắt này' },
  { keys: ['Esc'], label: 'Đóng hộp thoại / ngăn kéo đang mở' },
];

export const ShortcutsHelpModal: React.FC<ShortcutsHelpModalProps> = ({ isOpen, onClose }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen, onClose);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={MESSAGES_VI.shortcuts.title}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl border border-hairline shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-ink">{MESSAGES_VI.shortcuts.title}</h2>
            <p className="text-[12.5px] text-ink-secondary mt-0.5">{MESSAGES_VI.shortcuts.subtitle}</p>
          </div>
          <CloseButton onClick={onClose} size="sm" label="Đóng bảng phím tắt" />
        </div>

        <div className="divide-y divide-hairline">
          {SHORTCUTS.map((item) => (
            <div key={item.label} className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[13px] text-ink">{item.label}</span>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-black/[0.05] dark:bg-white/[0.1] border border-hairline text-ink"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
};
