// Offline support: a saved copy of your lists, videos kept on the phone,
// and a queue for sets logged without a connection.

const DB_NAME = 'snipset-offline';
const VIDEO_CACHE = 'snipset-videos';

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function kvGet(key) {
  try {
    const d = await db();
    return await new Promise(res => {
      const g = d.transaction('kv').objectStore('kv').get(key);
      g.onsuccess = () => res(g.result ?? null); g.onerror = () => res(null);
    });
  } catch { return null; }
}
async function kvSet(key, value) {
  try {
    const d = await db();
    await new Promise(res => {
      const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(value, key);
      tx.oncomplete = res; tx.onerror = res;
    });
  } catch {}
}

// ---- saved copy of the library ----
export const saveSnapshot = data => kvSet('snapshot', { ...data, savedAt: Date.now() });
export const loadSnapshot = () => kvGet('snapshot');

// ---- videos kept on the phone ----
const keyFor = path => new Request(`${location.origin}/__snipset_video__/${encodeURIComponent(path)}`);
const hasCaches = () => typeof caches !== 'undefined';

export async function isVideoSaved(path) {
  if (!hasCaches()) return false;
  try { return !!(await (await caches.open(VIDEO_CACHE)).match(keyFor(path))); } catch { return false; }
}
// Returns a playable URL: from the phone if saved, otherwise downloads it once and keeps it.
const blobUrls = new Map();
export async function videoUrl(path, signedUrlFor) {
  if (blobUrls.has(path)) return blobUrls.get(path);
  const keep = blob => { const u = URL.createObjectURL(blob); blobUrls.set(path, u); return u; };
  if (hasCaches()) {
    try {
      const cache = await caches.open(VIDEO_CACHE);
      const hit = await cache.match(keyFor(path));
      if (hit) return keep(await hit.blob());
      const url = await signedUrlFor(path);
      if (!url) return null;
      const res = await fetch(url);
      if (!res.ok) return url;
      const blob = await res.blob();
      await cache.put(keyFor(path), new Response(blob, { headers: { 'Content-Type': blob.type || 'video/mp4' } }));
      return keep(blob);
    } catch { /* fall back to streaming */ }
  }
  return signedUrlFor(path);
}
export async function saveVideos(paths, signedUrlFor, onProgress = () => {}, shouldStop = () => false) {
  let done = 0, failed = 0;
  for (const p of paths) {
    if (shouldStop()) return { failed, stopped: true, done };
    try {
      if (!(await isVideoSaved(p))) {
        const url = await signedUrlFor(p);
        const res = url && await fetch(url);
        if (!res || !res.ok) throw new Error('download failed');
        const blob = await res.blob();
        await (await caches.open(VIDEO_CACHE)).put(keyFor(p), new Response(blob, { headers: { 'Content-Type': blob.type || 'video/mp4' } }));
      }
    } catch { failed++; }
    onProgress(++done, paths.length);
  }
  return { failed, stopped: false, done };
}
export async function removeSavedVideos() {
  blobUrls.forEach(u => URL.revokeObjectURL(u)); blobUrls.clear();
  if (hasCaches()) await caches.delete(VIDEO_CACHE);
}
export async function storageEstimate() {
  try {
    const e = await navigator.storage.estimate();
    return { usedMB: Math.round((e.usage || 0) / 1048576), quotaMB: Math.round((e.quota || 0) / 1048576) };
  } catch { return null; }
}
export async function askToKeepStorage() {
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {}
}

// ---- sets logged while offline ----
export const loadQueue = async () => (await kvGet('logQueue')) || [];
export const saveQueue = q => kvSet('logQueue', q);
export async function savedVideoCount() {
  if (!hasCaches()) return 0;
  try { return (await (await caches.open(VIDEO_CACHE)).keys()).length; } catch { return 0; }
}
