const {
  isHostedEnvironment,
  sanitizeObject,
  applyCorsAndSecurityHeaders,
  sendError,
} = require('./lib/http');
const { handleAiRoute } = require('./routes/ai');
const { handleNotificationsRoute } = require('./routes/notifications');

const DEFAULT_MAX_BODY_BYTES = 1 * 1024 * 1024; // 1MB default for JSON API calls
const IMAGE_OCR_MAX_BODY_BYTES = 20 * 1024 * 1024; // 20MB for base64 image OCR payloads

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

  if (req.method === 'OPTIONS') {
    if (!isAllowedOrigin && req.headers.origin) {
      return sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
    }
    return res.status(200).end();
  }

  if (req.headers.origin && !isAllowedOrigin) {
    return sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
  }

  const pathname = resolvePathname(req, forcedPath);
  const maxBodyBytes = getMaxBodyBytesForPath(pathname);

  // Parse string body if received as raw text (with per-route size guard)
  if (req.body && typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBodyBytes) {
      return sendError(res, 413, 'PayloadTooLarge', 'Dung lượng yêu cầu vượt quá giới hạn cho phép');
    }
    try {
      req.body = JSON.parse(req.body);
    } catch (_) {
      return sendError(res, 400, 'BadRequest', 'Payload JSON không hợp lệ');
    }
  }

  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query);
  }

  try {
    // 1. Health Check (Render healthCheckPath: /health & /api/health)
    if (pathname === '/health' || pathname === '' || pathname === '/') {
      return res.status(200).json({
        status: 'ok',
        mode: 'local-first-stateless',
        service: 'FM Workspace Backend Proxy (Render)',
        timestamp: new Date().toISOString(),
      });
    }

    // 2. AI Proxy Routes (Stateless — no user account required)
    if (pathname.startsWith('/ai/')) {
      return await handleAiRoute(req, res, pathname);
    }

    // 3. Notifications / SMTP Relay Routes (Stateless — no user account required)
    if (pathname.startsWith('/notifications/')) {
      return await handleNotificationsRoute(req, res, pathname);
    }

    return sendError(
      res,
      404,
      'NotFound',
      `Endpoint ${pathname} không tồn tại trên Backend API`
    );
  } catch (error) {
    console.error('Backend API Error:', error?.message || error);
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
