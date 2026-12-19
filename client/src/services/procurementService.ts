import {
  STORES,
  idbGetAll,
  idbGetById,
  idbPut,
  idbDelete,
} from './storage/indexedDb';
import {
  SupplierItem,
  ProcurementIssueItem,
  IssueCategory,
  IssueStatus,
} from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';
import { autoBackupManager } from './autoBackupManager';

const generateId = (prefix: string): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
};

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  expiry_return: 'Cận date / Đổi trả',
  slow_moving: 'Hàng đứng số',
  short_delivery: 'Giao thiếu / Sai quy cách',
  price_change: 'Giá / Khuyến mãi',
  po_followup: 'Nhắc PO / Giao hàng',
  recurring_sla: 'Lịch định kỳ',
  other: 'Sự vụ khác',
};

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Đang mở',
  waiting_supplier: 'Chờ NCC',
  waiting_store: 'Chờ cửa hàng',
  resolved: 'Đã đóng',
};

export const DEFAULT_ZALO_SNIPPETS: string[] = [
  'Chào anh/chị, hiện mã này tại cửa hàng đang đứng số khá chậm, nhờ bên mình hỗ trợ phương án thu hồi hoặc đổi hàng giúp em nhé.',
  'Chào anh/chị, cửa hàng báo có lô hàng cận date cần xử lý đổi trả về DC02/đổi trực tiếp, em gửi danh sách để bên mình kiểm tra hỗ trợ giúp em ạ.',
  'Chào anh/chị, em vừa gửi PO đặt hàng mới, nhờ anh/chị xác nhận lịch giao hàng giúp em để em báo cửa hàng chuẩn bị nhận nhé.',
];

const VALID_CATEGORIES = new Set<IssueCategory>([
  'expiry_return',
  'slow_moving',
  'short_delivery',
  'price_change',
  'po_followup',
  'recurring_sla',
  'other',
]);

const VALID_STATUSES = new Set<IssueStatus>([
  'open',
  'waiting_supplier',
  'waiting_store',
  'resolved',
]);

