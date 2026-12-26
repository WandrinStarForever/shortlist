// Network first for the app's own files, so updates show up right away;
// falls back to the cached copy when offline. Also receives shares from
// other apps (links and video files) through the Android share sheet.
const CACHE = 'snipset-v56';
const LIBS = 'snipset-libs'; // supabase library, fonts and thumbnails; kept across updates
const SHELL = ['./', './index.html', './styles.css', './app.js', './players.js', './media.js', './offline.js', './native.js', './config.js', './manifest.webmanifest', './icons/icon-192.png'];
const KEEP = [CACHE, LIBS, 'snipset-videos'];
// Files from other sites that the app needs to start: kept on the phone and refreshed in the background.
const isLib = url => url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'
  || (url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/storage/v1/object/public/thumbs/'));

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k))))
    .then(dropOpaqueLibs).then(() => self.clients.claim()));
});

// Remove opaque copies saved by earlier versions (they inflate the storage figure).
async function dropOpaqueLibs() {
  const c = await caches.open(LIBS);
  for (const req of await c.keys()) {
    const res = await c.match(req);
    if (!res || res.type === 'opaque' || res.status === 0) await c.delete(req);
  }
}

function putShared(value) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('shortlist-share', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, 'pending');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    };
  });
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const fd = await e.request.formData();
        const file = fd.get('video');
        await putShared({
          title: fd.get('title') || '', text: fd.get('text') || '', url: fd.get('url') || '',
          file: file && typeof file === 'object' && file.size ? file : null,
        });
      } catch (_) { /* fall through to the app anyway */ }
      return Response.redirect(new URL('./?shared=1#library', self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method === 'GET' && isLib(url)) {
    // Fetched in CORS mode so the phone stores the real size. Opaque (no-cors) copies are
    // counted as several MB each by Chrome, which made a few thumbnails look like 170 MB.
    e.respondWith(caches.open(LIBS).then(async c => {
      const key = url.href;
      const hit = await c.match(key);
      const net = fetch(key, { mode: 'cors', credentials: 'omit' })
        .then(res => { if (res.ok) c.put(key, res.clone()); return res; })
        .catch(() => fetch(e.request));
      if (hit) { net.catch(() => {}); return hit; }
      return net;
    }));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Always revalidate with the server so a new version shows up on next open.
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
