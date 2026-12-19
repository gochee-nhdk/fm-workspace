import axios, { AxiosError } from 'axios';
import toast from 'react-hot-toast';

declare module 'axios' {
  interface AxiosRequestConfig {
    suppressErrorToast?: boolean;
    showWakeupToast?: boolean;
    _retryCount?: number;
    _usedFallbackBaseUrl?: boolean;
  }
}

export const COLD_START_TIMEOUT_MS = 65000;
export const RENDER_WAKEUP_TOAST_ID = 'render-wakeup-toast';

export const resolveApiBaseUrl = (rawUrl?: string): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '/api';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '/api';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
};

const isProductionHttpsOrigin = (origin?: string): boolean => {
  if (!origin || !origin.startsWith('https://')) return false;
  try {
    const { hostname } = new URL(origin);
    return hostname !== 'localhost' && hostname !== '127.0.0.1';
  } catch {
    return false;
  }
};

/**
 * Prefer same-origin `/api` (Vercel Free Serverless, <1s cold start) on HTTPS production hosts
 * to eliminate Render Free 30–55s wake-up latency, falling back to `VITE_API_URL` only if needed.
 */
export const resolvePreferredApiBaseUrl = (rawUrl?: string, runtimeOrigin?: string): string => {
  if (isProductionHttpsOrigin(runtimeOrigin)) return '/api';
  return resolveApiBaseUrl(rawUrl);
};

export const getApiBaseUrl = (): string => {
  const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
  return resolvePreferredApiBaseUrl(import.meta.env?.VITE_API_URL, origin);
};

export const getFallbackApiBaseUrl = (): string | null => {
  const configured = resolveApiBaseUrl(import.meta.env?.VITE_API_URL);
  return configured !== '/api' ? configured : null;
};

export const api = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [2000, 4500];
const RAW_AXIOS_ERROR_RE = /^(network error|request failed with status code \d+|timeout of \d+ms exceeded)$/i;

const isIdempotentSmtpUrl = (url: string): boolean =>
  url.includes('/notifications/verify-smtp');

export const isSafeRetryableRequest = (
  method: string,
  url: string,
  hasResponse: boolean
): boolean => {
  const normalizedMethod = (method || 'get').toLowerCase();
  if (normalizedMethod === 'get') return true;
  if (normalizedMethod === 'post' && isIdempotentSmtpUrl(url)) return true;
  if (normalizedMethod === 'post' && !hasResponse && url.startsWith('/ai/')) return true;
  return false;
};

export const sanitizeUserErrorMessage = (
  message: string | undefined | null,
  fallback: string
): string => {
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed || RAW_AXIOS_ERROR_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
};

export const formatApiErrorMessage = (
  error: unknown,
  fallback = 'Không thể kết nối tới máy chủ. Vui lòng thử lại sau vài giây.'
): string => {
  const err = error as AxiosError<{ message?: string; error?: string }> | undefined;
  const serverMessage = err?.response?.data?.message;
  if (typeof serverMessage === 'string' && serverMessage.trim() && !RAW_AXIOS_ERROR_RE.test(serverMessage.trim())) {
    return serverMessage.trim();
  }

  const status = err?.response?.status;
  const code = String(err?.code || '');
  const rawMessage = String(err?.message || '');

  if (status !== undefined && RETRYABLE_STATUSES.has(status)) {
    return 'Máy chủ đang khởi động lại (Render Free), vui lòng chờ 10–20 giây rồi bấm thử lại.';
  }
  if (status === 429) {
    return 'Bạn đang gửi quá nhiều yêu cầu. Vui lòng đợi ít phút rồi thử lại.';
  }
  if (status !== undefined && status >= 500) {
    return 'Máy chủ đang gặp sự cố tạm thời. Vui lòng thử lại sau ít phút.';
  }

  if (code === 'ECONNABORTED' || /timeout/i.test(rawMessage)) {
    return 'Máy chủ phản hồi quá lâu (có thể đang khởi động từ chế độ ngủ). Vui lòng đợi vài giây rồi thử lại.';
  }

  if (!err?.response || code === 'ERR_NETWORK' || /network error/i.test(rawMessage)) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'Thiết bị đang mất kết nối Internet. Vui lòng kiểm tra lại mạng và thử lại.';
    }
    return 'Không thể kết nối tới máy chủ gửi thư (máy chủ có thể đang khởi động trong 30–55 giây hoặc mạng bị gián đoạn). Vui lòng chờ vài giây rồi thử lại.';
  }

  return sanitizeUserErrorMessage(rawMessage, fallback);
};

