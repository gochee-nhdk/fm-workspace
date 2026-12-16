const { verifyJwt, hashToken } = require('./crypto');
const { getDb, isHostedEnvironment } = require('./db');

const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RATE_LIMIT_BUCKETS = new Map();
const MAX_RATE_LIMIT_KEYS = 2000;

function sanitizeObject(obj, depth = 0) {
  if (depth > 12 || obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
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
    process.env.RENDER_EXTERNAL_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
  ];
  for (const candidate of candidateEnvUrls) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) envOrigins.add(normalized);
  }
  if (envOrigins.size === 0) {
    envOrigins.add('https://fm-workspace.vercel.app');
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

  if (isAllowedOrigin && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization, X-Suppress-Error-Toast'
  );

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

  // Check token revocation blacklist in Turso/SQLite
  try {
    const db = await getDb();
    const tokenHash = hashToken(token);
    const revoked = await db.execute({
      sql: 'SELECT token_hash FROM revoked_tokens WHERE token_hash = ? LIMIT 1',
      args: [tokenHash],
    });
    if (revoked.rows.length > 0) {
      return { valid: false, error: 'Phiên đăng nhập đã bị thu hồi' };
    }
  } catch (err) {
    return { valid: false, error: 'Không thể xác minh phiên đăng nhập' };
  }

  return check;
}

module.exports = {
  sanitizeObject,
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
