import React, { useState, useEffect, useMemo } from 'react';
import {
  SFKey,
  SFCheckmarkCircleFill,
  SFExclamationmarkTriangleFill,
  SFArrowClockwise,
  SFArrowUp,
  SFTrash,
  SFPlus,
  SFSparkles,
  SFSquareOnSquare,
} from '@/components/ui/AppleIcon';
import {
  API_KEY_STATUS_UPDATED_EVENT,
  getGeminiKeysPool,
  saveGeminiKeysPool,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  setPrimaryKey,
  testSingleGeminiKey,
  testAllGeminiKeys,
  recordApiKeyRuntimeOutcome,
  summarizeApiKeyPool,
  getCooldownRemainingSeconds,
  detectProvider,
  isVertexExpressKey,
  type GeminiKeyItem,
} from '@/services/writingToolsService';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { cn } from '@/lib/utils';
import { triggerLiquidSpringClick } from '@/services/motionGuardian';
import toast from 'react-hot-toast';

const GeminiLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M12 2C12 7.52 7.52 12 2 12C7.52 12 12 16.48 12 22C12 16.48 16.48 12 22 12C16.48 12 12 7.52 12 2Z"
      fill="url(#gemini-grad-settings)"
    />
    <defs>
      <linearGradient id="gemini-grad-settings" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
        <stop stopColor="#1A73E8" />
        <stop offset="0.5" stopColor="#8AB4F8" />
        <stop offset="1" stopColor="#D93025" />
      </linearGradient>
    </defs>
  </svg>
);

function formatProviderLabel(item: GeminiKeyItem): string {
  const provider = item.provider || detectProvider(item.key);
  if (provider === 'claude') return 'Claude';
  if (provider === 'openai') return 'OpenAI';
  if (provider === 'deepseek') return 'DeepSeek';
  if (item.endpointType === 'vertex_express' || isVertexExpressKey(item.key)) {
    return 'Vertex Express';
  }
  return 'Gemini';
}

