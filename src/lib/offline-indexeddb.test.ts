import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.unstubAllGlobals(); });

it('atomically refuses to delete a newer IndexedDB answer snapshot', async () => {
  const store = await import('./offline-store');
  await store.offlinePut('answers.attempt', 'q', 'old');
  await store.offlinePut('answers.attempt', 'q', 'new');
  expect(await store.offlineDeleteIfValue('answers.attempt', 'q', 'old')).toBe(false);
  expect(await store.offlineGet('answers.attempt', 'q')).toBe('new');
  expect(await store.offlineDeleteIfValue('answers.attempt', 'q', 'new')).toBe(true);
  expect(await store.offlineGet('answers.attempt', 'q')).toBeNull();
});

it('keeps a newer IndexedDB draft while an older answer is acknowledged', async () => {
  const offline = await import('./offline-exam');
  await offline.cacheAnswer('attempt', 'q', 'old');
  await offline.flushOfflineSyncQueue('attempt', async () => {
    await offline.cacheAnswer('attempt', 'q', 'new');
  });
  expect(await offline.readPendingAnswers('attempt')).toEqual([
    expect.objectContaining({ questionId: 'q', response: 'new' }),
  ]);
});

it('asks for strict durability on every IndexedDB write so answers survive a power cut', async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const store = await import('./offline-store');
  await store.offlineGet('answers.attempt', 'q'); // opens the connection
  const modes: Array<[string, unknown]> = [];
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = factory.open('bestway-offline-v1', 1);
    request.onsuccess = () => resolve(request.result);
  });
  const proto = Object.getPrototypeOf(db) as IDBDatabase;
  const original = proto.transaction;
  const spy = vi.spyOn(proto, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: unknown[]) {
    modes.push([String(args[1]), args[2]]);
    return (original as (...a: unknown[]) => IDBTransaction).apply(this, args);
  });
  db.close();
  await store.offlinePut('answers.attempt', 'q', 'v');
  await store.offlineDeleteIfValue('answers.attempt', 'q', 'v');
  await store.offlineGet('answers.attempt', 'q');
  spy.mockRestore();
  const writes = modes.filter(([mode]) => mode === 'readwrite');
  expect(writes.length).toBe(2);
  for (const [, options] of writes) expect(options).toEqual({ durability: 'strict' });
});

it('reuses one connection and lists a namespace without loading other namespaces', async () => {
  const factory = new IDBFactory();
  const open = vi.spyOn(factory, 'open');
  vi.stubGlobal('indexedDB', factory);
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const store = await import('./offline-store');
  await store.offlinePut('exam', 'attempt', 'x'.repeat(10_000));
  await store.offlinePut('answers.attempt', 'q1', 'a');
  await store.offlinePut('answers.attempt2', 'q1', 'b');
  const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  expect(await store.offlineList('answers.attempt')).toEqual([{ key: 'q1', value: 'a' }]);
  expect(getAll).toHaveBeenCalledTimes(1);
  expect(getAll.mock.calls[0][0]).toBeInstanceOf(IDBKeyRange);
  getAll.mockRestore();
  expect(open).toHaveBeenCalledTimes(1);
});

it('reopens the database after the browser closes the cached connection', async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const store = await import('./offline-store');
  expect(await store.offlinePut('exam', 'attempt', 'before')).toBe(true);
  // Deleting the database fires versionchange: the store must close and forget its connection.
  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase('bestway-offline-v1');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('cached connection blocked the delete'));
  });
  expect(await store.offlinePut('exam', 'attempt', 'after')).toBe(true);
  expect(await store.offlineGet('exam', 'attempt')).toBe('after');
});

it('coalesces a burst of keystrokes into few durable writes and keeps the newest text', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const offline = await import('./offline-exam');
  const put = vi.spyOn(IDBObjectStore.prototype, 'put');
  const typed = Array.from({ length: 40 }, (_, i) => 'essay'.slice(0, 1) + 'x'.repeat(i));
  const results = await Promise.all(typed.map((text) => offline.cacheAnswer('attempt', 'essay', text)));
  expect(results.every(Boolean)).toBe(true);
  expect(put.mock.calls.length).toBeLessThan(typed.length / 4);
  put.mockRestore();
  expect(await offline.readPendingAnswers('attempt')).toEqual([
    expect.objectContaining({ questionId: 'essay', response: typed[typed.length - 1] }),
  ]);
});

it('stores speaking takes with strict durability before calling them durable', async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const recordings = await import('./durable-recordings');
  const probe = await new Promise<IDBDatabase>((resolve) => {
    const request = factory.open('probe', 1);
    request.onsuccess = () => resolve(request.result);
  });
  const proto = Object.getPrototypeOf(probe) as IDBDatabase;
  probe.close();
  const original = proto.transaction;
  const options: unknown[] = [];
  const spy = vi.spyOn(proto, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: unknown[]) {
    if (args[1] === 'readwrite') options.push(args[2]);
    return (original as (...a: unknown[]) => IDBTransaction).apply(this, args);
  });
  const key = recordings.recordingKey('attempt', 'q1');
  await recordings.retainRecording(key, new Blob(['take']));
  spy.mockRestore();
  expect(recordings.isRecordingDurable(key)).toBe(true);
  expect(options).toEqual([{ durability: 'strict' }]);
});
