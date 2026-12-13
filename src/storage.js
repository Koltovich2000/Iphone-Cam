const DB_NAME = 'prank-camera';
const STORE = 'captures';

export function openGalleryDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveCapture(item) {
  const db = await openGalleryDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(item);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function toggleCaptureFavorite(id) {
  const db = await openGalleryDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(id);
      let favorite;
      request.onsuccess = () => {
        const item = request.result;
        if (!item) return;
        favorite = !item.favorite;
        store.put({ ...item, favorite });
      };
      tx.oncomplete = () => resolve(favorite);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function listCaptures() {
  const db = await openGalleryDb();
  try {
    const items = await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return items.sort((a, b) => b.created - a.created);
  } finally { db.close(); }
}

export async function deleteCapture(id) {
  const db = await openGalleryDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function clearCaptures() {
  const db = await openGalleryDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
