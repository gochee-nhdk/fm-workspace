const assert = require('assert');
const { createServer } = require('../index');
const { getClientIp } = require('../lib/http');

async function runTests() {
  process.env.LOCAL_DEV = 'true';
  process.env.ALLOWED_ORIGINS = 'https://fm-workspace.vercel.app';

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Render healthcheck path (/health)
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(healthRes.status, 200, 'GET /health should return 200');
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.status, 'ok', 'GET /health status should be ok');
    assert.strictEqual(healthJson.mode, 'local-first-stateless', 'Server should run in local-first-stateless mode');

    // 2. API healthcheck path (/api/health)
    const apiHealthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(apiHealthRes.status, 200, 'GET /api/health should return 200');

    // 3. Account & Cloud Sync routes completely removed (404)
    for (const removedRoute of ['/api/auth/register', '/api/auth/login', '/api/auth/google', '/api/sync/backup']) {
      const res = await fetch(`${baseUrl}${removedRoute}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(res.status, 404, `${removedRoute} must return 404 (account mechanism removed)`);
    }

    // 4. CORS preflight for Vercel frontend origin
    const corsRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://fm-workspace.vercel.app',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.strictEqual(corsRes.status, 200, 'OPTIONS for allowed Vercel origin should return 200');
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-origin'),
      'https://fm-workspace.vercel.app',
      'CORS header should allow Vercel origin'
    );

    // 5. Reject untrusted origin
    const badCorsRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badCorsRes.status, 403, 'Untrusted origin should be rejected with 403');

    // 6. Per-route body size guard (> 1MB rejected with 413 on non-OCR route)
    const oversizedPayload = JSON.stringify({ apiKey: 'a'.repeat(1_200_000) });
    const bigRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.strictEqual(bigRes.status, 413, 'Payload > 1MB on /ai/verify-key must return 413');

    // 7. X-Forwarded-For IP spoofing protection (takes last hop added by Render proxy)
    const ip = getClientIp({
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.99' },
      socket: { remoteAddress: '10.0.0.1' },
    });
    assert.strictEqual(ip, '203.0.113.99', 'getClientIp must use the rightmost X-Forwarded-For hop');

    // 8. Stateless SMTP verify rejects private/internal host (SSRF protection)
    const ssrfRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: '127.0.0.1', port: 587 }),
    });
    assert.strictEqual(ssrfRes.status, 400, 'SMTP SSRF to 127.0.0.1 must be blocked with 400');

    console.log('✅ All stateless backend server & security tests passed.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error('❌ Server test failed:', err);
  process.exit(1);
});
