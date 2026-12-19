# Security Policy — FM Workspace (2026 Standard)

**FM Workspace** (Farmers Market Procurement Assistant) operates on a **Local-First, Stateless Proxy** architecture: user data stays in the browser (IndexedDB + Web Crypto API), while the Node.js backend (`server/` on Render, `client/api/` on Vercel) acts strictly as a stateless AI/SMTP proxy with zero server-side user database.

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 2.x     | Yes       |
| < 2.0   | No        |

## Security Controls Implemented (OWASP Top 10:2025 & ASVS 5.0.0)

1. **A01:2025 — Broken Access Control & SSRF Protection**
   - Strict allowlisted `Origin` enforcement on all hosted `POST` endpoints (`server/src/lib/http.js`, `client/api/_lib/http.js`).
   - Full SSRF defense on SMTP relay (`assertSafeSmtpHost`): blocks private/reserved IPv4 & IPv6, octal/hex/decimal/shorthand IP notations, NAT64/6to4/link-local/cloud metadata endpoints, DNS-rebinding via resolved IP pinning, and restricts ports to `{25, 465, 587, 2525}`.
2. **A02:2025 — Security Misconfiguration**
   - Hardened HTTP headers on both Vercel (`vercel.json`) and API responses: `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Cache-Control: no-store` on APIs.
   - Production stack traces and internal error details are suppressed (`isHostedEnvironment()`).
3. **A03:2025 — Software Supply Chain Failures**
   - Locked dependencies (`package-lock.json`), CI secret scanning (`gitleaks`), SCA (`npm audit --audit-level=high`), SAST (`github/codeql-action@v3`), CycloneDX SBOM generation (`sbom-server.cdx.json`, `sbom-client.cdx.json`), and SHA-256 release checksums (`checksums.sha256`).
4. **A04:2025 — Cryptographic Failures**
   - Outbound SMTP enforces `minVersion: 'TLSv1.2'` and `rejectUnauthorized: true`.
   - Local secret vault (`localSecretVault.ts`), PIN lock (`security-store.ts`), and encrypted `.fmbackup` exports (`cryptoService.ts`) use **AES-GCM-256** + **PBKDF2-HMAC-SHA256 (600,000 iterations)** via Web Crypto API (`SubtleCrypto`).
   - Static gate (`scripts/doctor.mjs`) blocks `?key=` URL leaks and hardcoded API key patterns.
5. **A05:2025 — Injection**
   - DOMPurify HTML sanitization (`sanitizeNoteHTML`), strict URL protocol allowlist (`sanitizeUrl`), AST-based math evaluator (`safeEvaluateMath` — zero `eval()` / `new Function()`), prototype-pollution stripping (`__proto__`, `constructor`, `prototype`), JSON nesting/node caps (`MAX_JSON_DEPTH=12`, `MAX_JSON_NODES=10000`), Zod schema validation, and CRLF header-injection blocking.
6. **A06:2025 & A07:2025 — Rate Limiting & Brute-Force Protection**
   - Per-IP sliding rate limits on AI and SMTP endpoints with proxy-safe IP resolution (`getClientIp`).
   - Local PIN lock enforces timing-safe comparison and exponential lockout (15s → 30s → 1m → 5m → 15m) with recovery key and full local wipe (`wipeAndResetAllLocalData`).
7. **A08:2025 — Software & Data Integrity**
   - Deterministic SHA-256 checksums on `.fmbackup` exports and GitHub release artifacts.
8. **A09:2025 — Security Logging & Monitoring**
   - Structured JSON security audit logs (`logSecurityEvent`) with automatic secret redaction (`redactLogSecrets`) for `auth.origin_denied`, `ratelimit.exceeded`, `ssrf.smtp_blocked`, and `server.unhandled_error`, without logging PII, passwords, or API keys.
9. **A10:2025 — Mishandling of Exceptional Conditions**
   - Fail-closed origin, SSRF, and decryption checks with generic user-facing error messages in production.

## Data Privacy & Vietnam Compliance (Law 91/2025/QH15 & Law 60/2024/QH15)

- **Data Minimization & Local-First:** No user account database or server-side PII storage.
- **Right to Erasure:** `dataService.clearAllData()` purges the main workspace IndexedDB (`FM_WORKSPACE_DB`), note cache, Live Text OCR cache (`fm_live_text_cache`), and automatic local snapshots (`FM_AUTO_SNAPSHOTS_DB`).
- **3-2-1 Backup Guidance:** Users can export AES-256-GCM encrypted `.fmbackup` archives to local disk + separate offline/cloud storage alongside automatic IndexedDB snapshots.

## Reporting a Vulnerability

Please do not open a public GitHub issue for security vulnerabilities. Report privately via GitHub Security Advisories or directly to the repository owner.
