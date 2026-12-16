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
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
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

    const { isLockEnabled, setPin, disableLock, autoLockMinutes, setAutoLockMinutes } =
      useSecurityStore();
    const [pinInput, setPinInput] = useState('');
    const [pinConfirmInput, setPinConfirmInput] = useState('');
    const [pinMismatch, setPinMismatch] = useState(false);
    const [showPinSetupModal, setShowPinSetupModal] = useState(false);
    const [showPinRemoveModal, setShowPinRemoveModal] = useState(false);
    const [pinRemoveInput, setPinRemoveInput] = useState('');
    const [pinRemoveMismatch, setPinRemoveMismatch] = useState(false);
    const pinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return () => {
        if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
      };
    }, []);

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
      <div className="space-y-6">
        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4 border border-emerald-500/20 bg-emerald-500/[0.02]">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFDesktopcomputer size={18} className="text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Chế Độ Local-First &amp; Sao Lưu Tệp Tin (.fmbackup)
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-success">
              <SFCheckmarkShieldFill size={14} className="shrink-0" />
              <span>100% Cục Bộ • Không Tài Khoản</span>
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
                Quyền Khóa Lưu Trữ Bền Vững (Persistent Storage API)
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
                className="rounded-full px-5 py-2 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] shadow-[0_4px_16px_rgba(0,113,227,0.3)] font-semibold text-[13px]"
              >
                {isRequestingPersistence ? 'Đang kích hoạt...' : 'Bật Khóa Bảo Vệ Vĩnh Viễn'}
              </Button>
            )}
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFLock size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Khóa Màn Hình Cục Bộ (Local Privacy Lock / Screen Shield)
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <div className={`apple-badge-base ${isLockEnabled ? 'apple-badge-success' : 'apple-badge-neutral'}`}>
                {isLockEnabled ? <SFCheckmarkCircleFill size={12} /> : <SFLock size={12} />}
                <span>{isLockEnabled ? 'Đã bật mã PIN bảo vệ' : 'Chưa cài đặt mã PIN'}</span>
              </div>
              <AppleSwitch
                checked={isLockEnabled}
                onChange={(enable) => {
                  if (enable) {
                    setPinInput('');
                    setPinConfirmInput('');
                    setShowPinSetupModal(true);
                  } else {
                    setPinRemoveInput('');
                    setPinRemoveMismatch(false);
                    setShowPinRemoveModal(true);
                  }
                }}
                title={isLockEnabled ? 'Tắt khóa bảo vệ bằng mã PIN' : 'Bật khóa bảo vệ bằng mã PIN'}
              />
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Thiết lập mã PIN 6 số để khóa màn hình workspace khi bạn rời khỏi máy tính. Khi bật, bạn có thể bấm icon <strong>Khóa Nhanh</strong> trên thanh tiêu đề hoặc để ứng dụng tự động khóa sau một khoảng thời gian không thao tác. Mã PIN được mã hóa <strong>SHA-256 an toàn</strong> trực tiếp trên trình duyệt.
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

            <div className="flex items-center gap-2.5">
              {isLockEnabled ? (
                <>
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={() => {
                      setPinInput('');
                      setPinConfirmInput('');
                      setShowPinSetupModal(true);
                    }}
                    icon={<SFKey size={14} className="text-[#0071e3] dark:text-[#2997ff]" />}
                    className="rounded-full px-4 text-xs font-medium"
                  >
                    Đổi Mã PIN
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setPinRemoveInput('');
                      setPinRemoveMismatch(false);
                      setShowPinRemoveModal(true);
                    }}
                    icon={<SFLockOpen size={14} />}
                    className="rounded-full px-4 text-xs font-medium shadow-xs"
                  >
                    Gỡ Bỏ Mã PIN
                  </Button>
                </>
              ) : (
                <Button
                  variant="glassProminent"
                  size="sm"
                  onClick={() => {
                    setPinInput('');
                    setPinConfirmInput('');
                    setShowPinSetupModal(true);
                  }}
                  icon={<SFKey size={15} />}
                  className="rounded-full px-5 text-xs font-medium"
                >
                  Cài Đặt Mã PIN Bảo Vệ
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Persistence Guidance Modal */}
        <AppleLiquidDialog
          isOpen={showPersistenceGuideModal}
          onClose={() => setShowPersistenceGuideModal(false)}
          zIndex={10020}
          title="Kích Hoạt Khóa Lưu Trữ Vĩnh Viễn"
          contentClassName="w-full max-w-lg p-6 rounded-[26px] bg-white/95 dark:bg-[#1e1e20]/95 backdrop-blur-2xl border border-black/10 dark:border-white/10 shadow-2xl space-y-4"
        >
          <div className="flex items-center gap-3 text-[#1d1d1f] dark:text-white">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs">
              <SFBookmark size={20} />
            </div>
            <div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white">Kích Hoạt Khóa Lưu Trữ Vĩnh Viễn</h3>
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
              className="rounded-full px-5 text-xs font-medium"
            >
              Cấp Quyền &amp; Kích Hoạt Ngay
            </Button>
          </div>
        </AppleLiquidDialog>

        {/* PIN Setup Modal */}
        <AppleLiquidDialog
          isOpen={showPinSetupModal}
          onClose={() => {
            setShowPinSetupModal(false);
            setPinInput('');
            setPinConfirmInput('');
            setPinMismatch(false);
          }}
          zIndex={10020}
          title="Cài đặt mã PIN bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[340px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default ${
            pinMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              const input = document.getElementById('settings-apple-pin-input') as HTMLInputElement | null;
              input?.focus();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs mx-auto mb-2">
                <SFKey size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                {isLockEnabled ? 'Đổi mã PIN bảo vệ' : 'Cài mã PIN bảo vệ'}
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {pinInput.length < 6
                  ? 'Nhập mã PIN 6 số mới'
                  : pinMismatch
                  ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                  : 'Nhập lại mã PIN để xác nhận'}
              </p>
            </div>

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
                value={pinInput.length < 6 ? pinInput : pinConfirmInput}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowPinSetupModal(false);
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
                        await setPin(pinInput);
                        setShowPinSetupModal(false);
                        setPinInput('');
                        setPinConfirmInput('');
                        setPinMismatch(false);
                        toast.success('🛡️ Đã cài đặt mã PIN bảo vệ thành công! Bạn có thể bấm icon Khóa trên thanh tiêu đề.');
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
                {pinInput.length < 6 ? 'Bước 1/2: Đặt PIN mới' : 'Bước 2/2: Xác nhận lại PIN'}
              </span>
            </div>

            <div className="flex items-center justify-end w-full pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
                onClick={() => {
                  setShowPinSetupModal(false);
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

        {/* Remove PIN Modal */}
        <AppleLiquidDialog
          isOpen={showPinRemoveModal}
          onClose={() => {
            setShowPinRemoveModal(false);
            setPinRemoveInput('');
            setPinRemoveMismatch(false);
          }}
          zIndex={10025}
          title="Gỡ bỏ mã PIN bảo vệ"
          overlayClassName="p-4"
          contentClassName={`w-full max-w-[340px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default ${
            pinRemoveMismatch ? 'apple-shake' : ''
          }`}
        >
          <div
            onClick={(e) => {
              e.stopPropagation();
              const input = document.getElementById('settings-apple-pin-remove-input') as HTMLInputElement | null;
              input?.focus();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5 pointer-events-none">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-rose-500/15 to-rose-500/5 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-500/20 shadow-xs mx-auto mb-2">
                <SFLockOpen size={22} />
              </div>
              <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
                Xác nhận gỡ mã PIN
              </h3>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
                {pinRemoveMismatch ? 'Mã PIN không đúng! Vui lòng thử lại' : 'Nhập mã PIN 6 số hiện tại để tắt bảo vệ'}
              </p>
            </div>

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
                  }
                }}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
              <button
                type="button"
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
      </div>
    );
  }
);
