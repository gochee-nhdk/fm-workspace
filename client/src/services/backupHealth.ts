const LAST_BACKUP_KEY = 'fm_last_backup_at';
export const BACKUP_OVERDUE_DAYS = 7;
export const BACKUP_RECORDED_EVENT = 'fm:backup-recorded';

export function recordBackupTimestamp(timestampMs: number = Date.now()): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_BACKUP_KEY, String(timestampMs));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BACKUP_RECORDED_EVENT, { detail: { timestampMs } }));
    }
  } catch {
    // Ignore storage errors in restricted browser modes
  }
}

export function getLastBackupTimestamp(): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_BACKUP_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export interface BackupHealthStatus {
  lastBackupAt: number | null;
  daysSinceBackup: number | null;
  isOverdue: boolean;
  label: string;
}

export function getBackupHealthStatus(hasWorkspaceData: boolean): BackupHealthStatus {
  const lastBackupAt = getLastBackupTimestamp();
  if (!hasWorkspaceData) {
    return {
      lastBackupAt,
      daysSinceBackup: null,
      isOverdue: false,
      label: 'Chưa có dữ liệu cần sao lưu',
    };
  }
  if (!lastBackupAt) {
    return {
      lastBackupAt: null,
      daysSinceBackup: null,
      isOverdue: true,
      label: 'Chưa từng xuất bản sao lưu (.fmbackup)',
    };
  }
  const daysSinceBackup = Math.floor((Date.now() - lastBackupAt) / (1000 * 60 * 60 * 24));
  const isOverdue = daysSinceBackup >= BACKUP_OVERDUE_DAYS;
  return {
    lastBackupAt,
    daysSinceBackup,
    isOverdue,
    label:
      daysSinceBackup === 0
        ? 'Đã sao lưu hôm nay'
        : isOverdue
          ? `Đã ${daysSinceBackup} ngày chưa sao lưu`
          : `Sao lưu cách đây ${daysSinceBackup} ngày`,
  };
}
