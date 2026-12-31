// Link parsing and embedded players for each platform.
// Every player returns the same small interface:
//   { getTime(): number|null, seekTo(sec), play(), pause(), setMuted(bool), destroy(), canSeek: bool }

export function findUrl(text) {
  if (!text) return null;
  const m = String(text).match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[),.;!]+$/, '') : null;
}

export function parseLink(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\.|^mobile\.|^web\./, '');
  const path = url.pathname;

  if (host === 'youtu.be') {
    return yt(path.split('/')[1], url);
  }
  if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    if (v) return yt(v, url);
    const m = path.match(/^\/(shorts|embed|live|v)\/([\w-]{6,})/);
    if (m) return yt(m[2], url, m[1] === 'shorts');
  }
  if (host === 'facebook.com' || host === 'fb.watch' || host.endsWith('.facebook.com')) {
    let href = url.href;
    let id = url.searchParams.get('v');
    const reel = path.match(/^\/reel\/(\d+)/);
    if (reel) id = reel[1];
    const vid = path.match(/\/videos\/(?:[^/]+\/)?(\d+)/);
    if (vid) id = vid[1];
    if (id) href = `https://www.facebook.com/watch/?v=${id}`;
    return { platform: 'facebook', videoId: id || null, url: raw.trim(), embedUrl: href, vertical: true };
  }
  if (host.endsWith('instagram.com')) {
    const m = path.match(/^\/(reel|reels|p|tv)\/([\w-]+)/);
    return { platform: 'instagram', videoId: m ? m[2] : null, url: raw.trim(), vertical: true };
  }
  if (host.endsWith('tiktok.com')) {
    const m = path.match(/\/video\/(\d+)/);
    return { platform: 'tiktok', videoId: m ? m[1] : null, url: raw.trim(), vertical: true };
  }
  return { platform: 'other', videoId: null, url: raw.trim(), vertical: false };
}

