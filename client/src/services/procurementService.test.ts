import assert from 'node:assert/strict';
import {
  matchSupplierByChatTitle,
  computeNextRecurrenceDate,
  buildSidekickSnapshot,
  sanitizeIncomingSidekickIssue,
} from './procurementService';
import type { SupplierItem, ProcurementIssueItem } from '../types/workspace';

const sampleSuppliers: SupplierItem[] = [
  {
    id: 'sup_1',
    vendorCode: '100452',
    name: 'Công ty TNHH Thực Phẩm Xanh',
    aliases: ['TPX - Đơn hàng FM', 'Chị Hoa TPX'],
    contactName: 'Chị Hoa',
    phone: '0901234567',
    cutOffTime: '14:00 T2-T6',
    leadTimeDays: 2,
    moqRule: 'MOQ >= 3, thùng 12',
    expiryReturnRule: 'Trả DC02 trước 30 ngày',
    quickSnippets: ['Nhờ chị xác nhận PO hôm nay giúp em nhé.'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sup_2',
    vendorCode: '200888',
    name: 'Dalat Hasfarm',
    aliases: ['Hasfarm Sales'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const sampleIssues: ProcurementIssueItem[] = [
  {
    id: 'iss_1',
    title: 'Đổi hàng cận date FM02',
    category: 'expiry_return',
    supplierId: 'sup_1',
    storeCodes: ['FM02'],
    status: 'open',
    priority: 'high',
    dueAt: '2026-06-10T09:00:00.000Z',
    recurrence: 'none',
    sourceSnippet: 'Cửa hàng báo còn 5 hộp date 20/06',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  },
  {
    id: 'iss_2',
    title: 'Đã xử lý xong',
    category: 'other',
    supplierId: 'sup_1',
    storeCodes: [],
    status: 'resolved',
    priority: 'normal',
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-02T00:00:00.000Z',
  },
];

// 1. Diacritic-insensitive alias & vendorCode matching
{
  const m1 = matchSupplierByChatTitle(sampleSuppliers, 'Chi Hoa TPX (Zalo)');
  assert.equal(m1?.id, 'sup_1', 'Should match supplier by diacritic-insensitive alias');

  const m2 = matchSupplierByChatTitle(sampleSuppliers, 'Nhóm 100452 đặt hàng');
  assert.equal(m2?.id, 'sup_1', 'Should match supplier by vendorCode');

  const m3 = matchSupplierByChatTitle(sampleSuppliers, 'Nhóm không liên quan');
  assert.equal(m3, null, 'Should return null for unmatched chat title');
}

// 2. Recurrence rollover calculation
{
  const weekly = computeNextRecurrenceDate('2026-06-01T08:00:00.000Z', 'weekly');
  assert.equal(weekly, '2026-06-08T08:00:00.000Z', 'Weekly recurrence must add 7 days');

  const monthly = computeNextRecurrenceDate('2026-06-01T08:00:00.000Z', 'monthly');
  assert.equal(monthly, '2026-07-01T08:00:00.000Z', 'Monthly recurrence must add 1 month');

  assert.equal(computeNextRecurrenceDate('2026-06-01T08:00:00.000Z', 'none'), null);
}

// 3. Sidekick snapshot sanitization (zero secrets, only open issues)
{
  const snap = buildSidekickSnapshot(sampleSuppliers, sampleIssues);
  assert.equal(snap.suppliers.length, 2);
  assert.equal(snap.openIssues.length, 1, 'Snapshot must exclude resolved issues');
  assert.equal(snap.openIssues[0].id, 'iss_1');

  const serialized = JSON.stringify(snap);
  assert.equal(serialized.includes('password'), false, 'Snapshot must never contain password fields');
  assert.equal(serialized.includes('apiKey'), false, 'Snapshot must never contain apiKey fields');
  assert.equal(serialized.includes('sourceSnippet'), false, 'Snapshot omits full issue snippet');
}

// 4. Incoming Sidekick issue sanitization
{
  assert.equal(sanitizeIncomingSidekickIssue({ title: '   ' }), null, 'Blank title rejected');

  const longSnippet = 'A'.repeat(900);
  const clean = sanitizeIncomingSidekickIssue({
    externalId: 'ext_123',
    title: '  Hàng đứng số FM05  ',
    category: 'invalid_category',
    storeCodes: ['fm05', 'dc02', '<script>alert(1)</script>'],
    priority: 'high',
    sourceSnippet: longSnippet,
    zaloChatLabel: 'Chị Hoa TPX',
  });
  assert.ok(clean, 'Valid incoming issue should sanitize');
  assert.equal(clean.title, 'Hàng đứng số FM05');
  assert.equal(clean.category, 'other', 'Unknown category must fall back to other');
  assert.deepEqual(clean.storeCodes, ['FM05', 'DC02'], 'Unsafe store codes must be stripped');
  assert.equal(clean.sourceSnippet?.length, 500, 'Snippet must be truncated to 500 chars');
  assert.equal(clean.status, 'open');
}

console.log('✅ procurementService.test.ts passed!');
