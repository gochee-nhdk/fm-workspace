import React, { useState, useEffect, useMemo } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AccountItem } from '@/types/workspace';
import { SFEye, SFEyeSlash, SFLockFill, SFGlobe } from 'sf-symbols-lib';
import toast from 'react-hot-toast';

interface AccountDrawerFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Omit<AccountItem, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  initialData?: AccountItem | null;
}

export const AccountDrawerForm: React.FC<AccountDrawerFormProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
}) => {
  const [software, setSoftware] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [stt, setStt] = useState<number | ''>('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ software?: string; username?: string }>({});

  useEffect(() => {
    if (initialData) {
      setSoftware(initialData.software || '');
      setUsername(initialData.username || '');
      setPassword(initialData.password || '');
      setLink(initialData.link || '');
      setNote(initialData.note || '');
      setStt(initialData.stt ?? '');
    } else {
      setSoftware('');
      setUsername('');
      setPassword('');
      setLink('');
      setNote('');
      setStt('');
    }
    setShowPassword(false);
    setErrors({});
  }, [initialData, isOpen]);

  const validate = () => {
    const errs: { software?: string; username?: string } = {};
    if (!software.trim()) {
      errs.software = 'Vui lòng nhập tên phần mềm / dịch vụ';
    }
    if (!username.trim()) {
      errs.username = 'Vui lòng nhập tên đăng nhập hoặc email';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const formatUrl = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  };

  const isDirty = useMemo(() => {
    const initSoftware = initialData?.software || '';
    const initUsername = initialData?.username || '';
    const initPassword = initialData?.password || '';
    const initLink = initialData?.link || '';
    const initNote = initialData?.note || '';
    const initStt = initialData?.stt ?? '';
    return (
      software !== initSoftware ||
      username !== initUsername ||
      password !== initPassword ||
      link !== initLink ||
      note !== initNote ||
      stt !== initStt
    );
  }, [initialData, software, username, password, link, note, stt]);

  const handleClose = () => {
    if (saving) return;
    if (isDirty && !window.confirm('Bạn có thay đổi chưa lưu. Bạn có chắc muốn đóng mà không lưu?')) {
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!validate()) return;

    try {
      setSaving(true);
      await onSave({
        software: software.trim(),
        username: username.trim(),
        password: password.trim(),
        link: formatUrl(link),
        note: note.trim(),
        stt: stt !== '' ? Number(stt) : null,
      });
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu tài khoản');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={handleClose}
      title={initialData ? 'Chỉnh sửa tài khoản' : 'Thêm tài khoản mới'}
      description="Lưu trữ thông tin đăng nhập các phần mềm nội bộ và dịch vụ"
      width="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="account-software" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Phần mềm / Hệ thống <span className="text-[#FF383C] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="account-software"
            placeholder="vd: SAP, POS, DMS, Bravo, Gmail, Nội bộ..."
            value={software}
            onChange={(e) => {
              setSoftware(e.target.value);
              if (errors.software) setErrors((prev) => ({ ...prev, software: undefined }));
            }}
            error={errors.software}
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="account-username" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Tên đăng nhập / Email / ID <span className="text-[#FF383C] font-bold ml-0.5">*</span>
          </label>
          <Input
            id="account-username"
            placeholder="user@farmersmarket.vn hoặc username"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (errors.username) setErrors((prev) => ({ ...prev, username: undefined }));
            }}
            error={errors.username}
          />
        </div>

        <div>
          <label htmlFor="account-password" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Mật khẩu
          </label>
          <div className="group relative flex items-center rounded-xl shadow-2xs">
            <input
              id="account-password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Nhập mật khẩu..."
              className="w-full text-[13px] rounded-xl border border-black/10 dark:border-white/12 bg-white/85 dark:bg-[#1c1c22]/85 pl-9 pr-10 py-2.5 text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] dark:placeholder:text-[#a1a1a6] hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/35 dark:focus:ring-[#0091FF]/45 focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:shadow-[0_0_14px_rgba(0,136,255,0.25)] dark:focus:shadow-[0_0_18px_rgba(0,145,255,0.32)] font-mono transition-colors duration-200 ease-spring"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <SFLockFill size={16} className="text-[#86868b] dark:text-[#a1a1a6] group-focus-within:text-[#0088FF] dark:group-focus-within:text-[#0091FF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200" />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[#86868b] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer"
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="account-login-url" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Đường dẫn đăng nhập (URL)
          </label>
          <Input
            id="account-login-url"
            placeholder="https://... hoặc tên miền (vd: app.example.com)"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onBlur={() => {
              if (link.trim()) setLink(formatUrl(link));
            }}
            leftIcon={<SFGlobe size={16} />}
          />
        </div>

        <div>
          <label htmlFor="account-order" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Thứ tự (STT)
          </label>
          <Input
            id="account-order"
            type="number"
            placeholder="Tự động"
            value={stt}
            onChange={(e) => setStt(e.target.value === '' ? '' : Number(e.target.value))}
          />
        </div>

        <div>
          <label htmlFor="account-note" className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
            Ghi chú
          </label>
          <textarea
            id="account-note"
            rows={2}
            className="w-full text-[13px] rounded-xl border border-black/10 dark:border-white/12 bg-white/85 dark:bg-[#1c1c22]/85 p-3 text-[#1d1d1f] dark:text-white hover:border-black/20 dark:hover:border-white/25 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/35 dark:focus:ring-[#0091FF]/45 focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:shadow-[0_0_14px_rgba(0,136,255,0.25)] dark:focus:shadow-[0_0_18px_rgba(0,145,255,0.32)] resize-none transition-colors duration-200 ease-spring placeholder:text-[#86868b] dark:placeholder:text-[#a1a1a6] shadow-2xs"
            placeholder="Ghi chú phân quyền, tài khoản chung hay cá nhân..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="pt-4 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2.5">
          <Button type="button" variant="glass" size="sm" onClick={handleClose} disabled={saving}>
            Hủy
          </Button>
          <Button type="submit" variant="glassProminent" size="sm" loading={saving}>
            {initialData ? 'Lưu thay đổi' : 'Thêm tài khoản'}
          </Button>
        </div>
      </form>
    </Drawer>
  );
};
