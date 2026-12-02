// Shared persistence for the external backup directory handle.
// The handle lives in IndexedDB (same origin for the manager page and the
// service worker), so the page picks the folder and the worker writes files.

const BACKUP_DB = 'sitevault-backup';
const BACKUP_STORE = 'handles';
const BACKUP_FILENAME = 'sitevault-backup.kdbx';

function openBackupDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BACKUP_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BACKUP_STORE)) {
        request.result.createObjectStore(BACKUP_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeBackupHandle(handle) {
  const db = await openBackupDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(BACKUP_STORE, 'readwrite');
    tx.objectStore(BACKUP_STORE).put(handle, 'backupDir');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function loadBackupHandle() {
  try {
    const db = await openBackupDb();
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(BACKUP_STORE, 'readonly');
      const request = tx.objectStore(BACKUP_STORE).get('backupDir');
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

async function clearBackupHandle() {
  try {
    const db = await openBackupDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BACKUP_STORE, 'readwrite');
      tx.objectStore(BACKUP_STORE).delete('backupDir');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // nothing to clear
  }
}

export { BACKUP_FILENAME, storeBackupHandle, loadBackupHandle, clearBackupHandle };
