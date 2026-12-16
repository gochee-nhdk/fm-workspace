const dns = require('dns').promises;
const net = require('net');
const nodemailer = require('nodemailer');
const { z } = require('zod');
const {
  sendError,
  parseZodError,
  escapeHtml,
  sanitizeHeaderValue,
  checkRateLimit,
} = require('../lib/http');

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);

const smtpPortSchema = z.coerce
  .number()
  .int()
  .refine((p) => ALLOWED_SMTP_PORTS.has(p), 'Cổng SMTP không được hỗ trợ (chỉ chấp nhận 25, 465, 587, 2525)');

const smtpHostSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (h) => !h || /^[a-zA-Z0-9.-]+$/.test(h),
    'Tên máy chủ SMTP chứa ký tự không hợp lệ'
  );

const verifySmtpSchema = z.object({
  user: z.string().trim().email('Email SMTP không hợp lệ').max(254),
  pass: z.string().min(1, 'Vui lòng cung cấp Mật khẩu ứng dụng (Google App Password).').max(200),
  host: smtpHostSchema.optional(),
  port: smtpPortSchema.optional(),
  senderName: z.string().trim().max(150).optional(),
});

const sendEmailSchema = z.object({
  to: z.string().trim().email('Địa chỉ email người nhận không hợp lệ').max(254),
  subject: z.string().trim().max(500).optional(),
  content: z.string().max(50000).optional(),
  noteTitle: z.string().max(500).optional(),
  taskText: z.string().max(5000).optional(),
  smtpConfig: z
    .object({
      user: z.string().trim().email().max(254),
      pass: z.string().min(1).max(200),
      host: smtpHostSchema.optional(),
      port: smtpPortSchema.optional(),
      senderName: z.string().trim().max(150).optional(),
    })
    .optional(),
});

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const cleaned = ip.trim().toLowerCase();

  if (cleaned.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(cleaned.slice(7));
  }

  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true;
    if (cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
      return true;
    }
    if (cleaned.startsWith('ff')) return true;
    return false;
  }

  return true;
}

async function assertSafeSmtpHost(host) {
  const normalized = String(host || '').trim().toLowerCase();
  if (
    !normalized ||
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  ) {
    return { safe: false, reason: 'Máy chủ SMTP không hợp lệ hoặc thuộc mạng nội bộ.' };
  }

  if (net.isIP(normalized)) {
    if (isPrivateOrReservedIp(normalized)) {
      return { safe: false, reason: 'Không cho phép kết nối tới địa chỉ IP nội bộ.' };
    }
    return { safe: true };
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
    return { safe: true };
  } catch (_) {
    return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
  }
}

function buildTransporter(host, port, secure, user, pass, timeoutMs = 8000) {
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 6000),
    socketTimeout: timeoutMs + 2000,
  });
}

async function verifySmtpConnection(host, primaryPort, user, pass) {
  let lastErr = null;
  const ports = [primaryPort, primaryPort === 465 ? 587 : 465];
  for (const p of ports) {
    const t = buildTransporter(host, p, p === 465, user, pass, 8000);
    try {
      await t.verify();
      return { ok: true, port: p };
    } catch (err) {
      lastErr = err;
    } finally {
      try {
        t.close();
      } catch (_) {}
    }
  }
  return { ok: false, error: lastErr };
}

function mapSmtpErrorMessage(err) {
  const errMsg = String(err?.message || '');
  if (
    errMsg.includes('Invalid login') ||
    errMsg.includes('535') ||
    errMsg.includes('Username and Password not accepted')
  ) {
    return 'Google từ chối mật khẩu. Vui lòng tạo "Mật khẩu ứng dụng" (App Password 16 ký tự tại myaccount.google.com/apppasswords) thay vì mật khẩu thông thường.';
  }
  if (
    errMsg.includes('ETIMEDOUT') ||
    errMsg.includes('ECONNREFUSED') ||
    errMsg.includes('Greeting never received')
  ) {
    return 'Kết nối tới máy chủ Google Mail bị quá thời gian (Timeout). Vui lòng thử lại sau.';
  }
  return 'Không thể xác thực với máy chủ gửi thư. Vui lòng kiểm tra lại cấu hình SMTP và Mật khẩu ứng dụng.';
}

function getEnvSmtpConfig() {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    return {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 465,
      secure: (Number(process.env.SMTP_PORT) || 465) === 465,
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS.trim(),
      senderName: process.env.SMTP_SENDER_NAME || 'Trợ Lý Thu Mua • Farmers Market',
    };
  }
  return null;
}

async function handleNotificationsRoute(req, res, pathname) {
  // GET /notifications/smtp-status (reports env fallback if configured on Render)
  if (pathname === '/notifications/smtp-status' && req.method === 'GET') {
    const envCfg = getEnvSmtpConfig();
    if (!envCfg) {
      return res.status(200).json({
        success: true,
        configured: false,
        message: 'Cấu hình SMTP được lưu cục bộ trên trình duyệt của bạn.',
      });
    }
    const maskedUser = envCfg.user.replace(/^(.)(.*)(@.*)$/, (_, first, mid, last) =>
      `${first}${'*'.repeat(Math.max(mid.length, 3))}${last}`
    );
    return res.status(200).json({
      success: true,
      configured: true,
      smtpHost: envCfg.host,
      smtpPort: envCfg.port,
      smtpUser: maskedUser,
      senderName: envCfg.senderName,
    });
  }

  // POST /notifications/verify-smtp (stateless verification)
  if (pathname === '/notifications/verify-smtp' && req.method === 'POST') {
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

    const check = await verifySmtpConnection(smtpHost, primaryPort, cleanUser, cleanPass);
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

  // POST /notifications/send-reminder-email (stateless relay using client-supplied local SMTP or env fallback)
  if (
    (pathname === '/notifications/send-reminder-email' || pathname === '/notifications/test-email') &&
    req.method === 'POST'
  ) {
    if (!checkRateLimit(req, res, 'smtp:send', { max: 20, windowMs: 10 * 60 * 1000 })) {
      return;
    }
    const parsed = sendEmailSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { to, subject, content, noteTitle, taskText, smtpConfig: passedConfig } = parsed.data;
    const activeConfig = passedConfig
      ? {
          user: passedConfig.user,
          pass: passedConfig.pass.replace(/\s+/g, ''),
          host: passedConfig.host || 'smtp.gmail.com',
          port: passedConfig.port || 465,
          senderName: passedConfig.senderName || 'Trợ Lý Thu Mua • Farmers Market',
        }
      : getEnvSmtpConfig();

    if (!activeConfig || !activeConfig.user || !activeConfig.pass) {
      return res.status(400).json({
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      });
    }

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

    const safeContent = escapeHtml(content || '');
    const safeTaskText = escapeHtml(taskText || '');
    const safeNoteTitle = escapeHtml(noteTitle || '');
    const mailSubject = sanitizeHeaderValue(
      subject || `[FM Workspace] Nhắc việc: ${taskText || noteTitle || 'Thông báo từ hệ thống'}`
    );

    const mailHtml = `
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

    let lastSendErr = null;
    const ports = [primaryPort, primaryPort === 465 ? 587 : 465];
    for (const p of ports) {
      const transporter = buildTransporter(smtpHost, p, p === 465, cleanUser, cleanPass, 10000);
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

  return sendError(res, 404, 'NotFound', `Endpoint ${pathname} không tồn tại`);
}

module.exports = { handleNotificationsRoute };
