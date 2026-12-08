const { verifyJwt, hashToken } = require('./crypto');
const { getDb, isHostedEnvironment } = require('./db');

const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RATE_LIMIT_BUCKETS = new Map();
const MAX_RATE_LIMIT_KEYS = 2000;

function sanitizeObject(obj, depth = 0) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (depth > 12) return Array.isArray(obj) ? [] : {};
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObject(item, depth + 1));
  }
  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (DANGEROUS_PROTO_KEYS.has(key)) continue;
    clean[key] = sanitizeObject(value, depth + 1);
  }
  return clean;
}

function scrubSecrets(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
}

function normalizeOrigin(url) {
  if (!url || typeof url !== 'string') return '';
  return url.trim().replace(/\/+$/, '');
}

function applyCorsAndSecurityHeaders(req, res) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  const hosted = isHostedEnvironment();

  const envOrigins = new Set(
    (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(normalizeOrigin)
      .filter(Boolean)
  );

  const candidateEnvUrls = [
    process.env.CLIENT_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
  ];
  for (const candidate of candidateEnvUrls) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) envOrigins.add(normalized);
  }

  let isAllowedOrigin = false;
  if (!origin) {
    isAllowedOrigin = true; // Same-origin, server-to-server, curl
  } else {
    const normalizedOrigin = normalizeOrigin(origin);
    const matchesSameHost =
      Boolean(host) &&
      (normalizedOrigin === `https://${host}` ||
        (!hosted && normalizedOrigin === `http://${host}`));
    const matchesLocalDev =
      !hosted && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin);

    if (envOrigins.has(normalizedOrigin) || matchesSameHost || matchesLocalDev) {
      isAllowedOrigin = true;
    }
  }

  res.setHeader('Vary', 'Origin');
  if (isAllowedOrigin) {
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization, If-None-Match'
    );
  }

  // Hardened Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');

  return { isAllowedOrigin };
}

function sendError(res, status, error, message, details) {
  const payload = {
    success: false,
    error,
    message,
  };
  if (details !== undefined) {
    payload.details = details;
  }
  return res.status(status).json(payload);
}

function parseZodError(zodErr) {
  if (!zodErr || !Array.isArray(zodErr.issues)) return 'Dữ liệu đầu vào không hợp lệ.';
  return zodErr.issues.map((i) => i.message).join('; ');
}

function escapeHtml(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientIp(req) {
  const vercelFwd = req.headers['x-vercel-forwarded-for'];
  if (typeof vercelFwd === 'string' && vercelFwd.length > 0) {
    return vercelFwd.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim().length > 0) {
    return realIp.trim();
  }
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || '';
}

function isLoopbackIp(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function sanitizeHeaderValue(str) {
  if (!str || typeof str !== 'string') return '';
  return str.replace(/[\r\n\0]+/g, ' ').trim();
}

function checkRateLimit(req, res, bucket, { max = 30, windowMs = 5 * 60 * 1000, keySuffix = '' } = {}) {
  const now = Date.now();
  const ip = getClientIp(req) || 'unknown';
  const key = `${bucket}:${keySuffix || ip}`;

  if (RATE_LIMIT_BUCKETS.size > MAX_RATE_LIMIT_KEYS) {
    for (const [k, entry] of RATE_LIMIT_BUCKETS) {
      if (now >= entry.resetAt) {
        RATE_LIMIT_BUCKETS.delete(k);
      }
    }
    if (RATE_LIMIT_BUCKETS.size > MAX_RATE_LIMIT_KEYS) {
      const oldestKey = RATE_LIMIT_BUCKETS.keys().next().value;
      if (oldestKey) RATE_LIMIT_BUCKETS.delete(oldestKey);
    }
  }

  let entry = RATE_LIMIT_BUCKETS.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 1, resetAt: now + windowMs };
    RATE_LIMIT_BUCKETS.set(key, entry);
    return true;
  }

  entry.count += 1;
  if (entry.count > max) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    sendError(
      res,
      429,
      'TooManyRequests',
      `Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ${retryAfterSec} giây.`
    );
    return false;
  }
  return true;
}

async function verifyAuth(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false, error: 'Thiếu Authorization Bearer token' };
  }
  const token = authHeader.slice(7).trim();
  const check = verifyJwt(token);
  if (!check.valid) return check;
  if (!check.user?.id || typeof check.user.id !== 'string') {
    return { valid: false, error: 'Token không chứa định danh người dùng hợp lệ' };
  }

  // Single-query verification: checks both revocation blacklist and active account status
  try {
    const db = await getDb();
    const tokenHash = hashToken(token);
    const result = await db.execute({
      sql: `
        SELECT
          u.is_active AS is_active,
          u.role AS role,
          EXISTS(SELECT 1 FROM revoked_tokens r WHERE r.token_hash = ?) AS is_revoked
        FROM users u
        WHERE u.id = ?
        LIMIT 1
      `,
      args: [tokenHash, check.user.id],
    });
    if (result.rows.length === 0) {
      return { valid: false, error: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa' };
    }
    const row = result.rows[0];
    if (Number(row.is_revoked) === 1) {
      return { valid: false, error: 'Phiên đăng nhập đã bị thu hồi' };
    }
    if (Number(row.is_active) === 0) {
      return { valid: false, error: 'Tài khoản đã bị vô hiệu hóa' };
    }
    if (row.role) {
      check.user = { ...check.user, role: row.role };
    }
  } catch (err) {
    return { valid: false, error: 'Không thể xác minh phiên đăng nhập' };
  }

  return check;
}

module.exports = {
  sanitizeObject,
  scrubSecrets,
  applyCorsAndSecurityHeaders,
  sendError,
  parseZodError,
  escapeHtml,
  sanitizeHeaderValue,
  getClientIp,
  isLoopbackIp,
  checkRateLimit,
  verifyAuth,
};
