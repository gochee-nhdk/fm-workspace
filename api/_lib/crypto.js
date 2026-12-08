const crypto = require('crypto');
const logger = require('./logger');

const DEV_FALLBACK_SECRET = 'dev_secret_farmers_market_local_development_only_2026';
const DEV_FALLBACK_ENC_KEY = 'dev_encryption_key_farmers_market_local_only_2026';
const ACCESS_TOKEN_TTL_SEC = 60 * 60; // 1 hour (rotated via HttpOnly refresh cookie)
const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;

function isProductionWithoutLocalDev() {
  return (
    (process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV) || process.env.NODE_ENV === 'production') &&
    !process.env.LOCAL_DEV
  );
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim();
  if (secret) return secret;
  if (isProductionWithoutLocalDev()) {
    throw new Error('[Security] JWT_SECRET environment variable is required in production.');
  }
  return DEV_FALLBACK_SECRET;
}

function getRawEncryptionSecret(allowJwtFallback = false) {
  const encKey = process.env.ENCRYPTION_KEY?.trim();
  if (encKey) return encKey;
  if (allowJwtFallback) {
    const jwt = process.env.JWT_SECRET?.trim();
    if (jwt) return jwt;
  }
  if (isProductionWithoutLocalDev()) {
    throw new Error('[Security] Dedicated ENCRYPTION_KEY environment variable is required in production.');
  }
  return DEV_FALLBACK_ENC_KEY;
}

function getEncryptionKeyV2() {
  const raw = getRawEncryptionSecret(false);
  return Buffer.from(
    crypto.hkdfSync('sha256', raw, 'fm-workspace-hkdf-salt-v2', 'aes-256-gcm-at-rest', 32)
  );
}

function getLegacyEncryptionKeyV1() {
  const raw = getRawEncryptionSecret(true);
  return crypto.createHash('sha256').update(raw).digest();
}

