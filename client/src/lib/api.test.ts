import { isSafeRetryableRequest, resolveApiBaseUrl, resolvePreferredApiBaseUrl } from './api.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

console.log('=== CLIENT API URL RESOLUTION TESTS ===\n');

// 1. Full origin without /api
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com') === 'https://fm-backend.onrender.com/api',
  '1. Origin without /api gets /api appended'
);

// 2. Full origin with trailing slash
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/') === 'https://fm-backend.onrender.com/api',
  '2. Origin with trailing slash gets /api appended cleanly without double slashes'
);

// 3. Full origin already containing /api
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api') === 'https://fm-backend.onrender.com/api',
  '3. Origin with /api preserves exact /api path'
);

// 4. Full origin with /api and trailing slash (critical edge case!)
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api/') === 'https://fm-backend.onrender.com/api',
  '4. Origin with /api/ strips trailing slash and does NOT duplicate to /api/api'
);

// 5. Multiple trailing slashes
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api///') === 'https://fm-backend.onrender.com/api',
  '5. Multiple trailing slashes stripped safely'
);

// 6. Local development URLs
assert(
  resolveApiBaseUrl('http://localhost:3000') === 'http://localhost:3000/api',
  '6. Localhost URL gets /api appended'
);
assert(
  resolveApiBaseUrl('http://localhost:3000/api') === 'http://localhost:3000/api',
  '7. Localhost with /api preserved'
);

// 8. Relative paths
assert(
  resolveApiBaseUrl('/api') === '/api',
  '8. Relative /api preserved'
);
assert(
  resolveApiBaseUrl('/api/') === '/api',
  '9. Relative /api/ normalized to /api'
);

// 10. Empty or undefined defaults to /api
assert(
  resolveApiBaseUrl('') === '/api',
  '10. Empty string defaults to /api'
);
assert(
  resolveApiBaseUrl('   ') === '/api',
  '11. Whitespace-only string defaults to /api'
);
assert(
  resolveApiBaseUrl(undefined) === '/api',
  '12. Undefined defaults to /api'
);

// 13. Safe retry policy: never auto-retry non-idempotent email send endpoints
assert(
  isSafeRetryableRequest('get', '/health', false) === true,
  '13. GET requests remain retryable'
);
assert(
  isSafeRetryableRequest('post', '/notifications/verify-smtp', true) === true,
  '14. POST /notifications/verify-smtp is idempotent and retryable'
);
assert(
  isSafeRetryableRequest('post', '/notifications/send-reminder-email', false) === false,
  '15. POST /notifications/send-reminder-email must NOT auto-retry (prevents duplicate emails)'
);
assert(
  isSafeRetryableRequest('post', '/notifications/test-email', true) === false,
  '16. POST /notifications/test-email must NOT auto-retry (prevents duplicate emails)'
);
assert(
  isSafeRetryableRequest('post', '/ai/chat', false) === true &&
    isSafeRetryableRequest('post', '/ai/chat', true) === false,
  '17. POST /ai/* retries only on network/no-response errors'
);

// 18. Same-origin '/api' first on HTTPS production hosts (eliminates Render Free cold start)
assert(
  resolvePreferredApiBaseUrl('https://fm-backend.onrender.com', 'https://fm-workspace.vercel.app') === '/api',
  '18. Production HTTPS origin prefers same-origin /api over external VITE_API_URL'
);
assert(
  resolvePreferredApiBaseUrl('https://fm-backend.onrender.com', 'http://localhost:5173') ===
    'https://fm-backend.onrender.com/api',
  '19. Localhost origin keeps configured VITE_API_URL'
);
assert(
  resolvePreferredApiBaseUrl(undefined, 'https://fm-workspace.vercel.app') === '/api',
  '20. Undefined VITE_API_URL on HTTPS origin resolves to /api'
);

console.log('\n=== ALL 20 API CLIENT TESTS PASSED! ===');
