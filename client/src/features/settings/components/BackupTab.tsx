import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  SFInternaldrive,
  SFTrash,
  SFArrowDownDocument,
  SFCheckmarkCircleFill,
  SFArrowClockwise,
  SFTablecells,
  SFShieldFill,
  SFArrowUpDocument,
  SFEye,
  SFEyeSlash,
  SFLock,
} from '@/components/ui/AppleIcon';
import { Button } from '@/components/ui/button';
import { dataService } from '@/services/dataService';
import { backupService } from '@/services/backupService';
import { persistentStorage, type StorageStatus } from '@/services/storage/persistentStorage';
import {
  disconnectLocalBackupFolder,
  getLocalFolderStatus,
  pickLocalBackupFolder,
  syncPayloadToLocalFolder,
  type LocalFolderBackupStatus,
} from '@/services/localFolderBackup';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { CloseButton } from '@/components/ui/close-button';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import { useNoteStore } from '@/stores/note-store';
import { formatBytes } from '@/lib/utils';
import toast from 'react-hot-toast';
import type { BackupImportOptions, BackupImportResult, FMBackupFile } from '@/types/workspace';

export interface WorkspaceCounts {
  links: number;
  accounts: number;
  stores: number;
  notes: number;
  todos: number;
  activities: number;
}

interface BackupTabProps {
  counts: WorkspaceCounts;
  storageBytes: number;
  onRefreshStats: () => Promise<void>;
  onRefreshSyncStatus: () => Promise<void>;
}

