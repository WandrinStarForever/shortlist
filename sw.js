// Network first for the app's own files, so updates show up right away;
// falls back to the cached copy when offline. Also receives shares from
// other apps (links and video files) through the Android share sheet.
const CACHE = 'shortlist-v6';
const SHELL = ['./', './index.html', './styles.css', './app.js', './players.js', './media.js', './config.js', './manifest.webmanifest', './icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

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
