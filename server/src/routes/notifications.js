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
  getClientIp,
  logSecurityEvent,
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
  dueAt: z.string().max(100).nullish(),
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

function buildTransporter(host, port, secure, user, pass, timeoutMs = 10000, resolvedAddress) {
  return nodemailer.createTransport({
    host: resolvedAddress || host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 9000),
    socketTimeout: timeoutMs + 2000,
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
  // Render Free blocks outbound port 25; cap to 2 ports so retries stay under 30s server.requestTimeout
  if (primaryPort === 25) return [465, 587];
  return [primaryPort, 465];
}

async function verifySmtpConnection(host, primaryPort, user, pass, resolvedAddress) {
  let lastErr = null;
  const ports = getSmtpPortCandidates(primaryPort);
  for (let i = 0; i < ports.length; i += 1) {
    const p = ports[i];
    // 10s for primary port, 9s for fallback so total stays safely under 30s server.requestTimeout
    const timeoutMs = i === 0 ? 10000 : 9000;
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
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: pathname,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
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

    const { to, subject, content, noteTitle, taskText, dueAt, smtpConfig: passedConfig } = parsed.data;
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
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: pathname,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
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
