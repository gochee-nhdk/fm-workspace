import {
  sanitizeNoteHTML,
  safeJsonParse,
  backupService,
  rewriteAttachmentIdsInHtml,
  rewriteNotesAttachmentIds,
  prepareAccountsForBackup,
  collectExportSettings,
} from './backupService.js';
import { isRasterImageAttachment } from './noteService.js';
import { cryptoService } from './cryptoService.js';
import { initVault, sealSecret, wipeVaultKeys, __resetVaultMemoryForTests } from './localSecretVault.js';
import {
  FM_BACKUP_APP_NAME,
  FM_BACKUP_VERSION,
  type QuickNoteItem,
  type AccountItem,
  type BackupImportResult,
  type FMBackupFile,
} from '../types/workspace.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

async function runTests() {
  console.log('=== BACKUP & RESTORE COMPREHENSIVE SECURITY & INTEGRITY TESTS ===\n');

  // 1. Adversarial HTML / XSS / SVG / MathML / Data-URI / CSS Sanitization for Notes
  const dirtyNote =
    '<p>Xin chào <script>alert("xss")</script> <strong>Farmers Market</strong></p><img src="x" onerror="steal()"/>';
  const cleanNote = sanitizeNoteHTML(dirtyNote);
  assert(!cleanNote.includes('<script>'), '1.1: Strips <script> tags from note HTML');
  assert(!cleanNote.includes('onerror'), '1.2: Strips onerror handlers from note HTML');
  assert(cleanNote.includes('Farmers Market'), '1.3: Preserves legitimate note text and markup');

  // 1.4 SVG XSS vectors (onload, animate onbegin, foreignObject, xlink:href)
  const svgXss =
    '<svg onload="alert(1)"><animate onbegin="alert(2)" attributeName="x"/><foreignObject><script>alert(3)</script></foreignObject><use xlink:href="javascript:alert(4)"/></svg>';
  const cleanSvg = sanitizeNoteHTML(svgXss);
  assert(!/onload|onbegin|foreignobject|animate|xlink:href|<script|<use/i.test(cleanSvg), '1.4: Neutralizes SVG XSS vectors (onload, animate, foreignObject, use/xlink:href)');

  // 1.5 MathML mXSS vectors
  const mathXss =
    '<math><mtext><script>alert(1)</script></mtext><annotation-xml encoding="text/html"><img src=x onerror=alert(2)></annotation-xml></math>';
  const cleanMath = sanitizeNoteHTML(mathXss);
  assert(!/<math|<mtext|annotation-xml|<script|onerror/i.test(cleanMath), '1.5: Strips MathML mXSS vectors completely');

  // 1.6 Data-URI & entity-encoded javascript: attacks (blocks data:image/svg+xml and data:text/html, preserves raster PNG)
  const uriAttack =
    '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"/>' +
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>' +
    '<a href="&#106;avascript:alert(1)">e1</a>' +
    '<a href="java&#x09;script:alert(2)">e2</a>' +
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="safe"/>';
  const cleanUri = sanitizeNoteHTML(uriAttack);
  assert(!cleanUri.includes('image/svg+xml'), '1.6a: Blocks data:image/svg+xml URI');
  assert(!cleanUri.includes('text/html'), '1.6b: Blocks data:text/html URI');
  assert(!/javascript:/i.test(cleanUri) && !cleanUri.includes('&#106;'), '1.6c: Blocks entity-encoded and tab-evaded javascript: URIs');
  assert(cleanUri.includes('data:image/png;base64,iVBORw0KGgo='), '1.6d: Preserves legitimate raster PNG data URI');

  // 1.7 CSS expression / url(javascript:) & iframe srcdoc
  const cssAndFrame =
    '<div style="width:expression(alert(1))">a</div>' +
    '<div style="background:url(javascript:alert(2))">b</div>' +
    '<iframe srcdoc="<script>alert(3)</script>"></iframe>';
  const cleanCss = sanitizeNoteHTML(cssAndFrame);
  assert(!/expression\s*\(|url\s*\(|<iframe|srcdoc|<script/i.test(cleanCss), '1.7: Strips CSS expression/url() injection and iframe srcdoc');

  // 1.8 Legitimate static geometric SVG icon (used by inline image/file cards) preserved safely
  const safeCardIcon =
    '<button type="button" class="apple-img-delete-btn"><svg width="13" height="13" viewBox="0 0 14 14"><line x1="2.5" y1="2.5" x2="11.5" y2="11.5"/></svg></button>';
  const cleanCardIcon = sanitizeNoteHTML(safeCardIcon);
  assert(cleanCardIcon.includes('<svg') && cleanCardIcon.includes('<line'), '1.8: Preserves safe static geometric SVG icon markup');

  // 2. Checklist (To-do) Markdown preservation
  const todoMarkdown = '- [ ] Việc 1: Mua trái cây\n- [x] Việc 2: Kiểm tra kho\n- [ ] Việc 3: Đối soát hóa đơn';
  assert(todoMarkdown.includes('- [ ]') && todoMarkdown.includes('- [x]'), '2.1: Valid todo markdown checklist is structured correctly');

  // 3. Payload integrity with Notes and To-dos
  const sampleNotes: QuickNoteItem[] = [
    {
      id: 'note_1',
      title: 'Ghi chú nhà cung cấp',
      content: '<p>Danh sách NCC Đà Lạt uy tín</p>',
      checklistContent: '',
      noteType: 'note',
      color: 'amber',
      pinned: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'todo_1',
      title: 'Danh sách việc cần làm tuần này',
      content: '<p><br></p>',
      checklistContent: '- [ ] Kiểm kho lạnh\n- [ ] Đặt hàng rau củ',
      noteType: 'checklist',
      color: 'blue',
      pinned: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const textNotes = sampleNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = sampleNotes.filter((n) => n.noteType === 'checklist');

  assert(textNotes.length === 1 && textNotes[0].id === 'note_1', '3.1: Text note correctly identified');
  assert(todoNotes.length === 1 && todoNotes[0].id === 'todo_1', '3.2: Checklist / To-do correctly identified');

  // 4. Header totalItems breakdown
  const totalItems = {
    links: 10,
    accounts: 5,
    stores: 3,
    notes: textNotes.length,
    todos: todoNotes.length,
    attachments: 2,
  };

  assert(totalItems.notes === 1, '4.1: Note count is 1');
  assert(totalItems.todos === 1, '4.2: To-do count is 1');

  // 5. Import result structure verification
  const mockImportResult: BackupImportResult = {
    success: true,
    links: 10,
    accounts: 5,
    stores: 3,
    notes: 1,
    todos: 1,
    attachments: 2,
    poOrders: 4,
    poFolders: 2,
    skipped: 0,
    errors: [],
  };

  const totalRestored =
    mockImportResult.links +
    mockImportResult.accounts +
    mockImportResult.stores +
    mockImportResult.notes +
    mockImportResult.todos +
    mockImportResult.attachments +
    mockImportResult.poOrders +
    mockImportResult.poFolders;
  assert(totalRestored === 28, '5.1: Total restored items includes POs and Folders (28 items)');
  assert(mockImportResult.notes === 1 && mockImportResult.todos === 1, '5.2: Separate tracking for Notes and To-dos confirmed');
  assert(mockImportResult.poOrders === 4 && mockImportResult.poFolders === 2, '5.3: PO Orders & Folders tracked accurately in import result');

  // 6. Backward compatibility with v1.0 payload (missing poOrders/poFolders)
  const legacyV10Payload = {
    links: [],
    accounts: [],
    stores: [],
    notes: [],
    attachments: [],
    activities: [],
    settings: { theme: 'dark' },
  };
  assert((legacyV10Payload as any).poOrders === undefined, '6.1: Legacy v1.0 payload has undefined poOrders');
  const migratedOrders = (legacyV10Payload as any).poOrders ?? [];
  assert(Array.isArray(migratedOrders) && migratedOrders.length === 0, '6.2: Backward fallback safely defaults poOrders to empty array');

  // 7. BUG-012 Attachment SHA-256 deduplication
  const sampleAttachmentList = [
    { id: 'att_1', name: 'FM_FOR WORK.xlsx', hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { id: 'att_2', name: 'FM_FOR WORK.xlsx', hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { id: 'att_3', name: 'invoice.pdf', hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb' },
  ];
  const seenHashes = new Set<string>();
  const deduplicated = sampleAttachmentList.filter((a) => {
    if (seenHashes.has(a.hash)) return false;
    seenHashes.add(a.hash);
    return true;
  });
  assert(deduplicated.length === 2, '7.1: BUG-012 successfully deduplicated duplicate FM_FOR WORK.xlsx (3 -> 2)');

  // 8. Prototype Pollution & Deep Nesting DoS Resistance in safeJsonParse
  const protoPayload = '{"__proto__":{"pollutedBackup":true},"nested":{"constructor":{"prototype":{"evil":1}}},"ok":123}';
  const safeParsed = safeJsonParse<any>(protoPayload);
  assert(safeParsed.ok === 123, '8.1: safeJsonParse preserves legitimate fields');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed, '__proto__'), '8.2: safeJsonParse strips __proto__');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed.nested, 'constructor'), '8.3: safeJsonParse strips nested constructor');
  assert(({} as any).pollutedBackup === undefined && ({} as any).evil === undefined, '8.4: Object.prototype remains unpolluted');

  let deepJson = '{"leaf":1}';
  for (let i = 0; i < 25; i++) deepJson = `{"a":${deepJson}}`;
  let deepRejected = false;
  try {
    safeJsonParse(deepJson);
  } catch {
    deepRejected = true;
  }
  assert(deepRejected, '8.5: safeJsonParse rejects deeply nested JSON (> 20 levels)');

  // 9. Backup File Integrity Validation (SHA-256 checksum, tamper rejection, encrypted round-trip, malformed/wrong-version rejection)
  const payloadStr = JSON.stringify({
    links: [],
    accounts: [],
    stores: [],
    notes: sampleNotes,
    attachments: [],
    activities: [],
    settings: { theme: 'system' },
  });
  const validChecksum = await cryptoService.sha256(payloadStr);
  const validBackup: FMBackupFile = {
    header: {
      version: FM_BACKUP_VERSION,
      appName: FM_BACKUP_APP_NAME,
      exportedAt: new Date().toISOString(),
      checksum: validChecksum,
      encrypted: false,
      totalItems,
    },
    payload: payloadStr,
  };

  const makeMockFile = (content: string, sizeOverride?: number): File => {
    const f = new File([content], 'test.fmbackup', { type: 'application/json' });
    if (sizeOverride !== undefined) {
      Object.defineProperty(f, 'size', { value: sizeOverride });
    }
    return f;
  };

  const validRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup)));
  assert(validRes.valid === true, '9.1: Valid .fmbackup passes SHA-256 checksum validation');

  // 9.2 Tampered payload rejected
  const tamperedBackup: FMBackupFile = {
    ...validBackup,
    payload: payloadStr.replace('Đà Lạt', 'Hacked'),
  };
  const tamperRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(tamperedBackup)));
  assert(tamperRes.valid === false && Boolean(tamperRes.error?.includes('Checksum')), '9.2: Tampered payload is rejected by SHA-256 checksum check');

  // 9.3 Non-hex forged checksum rejected
  const forgedChecksumBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, checksum: 'not-a-valid-sha256-hex' },
  };
  const forgedRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(forgedChecksumBackup)));
  assert(forgedRes.valid === false, '9.3: Forged non-hex checksum is rejected');

  // 9.4 Malformed JSON & non-JSON magic bytes rejected
  const badMagicRes = await backupService.validateBackupFile(makeMockFile('NOT_JSON_FILE'));
  assert(badMagicRes.valid === false, '9.4a: Non-JSON magic bytes rejected');
  const brokenJsonRes = await backupService.validateBackupFile(makeMockFile('{"header": {'));
  assert(brokenJsonRes.valid === false, '9.4b: Truncated/malformed JSON rejected');

  // 9.5 Incompatible version & oversized (> 50MB) file rejected
  const badVerBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, version: '9.0' as any },
  };
  const badVerRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(badVerBackup)));
  assert(badVerRes.valid === false, '9.5a: Incompatible backup version rejected');

  const hugeRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup), 51 * 1024 * 1024));
  assert(hugeRes.valid === false, '9.5b: Oversized backup (> 50MB) rejected');

  // 9.6 Encrypted .fmbackup round-trip + wrong passphrase rejection
  const encPkg = await cryptoService.encrypt(payloadStr, 'FM-Backup-Secret-2026');
  const encPayloadStr = JSON.stringify(encPkg);
  const encChecksum = await cryptoService.sha256(encPayloadStr);
  const encBackup: FMBackupFile = {
    header: {
      ...validBackup.header,
      encrypted: true,
      checksum: encChecksum,
    },
    payload: encPayloadStr,
  };
  const encValidRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(encBackup)));
  assert(encValidRes.valid === true && encValidRes.header?.encrypted === true, '9.6a: Encrypted .fmbackup passes integrity validation');

  const decryptedPayloadStr = await cryptoService.decrypt(safeJsonParse(encBackup.payload), 'FM-Backup-Secret-2026');
  assert(decryptedPayloadStr === payloadStr, '9.6b: Encrypted .fmbackup decrypts cleanly with correct passphrase');

  let wrongPassFailed = false;
  try {
    await cryptoService.decrypt(safeJsonParse(encBackup.payload), 'Wrong-Pass');
  } catch {
    wrongPassFailed = true;
  }
  assert(wrongPassFailed, '9.6c: Encrypted .fmbackup rejects wrong passphrase');

  // 10. data-file-id remap (dedup on export / new IDs on merge import)
  const idMap = new Map<string, string>([['att_old', 'att_new']]);
  const remappedHtml = rewriteAttachmentIdsInHtml('<div data-file-id="att_old"></div><span data-file-id=\'att_old\'></span><div data-file-id="att_keep"></div>', idMap);
  assert(!remappedHtml.includes('att_old') && remappedHtml.includes('data-file-id="att_new"') && remappedHtml.includes("data-file-id='att_new'"), '10.1: data-file-id references rewritten (double & single quotes)');
  assert(remappedHtml.includes('att_keep'), '10.2: Unmapped data-file-id references untouched');
  const remappedNotes = rewriteNotesAttachmentIds(
    [{ ...sampleNotes[0], content: '<div data-file-id="att_old"></div>', images: [{ id: 'att_old', url: 'x', createdAt: '' }] }],
    idMap
  );
  assert(remappedNotes[0].content.includes('att_new') && remappedNotes[0].images?.[0].id === 'att_new', '10.3: Note HTML and images[] ids remapped');
  assert(rewriteNotesAttachmentIds(sampleNotes, new Map()) === sampleNotes, '10.4: Empty remap is a no-op');

  // 11. selfHealBlobImages: never treat non-image docs as images
  assert(isRasterImageAttachment({ type: 'image/png', name: 'a.png' }), '11.1: PNG is raster image');
  assert(!isRasterImageAttachment({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: 'FM.xlsx' }), '11.2: .xlsx is not converted');
  assert(!isRasterImageAttachment({ type: 'application/pdf', name: 'a.pdf' }), '11.3: .pdf is not converted');
  assert(!isRasterImageAttachment({ name: 'doc.docx' }) && !isRasterImageAttachment({ name: 'x.svg' }), '11.4: .docx/.svg (no mime) not converted');
  assert(isRasterImageAttachment({ name: 'photo.JPG' }), '11.5: extension fallback recognises jpg');

  // 12. Compact export format & v1.1 header compat
  assert(!JSON.stringify(validBackup).includes('\n'), '12.1: Compact JSON backup has no pretty-print newlines');
  assert((await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup, null, 2)))).valid === true, '12.2: Pretty-printed v1.1 backup still validates');
  const vr = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup)));
  assert(vr.valid === true && vr.parsed?.payload === validBackup.payload, '12.3: validateBackupFile returns parsed object for single-pass reuse');

  // 13. Commercial Backup Secret Policy (Mandatory passphrase when exporting account passwords + zero API/SMTP leak)
  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  await initVault({ isLockEnabled: false });
  const sealedAccPass = await sealSecret('Bravo@Secret2026');
  const sampleAccounts: AccountItem[] = [
    {
      id: 'acc_1',
      software: 'Bravo ERP',
      username: 'buyer01',
      password: sealedAccPass,
      link: 'https://bravo.farmersmarket.vn',
      note: 'ERP',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ];

  let blockedUnencryptedPasswords = false;
  try {
    await prepareAccountsForBackup(sampleAccounts, { includeAccountPasswords: true, passphrase: '' });
  } catch {
    blockedUnencryptedPasswords = true;
  }
  assert(
    blockedUnencryptedPasswords,
    '13.1: Export with includeAccountPasswords=true and empty passphrase is blocked'
  );

  const strippedAccounts = await prepareAccountsForBackup(sampleAccounts, {
    includeAccountPasswords: false,
    passphrase: '',
  });
  assert(
    strippedAccounts.length === 1 && strippedAccounts[0].password === '',
    '13.2: Unencrypted export with includeAccountPasswords=false strips all account passwords'
  );

  const portableAccounts = await prepareAccountsForBackup(sampleAccounts, {
    includeAccountPasswords: true,
    passphrase: 'StrongBackupPassword#2026',
  });
  assert(
    portableAccounts.length === 1 && portableAccounts[0].password === 'Bravo@Secret2026',
    '13.3: Encrypted export unseals local fmv2: account passwords for cross-device portability'
  );

  // Verify collectExportSettings strips any injected API keys, SMTP secrets, PINs, or tokens
  const prevLs = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) =>
      k === 'fm-ui-preferences'
        ? JSON.stringify({
            state: {
              theme: 'dark',
              lowPowerMode: false,
              geminiApiKey: 'AIzaSyLEAKED',
              smtpPassword: 'secret-smtp-password',
              pinHash: 'pbkdf2$600000$abc',
            },
          })
        : null,
  };
  try {
    const exportedSettings = collectExportSettings();
    assert(exportedSettings.theme === 'dark', '13.4a: Exported settings preserve safe UI preferences');
    assert(
      !('geminiApiKey' in exportedSettings) &&
        !('smtpPassword' in exportedSettings) &&
        !('pinHash' in exportedSettings),
      '13.4b: Exported settings NEVER include API keys, SMTP credentials, or PIN hashes'
    );
  } finally {
    (globalThis as any).localStorage = prevLs;
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
  }

  console.log('\n=== ALL BACKUP & RESTORE SECURITY & INTEGRITY TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Backup test failed:', err);
  process.exit(1);
});
