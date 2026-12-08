const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

// Isolate test database in temp file
const testDbPath = path.join(os.tmpdir(), `fm-workspace-test-${Date.now()}.db`);
process.env.TURSO_DATABASE_URL = `file:${testDbPath}`;
process.env.LOCAL_DEV = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_key_for_unit_tests_32chars_min';
process.env.ENCRYPTION_KEY = 'test_encryption_key_separate_from_jwt_32chars';

const cryptoLib = require('../_lib/crypto');
const httpLib = require('../_lib/http');
const logger = require('../_lib/logger');
const apiHandler = require('../index');

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  const res = {
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      return res;
    },
    end() {
      return res;
    },
    _result() {
      return { statusCode, headers, body };
    },
  };
  return res;
}

test('crypto: encryptSecret v2 uses HKDF + AAD and rejects tampering', () => {
  const secret = 'AIzaSyTestSecretKey123456';
  const enc = cryptoLib.encryptSecret(secret);
  assert.ok(enc.startsWith('enc:v2:'), 'Expected enc:v2 prefix');
  assert.equal(cryptoLib.decryptSecret(enc), secret);

  // Tamper ciphertext
  const parts = enc.split(':');
  parts[4] = Buffer.from('tampered').toString('base64');
  assert.equal(cryptoLib.decryptSecret(parts.join(':')), '');
});

test('crypto: hashPasswordAsync & verifyPasswordAsync (scrypt2)', async () => {
  const hash = await cryptoLib.hashPasswordAsync('StrongPass#2026');
  assert.ok(hash.startsWith('scrypt2:16384:8:1:'));
  assert.equal(await cryptoLib.verifyPasswordAsync('StrongPass#2026', hash), true);
  assert.equal(await cryptoLib.verifyPasswordAsync('WrongPass#2026', hash), false);
});

test('logger: scrubs API keys, Bearer tokens, and passwords', () => {
  const raw = 'Error calling https://aiplatform.googleapis.com?key=AQ.Secret123 Authorization: Bearer abc.def.ghi password="mySecret"';
  const scrubbed = logger.scrubString(raw);
  assert.ok(!scrubbed.includes('AQ.Secret123'));
  assert.ok(!scrubbed.includes('abc.def.ghi'));
  assert.ok(!scrubbed.includes('mySecret'));
  assert.ok(scrubbed.includes('[REDACTED]'));
});

test('http: getClientIp prefers x-vercel-forwarded-for over spoofable x-forwarded-for', () => {
  const req = {
    headers: {
      'x-forwarded-for': '1.2.3.4, 5.6.7.8',
      'x-vercel-forwarded-for': '203.0.113.42',
    },
  };
  assert.equal(httpLib.getClientIp(req), '203.0.113.42');
});

test('http: sanitizeObject strips prototype pollution keys', () => {
  const dirty = JSON.parse('{"safe":"ok","__proto__":{"polluted":true},"constructor":{"bad":1}}');
  const clean = httpLib.sanitizeObject(dirty);
  assert.equal(clean.safe, 'ok');
  assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false);
});

test('API integration: /ai/* rejects unauthenticated requests with 401', async () => {
  const req = {
    method: 'POST',
    url: '/api/ai/writing-tools',
    headers: {},
    body: { text: 'hello', action: 'summarize' },
  };
  const res = createMockRes();
  await apiHandler(req, res, '/ai/writing-tools');
  assert.equal(res._result().statusCode, 401);
});

test('API integration: auth register (>=8 chars), HttpOnly cookies, refresh rotation, and sync 409 conflict', async () => {
  // 1. Short password rejected
  const shortRes = createMockRes();
  await apiHandler(
    { method: 'POST', url: '/api/auth/register', headers: {}, body: { email: 'u1@example.com', password: '123456' } },
    shortRes,
    '/auth/register'
  );
  assert.equal(shortRes._result().statusCode, 400);

  // 2. Valid registration issues HttpOnly cookies + access token
  const regRes = createMockRes();
  await apiHandler(
    { method: 'POST', url: '/api/auth/register', headers: {}, body: { email: 'u1@example.com', password: 'Password123!' } },
    regRes,
    '/auth/register'
  );
  const regOut = regRes._result();
  assert.equal(regOut.statusCode, 201);
  assert.ok(regOut.body.token);
  const setCookie = regOut.headers['set-cookie'];
  assert.ok(Array.isArray(setCookie) && setCookie.some((c) => c.startsWith('fm_access_token=') && c.includes('HttpOnly')));
  assert.ok(setCookie.some((c) => c.startsWith('fm_refresh_token=') && c.includes('HttpOnly')));

  // Extract cookie string for refresh test
  const cookieHeader = setCookie.map((c) => c.split(';')[0]).join('; ');

  // 3. Refresh token rotates and succeeds
  const refreshRes = createMockRes();
  await apiHandler(
    { method: 'POST', url: '/api/auth/refresh', headers: { cookie: cookieHeader }, body: {} },
    refreshRes,
    '/auth/refresh'
  );
  assert.equal(refreshRes._result().statusCode, 200);
  const freshToken = refreshRes._result().body.token;
  assert.ok(freshToken);

  // 4. Reusing consumed refresh token fails (rotation security)
  const reuseRes = createMockRes();
  await apiHandler(
    { method: 'POST', url: '/api/auth/refresh', headers: { cookie: cookieHeader }, body: {} },
    reuseRes,
    '/auth/refresh'
  );
  assert.equal(reuseRes._result().statusCode, 401);

  // 5. Sync backup creates revision 1, then stale baseRevision=0 triggers 409 Conflict
  const sync1 = createMockRes();
  await apiHandler(
    {
      method: 'POST',
      url: '/api/sync/backup',
      headers: { authorization: `Bearer ${freshToken}` },
      body: {
        backupType: 'manual',
        checksum: 'abc123',
        payload: '{"links":[]}',
        baseRevision: 0,
      },
    },
    sync1,
    '/sync/backup'
  );
  assert.equal(sync1._result().statusCode, 200);
  assert.equal(sync1._result().body.data.revision, 1);

  const syncConflict = createMockRes();
  await apiHandler(
    {
      method: 'POST',
      url: '/api/sync/backup',
      headers: { authorization: `Bearer ${freshToken}` },
      body: {
        backupType: 'manual',
        checksum: 'def456',
        payload: '{"links":[]}',
        baseRevision: 0,
      },
    },
    syncConflict,
    '/sync/backup'
  );
  assert.equal(syncConflict._result().statusCode, 409);
  assert.equal(syncConflict._result().body.details.currentRevision, 1);
});

test.after(() => {
  try {
    fs.rmSync(testDbPath, { force: true });
  } catch (_) {}
});
