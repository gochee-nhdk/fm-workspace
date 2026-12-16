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

function buildReminderEmailHtml({ content = '', taskText = '', noteTitle = '' }) {
  const safeContent = escapeHtml(content || '');
  const safeTaskText = escapeHtml(taskText || '');
  const safeNoteTitle = escapeHtml(noteTitle || '');
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e5e5ea; border-radius: 16px; background-color: #ffffff;">
      <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 20px; border-bottom: 1px solid #f2f2f7; padding-bottom: 16px;">
        <h2 style="margin: 0; color: #1d1d1f; font-size: 18px; font-weight: 700;">FM WORKSPACE</h2>
      </div>
      <div style="color: #1d1d1f; font-size: 14px; line-height: 1.6;">
        ${safeContent ? `<p>${safeContent}</p>` : ''}
        ${safeTaskText ? `<div style="background-color: #f5f5f7; padding: 14px 18px; border-radius: 12px; margin: 16px 0; border-left: 4px solid #0071e3;"><strong style="color: #0071e3;">Nội dung việc cần làm:</strong><p style="margin: 6px 0 0 0; font-size: 15px;">${safeTaskText}</p></div>` : ''}
        ${safeNoteTitle ? `<p style="color: #86868b; font-size: 12px; margin-top: 20px;">Ghi chú liên quan: <strong>${safeNoteTitle}</strong></p>` : ''}
      </div>
      <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #f2f2f7; color: #86868b; font-size: 11px; text-align: center;">
        Farmers Market Vietnam • Trợ Lý Thu Mua Workspace
      </div>
    </div>
  `;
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
    const mailHtml = buildReminderEmailHtml({ content, taskText, noteTitle });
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
