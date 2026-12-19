// Preparing video files the user brings in: thumbnail, optional compression,
// and the small IndexedDB store the service worker uses for shared files.

const MAX_UPLOAD = 50 * 1024 * 1024;      // storage limit per file
const COMPRESS_OVER = 20 * 1024 * 1024;   // shrink anything bigger than this

function loadVideo(src, muted = true) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = muted; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
    v.onloadedmetadata = () => resolve(v);
    v.onerror = () => reject(new Error('This video file can\u2019t be read here. Try an MP4 or WebM.'));
    v.src = src;
  });
}

export async function makeThumbnail(file) {
  const url = URL.createObjectURL(file);
  try {
    const v = await loadVideo(url);
    const w = 360, h = Math.round(w * v.videoHeight / v.videoWidth) || 640;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    // Chrome can fire "seeked" before the frame is painted, which gives a black picture.
    // Wait for a painted frame, check it isn't blank, and try a later moment if it is.
    const dur = v.duration || 2;
    for (const t of [Math.min(1, dur / 3), dur / 2, Math.min(dur - 0.1, 2.5)]) {
      await new Promise(r => { v.onseeked = r; setTimeout(r, 3000); v.currentTime = Math.max(0, t); });
      await new Promise(r => { setTimeout(r, 400); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => r()); });
      await new Promise(r => setTimeout(r, 60));
      g.drawImage(v, 0, 0, w, h);
      if (!isBlank(g, w, h)) break;
    }
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
    return { blob, duration: v.duration, width: v.videoWidth, height: v.videoHeight };
  } finally { URL.revokeObjectURL(url); }
}

function isBlank(g, w, h) {
  const d = g.getImageData(0, 0, w, h).data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4 * 97) { const y = (d[i] + d[i + 1] + d[i + 2]) / 3; if (y < lo) lo = y; if (y > hi) hi = y; }
  return hi - lo < 8;
}

function pickMime() {
  // MP4 first: Chrome's WebM recordings carry no duration, which makes seeking unreliable.
  const opts = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return opts.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

// Re-encodes in real time (a 30 second clip takes about 30 seconds).
export async function compressVideo(file, onProgress = () => {}) {
  const mime = pickMime();
  if (!mime) throw new Error('This browser can\u2019t shrink videos. Try a shorter recording.');
  const url = URL.createObjectURL(file);
  let ac;
  try {
    const v = await loadVideo(url, false);
    const short = Math.min(v.videoWidth, v.videoHeight);
    const scale = Math.min(1, 540 / short);
    const w = Math.round(v.videoWidth * scale / 2) * 2, h = Math.round(v.videoHeight * scale / 2) * 2;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const stream = c.captureStream(30);
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const src = ac.createMediaElementSource(v);
      const dest = ac.createMediaStreamDestination();
      src.connect(dest); // not connected to the speakers, so it stays silent
      dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    } catch { v.muted = true; }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_400_000, audioBitsPerSecond: 64_000 });
    const chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const done = new Promise(r => (rec.onstop = r));
    let running = true;
    const draw = () => {
      if (!running) return;
      ctx.drawImage(v, 0, 0, w, h);
      onProgress(Math.min(0.99, v.currentTime / (v.duration || 1)));
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(draw); else requestAnimationFrame(draw);
    };
    rec.start(500);
    try { await v.play(); } catch { v.muted = true; await v.play(); }
    draw();
    await new Promise(r => (v.onended = r));
    running = false;
    rec.stop();
    await done;
    onProgress(1);
    const type = mime.split(';')[0];
    return new File([new Blob(chunks, { type })], (file.name || 'video').replace(/\.\w+$/, '') + (type.includes('mp4') ? '.mp4' : '.webm'), { type });
  } finally {
    URL.revokeObjectURL(url);
    try { ac && ac.close(); } catch {}
  }
}

export async function prepareVideo(file, onProgress) {
  if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name || '')) {
    throw new Error('That isn\u2019t a video file.');
  }
  let out = file;
  if (file.size > COMPRESS_OVER) out = await compressVideo(file, onProgress);
  if (out.size > MAX_UPLOAD) throw new Error('This video is too long. Trim the recording to about a minute and try again.');
  return out;
}

// ---- tiny IndexedDB store shared with the service worker ----
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('shortlist-share', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function takeShared() {
  const d = await db();
  return new Promise(resolve => {
    const tx = d.transaction('kv', 'readwrite');
    const st = tx.objectStore('kv');
    const g = st.get('pending');
    g.onsuccess = () => { st.delete('pending'); resolve(g.result || null); };
    g.onerror = () => resolve(null);
  });
}
