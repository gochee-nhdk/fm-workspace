#!/usr/bin/env node
/**
 * FM Workspace Doctor — single-command quality, security, and bundle-size gate.
 * Usage:
 *   node scripts/doctor.mjs              # Full local check: lint + test + build + leak + bundle budget
 *   node scripts/doctor.mjs --check-only # Post-build check only (for CI after lint/test/build)
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const CHECK_ONLY = process.argv.includes('--check-only');

// Bundle budgets (generous enough for current features, strict enough to catch accidental bloat)
const BUDGETS = {
  mainJsGzipKb: 165, // current ~115 KB gzip
  cssGzipKb: 60,     // current ~39.5 KB gzip
  maxChunkGzipKb: 380, // current vendor-excel-style ~323 KB gzip
};

const run = (cmd, label) => {
  console.log(`\n▶ ${label} (${cmd})`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
};

const walkFiles = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) && !/\.test\.(ts|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
};

const checkUrlKeyLeaks = () => {
  console.log('\n▶ Checking for API key leaks in URL query strings (?key=)...');
  const scanRoots = ['client/src', 'client/api', 'server/src', 'api'].map((p) => path.join(ROOT, p));
  const leaks = [];
  for (const dir of scanRoots) {
    for (const file of walkFiles(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('?key=')) {
          leaks.push(`${path.relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
  }
  if (leaks.length > 0) {
    console.error('✗ Found ?key= URL leak(s):');
    leaks.forEach((l) => console.error(`  - ${l}`));
    process.exit(1);
  }
  console.log('✓ Zero ?key= URL leaks detected.');
};

const checkBundleBudgets = () => {
  console.log('\n▶ Checking production bundle size budgets (client/dist/assets)...');
  const assetsDir = path.join(ROOT, 'client', 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) {
    console.error('✗ client/dist/assets not found. Run npm run build:all first.');
    process.exit(1);
  }

  const files = fs.readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));
  const stats = files.map((file) => {
    const raw = fs.readFileSync(path.join(assetsDir, file));
    const gzipBytes = zlib.gzipSync(raw, { level: 6 }).length;
    return {
      file,
      rawKb: +(raw.length / 1024).toFixed(2),
      gzipKb: +(gzipBytes / 1024).toFixed(2),
    };
  });

  stats.sort((a, b) => b.gzipKb - a.gzipKb);
  console.log('  Top 5 assets by gzip size:');
  stats.slice(0, 5).forEach((s) => {
    console.log(`    - ${s.file}: ${s.rawKb} KB raw | ${s.gzipKb} KB gzip`);
  });

  const violations = [];
  const mainJs = stats.find((s) => /^index-.*\.js$/.test(s.file));
  const mainCss = stats.find((s) => /^index-.*\.css$/.test(s.file));

  if (mainJs && mainJs.gzipKb > BUDGETS.mainJsGzipKb) {
    violations.push(`Main JS (${mainJs.file}) is ${mainJs.gzipKb} KB gzip > budget ${BUDGETS.mainJsGzipKb} KB`);
  }
  if (mainCss && mainCss.gzipKb > BUDGETS.cssGzipKb) {
    violations.push(`Main CSS (${mainCss.file}) is ${mainCss.gzipKb} KB gzip > budget ${BUDGETS.cssGzipKb} KB`);
  }
  for (const s of stats) {
    if (s.gzipKb > BUDGETS.maxChunkGzipKb) {
      violations.push(`Chunk ${s.file} is ${s.gzipKb} KB gzip > max budget ${BUDGETS.maxChunkGzipKb} KB`);
    }
  }

  if (violations.length > 0) {
    console.error('✗ Bundle budget exceeded:');
    violations.forEach((v) => console.error(`  - ${v}`));
    process.exit(1);
  }
  console.log('✓ All production bundle budgets within limits.');
};

const checkStaticRegressionGuards = () => {
  console.log('\n▶ Running static anti-regression guards (cycles, eval, unsafe window.open)...');
  const violations = [];

  // 1. Guard against circular import regression: autoBackupManager -> dataService
  const autoBackupPath = path.join(ROOT, 'client', 'src', 'services', 'autoBackupManager.ts');
  if (fs.existsSync(autoBackupPath)) {
    const abSrc = fs.readFileSync(autoBackupPath, 'utf8');
    if (/^\s*import\s+[\s\S]*?from\s+['"]\.\/dataService['"]/m.test(abSrc)) {
      violations.push('client/src/services/autoBackupManager.ts must NOT statically import ./dataService (breaks 4 circular import cycles via DI)');
    }
  }

  // 2. Guard against raw eval() / new Function() and hardcoded secret keys across non-test source files
  const HARDCODED_SECRET_RE = /\b(AIzaSy[0-9A-Za-z_-]{20,}|sk-ant-[0-9A-Za-z_-]{20,}|sk-proj-[0-9A-Za-z_-]{20,})\b/;
  const scanRoots = ['client/src', 'client/api', 'server/src', 'api'].map((p) => path.join(ROOT, p));
  for (const dir of scanRoots) {
    for (const file of walkFiles(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
          violations.push(`${path.relative(ROOT, file)}:${idx + 1}: disallowed dynamic code execution (${trimmed.slice(0, 80)})`);
        }
        if (HARDCODED_SECRET_RE.test(line)) {
          violations.push(`${path.relative(ROOT, file)}:${idx + 1}: potential hardcoded API key detected`);
        }
      });
    }
  }

  // 3. Guard 2026 Security Baseline: HSTS preload + CSP in vercel.json & TLS >= 1.2 in SMTP routes
  const vercelPath = path.join(ROOT, 'vercel.json');
  if (fs.existsSync(vercelPath)) {
    const vercelCfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
    const rootHeaders = vercelCfg?.headers?.[0]?.headers || [];
    const hsts = rootHeaders.find((h) => h.key === 'Strict-Transport-Security')?.value || '';
    const csp = rootHeaders.find((h) => h.key === 'Content-Security-Policy')?.value || '';
    if (!hsts.includes('preload') || !hsts.includes('includeSubDomains')) {
      violations.push('vercel.json Strict-Transport-Security must include includeSubDomains and preload');
    }
    if (!csp.includes("default-src 'self'") || !csp.includes("frame-ancestors 'none'")) {
      violations.push("vercel.json Content-Security-Policy must enforce default-src 'self' and frame-ancestors 'none'");
    }
  }

  for (const relSmtp of ['server/src/routes/notifications.js', 'client/api/notifications/[action].js']) {
    const smtpFile = path.join(ROOT, relSmtp);
    if (fs.existsSync(smtpFile)) {
      const smtpSrc = fs.readFileSync(smtpFile, 'utf8');
      if (!smtpSrc.includes("minVersion: 'TLSv1.2'") || !smtpSrc.includes('rejectUnauthorized: true')) {
        violations.push(`${relSmtp} must enforce TLS minVersion TLSv1.2 and rejectUnauthorized: true`);
      }
    }
  }

  if (violations.length > 0) {
    console.error('✗ Static anti-regression guard failed:');
    violations.forEach((v) => console.error(`  - ${v}`));
    process.exit(1);
  }
  console.log('✓ All static anti-regression & 2026 security baseline guards passed.');
};

try {
  if (!CHECK_ONLY) {
    run('npm run lint', 'Lint & Typecheck');
    run('npm test', 'Unit & Regression Tests');
    run('npm run build:all', 'Production Build (Server + Client)');
  }
  checkUrlKeyLeaks();
  checkStaticRegressionGuards();
  checkBundleBudgets();
  console.log('\n✓ FM Workspace Doctor: ALL CHECKS PASSED.');
} catch (err) {
  console.error(`\n✗ FM Workspace Doctor failed: ${err?.message || err}`);
  process.exit(1);
}
