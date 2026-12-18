import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  SFDocumentOnClipboard,
  SFCheckmarkCircleFill,
  SFShieldFill,
  SFLink,
  SFStorefront,
  SFPhoto,
  SFArrowClockwise,
} from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import {
  extractTabularTextFromLines,
  recognizeImageLiveText,
} from '@/services/liveTextService';
import { dataService } from '@/services/dataService';
import { sanitizeUrl } from '@/lib/utils';
import type { WorkspaceTabType } from '@/features/workspace/hooks/useWorkspaceData';
import toast from 'react-hot-toast';

interface QuickPasteModalProps {
  isOpen: boolean;
  activeTab: WorkspaceTabType;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

interface ParsedRow {
  cols: string[];
  valid: boolean;
  isDuplicate: boolean;
}

const TAB_META: Record<
  WorkspaceTabType,
  {
    shortLabel: string;
    title: string;
    columns: string[];
    placeholder: string;
    minCols: number;
    headerKeywords: string[];
  }
> = {
  accounts: {
    shortLabel: 'Tài khoản',
    title: 'Dán nhanh Tài khoản',
    columns: ['Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Link', 'Ghi chú'],
    placeholder:
      'SAP Business One\tkhanh.nguyen\tMatKhau123\thttps://sap.farmersmarket.vn\tThu mua',
    minCols: 2,
    headerKeywords: ['phần mềm', 'software', 'tên đăng nhập', 'username', 'tài khoản', 'mật khẩu'],
  },
  links: {
    shortLabel: 'Links',
    title: 'Dán nhanh Links',
    columns: ['Hạng mục', 'Đường dẫn (URL)', 'Danh mục', 'Ghi chú'],
    placeholder: 'Báo cáo tồn kho tuần\thttps://docs.google.com/...\tBáo cáo\tCập nhật thứ 2',
    minCols: 2,
    headerKeywords: ['hạng mục', 'tên', 'đường dẫn', 'url', 'link', 'danh mục'],
  },
  stores: {
    shortLabel: 'Cửa hàng',
    title: 'Dán nhanh Cửa hàng',
    columns: ['Mã CH', 'Địa chỉ', 'Link Maps', 'Loại'],
    placeholder: 'FM01\t496 Nguyễn Thị Minh Khai, Q.3, TP.HCM\thttps://maps.google.com/...\tStandard',
    minCols: 2,
    headerKeywords: ['mã ch', 'mã cửa hàng', 'store', 'địa chỉ', 'address', 'khu vực'],
  },
};

function splitLineColumns(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }
  if (line.includes(' | ')) {
    return line.split(' | ').map((c) => c.trim());
  }
  if (line.includes(';')) {
    return line.split(';').map((c) => c.trim());
  }
  return line.split(',').map((c) => c.trim());
}

function looksLikeHeaderRow(cols: string[], keywords: string[]): boolean {
  if (cols.length === 0) return false;
  const joined = cols.slice(0, 3).join(' ').toLowerCase();
  return keywords.some((kw) => joined.includes(kw));
}

