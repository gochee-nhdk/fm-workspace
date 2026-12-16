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
    res.setHeader('Access-Control-Allow-Credentials', 'true');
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

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleaned)) {
    const [a, b, c, d] = cleaned.split('.').map(Number);
    return isPrivateOrReservedIPv4Octets(a, b, c, d);
  }
  const withoutZone = cleaned.split('%')[0];
  if (net.isIPv6(withoutZone)) {
    if (withoutZone === '::' || withoutZone === '::1') return true;
    if (
      withoutZone.startsWith('fc') ||
      withoutZone.startsWith('fd') ||
      withoutZone.startsWith('fe8') ||
      withoutZone.startsWith('fe9') ||
      withoutZone.startsWith('fea') ||
      withoutZone.startsWith('feb') ||
      withoutZone.startsWith('ff')
    ) {
      return true;
    }
    const v4Match = withoutZone.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Match && net.isIPv4(v4Match[1])) {
      const [a, b, c, d] = v4Match[1].split('.').map(Number);
      return isPrivateOrReservedIPv4Octets(a, b, c, d);
    }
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

function formatVietnamTimestamp(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function buildReminderEmailHtml({ content = '', taskText = '', noteTitle = '', subject = '' }) {
  const safeContent = escapeHtml(content || '').replace(/\r?\n/g, '<br />');
  const safeTaskText = escapeHtml(taskText || '').replace(/\r?\n/g, '<br />');
  const safeNoteTitle = escapeHtml(noteTitle || '');
  const rawMeta = `${subject || ''} ${noteTitle || ''}`.toLowerCase();

  const isOverdue = /quá hạn|overdue/i.test(rawMeta);
  const isTestEmail = /kiểm tra|test/i.test(rawMeta);

  const badge = isOverdue
    ? { label: 'QUÁ HẠN', bg: '#fff1f2', border: '#fecdd3', color: '#be123c', dot: '#e11d48' }
    : isTestEmail
    ? { label: 'KẾT NỐI THÀNH CÔNG', bg: '#ecfdf5', border: '#bbf7d0', color: '#15803d', dot: '#16a34a' }
    : { label: 'NHẮC VIỆC', bg: '#eff6ff', border: '#bfdbfe', color: '#0071e3', dot: '#0071e3' };

  const heroTitle =
    safeNoteTitle ||
    (safeTaskText ? safeTaskText.slice(0, 120) : 'Thông báo từ FM Workspace');

  const preheaderText = escapeHtml(
    (taskText || content || noteTitle || 'Thông báo từ Hệ Thống Trợ Lý Thu Mua Farmers Market').slice(0, 140)
  );
  const sentAtLabel = escapeHtml(formatVietnamTimestamp());
  const workspaceUrl = 'https://fm-workspace.vercel.app';
  const logoUrl = `${workspaceUrl}/logo.png`;

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${heroTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f7;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f5f5f7;">
    ${preheaderText}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f5f7;width:100%;margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:36px 16px 40px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;background-color:#ffffff;border-radius:24px;border:1px solid #e5e5ea;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,0.04);">
          <tr>
            <td style="height:4px;line-height:4px;font-size:0;background:linear-gradient(90deg,#16a34a 0%,#34c759 48%,#0071e3 100%);">&nbsp;</td>
          </tr>

          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #f2f2f7;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding:0;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:12px;">
                          <img src="${logoUrl}" width="40" height="40" alt="FM" style="display:block;width:40px;height:40px;border-radius:10px;border:1px solid #e8e8ed;object-fit:cover;" />
                        </td>
                        <td valign="middle">
                          <div style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#1d1d1f;line-height:1.2;">
                            FM Workspace
                          </div>
                          <div style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:10.5px;font-weight:600;letter-spacing:0.07em;color:#6e6e73;text-transform:uppercase;margin-top:3px;">
                            Farmers Market Vietnam &bull; Trợ Lý Thu Mua
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="padding-left:12px;">
                    <span style="display:inline-block;padding:5px 11px;border-radius:980px;background-color:${badge.bg};border:1px solid ${badge.border};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:10.5px;font-weight:700;letter-spacing:0.05em;color:${badge.color};white-space:nowrap;">
                      <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background-color:${badge.dot};vertical-align:middle;margin-right:5px;"></span>${badge.label}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:28px 32px 12px 32px;">
              <h1 style="margin:0 0 8px 0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:22px;font-weight:700;line-height:1.3;letter-spacing:-0.025em;color:#1d1d1f;">
                ${heroTitle}
              </h1>
              <div style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;color:#86868b;margin-bottom:22px;">
                ${sentAtLabel} (GMT+7)
              </div>

              ${safeContent ? `<p style="margin:0 0 20px 0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.68;color:#3a3a3c;">${safeContent}</p>` : ''}

              ${safeTaskText ? `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:#f5f5f7;border-radius:16px;border:1px solid #e8e8ed;">
                <tr>
                  <td style="padding:18px 20px;">
                    <div style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#15803d;margin-bottom:6px;">
                      Đầu việc cần thực hiện
                    </div>
                    <div style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15.5px;font-weight:600;line-height:1.5;color:#1d1d1f;">
                      ${safeTaskText}
                    </div>
                  </td>
                </tr>
              </table>` : ''}
            </td>
          </tr>

          <tr>
            <td style="padding:0 32px 24px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #f0f0f5;border-bottom:1px solid #f0f0f5;">
                ${safeNoteTitle ? `
                <tr>
                  <td style="padding:11px 0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;color:#86868b;width:38%;vertical-align:top;">
                    Ghi chú liên quan
                  </td>
                  <td align="right" style="padding:11px 0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;font-weight:600;color:#1d1d1f;vertical-align:top;">
                    ${safeNoteTitle}
                  </td>
                </tr>` : ''}
                <tr>
                  <td style="padding:11px 0;${safeNoteTitle ? 'border-top:1px solid #f5f5f7;' : ''}font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;color:#86868b;width:38%;vertical-align:top;">
                    Đơn vị vận hành
                  </td>
                  <td align="right" style="padding:11px 0;${safeNoteTitle ? 'border-top:1px solid #f5f5f7;' : ''}font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;font-weight:600;color:#15803d;vertical-align:top;">
                    Farmers Market Vietnam
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td align="center" style="padding:4px 32px 32px 32px;">
              <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 28px;border-radius:980px;background-color:#0071e3;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;text-decoration:none;letter-spacing:-0.01em;">
                Mở FM Workspace &rarr;
              </a>
            </td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;margin-top:20px;">
          <tr>
            <td align="center" style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11.5px;line-height:1.6;color:#86868b;padding:0 16px;">
              Email được gửi tự động qua Gmail SMTP từ hệ thống <strong>FM Workspace</strong> (Local-First).<br />
              &copy; Farmers Market Vietnam &bull; Trợ Lý Thu Mua Workspace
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

    const { to, subject, content, noteTitle, taskText, smtpConfig } = parsed.data;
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
    const mailHtml = buildReminderEmailHtml({ content, taskText, noteTitle, subject: mailSubject });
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
