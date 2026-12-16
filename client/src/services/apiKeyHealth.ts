import { api } from '@/lib/api';
import {
  getGeminiKeysPool,
  updateGeminiKey,
  detectProvider,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  API_KEY_HEALTH_EVENT,
  type GeminiKeyItem,
  type GeminiKeyStatus,
  type AIProvider,
} from './writingToolsService';

export interface KeyProbeResult {
  success: boolean;
  status: Exclude<GeminiKeyStatus, 'checking' | 'unchecked'>;
  message: string;
  model?: string;
  provider: AIProvider;
  latencyMs: number;
}

export interface FeatureCapabilitySummary {
  writingTools: { ready: boolean; label: string; detail: string };
  imageOcr: { ready: boolean; label: string; detail: string };
  liveTextRefine: { ready: boolean; label: string; detail: string };
}

const PROBE_TIMEOUT_MS = 10_000;
const FALLBACK_FLASH_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
const MAX_CONCURRENT_PROBES = 3;
const AUTO_SCAN_STALE_MS = 2 * 60 * 1000; // 2 min on visibility return
const QUOTA_COOLDOWN_MS = 60 * 1000; // 60s before re-probing 429

const inFlightProbes = new Map<string, Promise<KeyProbeResult>>();

function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = PROBE_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function isVertexExpressKey(cleanKey: string): boolean {
  return cleanKey.startsWith('AQ.');
}

function isGeminiCapableKey(item: GeminiKeyItem): boolean {
  const k = item.key.trim();
  if (!k || k.includes('••••')) return false;
  if (item.provider === 'gemini') return true;
  if (k.startsWith('AIzaSy') || k.startsWith('AQ.')) return true;
  return !k.startsWith('sk-');
}