api.interceptors.response.use(
  (response) => {
    toast.dismiss(RENDER_WAKEUP_TOAST_ID);
    return response;
  },
  async (error: AxiosError<any>) => {
    const config = error.config;
    const status = error.response?.status;
    const method = (config?.method || 'get').toLowerCase();
    const isNetworkOrColdStart = !error.response || (status !== undefined && RETRYABLE_STATUSES.has(status));

    const suppressErrorToast = Boolean(
      config?.suppressErrorToast ||
      config?.headers?.['X-Suppress-Error-Toast'] ||
      config?.headers?.['x-suppress-error-toast']
    );

    // Same-origin '/api' fallback: if Vercel Serverless '/api' is absent (404) or unreachable and VITE_API_URL is set, fall back once
    if (
      config &&
      !config._usedFallbackBaseUrl &&
      !config.signal?.aborted &&
      (config.baseURL === '/api' || (!config.baseURL && api.defaults.baseURL === '/api')) &&
      (status === 404 || !error.response)
    ) {
      const fallbackBase = getFallbackApiBaseUrl();
      if (fallbackBase) {
        const url = String(config.url || '');
        const isSafeFallback = status === 404 || isSafeRetryableRequest(method, url, Boolean(error.response));
        if (isSafeFallback) {
          config._usedFallbackBaseUrl = true;
          config.baseURL = fallbackBase;
          return api.request(config);
        }
      }
    }

    // Retry transient network / Render Free cold-start errors with backoff
    if (config && isNetworkOrColdStart && !config.signal?.aborted) {
      const url = String(config.url || '');
      const isIdempotentSmtp = isIdempotentSmtpUrl(url);
      const isRetryableMethod = isSafeRetryableRequest(method, url, Boolean(error.response));
      const retryCount = config._retryCount || 0;

      if (isRetryableMethod && retryCount < RETRY_DELAYS_MS.length) {
        config._retryCount = retryCount + 1;
        if (isIdempotentSmtp && (!config.timeout || config.timeout < COLD_START_TIMEOUT_MS)) {
          config.timeout = COLD_START_TIMEOUT_MS;
        }
        if (retryCount === 0 && (config.showWakeupToast || (isIdempotentSmtp && !suppressErrorToast))) {
          toast.loading(
            'Máy chủ đang khởi động lại (Render Free, khoảng 30–55 giây), đang tự động thử lại…',
            {
              id: RENDER_WAKEUP_TOAST_ID,
              duration: COLD_START_TIMEOUT_MS,
            }
          );
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[retryCount]));
        return api.request(config);
      }
    }

    toast.dismiss(RENDER_WAKEUP_TOAST_ID);

    if (!suppressErrorToast) {
      if (status && RETRYABLE_STATUSES.has(status)) {
        toast.error('Máy chủ đang khởi động lại, vui lòng thử lại sau vài giây.');
      } else if (status && status >= 500) {
        toast.error('Lỗi hệ thống máy chủ. Vui lòng thử lại sau.');
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Fire-and-forget early warm-up ping to wake up Render Free instance on app launch.
 */
let warmupDispatched = false;
export const warmupBackend = (): void => {
  if (warmupDispatched || typeof window === 'undefined') return;
  // Same-origin '/api' runs on Vercel Serverless (no /api/health endpoint, no Render cold-start)
  if (getApiBaseUrl() === '/api') {
    warmupDispatched = true;
    return;
  }
  warmupDispatched = true;
  api
    .get('/health', { suppressErrorToast: true, timeout: COLD_START_TIMEOUT_MS })
    .catch(() => {
      // Non-blocking warm-up; ignore errors if offline
    });
};
