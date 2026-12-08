#!/usr/bin/env node
/**
 * Deploy-time / manual database migration runner for FM Workspace (Turso / libSQL).
 * Usage: node scripts/migrate-db.cjs
 */
const { ensureSchema, checkDbHealth } = require('../api/_lib/db');

(async () => {
  try {
    await ensureSchema();
    const health = await checkDbHealth();
    console.log(`[migrate-db] OK — schema migrations applied (mode=${health.mode}).`);
    process.exit(0);
  } catch (err) {
    console.error('[migrate-db] FAILED:', err?.message || err);
    process.exit(1);
  }
})();
