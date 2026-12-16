import axios, { AxiosError } from 'axios';
import toast from 'react-hot-toast';

declare module 'axios' {
  interface AxiosRequestConfig {
    suppressErrorToast?: boolean;
    _retryCount?: number;
  }
}

export const resolveApiBaseUrl = (rawUrl?: string): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '/api';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '/api';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
};

export const getApiBaseUrl = (): string => {
  return resolveApiBaseUrl(import.meta.env?.VITE_API_URL);
};

export const api = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [1500, 4000];

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<any>) => {
    const config = error.config;
    const status = error.response?.status;
    const method = (config?.method || 'get').toLowerCase();
    const isNetworkOrColdStart = !error.response || (status !== undefined && RETRYABLE_STATUSES.has(status));

    // Retry transient network / Render cold-start errors on safe/idempotent requests
    if (config && isNetworkOrColdStart && !config.signal?.aborted) {
      const url = String(config.url || '');
      const isRetryableMethod =
        method === 'get' ||
        (method === 'post' && !error.response && (url.startsWith('/ai/') || url.includes('verify-smtp')));
      const retryCount = config._retryCount || 0;

      if (isRetryableMethod && retryCount < RETRY_DELAYS_MS.length) {
        config._retryCount = retryCount + 1;
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[retryCount]));
        return api.request(config);
      }
    }

    const suppressErrorToast = Boolean(
      config?.suppressErrorToast ||
      config?.headers?.['X-Suppress-Error-Toast'] ||
      config?.headers?.['x-suppress-error-toast']
    );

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
  warmupDispatched = true;
  api
    .get('/health', { suppressErrorToast: true, timeout: 15000 })
    .catch(() => {
      // Non-blocking warm-up; ignore errors if offline
    });
};
