/**
 * Offline-first key/value store for exam data (SQLite-equivalent durability for
 * the webview: IndexedDB, with a localStorage fallback and an in-memory floor).
 *
 * Everything here is defensive by design: an exam must never break because
 * storage is unavailable, full or disabled in private mode. Reads return null,
 * writes return false, listings return [] — no call ever throws.
 *
 * Namespaced key format: `offline.<namespace>.<key>`.
 */
export type OfflineBackend = 'indexeddb' | 'localstorage' | 'none';

interface OfflineRecord {
  key: string;
  value: string;
  updatedAt: number;
}

const DB_NAME = 'bestway-offline-v1';
const STORE = 'kv';
const PREFIX = 'offline.';

/** Last-resort storage when neither IndexedDB nor localStorage exists. */
const memory = new Map<string, string>();

let backend: OfflineBackend | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function localStore(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null ? localStorage : null;
  } catch {
    return null;
  }
}

/** Which backend this page will use (detected once). */
export function offlineStoreBackend(): OfflineBackend {
  if (backend === null) {
    backend = hasIndexedDb() ? 'indexeddb' : localStore() ? 'localstorage' : 'none';
  }
  return backend;
}

function storeKey(namespace: string, key: string): string {
  return `${PREFIX}${namespace}.${key}`;
}

// One connection per page, reopened only if the browser closes it. Opening
// IndexedDB per keystroke was a measurable cost on HDD-based lab PCs.
let dbPromise: Promise<IDBDatabase> | null = null;
let dbFactory: IDBFactory | null = null;

function database(): Promise<IDBDatabase> {
  const factory = indexedDB;
  if (dbPromise && dbFactory === factory) return dbPromise;
  dbFactory = factory;
  const opening: Promise<IDBDatabase> = new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      const forget = () => {
        if (dbPromise === opening) dbPromise = null;
      };
      // Another tab/version upgrade or a browser-initiated close.
      db.onversionchange = () => {
        db.close();
        forget();
      };
      db.onclose = forget;
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  dbPromise = opening;
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  return opening;
}

/**
 * Exam answers must survive a power cut, not only an app crash. Chromium
 * (WebView2) commits IndexedDB with "relaxed" durability by default, which can
 * report success before the data reaches the disk; writes ask for "strict".
 */
function transactionOf(db: IDBDatabase, mode: IDBTransactionMode): IDBTransaction {
  return mode === 'readwrite'
    ? db.transaction(STORE, mode, { durability: 'strict' })
    : db.transaction(STORE, mode);
}

/**
 * Runs `body` on a fresh transaction of a live connection (one reopen if the
 * cached connection was closed). `body` is called synchronously after the
 * transaction is created so its requests and handlers are attached while the
 * transaction is still active.
 */
async function withTransaction<T>(
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  let db = await database();
  let tx: IDBTransaction;
  try {
    tx = transactionOf(db, mode);
  } catch {
    dbPromise = null;
    db = await database();
    tx = transactionOf(db, mode);
  }
  return body(tx);
}

function idbRun<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return withTransaction(mode, (tx) => new Promise<T>((resolve, reject) => {
    const request = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

function prefixRange(prefix: string): IDBKeyRange | null {
  try {
    return typeof IDBKeyRange !== 'undefined' ? IDBKeyRange.bound(prefix, `${prefix}\uffff`) : null;
  } catch {
    return null;
  }
}

/**
 * The records of one namespace. A key range keeps the 10-second answer sync
 * from loading every cached exam payload in the store on each tick.
 */
async function idbList(prefix: string): Promise<OfflineRecord[]> {
  const range = prefixRange(prefix);
  const records = await idbRun<OfflineRecord[]>('readonly', (store) =>
    (range ? store.getAll(range) : store.getAll()) as IDBRequest<OfflineRecord[]>,
  );
  return Array.isArray(records)
    ? records.filter((record) => record && typeof record.key === 'string')
    : [];
}

function memoryList(namespace: string): OfflineRecord[] {
  const prefix = `${PREFIX}${namespace}.`;
  return [...memory.entries()]
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => ({ key, value, updatedAt: 0 }));
}

/** Write one value. Returns false when storage is unavailable or full. */
export async function offlinePut(namespace: string, key: string, value: string): Promise<boolean> {
  const storageKey = storeKey(namespace, key);
  try {
    if (offlineStoreBackend() === 'indexeddb') {
      const record: OfflineRecord = { key: storageKey, value, updatedAt: Date.now() };
      await idbRun('readwrite', (store) => store.put(record, storageKey));
      return true;
    }
    const store = localStore();
    if (store) {
      store.setItem(storageKey, value);
      return true;
    }
    memory.set(storageKey, value);
    return true;
  } catch {
    return false;
  }
}

/** Read one value, or null when missing/unreadable. */
export async function offlineGet(namespace: string, key: string): Promise<string | null> {
  const storageKey = storeKey(namespace, key);
  try {
    if (offlineStoreBackend() === 'indexeddb') {
      const record = await idbRun<OfflineRecord | undefined>('readonly', (store) => store.get(storageKey));
      return record && typeof record.value === 'string' ? record.value : null;
    }
    const store = localStore();
    if (store) return store.getItem(storageKey);
    return memory.get(storageKey) ?? null;
  } catch {
    return null;
  }
}

/** Every entry of one namespace, with the namespace prefix stripped from `key`. */
export async function offlineList(namespace: string): Promise<Array<{ key: string; value: string }>> {
  const prefix = `${PREFIX}${namespace}.`;
  try {
    let records: OfflineRecord[];
    if (offlineStoreBackend() === 'indexeddb') {
      records = await idbList(prefix);
    } else {
      const store = localStore();
      if (store) {
        records = [];
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i);
          if (key && key.startsWith(prefix)) records.push({ key, value: store.getItem(key) ?? '', updatedAt: 0 });
        }
      } else {
        records = memoryList(namespace);
      }
    }
    return records
      .filter((record) => record.key.startsWith(prefix))
      .map((record) => ({ key: record.key.slice(prefix.length), value: record.value }));
  } catch {
    return [];
  }
}

