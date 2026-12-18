import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { z } from 'zod';

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);
const HEADER_INJECTION_RE = /[\r\n\0\u0085\u2028\u2029]/;
const VERCEL_APP_ORIGIN_RE = /^https:\/\/fm-workspace(?:-[a-z0-9-]+)?\.vercel\.app$/i;
const SAFE_HOST_HEADER_RE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;
const RATE_LIMIT_BUCKETS = new Map();
const MAX_RATE_LIMIT_KEYS = 1000;

function isHostedEnvironment() {
  return (
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.VERCEL_ENV) ||
    Boolean(process.env.RENDER) ||
    process.env.NODE_ENV === 'production'
  );
}

function containsHeaderInjection(val) {
  return typeof val === 'string' && HEADER_INJECTION_RE.test(val);
}

function sanitizeHeaderValue(val) {
  return String(val || '')
    .replace(/[\r\n\0\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ')
    .trim();
}

function escapeHtml(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

function normalizeOrigin(url) {
  if (!url || typeof url !== 'string' || HEADER_INJECTION_RE.test(url)) return '';
  return url.trim().replace(/\/+$/, '');
}

function evaluateOrigin(req) {
  const origin = req.headers?.origin;
  const host =
    typeof req.headers?.host === 'string' && SAFE_HOST_HEADER_RE.test(req.headers.host)
      ? req.headers.host
      : '';
  const hosted = isHostedEnvironment();

  const envOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(normalizeOrigin)
      .filter(Boolean)
  );
  for (const candidate of [
    process.env.CLIENT_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
    'https://fm-workspace.vercel.app',
  ]) {
    const norm = normalizeOrigin(candidate);
    if (norm) envOrigins.add(norm);
  }

  let isAllowedOrigin = false;
  let safeNormalizedOrigin = '';
  if (!origin) {
    isAllowedOrigin = !hosted;
  } else {
    safeNormalizedOrigin = normalizeOrigin(origin);
    if (safeNormalizedOrigin) {
      const matchesSameHost =
        Boolean(host) &&
        (safeNormalizedOrigin === `https://${host}` ||
          (!hosted && safeNormalizedOrigin === `http://${host}`));
      const matchesLocalDev =
        !hosted && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(safeNormalizedOrigin);
      const matchesVercelApp = VERCEL_APP_ORIGIN_RE.test(safeNormalizedOrigin);
      if (
        envOrigins.has(safeNormalizedOrigin) ||
        matchesVercelApp ||
        matchesSameHost ||
        matchesLocalDev
      ) {
        isAllowedOrigin = true;
      }
    }
  }

  return { isAllowedOrigin, safeNormalizedOrigin, hasOrigin: Boolean(origin), hosted };
}

function applyHeaders(req, res) {
  const result = evaluateOrigin(req);
  if (result.isAllowedOrigin && result.safeNormalizedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', result.safeNormalizedOrigin);
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, X-Requested-With, X-Suppress-Error-Toast'
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  return result;
}

function checkRateLimit(req, res, bucket, { max = 20, windowMs = 10 * 60 * 1000 } = {}) {
  const fwd = req.headers?.['x-forwarded-for'];
  const ip =
    typeof fwd === 'string' && fwd.length > 0
      ? fwd
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .pop() || 'unknown'
      : req.socket?.remoteAddress || 'unknown';

  const key = `${bucket}:${ip}`;
  const now = Date.now();
  if (RATE_LIMIT_BUCKETS.size >= MAX_RATE_LIMIT_KEYS) {
    for (const [k, v] of RATE_LIMIT_BUCKETS.entries()) {
      if (v.resetAt <= now) RATE_LIMIT_BUCKETS.delete(k);
    }
  }
  let entry = RATE_LIMIT_BUCKETS.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    RATE_LIMIT_BUCKETS.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > max) {
    res.status(429).json({
      success: false,
      error: 'TooManyRequests',
      message: 'Bạn đang gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
    });
    return false;
  }
  return true;
}

const noHeaderInjectionString = (maxLen, label) =>
  z
    .string()
    .max(maxLen)
    .refine(
      (val) => !containsHeaderInjection(val),
      `${label} chứa ký tự điều khiển dòng không hợp lệ`
    );

const smtpPortSchema = z.coerce
  .number()
  .int()
  .refine(
    (p) => ALLOWED_SMTP_PORTS.has(p),
    'Cổng SMTP không được hỗ trợ (chỉ chấp nhận 25, 465, 587, 2525)'
  );

const smtpHostSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (h) =>
      !h ||
      (/^[a-zA-Z0-9.-]+$/.test(h) && !h.includes('..') && !h.startsWith('-') && !h.endsWith('-')),
    'Tên máy chủ SMTP chứa ký tự không hợp lệ'
  );

const verifySmtpSchema = z.object({
  user: noHeaderInjectionString(254, 'Email SMTP').pipe(
    z.string().trim().email('Email SMTP không hợp lệ')
  ),
  pass: z.string().min(1, 'Vui lòng cung cấp Mật khẩu ứng dụng (Google App Password).').max(200),
  host: smtpHostSchema.optional(),
  port: smtpPortSchema.optional(),
  senderName: noHeaderInjectionString(150, 'Tên người gửi')
    .transform((s) => s.trim())
    .optional(),
});

const sendEmailSchema = z.object({
  to: noHeaderInjectionString(254, 'Email người nhận').pipe(
    z.string().trim().email('Địa chỉ email người nhận không hợp lệ')
  ),
  subject: noHeaderInjectionString(500, 'Tiêu đề email')
    .transform((s) => s.trim())
    .optional(),
  content: z.string().max(50000).optional(),
  noteTitle: z.string().max(500).optional(),
  taskText: z.string().max(5000).optional(),
  dueAt: z.string().max(100).nullish(),
  smtpConfig: z
    .object({
      user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email()),
      pass: z.string().min(1).max(200),
      host: smtpHostSchema.optional(),
      port: smtpPortSchema.optional(),
      senderName: noHeaderInjectionString(150, 'Tên người gửi')
        .transform((s) => s.trim())
        .optional(),
    })
    .optional(),
});

