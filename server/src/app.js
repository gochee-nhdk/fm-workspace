const {
  isHostedEnvironment,
  sanitizeObject,
  safeJsonParse,
  applyCorsAndSecurityHeaders,
  requireAllowedOriginInHosted,
  sendError,
  sanitizeHeaderValue,
  getClientIp,
  logSecurityEvent,
} = require('./lib/http');
const { handleAiRoute } = require('./routes/ai');
const { handleNotificationsRoute } = require('./routes/notifications');

const DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024; // 1MB default for JSON API calls
const IMAGE_OCR_MAX_BODY_BYTES = 4 * 1024 * 1024; // 4MB cap aligned with Vercel 4.5MB serverless limit
const ALLOWED_HTTP_METHODS = new Set(['GET', 'POST', 'OPTIONS', 'HEAD']);

function resolvePathname(req, forcedPath) {
  let pathname = forcedPath || '';
  if (!pathname) {
    const rawUrl = req.url || '';
    const cleanUrl = rawUrl.split('?')[0].replace(/^\/api(?=\/|$)/, '');
    pathname = cleanUrl || '/';
  }
  if (!pathname.startsWith('/')) {
    pathname = '/' + pathname;
  }
  if (pathname.length > 1) {
    pathname = pathname.replace(/\/+$/, '');
  }
  return pathname;
}

function getMaxBodyBytesForPath(rawUrl) {
  const pathname = resolvePathname({ url: rawUrl });
  if (pathname === '/ai/extract-image-text') {
    return IMAGE_OCR_MAX_BODY_BYTES;
  }
  return DEFAULT_MAX_BODY_BYTES;
}

async function handleApiRequest(req, res, forcedPath) {
  const { isAllowedOrigin } = applyCorsAndSecurityHeaders(req, res);

  const method = String(req.method || 'GET').toUpperCase();
  if (!ALLOWED_HTTP_METHODS.has(method)) {
    return sendError(res, 405, 'MethodNotAllowed', 'Phương thức HTTP không được hỗ trợ');
  }

  if (method === 'OPTIONS') {
    if (!isAllowedOrigin && req.headers.origin) {
      logSecurityEvent('auth.origin_denied', { method, ip: getClientIp(req), reason: 'preflight_untrusted_origin' });
      return sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
    }
    return res.status(200).end();
  }

  if (req.headers.origin && !isAllowedOrigin) {
    logSecurityEvent('auth.origin_denied', { method, ip: getClientIp(req), reason: 'untrusted_origin' });
    return sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
  }

  // In hosted production, every POST request must present a valid allowlisted Origin
  // (prevents open AI/SMTP relay abuse from headless scripts/curl while keeping GET /health open)
  if (method === 'POST' && !requireAllowedOriginInHosted(req, res)) {
    return;
  }

  const pathname = resolvePathname(req, forcedPath);

  // Fast-path health check for Render GET/HEAD probes before body/query parsing
  if ((method === 'GET' || method === 'HEAD') && (pathname === '/health' || pathname === '' || pathname === '/')) {
    if (method === 'HEAD') {
      return res.status(200).end();
    }
    return res.status(200).json({
      status: 'ok',
      mode: 'local-first-stateless',
      service: 'FM Workspace Backend Proxy (Render)',
      timestamp: new Date().toISOString(),
    });
  }

  const maxBodyBytes = getMaxBodyBytesForPath(pathname);

  // Parse string body if received as raw text (with per-route size, depth & prototype-pollution guard)
  if (req.body && typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBodyBytes) {
      return sendError(res, 413, 'PayloadTooLarge', 'Dung lượng yêu cầu vượt quá giới hạn cho phép');
    }
    try {
      req.body = safeJsonParse(req.body);
    } catch (parseErr) {
      if (parseErr && (parseErr.code === 'PAYLOAD_TOO_DEEP' || parseErr.code === 'PAYLOAD_TOO_COMPLEX')) {
        return sendError(res, 400, 'BadRequest', 'Cấu trúc dữ liệu JSON quá sâu hoặc quá phức tạp');
      }
      return sendError(res, 400, 'BadRequest', 'Payload JSON không hợp lệ');
    }
  } else if (req.body && typeof req.body === 'object') {
    try {
      req.body = sanitizeObject(req.body);
    } catch (err) {
      if (err && (err.code === 'PAYLOAD_TOO_DEEP' || err.code === 'PAYLOAD_TOO_COMPLEX')) {
        return sendError(res, 400, 'BadRequest', 'Cấu trúc dữ liệu JSON quá sâu hoặc quá phức tạp');
      }
      return sendError(res, 400, 'BadRequest', 'Payload JSON không hợp lệ');
    }
  }

  if (req.query && typeof req.query === 'object') {
    try {
      req.query = sanitizeObject(req.query);
    } catch (_) {
      return sendError(res, 400, 'BadRequest', 'Tham số truy vấn không hợp lệ');
    }
  }

  try {
    // 1. AI Proxy Routes (Stateless — no user account required)
    if (pathname.startsWith('/ai/')) {
      return await handleAiRoute(req, res, pathname);
    }

    // 3. Notifications / SMTP Relay Routes (Stateless — no user account required)
    if (pathname.startsWith('/notifications/')) {
      return await handleNotificationsRoute(req, res, pathname);
    }

    const safePath = sanitizeHeaderValue(pathname).slice(0, 120);
    return sendError(
      res,
      404,
      'NotFound',
      `Endpoint ${safePath} không tồn tại trên Backend API`
    );
  } catch (error) {
    logSecurityEvent('server.unhandled_error', {
      path: sanitizeHeaderValue(pathname).slice(0, 120),
      errorName: error?.name || 'Error',
      message: error?.message || 'Unknown error',
    }, 'error');
    const hideDetails = isHostedEnvironment();
    return sendError(
      res,
      500,
      hideDetails ? 'ServerError' : error?.name || 'ServerError',
      hideDetails ? 'Lỗi xử lý yêu cầu phía máy chủ' : error?.message || 'Lỗi xử lý yêu cầu phía máy chủ'
    );
  }
}

module.exports = {
  handleApiRequest,
  getMaxBodyBytesForPath,
  DEFAULT_MAX_BODY_BYTES,
  IMAGE_OCR_MAX_BODY_BYTES,
};
