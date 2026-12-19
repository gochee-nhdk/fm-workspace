import {
  detectProvider,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  getGeminiKeysPool,
  getStoredGeminiKey,
  saveGeminiKeysPool,
} from './writingToolsService.js';
import { getFeatureCapabilities, probeKeyRealtime } from './apiKeyHealth.js';
import {
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  buildGeminiGenerationConfig,
  buildGeminiInteractionsPayload,
  extractGeminiInteractionsText,
} from './geminiModelRegistry.js';
import {
  initVault,
  lockVault,
  enablePinVaultProtection,
  unlockVaultWithSecret,
  disablePinVaultProtection,
  flushPendingVaultWrites,
  wipeVaultKeys,
  __resetVaultMemoryForTests,
  VAULT_V2_PREFIX,
} from './localSecretVault.js';
import { noteService, extractAttachmentIdsFromNote } from './noteService.js';
import { attachmentService } from './attachmentService.js';
import type { QuickNoteItem } from '../types/workspace.js';

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`[PASS] ${label}`);
  } else {
    console.error(`[FAIL] ${label}`);
    process.exit(1);
  }
}

function installMockLocalStorage() {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

async function runTests() {
  console.log('=== PRODUCTION AUDIT PHASE 1-3 REGRESSION TESTS ===\n');

  const store = installMockLocalStorage();
  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  await initVault({ isLockEnabled: false });

  // C1: Multi-provider detection & addGeminiKey classification
  assert(detectProvider('sk-ant-api03-secret123456') === 'claude', 'C1.1: Detects sk-ant-* as Claude');
  assert(detectProvider('sk-proj-secret123456') === 'openai', 'C1.2: Detects sk-proj-* as OpenAI');
  assert(detectProvider('sk-svcacct-secret123456') === 'openai', 'C1.3: Detects sk-svcacct-* as OpenAI');
  assert(detectProvider('sk-deepseek-secret123456') === 'deepseek', 'C1.4: Detects sk-deepseek-* as DeepSeek');
  assert(detectProvider('AIzaSyValidGeminiKey123456') === 'gemini', 'C1.5: Detects AIza* as Gemini');
  assert(detectProvider('AQ.Ab8RN6VertexExpressKey') === 'gemini', 'C1.6: Detects AQ.* as Gemini/Vertex');

  const claudeItem = addGeminiKey('sk-ant-api03-testkey999', 'Claude Key');
  const openaiItem = addGeminiKey('sk-svcacct-testkey999', 'OpenAI Service Key');
  const geminiItem = addGeminiKey('AIzaSyTestGeminiKey999', 'Gemini Key');
  assert(claudeItem.provider === 'claude', 'C1.7: addGeminiKey assigns claude provider to sk-ant- key');
  assert(openaiItem.provider === 'openai', 'C1.8: addGeminiKey assigns openai provider to sk-svcacct- key');
  assert(geminiItem.provider === 'gemini', 'C1.9: addGeminiKey assigns gemini provider to AIza key');

  // Legacy misclassified sk-ant- with provider:'gemini' is self-healed & excluded from Gemini Vision
  saveGeminiKeysPool([
    {
      id: 'legacy_misclassified',
      name: 'Old Claude',
      key: 'sk-ant-api03-legacy123',
      provider: 'gemini',
      isActive: true,
      status: 'active',
    },
  ]);
  await flushPendingVaultWrites();
  const healedPool = getGeminiKeysPool();
  assert(healedPool[0]?.provider === 'claude', 'C1.10: Legacy misclassified sk-ant- key self-heals to claude');
  const caps = getFeatureCapabilities(healedPool);
  assert(
    caps.writingTools.ready === true && caps.imageOcr.ready === false,
    'C1.11: Claude-only pool enables Writing Tools but NOT Gemini Vision OCR'
  );

  // C2: Deleting the LAST API key permanently clears legacy fallback keys (zero resurrection)
  deleteGeminiKey('legacy_misclassified');
  await flushPendingVaultWrites();
  assert(getGeminiKeysPool().length === 0, 'C2.1: Deleting last key empties pool immediately');
  assert(getStoredGeminiKey() === '', 'C2.2: Deleting last key clears fm_gemini_api_key fallback');
  assert(getGeminiKeysPool().length === 0, 'C2.3: Re-reading pool never resurrects deleted key');

  // C2.4: Multi-key pool reload persistence (guards against MANAGED_LOCALSTORAGE_SECRET_KEYS mismatch)
  const pk1 = addGeminiKey('AQ.Ab8_PrimaryKey_j0pA', 'Khóa chính (Mặc định)');
  const pk2 = addGeminiKey('AIzaSy_BackupKey1_g0OQ');
  const pk3 = addGeminiKey('AIzaSy_BackupKey2_TvHw');
  updateGeminiKey(pk1.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 120 });
  updateGeminiKey(pk2.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 180 });
  updateGeminiKey(pk3.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 210 });
  await flushPendingVaultWrites();

  const rawPoolCiphertext = store.get('fm_gemini_api_keys_pool') || '';
  assert(rawPoolCiphertext.startsWith(VAULT_V2_PREFIX), 'C2.4a: fm_gemini_api_keys_pool is encrypted with fmv2:');

  // Simulate full browser reload: RAM cache cleared, localStorage + IndexedDB key preserved
  __resetVaultMemoryForTests();
  // Calling getGeminiKeysPool() BEFORE initVault() must NOT overwrite the sealed pool with legacyKey
  const preInitPool = getGeminiKeysPool();
  assert(preInitPool.length === 0, 'C2.4b: Pre-init getGeminiKeysPool returns empty without clobbering sealed pool');
  assert(
    store.get('fm_gemini_api_keys_pool') === rawPoolCiphertext,
    'C2.4c: Sealed fm_gemini_api_keys_pool remains untouched before vault unlock'
  );

  await initVault({ isLockEnabled: false });
  const reloadedPool = getGeminiKeysPool();
  assert(reloadedPool.length === 3, 'C2.4d: All 3 Gemini API keys survive full page reload');
  assert(
    reloadedPool[0]?.key === 'AQ.Ab8_PrimaryKey_j0pA' &&
      reloadedPool[1]?.key === 'AIzaSy_BackupKey1_g0OQ' &&
      reloadedPool[2]?.key === 'AIzaSy_BackupKey2_TvHw' &&
      reloadedPool.every((k) => k.status === 'active'),
    'C2.4e: Reloaded API keys preserve exact keys, order, and active health statuses'
  );

  // C2.5: Multi-key pool survives PIN lock -> lock -> unlock cycle (re-encryption includes fm_gemini_api_keys_pool)
  await enablePinVaultProtection('246810', 'pin', 100_000);
  lockVault();
  assert(getGeminiKeysPool().length === 0, 'C2.5a: Locked vault hides API key pool');
  const unlockedOk = await unlockVaultWithSecret('246810');
  assert(unlockedOk, 'C2.5b: PIN unlock succeeds');
  const pinReloadedPool = getGeminiKeysPool();
  assert(
    pinReloadedPool.length === 3 &&
      pinReloadedPool[1]?.key === 'AIzaSy_BackupKey1_g0OQ' &&
      pinReloadedPool[2]?.key === 'AIzaSy_BackupKey2_TvHw',
    'C2.5c: All 3 API keys survive PIN re-encryption, lock, and unlock'
  );
  await disablePinVaultProtection('246810');
  saveGeminiKeysPool([]);
  await flushPendingVaultWrites();

  // C3: Attachment download uses isolated temp blob URL (does not revoke cached preview URL)
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const prevCreateObj = URL.createObjectURL;
  const prevRevokeObj = URL.revokeObjectURL;
  let seq = 0;
  URL.createObjectURL = () => {
    const u = `blob:mock-${++seq}`;
    createdUrls.push(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => {
    revokedUrls.push(u);
  };
  try {
    attachmentService.revokeAllObjectUrls();
    assert(revokedUrls.length === 0, 'C3.1: revokeAllObjectUrls handles empty cache safely');
  } finally {
    URL.createObjectURL = prevCreateObj;
    URL.revokeObjectURL = prevRevokeObj;
  }

  // H1 & H4: Encrypted note cache in localStorage (no plaintext notes or note passwords) + attachment ID extractor
  const secretNote: QuickNoteItem = {
    id: 'note_secret_1',
    title: 'Bảng giá bí mật Q4',
    content: '<p>Chiết khấu NCC 25%</p><span data-file-id="att_doc_1"></span><span data-file-id=\'att_doc_2\'></span>',
    checklistContent: '',
    pinned: false,
    color: 'amber',
    tags: ['mật'],
    images: [{ id: 'att_img_1', url: '', createdAt: '' }],
    noteType: 'note',
    isLocked: true,
    password: 'NotePinSecret#99',
    createdAt: '2026-12-16T00:00:00Z',
    updatedAt: '2026-12-16T00:00:00Z',
  };
  noteService.saveLocalStorageNotesDirect([secretNote]);
  await flushPendingVaultWrites();
  const rawNotesCache = store.get('fm_quick_notes_cache') || '';
  assert(rawNotesCache.startsWith(VAULT_V2_PREFIX), 'H1.1: fm_quick_notes_cache is encrypted with AES-GCM-256 (fmv2:)');
  assert(
    !rawNotesCache.includes('Bảng giá bí mật') && !rawNotesCache.includes('NotePinSecret#99'),
    'H1.2: Raw localStorage contains zero plaintext note content or note password'
  );

  const extractedAttIds = extractAttachmentIdsFromNote(secretNote);
  assert(
    extractedAttIds.includes('att_img_1') &&
      extractedAttIds.includes('att_doc_1') &&
      extractedAttIds.includes('att_doc_2') &&
      extractedAttIds.length === 3,
    'H4.1: extractAttachmentIdsFromNote extracts both images[] and HTML data-file-id references'
  );

  // H3 & M2: Vertex AI Express (AQ.) endpoints, Gemini 4 thinkingConfig, and Interactions API helpers
  assert(isVertexExpressKey('AQ.TestVertexKey12345') === true, 'H3.1: isVertexExpressKey identifies AQ. keys');
  assert(isVertexExpressKey('AIzaSyStandardKey12345') === false, 'H3.2: isVertexExpressKey returns false for AIza keys');
  const aqUrls = getGeminiGenerateContentEndpoints('AQ.TestVertexKey12345').map((fn) => fn('gemini-4-hydrogen'));
  assert(
    aqUrls[0] === 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent' &&
      aqUrls[1] === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent',
    'H3.3: Vertex AQ. keys route to aiplatform.googleapis.com first with Gemini fallback'
  );

  const gen4ProbeCfg = buildGeminiGenerationConfig('gemini-4-hydrogen', { maxOutputTokens: 1 });
  assert(
    gen4ProbeCfg.maxOutputTokens === 1 &&
      (gen4ProbeCfg as any).thinkingConfig?.thinkingLevel === 'low',
    'H3.4: Gemini 4 1-token probe includes thinkingConfig.thinkingLevel="low"'
  );

  const interPayload = buildGeminiInteractionsPayload({
    model: 'gemini-4-hydrogen',
    input: 'Tóm tắt đơn PO',
    systemInstruction: 'Trợ lý thu mua',
    previousInteractionId: 'inter_prev_123',
  });
  assert(
    interPayload.model === 'gemini-4-hydrogen' &&
      interPayload.previous_interaction_id === 'inter_prev_123' &&
      interPayload.generation_config.thinking_level === 'low',
    'M2.1: buildGeminiInteractionsPayload constructs valid v1beta/interactions request body'
  );
  assert(
    extractGeminiInteractionsText({ outputs: [{ type: 'text', text: 'Đã duyệt PO #88' }] }) === 'Đã duyệt PO #88',
    'M2.2: extractGeminiInteractionsText parses outputs text cleanly'
  );

  // Verify live probe for AQ. key uses aiplatform.googleapis.com + Gemini 4 thinkingConfig
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody: any = null;
  (globalThis as any).fetch = async (url: string, init: any) => {
    capturedUrl = String(url);
    capturedBody = init?.body ? JSON.parse(init.body) : null;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) };
  };
  try {
    const res = await probeKeyRealtime('AQ.TestVertexKeyLive999');
    assert(res.success && res.status === 'active', 'H3.5a: Vertex AQ. live probe succeeds');
    assert(
      capturedUrl.startsWith('https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent'),
      'H3.5b: Vertex AQ. probe hits aiplatform.googleapis.com with gemini-4-hydrogen first'
    );
    assert(
      capturedBody?.generationConfig?.thinkingConfig?.thinkingLevel === 'low',
      'H3.5c: apiKeyHealth probe sends Gemini 4 thinkingConfig via buildGeminiGenerationConfig'
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // =========================================================================
  // PHASE 4: FULL-CODEBASE AUDIT ANTI-REGRESSION INVARIANTS
  // =========================================================================
  console.log('\n[Phase 4] Testing full-codebase audit invariants...');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const srcRoot = path.resolve(process.cwd(), 'src');

  const dataServiceSrc = fs.readFileSync(path.join(srcRoot, 'services', 'dataService.ts'), 'utf8');
  assert(
    dataServiceSrc.includes('existingById.get(item.id)') && dataServiceSrc.includes('existing?.password'),
    'P4.1a: reorderAccounts must preserve existing sealed password when UI password is empty'
  );
  assert(
    dataServiceSrc.includes('const passwordProvided = data.password !== undefined') &&
      dataServiceSrc.includes('existing.password ?? \'\''),
    'P4.1b: updateAccount must preserve existing sealed ciphertext when data.password is omitted'
  );
  assert(
    dataServiceSrc.includes('registerWorkspaceSummaryProvider('),
    'P4.1c: dataService registers workspace summary provider via DI'
  );

  const autoBackupSrc = fs.readFileSync(path.join(srcRoot, 'services', 'autoBackupManager.ts'), 'utf8');
  assert(
    !/^\s*import\s+[\s\S]*?from\s+['"]\.\/dataService['"]/m.test(autoBackupSrc),
    'P4.2a: autoBackupManager must not statically import dataService (prevents circular import cycles)'
  );
  assert(
    autoBackupSrc.includes('cancelIdleCallback(this.startupIdleId)') &&
      autoBackupSrc.includes('clearTimeout(this.startupTimer)'),
    'P4.2b: autoBackupManager.destroy() must cancel startup idle/timer handles'
  );
  assert(
    autoBackupSrc.includes('if (!this.isDirty) return;') &&
      autoBackupSrc.includes("if (type === 'snapshot' && !this.isDirty)"),
    'P4.2c: autoBackupManager must skip idle periodic snapshots when workspace is not dirty'
  );

  const swSrc = fs.readFileSync(path.join(srcRoot, '..', 'public', 'sw.js'), 'utf8');
  assert(
    swSrc.includes('PROTECTED_SHELL_PATHS') && swSrc.includes('MAX_CACHE_ENTRIES = 100'),
    'P4.2d: Service Worker must protect APP_SHELL_URLS from trimCache eviction and keep >=100 entry budget'
  );

  const { scrubAccountPasswordsFromPayload } = await import('./localFolderBackup.js');
  const scrubbed = JSON.parse(
    scrubAccountPasswordsFromPayload(
      JSON.stringify({ accounts: [{ id: 'a1', username: 'u', password: 'secret-value' }], links: [] })
    )
  );
  assert(
    scrubbed.accounts[0].password === '' && scrubbed.accounts[0].username === 'u',
    'P4.2e: localFolderBackup must scrub plaintext account passwords before mirroring to disk'
  );

  const secStoreSrc = fs.readFileSync(path.join(srcRoot, 'stores', 'security-store.ts'), 'utf8');
  assert(
    /unlockWithRecoveryKey[\s\S]*?now\s*<\s*get\(\)\.lockoutUntil/.test(secStoreSrc) &&
      /unlockWithRecoveryKey[\s\S]*?computeLockoutDurationMs/.test(secStoreSrc),
    'P4.3a: unlockWithRecoveryKey must enforce lockoutUntil and exponential backoff'
  );
  assert(
    secStoreSrc.includes('recoveryKeyHash: resetRecoveryHash ? null : state.recoveryKeyHash'),
    'P4.3b: setPin must clear stale recoveryKeyHash whenever a fresh vault master key is created'
  );

  const noteStoreSrc = fs.readFileSync(path.join(srcRoot, 'stores', 'note-store.ts'), 'utf8');
  assert(
    noteStoreSrc.includes('escapeLine(l)'),
    'P4.4: note-store legacy checklist migration must HTML-escape text lines'
  );

  const themeSrc = fs.readFileSync(path.join(srcRoot, 'lib', 'themeTransition.ts'), 'utf8');
  assert(
    themeSrc.includes('prefers-reduced-motion: reduce') && themeSrc.includes('lowPowerMode'),
    'P4.5: toggleThemeWithIris must respect prefers-reduced-motion and lowPowerMode'
  );

  const appSrc = fs.readFileSync(path.join(srcRoot, 'app', 'App.tsx'), 'utf8');
  assert(
    appSrc.includes('if (observedMain && observedMain.isConnected) return;'),
    'P4.6: WorkspaceToaster MutationObserver must short-circuit when <main> is still connected'
  );

  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  console.log('\n=== ALL PRODUCTION AUDIT PHASE 1-4 REGRESSION TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Production audit regression test failed:', err);
  process.exit(1);
});