function isPrivateOrReservedIPv4Octets(a, b, c, d) {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) {
    return true;
  }
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function expandIPv6(ip) {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone || !withoutZone.includes(':')) return null;

  let working = withoutZone;
  const lastColon = working.lastIndexOf(':');
  const tail = working.slice(lastColon + 1);
  if (tail.includes('.')) {
    if (!net.isIPv4(tail)) return null;
    const octets = tail.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${high}:${low}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const right = doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];

  let groups;
  if (doubleColonParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function isAlternativeIpNotation(host) {
  const clean = String(host || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!clean) return false;
  if (/^(0x[0-9a-f]+|\d+)$/.test(clean)) return true;
  const parts = clean.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|\d+)$/.test(p))) {
    const isStandardDecimalIPv4 =
      parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
    if (!isStandardDecimalIPv4) return true;
  }
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleaned)) {
    const [a, b, c, d] = cleaned.split('.').map(Number);
    return isPrivateOrReservedIPv4Octets(a, b, c, d);
  }
  const withoutZone = cleaned.split('%')[0];
  if (net.isIPv6(withoutZone)) {
    const g = expandIPv6(withoutZone);
    if (!g) return true;
    const allZeroFirst5 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 0) return true;
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true;
    if (allZeroFirst5 && g[5] === 0xffff) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    if (allZeroFirst5 && g[5] === 0) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
        return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
      }
      if (g[2] === 0x0001) return true;
    }
    if (g[0] === 0x2002) {
      if (isPrivateOrReservedIPv4Octets(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff)) {
        return true;
      }
    }
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

async function assertSafeSmtpHost(host) {
  const normalized = String(host || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
  if (
    !normalized ||
    normalized === 'localhost' ||
    normalized === 'metadata' ||
    normalized === 'instance-data' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.arpa')
  ) {
    return { safe: false, reason: 'Máy chủ SMTP không hợp lệ hoặc thuộc mạng nội bộ.' };
  }
  if (isAlternativeIpNotation(normalized)) {
    return { safe: false, reason: 'Không cho phép định dạng địa chỉ IP rút gọn/bát phân/thập lục phân.' };
  }
  if (net.isIP(normalized)) {
    if (isPrivateOrReservedIp(normalized)) {
      return { safe: false, reason: 'Không cho phép kết nối tới địa chỉ IP nội bộ.' };
    }
    return { safe: true, resolvedAddress: normalized, host: normalized };
  }
  try {
    const records = await dns.lookup(normalized, { all: true });
    if (!Array.isArray(records) || records.length === 0) {
      return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, reason: 'Máy chủ SMTP trỏ tới địa chỉ mạng nội bộ không được phép.' };
      }
    }
    const preferred = records.find((r) => r.family === 4) || records[0];
    return { safe: true, resolvedAddress: preferred.address, host: normalized };
  } catch {
    return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
  }
}

function buildTransporter(host, port, secure, user, pass, timeoutMs, resolvedAddress) {
  return nodemailer.createTransport({
    host: resolvedAddress || host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 10000),
    socketTimeout: timeoutMs + 5000,
  });
}

