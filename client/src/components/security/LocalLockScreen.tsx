import React, { useState, useEffect, useRef } from 'react';
import { useSecurityStore } from '@/stores/security-store';
import { SFShieldFill, SFLock, SFDeleteLeft, SFCircleGrid3x3 } from 'sf-symbols-lib';
import toast from 'react-hot-toast';

function formatLockoutCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins > 0) {
    return `${mins} phút ${secs.toString().padStart(2, '0')} giây`;
  }
  return `${secs} giây`;
}

export const LocalLockScreen: React.FC = () => {
  const {
    isLocked,
    lockMode,
    unlock,
    failedAttempts,
    lockoutUntil,
    recoveryKeyHash,
    unlockWithRecoveryKey,
    wipeAndResetAllLocalData,
  } = useSecurityStore();
  const isPassphraseMode = lockMode === 'passphrase';
  const [pin, setPin] = useState('');
  const [isShaking, setIsShaking] = useState(false);
  const [isError, setIsError] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState(() =>
    Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000))
  );
  const [showKeypad, setShowKeypad] = useState(() => typeof window !== 'undefined' && (window.innerWidth < 768 || window.matchMedia('(pointer: coarse)').matches));
  const [recoveryMode, setRecoveryMode] = useState<'none' | 'options' | 'wipe-confirm'>('none');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [recoveryKeyError, setRecoveryKeyError] = useState('');
  const [isVerifyingRecovery, setIsVerifyingRecovery] = useState(false);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [isWiping, setIsWiping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resetErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLockedOut = lockoutRemainingSec > 0;

  useEffect(() => {
    return () => {
      if (resetErrorTimerRef.current) {
        clearTimeout(resetErrorTimerRef.current);
        resetErrorTimerRef.current = null;
      }
    };
  }, []);

  // Track persisted lockout countdown (survives F5 / reload)
  useEffect(() => {
    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000));
      setLockoutRemainingSec(remaining);
      return remaining;
    };

    const initial = updateRemaining();
    if (initial <= 0) return;

    const interval = setInterval(() => {
      if (updateRemaining() <= 0) {
        clearInterval(interval);
        inputRef.current?.focus();
      }
    }, 500);

    return () => clearInterval(interval);
  }, [lockoutUntil]);

  // Focus hidden input on lock and handle auto-refocus
  useEffect(() => {
    if (isLocked) {
      setPin('');
      setIsError(false);
      setIsShaking(false);
      setIsVerifying(false);
      setRecoveryMode('none');
      setRecoveryKeyInput('');
      setRecoveryKeyError('');
      setWipeConfirmText('');
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [isLocked]);

  useEffect(() => {
    if (!isLocked) return;
    const handleWindowFocus = () => {
      if (recoveryMode === 'none') {
        inputRef.current?.focus();
      }
    };
    window.addEventListener('focus', handleWindowFocus);
    return () => window.removeEventListener('focus', handleWindowFocus);
  }, [isLocked, recoveryMode]);

  if (!isLocked) return null;

  const submitPin = async (candidatePin: string) => {
    const minLen = isPassphraseMode ? 1 : 6;
    if (isVerifying || isLockedOut || candidatePin.length < minLen) return;
    if (!isPassphraseMode && candidatePin.length !== 6) return;
    setIsVerifying(true);

    const success = await unlock(candidatePin);
    if (success) {
      setPin('');
      setIsError(false);
      setIsShaking(false);
      setIsVerifying(false);
      setRecoveryMode('none');
      setRecoveryKeyInput('');
      setRecoveryKeyError('');
      setWipeConfirmText('');
    } else {
      setIsShaking(true);
      setIsError(true);

      // Tactile haptic vibration for error rejection
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([40, 50, 40]);
        } catch (_) {}
      }

      // Tactile reset: stop shake and clear digits, but keep error message visible until next keystroke
      if (resetErrorTimerRef.current) clearTimeout(resetErrorTimerRef.current);
      resetErrorTimerRef.current = setTimeout(() => {
        setPin('');
        setIsShaking(false);
        setIsVerifying(false);
        resetErrorTimerRef.current = null;
        if (recoveryMode === 'none') {
          inputRef.current?.focus();
        }
      }, 600);
    }
  };

  const handleDigit = (digit: string) => {
    if (pin.length >= 6 || isVerifying || isLockedOut) return;

    // Tactile haptic feedback on digit press
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(10);
      } catch (_) {}
    }

    const nextPin = pin + digit;
    setPin(nextPin);
    setIsError(false);
    if (nextPin.length === 6) {
      submitPin(nextPin);
    }
  };

  const handleBackspace = () => {
    if (isVerifying || isLockedOut) return;
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(8);
      } catch (_) {}
    }
    setPin((prev) => prev.slice(0, -1));
    setIsError(false);
    inputRef.current?.focus();
  };

  const handleRecoveryKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVerifyingRecovery || !recoveryKeyInput.trim()) return;
    setIsVerifyingRecovery(true);
    setRecoveryKeyError('');
    try {
      const ok = await unlockWithRecoveryKey(recoveryKeyInput);
      if (ok) {
        toast.success('🛡️ Đã mở khóa bằng Mã Khôi Phục và gỡ mã PIN cũ. Hãy cài đặt mã PIN mới trong Cài đặt.');
        setRecoveryMode('none');
        setRecoveryKeyInput('');
        setPin('');
      } else {
        setRecoveryKeyError('Mã Khôi Phục không chính xác. Vui lòng kiểm tra lại.');
      }
    } finally {
      setIsVerifyingRecovery(false);
    }
  };

  const handleConfirmedWipeAndReset = async () => {
    if (isWiping || wipeConfirmText.trim().toUpperCase() !== 'XOA') return;
    setIsWiping(true);
    try {
      await wipeAndResetAllLocalData();
      toast.success('Đã xóa toàn bộ dữ liệu cục bộ và đặt lại ứng dụng.');
      window.location.reload();
    } catch {
      setIsWiping(false);
      toast.error('Không thể xóa hoàn toàn dữ liệu cục bộ. Vui lòng thử lại.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Màn hình khóa ứng dụng"
      className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-black/40 dark:bg-black/60 backdrop-blur-2xl select-none animate-fade-in"
    >
      {/* Specular Ambient Glow (respects low-power mode via ambient-canvas-mesh class) */}
      <div className="ambient-canvas-mesh absolute top-1/4 w-96 h-96 bg-[#0071e3]/15 dark:bg-[#0071e3]/20 rounded-full blur-[140px] pointer-events-none" />

      {/* Apple Liquid Glass Dialog Card - 100% Identical to PIN Setup Modal */}
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (recoveryMode === 'none' && !isLockedOut) {
            inputRef.current?.focus();
          }
        }}
        className={`apple-modal-panel-enter w-full max-w-[356px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-4 relative cursor-default transition-colors duration-200 ${
          isShaking ? 'apple-shake border-rose-500/50 shadow-[0_24px_60px_rgba(244,63,94,0.25)] ring-2 ring-rose-500/30' : ''
        }`}
      >
        {/* Header Icon */}
        <div className="space-y-1.5 pointer-events-none">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs mx-auto mb-2">
            <SFLock size={22} />
          </div>
          <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
            FM Workspace Đã Khóa
          </h3>
          <p className="text-[12px] min-h-[18px] transition-colors duration-150">
            {isLockedOut ? (
              <span className="text-rose-500 font-medium">
                Tạm khóa do nhập sai {failedAttempts} lần. Thử lại sau {formatLockoutCountdown(lockoutRemainingSec)}
              </span>
            ) : isError ? (
              <span className="text-rose-500 font-medium">
                {failedAttempts > 0 && failedAttempts < 3
                  ? `${isPassphraseMode ? 'Mật khẩu' : 'Mã PIN'} không chính xác! Còn ${3 - failedAttempts} lần thử trước khi tạm khóa`
                  : `${isPassphraseMode ? 'Mật khẩu' : 'Mã PIN'} không chính xác! Vui lòng thử lại`}
              </span>
            ) : isVerifying ? (
              <span className="text-[#0071e3] dark:text-[#2997ff] font-medium">Đang giải mã khóa kho dữ liệu...</span>
            ) : (
              <span className="text-[#86868b] dark:text-[#a1a1a6]">
                {isPassphraseMode ? 'Nhập Passphrase để giải mã và mở khóa' : 'Nhập mã PIN 6 số để giải mã và mở khóa'}
              </span>
            )}
          </p>
        </div>

        {/* Passphrase input OR 6 Visual Apple Passcode Dots */}
        {isPassphraseMode ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPin(pin);
            }}
            onClick={(e) => e.stopPropagation()}
            className="space-y-2.5 my-2"
          >
            <input
              ref={inputRef}
              id="local-lock-screen-pin-input"
              type="password"
              autoComplete="current-password"
              autoFocus
              disabled={isLockedOut || recoveryMode !== 'none' || isVerifying}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                setIsError(false);
              }}
              placeholder="Nhập mật khẩu bảo vệ..."
              className="w-full px-3.5 py-2.5 rounded-xl text-[14px] bg-black/[0.04] dark:bg-white/[0.08] border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0071e3]/40 disabled:opacity-45"
              aria-label="Nhập mật khẩu mở khóa"
            />
            <button
              type="submit"
              disabled={isLockedOut || isVerifying || !pin.trim()}
              className="w-full py-2 rounded-xl text-[13px] font-semibold text-white bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 transition-colors cursor-pointer"
            >
              {isVerifying ? 'Đang mở khóa...' : 'Mở khóa'}
            </button>
          </form>
        ) : (
          <div className={`flex items-center justify-center gap-3.5 my-2 relative py-2 ${isLockedOut ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`}>
            {Array.from({ length: 6 }).map((_, i) => {
              const isFilled = i < pin.length;
              return (
                <div
                  key={i}
                  className={`w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-spring ${
                    isError
                      ? 'bg-rose-500 shadow-xs scale-110'
                      : isFilled
                      ? 'bg-[#0071e3] dark:bg-[#2997ff] shadow-sm shadow-[#0071e3]/40 scale-110'
                      : 'border-2 border-black/20 dark:border-white/25 bg-transparent'
                  }`}
                />
              );
            })}

            {/* Hidden Active Input for True Numeric Keypad / Keyboard capture */}
            <input
              ref={inputRef}
              id="local-lock-screen-pin-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              disabled={isLockedOut || recoveryMode !== 'none'}
              value={pin}
              onKeyDown={(e) => {
                if (isLockedOut) {
                  e.preventDefault();
                  return;
                }
                if (['Backspace', 'Tab', 'Escape'].includes(e.key)) {
                  if (e.key === 'Escape') {
                    if (pin.length > 0) {
                      setPin('');
                      setIsError(false);
                    }
                  }
                  if (e.key === 'Backspace') {
                    e.preventDefault();
                    handleBackspace();
                  }
                  return;
                }
                if (!/^[0-9]$/.test(e.key)) {
                  e.preventDefault();
                  return;
                }
                e.preventDefault();
                handleDigit(e.key);
              }}
              onChange={(e) => {
                if (isLockedOut) return;
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                setPin(digits);
                setIsError(false);
                if (digits.length === 6) {
                  submitPin(digits);
                }
              }}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full disabled:cursor-not-allowed"
              aria-label="Nhập mã PIN 6 số"
            />
          </div>
        )}

        {/* Security status pill badge */}
        <div className="flex items-center justify-center">
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6] flex items-center gap-1.5">
            <SFShieldFill size={11} className="text-[#34c759]" />
            <span>Mã hóa AES-GCM-256 • PBKDF2 600k</span>
          </span>
        </div>

        {/* Optional Clean Apple Numeric Keypad for mouse/touch interactions */}
        {!isPassphraseMode && showKeypad && recoveryMode === 'none' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`grid grid-cols-3 gap-2 pt-2 animate-fade-in ${isLockedOut ? 'opacity-45 pointer-events-none' : ''}`}
          >
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={isLockedOut}
                onClick={() => handleDigit(digit)}
                className="h-11 rounded-2xl text-[17px] font-medium font-sans tracking-tight bg-black/[0.04] dark:bg-white/[0.07] hover:bg-[#0071e3]/15 dark:hover:bg-[#2997ff]/25 active:bg-[#0071e3]/30 dark:active:bg-[#2997ff]/40 text-[#1d1d1f] dark:text-white border border-black/5 dark:border-white/10 shadow-xs hover:shadow-sm hover:scale-[1.04] active:scale-[0.88] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer flex items-center justify-center select-none"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              disabled={isLockedOut}
              onClick={() => {
                setPin('');
                setIsError(false);
                inputRef.current?.focus();
              }}
              className="h-11 rounded-2xl text-[12px] font-medium text-[#86868b] dark:text-[#a1a1a6] bg-black/[0.02] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:bg-black/10 dark:active:bg-white/15 border border-black/5 dark:border-white/10 hover:scale-[1.04] active:scale-[0.88] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer flex items-center justify-center select-none"
            >
              Làm mới
            </button>
            <button
              type="button"
              disabled={isLockedOut}
              onClick={() => handleDigit('0')}
              className="h-11 rounded-2xl text-[17px] font-medium font-sans tracking-tight bg-black/[0.04] dark:bg-white/[0.07] hover:bg-[#0071e3]/15 dark:hover:bg-[#2997ff]/25 active:bg-[#0071e3]/30 dark:active:bg-[#2997ff]/40 text-[#1d1d1f] dark:text-white border border-black/5 dark:border-white/10 shadow-xs hover:shadow-sm hover:scale-[1.04] active:scale-[0.88] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer flex items-center justify-center select-none"
            >
              0
            </button>
            <button
              type="button"
              disabled={isLockedOut}
              aria-label="Xóa một ký tự"
              title="Xóa một ký tự"
              onClick={handleBackspace}
              className="h-11 rounded-2xl text-[14px] text-[#86868b] dark:text-[#a1a1a6] bg-black/[0.02] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:bg-black/10 dark:active:bg-white/15 border border-black/5 dark:border-white/10 hover:scale-[1.04] active:scale-[0.88] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer flex items-center justify-center select-none"
            >
              <SFDeleteLeft size={16} />
            </button>
          </div>
        )}

        {/* Forgot PIN trigger after 3 failed attempts or during lockout */}
        {(failedAttempts >= 3 || isLockedOut) && recoveryMode === 'none' && (
          <div className="pt-1 animate-fade-in text-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRecoveryKeyError('');
                setRecoveryMode('options');
              }}
              className="text-[11.5px] font-medium text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300 underline underline-offset-2 transition-colors cursor-pointer"
            >
              Quên mã PIN? Khôi phục hoặc đặt lại ứng dụng
            </button>
          </div>
        )}

        {/* Step 1 Recovery Panel: Recovery Key (if configured) OR Destructive Reset */}
        {recoveryMode === 'options' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/10 text-left space-y-3 animate-fade-in"
          >
            {recoveryKeyHash && (
              <form onSubmit={handleRecoveryKeySubmit} className="space-y-2 pb-3 border-b border-black/10 dark:border-white/10">
                <p className="text-[11.5px] font-semibold text-[#1d1d1f] dark:text-white">
                  Mở khóa bằng Mã Khôi Phục (Recovery Key)
                </p>
                <input
                  type="text"
                  value={recoveryKeyInput}
                  onChange={(e) => {
                    setRecoveryKeyInput(e.target.value);
                    if (recoveryKeyError) setRecoveryKeyError('');
                  }}
                  placeholder="FM-XXXX-XXXX-XXXX-XXXX"
                  className="w-full px-3 py-2 sm:py-1.5 rounded-xl text-[16px] sm:text-[12px] font-mono bg-white dark:bg-black/40 border border-black/10 dark:border-white/15 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0071e3]/40"
                />
                {recoveryKeyError && (
                  <p className="text-[11px] text-rose-500 font-medium">{recoveryKeyError}</p>
                )}
                <button
                  type="submit"
                  disabled={isVerifyingRecovery || !recoveryKeyInput.trim()}
                  className="w-full py-1.5 rounded-xl text-[11.5px] font-medium text-white bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isVerifyingRecovery ? 'Đang xác thực...' : 'Xác thực Mã Khôi Phục'}
                </button>
              </form>
            )}

            <div className="space-y-2">
              <p className="text-[11.5px] text-rose-600 dark:text-rose-300 font-medium leading-relaxed">
                Không có mã PIN hoặc Mã Khôi Phục? Để bảo vệ quyền riêng tư, đặt lại ứng dụng sẽ <strong>xóa vĩnh viễn toàn bộ dữ liệu cục bộ</strong> (IndexedDB &amp; localStorage) trước khi gỡ mã PIN.
              </p>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('none');
                    setRecoveryKeyError('');
                  }}
                  className="px-3 py-1.5 rounded-full text-[11px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 transition-colors cursor-pointer"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWipeConfirmText('');
                    setRecoveryMode('wipe-confirm');
                  }}
                  className="px-3 py-1.5 rounded-full text-[11px] font-medium text-white bg-rose-500 hover:bg-rose-600 transition-colors shadow-xs cursor-pointer active:scale-95"
                >
                  Đặt lại ứng dụng &amp; Xóa dữ liệu
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 2 Destructive Reset Confirmation */}
        {recoveryMode === 'wipe-confirm' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="p-3.5 rounded-2xl bg-rose-500/10 dark:bg-rose-500/15 border border-rose-500/30 text-left space-y-2.5 animate-fade-in"
          >
            <p className="text-[11.5px] text-rose-600 dark:text-rose-300 font-semibold leading-relaxed">
              ⚠️ Xác nhận bước 2/2: Đặt lại ứng dụng &amp; Xóa toàn bộ dữ liệu cục bộ
            </p>
            <p className="text-[11px] text-rose-600/90 dark:text-rose-200/90 leading-relaxed">
              Hành động này không thể hoàn tác. Nhập <strong>XOA</strong> vào ô bên dưới để xác nhận xóa toàn bộ dữ liệu cục bộ và đặt lại mã PIN.
            </p>
            <input
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder="Nhập XOA để xác nhận"
              className="w-full px-3 py-1.5 rounded-xl text-[12px] font-mono bg-white dark:bg-black/40 border border-rose-500/30 text-[#1d1d1f] dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isWiping}
                onClick={() => {
                  setWipeConfirmText('');
                  setRecoveryMode('options');
                }}
                className="px-3 py-1.5 rounded-full text-[11px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 transition-colors cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isWiping || wipeConfirmText.trim().toUpperCase() !== 'XOA'}
                onClick={handleConfirmedWipeAndReset}
                className="px-3 py-1.5 rounded-full text-[11px] font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 transition-colors shadow-xs cursor-pointer active:scale-95"
              >
                {isWiping ? 'Đang xóa...' : 'Xác nhận xóa & Đặt lại'}
              </button>
            </div>
          </div>
        )}

        {/* Bottom Actions - Identical to Settings Apple dialog action row */}
        {!isPassphraseMode && (
          <div className="flex items-center justify-between w-full pt-2 border-t border-black/[0.06] dark:border-white/10">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowKeypad((prev) => !prev);
              }}
              className="px-3 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95 flex items-center gap-1.5"
            >
              <SFCircleGrid3x3 size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>{showKeypad ? 'Ẩn phím' : 'Bàn phím số'}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleBackspace();
              }}
              disabled={pin.length === 0}
              className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95 disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1.5"
            >
              <SFDeleteLeft size={13} />
              <span>Xóa</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