async function probeGeminiDirect(cleanKey: string): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  let candidateModels = [...FALLBACK_FLASH_MODELS];

  // Step 1: ListModels via x-goog-api-key header (never put key in URL query string)
  if (!isVertexExpressKey(cleanKey)) {
    try {
      const listRes = await fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': cleanKey },
      });

      if (listRes.ok) {
        const data = await listRes.json().catch(() => ({}));
        const supported = (data.models || [])
          .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m: any) => String(m.name || '').replace(/^models\//, ''))
          .filter((name: string) => isStableFlashGeminiModel(name));

        if (supported.length > 0) {
          candidateModels = sortGeminiModelsNewestFirst(supported).slice(0, 2);
        }
      } else if (listRes.status === 429) {
        return {
          success: false,
          status: 'quota_exceeded',
          provider: 'gemini',
          latencyMs: Date.now() - startedAt,
          message: 'Khóa đã chạm hạn mức tần suất (429 Too Many Requests).',
        };
      } else if (listRes.status === 400 || listRes.status === 401 || listRes.status === 403) {
        const errData = await listRes.json().catch(() => ({}));
        const errMsg = String(errData.error?.message || `HTTP ${listRes.status}`);
        if (listRes.status === 401 || listRes.status === 403 || /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
          return {
            success: false,
            status: 'invalid',
            provider: 'gemini',
            latencyMs: Date.now() - startedAt,
            message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
          };
        }
      }
    } catch (_) {
      // Network/CORS failure on ListModels -> continue to inference probe / backend fallback
    }
  }

  // Step 2: Real 1-token generateContent inference probe to confirm live quota
  const endpoints = isVertexExpressKey(cleanKey)
    ? [
        (m: string) =>
          `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
        (m: string) =>
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      ]
    : [
        (m: string) =>
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      ];

  let sawQuota = false;
  let sawInvalid = false;
  let sawNetwork = false;
  let lastErrMsg = '';

  for (const buildUrl of endpoints) {
    for (const model of candidateModels) {
      try {
        const is25 = /^gemini-2\.5/i.test(model);
        const res = await fetchWithTimeout(buildUrl(model), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'OK' }] }],
            generationConfig: {
              maxOutputTokens: 1,
              ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
        });

        if (res.ok) {
          const latencyMs = Date.now() - startedAt;
          try {
            localStorage.setItem('gemini_preferred_model', model);
          } catch (_) {}
          return {
            success: true,
            status: 'active',
            provider: 'gemini',
            model,
            latencyMs,
            message: `Hoạt động thực tế (${model} • ${latencyMs}ms)`,
          };
        }

        if (res.status === 429) {
          sawQuota = true;
          lastErrMsg = 'Khóa đã hết hạn mức (Quota 429) — Hệ thống tự chuyển sang khóa dự phòng.';
          continue;
        }

        const errData = await res.json().catch(() => ({}));
        const errMsg = String(errData.error?.message || `HTTP ${res.status}`);
        lastErrMsg = errMsg;

        if (
          res.status === 401 ||
          res.status === 403 ||
          /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)
        ) {
          sawInvalid = true;
          break;
        }
      } catch (err: any) {
        sawNetwork = true;
        lastErrMsg = err?.name === 'AbortError' ? 'Quá thời gian phản hồi (Timeout 10s)' : err?.message || 'Lỗi kết nối mạng';
      }
    }
  }

  const latencyMs = Date.now() - startedAt;
  if (sawQuota) {
    return {
      success: false,
      status: 'quota_exceeded',
      provider: 'gemini',
      latencyMs,
      message: lastErrMsg,
    };
  }
  if (sawInvalid) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs,
      message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
    };
  }
  return {
    success: false,
    status: sawNetwork ? 'network_error' : 'invalid',
    provider: 'gemini',
    latencyMs,
    message: sawNetwork
      ? `Lỗi kết nối mạng (${lastErrMsg}) — Không phải do sai khóa.`
      : `Không thể xác thực khóa Gemini: ${lastErrMsg || 'Lỗi không xác định'}`,
  };
}

async function probeViaBackend(cleanKey: string, provider: AIProvider): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  try {
    const res = await api.post(
      '/ai/verify-key',
      { apiKey: cleanKey, provider },
      { suppressErrorToast: true, timeout: PROBE_TIMEOUT_MS + 5000 }
    );
    const latencyMs = res.data?.latencyMs ?? Date.now() - startedAt;
    if (res.data?.success) {
      return {
        success: true,
        status: 'active',
        provider: res.data?.provider || provider,
        model: res.data?.model,
        latencyMs,
        message: res.data?.message || `Hoạt động thực tế (${res.data?.model || provider})`,
      };
    }
    const status: KeyProbeResult['status'] =
      res.data?.status === 'quota_exceeded'
        ? 'quota_exceeded'
        : res.data?.status === 'network_error'
        ? 'network_error'
        : 'invalid';
    return {
      success: false,
      status,
      provider: res.data?.provider || provider,
      model: res.data?.model,
      latencyMs,
      message: res.data?.message || 'Xác thực API Key thất bại.',
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const httpStatus = err?.response?.status;
    const serverStatus = err?.response?.data?.status;
    const serverMsg = err?.response?.data?.message;

    if (httpStatus === 429 || serverStatus === 'quota_exceeded') {
      return {
        success: false,
        status: 'quota_exceeded',
        provider,
        latencyMs,
        message: serverMsg || 'Khóa đã hết hạn mức (429).',
      };
    }
    if (!err?.response || httpStatus >= 500 || err?.code === 'ERR_NETWORK' || err?.code === 'ECONNABORTED') {
      return {
        success: false,
        status: 'network_error',
        provider,
        latencyMs,
        message: serverMsg || 'Không thể kết nối máy chủ kiểm tra (lỗi mạng hoặc Render đang khởi động).',
      };
    }
    return {
      success: false,
      status: 'invalid',
      provider,
      latencyMs,
      message: serverMsg || 'Khóa API không hợp lệ.',
    };
  }
}

async function probeOpenAiOrDeepSeek(cleanKey: string, provider: 'openai' | 'deepseek'): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  const isOpenAi = provider === 'openai';
  const url = isOpenAi
    ? 'https://api.openai.com/v1/chat/completions'
    : 'https://api.deepseek.com/chat/completions';
  const model = isOpenAi ? 'gpt-4o-mini' : 'deepseek-chat';

  try {
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'OK' }],
        max_tokens: 1,
      }),
    });
    const latencyMs = Date.now() - startedAt;
    if (res.ok) {
      return {
        success: true,
        status: 'active',
        provider,
        model,
        latencyMs,
        message: `Hoạt động thực tế (${model} • ${latencyMs}ms)`,
      };
    }
    if (res.status === 429) {
      return {
        success: false,
        status: 'quota_exceeded',
        provider,
        model,
        latencyMs,
        message: `Hết hạn mức ${isOpenAi ? 'OpenAI' : 'DeepSeek'} (429).`,
      };
    }
    const errData = await res.json().catch(() => ({}));
    return {
      success: false,
      status: 'invalid',
      provider,
      latencyMs,
      message: errData.error?.message || `Xác thực thất bại (HTTP ${res.status})`,
    };
  } catch (err: any) {
    return {
      success: false,
      status: 'network_error',
      provider,
      latencyMs: Date.now() - startedAt,
      message: err?.name === 'AbortError' ? 'Quá thời gian phản hồi (Timeout)' : 'Lỗi kết nối mạng',
    };
  }
}

/**
 * Probe a single API key with in-flight deduplication and real quota verification.
 */
export async function probeKeyRealtime(key: string): Promise<KeyProbeResult> {
  const cleanKey = (key || '').trim();
  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs: 0,
      message: 'Khóa API đang để trống.',
    };
  }
  if (cleanKey.includes('••••')) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs: 0,
      message: 'Khóa đang bị ẩn. Vui lòng nhập lại khóa đầy đủ.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      success: false,
      status: 'network_error',
      provider: detectProvider(cleanKey),
      latencyMs: 0,
      message: 'Thiết bị đang ngoại tuyến (Offline). Sẽ tự kiểm tra lại khi có mạng.',
    };
  }

  const existing = inFlightProbes.get(cleanKey);
  if (existing) return existing;

  const provider = detectProvider(cleanKey);
  const promise = (async (): Promise<KeyProbeResult> => {
    if (provider === 'claude') {
      return probeViaBackend(cleanKey, 'claude');
    }
    if (provider === 'openai' || provider === 'deepseek') {
      const direct = await probeOpenAiOrDeepSeek(cleanKey, provider);
      if (direct.status === 'network_error') {
        const proxy = await probeViaBackend(cleanKey, provider);
        if (proxy.status !== 'network_error') return proxy;
      }
      return direct;
    }

    // Gemini / Vertex Express (AQ.)
    const direct = await probeGeminiDirect(cleanKey);
    if (direct.status === 'network_error' || (isVertexExpressKey(cleanKey) && !direct.success)) {
      const proxy = await probeViaBackend(cleanKey, 'gemini');
      if (proxy.status !== 'network_error') return proxy;
    }
    return direct;
  })().finally(() => {
    inFlightProbes.delete(cleanKey);
  });

  inFlightProbes.set(cleanKey, promise);
  return promise;
}

/**
 * Probe a specific key item in the pool and immediately persist live status + UI event.
 */
export async function probePoolItemRealtime(keyId: string): Promise<KeyProbeResult | null> {
  const item = getGeminiKeysPool().find((k) => k.id === keyId);
  if (!item) return null;

  updateGeminiKey(keyId, { status: 'checking' });
  const res = await probeKeyRealtime(item.key);

  updateGeminiKey(keyId, {
    status: res.status,
    statusMessage: res.message,
    model: res.model || item.model,
    provider: res.provider || item.provider || detectProvider(item.key),
    latencyMs: res.latencyMs,
    lastCheckedAt: new Date().toISOString(),
  });
  return res;
}

/**
 * Probe all keys in the pool with bounded concurrency (max 3) and live per-item updates.
 */
export async function probeAllKeysRealtime(options?: { onlyActive?: boolean; onlyStale?: boolean }): Promise<GeminiKeyItem[]> {
  const pool = getGeminiKeysPool();
  const now = Date.now();
  const targets = pool.filter((item) => {
    if (options?.onlyActive && !item.isActive) return false;
    if (options?.onlyStale && item.lastCheckedAt) {
      const age = now - new Date(item.lastCheckedAt).getTime();
      if (item.status === 'active' && age < AUTO_SCAN_STALE_MS) return false;
      if (item.status === 'quota_exceeded' && age < QUOTA_COOLDOWN_MS) return false;
    }
    return true;
  });

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const target = targets[cursor++];
      if (!target) break;
      await probePoolItemRealtime(target.id);
    }
  };

  const workerCount = Math.min(MAX_CONCURRENT_PROBES, targets.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return getGeminiKeysPool();
}

/**
 * Compute per-feature AI readiness from the current key pool.
 */
export function getFeatureCapabilities(pool: GeminiKeyItem[]): FeatureCapabilitySummary {
  const enabledKeys = pool.filter((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
  const readyAny = enabledKeys.filter((k) => k.status === 'active' || k.status === 'unchecked');
  const readyGemini = readyAny.filter(isGeminiCapableKey);
  const quotaOnlyAny = enabledKeys.length > 0 && enabledKeys.every((k) => k.status === 'quota_exceeded');
  const quotaOnlyGemini = enabledKeys.filter(isGeminiCapableKey).length > 0 && readyGemini.length === 0;

  return {
    writingTools: readyAny.length > 0
      ? {
          ready: true,
          label: 'Sẵn sàng (AI)',
          detail: `${readyAny.length} khóa khả dụng cho 9 công cụ soạn thảo`,
        }
      : {
          ready: false,
          label: quotaOnlyAny ? 'Đang hết quota' : 'Chế độ Offline',
          detail: quotaOnlyAny
            ? 'Tất cả khóa đã chạm 429 — tự động dùng xử lý nội bộ'
            : 'Chưa có khóa hoạt động — đang dùng bộ xử lý offline dự phòng',
        },
    imageOcr: readyGemini.length > 0
      ? {
          ready: true,
          label: 'Sẵn sàng (Gemini Vision)',
          detail: `${readyGemini.length} khóa Gemini hỗ trợ quét ảnh tốc độ cao`,
        }
      : {
          ready: false,
          label: quotaOnlyGemini ? 'Hết quota Gemini' : 'Cần khóa Gemini',
          detail: 'Quét ảnh chính xác cao yêu cầu ít nhất 1 khóa Google Gemini (AIzaSy... / AQ...)',
        },
    liveTextRefine: readyGemini.length > 0
      ? {
          ready: true,
          label: 'Tesseract + AI Refine',
          detail: 'Tự động hiệu đính dấu tiếng Việt & mã PO bằng Gemini Flash',
        }
      : {
          ready: false,
          label: 'Chỉ Tesseract Offline',
          detail: 'Vẫn quét chữ offline trên ảnh nhưng không tự hiệu đính chính tả bằng AI',
        },
  };
}

/**
 * Start background real-time health monitor:
 * - Scans active keys 3s after app boot (non-blocking)
 * - Re-scans stale / errored keys when returning to tab (visibilitychange) or coming back online
 */
export function startApiKeyHealthMonitor(): () => void {
  if (typeof window === 'undefined') return () => {};

  const bootTimer = window.setTimeout(() => {
    if (getGeminiKeysPool().length > 0) {
      probeAllKeysRealtime({ onlyActive: true, onlyStale: true }).catch(() => {});
    }
  }, 3000);

  const handleVisibility = () => {
    if (document.visibilityState === 'visible' && getGeminiKeysPool().length > 0) {
      probeAllKeysRealtime({ onlyActive: true, onlyStale: true }).catch(() => {});
    }
  };

  const handleOnline = () => {
    if (getGeminiKeysPool().length > 0) {
      probeAllKeysRealtime({ onlyActive: true }).catch(() => {});
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('online', handleOnline);

  return () => {
    window.clearTimeout(bootTimer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('online', handleOnline);
  };
}

export { API_KEY_HEALTH_EVENT };
