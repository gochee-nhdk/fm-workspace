const assert = require('assert');
const { createServer } = require('../index');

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
    assert.strictEqual(healthJson.db?.connected, true, 'DB should report connected');

    // 2. API healthcheck path (/api/health)
    const apiHealthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(apiHealthRes.status, 200, 'GET /api/health should return 200');

    // 3. CORS preflight for Vercel frontend origin
    const corsRes = await fetch(`${baseUrl}/api/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://fm-workspace.vercel.app',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.strictEqual(corsRes.status, 200, 'OPTIONS for allowed Vercel origin should return 200');
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-origin'),
      'https://fm-workspace.vercel.app',
      'CORS header should allow Vercel origin'
    );

    // 4. Reject untrusted origin
    const badCorsRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badCorsRes.status, 403, 'Untrusted origin should be rejected with 403');

    // 5. Unknown endpoint returns 404 JSON
    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-route`);
    assert.strictEqual(notFoundRes.status, 404, 'Unknown route should return 404');
    const notFoundJson = await notFoundRes.json();
    assert.strictEqual(notFoundJson.success, false);

    console.log('✅ All backend server smoke tests passed.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error('❌ Server test failed:', err);
  process.exit(1);
});
