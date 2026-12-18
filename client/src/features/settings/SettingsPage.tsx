import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SFPaintpalette,
  SFEnvelope,
  SFShieldFill,
  SFArchivebox,
  SFKey,
} from '@/components/ui/AppleIcon';
import { dataService } from '@/services/dataService';
import { persistentStorage, StorageStatus } from '@/services/storage/persistentStorage';
import { autoBackupManager } from '@/services/autoBackupManager';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useDirectionalTab } from '@/lib/motion';
import { BackupTab, type WorkspaceCounts } from './components/BackupTab';
import { ShieldTab } from './components/ShieldTab';
import { SmtpTab } from './components/SmtpTab';
import { AiKeysTab } from './components/AiKeysTab';
import { AppearanceTab } from './components/AppearanceTab';

const SETTINGS_TABS = ['backup', 'shield', 'smtp', 'ai', 'appearance'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const isValidSettingsTab = (val: string | null): val is SettingsTab =>
  Boolean(val && (SETTINGS_TABS as readonly string[]).includes(val));

export const SettingsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    isValidSettingsTab(initialTab) ? initialTab : 'backup'
  );
  const { animationClass } = useDirectionalTab(activeTab, SETTINGS_TABS);

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (isValidSettingsTab(paramTab) && paramTab !== activeTab) {
      setActiveTab(paramTab);
    }
  }, [searchParams, activeTab]);

  const handleTabChange = useCallback(
    (tab: string) => {
      if (!isValidSettingsTab(tab)) return;
      setActiveTab(tab);
      setSearchParams({ tab }, { replace: true });
    },
    [setSearchParams]
  );

  const [counts, setCounts] = useState<WorkspaceCounts>({
    links: 0,
    accounts: 0,
    stores: 0,
    notes: 0,
    todos: 0,
    activities: 0,
  });
  const [storageBytes, setStorageBytes] = useState<number>(0);

  const [storageStatus, setStorageStatus] = useState<StorageStatus>({
    isPersisted: false,
    supported: false,
  });
  const [lastAutoBackupTime, setLastAutoBackupTime] = useState<Date | null>(
    autoBackupManager.getLastBackupTime()
  );
  const [isAutoSyncing, setIsAutoSyncing] = useState<boolean>(
    autoBackupManager.getIsSyncing()
  );

  const loadStats = useCallback(async () => {
    try {
      const summary = await dataService.getWorkspaceSummary();
      const acts = await dataService.getActivities(100);
      setCounts({
        links: summary.totalLinks,
        accounts: summary.totalAccounts,
        stores: summary.totalStores,
        notes: summary.totalNotes ?? 0,
        todos: summary.totalTodos ?? 0,
        activities: acts.length,
      });

      if (navigator.storage && navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        setStorageBytes(estimate.usage || 0);
      }
    } catch (err) {
      console.error('[SettingsPage] Failed to load workspace stats:', err);
    }
  }, []);

  const loadStorageAndSyncStatus = useCallback(async () => {
    try {
      const status = await persistentStorage.getStatus();
      let realPersisted = false;
      if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
        try {
          realPersisted = await navigator.storage.persisted();
        } catch {
          realPersisted = false;
        }
      }
      setStorageStatus({ ...status, isPersisted: realPersisted });
    } catch (err) {
      console.warn('[SettingsPage] Failed to load storage status:', err);
    }
  }, []);

  useEffect(() => {
    loadStats();
    loadStorageAndSyncStatus();

    const unsub = autoBackupManager.subscribe((time, syncing) => {
      setLastAutoBackupTime(time);
      setIsAutoSyncing(syncing);
    });
    return unsub;
  }, [loadStats, loadStorageAndSyncStatus]);

  return (
    <div className="w-full pb-[calc(env(safe-area-inset-bottom,0px)+8rem)]">
      <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-3">
        <div className="max-w-4xl mx-auto flex items-center justify-start overflow-x-auto py-1.5 pl-1 pr-6 sm:pr-1 scrollbar-none touch-pan-x w-full">
          <SegmentedNavigation
            label="Cài đặt hệ thống"
            activeId={activeTab}
            onChange={handleTabChange}
            items={[
              { id: 'backup', label: 'Sao lưu', icon: <SFArchivebox size={15} /> },
              { id: 'shield', label: 'Bảo mật', icon: <SFShieldFill size={15} /> },
              { id: 'smtp', label: 'Gửi mail', icon: <SFEnvelope size={15} /> },
              { id: 'ai', label: 'API Key', icon: <SFKey size={15} /> },
              { id: 'appearance', label: 'Giao diện', icon: <SFPaintpalette size={15} /> },
            ]}
          />
        </div>
      </div>

      <div className="max-w-4xl mx-auto mt-6">
        <div className="relative">
          <div className={activeTab === 'backup' ? `${animationClass} block` : 'hidden'}>
            <BackupTab
              counts={counts}
              storageBytes={storageBytes}
              onRefreshStats={loadStats}
              onRefreshSyncStatus={loadStorageAndSyncStatus}
            />
          </div>

          <div className={activeTab === 'shield' ? `${animationClass} block` : 'hidden'}>
            <ShieldTab
              storageStatus={storageStatus}
              lastAutoBackupTime={lastAutoBackupTime}
              isAutoSyncing={isAutoSyncing}
              onRefreshSyncStatus={loadStorageAndSyncStatus}
            />
          </div>

          <div className={activeTab === 'smtp' ? `${animationClass} block` : 'hidden'}>
            <SmtpTab />
          </div>

          <div className={activeTab === 'ai' ? `${animationClass} block` : 'hidden'}>
            <AiKeysTab />
          </div>

          <div className={activeTab === 'appearance' ? `${animationClass} block` : 'hidden'}>
            <AppearanceTab />
          </div>
        </div>
      </div>
    </div>
  );
};
