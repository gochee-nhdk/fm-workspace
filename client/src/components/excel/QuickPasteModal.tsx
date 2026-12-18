import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { SFDocumentOnClipboard, SFCheckmarkCircleFill } from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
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
}

const TAB_META: Record<
  WorkspaceTabType,
  { title: string; columns: string[]; placeholder: string; minCols: number }
> = {
  accounts: {
    title: 'Dán nhanh Tài khoản',
    columns: ['Phần mềm', 'Tên đăng nhập', 'Mật khẩu', 'Link', 'Ghi chú'],
    placeholder: 'SAP Business One\tkhanh.nguyen\tMatKhau123\thttps://sap.farmersmarket.vn\tTài khoản thu mua',
    minCols: 2,
  },
  links: {
    title: 'Dán nhanh Links',
    columns: ['Hạng mục', 'Đường dẫn (URL)', 'Danh mục', 'Ghi chú'],
    placeholder: 'Báo cáo tồn kho tuần\thttps://docs.google.com/...\tBáo cáo\tCập nhật thứ 2',
    minCols: 2,
  },
  stores: {
    title: 'Dán nhanh Cửa hàng',
    columns: ['Mã CH', 'Địa chỉ', 'Link Maps', 'Loại'],
    placeholder: 'FM01\t496 Nguyễn Thị Minh Khai, Q.3, TP.HCM\thttps://maps.google.com/...\tStandard',
    minCols: 2,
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

export const QuickPasteModal: React.FC<QuickPasteModalProps> = ({
  isOpen,
  activeTab,
  onClose,
  onImported,
}) => {
  const [rawText, setRawText] = useState('');
  const [skipHeader, setSkipHeader] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const meta = TAB_META[activeTab];

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  const parsedRows = useMemo<ParsedRow[]>(() => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const effective = skipHeader ? lines.slice(1) : lines;
    return effective.map((line) => {
      const cols = splitLineColumns(line);
      const valid = cols.length >= meta.minCols && Boolean(cols[0]) && Boolean(cols[1]);
      return { cols, valid };
    });
  }, [rawText, skipHeader, meta.minCols]);

  const validRows = useMemo(() => parsedRows.filter((r) => r.valid), [parsedRows]);

  if (!isOpen) return null;

  const handleImport = async () => {
    if (validRows.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      let created = 0;
      for (const row of validRows) {
        const c = row.cols;
        if (activeTab === 'accounts') {
          await dataService.createAccount({
            software: c[0],
            username: c[1],
            password: c[2] || '',
            link: c[3] ? sanitizeUrl(c[3]) : '',
            note: c[4] || '',
          });
          created += 1;
        } else if (activeTab === 'links') {
          await dataService.createLink({
            hangMuc: c[0],
            link: sanitizeUrl(c[1]) || c[1],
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
      toast.success(`Đã thêm nhanh ${created} dòng thành công!`);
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

  return createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center p-3 sm:p-4 bg-black/45 dark:bg-black/70 backdrop-blur-md animate-fade-in"
      onClick={() => !submitting && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta.title}
        onClick={(e) => e.stopPropagation()}
        className="apple-modal-panel-enter w-full max-w-2xl max-h-[90dvh] flex flex-col bg-white/95 dark:bg-[#1c1c24]/96 backdrop-blur-2xl rounded-[24px] border border-white/60 dark:border-white/12 shadow-[0_28px_80px_rgba(0,0,0,0.28)] overflow-hidden"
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
                Copy trực tiếp các dòng từ Excel, Google Sheets hoặc Zalo rồi dán vào bên dưới
              </p>
            </div>
          </div>
          <CloseButton onClick={onClose} size="md" title="Đóng (Esc)" />
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="flex items-center justify-between flex-wrap gap-2">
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
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={skipHeader}
                onChange={(e) => setSkipHeader(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-[#0071e3] border-black/20 dark:border-white/20"
              />
              <span>Bỏ qua dòng tiêu đề đầu tiên</span>
            </label>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={5}
            placeholder={meta.placeholder}
            aria-label="Nội dung dán nhanh nhiều dòng"
            className="w-full rounded-2xl p-3.5 text-[12.5px] font-mono bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/12 text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 resize-y"
          />

          {/* Live Preview */}
          {parsedRows.length > 0 && (
            <div className="space-y-2 animate-fade-in">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#1d1d1f] dark:text-white">
                  Xem trước ({validRows.length}/{parsedRows.length} dòng hợp lệ)
                </span>
                {parsedRows.length - validRows.length > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {parsedRows.length - validRows.length} dòng thiếu cột bắt buộc sẽ bị bỏ qua
                  </span>
                )}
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
                        className={row.valid ? '' : 'opacity-45 bg-rose-500/[0.06]'}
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
            disabled={validRows.length === 0 || submitting}
            icon={<SFCheckmarkCircleFill size={14} />}
          >
            {submitting ? 'Đang lưu...' : `Thêm ${validRows.length} dòng`}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};
