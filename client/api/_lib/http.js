const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// shortcut: in-memory per-instance rate limiter (resets on Vercel serverless cold start; upgrade to Upstash Redis/Vercel KV if multi-instance strict throttling is needed)
const RATE_LIMIT_BUCKETS = new Map();
const MAX_RATE_LIMIT_KEYS = 2000;
const MAX_JSON_DEPTH = 12;
const MAX_JSON_NODES = 10000;
const SAFE_HOST_HEADER_RE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;
const HEADER_INJECTION_RE = /[\r\n\0\u0085\u2028\u2029]/;
const SAFE_TEAM_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function buildVercelTeamPreviewRegex() {
  const slug = String(process.env.VERCEL_TEAM_SLUG || '').trim();
  if (!slug || !SAFE_TEAM_SLUG_RE.test(slug)) return null;
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^https:\\/\\/fm-workspace-[a-z0-9-]+-${escaped}\\.vercel\\.app$`, 'i');
}

function isHostedEnvironment() {
  return (
    Boolean(process.env.RENDER) ||
    process.env.VERCEL === '1' ||
    Boolean(process.env.VERCEL_ENV) ||
    process.env.HOSTED === 'true' ||
    (process.env.NODE_ENV === 'production' && !process.env.LOCAL_DEV && !process.env.ELECTRON_RUN)
  );
}

function sanitizeObject(obj, depth = 0, state = { nodes: 0 }) {
  if (depth > MAX_JSON_DEPTH) {
    const err = new Error('JSON nesting depth exceeds maximum allowed limit');
    err.code = 'PAYLOAD_TOO_DEEP';
    throw err;
  }
  if (obj === null || obj === undefined || typeof obj !== 'object') {
    return obj;
  }
  state.nodes += 1;
  if (state.nodes > MAX_JSON_NODES) {
    const err = new Error('JSON payload exceeds maximum allowed complexity');
    err.code = 'PAYLOAD_TOO_COMPLEX';
    throw err;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObject(item, depth + 1, state));
  }
  const clean = {};
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_PROTO_KEYS.has(key)) continue;
    clean[key] = sanitizeObject(obj[key], depth + 1, state);
  }
  return clean;
}

function safeJsonParse(raw) {
  const parsed = JSON.parse(raw, (key, value) => {
    if (DANGEROUS_PROTO_KEYS.has(key)) return undefined;
    return value;
  });
  return sanitizeObject(parsed);
}

function normalizeOrigin(url) {
  if (!url || typeof url !== 'string') return '';
  if (HEADER_INJECTION_RE.test(url)) return '';
  return url.trim().replace(/\/+$/, '');
}

function evaluateOrigin(req) {
  const origin = req.headers.origin;
  const host = typeof req.headers.host === 'string' && SAFE_HOST_HEADER_RE.test(req.headers.host)
    ? req.headers.host
    : '';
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
  // Always trust the canonical production Vercel frontend even when Render sets RENDER_EXTERNAL_URL
  envOrigins.add('https://fm-workspace.vercel.app');

  let isAllowedOrigin = false;
  let safeNormalizedOrigin = '';
  const hasOrigin = Boolean(origin);
  if (!origin) {
    isAllowedOrigin = true; // Same-origin, server-to-server, Render healthcheck
  } else {
    safeNormalizedOrigin = normalizeOrigin(origin);
    if (safeNormalizedOrigin) {
      const matchesSameHost =
        Boolean(host) &&
        (safeNormalizedOrigin === `https://${host}` ||
          (!hosted && safeNormalizedOrigin === `http://${host}`));
      const matchesLocalDev =
        !hosted && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(safeNormalizedOrigin);
      const teamPreviewRegex = buildVercelTeamPreviewRegex();
      const matchesTeamPreview = Boolean(teamPreviewRegex && teamPreviewRegex.test(safeNormalizedOrigin));

      if (
        envOrigins.has(safeNormalizedOrigin) ||
        matchesTeamPreview ||
        matchesSameHost ||
        matchesLocalDev
      ) {
        isAllowedOrigin = true;
      }
    }
  }

  return { isAllowedOrigin, safeNormalizedOrigin, hasOrigin, hosted };
}

