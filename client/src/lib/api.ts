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
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request interceptor to attach real JWT token if available
api.interceptors.request.use((config) => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  if (token && token !== 'cloud-web-session' && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError<any>) => {
    const suppressErrorToast = Boolean(
      error.config?.suppressErrorToast ||
      error.config?.headers?.['X-Suppress-Error-Toast'] ||
      error.config?.headers?.['x-suppress-error-toast']
    );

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
