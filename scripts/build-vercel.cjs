#!/usr/bin/env node
/**
 * Unified production build orchestrator for FM Workspace (Vercel + Local + CI).
 *
 * Why this exists:
 *  - Vite builds the frontend inside `client/` and emits `client/dist/`.
 *  - Vercel projects (especially with Vite preset or Dashboard overrides) expect
 *    the output directory at repo root `dist/`.
 *  - Mirroring `client/dist/` -> `dist/` guarantees that whether Vercel resolves
 *    `outputDirectory` as `dist` (default/vercel.json) OR `client/dist` (legacy override),
 *    the exact same fresh production bundle is always present.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const clientDir = path.join(rootDir, 'client');
const clientPkg = path.join(clientDir, 'package.json');
const clientDistDir = path.join(clientDir, 'dist');
const rootDistDir = path.join(rootDir, 'dist');

if (!fs.existsSync(clientPkg)) {
  console.error(`[build:vercel] Missing ${clientPkg}`);
  process.exit(1);
}

const isWin = process.platform === 'win32';
const result = isWin
  ? spawnSync('npm --prefix client run build', {
      cwd: rootDir,
      stdio: 'inherit',
      shell: true,
    })
  : spawnSync('npm', ['--prefix', 'client', 'run', 'build'], {
      cwd: rootDir,
      stdio: 'inherit',
    });

if (result.error) {
  console.error(`[build:vercel] Failed to launch client build: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const clientIndexPath = path.join(clientDistDir, 'index.html');
if (!fs.existsSync(clientIndexPath)) {
  console.error('[build:vercel] Build finished without producing client/dist/index.html');
  process.exit(1);
}

fs.rmSync(rootDistDir, { recursive: true, force: true });
fs.cpSync(clientDistDir, rootDistDir, { recursive: true });

const rootIndexPath = path.join(rootDistDir, 'index.html');
const rootAssetsPath = path.join(rootDistDir, 'assets');
if (!fs.existsSync(rootIndexPath) || !fs.existsSync(rootAssetsPath)) {
  console.error('[build:vercel] Failed to mirror client/dist -> dist');
  process.exit(1);
}

const clientIndexBuf = fs.readFileSync(clientIndexPath);
const rootIndexBuf = fs.readFileSync(rootIndexPath);
if (clientIndexBuf.length === 0 || !clientIndexBuf.equals(rootIndexBuf)) {
  console.error('[build:vercel] Verification failed: dist/index.html does not match client/dist/index.html');
  process.exit(1);
}

const assetCount = fs.readdirSync(rootAssetsPath).length;
console.log(`[build:vercel] Ready — mirrored client/dist -> dist (${assetCount} assets).`);