function requireAllowedOriginInHosted(req, res) {
  const { isAllowedOrigin, hasOrigin, hosted } = evaluateOrigin(req);
  if (hosted && (!hasOrigin || !isAllowedOrigin)) {
    logSecurityEvent('auth.origin_denied', {
      reason: hasOrigin ? 'untrusted_origin' : 'missing_origin',
      ip: getClientIp(req),
      method: req.method,
      path: sanitizeHeaderValue(String(req.url || '')).slice(0, 120),
    });
    sendError(res, 403, 'Forbidden', 'Origin không hợp lệ hoặc bị thiếu trên môi trường production');
    return false;
  }
  return true;
}

function applyCorsAndSecurityHeaders(req, res) {
  const { isAllowedOrigin, safeNormalizedOrigin, hasOrigin } = evaluateOrigin(req);

  if (isAllowedOrigin && safeNormalizedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', safeNormalizedOrigin);
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, X-Requested-With, X-Suppress-Error-Toast, Authorization'
  );
  res.setHeader('Access-Control-Max-Age', '86400');

  // Hardened Security Headers (OWASP A02:2025)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');

  return { isAllowedOrigin, hasOrigin };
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
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/**
 * Resolve real client IP behind reverse proxies (Vercel / Render / Cloudflare).
 * Prefers platform-verified headers (`x-vercel-forwarded-for`, `x-real-ip`),
 * falling back to the LAST hop appended by the trusted proxy in `x-forwarded-for`
 * so clients cannot spoof the leftmost IP to bypass rate limits.
 */
function getClientIp(req) {
  const vercelFwd = req.headers['x-vercel-forwarded-for'];
  if (typeof vercelFwd === 'string' && vercelFwd.trim().length > 0) {
    const first = vercelFwd
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)[0];
    if (first) return first;
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim().length > 0) {
    return realIp.trim();
  }
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    const hops = fwd
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function checkRateLimit(req, res, bucket, { max = 30, windowMs = 5 * 60 * 1000, keySuffix = '' } = {}) {
  const ip = getClientIp(req) || 'unknown';
  const key = `${bucket}:${ip}${keySuffix ? `:${keySuffix}` : ''}`;
  const now = Date.now();

  if (RATE_LIMIT_BUCKETS.size >= MAX_RATE_LIMIT_KEYS) {
    for (const [k, v] of RATE_LIMIT_BUCKETS.entries()) {
      if (v.resetAt <= now) RATE_LIMIT_BUCKETS.delete(k);
    }
    // Enforce strict memory cap even under high-cardinality IP flood
    while (RATE_LIMIT_BUCKETS.size >= MAX_RATE_LIMIT_KEYS) {
      const oldestKey = RATE_LIMIT_BUCKETS.keys().next().value;
      if (!oldestKey) break;
      RATE_LIMIT_BUCKETS.delete(oldestKey);
    }
  }

  let entry = RATE_LIMIT_BUCKETS.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    RATE_LIMIT_BUCKETS.set(key, entry);
  }
  entry.count += 1;

  if (entry.count > max) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    logSecurityEvent('ratelimit.exceeded', {
      bucket,
      ip,
      retryAfterSec,
    });
    sendError(
      res,
      429,
      'TooManyRequests',
      'Bạn đang gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.'
    );
    return false;
  }
  return true;
}

function containsHeaderInjection(value) {
  return typeof value === 'string' && HEADER_INJECTION_RE.test(value);
}

function sanitizeHeaderValue(value) {
  return String(value || '')
    .replace(/[\r\n\0\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ')
    .trim();
}

function redactLogSecrets(value) {
  return String(value || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[a-zA-Z0-9_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/"(?:pass|password|apiKey|secret|token|authorization)"\s*:\s*"[^"]*"/gi, '"[REDACTED_FIELD]":"[REDACTED]"');
}

function logSecurityEvent(event, meta = {}, level = 'warn') {
  const safeMeta = {};
  if (meta && typeof meta === 'object') {
    for (const [k, v] of Object.entries(meta)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string') {
        safeMeta[k] = redactLogSecrets(sanitizeHeaderValue(v)).slice(0, 200);
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        safeMeta[k] = v;
      }
    }
  }
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    type: 'security_audit',
    event: sanitizeHeaderValue(String(event || 'unknown')).slice(0, 80),
    ...safeMeta,
  });
  if (level === 'error') {
    console.error(entry);
  } else {
    console.warn(entry);
  }
  return entry;
}

