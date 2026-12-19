// Native IndexedDB Engine with high-performance persistent storage
const DB_NAME = 'FM_WORKSPACE_DB';
const DB_VERSION = 5;
const LEGACY_FAKE_TOKEN = 'cloud-web-session';

const readPersistedUserId = (): string | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const token = localStorage.getItem('token');
    const userStr = localStorage.getItem('user');
    if (!token || token === LEGACY_FAKE_TOKEN || !userStr) return null;
    const parsed = JSON.parse(userStr);
    if (typeof parsed?.id === 'string' && parsed.id.trim()) {
      return parsed.id.trim();
    }
  } catch (_) {}
  return null;
};

let activeUserId: string | null = readPersistedUserId();
let dbGeneration = 0;

export const getActiveUserId = (): string | null => activeUserId;

export const getActiveDbName = (): string =>
  activeUserId ? `${DB_NAME}_${activeUserId}` : DB_NAME;

/**
 * Explicitly close any open IndexedDB handle before deleting databases (prevents `onblocked` hangs on Wipe).
 */
export const closeDatabaseConnection = (): void => {
  dbGeneration += 1;
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (_) {}
  }
  dbInstance = null;
  dbOpenPromise = null;
};

export const switchDatabaseUser = async (newUserId?: string | null): Promise<boolean> => {
  const normalizedId = typeof newUserId === 'string' && newUserId.trim() ? newUserId.trim() : null;
  const userChanged = normalizedId !== activeUserId;
  if (!userChanged && dbInstance) {
    return false;
  }
  activeUserId = normalizedId;
  dbGeneration += 1;
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch (_) {}
  }
  dbInstance = null;
  dbOpenPromise = null;
  if (typeof window !== 'undefined' && window.indexedDB) {
    try {
      await getDB();
    } catch (err) {
      console.warn('Failed to open database:', err);
    }
  }
  return userChanged;
};

