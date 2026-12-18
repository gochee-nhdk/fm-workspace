import React from 'react';
import { cn, sanitizeUrl } from '@/lib/utils';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFDocumentOnDocument,
  SFEnvelope,
  SFMagnifyingglass,
  SFSquareOnSquare,
  SFXmark,
} from '@/components/ui/AppleIcon';
import {
  SFArrowUpRight,
  SFBuilding2,
  SFLink,
  SFListBulletRectangle,
  SFPhone,
  SFTextAlignleft,
} from 'sf-symbols-lib';
import type { LiveTextStatus } from '@/components/notes/LiveTextOverlay';

interface OcrSideInspectorProps {
  isExiting: boolean;
  liveTextStatus: LiveTextStatus;
  liveTextScanning: boolean;
  liveTextCopied: boolean;
  ocrInspectorTab: 'entities' | 'text';
  onChangeTab: (tab: 'entities' | 'text') => void;
  ocrSearchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  ocrTextViewMode: 'lines' | 'edit';
  onToggleTextViewMode: () => void;
  ocrDraftText: string;
  onChangeDraftText: (value: string) => void;
  copiedOcrKey: string | null;
  onCopySnippet: (text: string, key: string, message: string) => void | Promise<void>;
  onCopyAllText: () => void | Promise<void>;
  onCopyTabularText: () => void | Promise<void>;
  onInsertIntoActiveNote: () => void;
  onRetryScan: () => void;
  onClose: () => void;
}

