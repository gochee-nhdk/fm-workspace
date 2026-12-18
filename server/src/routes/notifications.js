const dns = require('dns').promises;
const net = require('net');
const nodemailer = require('nodemailer');
const { z } = require('zod');
const {
  sendError,
  parseZodError,
  escapeHtml,
  containsHeaderInjection,
  sanitizeHeaderValue,
  checkRateLimit,
  requireAllowedOriginInHosted,
} = require('../lib/http');

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);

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
  .refine((p) => ALLOWED_SMTP_PORTS.has(p), 'Cổng SMTP không được hỗ trợ (chỉ chấp nhận 25, 465, 587, 2525)');

const smtpHostSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (h) => !h || (/^[a-zA-Z0-9.-]+$/.test(h) && !h.includes('..') && !h.startsWith('-') && !h.endsWith('-')),
    'Tên máy chủ SMTP chứa ký tự không hợp lệ'
  );

const verifySmtpSchema = z.object({
  user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email('Email SMTP không hợp lệ')),
  pass: z.string().min(1, 'Vui lòng cung cấp Mật khẩu ứng dụng (Google App Password).').max(200),
  host: smtpHostSchema.optional(),
  port: smtpPortSchema.optional(),
  senderName: noHeaderInjectionString(150, 'Tên người gửi').transform((s) => s.trim()).optional(),
});

const sendEmailSchema = z.object({
  to: noHeaderInjectionString(254, 'Email người nhận').pipe(z.string().trim().email('Địa chỉ email người nhận không hợp lệ')),
  subject: noHeaderInjectionString(500, 'Tiêu đề email').transform((s) => s.trim()).optional(),
  content: z.string().max(50000).optional(),
  noteTitle: z.string().max(500).optional(),
  taskText: z.string().max(5000).optional(),
  smtpConfig: z
    .object({
      user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email()),
      pass: z.string().min(1).max(200),
      host: smtpHostSchema.optional(),
      port: smtpPortSchema.optional(),
      senderName: noHeaderInjectionString(150, 'Tên người gửi').transform((s) => s.trim()).optional(),
    })
    .optional(),
});

function isPrivateOrReservedIPv4Octets(a, b, c, d) {
  if (
    !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c) || !Number.isInteger(d) ||
    a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8 (This network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / Cloud Metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF Protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 Relay)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved & Broadcast
  return false;
}

function expandIPv6(ip) {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone || !withoutZone.includes(':')) return null;

  // Handle embedded IPv4 suffix (e.g., ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1)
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
  // Pure decimal or hex integer IP (e.g., 2130706433, 0x7f000001, 017700000001)
  if (/^(0x[0-9a-f]+|\d+)$/.test(clean)) return true;
  // Dotted numeric notation with octal, hex, or shorthand (< 4 parts) e.g., 0177.0.0.1, 127.1, 0x7f.1
  const parts = clean.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|\d+)$/.test(p))) {
    // Standard dotted-decimal IPv4 (4 parts, no leading zeros like 0177) is NOT an alternative notation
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
    // Unspecified ::
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 0) return true;
    // Loopback ::1
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true;
    // IPv4-mapped ::ffff:0:0/96 (catches ::ffff:127.0.0.1, 0:0:0:0:0:ffff:7f00:0001, etc.)
    if (allZeroFirst5 && g[5] === 0xffff) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    // IPv4-compatible ::/96 (deprecated, e.g., ::127.0.0.1)
    if (allZeroFirst5 && g[5] === 0) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    // NAT64 well-known prefix 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
        return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
      }
      if (g[2] === 0x0001) return true;
    }
    // 6to4 2002::/16 — check embedded IPv4
    if (g[0] === 0x2002) {
      if (isPrivateOrReservedIPv4Octets(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff)) {
        return true;
      }
    }
    // Unique Local fc00::/7
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // Link-Local fe80::/10 & deprecated Site-Local fec0::/10
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    // Multicast ff00::/8
    if ((g[0] & 0xff00) === 0xff00) return true;
    // Discard-Only 100::/64
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // Documentation 2001:db8::/32
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    return false;
  }

  return true;
}

async function assertSafeSmtpHost(host) {
  const normalized = String(host || '').trim().toLowerCase().replace(/\.+$/, '');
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
    // Prefer IPv4 address because some hosted environments (e.g., Render Free) lack outbound IPv6 routing
    const preferredRecord = records.find((rec) => rec.family === 4) || records[0];
    return { safe: true, resolvedAddress: preferredRecord.address, host: normalized };
  } catch (_) {
    return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
  }
}