export {
  DANGEROUS_PROTO_KEYS,
  MAX_JSON_DEPTH,
  MAX_JSON_NODES,
  isHostedEnvironment,
  sanitizeObject,
  safeJsonParse,
  normalizeOrigin,
  evaluateOrigin,
  requireAllowedOriginInHosted,
  applyCorsAndSecurityHeaders,
  sendError,
  parseZodError,
  escapeHtml,
  getClientIp,
  checkRateLimit,
  containsHeaderInjection,
  sanitizeHeaderValue,
  redactLogSecrets,
  logSecurityEvent,
};

export const DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024;
export const IMAGE_OCR_MAX_BODY_BYTES = 4 * 1024 * 1024;
const ALLOWED_HTTP_METHODS = new Set(['GET', 'POST', 'OPTIONS', 'HEAD']);

export function prepareVercelRequest(req, res, maxBodyBytes = DEFAULT_MAX_BODY_BYTES) {
  const { isAllowedOrigin } = applyCorsAndSecurityHeaders(req, res);
  const method = String(req.method || 'GET').toUpperCase();

  if (!ALLOWED_HTTP_METHODS.has(method)) {
    sendError(res, 405, 'MethodNotAllowed', 'Phương thức HTTP không được hỗ trợ');
    return { handled: true };
  }

  if (method === 'OPTIONS') {
    if (!isAllowedOrigin && req.headers?.origin) {
      sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
      return { handled: true };
    }
    res.status(200).end();
    return { handled: true };
  }

  if (req.headers?.origin && !isAllowedOrigin) {
    sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
    return { handled: true };
  }

  if (method === 'POST' && !requireAllowedOriginInHosted(req, res)) {
    return { handled: true };
  }

  let body = req.body;
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > maxBodyBytes) {
      sendError(res, 413, 'PayloadTooLarge', 'Dung lượng yêu cầu vượt quá giới hạn cho phép');
      return { handled: true };
    }
    try {
      body = safeJsonParse(body);
    } catch (parseErr) {
      if (parseErr && (parseErr.code === 'PAYLOAD_TOO_DEEP' || parseErr.code === 'PAYLOAD_TOO_COMPLEX')) {
        sendError(res, 400, 'BadRequest', 'Cấu trúc dữ liệu JSON quá sâu hoặc quá phức tạp');
        return { handled: true };
      }
      sendError(res, 400, 'BadRequest', 'Payload JSON không hợp lệ');
      return { handled: true };
    }
  } else if (body && typeof body === 'object') {
    try {
      const approxBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
      if (approxBytes > maxBodyBytes) {
        sendError(res, 413, 'PayloadTooLarge', 'Dung lượng yêu cầu vượt quá giới hạn cho phép');
        return { handled: true };
      }
      body = sanitizeObject(body);
    } catch (err) {
      if (err && (err.code === 'PAYLOAD_TOO_DEEP' || err.code === 'PAYLOAD_TOO_COMPLEX')) {
        sendError(res, 400, 'BadRequest', 'Cấu trúc dữ liệu JSON quá sâu hoặc quá phức tạp');
        return { handled: true };
      }
      sendError(res, 400, 'BadRequest', 'Payload JSON không hợp lệ');
      return { handled: true };
    }
  } else {
    body = {};
  }
  req.body = body;

  if (req.query && typeof req.query === 'object') {
    try {
      req.query = sanitizeObject(req.query);
    } catch {
      sendError(res, 400, 'BadRequest', 'Tham số truy vấn không hợp lệ');
      return { handled: true };
    }
  }

  return { handled: false, method, body };
}
