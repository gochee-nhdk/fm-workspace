import React from 'react';
import {
  SFWandAndSparkles,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFDocumentOnDocument,
  SFPlus,
  SFCheckmark,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { formatWritingToolResultHtml } from './noteHelpers';

export interface WritingToolDraftData {
  title: string;
  result: string;
}

export interface WritingToolDraftPanelProps {
  aiDraft: WritingToolDraftData | null;
  writingToolLoading: boolean;
  isDraftExpanded: boolean;
  aiDraftCopied: boolean;
  onToggleExpand: () => void;
  onDiscard: () => void;
  onCancelLoading: () => void;
  onCopy: () => void;
  onApply: (mode: 'append' | 'replace') => void;
}

export const WritingToolDraftPanel: React.FC<WritingToolDraftPanelProps> = React.memo(
  ({
    aiDraft,
    writingToolLoading,
    isDraftExpanded,
    aiDraftCopied,
    onToggleExpand,
    onDiscard,
    onCancelLoading,
    onCopy,
    onApply,
  }) => {
    const formattedDraftHtml = aiDraft ? formatWritingToolResultHtml(aiDraft.result) : '';

    return (
      <div
        className="absolute z-50 px-4 py-3.5 rounded-[22px] bg-white/88 dark:bg-[#1c1c24]/88 backdrop-blur-2xl border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_60px_rgba(0,0,0,0.18),0_4px_20px_rgba(168,85,247,0.12),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_28px_72px_rgba(0,0,0,0.78),0_4px_24px_rgba(168,85,247,0.16),inset_0_1px_0_rgba(255,255,255,0.12)] select-none flex flex-col gap-3 transition-[top,bottom,left,right,max-width,max-height,border-radius] duration-280 ease-spring apple-draft-card-enter"
        style={
          isDraftExpanded && aiDraft
            ? {
                top: '8px',
                bottom: '8px',
                left: '8px',
                right: '8px',
                maxWidth: 'none',
                maxHeight: 'none',
                height: 'auto',
              }
            : {
                bottom: '10px',
                left: '12px',
                right: '12px',
                maxWidth: '580px',
                margin: '0 auto',
                maxHeight: 'min(340px, calc(100% - 20px))',
                height: 'auto',
              }
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded-lg bg-gradient-to-tr from-[#6366f1] via-[#a855f7] to-[#ec4899] text-white flex items-center justify-center shadow-xs shrink-0">
              <SFWandAndSparkles size={11} className="text-white" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white truncate">
              {aiDraft ? aiDraft.title || 'Bản nháp Writing Tools' : 'Writing Tools đang soạn thảo...'}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {aiDraft && (
              <button
                type="button"
                onClick={onToggleExpand}
                className="w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-90"
                title={isDraftExpanded ? 'Thu nhỏ về dạng hộp nổi' : 'Phóng to toàn khung để kiểm tra văn bản dễ nhất'}
                aria-label={isDraftExpanded ? 'Thu nhỏ' : 'Phóng to'}
              >
                {isDraftExpanded ? (
                  <SFArrowDownRightAndArrowUpLeft size={11.5} />
                ) : (
                  <SFArrowUpLeftAndArrowDownRight size={11.5} />
                )}
              </button>
            )}
            <CloseButton
              onClick={aiDraft ? onDiscard : onCancelLoading}
              size="sm"
              label="Đóng"
              title={aiDraft ? 'Hủy bản nháp' : 'Dừng xử lý'}
            />
          </div>
        </div>

        {/* Content Body */}
        {writingToolLoading && !aiDraft ? (
          <div className="flex flex-col gap-2.5 py-1.5 px-0.5" aria-busy="true" aria-label="Đang tạo nội dung">
            <div className="apple-wt-skeleton-bar h-3.5 w-[92%]" />
            <div className="apple-wt-skeleton-bar h-3.5 w-[78%]" />
            <div className="apple-wt-skeleton-bar h-3.5 w-[64%]" />
          </div>
        ) : (
          <div
            className="apple-wt-prose text-[14.5px] leading-[1.6] text-[#1d1d1f] dark:text-[#f5f5f7] select-text overflow-y-auto scrollbar-thin [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full px-0.5 pr-2 flex-1 min-h-0"
            dangerouslySetInnerHTML={{ __html: formattedDraftHtml }}
          />
        )}

        {/* Action buttons bar */}
        {aiDraft && (
          <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] shrink-0">
            <button
              type="button"
              onClick={onCopy}
              className="px-3 py-1.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.15] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer border border-black/[0.05] dark:border-white/[0.08] active:scale-95 flex items-center gap-1.5"
              title="Sao chép kết quả"
            >
              <SFDocumentOnDocument size={12} />
              <span>{aiDraftCopied ? 'Đã chép' : 'Sao chép'}</span>
            </button>
            <button
              type="button"
              onClick={() => onApply('append')}
              className="px-3 py-1.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.15] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-medium transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer border border-black/[0.05] dark:border-white/[0.08] active:scale-95 flex items-center gap-1.5"
              title="Chèn nguyên vẹn từng đoạn xuống dưới phần chọn"
            >
              <SFPlus size={11.5} />
              <span>Chèn dưới</span>
            </button>
            <button
              type="button"
              onClick={() => onApply('replace')}
              className="px-3.5 py-1.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12px] font-semibold flex items-center gap-1.5 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer shadow-xs active:scale-95"
              title="Thay thế đoạn văn bản đã chọn"
            >
              <SFCheckmark size={11.5} className="stroke-[3]" />
              <span>Thay thế</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);
