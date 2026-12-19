const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createServer, resolveListenConfig } = require('../index');
const {
  getClientIp,
  sanitizeObject,
  safeJsonParse,
  sanitizeHeaderValue,
  containsHeaderInjection,
  redactLogSecrets,
  logSecurityEvent,
} = require('../lib/http');
const {
  isPrivateOrReservedIp,
  isAlternativeIpNotation,
  assertSafeSmtpHost,
  buildReminderEmailHtml,
} = require('../routes/notifications');
const {
  isSafeApiKey,
  redactSecrets,
  parseSafeImageDataUrl,
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  getConversationCacheKey,
} = require('../routes/ai');

async function runTests() {
  process.env.LOCAL_DEV = 'true';
  process.env.ALLOWED_ORIGINS = 'https://fm-workspace.vercel.app';

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Render healthcheck path (/health) + Hardened Security Headers
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(healthRes.status, 200, 'GET /health should return 200');
    assert.strictEqual(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(healthRes.headers.get('x-dns-prefetch-control'), 'off');
    assert.strictEqual(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.strictEqual(healthRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.strictEqual(healthRes.headers.get('x-permitted-cross-domain-policies'), 'none');
    assert.ok(
      (healthRes.headers.get('strict-transport-security') || '').includes('preload'),
      'Strict-Transport-Security must include preload'
    );
    assert.strictEqual(healthRes.headers.get('cache-control'), 'no-store');
    assert.strictEqual(healthRes.headers.get('x-powered-by'), null, 'Must not leak X-Powered-By');
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.status, 'ok', 'GET /health status should be ok');
    assert.strictEqual(healthJson.mode, 'local-first-stateless', 'Server should run in local-first-stateless mode');

    // 2. API healthcheck path (/api/health) & HEAD /health probe
    const apiHealthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(apiHealthRes.status, 200, 'GET /api/health should return 200');
    const headHealthRes = await fetch(`${baseUrl}/health`, { method: 'HEAD' });
    assert.strictEqual(headHealthRes.status, 200, 'HEAD /health should return 200');

    // 2b. Render listen config always enforces 0.0.0.0 even when stray HOST env is set
    assert.deepStrictEqual(
      resolveListenConfig({ RENDER: 'true', PORT: '10000', HOST: '127.0.0.1' }),
      { host: '0.0.0.0', port: 10000, isRender: true, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ RENDER_SERVICE_ID: 'srv-123', HOST: 'localhost', PORT: 'bad' }),
      { host: '0.0.0.0', port: 3000, isRender: true, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ NODE_ENV: 'production', PORT: '8080', HOST: '127.0.0.1' }),
      { host: '0.0.0.0', port: 8080, isRender: false, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ LOCAL_DEV: 'true', PORT: '3001' }),
      { host: '127.0.0.1', port: 3001, isRender: false, isProdOrHosted: false }
    );

    // 3. Account & Cloud Sync routes completely removed (404)
    for (const removedRoute of [
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/google',
      '/api/sync/backup',
      '/api/sync/restore',
    ]) {
      const res = await fetch(`${baseUrl}${removedRoute}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(res.status, 404, `${removedRoute} must return 404 (account mechanism removed)`);
    }

    // 3b. Disallowed HTTP methods return 405
    const delRes = await fetch(`${baseUrl}/api/health`, { method: 'DELETE' });
    assert.strictEqual(delRes.status, 405, 'DELETE method must be rejected with 405');

    // 4. CORS preflight for Vercel frontend origin (strict methods & no credentials header)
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
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-credentials'),
      null,
      'Stateless CORS must NOT emit Access-Control-Allow-Credentials'
    );
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-methods'),
      'GET,POST,OPTIONS',
      'CORS methods must only expose GET,POST,OPTIONS'
    );

    // 4b. Reject lookalike Vercel preview origins (fm-workspace-evil.vercel.app)
    const lookalikeRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://fm-workspace-evil.vercel.app' },
    });
    assert.strictEqual(
      lookalikeRes.status,
      403,
      'Arbitrary fm-workspace-*.vercel.app lookalike origin must be rejected with 403'
    );

    // 4c. Team-scoped Vercel preview origin works ONLY when VERCEL_TEAM_SLUG matches
    process.env.VERCEL_TEAM_SLUG = 'farmers-team';
    try {
      const teamPreviewRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://fm-workspace-abc123-farmers-team.vercel.app' },
      });
      assert.strictEqual(teamPreviewRes.status, 200, 'Matching VERCEL_TEAM_SLUG preview origin should be allowed');

      const otherTeamRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://fm-workspace-abc123-attacker.vercel.app' },
      });
      assert.strictEqual(otherTeamRes.status, 403, 'Non-matching team preview origin must be rejected with 403');
    } finally {
      delete process.env.VERCEL_TEAM_SLUG;
    }

    // 5. Reject untrusted origin (GET and OPTIONS preflight)
    const badCorsRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badCorsRes.status, 403, 'Untrusted origin should be rejected with 403');
    assert.strictEqual(badCorsRes.headers.get('access-control-allow-origin'), null);

    const badPreflightRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badPreflightRes.status, 403, 'Untrusted OPTIONS preflight should return 403');

    // 6. Per-route body size guard (> 1MB rejected with 413 + security headers)
    const oversizedPayload = JSON.stringify({ apiKey: 'a'.repeat(1_200_000) });
    const bigRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.strictEqual(bigRes.status, 413, 'Payload > 1MB on /ai/verify-key must return 413');
    assert.strictEqual(bigRes.headers.get('x-content-type-options'), 'nosniff', '413 must include security headers');

    // 7. Deeply nested JSON DoS guard (depth > 12 rejected with 400, no prototype pollution bypass)
    let deepObj = { __proto__: { pollutedDeep: true } };
    for (let i = 0; i < 15; i++) deepObj = { nested: deepObj };
    const deepRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(deepObj),
    });
    assert.strictEqual(deepRes.status, 400, 'Deeply nested JSON (> 12 levels) must return 400');
    assert.strictEqual(({}).pollutedDeep, undefined, 'Object.prototype must remain unpolluted');

    // 8. Prototype Pollution defense (JSON body + query params + unit check)
    const pollutedJson = '{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"pwned":true}},"safe":"ok"}';
    const parsedSafe = safeJsonParse(pollutedJson);
    assert.strictEqual(parsedSafe.safe, 'ok');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsedSafe, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsedSafe, 'constructor'), false);
    assert.strictEqual(({}).isAdmin, undefined);
    assert.strictEqual(({}).pwned, undefined);

    const protoQueryRes = await fetch(`${baseUrl}/api/health?__proto__=polluted&constructor=bad&prototype=evil`);
    assert.strictEqual(protoQueryRes.status, 200);
    assert.strictEqual(({}).polluted, undefined, 'Query string must not pollute Object.prototype');

    // 9. Proxy IP resolution: prefer x-vercel-forwarded-for > x-real-ip > rightmost X-Forwarded-For hop
    const ip = getClientIp({
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.99' },
      socket: { remoteAddress: '10.0.0.1' },
    });
    assert.strictEqual(ip, '203.0.113.99', 'getClientIp must use the rightmost X-Forwarded-For hop');
    const vercelIp = getClientIp({
      headers: {
        'x-vercel-forwarded-for': '198.51.100.77',
        'x-real-ip': '203.0.113.10',
        'x-forwarded-for': '1.2.3.4, 203.0.113.99',
      },
      socket: { remoteAddress: '10.0.0.1' },
    });
    assert.strictEqual(vercelIp, '198.51.100.77', 'getClientIp must prefer x-vercel-forwarded-for on Vercel');
    const realIp = getClientIp({
      headers: {
        'x-real-ip': '203.0.113.10',
        'x-forwarded-for': '1.2.3.4, 203.0.113.99',
      },
      socket: { remoteAddress: '10.0.0.1' },
    });
    assert.strictEqual(realIp, '203.0.113.10', 'getClientIp must prefer x-real-ip over x-forwarded-for');

    // 10. Comprehensive SSRF Protection (IPv4, IPv6, IPv4-mapped IPv6, NAT64, 6to4, decimal/octal/hex, internal hostnames)
    const blockedIps = [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      '0:0:0:0:0:0:0:1',
      '0000:0000:0000:0000:0000:0000:0000:0001',
      '::ffff:127.0.0.1',
      '0:0:0:0:0:ffff:127.0.0.1',
      '0:0:0:0:0:ffff:7f00:0001',
      '::ffff:169.254.169.254',
      '::127.0.0.1',
      '64:ff9b::10.0.0.1',
      '2002:7f00:0001::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%eth0',
      'ff02::1',
      '2001:db8::1',
      '100::1',
    ];
    for (const badIp of blockedIps) {
      assert.strictEqual(isPrivateOrReservedIp(badIp), true, `SSRF must block private/reserved IP: ${badIp}`);
    }
    for (const publicIp of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      assert.strictEqual(isPrivateOrReservedIp(publicIp), false, `Public IP should be allowed: ${publicIp}`);
    }

    // Alternative IP notations (decimal, octal, hex, shorthand)
    for (const altIp of ['2130706433', '0x7f000001', '0177.0.0.1', '127.1', '017700000001', '0x7f.0.0.1']) {
      assert.strictEqual(isAlternativeIpNotation(altIp), true, `Alternative IP notation must be detected: ${altIp}`);
      const check = await assertSafeSmtpHost(altIp);
      assert.strictEqual(check.safe, false, `assertSafeSmtpHost must reject alternative IP notation: ${altIp}`);
    }

    // Internal / trailing-dot hostnames
    for (const internalHost of [
      'localhost',
      'localhost.',
      'sub.localhost',
      'metadata.google.internal',
      'printer.local',
      'db.internal',
      '1.0.0.127.in-addr.arpa',
    ]) {
      const check = await assertSafeSmtpHost(internalHost);
      assert.strictEqual(check.safe, false, `assertSafeSmtpHost must reject internal host: ${internalHost}`);
    }

    // HTTP-level SMTP SSRF & disallowed port rejection
    for (const badHost of ['127.0.0.1', '169.254.169.254', '2130706433', '0177.0.0.1', 'localhost.']) {
      const ssrfRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: badHost, port: 587 }),
      });
      assert.strictEqual(ssrfRes.status, 400, `SMTP SSRF to ${badHost} must be blocked with 400`);
    }

    const badPortRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: 'smtp.gmail.com', port: 22 }),
    });
    assert.strictEqual(badPortRes.status, 400, 'Disallowed SMTP port 22 must be rejected with 400');

    // 11. SMTP Header CRLF & Control-Char Injection Rejection
    assert.strictEqual(containsHeaderInjection('Hello\r\nBcc: evil@attacker.com'), true);
    assert.strictEqual(containsHeaderInjection('Hello\u2028LineSep'), true);
    assert.strictEqual(sanitizeHeaderValue('Test\r\nBcc: evil@attacker.com\0'), 'Test Bcc: evil@attacker.com');

    const crlfSubjectRes = await fetch(`${baseUrl}/api/notifications/send-reminder-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: 'user@example.com',
        subject: 'Reminder\r\nBcc: evil@attacker.com',
        content: 'Test',
      }),
    });
    assert.strictEqual(crlfSubjectRes.status, 400, 'CRLF injection in email subject must be rejected with 400');

    const crlfSenderRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: 'test@gmail.com',
        pass: 'abcd1234',
        senderName: 'Admin\r\nCc: evil@attacker.com',
      }),
    });
    assert.strictEqual(crlfSenderRes.status, 400, 'CRLF injection in senderName must be rejected with 400');

    // 12. SMTP HTML Email XSS Escaping
    const emailHtml = buildReminderEmailHtml({
      content: '<script>alert(1)</script>',
      taskText: '<img src=x onerror="steal()">',
      noteTitle: '"`<b>Injected</b>',
    });
    assert.strictEqual(emailHtml.includes('<script>'), false, 'Email HTML must escape <script>');
    assert.strictEqual(emailHtml.includes('onerror="steal()"'), false, 'Email HTML must escape event handlers');
    assert.strictEqual(emailHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
    assert.strictEqual(emailHtml.includes('&#96;'), true, 'Email HTML must escape backticks');

    // 13. AI Route Hardening (secret redaction, header-safe API key, strict raster image allowlist, AQ. Vertex Express OCR endpoints)
    assert.strictEqual(
      redactSecrets('Invalid key AIzaSyD1234567890abcdef and sk-proj-secret1234567890 and AQ.AbcDef1234567890'),
      'Invalid key [REDACTED_KEY] and [REDACTED_KEY] and [REDACTED_KEY]'
    );
    assert.strictEqual(isVertexExpressKey('AQ.TestVertexKey123456'), true);
    assert.strictEqual(isVertexExpressKey('AIzaSyValidKey123456'), false);
    const aqEndpoints = getGeminiGenerateContentEndpoints('AQ.TestVertexKey123456').map((fn) => fn('gemini-4-hydrogen'));
    assert.strictEqual(aqEndpoints.length, 2, 'AQ. keys must have Vertex AI Express primary + Gemini fallback');
    assert.strictEqual(
      aqEndpoints[0],
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent'
    );
    assert.strictEqual(
      aqEndpoints[1],
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent'
    );
    const stdEndpoints = getGeminiGenerateContentEndpoints('AIzaSyValidKey123456').map((fn) => fn('gemini-4-hydrogen'));
    assert.strictEqual(stdEndpoints.length, 1);
    assert.strictEqual(isSafeApiKey('AIzaSyValidKey123456'), true);
    assert.strictEqual(isSafeApiKey('AIzaSyBad\r\nX-Injected: 1'), false);
    assert.strictEqual(parseSafeImageDataUrl('data:image/png;base64,iVBORw0KGgo=') !== null, true);
    assert.strictEqual(parseSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null, 'Must reject SVG data URL');
    assert.strictEqual(parseSafeImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), null, 'Must reject HTML data URL');

    const svgOcrRes = await fetch(`${baseUrl}/api/ai/extract-image-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
        apiKey: 'AIzaSyFakeKeyForValidationTest12345',
      }),
    });
    assert.strictEqual(svgOcrRes.status, 400, 'SVG data URL on /ai/extract-image-text must be rejected with 400');

    // 13b. Chat conversation cache isolation by API key hash & 4MB OCR payload cap
    const cacheKeyA = getConversationCacheKey('AIzaSyUserAKey1234567890', 'conv_shared');
    const cacheKeyB = getConversationCacheKey('AIzaSyUserBKey0987654321', 'conv_shared');
    assert.notStrictEqual(cacheKeyA, cacheKeyB, 'Chat conversation cache keys must be isolated per API key');
    assert.strictEqual(cacheKeyA.includes('AIzaSy'), false, 'Chat cache key must hash API key, never embed plaintext');

    const bigOcrPayload = JSON.stringify({
      imageDataUrl: `data:image/png;base64,${'A'.repeat(4_300_000)}`,
      apiKey: 'AIzaSyFakeKeyForValidationTest12345',
    });
    const bigOcrRes = await fetch(`${baseUrl}/api/ai/extract-image-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigOcrPayload,
    });
    assert.strictEqual(bigOcrRes.status, 413, 'OCR payload > 4MB must return 413 (aligned with Vercel limit)');

    // 14. Server-level SMTP env fallback removed (must require explicit smtpConfig in body)
    process.env.SMTP_USER = 'server-secret@gmail.com';
    process.env.SMTP_PASS = 'super-secret-app-password';
    try {
      const statusRes = await fetch(`${baseUrl}/api/notifications/smtp-status`);
      assert.strictEqual(statusRes.status, 200);
      const statusJson = await statusRes.json();
      assert.strictEqual(statusJson.configured, false, 'GET /notifications/smtp-status must NOT report env SMTP_USER/PASS as configured');

      const noCfgSendRes = await fetch(`${baseUrl}/api/notifications/send-reminder-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: 'user@example.com',
          subject: 'No SMTP config test',
          content: 'Should fail without explicit smtpConfig',
        }),
      });
      assert.strictEqual(noCfgSendRes.status, 400, 'POST /notifications/send-reminder-email without smtpConfig must fail with 400 even when SMTP_USER/PASS env vars exist');
      const noCfgJson = await noCfgSendRes.json();
      assert.strictEqual(noCfgJson.configured, false);
    } finally {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
    }

    // 15. Hosted production CORS tightening: SMTP relay endpoints require valid Origin, while /health still works without Origin
    const prevLocalDev = process.env.LOCAL_DEV;
    const prevRender = process.env.RENDER;
    delete process.env.LOCAL_DEV;
    process.env.RENDER = 'true';
    try {
      const prodHealthRes = await fetch(`${baseUrl}/health`);
      assert.strictEqual(prodHealthRes.status, 200, 'GET /health without Origin must still succeed in hosted production for Render healthchecks');

      for (const hostedPostEndpoint of [
        '/api/notifications/verify-smtp',
        '/api/notifications/send-reminder-email',
        '/api/notifications/test-email',
        '/api/ai/chat',
        '/api/ai/verify-key',
        '/api/ai/writing-tool',
        '/api/ai/extract-image-text',
      ]) {
        const missingOriginRes = await fetch(`${baseUrl}${hostedPostEndpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(
          missingOriginRes.status,
          403,
          `POST ${hostedPostEndpoint} without Origin must be rejected with 403 in hosted production`
        );

        const validOriginRes = await fetch(`${baseUrl}${hostedPostEndpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://fm-workspace.vercel.app',
          },
          body: JSON.stringify({}),
        });
        assert.strictEqual(
          validOriginRes.status,
          400,
          `POST ${hostedPostEndpoint} with valid allowed Origin should pass CORS and reach schema validation (400)`
        );
      }
    } finally {
      if (prevLocalDev !== undefined) process.env.LOCAL_DEV = prevLocalDev;
      if (prevRender !== undefined) process.env.RENDER = prevRender;
      else delete process.env.RENDER;
    }

    // Security parity check between Express server and Vercel serverless handlers
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const serverNotifSrc = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'routes', 'notifications.js'), 'utf8');
    const vercelNotifSrc = fs.readFileSync(path.join(repoRoot, 'client', 'api', 'notifications', '[action].js'), 'utf8');
    for (const guard of ['assertSafeSmtpHost', 'isPrivateOrReservedIp', 'isAlternativeIpNotation', 'ALLOWED_SMTP_PORTS', 'noHeaderInjectionString']) {
      assert.ok(serverNotifSrc.includes(guard), `server notifications.js missing guard: ${guard}`);
      assert.ok(vercelNotifSrc.includes(guard), `client/api notifications/[action].js missing guard: ${guard}`);
    }
    const serverAiSrc = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'routes', 'ai.js'), 'utf8');
    const vercelAiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'api', 'ai', '[action].js'), 'utf8');
    for (const guard of ['isSafeApiKey', 'redactSecrets', 'parseSafeImageDataUrl']) {
      assert.ok(serverAiSrc.includes(guard), `server ai.js missing guard: ${guard}`);
      assert.ok(vercelAiSrc.includes(guard), `client/api ai/[action].js missing guard: ${guard}`);
    }

    // 16. OWASP A09 Structured Redacted Security Audit Logging
    const redacted = redactLogSecrets('Bearer eyJhbGciOiJIUzI1NiJ9.abc.def AIzaSySecretKey1234567890 {"pass":"myAppPass"}');
    assert.strictEqual(redacted.includes('eyJhbGci'), false, 'redactLogSecrets must strip Bearer tokens');
    assert.strictEqual(redacted.includes('AIzaSySecretKey'), false, 'redactLogSecrets must strip API keys');
    assert.strictEqual(redacted.includes('myAppPass'), false, 'redactLogSecrets must strip JSON password fields');
    const auditEntry = logSecurityEvent('test.audit', { detail: 'key=AIzaSySecretKey1234567890', count: 1 });
    const parsedAudit = JSON.parse(auditEntry);
    assert.strictEqual(parsedAudit.type, 'security_audit');
    assert.strictEqual(parsedAudit.event, 'test.audit');
    assert.strictEqual(parsedAudit.detail.includes('AIzaSy'), false, 'logSecurityEvent must redact secrets');

    console.log('✅ All stateless backend server & adversarial security tests passed.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error('❌ Server test failed:', err);
  process.exit(1);
});
