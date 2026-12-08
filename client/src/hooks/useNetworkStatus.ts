import { useEffect, useState } from 'react';
import { useSyncStore } from '@/stores/sync-store';
import { autoBackupManager } from '@/services/autoBackupManager';

/**
 * Tracks browser online/offline state, updates useSyncStore,
 * and triggers a catch-up sync when connectivity returns.
 */
export function useNetworkStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false);
      useSyncStore.getState().setStatus('offline', 'Không có kết nối mạng');
    };

    const handleOnline = () => {
      setIsOnline(true);
      const current = useSyncStore.getState().status;
      if (current === 'offline' || current === 'error') {
        useSyncStore.getState().setStatus('idle');
        autoBackupManager.scheduleSync(800);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  return isOnline;
}
