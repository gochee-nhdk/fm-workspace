import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind CSS class names, resolving conflicts correctly */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format bytes into a human-readable string.
 * @example formatBytes(1536) → "1.5 KB"
 */
export function formatBytes(bytes: number, decimals: number = 1): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const value = parseFloat((bytes / Math.pow(k, i)).toFixed(decimals));
  return `${value} ${sizes[i]}`;
}

/**
 * Sanitize external URLs to prevent javascript:, vbscript:, data:, file:, blob:, or malicious protocol execution.
 * Only allows http:, https:, mailto:, and tel: protocols.
 * Defends against whitespace evasion, control character insertion, HTML entity encoding, and malformed schemes.
 */
export function sanitizeUrl(url: string | null | undefined): string {
  if (!url || typeof url !== 'string') return '';

  // Strip invisible ASCII control characters, null bytes, backspaces, and zero-width spaces
  const clean = url
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '')
    .trim();

  if (!clean) return '';

  // Decode common HTML & URL-encoded entities in the scheme portion to prevent bypasses like java%0ascript: or &#x6a;avascript:
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  const normalized = decoded.replace(/&#([xX][0-9a-fA-F]+|[0-9]+);?/g, (_, hexOrDec) => {
    try {
      const code = hexOrDec.startsWith('x') || hexOrDec.startsWith('X')
        ? parseInt(hexOrDec.slice(1), 16)
        : parseInt(hexOrDec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    } catch {
      return '';
    }
  });

  const lower = normalized.toLowerCase().replace(/[\u0000-\u001F\s]+/g, '');

  // Explicitly block dangerous schemes
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('file:')
  ) {
    return '';
  }

  // Safe explicitly allowed protocols
  if (/^https?:\/\//i.test(clean) || /^mailto:/i.test(clean) || /^tel:/i.test(clean)) {
    return clean;
  }

  // If protocol-relative url starts with //, ensure https:
  if (clean.startsWith('//')) {
    return `https:${clean}`;
  }

  return `https://${clean}`;
}

/**
 * Translate raw browser/network/HTTP technical error messages into clear Vietnamese user-facing messages.
 * Preserves messages that are already localized in Vietnamese.
 */
export function formatUserError(err: unknown, fallbackVi: string): string {
  const raw =
    (err as { response?: { data?: { message?: string } }; message?: string })?.response?.data?.message ||
    (err instanceof Error ? err.message : typeof err === 'string' ? err : '');
  const trimmed = String(raw || '').trim();
  if (!trimmed) return fallbackVi;

  // Already contains Vietnamese diacritics — safe to show directly
  if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(trimmed)) {
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (lower.includes('failed to fetch') || lower.includes('network error') || lower.includes('err_network')) {
    return 'Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.';
  }
  if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('econnaborted')) {
    return 'Yêu cầu quá thời gian chờ. Vui lòng thử lại sau giây lát.';
  }
  if (lower.includes('quotaexceeded') || lower.includes('quota')) {
    return 'Bộ nhớ trình duyệt đã đầy. Vui lòng dọn bớt tệp đính kèm hoặc sao lưu rồi thử lại.';
  }
  if (lower.includes('status code 401') || lower.includes('unauthorized')) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (lower.includes('status code 403') || lower.includes('forbidden')) {
    return 'Bạn không có quyền thực hiện thao tác này.';
  }
  if (lower.includes('status code 413') || lower.includes('payload too large')) {
    return 'Dữ liệu gửi lên vượt quá dung lượng cho phép.';
  }
  if (lower.includes('status code 429') || lower.includes('too many requests')) {
    return 'Bạn thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.';
  }
  if (lower.includes('status code 5') || lower.includes('internal server error')) {
    return 'Máy chủ đang gặp sự cố tạm thời. Vui lòng thử lại sau.';
  }

  return fallbackVi;
}
