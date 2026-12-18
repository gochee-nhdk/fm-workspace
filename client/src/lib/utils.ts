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
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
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

  // Decode common HTML numeric entities in the scheme portion to prevent bypasses like &#x6a;avascript: or &#106;avascript:
  const normalized = clean.replace(/&#([xX][0-9a-fA-F]+|[0-9]+);?/g, (_, hexOrDec: string) => {
    try {
      const code = hexOrDec.startsWith('x') || hexOrDec.startsWith('X')
        ? parseInt(hexOrDec.slice(1), 16)
        : parseInt(hexOrDec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    } catch {
      return '';
    }
  });

  const lower = normalized.toLowerCase().replace(/\s+/g, '');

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
