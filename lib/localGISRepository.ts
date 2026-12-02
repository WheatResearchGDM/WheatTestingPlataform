const DB_NAME = 'field-wheat-local-gis-v1';
const DB_VERSION = 1;
const RECORDS = 'locals';
const FILES = 'attachments';
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(FILES)) {
        const store = db.createObjectStore(FILES, { keyPath: 'id' });
        store.createIndex('localId', 'localId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha ao abrir o banco GIS local.'));
  });
}
function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
export async function listLocalGIS(harvestId: string) {
  const db = await openDb();
  try {
    const items = await requestValue(db.transaction(RECORDS, 'readonly').objectStore(RECORDS).getAll()) as Array<{harvestId:string}>;
    return items.filter((item) => item.harvestId === harvestId);
  } finally { db.close(); }
}
export async function putLocalGIS(record: unknown) {
  if (typeof indexedDB === 'undefined') throw new Error('O navegador não oferece armazenamento local GIS.');
  if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
  const db = await openDb();
  try {
    const tx = db.transaction(RECORDS, 'readwrite');
    tx.objectStore(RECORDS).put(record);
    await new Promise<void>((resolve,reject) => { tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error); });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('O navegador está sem espaço para armazenar este local.');
    throw error;
  } finally { db.close(); }
}
export async function putLocalGISAttachment(localId: string, file: File) {
  const db = await openDb();
  const id = localId + ':' + crypto.randomUUID();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    tx.objectStore(FILES).put({ id, localId, name:file.name, type:file.type, size:file.size, blob:file, uploadedAt:new Date().toISOString() });
    await new Promise<void>((resolve,reject) => { tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error); });
    return { id, name:file.name, mimeType:file.type || 'application/octet-stream', sizeBytes:file.size, uploadedAt:new Date().toISOString() };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('O espaço disponível no navegador é insuficiente para anexar este arquivo.');
    throw error;
  } finally { db.close(); }
}
export async function getLocalGISAttachment(id: string) {
  const db = await openDb();
  try { return await requestValue(db.transaction(FILES, 'readonly').objectStore(FILES).get(id)) as {blob:Blob;name:string;type:string}|undefined; }
  finally { db.close(); }
}

export async function deleteLocalGIS(harvestId: string, code: string) {
  const db = await openDb();
  try {
    const [records, files] = await Promise.all([
      requestValue(db.transaction(RECORDS, 'readonly').objectStore(RECORDS).getAll()) as Promise<Array<{ id: string; harvestId: string; code: string }>>,
      requestValue(db.transaction(FILES, 'readonly').objectStore(FILES).getAll()) as Promise<Array<{ id: string; localId: string }>>,
    ]);
    const ids = new Set(records.filter((record) => record.harvestId === harvestId && record.code === code).map((record) => record.id));
    const fileIds = files.filter((file) => ids.has(file.localId)).map((file) => file.id);
    const tx = db.transaction([RECORDS, FILES], 'readwrite');
    const recordStore = tx.objectStore(RECORDS), fileStore = tx.objectStore(FILES);
    ids.forEach((id) => recordStore.delete(id));
    fileIds.forEach((id) => fileStore.delete(id));
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}
