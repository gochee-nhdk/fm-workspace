import React from 'react';
import { cn } from '@/lib/utils';
import {
  SFPencil,
  SFArrowDownToLine,
  SFTrash,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowClockwise,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { attachmentService } from '@/services/attachmentService';
import type { NoteImageAttachment } from '@/types/workspace';
import { getAppleDocSvg } from './noteHelpers';
import type { ExcelSheetPreview, DocxBlock, PptxSlide } from './documentParsers';

export interface FilePreviewData {
  fileId?: string;
  url: string;
  name: string;
  ext: string;
  size: string;
}

export interface FilePreviewLightboxProps {
  isOpen: boolean;
  currentFilePreview: FilePreviewData | null;
  isPreviewFullscreen: boolean;
  isPreviewLoading: boolean;
  previewBlobUrl: string | null;
  previewTextContent: string | null;
  excelPreview: { sheets: ExcelSheetPreview[]; activeSheetIndex: number } | null;
  docxPreview: DocxBlock[] | null;
  pptxPreview: PptxSlide[] | null;
  onClose: () => void;
  onToggleFullscreen: () => void;
  onSelectExcelSheet: (index: number) => void;
  onEditImage: (image: NoteImageAttachment) => void;
  onDeleteFile: (url: string, name: string, fileId?: string) => void;
}

export const FilePreviewLightbox: React.FC<FilePreviewLightboxProps> = React.memo(
  ({
    isOpen,
    currentFilePreview,
    isPreviewFullscreen,
    isPreviewLoading,
    previewBlobUrl,
    previewTextContent,
    excelPreview,
    docxPreview,
    pptxPreview,
    onClose,
    onToggleFullscreen,
    onSelectExcelSheet,
    onEditImage,
    onDeleteFile,
  }) => {
    const triggerDownload = (file: FilePreviewData) => {
      if (file.fileId) {
        attachmentService.downloadAttachment(file.fileId, file.name);
      } else {
        const dlUrl = previewBlobUrl || file.url;
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 120);
      }
    };

    return (
      <AppleLiquidDialog
        isOpen={isOpen}
        onClose={onClose}
        zIndex={10010}
        title={currentFilePreview ? `Xem trước tệp ${currentFilePreview.name}` : 'Xem trước tệp'}
        overlayClassName={isPreviewFullscreen ? 'p-0' : 'p-3 sm:p-6'}
        contentClassName={cn(
          'relative bg-white dark:bg-[#1c1c24] flex flex-col overflow-hidden transition-[transform,opacity] duration-220 ease-spring will-change-transform',
          isPreviewFullscreen
            ? 'fixed inset-0 w-full h-full max-w-none max-h-none rounded-none shadow-none border-0 z-50'
            : 'w-full max-w-4xl h-[85vh] max-h-[850px] rounded-2xl shadow-[0_24px_70px_rgba(0,0,0,0.55)] border border-black/10 dark:border-white/12'
        )}
      >
        {currentFilePreview && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-black/[0.08] dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] shrink-0">
              <div className="flex items-center gap-3 min-w-0 pr-3">
                <div
                  className="shrink-0"
                  dangerouslySetInnerHTML={{ __html: getAppleDocSvg(currentFilePreview.ext) }}
                />
                <div className="min-w-0">
                  <h3
                    className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate"
                    title={currentFilePreview.name}
                  >
                    {currentFilePreview.name}
                  </h3>
                  <p className="text-[11px] text-[#86868b] font-mono">
                    {currentFilePreview.ext.toUpperCase()}{' '}
                    {currentFilePreview.size && `• ${currentFilePreview.size}`}
                    {currentFilePreview.ext.toLowerCase() === 'docx' &&
                      docxPreview &&
                      ` • ${docxPreview.length} đoạn văn`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(
                  currentFilePreview.ext.toLowerCase()
                ) && (
                  <button
                    type="button"
                    onClick={() =>
                      onEditImage({
                        id: currentFilePreview.fileId || 'img_' + Date.now(),
                        url: previewBlobUrl || currentFilePreview.url,
                        name: currentFilePreview.name,
                        size:
                          typeof currentFilePreview.size === 'number'
                            ? currentFilePreview.size
                            : undefined,
                        createdAt: new Date().toISOString(),
                      })
                    }
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border border-black/[0.06] dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out hover:scale-105 active:scale-90 cursor-pointer shadow-2xs shrink-0"
                    aria-label="Chỉnh sửa hình ảnh"
                    title="Chỉnh sửa hình ảnh"
                  >
                    <SFPencil size={14} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => triggerDownload(currentFilePreview)}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border border-black/[0.06] dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out hover:scale-105 active:scale-90 cursor-pointer shadow-2xs shrink-0"
                  aria-label="Tải xuống tệp tin"
                  title="Tải xuống tệp tin"
                >
                  <SFArrowDownToLine size={14} />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onDeleteFile(
                      currentFilePreview.url,
                      currentFilePreview.name,
                      currentFilePreview.fileId
                    )
                  }
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border border-black/[0.06] dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out hover:scale-105 active:scale-90 cursor-pointer shadow-2xs shrink-0"
                  aria-label="Xóa tệp này khỏi ghi chú"
                  title="Xóa tệp này khỏi ghi chú"
                >
                  <SFTrash size={14} />
                </button>

                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border border-black/[0.06] dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out hover:scale-105 active:scale-90 cursor-pointer shadow-2xs shrink-0"
                  aria-label={isPreviewFullscreen ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
                  title={isPreviewFullscreen ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
                >
                  {isPreviewFullscreen ? (
                    <SFArrowDownRightAndArrowUpLeft size={14} />
                  ) : (
                    <SFArrowUpLeftAndArrowDownRight size={14} />
                  )}
                </button>

                <CloseButton
                  onClick={onClose}
                  size="md"
                  className="w-8 h-8 min-w-[32px] min-h-[32px] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border border-black/[0.06] dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out hover:scale-105 active:scale-90 shadow-2xs"
                  title="Đóng xem trước (Esc)"
                />
              </div>
            </div>

            {/* Preview Body */}
            <div
              className={cn(
                'flex-1 overflow-auto bg-[#f0f2f5] dark:bg-[#121217]',
                ['docx', 'xlsx', 'xls', 'pdf', 'pptx'].includes(
                  currentFilePreview.ext.toLowerCase()
                )
                  ? 'p-0 flex flex-col items-center'
                  : 'p-3 sm:p-4 flex items-center justify-center'
              )}
            >
              {isPreviewLoading ? (
                <div className="flex flex-col items-center justify-center p-8 text-[#86868b] space-y-3">
                  <SFArrowClockwise className="w-8 h-8 animate-spin text-[#0071e3]" />
                  <span className="text-[13px] font-medium">
                    Đang giải nạp và chuẩn bị xem trước tệp...
                  </span>
                </div>
              ) : currentFilePreview.ext.toLowerCase() === 'pdf' ? (
                <iframe
                  key={previewBlobUrl || currentFilePreview.url}
                  src={previewBlobUrl || currentFilePreview.url}
                  className="w-full h-full rounded-xl border border-black/10 dark:border-white/10 shadow-sm bg-white"
                  title={currentFilePreview.name}
                />
              ) : ['xlsx', 'xls'].includes(currentFilePreview.ext.toLowerCase()) ? (
                excelPreview && excelPreview.sheets.length > 0 ? (
                  <div className="w-full h-full flex flex-col bg-white dark:bg-[#1a1a22] rounded-xl border border-black/10 dark:border-white/10 overflow-hidden shadow-sm">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-black/[0.06] dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] overflow-x-auto shrink-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {excelPreview.sheets.map((s, idx) => (
                          <button
                            key={s.name + idx}
                            type="button"
                            onClick={() => onSelectExcelSheet(idx)}
                            className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              excelPreview.activeSheetIndex === idx
                                ? 'bg-[#217346] text-white shadow-xs font-semibold'
                                : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:bg-black/5 dark:hover:bg-white/10'
                            }`}
                          >
                            📊 {s.name}
                          </button>
                        ))}
                      </div>
                      {excelPreview.sheets[excelPreview.activeSheetIndex] && (
                        <span className="text-[11px] font-mono text-[#86868b] shrink-0 ml-3">
                          {excelPreview.sheets[excelPreview.activeSheetIndex].totalRows} dòng •{' '}
                          {excelPreview.sheets[excelPreview.activeSheetIndex].totalCols} cột
                        </span>
                      )}
                    </div>

                    <div className="flex-1 overflow-auto p-0 scrollbar-thin">
                      {(() => {
                        const curSheet = excelPreview.sheets[excelPreview.activeSheetIndex];
                        if (!curSheet || curSheet.rows.length === 0) {
                          return (
                            <div className="p-8 text-center text-[#86868b] text-[13px]">
                              Trang tính trống không có dữ liệu
                            </div>
                          );
                        }
                        return (
                          <table className="w-full border-collapse text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                            <thead>
                              <tr className="bg-black/[0.03] dark:bg-white/[0.05] sticky top-0 z-10 border-b border-black/[0.08] dark:border-white/10">
                                <th className="w-10 px-2 py-1.5 text-center font-mono text-[10.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] border-r border-black/[0.06] dark:border-white/10 bg-black/[0.04] dark:bg-white/[0.06]">
                                  #
                                </th>
                                {Array.from({
                                  length: curSheet.totalCols || curSheet.rows[0]?.length || 1,
                                }).map((_, cIdx) => {
                                  const colLetter = String.fromCharCode(65 + (cIdx % 26));
                                  return (
                                    <th
                                      key={cIdx}
                                      className="px-3 py-1.5 text-left font-mono text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] border-r border-black/[0.06] dark:border-white/10 whitespace-nowrap"
                                    >
                                      {colLetter}
                                    </th>
                                  );
                                })}
                              </tr>
                            </thead>
                            <tbody>
                              {curSheet.rows.map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className="border-b border-black/[0.04] dark:border-white/[0.06] hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors"
                                >
                                  <td className="px-2 py-1 text-center font-mono text-[10.5px] text-[#86868b] border-r border-black/[0.06] dark:border-white/10 bg-black/[0.015] dark:bg-white/[0.02] select-none">
                                    {rIdx + 1}
                                  </td>
                                  {Array.from({
                                    length: curSheet.totalCols || row.length,
                                  }).map((_, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="px-3 py-1.5 border-r border-black/[0.04] dark:border-white/[0.06] whitespace-nowrap max-w-[280px] truncate"
                                      title={String(row[cIdx] ?? '')}
                                    >
                                      {String(row[cIdx] ?? '')}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  <div className="p-8 text-center text-[#86868b] text-[13px]">
                    Không thể nạp nội dung trang tính
                  </div>
                )
              ) : currentFilePreview.ext.toLowerCase() === 'docx' &&
                docxPreview &&
                docxPreview.length > 0 ? (
                <div className="w-full h-full overflow-y-auto py-8 sm:py-12 px-3 sm:px-8 flex justify-center items-start">
                  <div className="w-full max-w-4xl bg-white dark:bg-[#1c1c24] rounded-2xl border border-black/[0.08] dark:border-white/[0.08] p-8 sm:p-14 md:p-16 shadow-[0_10px_35px_rgba(0,0,0,0.06),0_1px_3px_rgba(0,0,0,0.04)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.5)] text-left font-sans select-text space-y-4 shrink-0 h-fit">
                    {docxPreview.map((b, idx) => {
                      if (b.type === 'h1') {
                        return (
                          <h1
                            key={idx}
                            className={cn(
                              'text-[22px] font-bold text-[#1d1d1f] dark:text-white pt-4 pb-2 border-b border-black/[0.08] dark:border-white/10 tracking-tight',
                              b.align === 'center'
                                ? 'text-center'
                                : b.align === 'right'
                                ? 'text-right'
                                : 'text-left'
                            )}
                          >
                            {b.text}
                          </h1>
                        );
                      }
                      if (b.type === 'h2') {
                        return (
                          <h2
                            key={idx}
                            className={cn(
                              'text-[18px] font-semibold text-[#1d1d1f] dark:text-white pt-3 pb-1 tracking-tight',
                              b.align === 'center'
                                ? 'text-center'
                                : b.align === 'right'
                                ? 'text-right'
                                : 'text-left'
                            )}
                          >
                            {b.text}
                          </h2>
                        );
                      }
                      if (b.type === 'h3') {
                        return (
                          <h3
                            key={idx}
                            className={cn(
                              'text-[15.5px] font-semibold text-[#1d1d1f] dark:text-white pt-2',
                              b.align === 'center'
                                ? 'text-center'
                                : b.align === 'right'
                                ? 'text-right'
                                : 'text-left'
                            )}
                          >
                            {b.text}
                          </h3>
                        );
                      }
                      if (b.type === 'li') {
                        return (
                          <div
                            key={idx}
                            className="flex items-start gap-3 text-[14.5px] leading-[1.8] text-[#1d1d1f] dark:text-[#f5f5f7] pl-4"
                          >
                            <span className="text-[#0071e3] select-none font-bold mt-0.5">•</span>
                            <span className="flex-1">{b.text}</span>
                          </div>
                        );
                      }
                      if (b.type === 'table' && b.tableRows) {
                        return (
                          <div
                            key={idx}
                            className="overflow-x-auto my-4 rounded-xl border border-black/[0.08] dark:border-white/10 shadow-xs bg-white dark:bg-[#16161c]"
                          >
                            <table className="w-full border-collapse text-[13px]">
                              <tbody>
                                {b.tableRows.map((tr, rIdx) => (
                                  <tr
                                    key={rIdx}
                                    className={
                                      rIdx === 0
                                        ? 'bg-black/[0.035] dark:bg-white/[0.06] font-semibold border-b border-black/[0.08] dark:border-white/10'
                                        : 'border-b border-black/[0.04] dark:border-white/[0.06] hover:bg-black/[0.015] dark:hover:bg-white/[0.02]'
                                    }
                                  >
                                    {tr.map((tc, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="px-3.5 py-2.5 border-r border-black/[0.04] dark:border-white/[0.06] last:border-r-0"
                                      >
                                        {tc}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        );
                      }
                      return (
                        <p
                          key={idx}
                          className={cn(
                            'text-[14.5px] leading-[1.85] text-[#2c2c2e] dark:text-[#e5e5ea] whitespace-pre-wrap font-normal',
                            b.bold && 'font-semibold text-[#1d1d1f] dark:text-white',
                            b.align === 'center'
                              ? 'text-center'
                              : b.align === 'right'
                              ? 'text-right'
                              : 'text-justify'
                          )}
                        >
                          {b.text}
                        </p>
                      );
                    })}
                  </div>
                </div>
              ) : currentFilePreview.ext.toLowerCase() === 'pptx' &&
                pptxPreview &&
                pptxPreview.length > 0 ? (
                <div className="w-full h-full overflow-y-auto p-4 sm:p-6 space-y-4">
                  {pptxPreview.map((s) => (
                    <div
                      key={s.slideNum}
                      className="max-w-2xl mx-auto rounded-2xl bg-white dark:bg-[#1a1a20] border border-black/10 dark:border-white/10 p-6 shadow-md text-left space-y-2.5"
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-black/[0.06] dark:border-white/10">
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#d24726]/12 text-[#d24726]">
                          Trang chiếu {s.slideNum}
                        </span>
                        <span className="text-[11px] text-[#86868b]">PowerPoint Slide</span>
                      </div>
                      {s.texts.map((t, tIdx) => (
                        <p
                          key={tIdx}
                          className={
                            tIdx === 0
                              ? 'text-[16px] font-bold text-[#1d1d1f] dark:text-white pt-1'
                              : 'text-[13px] text-[#48484a] dark:text-[#d1d1d6] pl-3'
                          }
                        >
                          {tIdx > 0 && <span className="text-[#d24726] mr-1.5">•</span>}
                          {t}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              ) : ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(
                  currentFilePreview.ext.toLowerCase()
                ) ? (
                <img
                  src={previewBlobUrl || currentFilePreview.url}
                  alt={currentFilePreview.name}
                  className="max-w-full max-h-full object-contain rounded-xl shadow-md border border-black/10 dark:border-white/10"
                />
              ) : ['mp3', 'wav', 'm4a', 'ogg'].includes(currentFilePreview.ext.toLowerCase()) ? (
                <div className="p-8 flex flex-col items-center gap-4 bg-white dark:bg-[#1a1a20] rounded-2xl border border-black/10 dark:border-white/10 shadow-md">
                  <div className="w-16 h-16 rounded-full bg-[#0071e3]/10 text-[#0071e3] flex items-center justify-center text-[24px]">
                    🎵
                  </div>
                  <h4 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">
                    {currentFilePreview.name}
                  </h4>
                  <audio
                    controls
                    src={previewBlobUrl || currentFilePreview.url}
                    className="w-72 sm:w-96"
                  />
                </div>
              ) : ['mp4', 'webm', 'mov'].includes(currentFilePreview.ext.toLowerCase()) ? (
                <video
                  controls
                  src={previewBlobUrl || currentFilePreview.url}
                  className="max-w-full max-h-full rounded-2xl shadow-lg border border-black/10 dark:border-white/10"
                />
              ) : [
                  'txt',
                  'md',
                  'json',
                  'csv',
                  'js',
                  'ts',
                  'jsx',
                  'tsx',
                  'html',
                  'css',
                  'py',
                  'log',
                  'xml',
                  'yaml',
                  'yml',
                ].includes(currentFilePreview.ext.toLowerCase()) ? (
                <div className="w-full h-full overflow-auto p-4 rounded-xl bg-white dark:bg-[#1a1a20] border border-black/10 dark:border-white/10 font-mono text-[12.5px] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-pre-wrap select-text">
                  {previewTextContent !== null
                    ? previewTextContent
                    : 'Đang nạp nội dung văn bản...'}
                </div>
              ) : (
                <div className="text-center py-10 px-6 max-w-md">
                  <div
                    className="inline-block mb-4 p-4 rounded-3xl bg-black/[0.04] dark:bg-white/[0.06] shadow-inner"
                    dangerouslySetInnerHTML={{
                      __html: getAppleDocSvg(currentFilePreview.ext).replace(
                        'width="26" height="32"',
                        'width="64" height="78"'
                      ),
                    }}
                  />
                  <h4 className="text-[16px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5 break-words">
                    {currentFilePreview.name}
                  </h4>
                  <p className="text-[12.5px] text-[#86868b] leading-relaxed mb-5">
                    Tệp định dạng <strong>.{currentFilePreview.ext.toUpperCase()}</strong> (
                    {currentFilePreview.size || 'tệp đính kèm'}). Bạn có thể tải về để mở bằng ứng
                    dụng tương ứng trên máy tính.
                  </p>
                  <button
                    type="button"
                    onClick={() => triggerDownload(currentFilePreview)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[13px] font-semibold shadow-md hover:shadow-lg transition-[transform,opacity,background-color,border-color,color,box-shadow] active:scale-95 cursor-pointer"
                  >
                    <SFArrowDownToLine size={14} />
                    <span>Tải xuống tệp tin ({currentFilePreview.size || 'tệp đính kèm'})</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </AppleLiquidDialog>
    );
  }
);
