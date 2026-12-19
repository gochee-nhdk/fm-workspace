import React, { useState, useEffect, useCallback } from 'react';
import {
  SFEnvelope,
  SFPaperplaneFill,
  SFCheckmarkCircleFill,
  SFEye,
  SFEyeSlash,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { reminderService } from '@/services/reminderService';
import { formatApiErrorMessage, sanitizeUserErrorMessage } from '@/lib/api';
import toast from 'react-hot-toast';

export const SmtpTab: React.FC = React.memo(() => {
  const [smtpStatus, setSmtpStatus] = useState<{
    configured: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpUser?: string | null;
    fullUser?: string | null;
    senderName?: string;
  }>({ configured: false });
  const [smtpEmail, setSmtpEmail] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpSenderName, setSmtpSenderName] = useState('Trợ Lý Thu Mua • Farmers Market');
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);
  const [testRecipient, setTestRecipient] = useState(() => reminderService.getPreferredEmail() || '');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [isDisconnectingSmtp, setIsDisconnectingSmtp] = useState(false);
  const [confirmDisconnectSmtpOpen, setConfirmDisconnectSmtpOpen] = useState(false);

  const loadSmtp = useCallback(async () => {
    try {
      const res = await reminderService.getSmtpStatus();
      setSmtpStatus(res);
      if (res.fullUser) setSmtpEmail(res.fullUser);
      if (res.senderName) setSmtpSenderName(res.senderName);
    } catch (err) {
      console.warn('[SmtpTab] Failed to load SMTP status:', err);
    }
  }, []);

  useEffect(() => {
    loadSmtp();
  }, [loadSmtp]);

  const handleSaveSmtp = async () => {
    const cleanEmail = smtpEmail.trim();
    const isSameConfiguredAccount =
      smtpStatus.configured &&
      Boolean(smtpStatus.fullUser) &&
      smtpStatus.fullUser!.trim().toLowerCase() === cleanEmail.toLowerCase();

    if (!cleanEmail || (!smtpPassword.trim() && !isSameConfiguredAccount)) {
      toast.error('Vui lòng nhập Email Gmail và Mật khẩu ứng dụng (App Password 16 ký tự)');
      return;
    }
    setIsSavingSmtp(true);
    try {
      const res = await reminderService.configureSmtp({
        user: cleanEmail,
        pass: smtpPassword.trim() || undefined,
        senderName: smtpSenderName.trim(),
      });
      if (res.success) {
        toast.success('🎉 Cấu hình SMTP thành công! Máy chủ đã sẵn sàng gửi email thực tế.');
        setSmtpPassword('');
        await loadSmtp();
      } else {
        toast.error(
          sanitizeUserErrorMessage(
            res.message,
            'Không thể xác thực cấu hình SMTP. Vui lòng kiểm tra lại kết nối mạng hoặc App Password.'
          ),
          { duration: 6500 }
        );
      }
    } catch (err) {
      toast.error(
        formatApiErrorMessage(
          err,
          'Không thể xác thực cấu hình SMTP. Vui lòng kiểm tra lại kết nối mạng hoặc App Password.'
        ),
        { duration: 6500 }
      );
    } finally {
      setIsSavingSmtp(false);
    }
  };

  const handleDisconnectSmtp = async () => {
    setIsDisconnectingSmtp(true);
    try {
      const res = await reminderService.disconnectSmtp();
      if (res.success) {
        toast.success('Đã gỡ bỏ tài khoản gửi email thành công!');
        setSmtpEmail('');
        setSmtpPassword('');
        await loadSmtp();
      } else {
        toast.error(res.message);
      }
    } finally {
      setIsDisconnectingSmtp(false);
      setConfirmDisconnectSmtpOpen(false);
    }
  };

  const handleTestSendFromSettings = async () => {
    const recipient = testRecipient.trim();
    if (!recipient) {
      toast.error('Vui lòng nhập email người nhận thử nghiệm');
      return;
    }
    reminderService.setPreferredEmail(recipient);
    setIsSendingTest(true);
    try {
      const res = await reminderService.sendAutomatedEmail({
        to: recipient,
        subject: '[Farmers Market] Kết nối gửi mail tự động đã sẵn sàng',
        noteTitle: 'Kết nối Gmail SMTP đã sẵn sàng',
        content:
          'Kính chào anh/chị,\nHệ thống gửi thư tự động của Trợ Lý Thu Mua • Farmers Market (FM Workspace) đã được kết nối và xác thực thành công.\nTừ thời điểm này, toàn bộ lịch nhắc ghi chú và các đầu việc thu mua quan trọng sẽ được gửi trực tiếp về hộp thư này đúng tiến độ.',
      });
      if (res.success) {
        toast.success(`✉️ Đã gửi email thực tế tới ${recipient}! Hãy kiểm tra hộp thư đến (hoặc thư mục Spam).`, { duration: 6500 });
      } else {
        toast.error(
          sanitizeUserErrorMessage(
            res.message,
            'Gửi email thử thất bại. Vui lòng kiểm tra lại cấu hình SMTP hoặc thử lại sau vài giây.'
          ),
          { duration: 6500 }
        );
      }
    } catch (err) {
      toast.error(
        formatApiErrorMessage(
          err,
          'Gửi email thử thất bại. Vui lòng kiểm tra lại kết nối mạng hoặc cấu hình SMTP.'
        ),
        { duration: 6500 }
      );
    } finally {
      setIsSendingTest(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFEnvelope size={20} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Cấu hình gửi mail tự động (Gmail SMTP)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {smtpStatus.configured ? (
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>Đã kết nối: {smtpStatus.fullUser || smtpStatus.smtpUser}</span>
              </div>
            ) : (
              <div className="apple-badge-base apple-badge-warning">
                <span>⚠️ Chưa cấu hình</span>
              </div>
            )}
          </div>
        </div>

        <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
          Hệ thống sử dụng máy chủ SMTP của Google để gửi thông báo nhắc việc và email trực tiếp đến hòm thư của bạn. Thông tin cấu hình chỉ lưu cục bộ trên trình duyệt này — hãy bấm <strong>Gỡ tài khoản</strong> nếu sử dụng trên máy tính dùng chung.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Tài khoản Gmail gửi thư:
            </label>
            <input
              type="email"
              placeholder="vd: thumua.farmers@gmail.com"
              value={smtpEmail}
              onChange={(e) => setSmtpEmail(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-white/90 dark:bg-white/10 border border-black/12 dark:border-white/15 outline-none focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:ring-2 focus:ring-[#0088FF]/25 text-[#1d1d1f] dark:text-white transition-[border-color,box-shadow] duration-180 ease-spring"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Mật khẩu ứng dụng (Google App Password):
              </label>
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-[#0071e3] dark:text-[#2997ff] hover:underline"
              >
                Tạo App Password ↗
              </a>
            </div>
            <div className="relative flex items-center">
              <input
                type={showSmtpPassword ? 'text' : 'password'}
                placeholder={
                  smtpStatus.configured
                    ? 'Đã lưu (để trống để giữ nguyên)'
                    : '16 ký tự (vd: abcd efgh ijkl mnop)'
                }
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                className="w-full px-3.5 py-2 pr-10 rounded-xl text-[13px] bg-white/90 dark:bg-white/10 border border-black/12 dark:border-white/15 outline-none focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:ring-2 focus:ring-[#0088FF]/25 text-[#1d1d1f] dark:text-white font-mono tracking-wider transition-[border-color,box-shadow] duration-180 ease-spring"
              />
              <button
                type="button"
                onClick={() => setShowSmtpPassword(!showSmtpPassword)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer select-none active:scale-90"
                title={showSmtpPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label={showSmtpPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showSmtpPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
              </button>
            </div>
          </div>

          <div>
            <label className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Tên người gửi hiển thị:
            </label>
            <input
              type="text"
              placeholder="Trợ Lý Thu Mua • Farmers Market"
              value={smtpSenderName}
              onChange={(e) => setSmtpSenderName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-white/90 dark:bg-white/10 border border-black/12 dark:border-white/15 outline-none focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:ring-2 focus:ring-[#0088FF]/25 text-[#1d1d1f] dark:text-white transition-[border-color,box-shadow] duration-180 ease-spring"
            />
          </div>

          <div>
            <label className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block mb-1">
              Máy chủ &amp; Cổng SMTP:
            </label>
            <div className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10 text-[#76767b] dark:text-[#a1a1a6]">
              smtp.gmail.com : 465 / 587 (SSL / STARTTLS)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-2 flex-1 min-w-[260px] max-w-md">
            <input
              type="email"
              placeholder="Nhập email nhận thử (vd: nguoinhan@example.com)"
              value={testRecipient}
              onChange={(e) => setTestRecipient(e.target.value)}
              className="flex-1 px-3 py-1.5 rounded-xl text-[12px] bg-white/90 dark:bg-white/10 border border-black/12 dark:border-white/15 outline-none focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:ring-2 focus:ring-[#0088FF]/25 text-[#1d1d1f] dark:text-white transition-[border-color,box-shadow] duration-180 ease-spring"
            />
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={handleTestSendFromSettings}
              disabled={isSendingTest || !smtpStatus.configured}
              icon={<SFPaperplaneFill size={14} />}
              className="shrink-0 text-xs"
            >
              {isSendingTest ? 'Đang gửi…' : 'Gửi thử'}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {smtpStatus.configured && (
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => setConfirmDisconnectSmtpOpen(true)}
                disabled={isDisconnectingSmtp}
                className="text-red-600 dark:text-red-400 hover:bg-red-500/10 border-red-500/20 text-xs font-medium"
              >
                {isDisconnectingSmtp ? 'Đang gỡ…' : 'Gỡ tài khoản'}
              </Button>
            )}

            <Button
              type="button"
              variant="glassProminent"
              size="sm"
              onClick={handleSaveSmtp}
              disabled={isSavingSmtp}
              className="font-medium shrink-0"
            >
              {isSavingSmtp ? 'Đang kiểm tra…' : smtpStatus.configured ? 'Cập nhật' : 'Lưu & Kiểm tra'}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDeleteDialog
        isOpen={confirmDisconnectSmtpOpen}
        title="Gỡ tài khoản gửi thư?"
        message="Bạn sẽ cần cài đặt lại tài khoản Gmail và mật khẩu ứng dụng (App Password) mới để tiếp tục gửi email nhắc nhở tự động."
        itemLabel={smtpStatus.fullUser || smtpStatus.smtpUser || smtpEmail}
        confirmText="Gỡ tài khoản"
        cancelText="Hủy"
        onConfirm={handleDisconnectSmtp}
        onCancel={() => setConfirmDisconnectSmtpOpen(false)}
        isLoading={isDisconnectingSmtp}
      />
    </div>
  );
});
