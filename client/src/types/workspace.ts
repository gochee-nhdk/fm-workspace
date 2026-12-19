
export interface LinkItem {
  id: string;
  stt?: number | null;
  hangMuc: string;
  link: string;
  note?: string;
  category?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountItem {
  id: string;
  stt?: number | null;
  software: string;
  username: string;
  password?: string;
  link?: string;
  note?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoreItem {
  id: string;
  stt?: number | null;
  storeCode: string;
  address: string;
  googleMaps?: string;
  type?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierItem {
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
  quickSnippets?: string[];
  note?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type IssueCategory =
  | 'expiry_return'
  | 'slow_moving'
  | 'short_delivery'
  | 'price_change'
  | 'po_followup'
  | 'recurring_sla'
  | 'other';

export type IssueStatus = 'open' | 'waiting_supplier' | 'waiting_store' | 'resolved';

export interface ProcurementIssueItem {
  id: string;
  externalId?: string;
  title: string;
  category: IssueCategory;
  supplierId?: string;
  storeCodes: string[];
  status: IssueStatus;
  priority: 'high' | 'normal';
  dueAt?: string | null;
  recurrence?: 'none' | 'weekly' | 'monthly';
  sourceSnippet?: string;
  zaloChatLabel?: string;
  reminderFiredAt?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
}

export interface ActivityLogItem {
  id: string;
  timestamp: string;
  action: 'create' | 'update' | 'delete' | 'import' | 'export';
  dataset: 'LINK' | 'ACCOUNT' | 'STORE' | 'SUPPLIER' | 'ISSUE' | 'ALL';
  recordId: string;
  details: string; // Strictly NO credentials/passwords here!
}

export type DuplicateStrategy = 'skip' | 'update' | 'duplicate';

export type ExcelTargetDataset = 'LINK' | 'ACCOUNT' | 'STORE' | 'NOTE' | 'TODO' | 'IGNORE';

export interface SheetPreview {
  sheetName: string;
  targetDataset: ExcelTargetDataset;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  rows: any[];
  errors: string[];
}

export interface ImportPreviewResult {
  fileName: string;
  fileSize: number;
  sheets: SheetPreview[];
}

export interface WorkspaceSummary {
  totalLinks: number;
  totalAccounts: number;
  totalStores: number;
  totalNotes?: number;
  totalTodos?: number;
  favoriteLinks: LinkItem[];
  recentStores: StoreItem[];
  recentActivities: ActivityLogItem[];
}

export type QuickNoteColor = 'amber' | 'blue' | 'emerald' | 'purple' | 'rose';

export interface TaskReminder {
  id: string; // unique task identifier (e.g. task-0, or hash)
  taskText: string;
  reminderAt: string; // ISO datetime string
  reminderCompleted?: boolean;
}

export type EmailProviderType = 'gmail' | 'outlook' | 'mailto';

export interface NoteImageAttachment {
  id: string;
  url: string; // Base64 data URL
  name?: string;
  size?: number; // Size in bytes
  createdAt: string;
}

export interface QuickNoteItem {
  id: string;
  title: string;
  content: string;
  checklistContent?: string;
  noteType?: 'note' | 'checklist';
  pinned?: boolean;
  color?: QuickNoteColor;
  tags?: string[];
  images?: NoteImageAttachment[];
  reminderAt?: string | null;
  reminderEmail?: string | null;
  reminderNotifyDesktop?: boolean;
  reminderNotifyEmail?: boolean;
  reminderCompleted?: boolean;
  taskReminders?: TaskReminder[];
  emailProvider?: EmailProviderType;
  isLocked?: boolean;
  password?: string;
  createdAt: string;
  updatedAt: string;
}


// ==================== BACKUP SYSTEM (.fmbackup) ====================

export const FM_BACKUP_APP_NAME = 'FM_WORKSPACE' as const;
export const FM_BACKUP_VERSION = '1.1' as const;

/** Serialized representation of a binary attachment (Blob → base64) */
export interface SerializedAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataBase64: string; // Blob converted to base64
  hash?: string;      // SHA-256 content checksum for deduplication (BUG-012)
  createdAt: string;
}

/** Backup file payload (all user data) */
export interface FMBackupPayload {
  links: LinkItem[];
  accounts: AccountItem[];
  stores: StoreItem[];
  suppliers?: SupplierItem[];
  issues?: ProcurementIssueItem[];
  notes: QuickNoteItem[]; // images[] stay as base64 data URLs
  attachments: SerializedAttachment[];
  activities: ActivityLogItem[];
  poOrders?: unknown[];     // legacy v1.1 backward compatibility
  poFolders?: unknown[];   // legacy v1.1 backward compatibility
  settings: {
    theme: string;
  };
}

/** Top-level .fmbackup file structure */
export interface FMBackupFile {
  header: {
    version: typeof FM_BACKUP_VERSION | '1.0';
    appName: typeof FM_BACKUP_APP_NAME;
    exportedAt: string; // ISO timestamp
    checksum: string;   // SHA-256 hex of serialized payload string
    encrypted: boolean;
    totalItems: {
      links: number;
      accounts: number;
      stores: number;
      suppliers?: number;
      issues?: number;
      notes: number;
      todos?: number;
      attachments: number;
      poOrders?: number;
      poFolders?: number;
    };
  };
  payload: string; // JSON string of FMBackupPayload
}

/** Options for export */
export interface BackupExportOptions {
  includeActivities?: boolean;       // default: true
  includeAccountPasswords?: boolean; // default: true (requires passphrase when true)
  passphrase?: string;               // Required when includeAccountPasswords is true; optional otherwise
}

/** Options for import */
export interface BackupImportOptions {
  conflictStrategy: 'skip' | 'overwrite' | 'merge';
  restoreSettings?: boolean;   // default: false (safer)
  passphrase?: string;         // Required if backup was encrypted
}

/** Result summary of an import operation */
export interface BackupImportResult {
  success: boolean;
  links: number;
  accounts: number;
  stores: number;
  suppliers?: number;
  issues?: number;
  notes: number;
  todos: number;
  attachments: number;
  poOrders?: number;
  poFolders?: number;
  skipped: number;
  errors: string[];
}
