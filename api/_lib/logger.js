/**
 * Structured JSON logger with automatic secret scrubbing & Vercel request correlation.
 */

const SECRET_PATTERNS = [
  /([?&]key=)[^&\s"']+/gi,
  /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
  /("?(?:password|pass|apiKey|api_key|token|secret|encrypted_pass|credential)"?\s*[:=]\s*"?)[^",\s}]+/gi,
];

function scrubString(input) {
  if (typeof input !== 'string') return input;
  let out = input;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '$1[REDACTED]');
  }
  return out;
}

function scrubMeta(meta) {
  if (!meta || typeof meta !== 'object') return undefined;
  const cleaned = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/pass|secret|token|apikey|authorization|credential/i.test(k)) {
      cleaned[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      cleaned[k] = scrubString(v);
    } else if (v instanceof Error) {
      cleaned[k] = scrubString(v.message);
    } else {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

function emit(level, message, meta, req) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: scrubString(String(message || '')),
    ...(req?.headers?.['x-vercel-id'] ? { requestId: String(req.headers['x-vercel-id']) } : {}),
    ...(meta ? { meta: scrubMeta(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

module.exports = {
  scrubString,
  info: (msg, meta, req) => emit('info', msg, meta, req),
  warn: (msg, meta, req) => emit('warn', msg, meta, req),
  error: (msg, meta, req) => emit('error', msg, meta, req),
};
