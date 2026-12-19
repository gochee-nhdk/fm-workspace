require('dotenv/config');
const http = require('http');
const { URL } = require('url');
const { handleApiRequest, getMaxBodyBytesForPath } = require('./app');
const { DANGEROUS_PROTO_KEYS, applyCorsAndSecurityHeaders, redactLogSecrets } = require('./lib/http');

const MAX_QUERY_PARAMS = 100;

function enhanceResponse(res) {
  res.status = function status(code) {
    res.statusCode = code;
    return res;
  };
  res.json = function json(payload) {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(payload));
    return res;
  };
  res.send = function send(payload) {
    if (payload === undefined || payload === null) {
      res.end();
      return res;
    }
    if (typeof payload === 'object' && !Buffer.isBuffer(payload)) {
      return res.json(payload);
    }
    res.end(payload);
    return res;
  };
  return res;
}

function parseQuery(rawUrl) {
  const query = Object.create(null);
  try {
    const parsed = new URL(rawUrl || '/', 'http://localhost');
    let count = 0;
    for (const [key, value] of parsed.searchParams.entries()) {
      if (DANGEROUS_PROTO_KEYS.has(key)) continue;
      count += 1;
      if (count > MAX_QUERY_PARAMS) break;
      if (Object.prototype.hasOwnProperty.call(query, key)) {
        if (Array.isArray(query[key])) {
          query[key].push(value);
        } else {
          query[key] = [query[key], value];
        }
      } else {
        query[key] = value;
      }
    }
  } catch (_) {}
  return query;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return resolve('');
    }
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      const err = new Error('Payload too large');
      err.code = 'PAYLOAD_TOO_LARGE';
      req.resume();
      return reject(err);
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        aborted = true;
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (aborted) return;
      reject(err);
    });
  });
}

function createServer() {
  const server = http.createServer(async (req, res) => {
    enhanceResponse(res);
    req.query = parseQuery(req.url);

    try {
      const maxBytes = getMaxBodyBytesForPath(req.url || '/');
      const rawBody = await readRawBody(req, maxBytes);
      req.body = rawBody || undefined;
    } catch (err) {
      applyCorsAndSecurityHeaders(req, res);
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        res.status(413).json({
          success: false,
          error: 'PayloadTooLarge',
          message: 'Dung lượng yêu cầu vượt quá giới hạn cho phép',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: 'BadRequest',
        message: 'Không thể đọc nội dung yêu cầu',
      });
      return;
    }

    await handleApiRequest(req, res);
  });

  // Render Node.js recommended timeouts (keepAliveTimeout < headersTimeout <= requestTimeout)
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  server.requestTimeout = 130000;
  return server;
}

function resolveListenConfig(env = process.env) {
  const parsedPort = Number(env.PORT);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
  const isRender = Boolean(
    env.RENDER ||
    env.RENDER_SERVICE_ID ||
    env.RENDER_EXTERNAL_URL ||
    env.RENDER_INSTANCE_ID
  );
  const isProdOrHosted =
    isRender ||
    env.HOSTED === 'true' ||
    (env.NODE_ENV === 'production' && !env.LOCAL_DEV && !env.ELECTRON_RUN);

  // Cloud hosts (Render) require 0.0.0.0; never allow a stray HOST=127.0.0.1/localhost to hide the port
  const rawHost = typeof env.HOST === 'string' ? env.HOST.trim() : '';
  const host = isProdOrHosted ? '0.0.0.0' : (rawHost || '127.0.0.1');
  return { host, port, isRender, isProdOrHosted };
}

if (require.main === module) {
  const server = createServer();
  const { host, port, isRender } = resolveListenConfig(process.env);

  console.log(
    `[FM Workspace Backend] Booting stateless proxy on http://${host}:${port} (node ${process.version}, render=${isRender}, env=${process.env.NODE_ENV || 'unset'})`
  );

  server.on('error', (err) => {
    console.error('[FM Workspace Backend] Fatal server error:', err?.code || err?.message || err);
    process.exit(1);
  });

  server.listen(port, host, () => {
    console.log(`[FM Workspace Backend] Stateless proxy listening on http://${host}:${port}`);
  });

  const shutdown = (signal) => {
    console.log(`[FM Workspace Backend] Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    console.error('[FM Workspace Backend] Uncaught exception:', redactLogSecrets(err?.stack || err));
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[FM Workspace Backend] Unhandled rejection:', redactLogSecrets(reason?.stack || reason));
    process.exit(1);
  });
}

module.exports = { createServer, resolveListenConfig };
