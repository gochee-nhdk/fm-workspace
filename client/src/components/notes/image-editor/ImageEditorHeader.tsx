import React from 'react';
import { cn } from '@/lib/utils';
import {
  SFArrowUturnBackward,
  SFArrowUturnForward,
  SFCheckmark,
  SFArrowDownToLine,
  SFSquareOnSquare,
  SFTrash,
  SFPhoto,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { formatFileSize } from '@/services/noteImageService';

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX_HASH_REGEX = /^[0-9a-f_-]{16,}$/i;
const AUTO_GENERATED_NAME_REGEX =
  /^(?:img|image|photo|note[-_]?img|attachment|upload|paste)[-_]?\d{8,}[a-z0-9_-]*$/i;

function formatEditorTitle(imageName?: string): string {
  const trimmed = imageName?.trim();
  if (!trimmed) return 'Ảnh ghi chú';
  const stem = trimmed.replace(/\.[^/.]+$/, '');
  if (
    !stem ||
    UUID_REGEX.test(stem) ||
    HEX_HASH_REGEX.test(stem) ||
    AUTO_GENERATED_NAME_REGEX.test(stem) ||
    (stem.length >= 24 && !/\s/.test(stem) && /^[a-z0-9_-]+$/i.test(stem) && /\d/.test(stem))
  ) {
    return 'Ảnh ghi chú';
  }
  return trimmed;
}

interface ImageEditorHeaderProps {
  imageName?: string;
  imageSize?: number;
  naturalSize: { w: number; h: number };
  annotationCount: number;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  isSaving: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onResetOriginal: () => void;
  onClearAll: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onSave: () => void;
  onClose: () => void;
}

const SPRING_HEADER_BTN =
  'touch-manipulation transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-spring hover:scale-[1.06] active:scale-[0.90] cursor-pointer';

const HEADER_ACTION_BTN_CLASS =
  'w-9 h-9 rounded-full items-center justify-center bg-white/10 hover:bg-white/20 text-white/90 hover:text-white border border-white/15 shadow-xs hover:shadow-[0_4px_14px_rgba(255,255,255,0.12)]';

export const ImageEditorHeader: React.FC<ImageEditorHeaderProps> = React.memo(
  ({
    imageName,
    imageSize,
    naturalSize,
    annotationCount,
    canUndo,
    canRedo,
    canReset,
    isSaving,
    onUndo,
    onRedo,
    onResetOriginal,
    onClearAll,
    onCopy,
    onDownload,
    onSave,
    onClose,
  }) => {
    const displayTitle = formatEditorTitle(imageName);

    return (
      <header className="h-14 sm:h-16 grid grid-cols-3 items-center px-3 sm:px-6 bg-[#0d0d11]/75 backdrop-blur-2xl border-b border-white/[0.08] shrink-0 z-30 antialiased">
        <div className="flex items-center gap-2.5 min-w-0 justify-self-start">
          <div className="w-8 h-8 rounded-full bg-white/[0.09] border border-white/[0.1] text-white/90 flex items-center justify-center shrink-0">
            <SFPhoto size={15} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-white truncate max-w-[180px] sm:max-w-xs leading-snug">
              {displayTitle}
            </h3>
            <p className="text-[11px] font-medium text-white/55 tabular-nums tracking-[-0.005em] truncate">
              {naturalSize.w} × {naturalSize.h}px • {imageSize ? formatFileSize(imageSize) : 'Ảnh ghi chú'} • {annotationCount} chú thích
            </p>
          </div>
        </div>

        <div className="justify-self-center flex items-center gap-1 sm:gap-1.5 px-2 py-1 rounded-full bg-[#16161b]/85 border border-white/[0.12] backdrop-blur-2xl shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Hoàn tác"
            className={cn(
              'w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15',
              SPRING_HEADER_BTN,
              !canUndo && 'opacity-35 pointer-events-none'
            )}
            title="Hoàn tác (Ctrl+Z)"
          >
            <SFArrowUturnBackward size={14} />
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Làm lại"
            className={cn(
              'w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15',
              SPRING_HEADER_BTN,
              !canRedo && 'opacity-35 pointer-events-none'
            )}
            title="Làm lại (Ctrl+Y)"
          >
            <SFArrowUturnForward size={14} />
          </button>

          <span className="w-px h-4 bg-white/20 mx-0.5" />

          <button
            type="button"
            onClick={onResetOriginal}
            disabled={!canReset}
            aria-label="Khôi phục ảnh gốc"
            className={cn(
              'h-8 px-2.5 rounded-full flex items-center justify-center text-[12px] font-medium text-white/90 hover:text-white hover:bg-white/15 whitespace-nowrap',
              SPRING_HEADER_BTN,
              !canReset && 'opacity-35 pointer-events-none'
            )}
            title="Khôi phục ảnh gốc ban đầu"
          >
            Ảnh gốc
          </button>

          <button
            type="button"
            onClick={onClearAll}
            disabled={annotationCount === 0}
            aria-label="Xóa tất cả chú thích"
            className={cn(
              'w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15',
              SPRING_HEADER_BTN,
              annotationCount === 0 && 'opacity-35 pointer-events-none'
            )}
            title="Xóa tất cả chú thích"
          >
            <SFTrash size={14} />
          </button>
        </div>

        <div className="flex items-center gap-2 justify-self-end">
          <button
            type="button"
            onClick={onCopy}
            aria-label="Sao chép ảnh đã chỉnh sửa"
            className={cn('hidden sm:flex', HEADER_ACTION_BTN_CLASS, SPRING_HEADER_BTN)}
            title="Sao chép ảnh đã chỉnh sửa (Clipboard)"
          >
            <SFSquareOnSquare size={15} />
          </button>

          <button
            type="button"
            onClick={onDownload}
            aria-label="Tải ảnh về máy"
            className={cn('flex', HEADER_ACTION_BTN_CLASS, SPRING_HEADER_BTN)}
            title="Tải ảnh về máy"
          >
            <SFArrowDownToLine size={15} />
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            aria-label={isSaving ? 'Đang lưu ảnh' : 'Lưu ảnh đã chỉnh sửa'}
            className={cn(
              'w-9 h-9 rounded-full flex items-center justify-center text-white bg-[#007AFF] hover:bg-[#0066D6] border border-white/15 shadow-[0_4px_16px_rgba(0,122,255,0.42),inset_0_1px_0.5px_rgba(255,255,255,0.35)] hover:shadow-[0_6px_20px_rgba(0,122,255,0.55),inset_0_1px_0.5px_rgba(255,255,255,0.4)] disabled:opacity-50 disabled:pointer-events-none',
              SPRING_HEADER_BTN
            )}
            title={isSaving ? 'Đang lưu...' : 'Lưu ảnh (Ctrl+S)'}
          >
            {isSaving ? (
              <span className="w-4 h-4 rounded-full border-2 border-white/35 border-t-white animate-spin" />
            ) : (
              <SFCheckmark size={15} />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng trình sửa ảnh"
            className={cn('flex', HEADER_ACTION_BTN_CLASS, SPRING_HEADER_BTN)}
            title="Đóng trình sửa ảnh (Esc)"
          >
            <SFXmark size={14} />
          </button>
        </div>
      </header>
    );
  }
);
