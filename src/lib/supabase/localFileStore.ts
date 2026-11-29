const DB_NAME = "docytrack_local_files_v1";
const DB_VERSION = 1;
const STORE_NAME = "files";

const memoryStore = new Map<string, Blob>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function makeStoreKey(bucket: string, path: string): string {
  return `${bucket}:${path}`;
}

function openLocalFilesDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function putLocalFile(bucket: string, path: string, file: Blob): Promise<void> {
  const key = makeStoreKey(bucket, path);
  const db = await openLocalFilesDB();

  if (!db) {
    memoryStore.set(key, file);
    return;
  }

  const storedInIdb = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(file, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (!storedInIdb) {
    memoryStore.set(key, file);
  }
}

export async function getLocalFileBlob(bucket: string, path: string): Promise<Blob | null> {
  const key = makeStoreKey(bucket, path);
  const db = await openLocalFilesDB();

  if (db) {
    const idbBlob = await new Promise<Blob | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const request = store.get(key);
        request.onsuccess = () => {
          const result = request.result;
          resolve(result instanceof Blob ? result : null);
        };
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (idbBlob) {
      return idbBlob;
    }
  }

  return memoryStore.get(key) ?? null;
}

export async function createLocalFileUrl(bucket: string, path: string): Promise<string | null> {
  const blob = await getLocalFileBlob(bucket, path);
  if (!blob) {
    return null;
  }
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    return URL.createObjectURL(blob);
  }
  return null;
}

export async function removeLocalFiles(bucket: string, paths: string[]): Promise<void> {
  if (!paths || paths.length === 0) {
    return;
  }

  const keys = paths.map((path) => makeStoreKey(bucket, path));
  for (const key of keys) {
    memoryStore.delete(key);
  }

  const db = await openLocalFilesDB();
  if (!db) {
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const key of keys) {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