function buildTransporter(host, port, secure, user, pass, timeoutMs = 15000, resolvedAddress) {
  return nodemailer.createTransport({
    host: resolvedAddress || host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 12000),
    socketTimeout: timeoutMs + 5000,
  });
}

function isSmtpAuthError(err) {
  const errMsg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === 'EAUTH' ||
    errMsg.includes('Invalid login') ||
    errMsg.includes('535') ||
    errMsg.includes('Username and Password not accepted') ||
    errMsg.includes('Application-specific password required')
  );
}

function getSmtpPortCandidates(primaryPort) {
  if (primaryPort === 465) return [465, 587];
  if (primaryPort === 587) return [587, 465];
  // Render Free blocks outbound port 25; fall back to 465 and 587
  if (primaryPort === 25) return [465, 587, 25];
  return [primaryPort, 465, 587];
}

async function verifySmtpConnection(host, primaryPort, user, pass, resolvedAddress) {
  let lastErr = null;
  const ports = getSmtpPortCandidates(primaryPort);
  for (let i = 0; i < ports.length; i += 1) {
    const p = ports[i];
    // 15s for primary port, 10s for fallback so total stays under 30s server.requestTimeout
    const timeoutMs = i === 0 ? 15000 : 10000;
    const t = buildTransporter(host, p, p === 465, user, pass, timeoutMs, resolvedAddress);
    try {
      await t.verify();
      return { ok: true, port: p };
    } catch (err) {
      lastErr = err;
      if (isSmtpAuthError(err)) {
        break;
      }
    } finally {
      try {
        t.close();
      } catch (_) {}
    }
  }
  return { ok: false, error: lastErr };
}

function formatEditorialDate(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return {
      shortHeader: `${get('day')}/${get('month')} • ${get('hour')}:${get('minute')}`,
      fullDate: `${get('hour')}:${get('minute')}, ${get('day')}/${get('month')}/${get('year')}`,
    };
  } catch (_) {
    const iso = date.toISOString().slice(0, 16).replace('T', ' ');
    return { shortHeader: iso, fullDate: iso };
  }
}