export function normalizeTextForMatch(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchSupplierByChatTitle(
  suppliers: SupplierItem[],
  chatTitle: string
): SupplierItem | null {
  const normChat = normalizeTextForMatch(chatTitle);
  if (!normChat) return null;

  for (const s of suppliers) {
    const candidates = [s.name, s.vendorCode, ...(s.aliases || [])]
      .map(normalizeTextForMatch)
      .filter((c) => c.length >= 2);
    if (candidates.some((c) => normChat === c || normChat.includes(c) || c.includes(normChat))) {
      return s;
    }
  }
  return null;
}

export function computeNextRecurrenceDate(
  dueAt: string | null | undefined,
  recurrence: ProcurementIssueItem['recurrence']
): string | null {
  if (!recurrence || recurrence === 'none') return null;
  const base = dueAt ? new Date(dueAt) : new Date();
  if (Number.isNaN(base.getTime())) return null;
  const next = new Date(base.getTime());
  if (recurrence === 'weekly') {
    next.setDate(next.getDate() + 7);
  } else if (recurrence === 'monthly') {
    next.setMonth(next.getMonth() + 1);
  }
  return next.toISOString();
}

export interface SidekickSnapshotPayload {
  updatedAt: string;
  suppliers: Array<{
    id: string;
    vendorCode: string;
    name: string;
    aliases: string[];
    contactName?: string;
    phone?: string;
    zaloUrl?: string;
    cutOffTime?: string;
    leadTimeDays?: number | null;
    moqRule?: string;
    expiryReturnRule?: string;
    quickSnippets: string[];
  }>;
  openIssues: Array<{
    id: string;
    title: string;
    category: IssueCategory;
    supplierId?: string;
    storeCodes: string[];
    status: IssueStatus;
    priority: 'high' | 'normal';
    dueAt?: string | null;
    zaloChatLabel?: string;
  }>;
}

/**
 * Build a strictly sanitized metadata snapshot for the local Zalo Web Sidekick extension.
 * NEVER includes accounts, passwords, API keys, or note contents.
 */
export function buildSidekickSnapshot(
  suppliers: SupplierItem[],
  issues: ProcurementIssueItem[]
): SidekickSnapshotPayload {
  return {
    updatedAt: new Date().toISOString(),
    suppliers: suppliers.map((s) => ({
      id: s.id,
      vendorCode: s.vendorCode,
      name: s.name,
      aliases: Array.isArray(s.aliases) ? s.aliases.slice(0, 10) : [],
      contactName: s.contactName || undefined,
      phone: s.phone || undefined,
      zaloUrl: s.zaloUrl || undefined,
      cutOffTime: s.cutOffTime || undefined,
      leadTimeDays: s.leadTimeDays ?? null,
      moqRule: s.moqRule || undefined,
      expiryReturnRule: s.expiryReturnRule || undefined,
      quickSnippets: Array.isArray(s.quickSnippets) ? s.quickSnippets.filter(Boolean).slice(0, 5) : [],
    })),
    openIssues: issues
      .filter((i) => i.status !== 'resolved')
      .slice(0, 200)
      .map((i) => ({
        id: i.id,
        title: i.title,
        category: i.category,
        supplierId: i.supplierId,
        storeCodes: Array.isArray(i.storeCodes) ? i.storeCodes.slice(0, 15) : [],
        status: i.status,
        priority: i.priority,
        dueAt: i.dueAt ?? null,
        zaloChatLabel: i.zaloChatLabel,
      })),
  };
}

export interface IncomingSidekickIssue {
  externalId?: string;
  title?: string;
  category?: string;
  supplierId?: string;
  storeCodes?: string[];
  priority?: string;
  dueAt?: string | null;
  sourceSnippet?: string;
  zaloChatLabel?: string;
}

export function sanitizeIncomingSidekickIssue(
  raw: IncomingSidekickIssue
): Omit<ProcurementIssueItem, 'id' | 'createdAt' | 'updatedAt'> | null {
  const title = String(raw?.title || '').trim().slice(0, 180);
  if (!title) return null;
  const category: IssueCategory = VALID_CATEGORIES.has(raw.category as IssueCategory)
    ? (raw.category as IssueCategory)
    : 'other';
  const priority: 'high' | 'normal' = raw.priority === 'high' ? 'high' : 'normal';
  const storeCodes = Array.isArray(raw.storeCodes)
    ? raw.storeCodes
        .map((c) => String(c || '').trim().toUpperCase())
        .filter((c) => /^[A-Z0-9_-]{2,12}$/.test(c))
        .slice(0, 15)
    : [];
  const dueAt =
    raw.dueAt && !Number.isNaN(new Date(raw.dueAt).getTime())
      ? new Date(raw.dueAt).toISOString()
      : null;

  return {
    externalId: raw.externalId ? String(raw.externalId).trim().slice(0, 80) : undefined,
    title,
    category,
    supplierId: raw.supplierId ? String(raw.supplierId).trim().slice(0, 80) : undefined,
    storeCodes,
    status: 'open',
    priority,
    dueAt,
    recurrence: 'none',
    sourceSnippet: raw.sourceSnippet ? String(raw.sourceSnippet).trim().slice(0, 500) : undefined,
    zaloChatLabel: raw.zaloChatLabel ? String(raw.zaloChatLabel).trim().slice(0, 120) : undefined,
    reminderFiredAt: null,
    resolvedAt: null,
  };
}

class ProcurementService {
  private bridgeInitialized = false;

  // ==================== SUPPLIERS ====================
  async getSuppliers(): Promise<SupplierItem[]> {
    const items = await idbGetAll<SupplierItem>(STORES.SUPPLIERS);
    return items.sort((a, b) => {
      if (Boolean(a.favorite) !== Boolean(b.favorite)) return a.favorite ? -1 : 1;
      return a.name.localeCompare(b.name, 'vi');
    });
  }

  async saveSupplier(
    data: Partial<SupplierItem> & { id?: string; name: string }
  ): Promise<SupplierItem> {
    const now = new Date().toISOString();
    const existing = data.id ? await idbGetById<SupplierItem>(STORES.SUPPLIERS, data.id) : null;
    const aliases = Array.isArray(data.aliases)
      ? data.aliases.map((a) => a.trim()).filter(Boolean)
      : existing?.aliases || [];
    const quickSnippets = Array.isArray(data.quickSnippets)
      ? data.quickSnippets.map((s) => s.trim()).filter(Boolean)
      : existing?.quickSnippets || [];

    const item: SupplierItem = {
      id: existing?.id || data.id || generateId('sup'),
      vendorCode: (data.vendorCode ?? existing?.vendorCode ?? '').trim(),
      name: data.name.trim(),
      aliases,
      contactName: (data.contactName ?? existing?.contactName ?? '').trim() || undefined,
      phone: (data.phone ?? existing?.phone ?? '').trim() || undefined,
      zaloUrl: sanitizeUrl((data.zaloUrl ?? existing?.zaloUrl ?? '').trim()) || undefined,
      cutOffTime: (data.cutOffTime ?? existing?.cutOffTime ?? '').trim() || undefined,
      leadTimeDays:
        data.leadTimeDays !== undefined
          ? data.leadTimeDays
          : (existing?.leadTimeDays ?? null),
      moqRule: (data.moqRule ?? existing?.moqRule ?? '').trim() || undefined,
      expiryReturnRule: (data.expiryReturnRule ?? existing?.expiryReturnRule ?? '').trim() || undefined,
      quickSnippets,
      note: (data.note ?? existing?.note ?? '').trim() || undefined,
      favorite: data.favorite !== undefined ? Boolean(data.favorite) : Boolean(existing?.favorite),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await idbPut<SupplierItem>(STORES.SUPPLIERS, item);
    autoBackupManager.scheduleSync();
    void this.publishSidekickSnapshot();
    return item;
  }

  async deleteSupplier(id: string): Promise<void> {
    await idbDelete(STORES.SUPPLIERS, id);
    autoBackupManager.scheduleSync();
    void this.publishSidekickSnapshot();
  }

  // ==================== ISSUES ====================
  async getIssues(): Promise<ProcurementIssueItem[]> {
    const items = await idbGetAll<ProcurementIssueItem>(STORES.ISSUES);
    return items.sort((a, b) => {
      const aResolved = a.status === 'resolved' ? 1 : 0;
      const bResolved = b.status === 'resolved' ? 1 : 0;
      if (aResolved !== bResolved) return aResolved - bResolved;
      if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
      if (a.dueAt && b.dueAt) return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      if (a.dueAt) return -1;
      if (b.dueAt) return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  async saveIssue(
    data: Partial<ProcurementIssueItem> & { id?: string; title?: string }
  ): Promise<ProcurementIssueItem> {
    const now = new Date().toISOString();
    const existing = data.id ? await idbGetById<ProcurementIssueItem>(STORES.ISSUES, data.id) : null;
    const status: IssueStatus = VALID_STATUSES.has(data.status as IssueStatus)
      ? (data.status as IssueStatus)
      : existing?.status || 'open';
    const category: IssueCategory = VALID_CATEGORIES.has(data.category as IssueCategory)
      ? (data.category as IssueCategory)
      : existing?.category || 'other';

    // If marking a recurring SLA resolved, automatically roll dueAt to the next cycle and keep open
    let finalStatus: IssueStatus = status;
    let finalDueAt = data.dueAt !== undefined ? data.dueAt : (existing?.dueAt ?? null);
    let finalResolvedAt =
      status === 'resolved' ? (existing?.resolvedAt || now) : null;
    let reminderFiredAt =
      data.reminderFiredAt !== undefined ? data.reminderFiredAt : (existing?.reminderFiredAt ?? null);

    const recurrence = data.recurrence ?? existing?.recurrence ?? 'none';
    if (status === 'resolved' && recurrence !== 'none') {
      const nextDue = computeNextRecurrenceDate(finalDueAt, recurrence);
      if (nextDue) {
        finalStatus = 'open';
        finalDueAt = nextDue;
        finalResolvedAt = null;
        reminderFiredAt = null;
      }
    } else if (data.dueAt !== undefined && data.dueAt !== existing?.dueAt) {
      reminderFiredAt = null;
    }

    const item: ProcurementIssueItem = {
      id: existing?.id || data.id || generateId('iss'),
      externalId: data.externalId ?? existing?.externalId,
      title: (data.title ?? existing?.title ?? 'Sự vụ mới').trim(),
      category,
      supplierId:
        data.supplierId !== undefined ? (data.supplierId || undefined) : existing?.supplierId,
      storeCodes: Array.isArray(data.storeCodes)
        ? data.storeCodes.map((s) => s.trim().toUpperCase()).filter(Boolean)
        : existing?.storeCodes || [],
      status: finalStatus,
      priority: data.priority ?? existing?.priority ?? 'normal',
      dueAt: finalDueAt,
      recurrence,
      sourceSnippet:
        data.sourceSnippet !== undefined
          ? (data.sourceSnippet.trim().slice(0, 500) || undefined)
          : existing?.sourceSnippet,
      zaloChatLabel:
        data.zaloChatLabel !== undefined
          ? (data.zaloChatLabel.trim().slice(0, 120) || undefined)
          : existing?.zaloChatLabel,
      reminderFiredAt,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      resolvedAt: finalResolvedAt,
    };

    await idbPut<ProcurementIssueItem>(STORES.ISSUES, item);
    autoBackupManager.scheduleSync();
    void this.publishSidekickSnapshot();
    return item;
  }

  async deleteIssue(id: string): Promise<void> {
    await idbDelete(STORES.ISSUES, id);
    autoBackupManager.scheduleSync();
    void this.publishSidekickSnapshot();
  }

  async importPendingSidekickIssues(rawList: IncomingSidekickIssue[]): Promise<number> {
    if (!Array.isArray(rawList) || rawList.length === 0) return 0;
    const existing = await idbGetAll<ProcurementIssueItem>(STORES.ISSUES);
    const existingExternalIds = new Set(existing.map((i) => i.externalId).filter(Boolean));
    let imported = 0;

    for (const raw of rawList.slice(0, 50)) {
      const clean = sanitizeIncomingSidekickIssue(raw);
      if (!clean) continue;
      if (clean.externalId && existingExternalIds.has(clean.externalId)) continue;
      await this.saveIssue(clean);
      if (clean.externalId) existingExternalIds.add(clean.externalId);
      imported += 1;
    }

    if (imported > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
    }
    return imported;
  }

  // ==================== ZALO SIDEKICK EXTENSION BRIDGE ====================
  async publishSidekickSnapshot(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const [suppliers, issues] = await Promise.all([
        this.getSuppliers(),
        this.getIssues(),
      ]);
      const snapshot = buildSidekickSnapshot(suppliers, issues);
      window.postMessage(
        { source: 'fm-workspace-app', type: 'FM_SIDEKICK_SNAPSHOT', payload: snapshot },
        window.location.origin
      );
    } catch (_) {}
  }

  initSidekickBridge(): void {
    if (this.bridgeInitialized || typeof window === 'undefined') return;
    this.bridgeInitialized = true;

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.source !== 'fm-sidekick-extension') return;

      if (data.type === 'FM_SIDEKICK_REQUEST_SNAPSHOT') {
        void this.publishSidekickSnapshot();
      } else if (data.type === 'FM_SIDEKICK_IMPORT_ISSUES' && Array.isArray(data.payload)) {
        void this.importPendingSidekickIssues(data.payload).then((count) => {
          window.postMessage(
            { source: 'fm-workspace-app', type: 'FM_SIDEKICK_IMPORT_ACK', count },
            window.location.origin
          );
        });
      }
    });

    window.addEventListener('fm:workspace-refresh', () => {
      void this.publishSidekickSnapshot();
    });

    // Push initial snapshot after startup so extension cache stays warm
    setTimeout(() => {
      void this.publishSidekickSnapshot();
    }, 600);
  }
}

export const procurementService = new ProcurementService();
