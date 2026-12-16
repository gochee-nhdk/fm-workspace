import React from 'react';
import { cn } from '@/lib/utils';
import {
  SFArrowUturnBackward,
  SFArrowUturnForward,
  SFArrowClockwise,
  SFArrowCounterclockwise,
  SFCheckmark,
  SFArrowDownToLine,
  SFSquareOnSquare,
  SFTrash,
  SFPhoto,
} from '@/components/ui/AppleIcon';
import { formatFileSize } from '@/services/noteImageService';
import { CloseButton } from '@/components/ui/close-button';

interface ImageEditorHeaderProps {
  imageName?: string;
  imageSize?: number;
  naturalSize: { w: number; h: number };
  annotationCount: number;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  hasSelectedAnnotation: boolean;
  isSaving: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onRotate: () => void;
  onResetOriginal: () => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onSave: () => void;
  onClose: () => void;
}

const SPRING_HEADER_BTN =
  'touch-manipulation transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-spring hover:scale-[1.06] active:scale-[0.90] cursor-pointer';

export const ImageEditorHeader: React.FC<ImageEditorHeaderProps> = React.memo(
  ({
    imageName,
    imageSize,
    naturalSize,
    annotationCount,
    canUndo,
    canRedo,
    canReset,
    hasSelectedAnnotation,
    isSaving,
    onUndo,
    onRedo,
    onRotate,
    onResetOriginal,
    onDeleteSelected,
    onClearAll,
    onCopy,
    onDownload,
    onSave,
    onClose,
  }) => {
    return (
      <header className="h-14 sm:h-16 grid grid-cols-3 items-center px-4 sm:px-6 border-b border-white/10 shrink-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0 justify-self-start">
          <div className="w-8 h-8 rounded-full bg-white/10 text-white flex items-center justify-center shrink-0">
            <SFPhoto size={16} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-semibold text-white truncate max-w-[180px] sm:max-w-xs">
              Chỉnh sửa: {imageName || 'Hình ảnh'}
            </h3>
            <p className="text-[11px] text-white/60">
              {naturalSize.w} × {naturalSize.h}px • {imageSize ? formatFileSize(imageSize) : 'Ảnh ghi chú'} • {annotationCount} chú thích
            </p>
          </div>
        </div>

        <div className="justify-self-center flex items-center gap-1 sm:gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 backdrop-blur-xl shadow-xs">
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

          <span className="w-[1px] h-4 bg-white/20 mx-0.5" />

          <button
            type="button"
            onClick={onRotate}
            aria-label="Xoay ảnh 90 độ"
            className={cn(
              'w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15',
              SPRING_HEADER_BTN
            )}
            title="Xoay ảnh 90° (Phím R)"
          >
            <SFArrowClockwise size={14} />
          </button>

          <button
            type="button"
            onClick={onResetOriginal}
            disabled={!canReset}
            aria-label="Khôi phục ảnh gốc"
            className={cn(
              'w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15',
              SPRING_HEADER_BTN,
              !canReset && 'opacity-35 pointer-events-none'
            )}
            title="Khôi phục ảnh gốc ban đầu"
          >
            <SFArrowCounterclockwise size={14} />
          </button>

          {hasSelectedAnnotation && (
            <button
              type="button"
              onClick={onDeleteSelected}
              aria-label="Xóa đối tượng đang chọn"
              className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center text-red-400 hover:text-red-300 hover:bg-red-500/20',
                SPRING_HEADER_BTN
              )}
              title="Xóa đối tượng đang chọn (Phím Del)"
            >
              <SFTrash size={14} />
            </button>
          )}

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
            className={cn(
              'w-9 h-9 rounded-full hidden sm:flex items-center justify-center bg-white/10 hover:bg-white/20 text-white/90 hover:text-white border border-white/15 shadow-xs hover:shadow-[0_4px_14px_rgba(255,255,255,0.12)]',
              SPRING_HEADER_BTN
            )}
            title="Sao chép ảnh đã chỉnh sửa (Clipboard)"
          >
            <SFSquareOnSquare size={15} />
          </button>

          <button
            type="button"
            onClick={onDownload}
            aria-label="Tải ảnh về máy"
            className={cn(
              'w-9 h-9 rounded-full hidden sm:flex items-center justify-center bg-white/10 hover:bg-white/20 text-white/90 hover:text-white border border-white/15 shadow-xs hover:shadow-[0_4px_14px_rgba(255,255,255,0.12)]',
              SPRING_HEADER_BTN
            )}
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
              'w-9 h-9 rounded-full flex items-center justify-center text-white bg-[#007AFF] hover:bg-[#0066D6] shadow-[0_4px_16px_rgba(0,122,255,0.42),inset_0_1px_0.5px_rgba(255,255,255,0.35)] hover:shadow-[0_6px_20px_rgba(0,122,255,0.55),inset_0_1px_0.5px_rgba(255,255,255,0.4)] disabled:opacity-50 disabled:pointer-events-none',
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

          <CloseButton
            onClick={onClose}
            size="md"
            className="bg-white/10 hover:bg-white/20 active:bg-white/30 text-white/80 hover:text-white touch-manipulation transition-[transform,background-color,color] duration-200 ease-spring hover:scale-[1.06] active:scale-[0.90]"
            title="Đóng trình sửa ảnh (Esc)"
          />
        </div>
      </header>
    );
  }
);