function isSmtpAuthError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === 'EAUTH' ||
    msg.includes('Invalid login') ||
    msg.includes('535') ||
    msg.includes('Username and Password not accepted') ||
    msg.includes('Application-specific password required')
  );
}

function mapSmtpErrorMessage(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  if (isSmtpAuthError(err)) {
    return 'Google từ chối mật khẩu. Vui lòng tạo "Mật khẩu ứng dụng" (App Password 16 ký tự tại myaccount.google.com/apppasswords) thay vì mật khẩu thông thường.';
  }
  if (
    /^(ETIMEDOUT|ECONNREFUSED|ECONNRESET|ESOCKET|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN)$/.test(code) ||
    /ETIMEDOUT|ECONNREFUSED|ECONNRESET|Greeting never received|timeout/i.test(msg)
  ) {
    return 'Kết nối tới máy chủ Google Mail bị quá thời gian (Timeout) hoặc bị gián đoạn. Vui lòng thử lại sau vài giây.';
  }
  return 'Không thể xác thực với máy chủ gửi thư. Vui lòng kiểm tra lại cấu hình SMTP và Mật khẩu ứng dụng.';
}

function formatEditorialDate(date = new Date()) {
  try {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) throw new Error('Invalid date');
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return {
      shortHeader: `${get('hour')}:${get('minute')} · ${get('day')}/${get('month')}/${get('year')}`,
      fullDate: `${get('hour')}:${get('minute')}, ${get('day')}/${get('month')}/${get('year')}`,
    };
  } catch (_) {
    const iso = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return { shortHeader: iso, fullDate: iso };
  }
}

function formatAppleBodyParagraphs(rawText, fontStack) {
  const normalized = String(rawText || '').trim();
  if (!normalized) return '';
  const blocks = normalized
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return blocks
    .map((line, idx) => {
      const isGreeting = idx === 0 && /^(chào|kính chào|xin chào|thân gửi)/i.test(line) && line.length <= 60;
      const isLast = idx === blocks.length - 1;
      const mb = isLast ? '0' : isGreeting ? '8px' : '11px';
      const weight = isGreeting ? '500' : '400';
      const color = isGreeting ? '#1D1D1F' : '#3A3A3C';
      const cls = isGreeting ? 'lg-primary' : 'lg-body';
      return `<p class="${cls}" style="margin:0 0 ${mb} 0;font-family:${fontStack};font-size:15px;font-weight:${weight};line-height:24px;letter-spacing:-0.008em;color:${color};">${escapeHtml(line)}</p>`;
    })
    .join('\n');
}

function buildSpecRow({ label, valueHtml, isLast = false, fontText }) {
  const borderStyle = isLast ? '' : 'border-bottom:1px solid rgba(0,0,0,0.055);';
  const borderClass = isLast ? '' : 'lg-sep';
  return `
                <tr>
                  <td class="${borderClass}" style="padding:11px 18px;${borderStyle}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="lg-row-l lg-secondary" valign="top" style="font-family:${fontText};font-size:13.5px;font-weight:400;line-height:19px;letter-spacing:-0.006em;color:#6E6E73;padding-right:12px;white-space:nowrap;">
                          ${label}
                        </td>
                        <td class="lg-row-v lg-primary" align="right" valign="top" style="font-family:${fontText};font-size:13.5px;font-weight:500;line-height:19px;letter-spacing:-0.006em;color:#1D1D1F;word-break:break-word;">
                          ${valueHtml}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>`;
}

