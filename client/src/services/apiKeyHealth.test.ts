import assert from 'assert';

// Minimal localStorage stub for Node tsx test runtime
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k),
  clear: () => store.clear(),
};

const { probeKeyRealtime, getFeatureCapabilities } = await import('./apiKeyHealth');

console.log('=== API KEY REAL-TIME HEALTH PROBE TESTS ===');

const originalFetch = globalThis.fetch;

try {
  // 1. Active key: ListModels 200 + generateContent 200 -> active, uses x-goog-api-key header (never ?key=)
  const capturedUrls: string[] = [];
  const capturedHeaders: Record<string, string>[] = [];
  globalThis.fetch = (async (url: any, init?: any) => {
    capturedUrls.push(String(url));
    capturedHeaders.push(init?.headers || {});
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] }],
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
  }) as any;

  const r1 = await probeKeyRealtime('AIzaSyTEST_ACTIVE_KEY_123456789012345');
  assert.strictEqual(r1.status, 'active', 'Expected active status');
  assert.strictEqual(r1.model, 'gemini-4-hydrogen');
  assert.ok(capturedUrls.every((u) => !u.includes('key=')), 'API key must NEVER appear in URL query string');
  assert.ok(
    capturedHeaders.every((h) => h['x-goog-api-key'] === 'AIzaSyTEST_ACTIVE_KEY_123456789012345'),
    'API key must be sent in x-goog-api-key header'
  );
  console.log('[PASS] 1. Active key verified via real generateContent & x-goog-api-key header (zero ?key= leak)');

  // 2. ListModels 200, but generateContent 429 -> quota_exceeded (catches false positive!)
  globalThis.fetch = (async (url: any) => {
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] }],
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
  }) as any;

  const r2 = await probeKeyRealtime('AIzaSyTEST_QUOTA_KEY_1234567890123456');
  assert.strictEqual(r2.status, 'quota_exceeded', 'ListModels 200 + generateContent 429 must report quota_exceeded');
  console.log('[PASS] 2. ListModels 200 + generateContent 429 accurately detected as quota_exceeded');

  // 3. Invalid key (400 API_KEY_INVALID) -> invalid
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), { status: 400 })) as any;

  const r3 = await probeKeyRealtime('AIzaSyTEST_INVALID_KEY_12345678901234');
  assert.strictEqual(r3.status, 'invalid', 'API_KEY_INVALID must report invalid');
  console.log('[PASS] 3. Invalid key accurately detected as invalid');

  // 4. Network error (fetch throws) -> network_error (NOT invalid)
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as any;

  const r4 = await probeKeyRealtime('AIzaSyTEST_NETWORK_ERR_12345678901234');
  assert.strictEqual(r4.status, 'network_error', 'Network failure must report network_error, not invalid');
  console.log('[PASS] 4. Network failure accurately reported as network_error');

  // 5. Feature capabilities mapping
  const capGemini = getFeatureCapabilities([
    { id: '1', name: 'K1', key: 'AIzaSy123456789012345678901234567890', provider: 'gemini', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capGemini.writingTools.ready, true);
  assert.strictEqual(capGemini.imageOcr.ready, true);
  assert.strictEqual(capGemini.liveTextRefine.ready, true);

  const capDeepSeek = getFeatureCapabilities([
    { id: '2', name: 'K2', key: 'sk-deepseek-12345678901234567890', provider: 'deepseek', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capDeepSeek.writingTools.ready, true);
  assert.strictEqual(capDeepSeek.imageOcr.ready, false, 'DeepSeek key cannot do Gemini Vision OCR');
  console.log('[PASS] 5. Feature capabilities accurately distinguish Gemini Vision vs text-only keys');

  console.log('=== ALL API KEY HEALTH TESTS PASSED ===');
} finally {
  globalThis.fetch = originalFetch;
}