function buildReminderEmailHtml({ content = '', taskText = '', noteTitle = '', subject = '' }) {
  const safeContent = escapeHtml(content || '').replace(/\r?\n/g, '<br />');
  const safeTaskText = escapeHtml(taskText || '').replace(/\r?\n/g, '<br />');
  const safeNoteTitle = escapeHtml(noteTitle || '');
  const rawMeta = `${subject || ''} ${noteTitle || ''}`.toLowerCase();

  const isOverdue = /quá hạn|overdue/i.test(rawMeta);
  const isTestEmail = /kiểm tra|kết nối|test/i.test(rawMeta);

  const statusBadge = isOverdue
    ? {
        text: 'NHẮC VIỆC QUÁ HẠN',
        dot: '#FF3B30',
        fg: '#C81E1E',
        bg: '#FEF2F2',
        border: '#FECACA',
        stateLabel: 'Cần xử lý ngay',
        stateColor: '#C81E1E',
      }
    : isTestEmail
    ? {
        text: 'XÁC NHẬN KẾT NỐI SMTP',
        dot: '#34C759',
        fg: '#15803D',
        bg: '#F0FDF4',
        border: '#BBF7D0',
        stateLabel: 'Kết nối ổn định',
        stateColor: '#15803D',
      }
    : {
        text: 'LỊCH NHẮC THU MUA',
        dot: '#0071E3',
        fg: '#0066CC',
        bg: '#EFF6FF',
        border: '#BFDBFE',
        stateLabel: 'Đến giờ thực hiện',
        stateColor: '#0066CC',
      };

  const heroTitle =
    safeNoteTitle ||
    (safeTaskText ? safeTaskText.slice(0, 120) : 'Thông báo công việc');

  const showLinkedNoteMeta = Boolean(safeNoteTitle && safeTaskText);

  const preheaderText = escapeHtml(
    (taskText || content || noteTitle || 'Thông báo từ Trợ Lý Thu Mua • Farmers Market Vietnam').slice(0, 140)
  );
  const { shortHeader, fullDate } = formatEditorialDate();
  const safeShortHeader = escapeHtml(shortHeader);
  const safeFullDate = escapeHtml(fullDate);
  const workspaceUrl = 'https://fm-workspace.vercel.app';
  const logoUrl = `${workspaceUrl}/logo.png`;
  const appleFont =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  const politeIntro = isOverdue
    ? 'Xin chào, hệ thống ghi nhận đầu việc dưới đây đã quá thời gian dự kiến. Vui lòng kiểm tra và cập nhật tiến độ trên FM Workspace.'
    : isTestEmail
    ? 'Xin chào, cấu hình gửi email tự động (Gmail SMTP) của bạn đã hoạt động ổn định và sẵn sàng gửi thông báo nhắc việc.'
    : 'Xin chào, đã đến thời gian nhắc nhở cho công việc bạn đã hẹn. Dưới đây là thông tin chi tiết để bạn tiện theo dõi và xử lý.';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${heroTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#EEF2F7;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#EEF2F7;">
    ${preheaderText}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#EEF2F7;background-image:linear-gradient(180deg,#EEF2F7 0%,#E6ECF5 100%);width:100%;margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:36px 16px 44px 16px;">
        <!-- Apple Liquid Glass 2027 Main Card -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;background-color:#FFFFFF;border-radius:28px;border:1px solid #FFFFFF;box-shadow:0 24px 60px rgba(15,23,42,0.10),0 4px 16px rgba(15,23,42,0.04);overflow:hidden;">
          <!-- Liquid Glass Deep Navy Header -->
          <tr>
            <td style="background-color:#0F172A;background-image:linear-gradient(135deg,#0F172A 0%,#162A54 58%,#102042 100%);padding:22px 28px;border-bottom:1px solid rgba(255,255,255,0.12);">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding:0;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:13px;">
                          <img src="${logoUrl}" width="42" height="42" alt="Farmers Market" style="display:block;width:42px;height:42px;border-radius:12px;border:1px solid rgba(255,212,0,0.55);object-fit:cover;background-color:#FFD400;" />
                        </td>
                        <td valign="middle">
                          <div style="font-family:${appleFont};font-size:16px;font-weight:700;letter-spacing:-0.015em;color:#FFFFFF;line-height:1.2;">
                            Farmers Market
                          </div>
                          <div style="font-family:${appleFont};font-size:10.5px;font-weight:600;letter-spacing:0.11em;color:#FFD400;text-transform:uppercase;margin-top:3px;">
                            FM Workspace &bull; Trợ Lý Thu Mua
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="padding-left:12px;">
                    <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.20);font-family:${appleFont};font-size:11.5px;font-weight:600;color:#E2E8F0;white-space:nowrap;">
                      ${safeShortHeader}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content Surface -->
          <tr>
            <td style="padding:28px 28px 26px 28px;background-color:#FFFFFF;">
              <!-- Status Pill -->
              <div style="margin:0 0 14px 0;">
                <span style="display:inline-block;padding:5px 12px;border-radius:999px;background-color:${statusBadge.bg};border:1px solid ${statusBadge.border};font-family:${appleFont};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${statusBadge.fg};">
                  <span style="color:${statusBadge.dot};font-size:10px;vertical-align:middle;">&#9679;</span>&nbsp; ${statusBadge.text}
                </span>
              </div>

              <!-- Hero Title -->
              <h1 style="margin:0 0 10px 0;font-family:${appleFont};font-size:24px;font-weight:700;line-height:1.25;letter-spacing:-0.025em;color:#0F172A;">
                ${heroTitle}
              </h1>

              <!-- Polite Intro -->
              <p style="margin:0 0 20px 0;font-family:${appleFont};font-size:14.5px;line-height:1.65;color:#475569;">
                ${politeIntro}
              </p>

              <!-- Smart Info Bento Grid (2 columns) -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;">
                <tr>
                  <td width="50%" valign="top" style="padding-right:6px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:16px;">
                      <tr>
                        <td style="padding:12px 14px;">
                          <div style="font-family:${appleFont};font-size:10.5px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#64748B;margin-bottom:4px;">
                            Thời gian nhắc
                          </div>
                          <div style="font-family:${appleFont};font-size:13.5px;font-weight:600;color:#0F172A;">
                            ${safeFullDate}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td width="50%" valign="top" style="padding-left:6px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:16px;">
                      <tr>
                        <td style="padding:12px 14px;">
                          <div style="font-family:${appleFont};font-size:10.5px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#64748B;margin-bottom:4px;">
                            Trạng thái
                          </div>
                          <div style="font-family:${appleFont};font-size:13.5px;font-weight:600;color:${statusBadge.stateColor};">
                            ${statusBadge.stateLabel}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Task / Note Detail Glass Card -->
              ${(safeTaskText || safeContent) ? `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;background-color:#F8FAFC;background-image:linear-gradient(180deg,#F8FAFC 0%,#F1F5F9 100%);border-radius:18px;border:1px solid #E2E8F0;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div style="font-family:${appleFont};font-size:10.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748B;margin-bottom:8px;">
                      ${safeTaskText ? 'Đầu việc cần xử lý' : 'Nội dung chi tiết'}
                    </div>
                    ${safeTaskText ? `
                    <div style="font-family:${appleFont};font-size:15.5px;font-weight:600;line-height:1.5;color:#0F172A;${safeContent ? 'margin-bottom:8px;' : ''}">
                      ${safeTaskText}
                    </div>` : ''}
                    ${safeContent ? `
                    <div style="font-family:${appleFont};font-size:14px;line-height:1.65;color:#334155;">
                      ${safeContent}
                    </div>` : ''}
                    ${showLinkedNoteMeta ? `
                    <div style="margin-top:12px;padding-top:10px;border-top:1px solid #E2E8F0;font-family:${appleFont};font-size:12px;color:#64748B;">
                      Thuộc ghi chú: <strong style="color:#0F172A;font-weight:600;">${safeNoteTitle}</strong>
                    </div>` : ''}
                  </td>
                </tr>
              </table>` : ''}

              <!-- Action Bar -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding-top:18px;border-top:1px solid #E2E8F0;">
                <tr>
                  <td valign="middle">
                    <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 22px;border-radius:999px;background-color:#0071E3;background-image:linear-gradient(180deg,#0A84FF 0%,#0066CC 100%);color:#FFFFFF;font-family:${appleFont};font-size:13.5px;font-weight:600;text-decoration:none;letter-spacing:-0.01em;box-shadow:0 4px 14px rgba(0,113,227,0.28);">
                      Mở FM Workspace &rarr;
                    </a>
                  </td>
                  <td align="right" valign="middle" style="padding-left:12px;">
                    <span style="font-family:${appleFont};font-size:11.5px;color:#94A3B8;">
                      Cập nhật tức thì trên hệ thống
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- Minimalist Apple Footer -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;margin-top:18px;">
          <tr>
            <td align="center" style="font-family:${appleFont};font-size:11.5px;line-height:1.65;color:#64748B;padding:0 16px;">
              <strong>Farmers Market Vietnam</strong> &bull; Hệ thống Trợ Lý Thu Mua (FM Workspace)<br />
              <span style="color:#94A3B8;font-size:11px;">Email thông báo tự động &mdash; Vui lòng không trả lời trực tiếp email này.</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function mapSmtpErrorMessage(err) {
  const errMsg = String(err?.message || '');
  const code = String(err?.code || '');
  if (isSmtpAuthError(err)) {
    return 'Google từ chối mật khẩu. Vui lòng tạo "Mật khẩu ứng dụng" (App Password 16 ký tự tại myaccount.google.com/apppasswords) thay vì mật khẩu thông thường.';
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ESOCKET' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'EAI_AGAIN' ||
    /ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|Greeting never received|timeout/i.test(errMsg)
  ) {
    return 'Kết nối tới máy chủ Google Mail bị quá thời gian (Timeout) hoặc bị gián đoạn. Vui lòng thử lại sau vài giây.';
  }
  return 'Không thể xác thực với máy chủ gửi thư. Vui lòng kiểm tra lại cấu hình SMTP và Mật khẩu ứng dụng.';
}

async function handleNotificationsRoute(req, res, pathname) {
  // GET /notifications/smtp-status (stateless client-local SMTP only; no server env fallback)
  if (pathname === '/notifications/smtp-status' && req.method === 'GET') {
    return res.status(200).json({
      success: true,
      configured: false,
      message: 'Cấu hình SMTP được lưu cục bộ trên trình duyệt của bạn.',
    });
  }

  // POST /notifications/verify-smtp (stateless verification)
  if (pathname === '/notifications/verify-smtp' && req.method === 'POST') {
    if (!requireAllowedOriginInHosted(req, res)) {
      return;
    }
    if (!checkRateLimit(req, res, 'smtp:verify', { max: 15, windowMs: 10 * 60 * 1000 })) {
      return;
    }
    const parsed = verifySmtpSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const cleanUser = sanitizeHeaderValue(parsed.data.user);
    const cleanPass = parsed.data.pass.replace(/\s+/g, '');
    const smtpHost = parsed.data.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      return sendError(res, 400, 'ValidationError', hostCheck.reason);
    }

    const isGmail = smtpHost.includes('gmail') || cleanUser.includes('@gmail.com');
    const primaryPort = parsed.data.port || (isGmail ? 465 : 587);

    const check = await verifySmtpConnection(smtpHost, primaryPort, cleanUser, cleanPass, hostCheck.resolvedAddress);
    if (check.ok) {
      return res.status(200).json({
        success: true,
        configured: true,
        smtpHost,
        smtpPort: check.port,
        smtpUser: cleanUser,
        senderName: sanitizeHeaderValue(parsed.data.senderName || 'Trợ Lý Thu Mua • Farmers Market'),
        message: 'Xác thực và kết nối máy chủ gửi thư SMTP thành công!',
      });
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(check.error),
    });
  }

  // POST /notifications/send-reminder-email (stateless relay requiring explicit client-supplied smtpConfig)
  if (
    (pathname === '/notifications/send-reminder-email' || pathname === '/notifications/test-email') &&
    req.method === 'POST'
  ) {
    if (!requireAllowedOriginInHosted(req, res)) {
      return;
    }
    if (!checkRateLimit(req, res, 'smtp:send', { max: 20, windowMs: 10 * 60 * 1000 })) {
      return;
    }
    const parsed = sendEmailSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { to, subject, content, noteTitle, taskText, smtpConfig: passedConfig } = parsed.data;
    if (!passedConfig || !passedConfig.user || !passedConfig.pass) {
      return res.status(400).json({
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      });
    }
    const activeConfig = {
      user: passedConfig.user,
      pass: passedConfig.pass.replace(/\s+/g, ''),
      host: passedConfig.host || 'smtp.gmail.com',
      port: passedConfig.port || 465,
      senderName: passedConfig.senderName || 'Trợ Lý Thu Mua • Farmers Market',
    };

    const cleanUser = sanitizeHeaderValue(String(activeConfig.user));
    const cleanTo = sanitizeHeaderValue(to);
    const cleanPass = String(activeConfig.pass).trim().replace(/\s+/g, '');
    const smtpHost = activeConfig.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      return sendError(res, 400, 'ValidationError', hostCheck.reason);
    }

    const isGmail = smtpHost.includes('gmail') || cleanUser.includes('@gmail.com');
    const primaryPort = Number(activeConfig.port) || (isGmail ? 465 : 587);
    if (!ALLOWED_SMTP_PORTS.has(primaryPort)) {
      return sendError(res, 400, 'ValidationError', 'Cổng SMTP không được hỗ trợ.');
    }
    const senderName = sanitizeHeaderValue(activeConfig.senderName || 'Trợ Lý Thu Mua • Farmers Market');

    const mailSubject = sanitizeHeaderValue(
      subject || `[FM Workspace] Nhắc việc: ${taskText || noteTitle || 'Thông báo từ hệ thống'}`
    );

    const mailHtml = buildReminderEmailHtml({ content, taskText, noteTitle, subject: mailSubject });

    let lastSendErr = null;
    const ports = getSmtpPortCandidates(primaryPort);
    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const timeoutMs = i === 0 ? 15000 : 10000;
      const transporter = buildTransporter(
        smtpHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        timeoutMs,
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
        lastSendErr = err;
        if (isSmtpAuthError(err)) {
          break;
        }
      } finally {
        try {
          transporter.close();
        } catch (_) {}
      }
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(lastSendErr),
    });
  }

  const safePath = sanitizeHeaderValue(pathname).slice(0, 120);
  return sendError(res, 404, 'NotFound', `Endpoint ${safePath} không tồn tại`);
}

module.exports = {
  handleNotificationsRoute,
  isPrivateOrReservedIp,
  isAlternativeIpNotation,
  assertSafeSmtpHost,
  buildReminderEmailHtml,
};
