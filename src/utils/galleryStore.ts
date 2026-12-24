import type { OpticalAdjustments, PresetId, QualityTier, ResolutionMode } from './cameraMath.ts';
import type { EnhanceStyleId } from './computationalPhoto.ts';

export interface CapturedPhoto {
  id: string;
  createdAt: number;
  rawDataUrl: string;
  enhancedDataUrl?: string;
  processedDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  sourceLabel: string; // e.g. 'Sensor nativo' | 'Video HD' | 'Demo'
  presetId: PresetId;
  adjustments: OpticalAdjustments;
  resolutionMode: ResolutionMode;
  qualityTier: QualityTier;
  enhanceStyleId?: EnhanceStyleId;
  enhanceStatus?: 'idle' | 'enhancing' | 'done';
  aiSummary?: string;
  capturedRemotely?: boolean;
}

const DB_NAME = 'optica_dual_photos_v2';
const STORE_NAME = 'photos';
const MAX_PHOTOS = 30;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function loadAllPhotos(): Promise<CapturedPhoto[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = ((req.result as CapturedPhoto[]) || []).filter(
          (item) => item && typeof item.id === 'string' && typeof item.processedDataUrl === 'string'
        );
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items.slice(0, MAX_PHOTOS));
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function putPhotoInDb(photo: CapturedPhoto): Promise<boolean> {
  try {
    const db = await openDb();
    const writeOnce = () =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(photo);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
      });

    try {
      await writeOnce();
      return true;
    } catch {
      // Likely QuotaExceededError on mobile WebView with large 12-20 MP JPEGs: evict oldest photos & retry
      const all = await loadAllPhotos();
      const sortedOldest = [...all].sort((a, b) => a.createdAt - b.createdAt);
      const toRemove = sortedOldest.slice(0, Math.min(3, Math.max(1, sortedOldest.length)));
      for (const old of toRemove) {
        if (old.id !== photo.id) {
          await deletePhotoFromDb(old.id);
        }
      }
      await writeOnce();
      return true;
    }
  } catch {
    return false;
  }
}

export async function deletePhotoFromDb(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal
  }
}

export async function clearLegacyLocalStorage(): Promise<void> {
  try {
    localStorage.removeItem('optica_dual_gallery_v1');
  } catch {
    // Ignore
  }
}
