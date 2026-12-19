import { sealSecret, unsealSecret } from './localSecretVault';
import {
  idbGetAll,
  idbGetById,
  idbPut,
  idbBulkPut,
  idbDelete,
  idbClearAll,
  getActiveUserId,
  STORES,
} from './storage/indexedDb';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  ActivityLogItem,
  WorkspaceSummary,
} from '@/types/workspace';
import { initialLinks, initialAccounts, initialStores } from '@/data/seedData';
import { autoBackupManager, registerWorkspaceSummaryProvider } from './autoBackupManager';
import { noteService } from './noteService';
import { useNoteStore } from '@/stores/note-store';

const generateId = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

const SEEDED_KEY_PREFIX = 'fm_workspace_seeded';
const getSeededKey = (): string => {
  const uid = getActiveUserId();
  return uid ? `${SEEDED_KEY_PREFIX}_${uid}` : SEEDED_KEY_PREFIX;
};
const isCloudWorkspacePendingInit = (): boolean => {
  const uid = getActiveUserId();
  if (!uid || typeof localStorage === 'undefined') return false;
  return localStorage.getItem(`fm_workspace_initialized_${uid}`) !== 'true';
};

class DataService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        // Wait for cloud auto-restore check to complete before inserting sample seed data
        if (isCloudWorkspacePendingInit()) {
          return;
        }

        const seededKey = getSeededKey();
        const isSeeded = typeof localStorage !== 'undefined' ? localStorage.getItem(seededKey) : null;
        if (isSeeded === 'true') {
          this.initialized = true;
          return;
        }

        const [existingLinks, existingAccounts, existingStores] = await Promise.all([
          idbGetAll<LinkItem>(STORES.LINKS),
          idbGetAll<AccountItem>(STORES.ACCOUNTS),
          idbGetAll<StoreItem>(STORES.STORES),
        ]);

        // Only seed on the VERY FIRST EVER installation if user hasn't explicitly cleared
        if (!isSeeded && existingLinks.length === 0 && existingAccounts.length === 0 && existingStores.length === 0) {
          await Promise.all([
            initialLinks.length > 0 ? idbBulkPut(STORES.LINKS, initialLinks) : Promise.resolve(),
            initialAccounts.length > 0 ? idbBulkPut(STORES.ACCOUNTS, initialAccounts) : Promise.resolve(),
            initialStores.length > 0 ? idbBulkPut(STORES.STORES, initialStores) : Promise.resolve(),
          ]);
        }
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(seededKey, 'true');
        }

        this.initialized = true;
      } catch (err) {
        console.error('Failed to initialize local workspace storage:', err);
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  // ==================== ACTIVITY LOG ====================
  // Note: NEVER pass password into details or log records!
  private activityWritesSincePrune = 0;

  private async pruneOldActivities(maxEntries = 400): Promise<void> {
    try {
      const items = await idbGetAll<ActivityLogItem>(STORES.ACTIVITIES);
      if (items.length <= maxEntries) return;
      const sorted = items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      const stale = sorted.slice(maxEntries);
      await Promise.all(stale.map((item) => idbDelete(STORES.ACTIVITIES, item.id).catch(() => {})));
    } catch (_) {}
  }

  async logActivity(
    action: ActivityLogItem['action'],
    dataset: ActivityLogItem['dataset'],
    recordId: string,
    details: string
  ): Promise<void> {
    try {
      const activity: ActivityLogItem = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        action,
        dataset,
        recordId,
        details,
      };
      await idbPut(STORES.ACTIVITIES, activity);
      this.activityWritesSincePrune += 1;
      if (this.activityWritesSincePrune === 1 || this.activityWritesSincePrune >= 25) {
        this.activityWritesSincePrune = 2;
        void this.pruneOldActivities();
      }
      // Auto-sync workspace to server dual-storage
      autoBackupManager.scheduleSync();
    } catch (err) {
      console.warn('Failed to log workspace activity:', err);
    }
  }

  async getActivities(limit = 30): Promise<ActivityLogItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<ActivityLogItem>(STORES.ACTIVITIES);
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  // ==================== LINKS ====================
  async getLinks(): Promise<LinkItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<LinkItem>(STORES.LINKS);
    return items.sort((a, b) => {
      if (a.favorite && !b.favorite) return -1;
      if (!a.favorite && b.favorite) return 1;
      return (a.stt ?? 999999) - (b.stt ?? 999999);
    });
  }

  async createLink(data: Omit<LinkItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<LinkItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const newLink: LinkItem = {
      ...data,
      id: generateId(),
      favorite: !!data.favorite,
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.LINKS, newLink);
    void this.logActivity('create', 'LINK', newLink.id, `Đã thêm liên kết: ${newLink.hangMuc}`);
    return newLink;
  }

  async updateLink(id: string, data: Partial<Omit<LinkItem, 'id' | 'createdAt'>>): Promise<LinkItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<LinkItem>(STORES.LINKS, id);
    if (!existing) throw new Error('Liên kết không tồn tại');

    const updated: LinkItem = {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.LINKS, updated);
    void this.logActivity('update', 'LINK', updated.id, `Đã cập nhật liên kết: ${updated.hangMuc}`);
    return updated;
  }

  async toggleFavoriteLink(id: string): Promise<LinkItem> {
    const existing = await idbGetById<LinkItem>(STORES.LINKS, id);
    if (!existing) throw new Error('Liên kết không tồn tại');
    return this.updateLink(id, { favorite: !existing.favorite });
  }

  async deleteLink(id: string): Promise<void> {
    await this.ensureInitialized();
    const existing = await idbGetById<LinkItem>(STORES.LINKS, id);
    await idbDelete(STORES.LINKS, id);
    if (existing) {
      void this.logActivity('delete', 'LINK', id, `Đã xóa liên kết: ${existing.hangMuc}`);
    }
  }

  async reorderLinks(items: LinkItem[]): Promise<void> {
    await this.ensureInitialized();
    const updated = items.map((item, index) => ({
      ...item,
      stt: index + 1,
      updatedAt: new Date().toISOString(),
    }));
    await idbBulkPut(STORES.LINKS, updated);
    autoBackupManager.scheduleSync();
  }

  // ==================== ACCOUNTS ====================
  async getAccounts(): Promise<AccountItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const decrypted = await Promise.all(
      items.map(async (item) => {
        let plainPassword = '';
        if (item.password) {
          try {
            plainPassword = await unsealSecret(item.password);
          } catch {
            plainPassword = '';
          }
        }
        return {
          ...item,
          password: plainPassword,
        };
      })
    );
    return decrypted.sort((a, b) => (a.stt ?? 999999) - (b.stt ?? 999999));
  }

  async reorderAccounts(items: AccountItem[]): Promise<void> {
    await this.ensureInitialized();
    const existingRecords = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingById = new Map(existingRecords.map((acc) => [acc.id, acc]));
    const now = new Date().toISOString();
    const updated = await Promise.all(
      items.map(async (item, index) => {
        const existing = existingById.get(item.id);
        // Preserve existing sealed ciphertext whenever UI state has empty password (e.g., locked vault / transient unseal failure)
        const sealedPassword = item.password
          ? await sealSecret(item.password)
          : (existing?.password ?? '');
        return {
          ...existing,
          ...item,
          password: sealedPassword,
          stt: index + 1,
          updatedAt: now,
        };
      })
    );
    await idbBulkPut(STORES.ACCOUNTS, updated);
    autoBackupManager.scheduleSync();
  }

  async createAccount(data: Omit<AccountItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<AccountItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const plainPassword = data.password ?? '';
    const storedAccount: AccountItem = {
      ...data,
      password: plainPassword ? await sealSecret(plainPassword) : '',
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.ACCOUNTS, storedAccount);
    // Security: DO NOT log password in activity details!
    void this.logActivity('create', 'ACCOUNT', storedAccount.id, `Đã thêm tài khoản: ${storedAccount.software} (${storedAccount.username})`);
    return { ...storedAccount, password: plainPassword };
  }

  async updateAccount(id: string, data: Partial<Omit<AccountItem, 'id' | 'createdAt'>>): Promise<AccountItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<AccountItem>(STORES.ACCOUNTS, id);
    if (!existing) throw new Error('Tài khoản không tồn tại');

    const passwordProvided = data.password !== undefined;
    const nextStoredPassword = passwordProvided
      ? (data.password ? await sealSecret(data.password) : '')
      : (existing.password ?? '');
    const nextPlainPassword = passwordProvided
      ? (data.password ?? '')
      : (existing.password ? await unsealSecret(existing.password).catch(() => '') : '');
    const updated: AccountItem = {
      ...existing,
      ...data,
      password: nextStoredPassword,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.ACCOUNTS, updated);
    // Security: DO NOT log password in activity details!
    void this.logActivity('update', 'ACCOUNT', updated.id, `Đã cập nhật tài khoản: ${updated.software} (${updated.username})`);
    return { ...updated, password: nextPlainPassword };
  }

  async toggleFavoriteAccount(id: string): Promise<AccountItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<AccountItem>(STORES.ACCOUNTS, id);
    if (!existing) throw new Error('Tài khoản không tồn tại');
    return this.updateAccount(id, { favorite: !existing.favorite });
  }

  async deleteAccount(id: string): Promise<void> {
    await this.ensureInitialized();
    const existing = await idbGetById<AccountItem>(STORES.ACCOUNTS, id);
    await idbDelete(STORES.ACCOUNTS, id);
    if (existing) {
      void this.logActivity('delete', 'ACCOUNT', id, `Đã xóa tài khoản: ${existing.software} (${existing.username})`);
    }
  }

  // ==================== STORES ====================
  async getStores(): Promise<StoreItem[]> {
    await this.ensureInitialized();
    const items = await idbGetAll<StoreItem>(STORES.STORES);
    return items.sort((a, b) => {
      if (a.stt != null && b.stt != null) return a.stt - b.stt;
      if (a.stt != null) return -1;
      if (b.stt != null) return 1;
      return a.storeCode.localeCompare(b.storeCode);
    });
  }

  async reorderStores(items: StoreItem[]): Promise<void> {
    await this.ensureInitialized();
    const updated = items.map((item, index) => ({
      ...item,
      stt: index + 1,
      updatedAt: new Date().toISOString(),
    }));
    await idbBulkPut(STORES.STORES, updated);
    autoBackupManager.scheduleSync();
  }

  async createStore(data: Omit<StoreItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<StoreItem> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const newStore: StoreItem = {
      ...data,
      id: generateId(),
      createdAt: now,
      updatedAt: now,
    };
    await idbPut(STORES.STORES, newStore);
    void this.logActivity('create', 'STORE', newStore.id, `Đã thêm cửa hàng: ${newStore.storeCode}`);
    return newStore;
  }

  async updateStore(id: string, data: Partial<Omit<StoreItem, 'id' | 'createdAt'>>): Promise<StoreItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<StoreItem>(STORES.STORES, id);
    if (!existing) throw new Error('Cửa hàng không tồn tại');

    const updated: StoreItem = {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(STORES.STORES, updated);
    void this.logActivity('update', 'STORE', updated.id, `Đã cập nhật cửa hàng: ${updated.storeCode}`);
    return updated;
  }

  async toggleFavoriteStore(id: string): Promise<StoreItem> {
    await this.ensureInitialized();
    const existing = await idbGetById<StoreItem>(STORES.STORES, id);
    if (!existing) throw new Error('Cửa hàng không tồn tại');
    return this.updateStore(id, { favorite: !existing.favorite });
  }

  async deleteStore(id: string): Promise<void> {
    await this.ensureInitialized();
    const existing = await idbGetById<StoreItem>(STORES.STORES, id);
    await idbDelete(STORES.STORES, id);
    if (existing) {
      void this.logActivity('delete', 'STORE', id, `Đã xóa cửa hàng: ${existing.storeCode}`);
    }
  }

  // ==================== WORKSPACE SUMMARY ====================
  async getWorkspaceSummary(): Promise<WorkspaceSummary> {
    await this.ensureInitialized();
    const [links, accounts, stores, activities, allNotes] = await Promise.all([
      this.getLinks(),
      this.getAccounts(),
      this.getStores(),
      this.getActivities(10),
      noteService.getAllNotes().catch(() => []),
    ]);

    const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
    const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

    return {
      totalLinks: links.length,
      totalAccounts: accounts.length,
      totalStores: stores.length,
      totalNotes: textNotes.length,
      totalTodos: todoNotes.length,
      favoriteLinks: links.filter((l) => l.favorite),
      recentStores: stores.slice(0, 5),
      recentActivities: activities,
    };
  }

  // ==================== SYSTEM ACTIONS ====================
  async clearAllData(): Promise<void> {
    // IMPORTANT: Log BEFORE clearing — after clear, the activity store is also wiped!
    void this.logActivity('delete', 'ALL', 'all', 'Đã xóa toàn bộ dữ liệu workspace');
    await idbClearAll();
    // Law 91/2025/QH15 Right to Erasure: also purge secondary IndexedDB stores (OCR text cache & auto-snapshots)
    if (typeof indexedDB !== 'undefined') {
      const purgeSecondaryDb = (name: string) =>
        new Promise<void>((resolve) => {
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch {
            resolve();
          }
        });
      await Promise.all([
        purgeSecondaryDb('fm_live_text_cache'),
        purgeSecondaryDb('FM_AUTO_SNAPSHOTS_DB'),
        purgeSecondaryDb('FM_LOCAL_BACKUP_HANDLE_DB'),
      ]);
    }
    // Clear note cache as well to prevent resurrection
    noteService.clearCache();
    // Mark as seeded so returning to workspace remains 100% clean (does NOT re-seed sample data)
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getSeededKey(), 'true');
    }
    this.initialized = true;
    try {
      await useNoteStore.getState().loadNotes();
    } catch (_) {}
  }

  /** Explicitly restores default sample data (Factory Reset) */
  async restoreSeedData(): Promise<void> {
    await idbClearAll();
    noteService.clearCache();
    if (initialLinks.length > 0) await idbBulkPut(STORES.LINKS, initialLinks);
    if (initialAccounts.length > 0) await idbBulkPut(STORES.ACCOUNTS, initialAccounts);
    if (initialStores.length > 0) await idbBulkPut(STORES.STORES, initialStores);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getSeededKey(), 'true');
    }
    this.initialized = true;
    try {
      await useNoteStore.getState().loadNotes();
    } catch (_) {}
    void this.logActivity('create', 'ALL', 'seed-restore', 'Đã khôi phục dữ liệu mẫu ban đầu');
  }

  /** Synchronously invalidate initialized state without triggering seeding yet */
  invalidateInitialized(): void {
    this.initialized = false;
    this.initPromise = null;
  }

  /** Re-initialize database check */
  async resetInitialized(): Promise<void> {
    this.initialized = false;
    this.initPromise = null;
    await this.ensureInitialized();
  }
}

export const dataService = new DataService();

registerWorkspaceSummaryProvider(() => dataService.getWorkspaceSummary());