export const STORES = {
  LINKS: 'links',
  ACCOUNTS: 'accounts',
  STORES: 'stores',
  SUPPLIERS: 'suppliers',
  ISSUES: 'issues',
  ACTIVITIES: 'activities',
  NOTES: 'notes',
  ATTACHMENTS: 'attachments',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

let dbInstance: IDBDatabase | null = null;
let dbOpenPromise: Promise<IDBDatabase> | null = null;

export const getDB = (): Promise<IDBDatabase> => {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }

  if (dbOpenPromise) {
    return dbOpenPromise;
  }

  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB is not supported in this environment'));
  }

  const openGeneration = dbGeneration;
  const openUserId = activeUserId;

  const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const dbName = getActiveDbName();
    const request = indexedDB.open(dbName, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const upgradeTx = (event.target as IDBOpenDBRequest).transaction;

      if (!db.objectStoreNames.contains(STORES.LINKS)) {
        const linkStore = db.createObjectStore(STORES.LINKS, { keyPath: 'id' });
        linkStore.createIndex('hangMuc', 'hangMuc', { unique: false });
        linkStore.createIndex('category', 'category', { unique: false });
        linkStore.createIndex('favorite', 'favorite', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ACCOUNTS)) {
        const accStore = db.createObjectStore(STORES.ACCOUNTS, { keyPath: 'id' });
        accStore.createIndex('software', 'software', { unique: false });
        accStore.createIndex('username', 'username', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.STORES)) {
        const storeStore = db.createObjectStore(STORES.STORES, { keyPath: 'id' });
        storeStore.createIndex('storeCode', 'storeCode', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ACTIVITIES)) {
        const actStore = db.createObjectStore(STORES.ACTIVITIES, { keyPath: 'id' });
        actStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.NOTES)) {
        const noteStore = db.createObjectStore(STORES.NOTES, { keyPath: 'id' });
        noteStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        noteStore.createIndex('pinned', 'pinned', { unique: false });
        noteStore.createIndex('title', 'title', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ATTACHMENTS)) {
        const attachStore = db.createObjectStore(STORES.ATTACHMENTS, { keyPath: 'id' });
        attachStore.createIndex('createdAt', 'createdAt', { unique: false });
        attachStore.createIndex('hash', 'hash', { unique: false });
      } else if (upgradeTx) {
        try {
          const attachStore = upgradeTx.objectStore(STORES.ATTACHMENTS);
          if (!attachStore.indexNames.contains('hash')) {
            attachStore.createIndex('hash', 'hash', { unique: false });
          }
        } catch (_) {}
      }

      if (!db.objectStoreNames.contains(STORES.SUPPLIERS)) {
        const supStore = db.createObjectStore(STORES.SUPPLIERS, { keyPath: 'id' });
        supStore.createIndex('vendorCode', 'vendorCode', { unique: false });
        supStore.createIndex('name', 'name', { unique: false });
        supStore.createIndex('favorite', 'favorite', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ISSUES)) {
        const issueStore = db.createObjectStore(STORES.ISSUES, { keyPath: 'id' });
        issueStore.createIndex('supplierId', 'supplierId', { unique: false });
        issueStore.createIndex('status', 'status', { unique: false });
        issueStore.createIndex('dueAt', 'dueAt', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Guard against stale open resolving after switchDatabaseUser() changed activeUserId
      if (openGeneration !== dbGeneration || openUserId !== activeUserId) {
        try {
          db.close();
        } catch (_) {}
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
        getDB().then(resolve, reject);
        return;
      }

      dbInstance = db;
      if (dbOpenPromise === openPromise) {
        dbOpenPromise = null;
      }

      // Handle connection unexpected closure or version change gracefully
      db.onversionchange = () => {
        try {
          db.close();
        } catch (_) {}
        if (dbInstance === db) {
          dbInstance = null;
        }
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
      };

      db.onclose = () => {
        if (dbInstance === db) {
          dbInstance = null;
        }
        if (dbOpenPromise === openPromise) {
          dbOpenPromise = null;
        }
      };

      // Do NOT null dbInstance on bubbled request errors (e.g. ConstraintError/QuotaExceededError)
      db.onerror = (errEvent) => {
        console.warn('IndexedDB database error:', (errEvent.target as IDBRequest | null)?.error);
      };

      resolve(db);
    };

    request.onerror = (event) => {
      if (dbOpenPromise === openPromise) {
        dbOpenPromise = null;
      }
      console.error('IndexedDB open error:', (event.target as IDBOpenDBRequest).error);
      reject((event.target as IDBOpenDBRequest).error);
    };
  });

  dbOpenPromise = openPromise;
  return openPromise;
};



export const idbGetAll = async <T>(storeName: StoreName): Promise<T[]> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();

    request.onsuccess = () => resolve((request.result as T[]) || []);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbGetById = async <T>(storeName: StoreName, id: string): Promise<T | null> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(id);

    request.onsuccess = () => resolve((request.result as T) || null);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbGetByIndex = async <T>(
  storeName: StoreName,
  indexName: string,
  key: IDBValidKey
): Promise<T | null> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    if (!store.indexNames.contains(indexName)) {
      resolve(null);
      return;
    }
    const request = store.index(indexName).get(key);

    request.onsuccess = () => resolve((request.result as T) || null);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbPut = async <T>(storeName: StoreName, item: T): Promise<T> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(item);

    request.onerror = () => reject(request.error || new Error('IndexedDB put failed'));
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error || request.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbBulkPut = async <T>(storeName: StoreName, items: T[]): Promise<void> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);

    items.forEach((item) => {
      store.put(item);
    });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB bulk put failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbDelete = async (storeName: StoreName, id: string): Promise<void> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(id);

    request.onerror = () => reject(request.error || new Error('IndexedDB delete failed'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || request.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbClear = async (storeName: StoreName): Promise<void> => {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.clear();

    request.onerror = () => reject(request.error || new Error('IndexedDB clear failed'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || request.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
};

export const idbClearAll = async (): Promise<void> => {
  await Promise.all([
    idbClear(STORES.LINKS),
    idbClear(STORES.ACCOUNTS),
    idbClear(STORES.STORES),
    idbClear(STORES.SUPPLIERS),
    idbClear(STORES.ISSUES),
    idbClear(STORES.ACTIVITIES),
    idbClear(STORES.NOTES),
    idbClear(STORES.ATTACHMENTS),
  ]);
};