function encryptSecret(plaintext) {
  if (plaintext === null || plaintext === undefined) return '';
  const str = String(plaintext);
  if (!str) return '';
  const key = getEncryptionKeyV2();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('enc:v2', 'utf8'));
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v2:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(ciphertext) {
  if (!ciphertext || typeof ciphertext !== 'string') return '';
  if (!ciphertext.startsWith('enc:v1:') && !ciphertext.startsWith('enc:v2:')) return ciphertext;
  const parts = ciphertext.split(':');
  if (parts.length !== 5) return '';
  const version = parts[1];
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const data = Buffer.from(parts[4], 'base64');
    if (iv.length !== 12 || tag.length !== 16) return '';
    const key = version === 'v2' ? getEncryptionKeyV2() : getLegacyEncryptionKeyV1();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    if (version === 'v2') {
      decipher.setAAD(Buffer.from('enc:v2', 'utf8'));
    }
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (err) {
    logger.warn('Secret decryption failed (wrong key or tampered ciphertext)', { version, reason: err?.message });
    return '';
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex');
  return `scrypt2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${derived}`;
}

function hashPasswordAsync(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`scrypt2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts[0] === 'scrypt2' && parts.length === 6) {
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const [, , , , salt, hashHex] = parts;
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
    const expectedBuf = Buffer.from(hashHex, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, 64, { N, r, p });
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const expectedBuf = Buffer.from(hashHex, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, 64);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function verifyPasswordAsync(password, storedHash) {
  return new Promise((resolve) => {
    if (!password || !storedHash || typeof storedHash !== 'string') return resolve(false);
    const parts = storedHash.split(':');
    let salt;
    let hashHex;
    let opts = {};
    if (parts[0] === 'scrypt2' && parts.length === 6) {
      const N = Number(parts[1]);
      const r = Number(parts[2]);
      const p = Number(parts[3]);
      if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return resolve(false);
      salt = parts[4];
      hashHex = parts[5];
      opts = { N, r, p };
    } else if (parts[0] === 'scrypt' && parts.length === 3) {
      salt = parts[1];
      hashHex = parts[2];
    } else {
      return resolve(false);
    }
    const expectedBuf = Buffer.from(hashHex, 'hex');
    crypto.scrypt(password, salt, 64, opts, (err, actualBuf) => {
      if (err || expectedBuf.length !== actualBuf.length) return resolve(false);
      resolve(crypto.timingSafeEqual(expectedBuf, actualBuf));
    });
  });
}

// Constant-time dummy check to mitigate timing-based user enumeration (lazy-initialized)
let dummyScryptHash = null;
async function dummyPasswordCheck(password) {
  try {
    if (!dummyScryptHash) {
      dummyScryptHash = await hashPasswordAsync('dummy_constant_time_password_2026');
    }
    await verifyPasswordAsync(password || 'dummy', dummyScryptHash);
  } catch (_) {}
}

function signJwt(payload, expiresInSeconds = ACCESS_TOKEN_TTL_SEC) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + expiresInSeconds,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function signRefreshToken(userId) {
  return signJwt({ id: userId, typ: 'refresh' }, REFRESH_TOKEN_TTL_SEC);
}

function parseCookies(req) {
  const header = req?.headers?.cookie;
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch (_) {
        out[k] = v;
      }
    }
  }
  return out;
}

function buildCookie(name, value, maxAgeSec, secure) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

function setAuthCookies(res, accessToken, refreshToken, secure) {
  const cookies = [
    buildCookie('fm_access_token', accessToken, ACCESS_TOKEN_TTL_SEC, secure),
    buildCookie('fm_refresh_token', refreshToken, REFRESH_TOKEN_TTL_SEC, secure),
  ];
  res.setHeader('Set-Cookie', cookies);
}

function clearAuthCookies(res, secure) {
  const cookies = [
    buildCookie('fm_access_token', '', 0, secure),
    buildCookie('fm_refresh_token', '', 0, secure),
  ];
  res.setHeader('Set-Cookie', cookies);
}

function verifyJwt(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Thiếu token xác thực' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, error: 'Cấu trúc JWT token không hợp lệ' };
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signatureB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, error: 'Chữ ký JWT không hợp lệ hoặc đã bị can thiệp' };
  }

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (!header || header.alg !== 'HS256') {
      return { valid: false, error: 'Thuật toán JWT không hợp lệ' };
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') {
      return { valid: false, error: 'Nội dung payload token không hợp lệ' };
    }
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      return { valid: false, error: 'Token thiếu thời hạn sử dụng hợp lệ' };
    }
    const nowMs = Date.now();
    if (nowMs >= payload.exp * 1000) {
      return { valid: false, error: 'Phiên đăng nhập đã hết hạn' };
    }
    if (typeof payload.nbf === 'number' && Number.isFinite(payload.nbf) && nowMs < payload.nbf * 1000) {
      return { valid: false, error: 'Token chưa có hiệu lực' };
    }
    return { valid: true, user: payload, rawToken: token };
  } catch (_) {
    return { valid: false, error: 'Nội dung payload token không hợp lệ' };
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token).trim()).digest('hex');
}

function maskSecret(secret, prefixLen = 6, suffixLen = 4) {
  if (!secret || typeof secret !== 'string') return '';
  if (secret.length <= prefixLen + suffixLen) {
    return '••••••••';
  }
  return `${secret.slice(0, prefixLen)}••••••••${secret.slice(-suffixLen)}`;
}

module.exports = {
  ACCESS_TOKEN_TTL_SEC,
  REFRESH_TOKEN_TTL_SEC,
  getJwtSecret,
  encryptSecret,
  decryptSecret,
  hashPassword,
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
  dummyPasswordCheck,
  signJwt,
  signRefreshToken,
  verifyJwt,
  hashToken,
  maskSecret,
  parseCookies,
  setAuthCookies,
  clearAuthCookies,
};
