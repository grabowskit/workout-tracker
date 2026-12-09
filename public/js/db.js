// IndexedDB: the local copy. Every read the UI does comes from here.
//   entries  every set and delete line, keyed by id
//   outbox   lines not yet pushed: {id, path, line}
//   files    last known remote files: {path, sha, text}
//   meta     config, prefs, skips, pending changes

let dbp;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open('workouts', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('entries', { keyPath: 'id' });
        d.createObjectStore('outbox', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'path' });
        d.createObjectStore('meta', { keyPath: 'key' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  put: (store, value) => run(store, 'readwrite', (s) => s.put(value)),
  putMany: (store, values) => run(store, 'readwrite', (s) => { values.forEach((v) => s.put(v)); }),
  delMany: (store, keys) => run(store, 'readwrite', (s) => { keys.forEach((k) => s.delete(k)); }),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
};

export async function getMeta(key, fallback) {
  const row = await db.get('meta', key);
  return row === undefined ? fallback : row.value;
}

export function setMeta(key, value) {
  return db.put('meta', { key, value });
}

export async function wipe() {
  for (const s of ['entries', 'outbox', 'files', 'meta']) await db.clear(s);
}
