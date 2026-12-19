import React, { useState, useEffect, useMemo } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LinkItem } from '@/types/workspace';
import { SFStar, SFStarFill, SFLink, SFExclamationmarkCircle } from 'sf-symbols-lib';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import toast from 'react-hot-toast';

interface LinkDrawerFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Omit<LinkItem, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  initialData?: LinkItem | null;
}

const DEFAULT_CATEGORIES = [
  'Hệ thống',
  'Báo cáo',
  'Vận hành',
  'Tra cứu',
  'Tài liệu',
  'Form mẫu',
  'Khác',
];

export const LinkDrawerForm: React.FC<LinkDrawerFormProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
}) => {
  const [hangMuc, setHangMuc] = useState('');
  const [link, setLink] = useState('');
  const [category, setCategory] = useState('Hệ thống');
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [note, setNote] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [stt, setStt] = useState<number | ''>('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ hangMuc?: string; link?: string }>({});

  const availableCategories = useMemo(() => {
    const list = [...DEFAULT_CATEGORIES];
    if (initialData?.category && !list.includes(initialData.category)) {
      list.splice(list.length - 1, 0, initialData.category);
    }
    return list;
  }, [initialData]);

  useEffect(() => {
    if (initialData) {
      setHangMuc(initialData.hangMuc || '');
      setLink(initialData.link || '');
      const initCat = initialData.category || 'Hệ thống';
      setCategory(initCat);
      const isCustom = !DEFAULT_CATEGORIES.includes(initCat);
      setIsCustomCategory(isCustom);
      setCustomCategory(isCustom ? initCat : '');
      setNote(initialData.note || '');
      setFavorite(!!initialData.favorite);
      setStt(initialData.stt ?? '');
    } else {
      setHangMuc('');
      setLink('');
      setCategory('Hệ thống');
      setIsCustomCategory(false);
      setCustomCategory('');
      setNote('');
      setFavorite(false);
      setStt('');
    }
    setErrors({});
  }, [initialData, isOpen]);

  const formatUrl = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  };

  const isDirty = useMemo(() => {
    const initHangMuc = initialData?.hangMuc || '';
    const initLink = initialData?.link || '';
    const initCategory = initialData?.category || 'Hệ thống';
    const initNote = initialData?.note || '';
    const initFavorite = !!initialData?.favorite;
    const initStt = initialData?.stt ?? '';
    return (
      hangMuc !== initHangMuc ||
      link !== initLink ||
      category !== initCategory ||
      note !== initNote ||
      favorite !== initFavorite ||
      stt !== initStt
    );
  }, [initialData, hangMuc, link, category, note, favorite, stt]);

  const handleClose = () => {
    if (saving) return;
    if (isDirty && !window.confirm('Bạn có thay đổi chưa lưu. Bạn có chắc muốn đóng mà không lưu?')) {
      return;
    }
    onClose();
  };

  const validate = () => {
    const errs: { hangMuc?: string; link?: string } = {};
    if (!hangMuc.trim()) {
      errs.hangMuc = 'Vui lòng nhập tên hạng mục / hệ thống';
    }
    const formattedUrl = formatUrl(link);
    if (formattedUrl) {
      try {
        const parsed = new URL(formattedUrl);
        if (!['http:', 'https:'].includes(parsed.protocol.toLowerCase()) || !parsed.hostname.includes('.')) {
          errs.link = 'Đường dẫn không hợp lệ. Vui lòng nhập định dạng tên miền (vd: domain.com hoặc https://domain.com)';
        }
      } catch (_) {
        errs.link = 'Đường dẫn không hợp lệ. Vui lòng kiểm tra lại';
      }
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!validate()) return;

    try {
      setSaving(true);
      const formattedLink = formatUrl(link);
      await onSave({
        hangMuc: hangMuc.trim(),
        link: formattedLink,
        category: category.trim() || 'Chung',
        note: note.trim(),
        favorite,
        stt: stt !== '' ? Number(stt) : null,
      });
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu liên kết');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={handleClose}
      title={initialData ? 'Chỉnh sửa liên kết' : 'Thêm liên kết làm việc'}
      description="Lưu trữ shortcut các hệ thống, tài liệu hoặc sheet làm việc thường dùng"
      width="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="link-name" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Tên hạng mục / Công cụ <span className="text-[#FF383C] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="link-name"
            placeholder="vd: SAP, POS Bán Hàng, Báo Date Thiên Lương..."
            value={hangMuc}
            onChange={(e) => {
              setHangMuc(e.target.value);
              if (errors.hangMuc) setErrors((prev) => ({ ...prev, hangMuc: undefined }));
            }}
            error={errors.hangMuc}
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="link-url" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Đường dẫn (URL)
          </label>
          <div className="relative">
            <Input
              id="link-url"
              placeholder="https://... hoặc tên miền (vd: google.com)"
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                if (errors.link) setErrors((prev) => ({ ...prev, link: undefined }));
              }}
              onBlur={() => {
                if (link.trim()) {
                  setLink(formatUrl(link));
                }
              }}
              error={errors.link}
              leftIcon={<SFLink size={16} />}
            />
          </div>
          {!link.trim() && (
            <p className="mt-1 text-[11px] text-[#FF8D28] dark:text-[#FF9230] flex items-center gap-1 font-medium">
              <SFExclamationmarkCircle size={14} className="inline shrink-0" /> Để trống sẽ hiển thị trạng thái "Chưa có URL"
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <div>
            <AppleListbox
              label="Phân nhóm"
              headerTitle="Phân loại danh mục"
              value={category}
              options={availableCategories}
              customOptionLabel="+ Nhập nhóm mới..."
              isCustomSelected={isCustomCategory}
              onSelectCustom={() => {
                setIsCustomCategory(true);
                setCategory(customCategory || '');
              }}
              onChange={(newVal) => {
                setIsCustomCategory(false);
                setCategory(newVal);
              }}
            />

            {isCustomCategory && (
              <div className="mt-2">
                <label htmlFor="link-custom-category" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
                  Tên nhóm mới
                </label>
                <input
                  id="link-custom-category"
                  type="text"
                  autoFocus
                  placeholder="Nhập tên phân nhóm mới..."
                  className="w-full text-[13px] rounded-xl border border-[#0088FF] dark:border-[#0091FF] bg-white/85 dark:bg-[#1c1c22]/85 px-3.5 py-2 text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] dark:placeholder:text-[#a1a1a6] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/35 dark:focus:ring-[#0091FF]/45 focus:shadow-[0_0_12px_rgba(0,136,255,0.25)] transition-colors duration-200 ease-spring font-medium shadow-2xs"
                  value={customCategory}
                  onChange={(e) => {
                    setCustomCategory(e.target.value);
                    setCategory(e.target.value);
                  }}
                />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="link-order" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
              Thứ tự (STT)
            </label>
            <Input
              id="link-order"
              type="number"
              placeholder="Tự động"
              value={stt}
              onChange={(e) => setStt(e.target.value === '' ? '' : Number(e.target.value))}
            />
          </div>
        </div>

        <div>
          <label htmlFor="link-note" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Ghi chú / Hướng dẫn
          </label>
          <textarea
            id="link-note"
            rows={3}
            className="w-full text-[13px] rounded-xl border border-black/10 dark:border-white/12 bg-white/85 dark:bg-[#1c1c22]/85 p-3 text-[#1d1d1f] dark:text-white hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/35 dark:focus:ring-[#0091FF]/45 focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:shadow-[0_0_14px_rgba(0,136,255,0.25)] dark:focus:shadow-[0_0_18px_rgba(0,145,255,0.32)] resize-none transition-colors duration-200 ease-spring placeholder:text-[#86868b] dark:placeholder:text-[#a1a1a6] shadow-2xs"
            placeholder="Ghi chú về cách dùng, chu kỳ báo cáo, hoặc người phụ trách..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="pt-2">
          <div className="p-3.5 rounded-2xl border border-black/10 dark:border-white/12 bg-white/60 dark:bg-white/[0.04] hover:bg-white/80 dark:hover:bg-white/[0.08] transition-colors duration-180 ease-spring shadow-2xs">
            <AppleCheckbox
              checked={favorite}
              onChange={setFavorite}
              label={
                <div className="flex items-center gap-2">
                  {favorite ? (
                    <SFStarFill size={16} className="text-amber-500" />
                  ) : (
                    <SFStar size={16} className="text-[#86868b]" />
                  )}
                  <span className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-white">
                    Đánh dấu liên kết yêu thích (Ghim lên đầu danh sách)
                  </span>
                </div>
              }
              title="Ghim liên kết này lên đầu danh sách"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2.5">
          <Button type="button" variant="glass" size="sm" onClick={handleClose} disabled={saving}>
            Hủy
          </Button>
          <Button type="submit" variant="glassProminent" size="sm" loading={saving}>
            {initialData ? 'Lưu thay đổi' : 'Thêm liên kết'}
          </Button>
        </div>
      </form>
    </Drawer>
  );
};