export const QuickPasteModal: React.FC<QuickPasteModalProps> = ({
  isOpen,
  activeTab,
  onClose,
  onImported,
}) => {
  const [targetTab, setTargetTab] = useState<WorkspaceTabType>(activeTab);
  const [rawText, setRawText] = useState('');
  const [skipHeader, setSkipHeader] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [scanningImage, setScanningImage] = useState(false);
  const [existingKeys, setExistingKeys] = useState<Set<string>>(new Set());
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Sync targetTab and reset header toggle when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setTargetTab(activeTab);
    setSkipHeader(false);
  }, [isOpen, activeTab]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const loadExisting = async () => {
      try {
        const keys = new Set<string>();
        if (targetTab === 'accounts') {
          const items = await dataService.getAccounts();
          items.forEach((a) =>
            keys.add(`${a.software.trim().toLowerCase()}::${a.username.trim().toLowerCase()}`)
          );
        } else if (targetTab === 'links') {
          const items = await dataService.getLinks();
          items.forEach((l) => {
            if (l.link?.trim()) keys.add(l.link.trim().toLowerCase());
            keys.add(l.hangMuc.trim().toLowerCase());
          });
        } else {
          const items = await dataService.getStores();
          items.forEach((s) => keys.add(s.storeCode.trim().toUpperCase()));
        }
        if (!cancelled) setExistingKeys(keys);
      } catch {
        // Ignore transient read error
      }
    };
    void loadExisting();
    return () => {
      cancelled = true;
    };
  }, [isOpen, targetTab]);

  const meta = TAB_META[targetTab];

  const handleTextChange = useCallback(
    (value: string) => {
      setRawText(value);
      const firstLine = value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (firstLine) {
        const firstCols = splitLineColumns(firstLine);
        setSkipHeader(looksLikeHeaderRow(firstCols, meta.headerKeywords));
      } else {
        setSkipHeader(false);
      }
    },
    [meta.headerKeywords]
  );


  const handleScanImageFile = useCallback(
    async (file: File) => {
      if (!file || scanningImage) return;
      if (!file.type.startsWith('image/')) {
        toast.error('Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP...).');
        return;
      }
      setScanningImage(true);
      const toastId = toast.loading('Đang nhận diện chữ từ ảnh...');
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'));
          reader.readAsDataURL(file);
        });
        const res = await recognizeImageLiveText(`qp-${Date.now()}`, dataUrl);
        const extracted = (
          res.lines.length > 0 ? extractTabularTextFromLines(res.lines) : res.fullText
        ).trim();
        if (!extracted) {
          toast.error('Không tìm thấy chữ rõ nét trên ảnh này.', { id: toastId });
          return;
        }
        const combined = rawText.trim() ? `${rawText.trim()}\n${extracted}` : extracted;
        handleTextChange(combined);
        toast.success(
          `Đã trích xuất ${res.lines.length || extracted.split('\n').length} dòng từ ảnh!`,
          { id: toastId }
        );
      } catch (err) {
        console.error('QuickPaste OCR error:', err);
        toast.error('Không thể quét chữ từ ảnh lúc này.', { id: toastId });
      } finally {
        setScanningImage(false);
        if (imageInputRef.current) imageInputRef.current.value = '';
      }
    },
    [scanningImage, rawText, handleTextChange]
  );

  const handleTextareaPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleScanImageFile(file);
            return;
          }
        }
      }
    },
    [handleScanImageFile]
  );

  const handlePasteFromClipboard = useCallback(async () => {
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        toast('Clipboard hiện đang trống.', { icon: 'ℹ️', id: 'qp-clip' });
        return;
      }
      handleTextChange(clipText);
      toast.success('Đã dán nội dung từ Clipboard!', { id: 'qp-clip' });
    } catch {
      toast.error('Trình duyệt chặn đọc Clipboard tự động. Hãy bấm Ctrl+V vào ô bên dưới.', {
        id: 'qp-clip',
      });
    }
  }, [handleTextChange]);

  const parsedRows = useMemo<ParsedRow[]>(() => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const effective = skipHeader ? lines.slice(1) : lines;
    const seenInBatch = new Set<string>();

    return effective.map((line) => {
      const cols = splitLineColumns(line);
      const valid = cols.length >= meta.minCols && Boolean(cols[0]) && Boolean(cols[1]);
      let isDuplicate = false;

      if (valid) {
        let key = '';
        if (targetTab === 'accounts') {
          key = `${cols[0].trim().toLowerCase()}::${cols[1].trim().toLowerCase()}`;
        } else if (targetTab === 'links') {
          const urlKey = cols[1].trim().toLowerCase();
          const nameKey = cols[0].trim().toLowerCase();
          isDuplicate = existingKeys.has(urlKey) || existingKeys.has(nameKey) || seenInBatch.has(urlKey);
          seenInBatch.add(urlKey);
        } else {
          key = cols[0].trim().toUpperCase();
        }
        if (key) {
          isDuplicate = existingKeys.has(key) || seenInBatch.has(key);
          seenInBatch.add(key);
        }
      }

      return { cols, valid, isDuplicate };
    });
  }, [rawText, skipHeader, meta.minCols, targetTab, existingKeys]);

  const importableRows = useMemo(
    () => parsedRows.filter((r) => r.valid && (!skipDuplicates || !r.isDuplicate)),
    [parsedRows, skipDuplicates]
  );
  const duplicateCount = useMemo(
    () => parsedRows.filter((r) => r.valid && r.isDuplicate).length,
    [parsedRows]
  );
  const invalidCount = useMemo(
    () => parsedRows.filter((r) => !r.valid).length,
    [parsedRows]
  );

  const handleImport = async () => {
    if (importableRows.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      let created = 0;
      for (const row of importableRows) {
        const c = row.cols;
        if (targetTab === 'accounts') {
          await dataService.createAccount({
            software: c[0],
            username: c[1],
            password: c[2] || '',
            link: c[3] ? sanitizeUrl(c[3]) : '',
            note: c[4] || '',
          });
          created += 1;
        } else if (targetTab === 'links') {
          await dataService.createLink({
            hangMuc: c[0],
            link: c[1] ? sanitizeUrl(c[1]) : '',
            category: c[2] || 'Chung',
            note: c[3] || '',
            favorite: false,
          });
          created += 1;
        } else {
          await dataService.createStore({
            storeCode: c[0].toUpperCase(),
            address: c[1],
            googleMaps: c[2] ? sanitizeUrl(c[2]) : '',
            type: c[3] || 'Standard',
          });
          created += 1;
        }
      }
      toast.success(`Đã thêm nhanh ${created} dòng vào ${meta.shortLabel}!`);
      setRawText('');
      await onImported();
      onClose();
    } catch (err) {
      console.error('QuickPaste import error:', err);
      toast.error('Có lỗi khi lưu dữ liệu dán nhanh. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  const tabOptions: { id: WorkspaceTabType; label: string; icon: React.ReactNode }[] = [
    { id: 'accounts', label: 'Tài khoản', icon: <SFShieldFill size={12.5} /> },
    { id: 'links', label: 'Links', icon: <SFLink size={12.5} /> },
    { id: 'stores', label: 'Cửa hàng', icon: <SFStorefront size={12.5} /> },
  ];

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={onClose}
      zIndex={10050}
      ariaLabel={meta.title}
      closeOnEsc={!submitting}
      closeOnBackdropClick={!submitting}
      containerClassName="w-full max-w-2xl"
      contentClassName="w-full max-h-[90dvh] flex flex-col bg-white/95 dark:bg-[#1c1c24]/96 backdrop-blur-2xl rounded-[24px] border border-white/60 dark:border-white/12 shadow-[0_28px_80px_rgba(0,0,0,0.28)] overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-black/[0.06] dark:border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-[#0071e3]/12 dark:bg-[#2997ff]/18 text-[#0066cc] dark:text-[#2997ff] flex items-center justify-center shrink-0">
            <SFDocumentOnClipboard size={17} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white truncate">
              {meta.title}
            </h3>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              Dán nhiều dòng từ Excel/Zalo hoặc dán ảnh chụp (Ctrl+V) để quét tự động
            </p>
          </div>
        </div>
        <CloseButton onClick={onClose} size="md" title="Đóng (Esc)" />
      </div>

      {/* Body */}
      <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
        {/* Target Table Switcher (SegmentedNavigation with spring sliding pill) + Quick Actions */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <SegmentedNavigation
            items={tabOptions}
            activeId={targetTab}
            label="Chọn loại dữ liệu dán nhanh"
            onChange={(id) => setTargetTab(id as WorkspaceTabType)}
          />

          <div className="flex items-center gap-1.5 flex-wrap">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleScanImageFile(file);
              }}
            />
            <button
              type="button"
              disabled={scanningImage}
              onClick={() => imageInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-amber-500/12 dark:bg-amber-400/15 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer touch-manipulation disabled:opacity-50"
              title="Chọn ảnh hoặc bấm Ctrl+V ảnh vào ô bên dưới để quét chữ tự động"
            >
              {scanningImage ? (
                <SFArrowClockwise size={13} className="animate-spin" />
              ) : (
                <SFPhoto size={13} />
              )}
              <span>{scanningImage ? 'Đang quét...' : 'Quét từ ảnh'}</span>
            </button>

            <button
              type="button"
              onClick={handlePasteFromClipboard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-[#0071e3]/10 dark:bg-[#2997ff]/15 hover:bg-[#0071e3]/18 text-[#0066cc] dark:text-[#2997ff] active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer touch-manipulation"
            >
              <SFDocumentOnClipboard size={13} />
              <span>Dán Clipboard</span>
            </button>
          </div>
        </div>

        {/* Column Order Chips */}
        <div className="flex items-center gap-1.5 flex-wrap text-[11.5px]">
          <span className="text-[#6e6e73] dark:text-[#a1a1a6] font-medium">Thứ tự cột:</span>
          {meta.columns.map((col, idx) => (
            <span
              key={col}
              className="px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium"
            >
              {idx + 1}. {col}
            </span>
          ))}
        </div>

        {/* Options Row using AppleCheckbox */}
        <div className="flex items-center gap-4 flex-wrap">
          <AppleCheckbox
            size="sm"
            checked={skipHeader}
            onChange={setSkipHeader}
            label={<span className="text-[12px] font-medium">Bỏ qua dòng tiêu đề đầu tiên</span>}
          />
          <AppleCheckbox
            size="sm"
            checked={skipDuplicates}
            onChange={setSkipDuplicates}
            label={<span className="text-[12px] font-medium">Tự động bỏ qua dòng trùng lặp</span>}
          />
        </div>

        <textarea
          value={rawText}
          onChange={(e) => handleTextChange(e.target.value)}
          onPaste={handleTextareaPaste}
          rows={5}
          placeholder={meta.placeholder}
          aria-label="Nội dung dán nhanh nhiều dòng"
          className="w-full rounded-2xl p-3.5 text-[12.5px] font-mono bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/12 text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 resize-y"
        />

        {/* Live Preview */}
        {parsedRows.length > 0 && (
          <div className="space-y-2 animate-fade-in">
            <div className="flex items-center justify-between gap-2 flex-wrap text-[12px]">
              <span className="font-semibold text-[#1d1d1f] dark:text-white">
                Sẽ thêm {importableRows.length}/{parsedRows.length} dòng
              </span>
              <div className="flex items-center gap-2 text-[11.5px]">
                {duplicateCount > 0 && skipDuplicates && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 font-medium">
                    {duplicateCount} trùng lặp (bỏ qua)
                  </span>
                )}
                {invalidCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 font-medium">
                    {invalidCount} thiếu cột bắt buộc
                  </span>
                )}
              </div>
            </div>
            <div className="max-h-44 overflow-auto rounded-2xl border border-black/[0.07] dark:border-white/10 bg-black/[0.015] dark:bg-white/[0.02]">
              <table className="w-full text-left text-[12px] border-collapse">
                <thead className="bg-black/[0.03] dark:bg-white/[0.05] text-[#6e6e73] dark:text-[#a1a1a6]">
                  <tr>
                    {meta.columns.slice(0, 4).map((col) => (
                      <th key={col} className="px-3 py-2 font-semibold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                  {parsedRows.slice(0, 12).map((row, idx) => (
                    <tr
                      key={idx}
                      className={
                        !row.valid
                          ? 'opacity-45 bg-rose-500/[0.06]'
                          : row.isDuplicate && skipDuplicates
                          ? 'opacity-50 bg-amber-500/[0.06] line-through'
                          : ''
                      }
                    >
                      {meta.columns.slice(0, 4).map((_, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-3 py-1.5 max-w-[180px] truncate text-[#1d1d1f] dark:text-[#f5f5f7]"
                        >
                          {row.cols[cIdx] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-black/[0.06] dark:border-white/10 bg-black/[0.015] dark:bg-white/[0.02]">
        <Button variant="liquiGlass" size="sm" onClick={onClose} disabled={submitting}>
          Hủy
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={handleImport}
          disabled={importableRows.length === 0 || submitting}
          icon={<SFCheckmarkCircleFill size={14} />}
        >
          {submitting ? 'Đang lưu...' : `Thêm ${importableRows.length} dòng`}
        </Button>
      </div>
    </AppleLiquidDialog>
  );
};