function yt(id, url, shorts = false) {
  if (!id) return null;
  id = id.slice(0, 11);
  const t = url.searchParams.get('t') || url.searchParams.get('start');
  return {
    platform: 'youtube', videoId: id, url: url.href, shorts,
    vertical: shorts,
    startHint: t ? parseTime(t) : null,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

export function parseTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const hms = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) return (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (+hms[3] || 0);
  const parts = s.split(':').map(Number);
  if (parts.every(n => !isNaN(n))) return parts.reduce((a, n) => a * 60 + n, 0);
  return null;
}

export function fmtTime(sec) {
  if (sec == null || isNaN(sec)) return '';
  sec = Math.max(0, Math.round(sec * 10) / 10);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const ss = Number.isInteger(s) ? String(s).padStart(2, '0') : s.toFixed(1).padStart(4, '0');
  return `${m}:${ss}`;
}

// ---------- script loaders ----------
let ytReady;
function loadYouTube() {
  if (ytReady) return ytReady;
  ytReady = new Promise(resolve => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return ytReady;
}

let fbReady;
function loadFacebook() {
  if (fbReady) return fbReady;
  fbReady = new Promise(resolve => {
    if (window.FB) return resolve(window.FB);
    window.fbAsyncInit = () => { window.FB.init({ xfbml: false, version: 'v19.0' }); resolve(window.FB); };
    if (!document.getElementById('fb-root')) {
      const root = document.createElement('div'); root.id = 'fb-root'; document.body.prepend(root);
    }
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
    document.head.appendChild(s);
  });
  return fbReady;
}

// How many times a looping part plays. loops: 0/undefined = until stopped. onLoop(done, max) after each play.
// After the last play it stops on the first frame, ready to play the set again.
function loopCounter(opts) {
  let max = opts.loops || Infinity, done = 0;
  return {
    wrap() { done++; if (opts.onLoop) opts.onLoop(done, max); if (done < max) return true; done = 0; return false; },
    set(n) { max = n || Infinity; done = 0; if (opts.onLoop) opts.onLoop(0, max); },
  };
}

// ---------- mount ----------
// opts: { start, end, loop, loops, onLoop, autoplay, muted }
export function mountPlayer(container, clip, opts = {}) {
  container.innerHTML = '';
  container.classList.toggle('landscape', clip.platform === 'youtube' && !isVertical(clip));
  if (clip.storage_path && opts.resolveFile) return filePlayer(container, clip, opts);
  if (clip.platform === 'facebook' && opts.noEmbed) {
    return iframePlayer(container, null, clip, 'Facebook won\u2019t play this reel inside the app. Watch it, then come back. Your workout waits here. (Add a screen recording on its video page to loop it here.)');
  }
  switch (clip.platform) {
    case 'youtube': return youtubePlayer(container, clip, opts);
    case 'facebook': return facebookPlayer(container, clip, opts);
    case 'tiktok': return iframePlayer(container,
      clip.video_id ? `https://www.tiktok.com/player/v1/${clip.video_id}?loop=1&autoplay=${opts.autoplay ? 1 : 0}&music_info=0&description=0&rel=0` : null, clip);
    case 'instagram': return iframePlayer(container,
      clip.video_id ? `https://www.instagram.com/reel/${clip.video_id}/embed/` : null, clip);
    default: return iframePlayer(container, null, clip);
  }
}

function isVertical(clip) {
  return /\/shorts\//.test(clip.url || '');
}

function youtubePlayer(container, clip, opts) {
  const el = document.createElement('div');
  container.appendChild(el);
  let player = null, timer = null, destroyed = false;
  const start = opts.start ?? 0;
  const end = opts.end ?? null;
  const api = {
    canSeek: true,
    getTime: () => (player && player.getCurrentTime ? player.getCurrentTime() : null),
    seekTo: s => player && player.seekTo && player.seekTo(s, true),
    play: () => player && player.playVideo && player.playVideo(),
    pause: () => player && player.pauseVideo && player.pauseVideo(),
    setMuted: m => player && (m ? player.mute() : player.unMute()),
    setLoops: n => lc.set(n),
    destroy: () => { destroyed = true; clearInterval(timer); try { player && player.destroy(); } catch {} },
  };
  const lc = loopCounter(opts);
  const again = () => { if (lc.wrap()) { player.seekTo(start, true); player.playVideo(); } else { player.pauseVideo(); player.seekTo(start, true); } };
  // Report the video's length once (YouTube knows it after the player is ready).
  let told = false;
  const tellDuration = () => {
    if (told || !opts.onDuration || !player || !player.getDuration) return;
    const d = player.getDuration();
    if (d > 0) { told = true; opts.onDuration(d); }
  };
  loadYouTube().then(YT => {
    if (destroyed) return;
    player = new YT.Player(el, {
      videoId: clip.video_id,
      playerVars: {
        start: Math.floor(start), playsinline: 1, rel: 0, modestbranding: 1,
        autoplay: opts.autoplay ? 1 : 0, mute: opts.muted ? 1 : 0, controls: 1,
      },
      events: {
        onReady: e => { if (opts.muted) e.target.mute(); if (opts.autoplay) e.target.playVideo(); tellDuration(); if (opts.onReady) opts.onReady(); },
        onStateChange: e => {
          if (e.data === YT.PlayerState.PLAYING) tellDuration();
          if (opts.onPlaying && e.data === YT.PlayerState.PLAYING) opts.onPlaying();
          if (e.data === YT.PlayerState.ENDED && opts.loop) again();
        },
      },
    });
    if (opts.loop && end != null) {
      timer = setInterval(() => {
        const t = api.getTime();
        if (t != null && t >= end && player.getPlayerState() === 1) again();
      }, 200);
    }
  });
  return api;
}

function facebookPlayer(container, clip, opts) {
  const href = clip.video_id ? `https://www.facebook.com/watch/?v=${clip.video_id}` : clip.url;
  const div = document.createElement('div');
  div.className = 'fb-video';
  div.setAttribute('data-href', href);
  div.setAttribute('data-width', 'auto');
  div.setAttribute('data-show-text', 'false');
  div.setAttribute('data-allowfullscreen', 'true');
  if (opts.autoplay) div.setAttribute('data-autoplay', 'true');
  const id = 'fbv-' + Math.random().toString(36).slice(2);
  div.id = id;
  container.appendChild(div);
  const fallback = setTimeout(() => {
    if (player) return;
    div.style.display = 'none';
    container.appendChild(openLink(clip, 'Facebook doesn\u2019t allow this reel to play inside other apps (usually because of its music).'));
  }, 7000);

  let player = null, timer = null, destroyed = false, sub = null, endSub = null, fbPausedAtStart = false;
  const start = opts.start ?? 0;
  const end = opts.end ?? null;
  const api = {
    canSeek: false,
    getTime: () => (player ? player.getCurrentPosition() : null),
    seekTo: s => player && player.seek(s),
    play: () => player && player.play(),
    pause: () => player && player.pause(),
    setMuted: m => player && (m ? player.mute() : player.unmute()),
    setLoops: n => lc.set(n),
    destroy: () => {
      destroyed = true; clearInterval(timer); clearTimeout(fallback);
      try { sub && sub.release && sub.release(); endSub && endSub.release && endSub.release(); } catch {}
    },
  };
  const lc = loopCounter(opts);
  const fbAgain = () => { if (lc.wrap()) { player.seek(start); player.play(); } else { player.pause(); player.seek(start); } };
  loadFacebook().then(FB => {
    if (destroyed) return;
    const onReady = msg => {
      if (msg.type !== 'video' || msg.id !== id || destroyed) return;
      player = msg.instance;
      api.canSeek = true;
      clearTimeout(fallback);
      if (opts.muted) player.mute(); else player.unmute();
      if (start) player.seek(start);
      if (opts.autoplay) player.play();
      endSub = player.subscribe('finishedPlaying', () => {
        if (opts.loop) fbAgain();
      });
      if (opts.loop && end != null) {
        timer = setInterval(() => {
          const t = player.getCurrentPosition();
          if (t >= end && !fbPausedAtStart) fbAgain();
        }, 250);
      }
    };
    FB.Event.subscribe('xfbml.ready', onReady);
    sub = { release: () => FB.Event.unsubscribe('xfbml.ready', onReady) };
    FB.XFBML.parse(container);
  });
  return api;
}

// A video file the user brought in (screen recording or saved video).
// Plays inline, loops exactly between start and end.
function filePlayer(container, clip, opts) {
  const v = document.createElement('video');
  // Built-in animations play without controls (tap to pause), and no video offers a download.
  v.playsInline = true; v.preload = 'auto'; v.controls = opts.controls !== false;
  v.muted = !!opts.muted;
  v.setAttribute('playsinline', '');
  v.setAttribute('controlsList', 'nodownload noremoteplayback');
  v.disablePictureInPicture = true;
  v.addEventListener('contextmenu', e => e.preventDefault());
  if (opts.controls === false) v.addEventListener('click', () => (v.paused ? v.play() : v.pause()).catch?.(() => {}));
  v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000';
  container.appendChild(v);
  const start = opts.start ?? 0, end = opts.end ?? null;
  let destroyed = false;
  const lc = loopCounter(opts);
  const fileAgain = () => { if (lc.wrap()) { v.currentTime = start; v.play().catch(() => {}); } else { v.pause(); v.currentTime = start; } };
  const onTime = () => {
    if (end != null && v.currentTime >= end && !v.paused) {
      if (opts.loop) fileAgain(); else v.pause();
    }
  };
  v.addEventListener('timeupdate', onTime);
  // timeupdate fires ~4x/s; check more often for tight loops
  const timer = setInterval(onTime, 100);
  v.addEventListener('ended', () => { if (opts.loop) fileAgain(); });
  v.addEventListener('loadedmetadata', () => {
    // Size the box to the video so wide animations aren't letterboxed in a tall frame.
    if (v.videoWidth && v.videoHeight) container.classList.toggle('landscape', v.videoWidth > v.videoHeight);
    if (opts.onDuration && isFinite(v.duration) && v.duration > 0) opts.onDuration(v.duration);
    if (start) v.currentTime = start;
    if (opts.autoplay) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
  });
  opts.resolveFile(clip.storage_path).then(url => { if (!destroyed && url) v.src = url; });
  return {
    canSeek: true,
    getTime: () => v.currentTime,
    seekTo: s => { v.currentTime = s; },
    play: () => v.play().catch(() => {}),
    pause: () => v.pause(),
    setMuted: m => { v.muted = m; },
    setLoops: n => lc.set(n),
    destroy: () => { destroyed = true; clearInterval(timer); v.pause(); v.removeAttribute('src'); v.load(); },
  };
}

function iframePlayer(container, src, clip, msg) {
  if (!src) {
    container.appendChild(openLink(clip, msg || 'This site can\u2019t be played inside the app.'));
  } else {
    const f = document.createElement('iframe');
    f.src = src;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    container.appendChild(f);
  }
  return { canSeek: false, getTime: () => null, seekTo() {}, play() {}, pause() {}, setMuted() {}, setLoops() {}, destroy() {} };
}

// On Android, a facebook.com link opens the Facebook app, whose Back button often
// lands in the Facebook feed. Opening it in Chrome instead means Back closes the
// tab and returns to Snipset.
export function chromeHref(url) {
  try {
    if (!/Android/i.test(navigator.userAgent) || !/^https:\/\//.test(url)) return url;
    const u = new URL(url);
    return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  } catch { return url; }
}

function openLink(clip, msg) {
  const d = document.createElement('div');
  d.className = 'player-fallback';
  if (clip.thumbnail_url) {
    d.style.background = `linear-gradient(rgba(0,0,0,.55), rgba(0,0,0,.75)), center / cover no-repeat url("${clip.thumbnail_url.replace(/"/g, '%22')}")`;
  }
  const inner = document.createElement('div');
  const p = document.createElement('p'); p.textContent = msg;
  const a = document.createElement('a');
  a.className = 'btn accent'; a.target = '_blank'; a.rel = 'noopener';
  a.dataset.external = '1';
  const android = /Android/i.test(navigator.userAgent);
  a.href = clip.platform === 'facebook' ? chromeHref(clip.url) : clip.url;
  a.textContent = clip.platform === 'facebook' ? (android ? 'Watch in Chrome' : 'Watch on Facebook') : 'Open original';
  inner.append(p, a);
  if (clip.platform === 'facebook') {
    const hint = document.createElement('div');
    hint.className = 'fallback-hint';
    hint.textContent = android ? 'Swipe back when you\u2019re done to return here.' : '';
    const app = document.createElement('a');
    app.href = clip.url; app.target = '_blank'; app.rel = 'noopener'; app.dataset.external = '1';
    app.className = 'fallback-alt'; app.textContent = 'Open the Facebook app instead';
    inner.append(hint, app);
  }
  d.appendChild(inner);
  return d;
}
