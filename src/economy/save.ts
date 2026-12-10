/**
 * One save slot in IndexedDB (database `project-americas`, store `saves`, key `slot1`). Plain
 * JSON; see `SaveData` in economy.ts for what goes in it.
 */

const DB = 'project-americas';
const STORE = 'saves';
const KEY = 'slot1';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    t.oncomplete = () => db.close();
  });
}

export async function writeSave(data: unknown): Promise<void> {
  await tx('readwrite', (s) => s.put(JSON.parse(JSON.stringify(data)), KEY));
}

export async function readSave<T>(): Promise<T | null> {
  try {
    return ((await tx('readonly', (s) => s.get(KEY))) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function deleteSave(): Promise<void> {
  await tx('readwrite', (s) => s.delete(KEY));
}
