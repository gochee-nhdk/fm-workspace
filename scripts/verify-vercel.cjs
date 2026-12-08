#!/usr/bin/env node
/**
 * Pre-deploy verification for Vercel (fm-workspace).
 * Catches common Vercel build & config regressions before push:
 *  - vercel.json schema/command safety (guards against Root Directory & Output Directory drift)
 *  - unified build orchestrator (scripts/build-vercel.cjs) syntax & package.json wiring
 *  - allowScripts coverage in root & client package.json vs lockfiles (npm 11+ warnings)
 *  - api/ serverless entrypoints & JS syntax validation
 *  - dist/ and client/dist/ build output parity (when --check-dist is passed)
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const checkDist = process.argv.includes('--check-dist');
const errors = [];

function fail(msg) {
  errors.push(msg);
}

function readJson(relPath) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) {
    fail(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch (err) {
    fail(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

// 1. Validate vercel.json
const vercelConfig = readJson('vercel.json');
if (vercelConfig) {
  const { installCommand, buildCommand, outputDirectory, rewrites } = vercelConfig;

  if (typeof installCommand !== 'string' || !installCommand.includes('client/package.json')) {
    fail('vercel.json installCommand must guard for [ -f client/package.json ] to survive both root and client/ cwd');
  }
  if (typeof buildCommand !== 'string' || !buildCommand.includes('scripts/build-vercel.cjs')) {
    fail('vercel.json buildCommand must invoke scripts/build-vercel.cjs with fallback for client/ cwd');
  }
  if (outputDirectory !== 'dist') {
    fail(`vercel.json outputDirectory expected "dist", got ${JSON.stringify(outputDirectory)}`);
  }
  if (!Array.isArray(rewrites) || !rewrites.some((r) => r.destination === '/index.html')) {
    fail('vercel.json rewrites must include SPA fallback to /index.html');
  }
}

// 1b. Validate unified build orchestrator wiring
const rootPkg = readJson('package.json');
if (rootPkg) {
  const rootBuild = rootPkg.scripts?.build;
  if (typeof rootBuild !== 'string' || !rootBuild.includes('scripts/build-vercel.cjs')) {
    fail('Root package.json scripts.build must invoke scripts/build-vercel.cjs so Dashboard npm run build overrides also populate dist/');
  }
}

const buildScriptPath = path.join(rootDir, 'scripts/build-vercel.cjs');
if (!fs.existsSync(buildScriptPath)) {
  fail('Missing scripts/build-vercel.cjs');
} else {
  try {
    execFileSync(process.execPath, ['--check', buildScriptPath], { stdio: 'pipe' });
  } catch (err) {
    fail(`Syntax error in scripts/build-vercel.cjs: ${err.stderr?.toString().trim() || err.message}`);
  }
}

// 2. Validate allowScripts coverage against lockfiles
const IGNORED_OPTIONAL_SCRIPTS = new Set(['fsevents']);
for (const [pkgRel, lockRel] of [
  ['package.json', 'package-lock.json'],
  ['client/package.json', 'client/package-lock.json'],
]) {
  const pkg = readJson(pkgRel);
  const lock = readJson(lockRel);
  if (!pkg || !lock) continue;

  const allowScripts = pkg.allowScripts || {};
  const uncovered = new Set();

  for (const [pkgPath, meta] of Object.entries(lock.packages || {})) {
    if (!pkgPath || !meta || !meta.hasInstallScript) continue;
    const name = pkgPath.split('node_modules/').pop();
    if (IGNORED_OPTIONAL_SCRIPTS.has(name)) continue;
    const spec = `${name}@${meta.version}`;
    if (!Object.prototype.hasOwnProperty.call(allowScripts, spec)) {
      uncovered.add(spec);
    }
  }

  if (uncovered.size > 0) {
    fail(
      `${pkgRel} allowScripts is missing lockfile packages with install scripts: ${[...uncovered].join(', ')}`
    );
  }
}

// 3. Validate api/ serverless functions
for (const entry of ['api/index.js', 'api/[...slug].js']) {
  if (!fs.existsSync(path.join(rootDir, entry))) {
    fail(`Missing Vercel serverless entrypoint: ${entry}`);
  }
}

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (item.isFile() && item.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

for (const jsFile of collectJsFiles(path.join(rootDir, 'api'))) {
  try {
    execFileSync(process.execPath, ['--check', jsFile], { stdio: 'pipe' });
  } catch (err) {
    const rel = path.relative(rootDir, jsFile);
    fail(`Syntax error in ${rel}: ${err.stderr?.toString().trim() || err.message}`);
  }
}

// 4. Optional dist output check (verifies both dist/ and client/dist/ parity)
if (checkDist) {
  const rootDistIndex = path.join(rootDir, 'dist/index.html');
  const clientDistIndex = path.join(rootDir, 'client/dist/index.html');
  const rootDistAssets = path.join(rootDir, 'dist/assets');

  if (!fs.existsSync(clientDistIndex)) {
    fail('Missing build artifact client/dist/index.html (run npm run build first)');
  }
  if (!fs.existsSync(rootDistIndex)) {
    fail('Missing build artifact dist/index.html (run npm run build first)');
  }
  if (fs.existsSync(clientDistIndex) && fs.existsSync(rootDistIndex)) {
    const clientBuf = fs.readFileSync(clientDistIndex);
    const rootBuf = fs.readFileSync(rootDistIndex);
    if (rootBuf.length === 0) {
      fail('dist/index.html is empty');
    } else if (!clientBuf.equals(rootBuf)) {
      fail('dist/index.html is out of sync with client/dist/index.html (re-run npm run build)');
    }
  }
  if (!fs.existsSync(rootDistAssets) || fs.readdirSync(rootDistAssets).length === 0) {
    fail('Missing or empty dist/assets/ directory');
  }
}

if (errors.length > 0) {
  console.error('[verify:vercel] FAILED:');
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log('[verify:vercel] OK — vercel.json, allowScripts, and api/ serverless checks passed.');