export const OcrSideInspector: React.FC<OcrSideInspectorProps> = React.memo(
  ({
    isExiting,
    liveTextStatus,
    liveTextScanning,
    liveTextCopied,
    ocrInspectorTab,
    onChangeTab,
    ocrSearchQuery,
    onChangeSearchQuery,
    ocrTextViewMode,
    onToggleTextViewMode,
    ocrDraftText,
    onChangeDraftText,
    copiedOcrKey,
    onCopySnippet,
    onCopyAllText,
    onCopyTabularText,
    onInsertIntoActiveNote,
    onRetryScan,
    onClose,
  }) => {
    const allChips = liveTextStatus.smartChips || [];
    const urlChips = allChips.filter((c) => c.type === 'url');
    const emailChips = allChips.filter((c) => c.type === 'email');
    const phoneChips = allChips.filter((c) => c.type === 'phone');
    const storeChips = allChips.filter((c) => c.type === 'store');
    const totalEntities = allChips.length;
    const rawLines = (ocrDraftText || liveTextStatus.fullText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const q = ocrSearchQuery.trim().toLowerCase();
    const filteredLines = q ? rawLines.filter((l) => l.toLowerCase().includes(q)) : rawLines;

    return (
      <aside
        data-testid="ocr-extractor-panel"
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'w-full lg:w-[392px] max-h-[52vh] lg:max-h-full shrink-0 lg:my-2 lg:mr-3 rounded-t-[24px] lg:rounded-[22px] bg-[#16161d]/94 backdrop-blur-2xl border border-white/14 shadow-[0_24px_60px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.12)] text-white flex flex-col overflow-hidden z-30 pointer-events-auto transition-[transform,opacity] duration-200 ease-spring',
          isExiting
            ? 'translate-y-4 lg:translate-y-0 lg:translate-x-6 opacity-0 pointer-events-none'
            : 'translate-y-0 lg:translate-x-0 opacity-100'
        )}
      >
        {/* Inspector Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13.5px] font-semibold tracking-[-0.015em] text-white truncate">
              Trích xuất văn bản
            </span>
            <span
              className={cn(
                'px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0',
                liveTextStatus.engine === 'gemini'
                  ? 'bg-[#0A84FF]/25 text-[#7CC4FF]'
                  : 'bg-white/12 text-white/75'
              )}
            >
              {liveTextStatus.engine === 'gemini' ? 'AI Vision' : 'Offline OCR'}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onRetryScan}
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition-colors cursor-pointer"
              title="Quét lại ảnh này"
              aria-label="Quét lại OCR"
            >
              <SFArrowClockwise size={12.5} className={liveTextScanning ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition-colors cursor-pointer"
              title="Đóng bảng trích xuất"
              aria-label="Đóng bảng trích xuất"
            >
              <SFXmark size={11.5} />
            </button>
          </div>
        </div>

        {/* Apple Sliding Pill Segmented Control: Thông tin nhanh vs Toàn bộ văn bản */}
        <div className="px-3.5 pt-3 pb-2 shrink-0">
          <div
            role="tablist"
            aria-label="Chế độ xem trích xuất"
            className="relative grid grid-cols-2 p-1 rounded-full bg-white/[0.08] border border-white/10 select-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#0A84FF] shadow-[0_2px_8px_rgba(10,132,255,0.4)] transition-transform duration-250 ease-spring',
                ocrInspectorTab === 'text' ? 'translate-x-full' : 'translate-x-0'
              )}
            />
            <button
              role="tab"
              aria-selected={ocrInspectorTab === 'entities'}
              type="button"
              onClick={() => onChangeTab('entities')}
              className={cn(
                'relative z-10 h-7.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer',
                ocrInspectorTab === 'entities'
                  ? 'text-white font-semibold'
                  : 'text-white/70 hover:text-white'
              )}
            >
              <span>Thông tin nhanh</span>
              <span
                className={cn(
                  'px-1.5 py-0.2 rounded-full text-[10px] tabular-nums',
                  ocrInspectorTab === 'entities'
                    ? 'bg-white/22 text-white'
                    : 'bg-white/10 text-white/70'
                )}
              >
                {totalEntities}
              </span>
            </button>
            <button
              role="tab"
              aria-selected={ocrInspectorTab === 'text'}
              type="button"
              onClick={() => onChangeTab('text')}
              className={cn(
                'relative z-10 h-7.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer',
                ocrInspectorTab === 'text'
                  ? 'text-white font-semibold'
                  : 'text-white/70 hover:text-white'
              )}
            >
              <span>Văn bản</span>
              <span
                className={cn(
                  'px-1.5 py-0.2 rounded-full text-[10px] tabular-nums',
                  ocrInspectorTab === 'text'
                    ? 'bg-white/22 text-white'
                    : 'bg-white/10 text-white/70'
                )}
              >
                {rawLines.length}
              </span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2 space-y-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {ocrInspectorTab === 'entities' ? (
            totalEntities === 0 ? (
              <div className="py-10 px-4 text-center space-y-2.5">
                <div className="w-10 h-10 rounded-2xl bg-white/[0.07] text-white/60 flex items-center justify-center mx-auto">
                  <SFLink size={18} />
                </div>
                <p className="text-[12.5px] font-medium text-white/85">
                  Không tìm thấy Link, Email hay SĐT trong ảnh
                </p>
                <p className="text-[11.5px] text-white/55">
                  Bạn có thể xem và chép từng dòng ở tab Văn bản.
                </p>
                <button
                  type="button"
                  onClick={() => onChangeTab('text')}
                  className="mt-1 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/16 text-[12px] font-medium text-white transition-colors cursor-pointer"
                >
                  Mở tab Văn bản ({rawLines.length} dòng)
                </button>
              </div>
            ) : (
              <>
                {/* Links Group */}
                {urlChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                        Liên kết ({urlChips.length})
                      </span>
                      {urlChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              urlChips.map((c) => c.value).join('\n'),
                              'group-url',
                              `Đã chép tất cả ${urlChips.length} liên kết!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-url' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                      {urlChips.map((chip) => {
                        const copyKey = `url-${chip.value}`;
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-[#0A84FF]/20 text-[#64D2FF] flex items-center justify-center shrink-0">
                              <SFLink size={13} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-[12.5px] font-medium text-white truncate">
                                {chip.label}
                              </div>
                              <div className="text-[10.5px] text-white/45 truncate">
                                {chip.value}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const safeUrl = sanitizeUrl(chip.value);
                                  if (safeUrl) {
                                    window.open(safeUrl, '_blank', 'noopener,noreferrer');
                                  }
                                }}
                                className="h-7 px-2.5 rounded-full bg-[#0A84FF]/22 hover:bg-[#0A84FF]/35 text-[#8AC4FF] text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                                title={`Mở ${chip.value}`}
                              >
                                <span>Mở</span>
                                <SFArrowUpRight size={10} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép link ${chip.label}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                                title="Sao chép liên kết"
                                aria-label={`Sao chép liên kết ${chip.label}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Emails Group */}
                {emailChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                        Email ({emailChips.length})
                      </span>
                      {emailChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              emailChips.map((c) => c.value).join('\n'),
                              'group-email',
                              `Đã chép tất cả ${emailChips.length} email!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-email' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                      {emailChips.map((chip) => {
                        const copyKey = `email-${chip.value}`;
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-indigo-500/22 text-indigo-300 flex items-center justify-center shrink-0">
                              <SFEnvelope size={13} />
                            </span>
                            <div className="min-w-0 flex-1 text-[12.5px] font-medium text-white truncate">
                              {chip.label}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={`mailto:${chip.value}`}
                                className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-medium inline-flex items-center active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring"
                                title={`Gửi email tới ${chip.value}`}
                              >
                                Mail
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép email ${chip.value}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                                title="Sao chép email"
                                aria-label={`Sao chép email ${chip.value}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Phones Group */}
                {phoneChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                        Số điện thoại ({phoneChips.length})
                      </span>
                      {phoneChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              phoneChips.map((c) => c.value).join('\n'),
                              'group-phone',
                              `Đã chép tất cả ${phoneChips.length} SĐT!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-phone' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                      {phoneChips.map((chip) => {
                        const copyKey = `phone-${chip.value}`;
                        const isHotline = /^(?:1800|1900)/.test(chip.value);
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-emerald-500/22 text-emerald-300 flex items-center justify-center shrink-0">
                              <SFPhone size={13} />
                            </span>
                            <div className="min-w-0 flex-1 text-[12.5px] font-semibold tabular-nums text-white truncate">
                              {chip.label}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {!isHotline && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const cleanPhone = chip.value.replace(/[^\d+]/g, '');
                                    if (cleanPhone) {
                                      window.open(
                                        ['https:', '', 'zalo.me', encodeURIComponent(cleanPhone)].join('/'),
                                        '_blank',
                                        'noopener,noreferrer'
                                      );
                                    }
                                  }}
                                  className="h-7 px-2.5 rounded-full bg-[#0A84FF]/22 hover:bg-[#0A84FF]/35 text-[#8AC4FF] text-[11px] font-semibold inline-flex items-center active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                                  title={`Mở Zalo ${chip.label}`}
                                >
                                  Zalo
                                </button>
                              )}
                              <a
                                href={`tel:${chip.value}`}
                                className="h-7 px-2 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-medium inline-flex items-center active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring"
                                title={`Gọi ${chip.label}`}
                              >
                                Gọi
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép SĐT ${chip.label}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                                title="Sao chép SĐT"
                                aria-label={`Sao chép SĐT ${chip.label}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Store Codes Group */}
                {storeChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                        Mã cửa hàng ({storeChips.length})
                      </span>
                      {storeChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              storeChips.map((c) => c.value).join(', '),
                              'group-store',
                              `Đã chép ${storeChips.length} mã cửa hàng!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-store' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {storeChips.map((chip) => {
                        const copyKey = `store-${chip.value}`;
                        return (
                          <button
                            key={copyKey}
                            type="button"
                            onClick={() =>
                              void onCopySnippet(
                                chip.value,
                                copyKey,
                                `Đã chép mã cửa hàng ${chip.value}!`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-[#0A84FF]/28 border border-white/12 text-[12px] font-semibold text-white active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
                          >
                            <SFBuilding2 size={11.5} className="text-[#64D2FF]" />
                            <span>{chip.value}</span>
                            {copiedOcrKey === copyKey && (
                              <SFCheckmark size={11} className="text-emerald-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )
          ) : (
            <div className="flex flex-col h-full space-y-2.5">
              {/* Search + View Mode Bar */}
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="relative flex-1">
                  <SFMagnifyingglass
                    size={12}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-white/45 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={ocrSearchQuery}
                    onChange={(e) => onChangeSearchQuery(e.target.value)}
                    placeholder="Lọc nhanh dòng chữ..."
                    className="w-full h-8 pl-8 pr-3 rounded-full bg-white/[0.08] border border-white/10 text-[12px] text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#0A84FF]/45"
                  />
                </div>
                <button
                  type="button"
                  onClick={onToggleTextViewMode}
                  className="h-8 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/15 border border-white/10 text-[11.5px] font-medium text-white/85 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                  title={
                    ocrTextViewMode === 'lines'
                      ? 'Chuyển sang khung chỉnh sửa văn bản'
                      : 'Chuyển sang danh sách chép từng dòng'
                  }
                >
                  {ocrTextViewMode === 'lines' ? (
                    <>
                      <SFTextAlignleft size={11.5} />
                      <span>Sửa</span>
                    </>
                  ) : (
                    <>
                      <SFListBulletRectangle size={11.5} />
                      <span>Theo dòng</span>
                    </>
                  )}
                </button>
              </div>

              {ocrTextViewMode === 'lines' ? (
                <div className="rounded-[16px] bg-white/[0.05] border border-white/10 divide-y divide-white/[0.06] overflow-hidden">
                  {filteredLines.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-white/50">
                      Không có dòng nào khớp "{ocrSearchQuery}"
                    </div>
                  ) : (
                    filteredLines.map((line, idx) => {
                      const lineKey = `line-${idx}`;
                      const isCopied = copiedOcrKey === lineKey;
                      return (
                        <button
                          key={lineKey}
                          type="button"
                          onClick={() => void onCopySnippet(line, lineKey, 'Đã chép dòng chữ!')}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-white/[0.08] active:bg-[#0A84FF]/20 transition-colors cursor-pointer group/ocrline"
                          title="Bấm để sao chép riêng dòng này"
                        >
                          <span className="text-[12.5px] leading-snug text-white/90 break-words flex-1">
                            {line}
                          </span>
                          <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-white/45 group-hover/ocrline:text-white group-hover/ocrline:bg-white/12 transition-colors">
                            {isCopied ? (
                              <SFCheckmark size={11.5} className="text-emerald-400" />
                            ) : (
                              <SFSquareOnSquare size={11.5} />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <textarea
                  rows={10}
                  value={ocrDraftText}
                  onChange={(e) => onChangeDraftText(e.target.value)}
                  className="w-full flex-1 min-h-[220px] p-3 rounded-[16px] bg-black/35 border border-white/12 text-[12.5px] leading-relaxed text-white/92 placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#0A84FF]/50 resize-none font-normal"
                  placeholder="Nội dung nhận diện từ ảnh..."
                />
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-3.5 py-3 border-t border-white/10 bg-black/20 grid grid-cols-3 gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void onCopyAllText()}
            className="h-8.5 px-2.5 rounded-full bg-[#0A84FF] hover:bg-[#1a8dff] text-white text-[11.5px] font-semibold flex items-center justify-center gap-1 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
          >
            {liveTextCopied ? <SFCheckmark size={11.5} /> : <SFDocumentOnDocument size={11.5} />}
            <span>{liveTextCopied ? 'Đã chép' : 'Chép chữ'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onCopyTabularText()}
            className="h-8.5 px-2.5 rounded-full bg-white/10 hover:bg-white/18 text-white/90 text-[11.5px] font-medium flex items-center justify-center gap-1 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
            title="Sao chép theo cột (Tab) để dán vào Excel / Sheets"
          >
            <span>Chép bảng</span>
          </button>

          <button
            type="button"
            onClick={onInsertIntoActiveNote}
            className="h-8.5 px-2.5 rounded-full bg-emerald-500/22 hover:bg-emerald-500/34 text-emerald-200 text-[11.5px] font-semibold flex items-center justify-center gap-1 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer"
            title="Chèn trực tiếp văn bản vào ghi chú hiện tại"
          >
            <span>Chèn Note</span>
          </button>
        </div>
      </aside>
    );
  }
);