function formatTimestamp(iso?: string, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  const dateObj = new Date(ts);
  const timeStr = dateObj.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  if (diffSec < 60) return `vừa xong (${timeStr})`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước (${timeStr})`;
  const isToday = new Date(nowMs).toDateString() === dateObj.toDateString();
  if (isToday) return timeStr;
  return `${dateObj.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })} ${dateObj.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export const AiKeysTab: React.FC = React.memo(() => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [geminiKeys, setGeminiKeys] = useState<GeminiKeyItem[]>(() => getGeminiKeysPool());
  const [newKeyInput, setNewKeyInput] = useState('');
  const [isTestingAllKeys, setIsTestingAllKeys] = useState(false);
  const [testAllProgress, setTestAllProgress] = useState<{ current: number; total: number } | null>(null);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [isAddingKey, setIsAddingKey] = useState(false);
  const [keyToDelete, setKeyToDelete] = useState<{ id: string; name: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const syncPoolToServer = (pool: GeminiKeyItem[]) => {
    if (!useAuthStore.getState().isAuthenticated) return;
    api.put('/settings/gemini-keys-pool', { pool }).catch((err) => {
      console.warn('[AiKeysTab] Failed to sync Gemini key pool to server:', err);
    });
  };

  // Real-time subscription: immediately reflect any status change from Writing Tools, OCR, or other tabs
  useEffect(() => {
    const handlePoolUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ pool?: GeminiKeyItem[] }>).detail;
      if (Array.isArray(detail?.pool)) {
        setGeminiKeys(detail.pool);
      } else {
        setGeminiKeys(getGeminiKeysPool());
      }
      setNowMs(Date.now());
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'fm_gemini_api_keys_pool' || event.key === 'fm_gemini_api_key') {
        setGeminiKeys(getGeminiKeysPool());
        setNowMs(Date.now());
      }
    };

    window.addEventListener(API_KEY_STATUS_UPDATED_EVENT, handlePoolUpdated);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(API_KEY_STATUS_UPDATED_EVENT, handlePoolUpdated);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // Tick every second only while at least one key has an active 429 cooldown countdown
  const hasActiveCooldown = useMemo(
    () => geminiKeys.some((k) => getCooldownRemainingSeconds(k, nowMs) > 0),
    [geminiKeys, nowMs]
  );

  useEffect(() => {
    if (!hasActiveCooldown) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveCooldown]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const fetchServerKeys = async () => {
      try {
        const res = await api.get('/settings/gemini-keys-pool');
        if (res.data?.success && Array.isArray(res.data.data) && res.data.data.length > 0) {
          const local = getGeminiKeysPool();
          if (local.length === 0) {
            setGeminiKeys(res.data.data);
            const unmaskedOnly = res.data.data.filter(
              (item: GeminiKeyItem) => item.key && !item.key.includes('••••')
            );
            if (unmaskedOnly.length > 0) {
              saveGeminiKeysPool(unmaskedOnly);
            }
          }
        }
      } catch (err) {
        console.warn('[AiKeysTab] Failed to fetch server Gemini keys:', err);
      }
    };
    fetchServerKeys();
  }, [isAuthenticated]);

  const handleAddGeminiKey = async () => {
    if (isAddingKey) return;
    const key = newKeyInput.trim();
    if (!key) {
      toast.error('Vui lòng nhập API Key.');
      return;
    }
    if (geminiKeys.some((k) => k.key === key)) {
      toast.error('Khóa API này đã tồn tại trong danh sách.');
      return;
    }

    setIsAddingKey(true);
    try {
      const newItem = addGeminiKey(key);
      const updatedPool = getGeminiKeysPool();
      setGeminiKeys(updatedPool);
      setNewKeyInput('');
      toast.success(`Đã thêm ${newItem.name} — Đang kiểm tra trạng thái thực tế...`);

      setTestingKeyId(newItem.id);
      const testRes = await testSingleGeminiKey(newItem.key);
      recordApiKeyRuntimeOutcome(newItem.id, {
        status: testRes.status,
        message: testRes.message,
        httpStatus: testRes.httpStatus,
        model: testRes.model,
        provider: testRes.provider || detectProvider(newItem.key),
        endpointType: testRes.endpointType,
        retryAfterSeconds: testRes.retryAfterSeconds,
        checkedNow: true,
      });
      const refreshedPool = getGeminiKeysPool();
      setGeminiKeys(refreshedPool);
      syncPoolToServer(refreshedPool);

      if (testRes.status === 'active') {
        toast.success(`${newItem.name}: Hoạt động thực tế (${testRes.model || 'Gemini Flash'})!`);
      } else if (testRes.status === 'quota_exceeded') {
        toast(`${newItem.name}: Đang hết hạn mức (429).`, { icon: '⚠️' });
      } else {
        toast.error(`${newItem.name}: ${testRes.message}`);
      }
    } finally {
      setIsAddingKey(false);
      setTestingKeyId(null);
    }
  };

  const executeDeleteGeminiKey = (id: string, name: string) => {
    deleteGeminiKey(id);
    const updated = getGeminiKeysPool();
    setGeminiKeys(updated);
    syncPoolToServer(updated);
    toast.success(`Đã xóa ${name}.`);
    setKeyToDelete(null);
  };

  const handleSetPrimaryGeminiKey = (id: string) => {
    setPrimaryKey(id);
    const updated = getGeminiKeysPool();
    setGeminiKeys(updated);
    syncPoolToServer(updated);
    toast.success('Đã chuyển thành Khóa chính ưu tiên số 1!');
  };

  const handleToggleActiveGeminiKey = (id: string, currentActive: boolean) => {
    updateGeminiKey(id, { isActive: !currentActive });
    const updated = getGeminiKeysPool();
    setGeminiKeys(updated);
    syncPoolToServer(updated);
    toast.success(!currentActive ? 'Đã kích hoạt khóa.' : 'Đã tạm dừng khóa.');
  };

  const handleTestSingleGeminiKey = async (item: GeminiKeyItem) => {
    setTestingKeyId(item.id);
    try {
      const res = await testSingleGeminiKey(item.key);
      recordApiKeyRuntimeOutcome(item.id, {
        status: res.status,
        message: res.message,
        httpStatus: res.httpStatus,
        model: res.model,
        provider: res.provider || item.provider || detectProvider(item.key),
        endpointType: res.endpointType,
        retryAfterSeconds: res.retryAfterSeconds,
        checkedNow: true,
      });
      const updated = getGeminiKeysPool();
      setGeminiKeys(updated);
      syncPoolToServer(updated);

      if (res.status === 'active') {
        toast.success(`${item.name}: Hoạt động thực tế (${res.model || 'Gemini Flash'})`);
      } else if (res.status === 'quota_exceeded') {
        toast(`${item.name}: Hết hạn mức (429) — Tự động chuyển khóa dự phòng.`, { icon: '⚠️' });
      } else {
        toast.error(`${item.name}: ${res.message}`);
      }
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleTestAllGeminiKeys = async () => {
    if (geminiKeys.length === 0) {
      toast('Chưa có khóa API nào để kiểm tra.', { icon: 'ℹ️' });
      return;
    }
    setIsTestingAllKeys(true);
    setTestAllProgress({ current: 0, total: geminiKeys.length });
    toast.loading(`Đang kiểm tra thực tế 0/${geminiKeys.length} khóa API...`, { id: 'test-all-keys' });
    try {
      const tested = await testAllGeminiKeys((current, total, testedItem) => {
        setTestingKeyId(testedItem.id);
        setTestAllProgress({ current, total });
        setGeminiKeys(getGeminiKeysPool());
        toast.loading(`Đang kiểm tra thực tế ${current}/${total} khóa API...`, { id: 'test-all-keys' });
      });
      setGeminiKeys(tested);
      syncPoolToServer(tested);
      toast.dismiss('test-all-keys');

      const resultSummary = summarizeApiKeyPool(tested);
      const totalErrorCount = resultSummary.invalid + resultSummary.error;
      const parts: string[] = [];
      if (resultSummary.active > 0) parts.push(`${resultSummary.active} hoạt động`);
      if (resultSummary.quotaExceeded > 0) parts.push(`${resultSummary.quotaExceeded} hết hạn mức`);
      if (totalErrorCount > 0) parts.push(`${totalErrorCount} lỗi`);
      if (resultSummary.disabled > 0) parts.push(`${resultSummary.disabled} đang tắt`);

      if (resultSummary.active > 0) {
        toast.success(`Kiểm tra xong: ${parts.join(', ')}.`);
      } else {
        toast(`Kiểm tra xong: ${parts.join(', ') || 'Không có khóa khả dụng'}.`, { icon: '⚠️' });
      }
    } catch (err: any) {
      toast.dismiss('test-all-keys');
      toast.error('Lỗi khi kiểm tra danh sách khóa: ' + (err?.message || 'Lỗi không xác định'));
    } finally {
      setIsTestingAllKeys(false);
      setTestingKeyId(null);
      setTestAllProgress(null);
    }
  };

  const summary = useMemo(() => summarizeApiKeyPool(geminiKeys), [geminiKeys]);
  const totalFailedCount = summary.invalid + summary.error;

  return (
    <div className="space-y-6">
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <SFKey size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Cấu Hình API Key (AI Soạn Thảo &amp; OCR)
            </h3>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {summary.total === 0 ? (
              <div className="apple-badge-base apple-badge-neutral">
                <SFKey size={12} className="shrink-0" />
                <span>Chưa cài đặt khóa</span>
              </div>
            ) : (
              <>
                {summary.active > 0 && (
                  <div className="apple-badge-base apple-badge-success">
                    <SFCheckmarkCircleFill size={12} className="shrink-0" />
                    <span>{summary.active} hoạt động</span>
                  </div>
                )}
                {summary.quotaExceeded > 0 && (
                  <div className="apple-badge-base apple-badge-warning">
                    <SFExclamationmarkTriangleFill size={12} className="shrink-0 text-amber-500" />
                    <span>{summary.quotaExceeded} hết hạn mức</span>
                  </div>
                )}
                {totalFailedCount > 0 && (
                  <div className="apple-badge-base bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20">
                    <SFExclamationmarkTriangleFill size={12} className="shrink-0" />
                    <span>{totalFailedCount} khóa lỗi</span>
                  </div>
                )}
                {summary.unchecked > 0 && (
                  <div className="apple-badge-base apple-badge-neutral">
                    <span>{summary.unchecked} chưa kiểm tra</span>
                  </div>
                )}
                {summary.disabled > 0 && (
                  <div className="apple-badge-base apple-badge-neutral opacity-75">
                    <span>{summary.disabled} đang tắt</span>
                  </div>
                )}
              </>
            )}

            <Button
              variant="glass"
              size="sm"
              onClick={handleTestAllGeminiKeys}
              disabled={isTestingAllKeys || geminiKeys.length === 0}
              icon={<SFArrowClockwise size={13} className={isTestingAllKeys ? 'animate-spin' : ''} />}
              title="Gửi yêu cầu kiểm tra thực tế (generateContent) cho tất cả các khóa"
            >
              {isTestingAllKeys && testAllProgress
                ? `Đang kiểm tra (${testAllProgress.current}/${testAllProgress.total})...`
                : isTestingAllKeys
                ? 'Đang kiểm tra...'
                : 'Kiểm tra tất cả'}
            </Button>
          </div>
        </div>

        <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
          Cấu hình các khóa API cho <strong>Trợ lý soạn thảo thông minh</strong> (Writing Tools) và <strong>Quét trích xuất nội dung từ ảnh</strong> (OCR). Trạng thái từng khóa được xác thực bằng yêu cầu thực tế và tự động cập nhật theo thời gian thực ngay khi sử dụng.
        </p>

        <div className="space-y-3">
          {geminiKeys.length === 0 ? (
            <div className="p-8 rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-dashed border-black/10 dark:border-white/10 text-center">
              <div className="w-12 h-12 rounded-full bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mx-auto mb-3">
                <SFKey size={22} />
              </div>
              <p className="text-[14px] font-medium text-[#1d1d1f] dark:text-white">Chưa có khóa API nào được cài đặt</p>
              <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] mt-1 max-w-sm mx-auto">
                Hãy thêm khóa Gemini API bên dưới để sử dụng đầy đủ tính năng AI Soạn thảo văn bản và Quét trích xuất chữ từ ảnh (OCR).
              </p>
            </div>
          ) : (
            geminiKeys.map((item, idx) => {
              const isPrimary = idx === 0;
              const isTesting = testingKeyId === item.id;
              const cooldownRemaining = getCooldownRemainingSeconds(item, nowMs);
              const providerLabel = formatProviderLabel(item);
              const checkedLabel = formatTimestamp(item.lastCheckedAt, nowMs);
              const usedLabel = formatTimestamp(item.lastUsedAt, nowMs);

              return (
                <div
                  key={item.id}
                  className={cn(
                    'p-4 rounded-xl transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 border',
                    isPrimary
                      ? 'bg-[#0071e3]/[0.03] dark:bg-[#0071e3]/[0.05] border-[#0071e3]/25 shadow-2xs'
                      : 'bg-black/[0.02] dark:bg-white/[0.03] border-black/5 dark:border-white/5 hover:border-black/10 dark:hover:border-white/10',
                    !item.isActive && 'opacity-60'
                  )}
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-white">
                          {item.name}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#1d1d1f] dark:text-white border border-black/5 dark:border-white/5 tracking-wide">
                          <GeminiLogo className="w-3.5 h-3.5 shrink-0" />
                          <span className="uppercase font-semibold">{providerLabel}</span>
                        </span>

                        {!item.isActive ? (
                          <div className="apple-badge-base apple-badge-neutral text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <span>Đang tắt</span>
                          </div>
                        ) : item.status === 'active' ? (
                          <div className="apple-badge-base apple-badge-success text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <SFCheckmarkCircleFill size={11} className="shrink-0" />
                            <span>Hoạt động{item.model ? ` (${item.model})` : ''}</span>
                          </div>
                        ) : item.status === 'quota_exceeded' ? (
                          <div className="apple-badge-base apple-badge-warning text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <SFExclamationmarkTriangleFill size={11} className="shrink-0 text-amber-500" />
                            <span>
                              Hết hạn mức (429)
                              {cooldownRemaining > 0
                                ? ` • Hồi sau ${cooldownRemaining}s`
                                : ' • Sẵn sàng thử lại'}
                            </span>
                          </div>
                        ) : item.status === 'invalid' ? (
                          <div className="apple-badge-base bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <SFExclamationmarkTriangleFill size={11} className="shrink-0" />
                            <span>
                              Khóa không hợp lệ{item.httpStatus ? ` (${item.httpStatus})` : ''}
                            </span>
                          </div>
                        ) : item.status === 'error' ? (
                          <div className="apple-badge-base bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20 text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <SFExclamationmarkTriangleFill size={11} className="shrink-0" />
                            <span>
                              Lỗi kết nối{item.httpStatus ? ` (${item.httpStatus})` : ''}
                            </span>
                          </div>
                        ) : (
                          <div className="apple-badge-base apple-badge-neutral text-[11px] py-0.5 px-2.5 min-h-[22px]">
                            <span>Chưa kiểm tra</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <div className="font-mono text-[12px] text-[#1d1d1f] dark:text-white bg-white dark:bg-white/10 border border-black/10 dark:border-white/10 px-3 py-1.5 rounded-lg flex items-center gap-2 max-w-full overflow-hidden">
                          <span className="truncate">
                            {item.key.length > 10
                              ? `${item.key.substring(0, 6)}••••••••••••••••${item.key.slice(-4)}`
                              : '••••••••••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard
                                .writeText(item.key)
                                .then(() => toast.success('Đã sao chép khóa API!'))
                                .catch(() => toast.error('Không thể sao chép khóa API'));
                            }}
                            className="text-[#86868b] hover:text-[#0071e3] dark:hover:text-[#2997ff] p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                            title="Sao chép khóa API"
                          >
                            <SFSquareOnSquare size={13} />
                          </button>
                        </div>
                      </div>

                      {(item.statusMessage || checkedLabel || usedLabel) && (
                        <div className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] pt-0.5 space-y-0.5">
                          {item.statusMessage && (
                            <p className="break-words leading-snug">{item.statusMessage}</p>
                          )}
                          {(checkedLabel || usedLabel) && (
                            <p className="text-[11px] opacity-75 flex items-center gap-2 flex-wrap">
                              {checkedLabel && <span>Kiểm tra lúc {checkedLabel}</span>}
                              {checkedLabel && usedLabel && <span>•</span>}
                              {usedLabel && <span>Dùng gần nhất {usedLabel}</span>}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-center">
                      <button
                        type="button"
                        onClick={() => handleTestSingleGeminiKey(item)}
                        disabled={isTesting || isTestingAllKeys}
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[#1d1d1f] dark:text-white transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 disabled:opacity-50"
                        title="Kiểm tra thực tế khóa này"
                      >
                        <SFArrowClockwise size={13} className={isTesting ? 'animate-spin' : ''} />
                      </button>

                      {!isPrimary && (
                        <button
                          type="button"
                          onClick={(e) => {
                            triggerLiquidSpringClick(e.currentTarget);
                            handleSetPrimaryGeminiKey(item.id);
                          }}
                          className="w-8 h-8 rounded-full flex items-center justify-center bg-[#0071e3]/10 hover:bg-[#0071e3]/20 text-[#0071e3] dark:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95"
                          title="Đưa lên đầu danh sách (Làm khóa mặc định)"
                        >
                          <SFArrowUp size={13} />
                        </button>
                      )}

                      <AppleSwitch
                        checked={item.isActive}
                        onChange={() => handleToggleActiveGeminiKey(item.id, item.isActive)}
                        size="sm"
                        title={item.isActive ? 'Khóa đang BẬT (nhấp để tạm dừng)' : 'Khóa đang TẮT (nhấp để kích hoạt)'}
                      />

                      <button
                        type="button"
                        onClick={() => setKeyToDelete({ id: item.id, name: item.name })}
                        className="w-7 h-7 rounded-full text-[#86868b] hover:text-[#ff383c] hover:bg-red-500/10 flex items-center justify-center transition-colors cursor-pointer"
                        title="Xóa khóa này"
                      >
                        <SFTrash size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="pt-4 border-t border-[#e0e0e0] dark:border-white/10 space-y-3.5">
          <div className="flex items-center justify-between">
            <h4 className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
              <SFPlus size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Thêm khóa Google Gemini API</span>
            </h4>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline"
            >
              <SFKey size={12} />
              <span>Lấy khóa Gemini miễn phí (Google AI Studio) ↗</span>
            </a>
          </div>

          <div className="p-3.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/5 dark:border-white/5 space-y-2">
            <p className="text-[12px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
              <SFSparkles size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Cách lấy khóa Google Gemini API trong 3 bước:</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px] text-[#555558] dark:text-[#a1a1a6]">
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 1:</span>
                <p>Nhấp vào liên kết <strong>Google AI Studio</strong> ở góc trên và đăng nhập bằng tài khoản Google.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 2:</span>
                <p>Bấm nút <strong>Create API key</strong> (Tạo khóa API) rồi chọn tạo khóa mới cho dự án.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 3:</span>
                <p>Sao chép mã khóa từ Google AI Studio (bắt đầu bằng <strong>AIzaSy...</strong> hoặc <strong>AQ.Ab...</strong>), dán vào ô bên dưới và bấm <strong>Thêm khóa</strong>.</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
                <GeminiLogo className="w-4 h-4" />
              </div>
              <input
                type="password"
                value={newKeyInput}
                onChange={(e) => setNewKeyInput(e.target.value)}
                placeholder="Dán mã Google Gemini API Key (AIzaSy... hoặc AQ.Ab...)"
                className="w-full pl-9 pr-3.5 py-2 text-[13px] font-mono rounded-xl bg-white dark:bg-white/10 border border-black/15 dark:border-white/15 outline-none text-[#1d1d1f] dark:text-white placeholder-[#86868b] focus:border-[#0071e3] dark:focus:border-[#2997ff] transition-colors"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddGeminiKey();
                  }
                }}
              />
            </div>
            <Button
              variant="glassProminent"
              size="sm"
              onClick={handleAddGeminiKey}
              disabled={isAddingKey || !newKeyInput.trim()}
              icon={<SFPlus size={13} />}
              className="rounded-xl px-4 py-2"
            >
              {isAddingKey ? 'Đang thêm...' : 'Thêm khóa'}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDeleteDialog
        isOpen={Boolean(keyToDelete)}
        title="Xóa khóa API?"
        message="Hệ thống sẽ không thể sử dụng khóa API này để dự phòng khi gọi Google Gemini hoặc OCR nữa. Hành động này không thể hoàn tác."
        itemLabel={keyToDelete?.name}
        confirmText="Xóa khóa"
        cancelText="Hủy"
        onConfirm={() => {
          if (keyToDelete) {
            executeDeleteGeminiKey(keyToDelete.id, keyToDelete.name);
          }
        }}
        onCancel={() => setKeyToDelete(null)}
      />
    </div>
  );
});
