import axios, { AxiosError } from 'axios';
import toast from 'react-hot-toast';

declare module 'axios' {
  interface AxiosRequestConfig {
    suppressErrorToast?: boolean;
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
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json'
  }
});

let refreshPromise: Promise<string | null> | null = null;

async function attemptSilentRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = axios
    .post(`${getApiBaseUrl()}/auth/refresh`, {}, { withCredentials: true, timeout: 10000 })
    .then((res) => {
      const nextToken = res.data?.token || res.data?.data?.token || null;
      if (nextToken && typeof localStorage !== 'undefined') {
        localStorage.setItem('token', nextToken);
      }
      return nextToken;
    })
    .catch(() => null)
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

// Request interceptor to attach real JWT token if available (in addition to HttpOnly cookie)
api.interceptors.request.use((config) => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  if (token && token !== 'cloud-web-session' && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<any>) => {
    const originalConfig = error.config as (AxiosError['config'] & { _retried?: boolean }) | undefined;
    const suppressErrorToast = Boolean(
      originalConfig?.suppressErrorToast ||
      originalConfig?.headers?.['X-Suppress-Error-Toast'] ||
      originalConfig?.headers?.['x-suppress-error-toast']
    );

    if (
      error.response?.status === 401 &&
      originalConfig &&
      !originalConfig._retried &&
      !String(originalConfig.url || '').includes('/auth/refresh') &&
      !String(originalConfig.url || '').includes('/auth/login')
    ) {
      originalConfig._retried = true;
      const refreshedToken = await attemptSilentRefresh();
      if (refreshedToken) {
        if (originalConfig.headers) {
          originalConfig.headers.Authorization = `Bearer ${refreshedToken}`;
        }
        return api.request(originalConfig);
      }
    }

    if (error.response?.status === 401) {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('fm:auth-unauthorized'));
      }
    } else if (error.response?.status === 403) {
      if (!suppressErrorToast) {
        toast.error('Bạn không có quyền thực hiện hành động này.');
      }
    } else if (error.response?.status && error.response.status >= 500) {
      if (!suppressErrorToast) {
        toast.error('Lỗi hệ thống máy chủ. Vui lòng thử lại sau.');
      }
    }
    return Promise.reject(error);
  }
);
