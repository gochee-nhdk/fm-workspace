import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  SupplierItem,
  ProcurementIssueItem,
  IssueCategory,
  IssueStatus,
} from '@/types/workspace';
import {
  procurementService,
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_LABELS,
} from '@/services/procurementService';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { sanitizeUrl } from '@/lib/utils';
import toast from 'react-hot-toast';
import {
  SFPlus,
  SFSquareOnSquare,
  SFCheckmark,
  SFStarFill,
  SFStar,
  SFArrowUpRightSquare,
  SFTrash,
  SFPencil,
  SFClock,
} from 'sf-symbols-lib';

export function useProcurementData() {
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [issues, setIssues] = useState<ProcurementIssueItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadProcurement = useCallback(async () => {
    try {
      const [s, i] = await Promise.all([
        procurementService.getSuppliers(),
        procurementService.getIssues(),
      ]);
      setSuppliers(s);
      setIssues(i);
    } catch (err) {
      console.warn('Không thể tải dữ liệu NCC/Sự vụ:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    procurementService.initSidekickBridge();
    void loadProcurement();
    const onRefresh = () => void loadProcurement();
    window.addEventListener('fm:workspace-refresh', onRefresh);
    return () => window.removeEventListener('fm:workspace-refresh', onRefresh);
  }, [loadProcurement]);

  return { suppliers, issues, loading, reloadProcurement: loadProcurement };
}

function formatDueShort(iso?: string | null): { text: string; overdue: boolean } | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const overdue = dt.getTime() < Date.now();
  const text = dt.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return { text, overdue };
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

// ==================== SUPPLIER MODAL ====================
interface SupplierModalProps {
  open: boolean;
  initial: SupplierItem | null;
  onClose: () => void;
  onSaved: () => void;
}

export const SupplierFormModal: React.FC<SupplierModalProps> = ({ open, initial, onClose, onSaved }) => {
  const [vendorCode, setVendorCode] = useState('');
  const [name, setName] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [zaloUrl, setZaloUrl] = useState('');
  const [cutOffTime, setCutOffTime] = useState('');
  const [leadTimeDays, setLeadTimeDays] = useState('');
  const [moqRule, setMoqRule] = useState('');
  const [expiryReturnRule, setExpiryReturnRule] = useState('');
  const [snippetsText, setSnippetsText] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setVendorCode(initial?.vendorCode || '');
    setName(initial?.name || '');
    setAliasesText((initial?.aliases || []).join(', '));
    setContactName(initial?.contactName || '');
    setPhone(initial?.phone || '');
    setZaloUrl(initial?.zaloUrl || '');
    setCutOffTime(initial?.cutOffTime || '');
    setLeadTimeDays(initial?.leadTimeDays != null ? String(initial.leadTimeDays) : '');
    setMoqRule(initial?.moqRule || '');
    setExpiryReturnRule(initial?.expiryReturnRule || '');
    setSnippetsText((initial?.quickSnippets || []).join('\n'));
    setNote(initial?.note || '');
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Vui lòng nhập tên nhà cung cấp');
      return;
    }
    setSaving(true);
    try {
      const parsedLead = leadTimeDays.trim() ? Number(leadTimeDays.trim()) : null;
      await procurementService.saveSupplier({
        id: initial?.id,
        vendorCode,
        name,
        aliases: aliasesText.split(',').map((s) => s.trim()).filter(Boolean),
        contactName,
        phone,
        zaloUrl,
        cutOffTime,
        leadTimeDays: parsedLead !== null && Number.isFinite(parsedLead) ? parsedLead : null,
        moqRule,
        expiryReturnRule,
        quickSnippets: snippetsText.split('\n').map((s) => s.trim()).filter(Boolean),
        note,
      });
      toast.success(initial ? 'Đã cập nhật nhà cung cấp' : 'Đã thêm nhà cung cấp');
      onSaved();
      onClose();
    } catch {
      toast.error('Không thể lưu nhà cung cấp');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white/95 dark:bg-[#1c1c1e]/95 border border-black/10 dark:border-white/15 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
            {initial ? 'Sửa hồ sơ Nhà cung cấp' : 'Thêm Nhà cung cấp (Luật cứng)'}
          </h3>
          <CloseButton onClick={onClose} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Mã SAP</label>
              <input
                value={vendorCode}
                onChange={(e) => setVendorCode(e.target.value)}
                placeholder="VD: V00124"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none focus:border-[#0071e3]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Tên Nhà cung cấp *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Công ty TNHH Thực phẩm ABC"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none focus:border-[#0071e3]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">
              Tên nhóm Zalo / Từ khóa khớp tự động (phân tách bằng dấu phẩy)
            </label>
            <input
              value={aliasesText}
              onChange={(e) => setAliasesText(e.target.value)}
              placeholder="VD: FM - ABC Bakery, Chị Lan ABC"
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none focus:border-[#0071e3]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Người phụ trách</label>
              <input
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="VD: Anh Minh - Sale"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">SĐT</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09xx..."
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Link Zalo</label>
              <input
                value={zaloUrl}
                onChange={(e) => setZaloUrl(e.target.value)}
                placeholder="https://zalo.me/..."
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Giờ chốt PO</label>
              <input
                value={cutOffTime}
                onChange={(e) => setCutOffTime(e.target.value)}
                placeholder="VD: 15:00 T2-T6"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Lead-time (ngày)</label>
              <input
                type="number"
                min={0}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(e.target.value)}
                placeholder="VD: 2"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Luật MOQ / Làm tròn</label>
              <input
                value={moqRule}
                onChange={(e) => setMoqRule(e.target.value)}
                placeholder="VD: MOQ >= 3, thùng 12"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Quy định đổi trả / cận date</label>
            <input
              value={expiryReturnRule}
              onChange={(e) => setExpiryReturnRule(e.target.value)}
              placeholder="VD: Chỉ đổi trực tiếp tại CH nếu CH có lên PO; trả DC02 trước 30 ngày"
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">
              Mẫu câu Zalo riêng cho NCC này (mỗi dòng 1 mẫu)
            </label>
            <textarea
              rows={2}
              value={snippetsText}
              onChange={(e) => setSnippetsText(e.target.value)}
              placeholder="Mỗi dòng là 1 mẫu nhắn nhanh sẽ hiện trên Zalo Web Sidekick..."
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Ghi chú thêm</label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Lưu ý giao hàng, hóa đơn..."
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="liquiGlass" size="sm" onClick={onClose}>Hủy</Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? 'Đang lưu...' : 'Lưu hồ sơ'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ==================== ISSUE MODAL ====================
interface IssueModalProps {
  open: boolean;
  initial: ProcurementIssueItem | null;
  suppliers: SupplierItem[];
  onClose: () => void;
  onSaved: () => void;
}

export const IssueFormModal: React.FC<IssueModalProps> = ({ open, initial, suppliers, onClose, onSaved }) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<IssueCategory>('expiry_return');
  const [supplierId, setSupplierId] = useState('');
  const [storesText, setStoresText] = useState('');
  const [status, setStatus] = useState<IssueStatus>('open');
  const [priority, setPriority] = useState<'high' | 'normal'>('normal');
  const [dueAt, setDueAt] = useState('');
  const [recurrence, setRecurrence] = useState<'none' | 'weekly' | 'monthly'>('none');
  const [sourceSnippet, setSourceSnippet] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(initial?.title || '');
    setCategory(initial?.category || 'expiry_return');
    setSupplierId(initial?.supplierId || '');
    setStoresText((initial?.storeCodes || []).join(', '));
    setStatus(initial?.status || 'open');
    setPriority(initial?.priority || 'normal');
    setDueAt(toDatetimeLocalValue(initial?.dueAt));
    setRecurrence(initial?.recurrence || 'none');
    setSourceSnippet(initial?.sourceSnippet || '');
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Vui lòng nhập nội dung sự vụ');
      return;
    }
    const parsedDue = dueAt ? new Date(dueAt) : null;
    const safeDueIso = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue.toISOString() : null;
    setSaving(true);
    try {
      await procurementService.saveIssue({
        id: initial?.id,
        title,
        category,
        supplierId,
        storeCodes: storesText.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
        status,
        priority,
        dueAt: safeDueIso,
        recurrence,
        sourceSnippet,
      });
      toast.success(initial ? 'Đã cập nhật sự vụ' : 'Đã thêm sự vụ mới');
      onSaved();
      onClose();
    } catch {
      toast.error('Không thể lưu sự vụ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-white/95 dark:bg-[#1c1c1e]/95 border border-black/10 dark:border-white/15 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
            {initial ? 'Cập nhật sự vụ' : 'Ghim sự vụ / Lịch SLA mới'}
          </h3>
          <CloseButton onClick={onClose} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Tóm tắt sự vụ *</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Đổi 12 hộp sữa hạt cận date 15/01 tại FM03"
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none focus:border-[#0071e3]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Phân loại</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as IssueCategory)}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              >
                {(Object.keys(ISSUE_CATEGORY_LABELS) as IssueCategory[]).map((k) => (
                  <option key={k} value={k}>{ISSUE_CATEGORY_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Nhà cung cấp</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              >
                <option value="">-- Không gắn NCC --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.vendorCode ? `[${s.vendorCode}] ` : ''}{s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Cửa hàng / Kho</label>
              <input
                value={storesText}
                onChange={(e) => setStoresText(e.target.value)}
                placeholder="FM01, FM03, DC02"
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Trạng thái</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as IssueStatus)}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              >
                {(Object.keys(ISSUE_STATUS_LABELS) as IssueStatus[]).map((k) => (
                  <option key={k} value={k}>{ISSUE_STATUS_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Ưu tiên</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'high' | 'normal')}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              >
                <option value="normal">Bình thường</option>
                <option value="high">Gấp / Ưu tiên cao</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Hạn xử lý (bật nhắc lịch)</label>
              <input
                type="datetime-local"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Lặp định kỳ</label>
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as 'none' | 'weekly' | 'monthly')}
                className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
              >
                <option value="none">Không lặp</option>
                <option value="weekly">Hàng tuần (+7 ngày khi đóng)</option>
                <option value="monthly">Hàng tháng (+1 tháng khi đóng)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6] mb-1">Trích đoạn Zalo / Chi tiết ngắn</label>
            <textarea
              rows={2}
              maxLength={500}
              value={sourceSnippet}
              onChange={(e) => setSourceSnippet(e.target.value)}
              placeholder="Dán đoạn tin nhắn ngắn từ Zalo hoặc ghi chú xử lý..."
              className="w-full px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="liquiGlass" size="sm" onClick={onClose}>Hủy</Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? 'Đang lưu...' : 'Lưu sự vụ'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ==================== SUPPLIERS VIEW ====================
interface SuppliersViewProps {
  suppliers: SupplierItem[];
  issues: ProcurementIssueItem[];
  search: string;
  onEdit: (s: SupplierItem) => void;
  onAdd: () => void;
  onReload: () => void;
}

export const SuppliersView: React.FC<SuppliersViewProps> = ({
  suppliers,
  issues,
  search,
  onEdit,
  onAdd,
  onReload,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const openIssueCountBySupplier = useMemo(() => {
    const map = new Map<string, number>();
    for (const iss of issues) {
      if (iss.status !== 'resolved' && iss.supplierId) {
        map.set(iss.supplierId, (map.get(iss.supplierId) || 0) + 1);
      }
    }
    return map;
  }, [issues]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) =>
      [s.vendorCode, s.name, ...(s.aliases || []), s.contactName, s.phone, s.moqRule, s.expiryReturnRule]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [suppliers, search]);

  const handleCopyCode = async (s: SupplierItem) => {
    const text = s.vendorCode || s.phone || s.name;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(s.id);
      toast.success(`Đã sao chép: ${text}`, { id: `sup-copy-${s.id}` });
      setTimeout(() => setCopiedId((prev) => (prev === s.id ? null : prev)), 1500);
    } catch {
      toast.error('Không thể sao chép');
    }
  };

  const handleToggleFav = async (s: SupplierItem) => {
    await procurementService.saveSupplier({ ...s, favorite: !s.favorite });
    onReload();
  };

  const handleDelete = async (s: SupplierItem) => {
    if (!window.confirm(`Xóa hồ sơ nhà cung cấp "${s.name}"?`)) return;
    await procurementService.deleteSupplier(s.id);
    toast.success('Đã xóa nhà cung cấp');
    onReload();
  };

  if (filtered.length === 0) {
    return (
      <div className="rounded-3xl border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/[0.04] p-10 text-center space-y-3">
        <p className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
          {search ? 'Không tìm thấy nhà cung cấp khớp từ khóa.' : 'Chưa có hồ sơ Luật cứng Nhà cung cấp nào.'}
        </p>
        <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6]">
          Lưu mã SAP, giờ chốt PO, MOQ và quy định đổi date để tra cứu &lt;1 giây và đồng bộ sang Zalo Web Sidekick.
        </p>
        <Button variant="primary" size="sm" onClick={onAdd} icon={<SFPlus size={14} />}>
          Thêm Nhà cung cấp đầu tiên
        </Button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {filtered.map((s) => {
        const openCount = openIssueCountBySupplier.get(s.id) || 0;
        const safeZalo = s.zaloUrl ? sanitizeUrl(s.zaloUrl) : '';
        return (
          <div
            key={s.id}
            className="rounded-2xl border border-black/8 dark:border-white/10 bg-white/80 dark:bg-[#1c1c1e]/80 backdrop-blur-md p-4 shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between gap-3"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {s.vendorCode && (
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(s)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold bg-[#0071e3]/10 text-[#0066cc] dark:text-[#4da6ff] hover:bg-[#0071e3]/20 cursor-pointer"
                        title="Bấm để sao chép mã SAP"
                      >
                        {s.vendorCode}
                        {copiedId === s.id ? <SFCheckmark size={10} /> : <SFSquareOnSquare size={10} />}
                      </button>
                    )}
                    <h4 className="text-[14.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">{s.name}</h4>
                    {openCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400">
                        {openCount} sự vụ mở
                      </span>
                    )}
                  </div>
                  {(s.contactName || s.phone) && (
                    <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5">
                      {[s.contactName, s.phone].filter(Boolean).join(' • ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleFav(s)}
                    className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-amber-500 cursor-pointer"
                    title="Ghim ưu tiên"
                  >
                    {s.favorite ? <SFStarFill size={14} /> : <SFStar size={14} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEdit(s)}
                    className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] cursor-pointer"
                    title="Chỉnh sửa"
                  >
                    <SFPencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(s)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-500 cursor-pointer"
                    title="Xóa"
                  >
                    <SFTrash size={14} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px]">
                {s.cutOffTime && (
                  <div className="px-2.5 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04]">
                    <span className="text-[#86868b] block text-[10.5px]">Chốt PO / Lead-time</span>
                    <span className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">
                      {s.cutOffTime}{s.leadTimeDays != null ? ` (${s.leadTimeDays} ngày)` : ''}
                    </span>
                  </div>
                )}
                {s.moqRule && (
                  <div className="px-2.5 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04]">
                    <span className="text-[#86868b] block text-[10.5px]">MOQ / Quy cách</span>
                    <span className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">{s.moqRule}</span>
                  </div>
                )}
              </div>

              {s.expiryReturnRule && (
                <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/[0.08] border border-amber-500/15 text-[12px] text-amber-900 dark:text-amber-200">
                  <span className="font-semibold">Đổi date: </span>{s.expiryReturnRule}
                </div>
              )}

              {s.aliases.length > 0 && (
                <div className="flex items-center gap-1 flex-wrap">
                  {s.aliases.map((al) => (
                    <span key={al} className="px-2 py-0.5 rounded-md text-[10.5px] bg-black/[0.04] dark:bg-white/[0.06] text-[#6e6e73] dark:text-[#a1a1a6]">
                      Zalo: {al}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {safeZalo && (
              <div className="flex justify-end pt-1 border-t border-black/5 dark:border-white/5">
                <a
                  href={safeZalo}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0066cc] dark:text-[#4da6ff] hover:underline"
                >
                  Mở Zalo NCC <SFArrowUpRightSquare size={12} />
                </a>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

// ==================== ISSUES VIEW ====================
interface IssuesViewProps {
  issues: ProcurementIssueItem[];
  suppliers: SupplierItem[];
  search: string;
  onEdit: (i: ProcurementIssueItem) => void;
  onAdd: () => void;
  onReload: () => void;
}

export const IssuesView: React.FC<IssuesViewProps> = ({
  issues,
  suppliers,
  search,
  onEdit,
  onAdd,
  onReload,
}) => {
  const [statusFilter, setStatusFilter] = useState<'active' | IssueStatus>('active');

  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((iss) => {
      if (statusFilter === 'active' && iss.status === 'resolved') return false;
      if (statusFilter !== 'active' && iss.status !== statusFilter) return false;
      if (!q) return true;
      const sup = iss.supplierId ? supplierMap.get(iss.supplierId) : undefined;
      return [iss.title, iss.sourceSnippet, iss.zaloChatLabel, ...(iss.storeCodes || []), sup?.name, sup?.vendorCode]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [issues, statusFilter, search, supplierMap]);

  const handleQuickStatus = async (iss: ProcurementIssueItem, nextStatus: IssueStatus) => {
    await procurementService.saveIssue({ ...iss, status: nextStatus });
    if (nextStatus === 'resolved' && iss.recurrence && iss.recurrence !== 'none') {
      toast.success('Đã hoàn thành kỳ này và tự đẩy hạn sang kỳ tiếp theo!');
    } else {
      toast.success(`Đã chuyển trạng thái: ${ISSUE_STATUS_LABELS[nextStatus]}`);
    }
    onReload();
  };

  const handleDelete = async (iss: ProcurementIssueItem) => {
    if (!window.confirm(`Xóa sự vụ "${iss.title}"?`)) return;
    await procurementService.deleteIssue(iss.id);
    toast.success('Đã xóa sự vụ');
    onReload();
  };

  const activeCount = issues.filter((i) => i.status !== 'resolved').length;
  const resolvedCount = issues.length - activeCount;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        {([
          ['active', `Đang xử lý (${activeCount})`],
          ['open', 'Mới mở'],
          ['waiting_supplier', 'Chờ NCC'],
          ['waiting_store', 'Chờ cửa hàng'],
          ['resolved', `Đã đóng (${resolvedCount})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
              statusFilter === key
                ? 'bg-[#0071e3] text-white shadow-xs'
                : 'bg-black/[0.04] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6] hover:bg-black/[0.08]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/[0.04] p-10 text-center space-y-3">
          <p className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
            {statusFilter === 'active' ? 'Tuyệt vời — không có sự vụ nào đang treo!' : 'Không có sự vụ trong mục này.'}
          </p>
          <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6]">
            Ghim sự vụ cận date, hàng đứng số hoặc lịch SLA định kỳ từ đây hoặc trực tiếp từ Zalo Web Sidekick.
          </p>
          <Button variant="primary" size="sm" onClick={onAdd} icon={<SFPlus size={14} />}>
            Tạo sự vụ mới
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((iss) => {
            const sup = iss.supplierId ? supplierMap.get(iss.supplierId) : undefined;
            const due = formatDueShort(iss.dueAt);
            return (
              <div
                key={iss.id}
                className="rounded-2xl border border-black/8 dark:border-white/10 bg-white/80 dark:bg-[#1c1c1e]/80 backdrop-blur-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {iss.priority === 'high' && iss.status !== 'resolved' && (
                      <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400">
                        Gấp
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-blue-500/12 text-blue-700 dark:text-blue-300">
                      {ISSUE_CATEGORY_LABELS[iss.category]}
                    </span>
                    {sup && (
                      <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                        {sup.vendorCode ? `[${sup.vendorCode}] ` : ''}{sup.name}
                      </span>
                    )}
                    {iss.storeCodes.map((code) => (
                      <span key={code} className="px-1.5 py-0.5 rounded-md text-[10.5px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300">
                        {code}
                      </span>
                    ))}
                  </div>

                  <p className={`text-[14px] font-semibold ${iss.status === 'resolved' ? 'line-through text-[#86868b]' : 'text-[#1d1d1f] dark:text-[#f5f5f7]'}`}>
                    {iss.title}
                  </p>

                  {iss.sourceSnippet && (
                    <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2 italic">
                      “{iss.sourceSnippet}”{iss.zaloChatLabel ? ` — ${iss.zaloChatLabel}` : ''}
                    </p>
                  )}

                  {due && (
                    <div className={`inline-flex items-center gap-1 text-[11.5px] font-semibold ${due.overdue && iss.status !== 'resolved' ? 'text-rose-600 dark:text-rose-400' : 'text-[#6e6e73] dark:text-[#a1a1a6]'}`}>
                      <SFClock size={12} />
                      {due.overdue && iss.status !== 'resolved' ? 'Quá hạn: ' : 'Hạn: '}{due.text}
                      {iss.recurrence && iss.recurrence !== 'none' && (
                        <span className="ml-1 px-1.5 py-0.2 rounded bg-black/5 dark:bg-white/10 text-[10px]">
                          Lặp {iss.recurrence === 'weekly' ? 'tuần' : 'tháng'}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <select
                    value={iss.status}
                    onChange={(e) => void handleQuickStatus(iss, e.target.value as IssueStatus)}
                    className="px-2.5 py-1.5 rounded-xl text-[12px] font-semibold bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/10 outline-none cursor-pointer"
                  >
                    {(Object.keys(ISSUE_STATUS_LABELS) as IssueStatus[]).map((k) => (
                      <option key={k} value={k}>{ISSUE_STATUS_LABELS[k]}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onEdit(iss)}
                    className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] cursor-pointer"
                    title="Chỉnh sửa"
                  >
                    <SFPencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(iss)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-500 cursor-pointer"
                    title="Xóa"
                  >
                    <SFTrash size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
