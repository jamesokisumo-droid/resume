const DB_NAME = 'docket-uploaded-files';
const DB_VERSION = 1;
const STORE_NAME = 'files';

export interface StoredUploadedFile {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  blob: Blob;
  savedAtMs: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error('Failed to open local file storage.'));
      };
    });
  }
  return dbPromise;
}

export async function saveUploadedFile(
  id: string,
  blob: Blob,
  meta?: { fileName?: string; mimeType?: string }
): Promise<void> {
  if (!id || !isIndexedDbAvailable()) return;
  try {
    const db = await openDb();
    const record: StoredUploadedFile = {
      id,
      fileName: meta?.fileName || (blob instanceof File ? blob.name : 'resume'),
      mimeType: meta?.mimeType || blob.type || 'application/octet-stream',
      fileSize: blob.size,
      blob,
      savedAtMs: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save uploaded file.'));
    });
  } catch (err) {
    console.warn('Could not persist uploaded file locally:', err);
  }
}

export async function getUploadedFile(id: string): Promise<StoredUploadedFile | null> {
  if (!id || !isIndexedDbAvailable()) return null;
  try {
    const db = await openDb();
    return await new Promise<StoredUploadedFile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredUploadedFile | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read uploaded file.'));
    });
  } catch (err) {
    console.warn('Could not read uploaded file locally:', err);
    return null;
  }
}

export async function listUploadedFileIds(): Promise<Set<string>> {
  if (!isIndexedDbAvailable()) return new Set();
  try {
    const db = await openDb();
    return await new Promise<Set<string>>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : [];
        resolve(new Set(keys.map((k) => String(k))));
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list uploaded files.'));
    });
  } catch (err) {
    console.warn('Could not list locally stored files:', err);
    return new Set();
  }
}

export async function moveUploadedFile(fromId: string, toId: string): Promise<boolean> {
  if (!fromId || !toId || fromId === toId || !isIndexedDbAvailable()) return false;
  const existing = await getUploadedFile(fromId);
  if (!existing) return false;
  await saveUploadedFile(toId, existing.blob, {
    fileName: existing.fileName,
    mimeType: existing.mimeType,
  });
  await deleteUploadedFile(fromId);
  return true;
}

export async function deleteUploadedFile(id: string): Promise<void> {
  if (!id || !isIndexedDbAvailable()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete uploaded file.'));
    });
  } catch (err) {
    console.warn('Could not delete locally stored file:', err);
  }
}

export function inferPreviewKind(
  mimeType: string,
  fileName: string
): 'pdf' | 'image' | 'text' | 'unsupported' {
  const mime = (mimeType || '').toLowerCase().split(';')[0].trim();
  const ext = (fileName || '').toLowerCase().split('.').pop() || '';
  if (mime === 'application/pdf' || mime === 'application/x-pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    mime.startsWith('image/') ||
    ext === 'png' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'webp' ||
    ext === 'gif'
  ) {
    return 'image';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    ext === 'txt' ||
    ext === 'md' ||
    ext === 'markdown' ||
    ext === 'csv' ||
    ext === 'rtf'
  ) {
    return 'text';
  }
  return 'unsupported';
}