export const BackupTab: React.FC<BackupTabProps> = React.memo(
  ({ counts, storageBytes, onRefreshStats, onRefreshSyncStatus }) => {
    const [isRepairing, setIsRepairing] = useState(false);
    const [confirmResetOpen, setConfirmResetOpen] = useState(false);
    const [confirmSeedRestoreOpen, setConfirmSeedRestoreOpen] = useState(false);
    const [maskPasswordInExport, setMaskPasswordInExport] = useState(true);

    const [isExportingBackup, setIsExportingBackup] = useState(false);
    const [isImportingBackup, setIsImportingBackup] = useState(false);
    const [importProgress, setImportProgress] = useState('');
    const [importResult, setImportResult] = useState<BackupImportResult | null>(null);
    const [importConflictStrategy, setImportConflictStrategy] =
      useState<BackupImportOptions['conflictStrategy']>('skip');
    const [restoreSettingsOnImport, setRestoreSettingsOnImport] = useState(false);
    const backupFileInputRef = useRef<HTMLInputElement>(null);

    const [exportPassword, setExportPassword] = useState('');
    const [includeAccountPasswords, setIncludeAccountPasswords] = useState(true);
    const [showExportPassword, setShowExportPassword] = useState(false);
    const [importPassword, setImportPassword] = useState('');
    const [showImportPassword, setShowImportPassword] = useState(false);
    const [pendingEncryptedBackup, setPendingEncryptedBackup] = useState<FMBackupFile | null>(null);
    const [showPasswordPromptModal, setShowPasswordPromptModal] = useState(false);
    const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
    const [isRequestingPersist, setIsRequestingPersist] = useState(false);
    const [localFolderStatus, setLocalFolderStatus] = useState<LocalFolderBackupStatus | null>(null);
    const [isSyncingFolder, setIsSyncingFolder] = useState(false);

    const refreshStorageAndFolder = useCallback(async () => {
      try {
        const [st, folder] = await Promise.all([
          persistentStorage.getStatus(),
          getLocalFolderStatus(),
        ]);
        setStorageStatus(st);
        setLocalFolderStatus(folder);
      } catch (_) {}
    }, []);

    useEffect(() => {
      void refreshStorageAndFolder();
    }, [refreshStorageAndFolder]);

    const handleRequestPersistence = async () => {
      setIsRequestingPersist(true);
      try {
        const res = await persistentStorage.requestPersistence({ allowNotificationPrompt: true });
        if (res.success) {
          toast.success(res.message);
        } else {
          toast.error(res.message, { duration: 6000 });
        }
        await refreshStorageAndFolder();
      } finally {
        setIsRequestingPersist(false);
      }
    };

    const handlePickLocalFolder = async () => {
      setIsSyncingFolder(true);
      try {
        const status = await pickLocalBackupFolder();
        setLocalFolderStatus(status);
        const { payloadStr, itemCounts } = await backupService.generateBackupPayload({ includeAttachments: false });
        const synced = await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true });
        await refreshStorageAndFolder();
        if (synced) {
          toast.success(`Đã kết nối & sao lưu vào thư mục "${status.folderName}"!`);
        } else {
          toast.success(`Đã kết nối thư mục "${status.folderName}".`);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          toast.error(err?.message || 'Không thể kết nối thư mục sao lưu.');
        }
      } finally {
        setIsSyncingFolder(false);
      }
    };

    const handleManualFolderSync = async () => {
      setIsSyncingFolder(true);
      try {
        const { payloadStr, itemCounts } = await backupService.generateBackupPayload({ includeAttachments: false });
        const ok = await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true });
        await refreshStorageAndFolder();
        if (ok) {
          toast.success('Đã đồng bộ bản sao lưu mới nhất ra thư mục máy tính!');
        } else {
          toast.error('Chưa cấp quyền ghi vào thư mục. Hãy bấm chọn lại thư mục.');
        }
      } catch (err: any) {
        toast.error(err?.message || 'Đồng bộ ra thư mục thất bại.');
      } finally {
        setIsSyncingFolder(false);
      }
    };

    const handleDisconnectLocalFolder = async () => {
      await disconnectLocalBackupFolder();
      await refreshStorageAndFolder();
      toast.success('Đã ngắt kết nối thư mục sao lưu tự động.');
    };

    const handleRepairIDB = async () => {
      setIsRepairing(true);
      try {
        await dataService.resetInitialized();
        await onRefreshStats();
        await refreshStorageAndFolder();
        toast.success('IndexedDB đã được kiểm tra & kết nối lại thành công!', { id: 'idb-repair' });
      } catch {
        toast.error('Không thể tự sửa IndexedDB. Thử F5 hoặc mở tab mới.');
      } finally {
        setIsRepairing(false);
      }
    };

    const handleExportBackup = async () => {
      try {
        const { excelService } = await import('@/services/excelService');
        await excelService.exportFullWorkspace({ maskPasswords: maskPasswordInExport });
        toast.success(
          maskPasswordInExport
            ? 'Đã tải file sao lưu Excel (Mật khẩu đã được ẩn •••••••• an toàn)!'
            : 'Đã tải xuống file sao lưu Excel thành công!'
        );
      } catch {
        toast.error('Lỗi khi xuất file');
      }
    };

    const handleResetWorkspace = async () => {
      try {
        await dataService.clearAllData();
        toast.success('Đã xóa trắng toàn bộ dữ liệu. Workspace hiện hoàn toàn sạch để bạn nhập mới!');
        await onRefreshStats();
      } catch {
        toast.error('Lỗi khi reset workspace');
      }
    };

    const handleRestoreSeedData = async () => {
      try {
        await dataService.restoreSeedData();
        toast.success('🎉 Đã khôi phục toàn bộ dữ liệu mẫu mặc định của Farmers Market!');
        await onRefreshStats();
      } catch {
        toast.error('Lỗi khi khôi phục dữ liệu mẫu');
      }
    };

    const handleExportFMBackup = async () => {
      const trimmedPass = exportPassword.trim();
      if (includeAccountPasswords && !trimmedPass) {
        toast.error(
          'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi xuất kèm mật khẩu tài khoản, hoặc bỏ chọn "Kèm mật khẩu tài khoản".',
          { duration: 6000 }
        );
        return;
      }

      setIsExportingBackup(true);
      try {
        await backupService.exportFullBackup({
          includeActivities: true,
          includeAccountPasswords,
          passphrase: trimmedPass || undefined,
        });
        if (trimmedPass) {
          toast.success(
            '🔒 Đã xuất file .fmbackup MÃ HOÁ (AES-GCM-256) thành công! Hãy nhớ mật khẩu để giải mã.',
            { duration: 6000 }
          );
        } else {
          toast.success(
            '✅ Đã xuất file .fmbackup không mã hoá (đã tự động loại bỏ mật khẩu tài khoản để đảm bảo an toàn).',
            { duration: 5500 }
          );
        }
      } catch (err: any) {
        console.error(err);
        toast.error(err?.message || 'Lỗi khi xuất file backup. Vui lòng thử lại.');
      } finally {
        setIsExportingBackup(false);
      }
    };

    const executeImportBackup = useCallback(
      async (parsedBackup: FMBackupFile, password?: string) => {
        setIsImportingBackup(true);
        setImportResult(null);
        setImportProgress('Đang kiểm tra và giải mã file...');

        try {
          const result = await backupService.importFullBackup(
            parsedBackup,
            {
              conflictStrategy: importConflictStrategy,
              restoreSettings: restoreSettingsOnImport,
              passphrase: password,
            },
            (msg) => setImportProgress(msg)
          );

          setImportResult(result);

          if (result.success) {
            const total =
              result.links +
              result.accounts +
              result.stores +
              result.notes +
              (result.todos || 0) +
              result.attachments;
            toast.success(
              `✅ Nhập thành công ${total} mục! (${result.links} Links, ${result.accounts} TK, ${result.stores} CH, ${result.notes} Ghi chú, ${result.todos || 0} To-do, ${result.attachments} Tệp)`,
              { duration: 7000 }
            );
            await onRefreshStats();
            await onRefreshSyncStatus();
            await useNoteStore.getState().loadNotes().catch((err) => {
              console.warn('[BackupTab] Failed to reload notes after import:', err);
            });
            setShowPasswordPromptModal(false);
            setPendingEncryptedBackup(null);
            setImportPassword('');
          } else {
            if (result.errors.some((e) => e.includes('mã hóa') || e.includes('mật khẩu'))) {
              setPendingEncryptedBackup(parsedBackup);
              setShowPasswordPromptModal(true);
            }
            toast.error(`Nhập thất bại: ${result.errors[0] ?? 'Lỗi không xác định'}`, {
              duration: 7000,
            });
          }
        } catch (err: any) {
          console.error(err);
          toast.error(err?.message || 'Lỗi nghiêm trọng khi nhập dữ liệu.');
        } finally {
          setIsImportingBackup(false);
          setImportProgress('');
        }
      },
      [importConflictStrategy, restoreSettingsOnImport, onRefreshStats, onRefreshSyncStatus]
    );

    const handleImportFMBackup = useCallback(
      async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          e.target.value = '';
        } catch (_) {}

        if (!file.name.endsWith('.fmbackup')) {
          toast.error('Vui lòng chọn file có đuôi .fmbackup hợp lệ.');
          return;
        }

        // Read, parse, and verify SHA-256 checksum ONCE on selection; reuse parsed object for preview & import
        const validation = await backupService.validateBackupFile(file);
        if (!validation.valid || !validation.parsed) {
          toast.error(`❌ File không hợp lệ: ${validation.error}`, { duration: 7000 });
          return;
        }

        if (validation.header?.encrypted) {
          setPendingEncryptedBackup(validation.parsed);
          setShowPasswordPromptModal(true);
          return;
        }

        await executeImportBackup(validation.parsed);
      },
      [executeImportBackup]
    );

    return (
      <div className="page-glide-enter space-y-6">

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Trạng thái lưu trữ (IndexedDB)
              </h3>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {storageStatus?.isPersisted ? (
                <div className="apple-badge-base apple-badge-success">
                  <SFCheckmarkCircleFill size={13} className="shrink-0" />
                  <span>Đã khóa lưu trữ vĩnh viễn</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestPersistence}
                  disabled={isRequestingPersist}
                  className="apple-badge-base apple-badge-warning apple-status-action disabled:opacity-50"
                  title="Yêu cầu trình duyệt bảo vệ IndexedDB khỏi bị tự động xóa"
                >
                  <SFShieldFill size={12} className="shrink-0" />
                  <span>{isRequestingPersist ? 'Đang kích hoạt...' : 'Chưa khóa lưu trữ — Bật ngay'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRepairIDB}
                disabled={isRepairing}
                className="apple-badge-base apple-badge-info apple-status-action disabled:opacity-50"
                title="Tự động kiểm tra và kết nối lại IndexedDB"
              >
                <SFArrowClockwise size={12} className={isRepairing ? 'animate-spin' : ''} />
                <span>{isRepairing ? 'Đang sửa...' : 'Tự sửa IDB'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-center">
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white">{counts.links}</div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">Links lưu trữ</div>
            </div>
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white">{counts.accounts}</div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">Tài khoản</div>
            </div>
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-[#1d1d1f] dark:text-white">{counts.stores}</div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">Cửa hàng</div>
            </div>
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-amber-600 dark:text-amber-400">{counts.notes}</div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">Ghi chú</div>
            </div>
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-blue-600 dark:text-blue-400">{counts.todos}</div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">Việc cần làm</div>
            </div>
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7]/60 dark:bg-white/5 border border-white/60 dark:border-white/5 shadow-xs">
              <div className="text-[22px] font-semibold tracking-tight text-[#0071e3] dark:text-[#2997ff]">
                {formatBytes(storageBytes)}
              </div>
              <div className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] font-medium mt-0.5">
                {storageStatus?.quotaBytes
                  ? `Đã dùng ${storageStatus.usagePercent ?? 0}% / ${formatBytes(storageStatus.quotaBytes)}`
                  : 'Dung lượng dùng'}
              </div>
            </div>
          </div>

          {storageStatus?.usagePercent !== undefined && storageStatus.usagePercent >= 80 && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[12.5px] text-amber-700 dark:text-amber-300">
              ⚠️ Bộ nhớ trình duyệt đã dùng {storageStatus.usagePercent}%. Hãy xuất file .fmbackup hoặc dọn bớt tệp đính kèm cũ.
            </div>
          )}

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Tất cả dữ liệu được lưu trực tiếp trong IndexedDB của trình duyệt trên thiết bị của bạn. Dữ liệu không bị mất khi bạn bấm F5, refresh trình duyệt hoặc đóng mở lại website.
          </p>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Đồng bộ tự động ra thư mục máy tính (0đ)
              </h3>
            </div>
            {localFolderStatus?.connected ? (
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>{localFolderStatus.folderName}</span>
              </div>
            ) : (
              <div className="apple-badge-base apple-badge-info">
                <span>{localFolderStatus?.supported ? 'Chưa kết nối' : 'Cần Chrome/Edge Desktop'}</span>
              </div>
            )}
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Tự động ghi bản sao <code className="text-[12px] px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/10 font-mono">FM_Workspace_AutoBackup_Latest.fmbackup</code> mỗi khi dữ liệu thay đổi. Chọn thư mục <strong>Google Drive</strong> hoặc <strong>OneDrive</strong> trên máy để có sao lưu 3-2-1 miễn phí — an toàn tuyệt đối kể cả khi xóa trắng trình duyệt. <em>(Vì bảo mật, bản tự động không ghi mật khẩu tài khoản thô ra đĩa.)</em>
          </p>

          {localFolderStatus?.lastSyncedAt && (
            <div className="text-[12px] text-[#86868b] dark:text-[#a1a1a6]">
              Lần đồng bộ gần nhất:{' '}
              <strong className="text-[#1d1d1f] dark:text-white">
                {new Date(localFolderStatus.lastSyncedAt).toLocaleString('vi-VN')}
              </strong>
            </div>
          )}

          {localFolderStatus?.lastError && (
            <div className="text-[12px] text-rose-600 dark:text-rose-400">
              ⚠️ {localFolderStatus.lastError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              onClick={handlePickLocalFolder}
              disabled={!localFolderStatus?.supported || isSyncingFolder}
              className="rounded-full"
            >
              <SFArrowDownDocument size={14} className="mr-1.5" />
              {localFolderStatus?.connected ? 'Đổi thư mục sao lưu' : 'Chọn thư mục sao lưu'}
            </Button>
            {localFolderStatus?.connected && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleManualFolderSync}
                  disabled={isSyncingFolder}
                  className="rounded-full"
                >
                  <SFArrowClockwise size={14} className={isSyncingFolder ? 'mr-1.5 animate-spin' : 'mr-1.5'} />
                  {isSyncingFolder ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleDisconnectLocalFolder}
                  disabled={isSyncingFolder}
                  className="rounded-full text-rose-600 dark:text-rose-400"
                >
                  <SFTrash size={14} className="mr-1.5" />
                  Ngắt kết nối
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFShieldFill size={18} className="text-[#34c759]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Sao lưu &amp; phục hồi toàn diện (.fmbackup)
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-success">
              <SFLock size={12} className="shrink-0" />
              <span>Mã hóa AES-GCM-256</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Xuất <strong className="text-[#1d1d1f] dark:text-white font-semibold">toàn bộ dữ liệu</strong> ra file{' '}
            <code className="text-[12px] px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/10 font-mono">.fmbackup</code>{' '}
            — bao gồm Links, Tài khoản, Cửa hàng, <em>tất cả Ghi chú</em> (kể cả ảnh đính kèm), Tệp đính kèm và Cài đặt.
            Hỗ trợ mã hóa bảo mật cấp cao bằng mật khẩu cá nhân để bảo vệ 100% dữ liệu trước các sự cố rò rỉ.
          </p>

          <div className="p-3.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/5 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-1.5">
              <label
                htmlFor="fm-backup-export-password"
                className="text-[12px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5"
              >
                <SFLock size={13} className="text-[#0071e3]" />
                Mật khẩu bảo vệ file sao lưu {includeAccountPasswords ? '(Bắt buộc khi kèm mật khẩu tài khoản):' : '(Tùy chọn — AES-GCM-256):'}
              </label>
              {exportPassword.trim() ? (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  🔒 Đã bật mã hoá AES-GCM-256
                </span>
              ) : includeAccountPasswords ? (
                <span className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                  ⚠️ Bắt buộc nhập mật khẩu mã hoá
                </span>
              ) : (
                <span className="text-[11px] text-[#86868b] dark:text-[#a1a1a6] font-medium">
                  Xuất không mã hoá (đã loại mật khẩu TK)
                </span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                id="fm-backup-export-password"
                type={showExportPassword ? 'text' : 'password'}
                placeholder={
                  includeAccountPasswords
                    ? 'Nhập mật khẩu mã hoá AES-GCM-256 để bảo vệ mật khẩu tài khoản...'
                    : 'Nhập mật khẩu nếu muốn mã hoá toàn bộ file (có thể để trống)...'
                }
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                className="w-full px-3.5 py-2 pr-10 rounded-xl text-[12.5px] bg-white/90 dark:bg-white/10 border border-black/10 dark:border-white/12 outline-none focus:border-[#0088FF] dark:focus:border-[#0091FF] focus:ring-2 focus:ring-[#0088FF]/25 text-[#1d1d1f] dark:text-white font-mono transition-[border-color,box-shadow] duration-180 ease-spring"
              />
              <button
                type="button"
                onClick={() => setShowExportPassword(!showExportPassword)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,background-color,color] duration-180 ease-spring cursor-pointer select-none active:scale-90 touch-manipulation"
                title={showExportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label={showExportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showExportPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
              </button>
            </div>
            <div className="pt-1">
              <AppleCheckbox
                checked={includeAccountPasswords}
                onChange={setIncludeAccountPasswords}
                label="Kèm mật khẩu tài khoản trong file sao lưu (bắt buộc nhập mật khẩu mã hoá AES-GCM-256; API Key & SMTP luôn được loại trừ)"
              />
            </div>
            {!exportPassword.trim() && includeAccountPasswords && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/25 text-[11.5px] text-amber-800 dark:text-amber-300 leading-relaxed"
              >
                <SFShieldFill size={13} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>
                  <strong>Chính sách bảo mật:</strong> Để tránh lộ mật khẩu khi gửi file{' '}
                  <code className="font-mono">.fmbackup</code> qua email/Zalo, bạn phải nhập mật khẩu mã hoá{' '}
                  <strong>AES-GCM-256</strong> ở trên. Nếu chỉ muốn xuất không mã hoá, hãy bỏ chọn{' '}
                  <strong>&ldquo;Kèm mật khẩu tài khoản&rdquo;</strong>.
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="glassProminent"
              size="sm"
              onClick={handleExportFMBackup}
              disabled={isExportingBackup || (includeAccountPasswords && !exportPassword.trim())}
              icon={isExportingBackup ? <SFArrowClockwise size={15} className="animate-spin" /> : <SFArrowUpDocument size={15} />}
              title={
                includeAccountPasswords && !exportPassword.trim()
                  ? 'Nhập mật khẩu mã hoá hoặc bỏ chọn kèm mật khẩu tài khoản để xuất'
                  : 'Xuất toàn bộ dữ liệu ra file .fmbackup'
              }
            >
              {isExportingBackup ? 'Đang xuất…' : exportPassword.trim() ? 'Xuất mã hóa' : includeAccountPasswords ? 'Nhập mật khẩu để xuất' : 'Xuất không mật khẩu'}
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={() => backupFileInputRef.current?.click()}
              disabled={isImportingBackup}
              icon={isImportingBackup ? <SFArrowClockwise size={15} className="animate-spin" /> : <SFArrowDownDocument size={15} className="text-emerald-600 dark:text-emerald-400" />}
              title="Nhập dữ liệu từ file .fmbackup"
            >
              {isImportingBackup ? 'Đang nhập…' : 'Nhập .fmbackup'}
            </Button>

            <input
              ref={backupFileInputRef}
              type="file"
              name="fmbackup-file-upload"
              autoComplete="off"
              accept=".fmbackup,application/json"
              className="sr-only"
              onChange={handleImportFMBackup}
            />
          </div>

          <div className="pt-1 space-y-2.5">
            <p className="text-[12px] font-medium text-[#555558] dark:text-[#a1a1a6]">Tùy chọn khi nhập:</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { value: 'skip', label: 'Bỏ qua trùng', desc: 'Dữ liệu đã tồn tại sẽ không bị thay đổi' },
                  { value: 'overwrite', label: 'Ghi đè trùng', desc: 'Dữ liệu trùng sẽ được cập nhật từ backup' },
                  { value: 'merge', label: 'Gộp tất cả', desc: 'Thêm tất cả kể cả trùng (tạo bản mới)' },
                ] as { value: BackupImportOptions['conflictStrategy']; label: string; desc: string }[]
              ).map(({ value, label, desc }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setImportConflictStrategy(value)}
                  title={desc}
                  className={[
                    'px-3 py-1.5 rounded-full text-[12px] font-medium border transition-[transform,background-color,border-color,color] duration-180 ease-spring active:scale-95 touch-manipulation cursor-pointer',
                    importConflictStrategy === value
                      ? 'bg-[#0071e3]/15 border-[#0071e3]/40 text-[#0071e3] dark:text-[#2997ff]'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] border-transparent text-[#555558] dark:text-[#a1a1a6] hover:bg-black/[0.08] dark:hover:bg-white/10',
                  ].join(' ')}
                >
                  {label}
                </button>
              ))}
            </div>
            <AppleCheckbox
              checked={restoreSettingsOnImport}
              onChange={setRestoreSettingsOnImport}
              size="sm"
              label="Khôi phục cài đặt giao diện (theme) từ backup"
              title="Khôi phục trạng thái giao diện đã lưu trong tệp sao lưu"
            />
          </div>

          {isImportingBackup && importProgress && (
            <div className="flex items-center gap-2 px-4 py-3 rounded-[14px] bg-[#0071e3]/8 dark:bg-[#2997ff]/10 border border-[#0071e3]/20">
              <SFArrowClockwise size={14} className="animate-spin text-[#0071e3] dark:text-[#2997ff] shrink-0" />
              <p className="text-[13px] text-[#0071e3] dark:text-[#2997ff] font-medium">{importProgress}</p>
            </div>
          )}

          {importResult && !isImportingBackup && (
            <div
              className={[
                'rounded-[16px] p-4 space-y-2 border',
                importResult.success
                  ? 'bg-emerald-500/8 border-emerald-500/25'
                  : 'bg-red-500/8 border-red-500/25',
              ].join(' ')}
            >
              <p
                className={[
                  'text-[13px] font-semibold',
                  importResult.success ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400',
                ].join(' ')}
              >
                {importResult.success ? '✅ Nhập dữ liệu thành công' : '⚠️ Nhập có lỗi'}
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-center">
                {[
                  { label: 'Links', count: importResult.links },
                  { label: 'Tài khoản', count: importResult.accounts },
                  { label: 'Cửa hàng', count: importResult.stores },
                  { label: 'Ghi chú', count: importResult.notes },
                  { label: 'Tệp đính kèm', count: importResult.attachments },
                ].map(({ label, count }) => (
                  <div key={label} className="p-2 rounded-[10px] bg-white/50 dark:bg-white/5">
                    <div className="text-[18px] font-semibold text-[#1d1d1f] dark:text-white">{count}</div>
                    <div className="text-[10px] text-[#86868b] dark:text-[#a1a1a6]">{label}</div>
                  </div>
                ))}
              </div>
              {importResult.skipped > 0 && (
                <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6]">
                  {importResult.skipped} mục bị bỏ qua do trùng lặp (theo chiến lược "{importConflictStrategy}")
                </p>
              )}
              {importResult.errors.length > 0 && (
                <div className="mt-1.5 space-y-1">
                  {importResult.errors.slice(0, 3).map((err, i) => (
                    <p key={i} className="text-[11.5px] text-red-500 dark:text-red-400">• {err}</p>
                  ))}
                  {importResult.errors.length > 3 && (
                    <p className="text-[11.5px] text-[#86868b]">...và {importResult.errors.length - 3} lỗi khác</p>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => setImportResult(null)}
                className="text-[11px] text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white transition-colors cursor-pointer"
              >
                Đóng thông báo ✕
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-black/5 dark:border-white/8 flex items-start gap-2 text-[12px] text-[#76767b] dark:text-[#6e6e73]">
            <SFShieldFill size={12} className="text-[#34c759] shrink-0 mt-0.5" />
            <span>
              File .fmbackup được xác thực bằng SHA-256 checksum và mã hoá AES-GCM-256 chuẩn quân đội. Mọi nội dung Ghi chú được lọc bảo mật (HTML sanitization) trước khi nhập để ngăn chặn mã độc.
            </span>
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#e0e0e0] dark:border-white/10">
            <SFArrowDownDocument size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Trung tâm dữ liệu &amp; sao lưu Excel
            </h3>
          </div>
          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Nhập file Excel từ thiết bị của bạn, tải template mẫu hoặc xuất toàn bộ dữ liệu (LINK, ACCOUNT, DS CH) ra file Excel (.xlsx) bất kỳ lúc nào.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              variant="glassProminent"
              size="sm"
              onClick={handleExportBackup}
              icon={<SFArrowUpDocument size={15} />}
              title="Xuất toàn bộ Workspace (LINK, ACCOUNT, DS CH) ra file Excel (.xlsx)"
            >
              Xuất Excel
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={() => window.dispatchEvent(new CustomEvent('fm:open-import'))}
              icon={<SFArrowDownDocument size={15} className="text-emerald-600 dark:text-emerald-400" />}
              title="Nạp file Excel vào Workspace"
            >
              Nhập Excel
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={async () => {
                try {
                  const { excelService } = await import('@/services/excelService');
                  await excelService.downloadTemplate();
                  toast.success('Đã tải xuống file template mẫu Excel');
                } catch {
                  toast.error('Lỗi khi tải file mẫu Excel');
                }
              }}
              icon={<SFTablecells size={15} className="text-[#0071e3] dark:text-[#2997ff]" />}
              title="Tải file template mẫu Excel (.xlsx)"
            >
              Tải mẫu
            </Button>
          </div>

          <div className="pt-1">
            <AppleCheckbox
              checked={maskPasswordInExport}
              onChange={setMaskPasswordInExport}
              size="sm"
              label="Bảo vệ quyền riêng tư: Ẩn mật khẩu (dạng ••••••••) khi xuất Excel"
              title="Che giấu các ký tự mật khẩu trong tệp Excel để đảm bảo an toàn thông tin"
            />
          </div>

          <div className="pt-3 border-t border-black/5 dark:border-white/10 flex items-center gap-2 flex-wrap text-xs text-[#76767b]">
            <span>Xuất nhanh từng sheet:</span>
            <button
              type="button"
              onClick={() =>
                import('@/services/excelService')
                  .then(({ excelService }) => excelService.exportDataset('LINK'))
                  .catch(() => toast.error('Lỗi khi xuất Sheet LINK'))
              }
              className="px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-[#0071e3]/10 text-[#1d1d1f] dark:text-white font-medium transition-colors cursor-pointer"
            >
              Sheet LINK ({counts.links})
            </button>
            <button
              type="button"
              onClick={() =>
                import('@/services/excelService')
                  .then(({ excelService }) =>
                    excelService.exportDataset('ACCOUNT', { maskPasswords: maskPasswordInExport })
                  )
                  .catch(() => toast.error('Lỗi khi xuất Sheet ACCOUNT'))
              }
              className="px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-emerald-500/10 text-[#1d1d1f] dark:text-white font-medium transition-colors cursor-pointer"
            >
              Sheet ACCOUNT ({counts.accounts})
            </button>
            <button
              type="button"
              onClick={() =>
                import('@/services/excelService')
                  .then(({ excelService }) => excelService.exportDataset('STORE'))
                  .catch(() => toast.error('Lỗi khi xuất Sheet DS CH'))
              }
              className="px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-amber-500/10 text-[#1d1d1f] dark:text-white font-medium transition-colors cursor-pointer"
            >
              Sheet DS CH ({counts.stores})
            </button>
          </div>
        </div>

        <div className="glass-material rounded-[22px] border border-black/10 dark:border-white/10 p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#e0e0e0] dark:border-white/10">
            <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Bảo trì &amp; quản trị Workspace cục bộ
            </h3>
          </div>
          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Bạn có thể chủ động khôi phục dữ liệu mẫu ban đầu của Farmers Market hoặc dọn sạch hoàn toàn để bắt đầu nhập dữ liệu mới. Hãy tải file sao lưu trước khi thực hiện các thao tác này.
          </p>
          <div className="flex items-center gap-3 flex-wrap pt-1">
            <Button
              variant="glass"
              size="sm"
              onClick={() => setConfirmSeedRestoreOpen(true)}
              icon={<SFArrowClockwise size={15} className="text-[#0071e3] dark:text-[#2997ff]" />}
              title="Khôi phục dữ liệu mẫu ban đầu của Farmers Market"
            >
              Khôi phục mẫu
            </Button>

            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmResetOpen(true)}
              icon={<SFTrash size={15} />}
              title="Xóa sạch toàn bộ dữ liệu để tạo Workspace trống"
            >
              Xóa sạch dữ liệu
            </Button>
          </div>
        </div>

        <ConfirmDeleteDialog
          isOpen={confirmResetOpen}
          onClose={() => setConfirmResetOpen(false)}
          onConfirm={handleResetWorkspace}
          title="Xác nhận xóa sạch toàn bộ dữ liệu?"
          description="Toàn bộ Links, Accounts, Stores và Lịch sử sẽ bị xóa. Hệ thống sẽ giữ workspace hoàn toàn trống để bạn nhập mới (không tự nạp lại dữ liệu mẫu)."
        />

        <ConfirmDeleteDialog
          isOpen={confirmSeedRestoreOpen}
          onClose={() => setConfirmSeedRestoreOpen(false)}
          onConfirm={handleRestoreSeedData}
          title="Khôi phục dữ liệu mẫu ban đầu?"
          description="Hành động này sẽ ghi đè và nạp lại toàn bộ danh mục liên kết, tài khoản và cửa hàng mặc định của Farmers Market."
        />

        <AppleLiquidDialog
          isOpen={showPasswordPromptModal}
          onClose={() => {
            setShowPasswordPromptModal(false);
            setPendingEncryptedBackup(null);
            setImportPassword('');
            setShowImportPassword(false);
          }}
          zIndex={10020}
          title="Mở khóa tệp sao lưu"
          overlayClassName="p-3 sm:p-4"
          contentClassName="relative w-full max-w-[420px] p-5 sm:p-6 rounded-[24px] bg-white/96 dark:bg-[#1c1c24]/96 backdrop-blur-md border border-black/10 dark:border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.25),inset_0_1.5px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_28px_84px_rgba(0,0,0,0.65),inset_0_1.5px_1px_rgba(255,255,255,0.12)] space-y-4"
        >
          <CloseButton
            onClick={() => {
              setShowPasswordPromptModal(false);
              setPendingEncryptedBackup(null);
              setImportPassword('');
              setShowImportPassword(false);
            }}
            size="sm"
            className="absolute top-4 right-4"
          />

          <div className="flex items-center gap-3 pr-8">
            <div className="w-10 h-10 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0A84FF]/18 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 dark:border-[#0A84FF]/25 shrink-0 shadow-xs">
              <SFLock size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                Mở khóa tệp sao lưu
              </h3>
              <p className="text-[12px] text-[#6e6e73] dark:text-[#98989f]">
                Được bảo vệ bằng mã hóa AES-GCM 256-bit
              </p>
            </div>
          </div>

          <p className="text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
            Nhập mật khẩu bạn đã đặt khi xuất tệp để giải mã và khôi phục dữ liệu vào workspace.
          </p>

          <div className="flex items-center h-11 px-4 rounded-full bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.1] dark:border-white/[0.12] focus-within:border-[#0071e3] dark:focus-within:border-[#0A84FF] focus-within:ring-2 focus-within:ring-[#0071e3]/20 dark:focus-within:ring-[#0A84FF]/25 transition-[border-color,box-shadow] duration-150">
            <input
              type={showImportPassword ? 'text' : 'password'}
              placeholder="Nhập mật khẩu giải mã..."
              value={importPassword}
              onChange={(e) => setImportPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && importPassword.trim() && pendingEncryptedBackup) {
                  executeImportBackup(pendingEncryptedBackup, importPassword.trim());
                }
              }}
              autoFocus
              className="flex-1 min-w-0 bg-transparent border-0 ring-0 outline-none focus:outline-none focus:ring-0 shadow-none text-[16px] sm:text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#8e8e93] dark:placeholder:text-[#636366] font-mono"
            />
            <button
              type="button"
              onClick={() => setShowImportPassword((prev) => !prev)}
              aria-label={showImportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              title={showImportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              className="ml-2 w-7 h-7 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0"
            >
              {showImportPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
            </button>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowPasswordPromptModal(false);
                setPendingEncryptedBackup(null);
                setImportPassword('');
                setShowImportPassword(false);
              }}
              className="h-9 px-4 rounded-full text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border border-black/[0.08] dark:border-white/[0.12] transition-[transform,background-color,border-color] duration-150 active:scale-[0.97] cursor-pointer"
            >
              Hủy bỏ
            </button>

            <Button
              variant="glassProminent"
              size="sm"
              disabled={!importPassword.trim()}
              onClick={() => {
                if (pendingEncryptedBackup) {
                  executeImportBackup(pendingEncryptedBackup, importPassword.trim());
                }
              }}
              className="h-9 rounded-full px-5 text-[13px] font-semibold"
            >
              Giải mã &amp; Khôi phục
            </Button>
          </div>
        </AppleLiquidDialog>
      </div>
    );
  }
);
