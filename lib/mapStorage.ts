import { parseLayout, stringifyLayout } from './layoutStorage';

const DATABASE = 'field-wheat-map-storage-v1';
const STORE = 'catalogs';
export const MAP_STORAGE_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;

type CatalogRecord = { key: string; harvestId: string; locationId: string; value: string; bytes: number; updatedAt: string };

function recordKey(harvestId: string, locationId: string) {
  return encodeURIComponent(harvestId) + '::' + encodeURIComponent(locationId);
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Este navegador não oferece armazenamento local de mapas.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Não foi possível abrir o armazenamento local de mapas.'));
    request.onblocked = () => reject(new Error('Feche outras abas da plataforma para concluir a atualização do armazenamento.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha no armazenamento local.'));
  });
}

function quotaMessage(cause: unknown) {
  const quota = cause instanceof DOMException && (cause.name === 'QuotaExceededError' || cause.name === 'NS_ERROR_DOM_QUOTA_REACHED');
  return quota
    ? 'O navegador não tem espaço disponível suficiente para salvar este mapa. Os mapas anteriores foram mantidos.'
    : cause instanceof Error ? cause.message : 'Não foi possível salvar o mapa localmente.';
}

/** Load the complete map catalog, including its plot geometry. */
export async function readMapCatalog<T>(harvestId: string, locationId: string): Promise<T | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const record = await requestResult(tx.objectStore(STORE).get(recordKey(harvestId, locationId))) as CatalogRecord | undefined;
    return record ? parseLayout<T>(record.value) : null;
  } finally { db.close(); }
}

/** Persist one location's catalogs in IndexedDB, with a 2 GiB aggregate location cap. */
export async function writeMapCatalog(harvestId: string, locationId: string, value: unknown): Promise<{ usedBytes: number; limitBytes: number }> {
  const serialized = stringifyLayout(value);
  const bytes = new TextEncoder().encode(serialized).byteLength;
  const key = recordKey(harvestId, locationId);
  const db = await openDatabase();
  try {
    if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const all = await requestResult(store.getAll()) as CatalogRecord[];
    const old = all.find((record) => record.key === key);
    const currentLocationBytes = all.filter((record) => record.locationId === locationId).reduce((sum, record) => sum + record.bytes, 0);
    const usedBytes = currentLocationBytes - (old?.bytes ?? 0) + bytes;
    if (usedBytes > MAP_STORAGE_LIMIT_BYTES) {
      tx.abort();
      throw new Error('Este local atingiu o limite configurado de 2 GB para mapas. Exclua ou exporte mapas antigos antes de salvar.');
    }
    const delta = Math.max(0, bytes - (old?.bytes ?? 0));
    if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.usage + delta > estimate.quota) {
      tx.abort();
      throw new Error('A cota liberada pelo navegador/aparelho está cheia. Os mapas já salvos foram mantidos.');
    }
    store.put({ key, harvestId, locationId, value: serialized, bytes, updatedAt: new Date().toISOString() } satisfies CatalogRecord);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Falha ao salvar o mapa.'));
      tx.onabort = () => reject(tx.error ?? new Error('O navegador cancelou o salvamento por falta de espaço.'));
    });
    return { usedBytes, limitBytes: MAP_STORAGE_LIMIT_BYTES };
  } catch (error) {
    throw new Error(quotaMessage(error), { cause: error });
  } finally { db.close(); }
}

/** LocalStorage keeps only small metadata so other synchronous screens remain compatible. */
export function mapCatalogIndex<T extends { plots?: unknown; plotHistory?: unknown; plotIssues?: unknown; trialHistory?: unknown }>(layouts: T[]): Array<Omit<T, 'plots' | 'plotHistory' | 'plotIssues' | 'trialHistory'> & { plots: null }> {
  return layouts.map((layout) => {
    const { plots: _plots, plotHistory: _history, plotIssues: _issues, trialHistory: _trialHistory, ...metadata } = layout;
    return { ...metadata, plots: null };
  }) as Array<Omit<T, 'plots' | 'plotHistory' | 'plotIssues' | 'trialHistory'> & { plots: null }>;
}

export async function getLocationMapUsage(locationId: string): Promise<{ usedBytes: number; limitBytes: number }> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const all = await requestResult(tx.objectStore(STORE).getAll()) as CatalogRecord[];
    return { usedBytes: all.filter((record) => record.locationId === locationId).reduce((sum, record) => sum + record.bytes, 0), limitBytes: MAP_STORAGE_LIMIT_BYTES };
  } finally { db.close(); }
}

export async function deleteHarvestMapCatalogs(harvestId: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const all = await requestResult(store.getAll()) as CatalogRecord[];
    all.filter((record) => record.harvestId === harvestId).forEach((record) => store.delete(record.key));
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}

export async function deleteLocationMapCatalogs(harvestId: string, locationId: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(recordKey(harvestId, locationId));
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}