/** Remove one value. True when the delete was performed. */
export async function offlineDelete(namespace: string, key: string): Promise<boolean> {
  const storageKey = storeKey(namespace, key);
  try {
    if (offlineStoreBackend() === 'indexeddb') {
      await idbRun('readwrite', (store) => store.delete(storageKey));
      return true;
    }
    const store = localStore();
    if (store) {
      store.removeItem(storageKey);
      return true;
    }
    memory.delete(storageKey);
    return true;
  } catch {
    return false;
  }
}

/** Delete an acknowledged snapshot only if no newer write replaced it. */
export async function offlineDeleteIfValue(namespace: string, key: string, expected: string): Promise<boolean> {
  const storageKey = storeKey(namespace, key);
  try {
    if (offlineStoreBackend() === 'indexeddb') {
      return await withTransaction('readwrite', (tx) => new Promise<boolean>((resolve, reject) => {
        let removed = false;
        const store = tx.objectStore(STORE);
        const read = store.get(storageKey);
        read.onsuccess = () => {
          if ((read.result as OfflineRecord | undefined)?.value === expected) {
            store.delete(storageKey);
            removed = true;
          }
        };
        tx.oncomplete = () => resolve(removed);
        tx.onerror = tx.onabort = () => reject(tx.error);
      }));
    }
    const store = localStore();
    if (store) {
      if (store.getItem(storageKey) !== expected) return false;
      store.removeItem(storageKey);
    } else {
      if (memory.get(storageKey) !== expected) return false;
      memory.delete(storageKey);
    }
    return true;
  } catch { return false; }
}

/** Drop a whole namespace (e.g. when an attempt is finished). */
export async function offlinePurge(namespace: string): Promise<void> {
  if (offlineStoreBackend() === 'indexeddb') {
    const range = prefixRange(`${PREFIX}${namespace}.`);
    if (range && (await idbRun('readwrite', (store) => store.delete(range)).then(() => true, () => false))) return;
  }
  const entries = await offlineList(namespace).catch(() => []);
  for (const entry of entries) {
    await offlineDelete(namespace, entry.key).catch(() => false);
  }
}

/** Vocabulary writes require a committed IndexedDB transaction or localStorage write. */
export async function updateDurableOfflineValue<T>(
  namespace: string,
  key: string,
  update: (current: string | null) => { value: string; result: T },
): Promise<T> {
  const storageKey = storeKey(namespace, key);
  if (offlineStoreBackend() !== 'indexeddb') {
    const store = localStore();
    if (!store) throw new Error('Durable offline storage is unavailable');
    const write = () => {
      const next = update(store.getItem(storageKey));
      store.setItem(storageKey, next.value);
      return next.result;
    };
    if (typeof navigator !== 'undefined' && navigator.locks) {
      return navigator.locks.request(storageKey, write);
    }
    return write();
  }
  return withTransaction('readwrite', (tx) => new Promise<T>((resolve, reject) => {
      const store = tx.objectStore(STORE);
      const request = store.get(storageKey);
      let next: { value: string; result: T };
      let failure: unknown;
      request.onsuccess = () => {
        try {
          next = update((request.result as OfflineRecord | undefined)?.value ?? null);
          store.put({ key: storageKey, value: next.value, updatedAt: Date.now() }, storageKey);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(next.result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Offline write was interrupted'));
  }));
}

/** Account removal must report storage errors to the caller. */
export async function purgeDurableOfflinePrefix(namespace: string): Promise<void> {
  const prefix = storeKey(namespace, "");
  if (offlineStoreBackend() === 'indexeddb') {
    await idbRun('readwrite', (store) => store.delete(IDBKeyRange.bound(prefix, prefix + '\uffff')));
  }
  const local = localStore();
  if (local) {
    const keys = Array.from({ length: local.length }, (_, index) => local.key(index));
    for (const key of keys) {
      if (key?.startsWith(prefix)) local.removeItem(key);
    }
  }
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
}
