import React, { useState, useRef, useEffect } from 'react';
import {
  SFCheckmarkCircleFill,
  SFArrowClockwise,
  SFShieldFill,
  SFClock,
  SFDesktopcomputer,
  SFLock,
  SFLockOpen,
  SFCheckmarkShieldFill,
  SFKey,
  SFBookmark,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { persistentStorage, StorageStatus } from '@/services/storage/persistentStorage';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { useSecurityStore } from '@/stores/security-store';
import toast from 'react-hot-toast';

interface ShieldTabProps {
  storageStatus: StorageStatus;
  lastAutoBackupTime: Date | null;
  isAutoSyncing: boolean;
  onRefreshSyncStatus: () => Promise<void>;
}

export const ShieldTab: React.FC<ShieldTabProps> = React.memo(
  ({
    storageStatus,
    lastAutoBackupTime,
    isAutoSyncing,
    onRefreshSyncStatus,
  }) => {
    const [isRequestingPersistence, setIsRequestingPersistence] = useState(false);
    const [showPersistenceGuideModal, setShowPersistenceGuideModal] = useState(false);

    const isLockEnabled = useSecurityStore((s) => s.isLockEnabled);
    const lockMode = useSecurityStore((s) => s.lockMode);
    const setPin = useSecurityStore((s) => s.setPin);
    const disableLock = useSecurityStore((s) => s.disableLock);
    const verifyPin = useSecurityStore((s) => s.verifyPin);
    const recoveryKeyHash = useSecurityStore((s) => s.recoveryKeyHash);
    const generateRecoveryKey = useSecurityStore((s) => s.generateRecoveryKey);
    const autoLockMinutes = useSecurityStore((s) => s.autoLockMinutes);
    const setAutoLockMinutes = useSecurityStore((s) => s.setAutoLockMinutes);
    const isPassphraseLock = lockMode === 'passphrase';
    const [setupMode, setSetupMode] = useState<'pin' | 'passphrase'>('pin');
    const [verifiedOldSecret, setVerifiedOldSecret] = useState<string | null>(null);
    const [isBusyLockOp, setIsBusyLockOp] = useState(false);
    const [pinInput, setPinInput] = useState('');
    const [pinConfirmInput, setPinConfirmInput] = useState('');
    const [pinMismatch, setPinMismatch] = useState(false);
    const [showPinSetupModal, setShowPinSetupModal] = useState(false);
    const [showPinRemoveModal, setShowPinRemoveModal] = useState(false);
    const [pinRemoveInput, setPinRemoveInput] = useState('');
    const [pinRemoveMismatch, setPinRemoveMismatch] = useState(false);
    const [verifyOldPinIntent, setVerifyOldPinIntent] = useState<'change-pin' | 'generate-recovery' | null>(null);
    const [oldPinInput, setOldPinInput] = useState('');
    const [oldPinMismatch, setOldPinMismatch] = useState(false);
    const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
    const pinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
      };
    }, []);

    const openPinSetupModal = () => {
      setSetupMode('pin');
      setVerifiedOldSecret(null);
      setPinInput('');
      setPinConfirmInput('');
      setPinMismatch(false);
      setShowPinSetupModal(true);
    };

    const openPinRemoveModal = () => {
      setPinRemoveInput('');
      setPinRemoveMismatch(false);
      setShowPinRemoveModal(true);
    };

    const handleRequestPersistentStorage = async () => {
      setIsRequestingPersistence(true);
      try {
        const res = await persistentStorage.requestPersistence();
        if (res.success) {
          toast.success(res.message, { duration: 6000 });
        } else if (res.reason === 'browser_denied') {
          setShowPersistenceGuideModal(true);
        } else {
          toast(res.message, { icon: 'ℹ️', duration: 6000 });
        }
        await onRefreshSyncStatus();
      } finally {
        setIsRequestingPersistence(false);
      }
    };

    return (
      <div className="page-glide-enter space-y-6">
        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4 border border-emerald-500/20 bg-emerald-500/[0.02]">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFDesktopcomputer size={18} className="text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Chế độ Local-First &amp; sao lưu tệp tin (.fmbackup)
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-success">
              <SFCheckmarkShieldFill size={14} className="shrink-0" />
              <span>100% cục bộ • Không tài khoản</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Toàn bộ dữ liệu (Liên kết, Tài khoản, Cửa hàng, Ghi chú, Việc cần làm và API Key) được lưu hoàn toàn cục bộ trong <strong className="text-[#1d1d1f] dark:text-white font-semibold">IndexedDB của trình duyệt</strong> — không gửi dữ liệu lên tài khoản đám mây. Bạn toàn quyền kiểm soát bằng cách <strong className="text-[#1d1d1f] dark:text-white font-semibold">Xuất / Nhập file <code>.fmbackup</code> hoặc Excel</strong> tại tab Sao lưu.
          </p>

          <div className="rounded-[16px] p-3.5 bg-white/70 dark:bg-black/30 border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between flex-wrap gap-2">
            <div className="text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7]">
              {isAutoSyncing
                ? 'Đang cập nhật snapshot an toàn cục bộ...'
                : lastAutoBackupTime
                ? `Cập nhật snapshot cục bộ gần nhất: ${lastAutoBackupTime.toLocaleTimeString('vi-VN')} (${lastAutoBackupTime.toLocaleDateString('vi-VN')})`
                : 'Bộ nhớ cục bộ IndexedDB đang hoạt động ổn định'}
            </div>
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFShieldFill size={18} className="text-[#34c759]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Quyền khóa lưu trữ bền vững (Persistent Storage API)
              </h3>
            </div>
            <div className={`apple-badge-base ${storageStatus.isPersisted ? 'apple-badge-success' : 'apple-badge-warning'}`}>
              {storageStatus.isPersisted ? <SFCheckmarkCircleFill size={12} /> : <SFClock size={12} />}
              <span>{storageStatus.isPersisted ? 'Đã kích hoạt bảo vệ' : 'Chưa bật bảo vệ'}</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Khi được kích hoạt, trình duyệt web (Chrome, Edge, Safari) cam kết không bao giờ tự ý dọn dẹp hoặc xóa dữ liệu của bạn ngay cả khi dung lượng ổ đĩa của máy tính bắt đầu đầy.
          </p>

          <div className="pt-2 flex items-center justify-between flex-wrap gap-3">
            <div className="text-[13px] text-[#555558] dark:text-[#a1a1a6]">
              Trạng thái hiện tại:{' '}
              <strong className={storageStatus.isPersisted ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                {storageStatus.isPersisted ? 'Bảo vệ kiên cố vĩnh viễn' : 'Chế độ lưu trữ thông thường'}
              </strong>
            </div>
            {!storageStatus.isPersisted && (
              <Button
                variant="glassProminent"
                size="sm"
                onClick={handleRequestPersistentStorage}
                disabled={isRequestingPersistence}
                icon={
                  isRequestingPersistence ? (
                    <SFArrowClockwise size={15} className="animate-spin text-white" />
                  ) : (
                    <SFShieldFill size={15} className="text-white" />
                  )
                }
                title="Yêu cầu trình duyệt cấp quyền khóa lưu trữ vĩnh viễn"
              >
                {isRequestingPersistence ? 'Đang bật…' : 'Bật bảo vệ'}
              </Button>
            )}
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFLock size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Khóa màn hình cục bộ (Screen Shield)
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <div className={`apple-badge-base ${isLockEnabled ? 'apple-badge-success' : 'apple-badge-neutral'}`}>
                {isLockEnabled ? <SFCheckmarkCircleFill size={12} /> : <SFLock size={12} />}
                <span>
                  {isLockEnabled
                    ? isPassphraseLock
                      ? 'Đã bật khóa Passphrase (AES-256)'
                      : 'Đã bật mã PIN bảo vệ (AES-256)'
                    : 'Chưa cài đặt khóa bảo vệ'}
                </span>
              </div>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Thiết lập <strong>mã PIN 6 số</strong> hoặc <strong>Passphrase (chữ &amp; số)</strong> để khóa màn hình và mã hóa mật mã kho bí mật cục bộ (API Key, SMTP, mật khẩu tài khoản). Khóa chính được bọc bằng <strong>AES-KW + PBKDF2-SHA256 (600.000 vòng)</strong> — không có mã mở khóa thì không thể giải mã dữ liệu ngay cả khi mở DevTools.
          </p>

          <div className="pt-2 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <span className="text-[12.5px] text-[#555558] dark:text-[#a1a1a6] shrink-0">Tự động khóa sau:</span>
              <AppleListbox
                compact
                headerTitle="Thời gian tự động khóa"
                headerCountLabel="MỨC"
                disabled={!isLockEnabled}
                value={String(autoLockMinutes)}
                onChange={(val) => setAutoLockMinutes(Number(val))}
                options={[
                  { value: '0', label: 'Không tự khóa' },
                  { value: '5', label: '5 phút không hoạt động' },
                  { value: '15', label: '15 phút không hoạt động' },
                  { value: '30', label: '30 phút không hoạt động' },
                ]}
                triggerClassName="py-1.5 px-3 text-[12.5px] min-w-[200px]"
              />
            </div>

            <div className="relative z-10 flex items-center gap-2.5">
              {isLockEnabled ? (
                <>
                  <Button
                    type="button"
                    variant="glass"
                    size="sm"
                    onClick={() => {
                      setOldPinInput('');
                      setOldPinMismatch(false);
                      setVerifyOldPinIntent('change-pin');
                    }}
                    icon={<SFKey size={14} className="text-[#0071e3] dark:text-[#2997ff]" />}
                  >
                    Đổi PIN
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={openPinRemoveModal}
                    icon={<SFLockOpen size={14} />}
                  >
                    Gỡ PIN
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="glassProminent"
                  size="sm"
                  onClick={openPinSetupModal}
                  icon={<SFKey size={15} />}
                >
                  Cài mã PIN
                </Button>
              )}
            </div>
          </div>

          {isLockEnabled && (
            <div className="pt-3 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between flex-wrap gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-white">
                    Mã khôi phục (Recovery Key)
                  </span>
                  <span
                    className={`apple-badge-base text-[11px] ${
                      recoveryKeyHash ? 'apple-badge-success' : 'apple-badge-warning'
                    }`}
                  >
                    {recoveryKeyHash ? 'Đã thiết lập' : 'Chưa tạo'}
                  </span>
                </div>
                <p className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6]">
                  Dùng để mở khóa an toàn khi quên mã PIN mà không phải xóa dữ liệu cục bộ.
                </p>
              </div>
              <Button
                variant="glass"
                size="sm"
                onClick={() => {
                  setOldPinInput('');
                  setOldPinMismatch(false);
                  setVerifyOldPinIntent('generate-recovery');
                }}
                icon={<SFShieldFill size={14} className="text-emerald-600 dark:text-emerald-400" />}
              >
                {recoveryKeyHash ? 'Tạo lại mã khôi phục' : 'Tạo mã khôi phục'}
              </Button>
            </div>
          )}
        </div>

        {/* Persistence Guidance Modal */}
        <AppleLiquidDialog
          isOpen={showPersistenceGuideModal}
          onClose={() => setShowPersistenceGuideModal(false)}
          zIndex={10020}
          title="Kích hoạt khóa lưu trữ vĩnh viễn"
          contentClassName="w-full max-w-lg p-6 rounded-[24px] bg-white/96 dark:bg-[#1e1e24]/96 border border-black/10 dark:border-white/12 shadow-2xl space-y-4"
        >
          <div className="flex items-center gap-3 text-[#1d1d1f] dark:text-white">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs">
              <SFBookmark size={20} />
            </div>
            <div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white">Kích hoạt khóa lưu trữ vĩnh viễn</h3>
              <p className="text-xs text-[#86868b] dark:text-[#a1a1a6]">Chính sách bảo mật trình duyệt Chrome / Edge / Safari</p>
            </div>
          </div>

          <p className="text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
            Trình duyệt yêu cầu website phải đạt một mức tin cậy tối thiểu trước khi tự động cấp quyền <strong>Lưu Trữ Kiên Cố (Persistent Storage)</strong> để tránh các trang web lạ lạm dụng ổ cứng:
          </p>

          <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/5 space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">1</span>
              <p className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal">
                <strong>Đánh dấu trang (Bookmark):</strong> Nhấn phím <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-black/30 border border-black/10 font-mono text-[11px] font-bold">Ctrl + D</kbd> (hoặc <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-black/30 border border-black/10 font-mono text-[11px] font-bold">⌘ + D</kbd> trên Mac) để lưu địa chỉ web này vào thanh dấu trang. Đây là cách nhanh nhất để Chrome &amp; Edge duyệt quyền lưu vĩnh viễn 100%.
              </p>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">2</span>
              <p className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal">
                <strong>Không dùng chế độ Ẩn danh:</strong> Trình duyệt sẽ luôn cấm lưu trữ vĩnh viễn trong cửa sổ Incognito / Private Browsing.
              </p>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#0071e3] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">3</span>
              <p className="text-[12.5px] text-[#1d1d1f] dark:text-white leading-normal">
                <strong>Cấp quyền Thông báo:</strong> Khi bạn cho phép nhận thông báo, trình duyệt Chrome &amp; Edge sẽ tự động nâng cấp quyền lưu trữ thành <strong>Vĩnh viễn</strong> ngay lập tức.
              </p>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#34c759] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">✓</span>
              <p className="text-[12.5px] text-emerald-600 dark:text-emerald-400 leading-normal">
                <strong>Gợi ý an toàn:</strong> Bạn nên xuất tệp sao lưu <code>.fmbackup</code> định kỳ ở tab Sao lưu để lưu dự phòng trên máy tính hoặc USB.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="glass" size="sm" onClick={() => setShowPersistenceGuideModal(false)} className="rounded-full px-4 text-xs">
              Đóng
            </Button>
            <Button
              variant="glassProminent"
              size="sm"
              onClick={async () => {
                setShowPersistenceGuideModal(false);
                if (typeof Notification !== 'undefined') {
                  try {
                    await Notification.requestPermission();
                  } catch (err) {
                    console.warn('[ShieldTab] Notification permission error:', err);
                  }
                }
                await handleRequestPersistentStorage();
              }}
            >
              Cấp quyền &amp; Bật
            </Button>
          </div>
        </AppleLiquidDialog>

        {/* PIN / Passphrase Setup Modal */}
        <AppleLiquidDialog
          isOpen={showPinSetupModal}
          onClose={() => {
            setShowPinSetupModal(false);
            setVerifiedOldSecret(null);
            setPinInput('');
            setPinConfirmInput('');
            setPinMismatch(false);
          }}
          zIndex={10020}
          title="Cài đặt khóa bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[360px] bg-white/96 dark:bg-[#1c1c24]/96 rounded-[24px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default ${
            pinMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (setupMode === 'pin') {
                const input = document.getElementById('settings-apple-pin-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs mx-auto mb-2">
                <SFKey size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                {isLockEnabled ? 'Đổi khóa bảo vệ' : 'Cài khóa bảo vệ kho dữ liệu'}
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {setupMode === 'passphrase'
                  ? pinMismatch
                    ? 'Mật khẩu xác nhận không khớp!'
                    : 'Đặt mật khẩu chữ & số (tối thiểu 8 ký tự — chống dò offline mạnh nhất)'
                  : pinInput.length < 6
                  ? 'Nhập mã PIN 6 số mới'
                  : pinMismatch
                  ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                  : 'Nhập lại mã PIN để xác nhận'}
              </p>
            </div>

            {/* Mode Switcher: PIN 6 số vs Passphrase */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06]"
            >
              <button
                type="button"
                onClick={() => {
                  setSetupMode('pin');
                  setPinInput('');
                  setPinConfirmInput('');
                  setPinMismatch(false);
                }}
                className={`py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                  setupMode === 'pin'
                    ? 'bg-white dark:bg-[#2c2c34] text-[#1d1d1f] dark:text-white shadow-xs'
                    : 'text-[#86868b] dark:text-[#a1a1a6]'
                }`}
              >
                Mã PIN 6 số
              </button>
              <button
                type="button"
                onClick={() => {
                  setSetupMode('passphrase');
                  setPinInput('');
                  setPinConfirmInput('');
                  setPinMismatch(false);
                }}
                className={`py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                  setupMode === 'passphrase'
                    ? 'bg-white dark:bg-[#2c2c34] text-[#1d1d1f] dark:text-white shadow-xs'
                    : 'text-[#86868b] dark:text-[#a1a1a6]'
                }`}
              >
                Passphrase mạnh
              </button>
            </div>

            {setupMode === 'passphrase' ? (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (isBusyLockOp) return;
                  if (pinInput.length < 8) {
                    toast.error('Passphrase phải có tối thiểu 8 ký tự.');
                    return;
                  }
                  if (pinInput !== pinConfirmInput) {
                    setPinMismatch(true);
                    toast.error('Mật khẩu xác nhận không khớp!');
                    return;
                  }
                  setIsBusyLockOp(true);
                  try {
                    await setPin(pinInput, 'passphrase', verifiedOldSecret || undefined);
                    setShowPinSetupModal(false);
                    setVerifiedOldSecret(null);
                    setPinInput('');
                    setPinConfirmInput('');
                    setPinMismatch(false);
                    toast.success('🛡️ Đã mã hóa kho dữ liệu bằng Passphrase thành công!');
                  } catch (err: any) {
                    toast.error(err?.message || 'Không thể thiết lập Passphrase.');
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-2.5 text-left"
              >
                <input
                  type="password"
                  autoFocus
                  value={pinInput}
                  onChange={(e) => {
                    setPinInput(e.target.value);
                    setPinMismatch(false);
                  }}
                  placeholder="Nhập Passphrase mới (≥ 8 ký tự)"
                  className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0071e3]/40"
                />
                <input
                  type="password"
                  value={pinConfirmInput}
                  onChange={(e) => {
                    setPinConfirmInput(e.target.value);
                    setPinMismatch(false);
                  }}
                  placeholder="Nhập lại Passphrase để xác nhận"
                  className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0071e3]/40"
                />
                <button
                  type="submit"
                  disabled={isBusyLockOp || pinInput.length < 8 || !pinConfirmInput}
                  className="w-full py-2 rounded-xl text-[12.5px] font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isBusyLockOp ? 'Đang mã hóa kho...' : 'Lưu Passphrase & Mã hóa'}
                </button>
              </form>
            ) : (
              <>
                <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                  {Array.from({ length: 6 }).map((_, i) => {
                    const isConfirming = pinInput.length === 6;
                    const currentVal = isConfirming ? pinConfirmInput : pinInput;
                    const isFilled = i < currentVal.length;
                    return (
                      <div
                        key={i}
                        className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ${
                          pinMismatch
                            ? 'bg-rose-500 shadow-xs scale-110'
                            : isFilled
                            ? 'bg-[#0071e3] shadow-xs scale-110'
                            : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                        }`}
                      />
                    );
                  })}

                  <input
                    id="settings-apple-pin-input"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoFocus
                    disabled={isBusyLockOp}
                    value={pinInput.length < 6 ? pinInput : pinConfirmInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setShowPinSetupModal(false);
                        setVerifiedOldSecret(null);
                        setPinInput('');
                        setPinConfirmInput('');
                        setPinMismatch(false);
                        return;
                      }
                      if (e.key === 'Backspace' && pinInput.length === 6 && pinConfirmInput.length === 0) {
                        e.preventDefault();
                        setPinInput((prev) => prev.slice(0, -1));
                        setPinMismatch(false);
                      }
                    }}
                    onChange={async (e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                      setPinMismatch(false);
                      if (pinInput.length < 6) {
                        setPinInput(digits);
                      } else {
                        setPinConfirmInput(digits);
                        if (digits.length === 6) {
                          if (digits === pinInput) {
                            setIsBusyLockOp(true);
                            try {
                              await setPin(pinInput, 'pin', verifiedOldSecret || undefined);
                              setShowPinSetupModal(false);
                              setVerifiedOldSecret(null);
                              setPinInput('');
                              setPinConfirmInput('');
                              setPinMismatch(false);
                              toast.success('🛡️ Đã cài đặt mã PIN & mã hóa kho dữ liệu thành công!');
                            } catch (err: any) {
                              toast.error(err?.message || 'Không thể thiết lập mã PIN.');
                            } finally {
                              setIsBusyLockOp(false);
                            }
                          } else {
                            setPinMismatch(true);
                            toast.error('Mã xác nhận không khớp! Đang làm mới...', { id: 'pin-mismatch' });
                            if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                            pinTimerRef.current = setTimeout(() => {
                              pinTimerRef.current = null;
                              setPinConfirmInput('');
                              setPinMismatch(false);
                              const input = document.getElementById('settings-apple-pin-input') as HTMLInputElement | null;
                              input?.focus();
                            }, 500);
                          }
                        }
                      }
                    }}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </div>

                <div className="flex items-center justify-center">
                  <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6]">
                    {isBusyLockOp
                      ? 'Đang mã hóa kho bí mật...'
                      : pinInput.length < 6
                      ? 'Bước 1/2: Đặt PIN mới'
                      : 'Bước 2/2: Xác nhận lại PIN'}
                  </span>
                </div>
              </>
            )}

            <div className="flex items-center justify-end w-full pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setShowPinSetupModal(false);
                  setVerifiedOldSecret(null);
                  setPinInput('');
                  setPinConfirmInput('');
                  setPinMismatch(false);
                }}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* Remove PIN / Passphrase Modal */}
        <AppleLiquidDialog
          isOpen={showPinRemoveModal}
          onClose={() => {
            setShowPinRemoveModal(false);
            setPinRemoveInput('');
            setPinRemoveMismatch(false);
          }}
          zIndex={10025}
          title="Gỡ bỏ khóa bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[340px] bg-white/96 dark:bg-[#1c1c24]/96 rounded-[24px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default ${
            pinRemoveMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!isPassphraseLock) {
                const input = document.getElementById('settings-apple-pin-remove-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-rose-500/15 to-rose-500/5 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-500/20 shadow-xs mx-auto mb-2">
                <SFLockOpen size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                {isPassphraseLock ? 'Xác nhận gỡ Passphrase' : 'Xác nhận gỡ mã PIN'}
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {pinRemoveMismatch
                  ? `${isPassphraseLock ? 'Passphrase' : 'Mã PIN'} không đúng! Vui lòng thử lại`
                  : isPassphraseLock
                  ? 'Nhập Passphrase hiện tại để tắt bảo vệ'
                  : 'Nhập mã PIN 6 số hiện tại để tắt bảo vệ'}
              </p>
            </div>

            {isPassphraseLock ? (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!pinRemoveInput || isBusyLockOp) return;
                  setIsBusyLockOp(true);
                  try {
                    const ok = await disableLock(pinRemoveInput);
                    if (ok) {
                      toast.success('🛡️ Đã gỡ bỏ khóa bảo vệ thành công!');
                      setShowPinRemoveModal(false);
                      setPinRemoveInput('');
                      setPinRemoveMismatch(false);
                    } else {
                      setPinRemoveMismatch(true);
                      toast.error('Passphrase không chính xác!', { id: 'pin-remove-fail' });
                    }
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-2.5"
              >
                <input
                  id="settings-apple-pin-remove-input"
                  type="password"
                  autoFocus
                  value={pinRemoveInput}
                  onChange={(e) => {
                    setPinRemoveInput(e.target.value);
                    setPinRemoveMismatch(false);
                  }}
                  placeholder="Nhập Passphrase hiện tại..."
                  className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                />
                <button
                  type="submit"
                  disabled={isBusyLockOp || !pinRemoveInput}
                  className="w-full py-2 rounded-xl text-[12.5px] font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isBusyLockOp ? 'Đang xử lý...' : 'Xác nhận gỡ khóa'}
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                {Array.from({ length: 6 }).map((_, i) => {
                  const isFilled = i < pinRemoveInput.length;
                  return (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ${
                        pinRemoveMismatch
                          ? 'bg-rose-500 shadow-xs scale-110'
                          : isFilled
                          ? 'bg-[#0071e3] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                      }`}
                    />
                  );
                })}

                <input
                  id="settings-apple-pin-remove-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoFocus
                  disabled={isBusyLockOp}
                  value={pinRemoveInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowPinRemoveModal(false);
                      setPinRemoveInput('');
                      setPinRemoveMismatch(false);
                    }
                  }}
                  onChange={async (e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPinRemoveInput(digits);
                    setPinRemoveMismatch(false);
                    if (digits.length === 6) {
                      setIsBusyLockOp(true);
                      try {
                        const ok = await disableLock(digits);
                        if (ok) {
                          toast.success('🛡️ Đã gỡ bỏ khóa bảo vệ mã PIN thành công!');
                          setShowPinRemoveModal(false);
                          setPinRemoveInput('');
                          setPinRemoveMismatch(false);
                        } else {
                          setPinRemoveMismatch(true);
                          toast.error('Mã PIN không chính xác! Đang làm mới...', { id: 'pin-remove-fail' });
                          if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                          pinTimerRef.current = setTimeout(() => {
                            pinTimerRef.current = null;
                            setPinRemoveInput('');
                            setPinRemoveMismatch(false);
                            const input = document.getElementById('settings-apple-pin-remove-input') as HTMLInputElement | null;
                            input?.focus();
                          }, 600);
                        }
                      } finally {
                        setIsBusyLockOp(false);
                      }
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
            )}

            <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setShowPinRemoveModal(false);
                  setPinRemoveInput('');
                  setPinRemoveMismatch(false);
                }}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* Verify Current PIN / Passphrase Modal (required before Change Lock or Generate Recovery Key) */}
        <AppleLiquidDialog
          isOpen={verifyOldPinIntent !== null}
          onClose={() => {
            setVerifyOldPinIntent(null);
            setOldPinInput('');
            setOldPinMismatch(false);
          }}
          zIndex={10025}
          title="Xác thực mã bảo vệ hiện tại"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[340px] bg-white/96 dark:bg-[#1c1c24]/96 rounded-[24px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default ${
            oldPinMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (!isPassphraseLock) {
                const input = document.getElementById('settings-apple-pin-verify-old-input') as HTMLInputElement | null;
                input?.focus();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs mx-auto mb-2">
                <SFKey size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                {isPassphraseLock ? 'Xác thực Passphrase hiện tại' : 'Xác thực mã PIN hiện tại'}
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {oldPinMismatch
                  ? `${isPassphraseLock ? 'Passphrase' : 'Mã PIN'} hiện tại không đúng! Vui lòng thử lại`
                  : verifyOldPinIntent === 'generate-recovery'
                  ? `Nhập ${isPassphraseLock ? 'Passphrase' : 'mã PIN 6 số'} hiện tại để tạo Mã Khôi Phục`
                  : `Nhập ${isPassphraseLock ? 'Passphrase' : 'mã PIN 6 số'} hiện tại trước khi đổi khóa mới`}
              </p>
            </div>

            {isPassphraseLock ? (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!oldPinInput || isBusyLockOp) return;
                  setIsBusyLockOp(true);
                  try {
                    const ok = await verifyPin(oldPinInput);
                    if (ok) {
                      const intent = verifyOldPinIntent;
                      const currentSecret = oldPinInput;
                      setVerifyOldPinIntent(null);
                      setOldPinInput('');
                      setOldPinMismatch(false);
                      if (intent === 'change-pin') {
                        setVerifiedOldSecret(currentSecret);
                        setSetupMode(lockMode);
                        setPinInput('');
                        setPinConfirmInput('');
                        setPinMismatch(false);
                        setShowPinSetupModal(true);
                      } else if (intent === 'generate-recovery') {
                        const newKey = await generateRecoveryKey(currentSecret);
                        setGeneratedRecoveryKey(newKey);
                        toast.success('🛡️ Đã tạo Mã Khôi Phục mới & bọc khóa kho. Hãy lưu lại ở nơi an toàn!');
                      }
                    } else {
                      setOldPinMismatch(true);
                      toast.error('Passphrase hiện tại không chính xác!', { id: 'pin-verify-old-fail' });
                    }
                  } catch (err: any) {
                    toast.error(err?.message || 'Lỗi xác thực.');
                  } finally {
                    setIsBusyLockOp(false);
                  }
                }}
                className="space-y-2.5"
              >
                <input
                  id="settings-apple-pin-verify-old-input"
                  type="password"
                  autoFocus
                  value={oldPinInput}
                  onChange={(e) => {
                    setOldPinInput(e.target.value);
                    setOldPinMismatch(false);
                  }}
                  placeholder="Nhập Passphrase hiện tại..."
                  className="w-full px-3.5 py-2 rounded-xl text-[13px] bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0071e3]/40"
                />
                <button
                  type="submit"
                  disabled={isBusyLockOp || !oldPinInput}
                  className="w-full py-2 rounded-xl text-[12.5px] font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isBusyLockOp ? 'Đang xác thực...' : 'Tiếp tục'}
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
                {Array.from({ length: 6 }).map((_, i) => {
                  const isFilled = i < oldPinInput.length;
                  return (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ${
                        oldPinMismatch
                          ? 'bg-rose-500 shadow-xs scale-110'
                          : isFilled
                          ? 'bg-[#0071e3] shadow-xs scale-110'
                          : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                      }`}
                    />
                  );
                })}

                <input
                  id="settings-apple-pin-verify-old-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoFocus
                  disabled={isBusyLockOp}
                  value={oldPinInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setVerifyOldPinIntent(null);
                      setOldPinInput('');
                      setOldPinMismatch(false);
                    }
                  }}
                  onChange={async (e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setOldPinInput(digits);
                    setOldPinMismatch(false);
                    if (digits.length === 6) {
                      setIsBusyLockOp(true);
                      try {
                        const ok = await verifyPin(digits);
                        if (ok) {
                          const intent = verifyOldPinIntent;
                          setVerifyOldPinIntent(null);
                          setOldPinInput('');
                          setOldPinMismatch(false);
                          if (intent === 'change-pin') {
                            setVerifiedOldSecret(digits);
                            setSetupMode(lockMode);
                            setPinInput('');
                            setPinConfirmInput('');
                            setPinMismatch(false);
                            setShowPinSetupModal(true);
                          } else if (intent === 'generate-recovery') {
                            const newKey = await generateRecoveryKey(digits);
                            setGeneratedRecoveryKey(newKey);
                            toast.success('🛡️ Đã tạo Mã Khôi Phục mới & bọc khóa kho. Hãy lưu lại ở nơi an toàn!');
                          }
                        } else {
                          setOldPinMismatch(true);
                          toast.error('Mã PIN hiện tại không chính xác!', { id: 'pin-verify-old-fail' });
                          if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
                          pinTimerRef.current = setTimeout(() => {
                            pinTimerRef.current = null;
                            setOldPinInput('');
                            setOldPinMismatch(false);
                            const input = document.getElementById('settings-apple-pin-verify-old-input') as HTMLInputElement | null;
                            input?.focus();
                          }, 600);
                        }
                      } catch (err: any) {
                        toast.error(err?.message || 'Lỗi xác thực mã PIN.');
                      } finally {
                        setIsBusyLockOp(false);
                      }
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
            )}

            <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
                disabled={isBusyLockOp}
                onClick={() => {
                  setVerifyOldPinIntent(null);
                  setOldPinInput('');
                  setOldPinMismatch(false);
                }}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </AppleLiquidDialog>

        {/* One-time Recovery Key Display Modal */}
        <AppleLiquidDialog
          isOpen={Boolean(generatedRecoveryKey)}
          onClose={() => setGeneratedRecoveryKey(null)}
          zIndex={10030}
          title="Mã Khôi Phục Khẩn Cấp (Recovery Key)"
          overlayClassName="p-4"
          contentClassName="w-full max-w-md p-6 rounded-[24px] bg-white/96 dark:bg-[#1e1e24]/96 border border-black/10 dark:border-white/12 shadow-2xl space-y-4"
        >
          <div className="space-y-1.5">
            <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white">
              Lưu Mã Khôi Phục Của Bạn
            </h3>
            <p className="text-[12.5px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
              Mã này chỉ hiển thị <strong>duy nhất một lần</strong> và chỉ được lưu dưới dạng hàm băm PBKDF2-SHA256. Nếu quên mã PIN, bạn có thể dùng mã này để mở khóa mà không mất dữ liệu.
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/12 text-center">
            <code className="text-[15px] font-mono font-semibold tracking-wider text-[#1d1d1f] dark:text-white select-all">
              {generatedRecoveryKey}
            </code>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="glass"
              size="sm"
              onClick={async () => {
                if (!generatedRecoveryKey) return;
                try {
                  await navigator.clipboard.writeText(generatedRecoveryKey);
                  toast.success('Đã sao chép Mã Khôi Phục vào clipboard!');
                } catch {
                  toast.error('Không thể tự động sao chép. Vui lòng bôi đen và copy thủ công.');
                }
              }}
            >
              Sao chép mã
            </Button>
            <Button
              variant="glassProminent"
              size="sm"
              onClick={() => setGeneratedRecoveryKey(null)}
            >
              Tôi đã lưu an toàn
            </Button>
          </div>
        </AppleLiquidDialog>
      </div>
    );
  }
);