function buildReminderEmailHtml({
  content = '',
  taskText = '',
  noteTitle = '',
  subject = '',
  to = '',
  smtpHost = '',
  smtpPort = '',
  dueAt = '',
} = {}) {
  const FONT_DISPLAY =
    "'SF Pro Display',-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif";
  const FONT_TEXT =
    "'SF Pro Text',-apple-system,BlinkMacSystemFont,system-ui,sans-serif";
  const FONT_MONO =
    "'SF Mono',ui-monospace,SFMono-Regular,Menlo,monospace";

  const workspaceUrl = 'https://fm-workspace.vercel.app';
  const logoUrl = `${workspaceUrl}/logo.png`;
  const fontBase = `${workspaceUrl}/fonts`;

  const safeTaskText = escapeHtml(taskText || '').replace(/\r?\n/g, '<br />');
  const safeNoteTitle = escapeHtml(noteTitle || '');
  const safeTo = escapeHtml(to || '');
  const safeSmtpHost = escapeHtml(smtpHost || 'smtp.gmail.com');
  const safePortNum = smtpPort ? Number(smtpPort) : 465;
  const safeSmtpSecurity = escapeHtml(
    `Cổng ${safePortNum} · ${safePortNum === 465 ? 'SSL/TLS' : 'STARTTLS'}`
  );
  const rawMeta = `${subject || ''} ${noteTitle || ''}`.toLowerCase();

  const isOverdue = /quá hạn|overdue/i.test(rawMeta);
  const isTestEmail = !isOverdue && /kiểm tra|kết nối|test|smtp/i.test(rawMeta);

  // Restrained Apple Semantic Tokens (WCAG 2.1 AA)
  const tone = isOverdue
    ? {
        eyebrow: 'Nhắc việc quá hạn',
        pillText: 'Quá hạn',
        dotColor: '#FF3B30',
        semanticColor: '#C9182B',
        semanticClass: 'lg-red',
        statusDetail: 'Đã quá mốc thời gian hẹn',
        taskLabel: 'Đầu việc cần xử lý ngay',
        ctaLabel: 'Xử lý trên Workspace',
        ctaBg: '#C9182B',
        ctaGrad: 'linear-gradient(180deg, rgba(255, 59, 48, 0.92) 0%, rgba(201, 24, 43, 0.98) 100%)',
        ctaShadow: '0 6px 18px -4px rgba(201, 24, 43, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.32)',
      }
    : isTestEmail
    ? {
        eyebrow: 'Xác nhận kết nối SMTP',
        pillText: 'Đã kết nối',
        dotColor: '#34C759',
        semanticColor: '#1D7A3F',
        semanticClass: 'lg-green',
        statusDetail: 'Sẵn sàng · Mã hóa TLS 1.2+',
        taskLabel: '',
        ctaLabel: 'Mở FM Workspace',
        ctaBg: '#0071E3',
        ctaGrad: 'linear-gradient(180deg, rgba(16, 132, 255, 0.94) 0%, rgba(0, 113, 227, 0.98) 100%)',
        ctaShadow: '0 6px 18px -4px rgba(0, 113, 227, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.36)',
      }
    : {
        eyebrow: 'Lịch nhắc thu mua',
        pillText: 'Đến giờ hẹn',
        dotColor: '#FF9500',
        semanticColor: '#B25000',
        semanticClass: 'lg-orange',
        statusDetail: 'Nhắc tự động từ FM Workspace',
        taskLabel: 'Đầu việc cần thực hiện',
        ctaLabel: 'Xem trên Workspace',
        ctaBg: '#0071E3',
        ctaGrad: 'linear-gradient(180deg, rgba(16, 132, 255, 0.94) 0%, rgba(0, 113, 227, 0.98) 100%)',
        ctaShadow: '0 6px 18px -4px rgba(0, 113, 227, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.36)',
      };

  const heroTitle =
    safeNoteTitle ||
    (safeTaskText ? safeTaskText.slice(0, 120) : 'Thông báo công việc');

  const bodyHtml = formatAppleBodyParagraphs(content, FONT_TEXT);
  const preheaderText = escapeHtml(
    (taskText || content || noteTitle || 'Thông báo từ Trợ Lý Thu Mua • Farmers Market').slice(0, 150)
  );
  const nowFmt = formatEditorialDate();
  const dueFmt = dueAt ? formatEditorialDate(dueAt) : null;
  const safeShortHeader = escapeHtml(nowFmt.shortHeader);
  const safeFullDate = escapeHtml(nowFmt.fullDate);
  const safeTimeValue = escapeHtml(dueFmt ? dueFmt.fullDate : nowFmt.fullDate);

  // Build Precision Specification Rows
  const rows = [];
  if (isTestEmail) {
    rows.push({
      label: 'Trạng thái',
      valueHtml: `<span class="${tone.semanticClass}" style="color:${tone.semanticColor};font-weight:600;">${tone.statusDetail}</span>`,
    });
    rows.push({
      label: 'Máy chủ',
      valueHtml: `<span style="font-family:${FONT_MONO};font-size:13px;">${safeSmtpHost}</span>`,
    });
    rows.push({
      label: 'Bảo mật',
      valueHtml: safeSmtpSecurity,
    });
    if (safeTo) {
      rows.push({
        label: 'Hộp thư nhận',
        valueHtml: safeTo,
      });
    }
    rows.push({
      label: 'Thời gian',
      valueHtml: `${safeFullDate} (GMT+7)`,
    });
  } else {
    rows.push({
      label: 'Trạng thái',
      valueHtml: `<span class="${tone.semanticClass}" style="color:${tone.semanticColor};font-weight:600;">${tone.statusDetail}</span>`,
    });
    rows.push({
      label: dueFmt ? 'Thời điểm hẹn' : 'Thời gian',
      valueHtml: `${safeTimeValue} (GMT+7)`,
    });
    if (safeNoteTitle && safeTaskText) {
      rows.push({
        label: 'Ghi chú',
        valueHtml: safeNoteTitle,
      });
    }
    if (safeTo) {
      rows.push({
        label: 'Hộp thư nhận',
        valueHtml: safeTo,
      });
    }
  }

  const specRowsHtml = rows
    .map((r, idx) =>
      buildSpecRow({
        label: r.label,
        valueHtml: r.valueHtml,
        isLast: idx === rows.length - 1,
        fontText: FONT_TEXT,
      })
    )
    .join('');

  const focusCardHtml = safeTaskText
    ? `
              <!-- Serene Focus Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="lg-well" style="margin:0 0 14px 0;background-color:#F7F8FB;border:1px solid rgba(0,0,0,0.06);border-radius:16px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div class="${tone.semanticClass}" style="font-family:${FONT_TEXT};font-size:12px;font-weight:600;line-height:16px;letter-spacing:-0.004em;color:${tone.semanticColor};margin-bottom:6px;">
                      ${tone.taskLabel}
                    </div>
                    <div class="lg-primary" style="font-family:${FONT_DISPLAY};font-size:15.5px;font-weight:600;line-height:22px;letter-spacing:-0.014em;color:#1D1D1F;">
                      ${safeTaskText}
                    </div>
                  </td>
                </tr>
              </table>`
    : '';

  return `<!doctype html>
<html lang="vi" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${heroTitle}</title>
  <style type="text/css">
    @font-face {
      font-family: 'SF Pro Display';
      src: url('${fontBase}/SF-Pro-Display-Semibold.otf') format('opentype');
      font-weight: 600;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'SF Pro Display';
      src: url('${fontBase}/SF-Pro-Display-Bold.otf') format('opentype');
      font-weight: 700;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'SF Pro Text';
      src: url('${fontBase}/SF-Pro-Text-Regular.otf') format('opentype');
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'SF Pro Text';
      src: url('${fontBase}/SF-Pro-Text-Medium.otf') format('opentype');
      font-weight: 500;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'SF Pro Text';
      src: url('${fontBase}/SF-Pro-Text-Semibold.otf') format('opentype');
      font-weight: 600;
      font-style: normal;
      font-display: swap;
    }
    :root {
      color-scheme: light dark;
      supported-color-schemes: light dark;
    }
    body, table, td, p, a, div, span, h1 {
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      text-rendering: optimizeLegibility;
    }
    /* Whisper-Quiet Platinum-Ice Ambient Canvas */
    .lg-canvas {
      background-color: #EEF1F6;
      background-image:
        radial-gradient(ellipse 70% 42% at 18% 0%, rgba(190, 214, 252, 0.45) 0%, rgba(190, 214, 252, 0) 70%),
        radial-gradient(ellipse 58% 36% at 86% 6%, rgba(255, 236, 192, 0.30) 0%, rgba(255, 236, 192, 0) 68%),
        linear-gradient(180deg, #EDF1F7 0%, #F4F5F8 100%);
    }
    /* Unified Sculptural Apple Liquid Glass Monolith */
    .lg-monolith {
      background-color: #FFFFFF;
      background-color: rgba(255, 255, 255, 0.82);
      -webkit-backdrop-filter: blur(32px) saturate(185%);
      backdrop-filter: blur(32px) saturate(185%);
      border: 1px solid rgba(255, 255, 255, 0.92);
      box-shadow:
        inset 0 1px 0 0 rgba(255, 255, 255, 1),
        inset 0 -1px 0 0 rgba(15, 23, 42, 0.04),
        0 0 0 1px rgba(15, 23, 42, 0.055),
        0 22px 48px -18px rgba(15, 23, 42, 0.12),
        0 4px 12px -2px rgba(15, 23, 42, 0.04);
    }
    /* Optical Refraction Top Bar */
    .lg-header-strip {
      background-color: #FAFBFD;
      background-image: linear-gradient(135deg, rgba(255, 255, 255, 0.78) 0%, rgba(236, 243, 255, 0.48) 55%, rgba(255, 250, 236, 0.38) 100%);
      border-bottom: 1px solid rgba(0, 0, 0, 0.055);
    }
    /* Minimal Frosted Status Capsule */
    .lg-status-pill {
      background-color: #FFFFFF;
      background-color: rgba(255, 255, 255, 0.86);
      border: 1px solid rgba(0, 0, 0, 0.075);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 1), 0 1px 3px rgba(0, 0, 0, 0.04);
    }
    /* Concentric Frosted Detail Sheet */
    .lg-well {
      background-color: #F6F7FA;
      background-color: rgba(245, 246, 250, 0.78);
      border: 1px solid rgba(0, 0, 0, 0.055);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.95);
    }
    /* Refined Liquid Glass Pill CTA */
    .lg-cta {
      border: 1px solid rgba(255, 255, 255, 0.28);
    }
    .lg-cta:hover {
      opacity: 0.92;
    }
    @media only screen and (max-width: 600px) {
      .lg-outer {
        padding: 18px 12px 32px 12px !important;
      }
      .lg-h-pad {
        padding: 15px 20px !important;
      }
      .lg-b-pad {
        padding: 24px 20px 22px 20px !important;
      }
      .lg-title {
        font-size: 21px !important;
        line-height: 28px !important;
      }
      .lg-row-l, .lg-row-v {
        display: block !important;
        width: 100% !important;
        text-align: left !important;
        padding-right: 0 !important;
      }
      .lg-row-v {
        margin-top: 2px !important;
      }
      .lg-act-l, .lg-act-r {
        display: block !important;
        width: 100% !important;
        text-align: left !important;
        padding-left: 0 !important;
      }
      .lg-act-r {
        padding-top: 12px !important;
      }
      .lg-cta {
        display: block !important;
        text-align: center !important;
      }
    }
    @media (prefers-color-scheme: dark) {
      .lg-canvas {
        background-color: #07090E !important;
        background-image:
          radial-gradient(ellipse 68% 40% at 18% 0%, rgba(10, 132, 255, 0.18) 0%, rgba(10, 132, 255, 0) 70%),
          radial-gradient(ellipse 55% 34% at 85% 8%, rgba(255, 214, 10, 0.08) 0%, rgba(255, 214, 10, 0) 68%),
          linear-gradient(180deg, #07090F 0%, #0B0E16 100%) !important;
      }
      .lg-monolith {
        background-color: #16181F !important;
        background-color: rgba(26, 29, 38, 0.84) !important;
        border-color: rgba(255, 255, 255, 0.12) !important;
        box-shadow:
          inset 0 1px 0 0 rgba(255, 255, 255, 0.16),
          0 0 0 1px rgba(255, 255, 255, 0.06),
          0 28px 60px -16px rgba(0, 0, 0, 0.65) !important;
      }
      .lg-header-strip {
        background-color: #1B1E27 !important;
        background-image: linear-gradient(135deg, rgba(255, 255, 255, 0.05) 0%, rgba(10, 132, 255, 0.06) 55%, rgba(255, 255, 255, 0.02) 100%) !important;
        border-bottom-color: rgba(255, 255, 255, 0.08) !important;
      }
      .lg-status-pill {
        background-color: rgba(255, 255, 255, 0.08) !important;
        border-color: rgba(255, 255, 255, 0.12) !important;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
      }
      .lg-well {
        background-color: #1E212B !important;
        background-color: rgba(255, 255, 255, 0.05) !important;
        border-color: rgba(255, 255, 255, 0.08) !important;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
      }
      .lg-primary { color: #F5F5F7 !important; }
      .lg-body { color: #D1D1D6 !important; }
      .lg-secondary { color: #98989D !important; }
      .lg-tertiary { color: #6E6E73 !important; }
      .lg-sep { border-bottom-color: rgba(255, 255, 255, 0.08) !important; }
      .lg-green { color: #30D158 !important; }
      .lg-orange { color: #FF9F0A !important; }
      .lg-red { color: #FF453A !important; }
    }
  </style>
</head>
<body class="lg-canvas" style="margin:0;padding:0;background-color:#EEF1F6;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#EEF1F6;">
    ${preheaderText}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="lg-canvas" style="background-color:#EEF1F6;width:100%;margin:0;padding:0;">
    <tr>
      <td align="center" class="lg-outer" style="padding:40px 16px 48px 16px;">

        <!-- Unified Sculptural Apple Liquid Glass Monolith -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="lg-monolith" style="max-width:560px;width:100%;background-color:#FFFFFF;border-radius:26px;border:1px solid #E2E6EE;overflow:hidden;">

          <!-- Top Optical Refraction Header Strip -->
          <tr>
            <td class="lg-header-strip lg-h-pad" style="padding:16px 28px;background-color:#FAFBFD;border-bottom:1px solid rgba(0,0,0,0.055);">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding:0;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:10px;">
                          <img src="${logoUrl}" width="28" height="28" alt="Farmers Market" style="display:block;width:28px;height:28px;border-radius:7px;object-fit:cover;background-color:#FFD400;border:1px solid rgba(0,0,0,0.06);" />
                        </td>
                        <td valign="middle">
                          <span class="lg-primary" style="font-family:${FONT_DISPLAY};font-size:14px;font-weight:600;letter-spacing:-0.014em;color:#1D1D1F;line-height:18px;">
                            Farmers Market
                          </span>
                          <span class="lg-tertiary" style="font-family:${FONT_TEXT};font-size:13px;color:#AEAEB2;padding:0 5px;">&middot;</span>
                          <span class="lg-secondary" style="font-family:${FONT_TEXT};font-size:13px;font-weight:400;color:#6E6E73;line-height:18px;">
                            FM Workspace
                          </span>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="padding-left:10px;">
                    <span class="lg-status-pill lg-primary" style="display:inline-block;padding:4px 11px;border-radius:999px;background-color:#FFFFFF;border:1px solid rgba(0,0,0,0.075);font-family:${FONT_TEXT};font-size:12px;font-weight:500;line-height:16px;color:#1D1D1F;white-space:nowrap;">
                      <span style="color:${tone.dotColor};font-size:9px;vertical-align:middle;">&#9679;</span>&nbsp;&nbsp;${tone.pillText}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Editorial Content Body -->
          <tr>
            <td class="lg-b-pad" style="padding:32px 32px 28px 32px;">

              <!-- Subtle Semantic Eyebrow -->
              <div class="${tone.semanticClass}" style="font-family:${FONT_TEXT};font-size:12px;font-weight:600;line-height:16px;letter-spacing:-0.004em;color:${tone.semanticColor};margin:0 0 6px 0;">
                ${tone.eyebrow}
              </div>

              <!-- Refined SF Pro Display Semibold Headline -->
              <h1 class="lg-title lg-primary" style="margin:0 0 16px 0;font-family:${FONT_DISPLAY};font-size:24px;font-weight:600;line-height:31px;letter-spacing:-0.024em;color:#1D1D1F;">
                ${heroTitle}
              </h1>

              ${
                bodyHtml
                  ? `<!-- Airy SF Pro Text Body -->
              <div style="margin:0 0 24px 0;">
                ${bodyHtml}
              </div>`
                  : ''
              }

              ${focusCardHtml}

              <!-- Precision Frosted Specification Table -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="lg-well" style="margin:0 0 26px 0;background-color:#F6F7FA;border:1px solid rgba(0,0,0,0.055);border-radius:16px;">
                ${specRowsHtml}
              </table>

              <!-- Understated Action Dock -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td class="lg-act-l" valign="middle">
                    <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="lg-cta" style="display:inline-block;padding:10px 22px;border-radius:999px;background-color:${tone.ctaBg};background-image:${tone.ctaGrad};box-shadow:${tone.ctaShadow};color:#FFFFFF;font-family:${FONT_TEXT};font-size:14px;font-weight:500;line-height:20px;letter-spacing:-0.01em;text-decoration:none;">
                      ${tone.ctaLabel}&nbsp;&nbsp;&rarr;
                    </a>
                  </td>
                  <td class="lg-act-r" align="right" valign="middle" style="padding-left:12px;">
                    <span class="lg-tertiary" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:16px;color:#86868B;white-space:nowrap;">
                      ${safeShortHeader}
                    </span>
                  </td>
                </tr>
              </table>

            </td>
          </tr>
        </table>

        <!-- Whisper-Quiet Footer -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;margin-top:18px;">
          <tr>
            <td align="center" style="padding:0 16px;">
              <div class="lg-tertiary" style="font-family:${FONT_TEXT};font-size:11.5px;font-weight:400;line-height:18px;color:#86868B;">
                Farmers Market Vietnam &middot; Hệ thống nội bộ Trợ Lý Thu Mua
              </div>
              <div class="lg-tertiary" style="font-family:${FONT_TEXT};font-size:11.5px;font-weight:400;line-height:18px;color:#86868B;margin-top:2px;">
                Gửi tự động từ cấu hình SMTP cá nhân &middot;
                <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="lg-secondary" style="color:#6E6E73;text-decoration:none;">fm-workspace.vercel.app</a>
              </div>
            </td>
          </tr>
        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

function getPortCandidates(primaryPort) {
  if (primaryPort === 465) return [465, 587];
  if (primaryPort === 587) return [587, 465];
  if (primaryPort === 25) return [465, 587];
  return [primaryPort, 465, 587];
}

export default async function handler(req, res) {
  try {
    return await handleRequest(req, res);
  } catch (err) {
    console.error('[api/notifications] Unhandled error:', err?.message || err);
    return res.status(500).json({
      success: false,
      message: 'Lỗi xử lý yêu cầu gửi thư phía máy chủ. Vui lòng thử lại sau vài giây.',
    });
  }
}

async function handleRequest(req, res) {
  const { isAllowedOrigin, hasOrigin, hosted } = applyHeaders(req, res);
  const method = String(req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    if (!isAllowedOrigin && hasOrigin) {
      return res.status(403).json({ success: false, message: 'Origin không nằm trong danh sách cho phép' });
    }
    return res.status(200).end();
  }

  if (hosted && (!hasOrigin || !isAllowedOrigin)) {
    return res.status(403).json({ success: false, message: 'Origin không hợp lệ hoặc bị thiếu trên môi trường production' });
  }

  const rawAction = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action;
  const action = String(rawAction || '').trim().toLowerCase();

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ success: false, message: 'Payload JSON không hợp lệ.' });
    }
  }
  body = body && typeof body === 'object' ? body : {};

  if (action === 'smtp-status' && method === 'GET') {
    return res.status(200).json({
      success: true,
      configured: false,
      message: 'Cấu hình SMTP được lưu cục bộ trên trình duyệt của bạn.',
    });
  }

  if (action === 'verify-smtp' && method === 'POST') {
    if (!checkRateLimit(req, res, 'smtp:verify', { max: 15, windowMs: 10 * 60 * 1000 })) return;
    const parsed = verifySmtpSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const cleanUser = sanitizeHeaderValue(parsed.data.user);
    const cleanPass = parsed.data.pass.replace(/\s+/g, '');
    const smtpHost = parsed.data.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      return res.status(400).json({ success: false, message: hostCheck.reason });
    }

    const primaryPort = parsed.data.port || 465;
    const ports = getPortCandidates(primaryPort);
    let lastErr = null;

    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const transporter = buildTransporter(
        smtpHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        i === 0 ? 12000 : 10000,
        hostCheck.resolvedAddress
      );
      try {
        await transporter.verify();
        return res.status(200).json({
          success: true,
          configured: true,
          smtpHost,
          smtpPort: p,
          smtpUser: cleanUser,
          senderName: sanitizeHeaderValue(parsed.data.senderName || 'Trợ Lý Thu Mua • Farmers Market'),
          message: 'Xác thực và kết nối máy chủ gửi thư SMTP thành công!',
        });
      } catch (err) {
        lastErr = err;
        if (isSmtpAuthError(err)) break;
      } finally {
        try {
          transporter.close();
        } catch {
          // ignore
        }
      }
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(lastErr),
    });
  }

  if ((action === 'send-reminder-email' || action === 'test-email') && method === 'POST') {
    if (!checkRateLimit(req, res, 'smtp:send', { max: 20, windowMs: 10 * 60 * 1000 })) return;
    const parsed = sendEmailSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const { to, subject, content, noteTitle, taskText, dueAt, smtpConfig } = parsed.data;
    if (!smtpConfig || !smtpConfig.user || !smtpConfig.pass) {
      return res.status(400).json({
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      });
    }

    const cleanUser = sanitizeHeaderValue(smtpConfig.user);
    const cleanTo = sanitizeHeaderValue(to);
    const cleanPass = smtpConfig.pass.trim().replace(/\s+/g, '');
    const smtpHost = smtpConfig.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      return res.status(400).json({ success: false, message: hostCheck.reason });
    }

    const primaryPort = Number(smtpConfig.port) || 465;
    const senderName = sanitizeHeaderValue(smtpConfig.senderName || 'Trợ Lý Thu Mua • Farmers Market');
    const mailSubject = sanitizeHeaderValue(
      subject || `[FM Workspace] Nhắc việc: ${taskText || noteTitle || 'Thông báo từ hệ thống'}`
    );
    const mailHtml = buildReminderEmailHtml({
      content,
      taskText,
      noteTitle,
      subject: mailSubject,
      to: cleanTo,
      smtpHost,
      smtpPort: primaryPort,
      dueAt,
    });
    const ports = getPortCandidates(primaryPort);
    let lastErr = null;

    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const transporter = buildTransporter(
        smtpHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        i === 0 ? 12000 : 10000,
        hostCheck.resolvedAddress
      );
      try {
        await transporter.sendMail({
          from: { name: senderName, address: cleanUser },
          to: cleanTo,
          subject: mailSubject,
          html: mailHtml,
          text: content || taskText || noteTitle || 'Thông báo từ FM Workspace',
        });
        return res.status(200).json({
          success: true,
          message: `Đã gửi email thành công tới ${cleanTo}`,
        });
      } catch (err) {
        lastErr = err;
        if (isSmtpAuthError(err)) break;
      } finally {
        try {
          transporter.close();
        } catch {
          // ignore
        }
      }
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(lastErr),
    });
  }

  return res.status(404).json({ success: false, message: `Endpoint /notifications/${action} không tồn tại` });
}
