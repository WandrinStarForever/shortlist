import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=80';
import { findUrl, parseLink, parseTime, fmtTime, mountPlayer as mountRaw } from './players.js?v=80';
import { prepareVideo, makeThumbnail, takeShared } from './media.js?v=80';
import * as OFF from './offline.js?v=80';
import * as HEALTH from './native.js?v=80';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const todayIdx = () => (new Date().getDay() + 6) % 7; // 0 = Monday

const S = {
  session: null,
  cats: [], clips: [], exercises: [], workouts: [], items: [], schedule: [], folders: [], logs: [],
  tryEmbed: new Set(), // clips the user asked to try the blocked embed for
  picking: null, // Set of clip ids while building a routine from the library
  pickDay: null, // day to schedule the new routine on, when started from the Week tab
  loaded: false,
  player: null,
  play: null,
};

// ---------- video files ----------
const signed = new Map();
async function signedUrl(path) {
  const hit = signed.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from('videos').createSignedUrl(path, 6 * 3600);
  if (error) return null;
  signed.set(path, { url: data.signedUrl, exp: Date.now() + 5.5 * 3600 * 1000 });
  return data.signedUrl;
}
// Plays from the phone when the video was saved there; otherwise downloads it once and keeps it.
async function resolveFile(path) {
  const url = await OFF.videoUrl(path, signedUrl);
  if (!url) toast(navigator.onLine ? 'Couldn\u2019t load the video file' : 'This video isn\u2019t saved on your phone yet');
  return url;
}
const mountPlayer = (el, clip, opts = {}) => mountRaw(el, clip, { controls: !isLoopClip(clip), ...opts, resolveFile, onDuration: d => { noteDuration(clip, d); if (opts.onDuration) opts.onDuration(d); } });
// Remember a video's length the first time a player reports it, so lists can show times.
const isLoopClip = c => /^movekit\//.test(c.storage_path || '');
function noteDuration(clip, d) {
  const sec = Math.round(d);
  if (isLoopClip(clip)) return;
  if (!sec || (clip.duration_sec != null && Math.abs(clip.duration_sec - sec) < 2)) return;
  clip.duration_sec = sec;
  if (!canEdit(clip) || S.offline) return;
  sb.from('clips').update({ duration_sec: sec }).eq('id', clip.id).then(() => {}, () => {});
}
// Length of a chosen video file, read before uploading.
function fileDuration(file) {
  return new Promise(resolve => {
    try {
      const v = document.createElement('video'), url = URL.createObjectURL(file);
      const done = d => { URL.revokeObjectURL(url); resolve(d); };
      v.preload = 'metadata'; v.muted = true;
      v.onloadedmetadata = () => done(isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : null);
      v.onerror = () => done(null);
      setTimeout(() => done(null), 8000);
      v.src = url;
    } catch { resolve(null); }
  });
}

// Compress if needed, upload to private storage, and make a thumbnail.
async function uploadVideoFile(file, status = () => {}) {
  status('Preparing video\u2026');
  const ready = await prepareVideo(file, p => status(`Shrinking video\u2026 ${Math.round(p * 100)}%`));
  status('Uploading\u2026');
  const ext = (ready.name.match(/\.(\w+)$/) || [, 'mp4'])[1].toLowerCase();
  // Each household's files go in its own folder, which only that household can open.
  const me = S.session && S.session.user && S.session.user.id;
  const hh = (S.members || []).find(m => m.user_id === me);
  const path = `${hh ? hh.household_id + '/' : ''}${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from('videos').upload(path, ready, { contentType: ready.type || 'video/mp4' });
  if (error) throw new Error(error.message);
  let thumb = null;
  try {
    const t = await makeThumbnail(ready);
    const tp = `${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from('thumbs').upload(tp, t.blob, { contentType: 'image/jpeg' });
    if (!up.error) thumb = sb.storage.from('thumbs').getPublicUrl(tp).data.publicUrl;
  } catch {}
  return { path, thumb };
}

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const view = $('#view');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (arr, id) => arr.find(x => x.id === id);
const num = v => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>',
  logout: '<svg viewBox="0 0 24 24"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>',
  vol: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6"/></svg>',
  film: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M10 9l5 3-5 3z"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>',
};

// ---------- the three kinds of content: full videos, built-in exercises, exercise clips ----------
const SRC = {
  video: { label: 'Full video', short: 'Video', icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5l4.5 2.5-4.5 2.5z" fill="currentColor"/></svg>' },
  builtin: { label: 'Built-in exercise', short: 'Built-in', icon: '<svg viewBox="0 0 24 24"><path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12"/></svg>' },
  clip: { label: 'Exercise clip', short: 'Clip', icon: '<svg viewBox="0 0 24 24"><circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.5 8.5L20 18M8.5 15.5L20 6"/></svg>' },
  mine: { label: 'Your exercise', short: 'Yours', icon: '<svg viewBox="0 0 24 24"><path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12"/></svg>' },
};
// Which kind an exercise is: a whole video to follow along, a clip cut from a video, a built-in exercise, or one of yours.
function srcOf(ex) {
  const clip = ex && ex.clip_id && byId(S.clips, ex.clip_id);
  if (clip && !isLoopClip(clip)) return ex.start_sec == null && ex.end_sec == null ? 'video' : 'clip';
  return ex && ex.is_stock ? 'builtin' : 'mine';
}
const srcTag = (k, short) => `<span class="src src-${k}">${SRC[k].icon}${short ? SRC[k].short : SRC[k].label}</span>`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}

function setTitle(title, actions = '') {
  $('#page-title').textContent = title;
  $('#topbar-actions').innerHTML = actions;
  document.title = title === 'Snipset' ? 'Snipset' : `${title} · Snipset`;
}

function openSheet(html, onMount) {
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.hidden = false; $('#sheet-backdrop').hidden = false;
  sheet.onfocusin = e => {
    if (!e.target.matches('input:not([type=checkbox]):not([type=radio]), textarea')) return;
    setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350);
  };
  onMount && onMount(sheet);
  const first = sheet.querySelector('[autofocus]');
  first && setTimeout(() => first.focus(), 60);
}
function closeSheet() {
  $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#sheet').innerHTML = '';
}
$('#sheet-backdrop').addEventListener('click', closeSheet);

function confirmSheet(message, okLabel = 'Delete') {
  return new Promise(resolve => {
    openSheet(`
      <h3>${esc(message)}</h3>
      <div class="stack">
        <button class="btn block" style="background:var(--danger)" data-ok>${esc(okLabel)}</button>
        <button class="btn secondary block" data-cancel>Cancel</button>
      </div>`, sh => {
      sh.querySelector('[data-ok]').onclick = () => { closeSheet(); resolve(true); };
      sh.querySelector('[data-cancel]').onclick = () => { closeSheet(); resolve(false); };
    });
  });
}

async function q(promise, okMsg) {
  const { data, error } = await promise;
  if (error) { console.error(error); toast(error.message || 'Something went wrong'); throw error; }
  if (okMsg) toast(okMsg);
  return data;
}

function stopPlayer() {
  if (S.player) { try { S.player.destroy(); } catch {} S.player = null; }
}

// A thumbnail that fails to load (busy network, many at once) is tried again a few times.
document.addEventListener('error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.closest('.mini, .thumb')) return;
  const n = Number(img.dataset.retry || 0);
  if (n >= 4) return;
  img.dataset.retry = String(n + 1);
  const base = img.dataset.src0 || (img.dataset.src0 = img.src);
  setTimeout(() => { if (img.isConnected) img.src = base + (base.includes('?') ? '&' : '?') + 'r=' + (n + 1); }, 800 * (n + 1) * (n + 1));
}, true);
function thumbFor(clip) {
  return clip.thumbnail_url || (clip.platform === 'youtube' && clip.video_id ? `https://i.ytimg.com/vi/${clip.video_id}/hqdefault.jpg` : null);
}
function clipThumbHTML(clip, count) {
  const t = thumbFor(clip);
  return `<div class="thumb">
    ${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : `<div class="placeholder">${ICON.film}</div>`}
    <span class="badge">${esc(PLATFORM_LABEL[clip.platform] || clip.platform)}</span>
    ${count ? `<span class="count">${count} ex</span>` : ''}
  </div>`;
}
// Durations: under a minute as "45s", whole minutes as "20 min", otherwise "1:30".
function fmtLen(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}s`;
  return sec % 60 === 0 ? `${sec / 60} min` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
const fmtClock = sec => sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${sec}s`;
// Time entry as minutes + seconds; a hidden "seconds" input keeps the total for the form.
function timeFieldHTML(label, secs) {
  const m = secs ? Math.floor(secs / 60) : '', sx = secs ? secs % 60 : '';
  return `<div class="field">${label}<div class="time-in">
      <input class="input" name="tmin" type="number" inputmode="numeric" min="0" placeholder="min" value="${m === 0 && secs ? '' : m}" aria-label="Minutes">
      <span aria-hidden="true">:</span>
      <input class="input" name="tsec" type="number" inputmode="numeric" min="0" placeholder="sec" value="${sx === '' ? '' : sx}" aria-label="Seconds">
      <input type="hidden" name="seconds" value="${secs || ''}"></div></div>`;
}
document.addEventListener('input', e => {
  const box = e.target.closest && e.target.closest('.time-in');
  if (!box) return;
  const m = Number(box.querySelector('[name=tmin]').value) || 0, sx = Number(box.querySelector('[name=tsec]').value) || 0;
  box.querySelector('[name=seconds]').value = m || sx ? String(m * 60 + sx) : '';
});
// How long an exercise takes, without sets: its own time, else the part of the
// video it uses, else the whole video's length when it plays the whole video.
function exWorkSecs(ex) {
  if (!ex) return 0;
  if (ex.seconds) return ex.seconds;
  const clip = ex.clip_id && byId(S.clips, ex.clip_id);
  // Built-in animations are short loops, so their length says nothing about the exercise.
  const len = clip && !isLoopClip(clip) && clip.duration_sec;
  if (ex.end_sec != null) return Math.max(0, ex.end_sec - (ex.start_sec || 0));
  if (len) return Math.max(0, len - (ex.start_sec || 0));
  return 0;
}
// A whole video used as one time-based exercise: a follow-along workout, not a single move.
function isFollowAlong(ex) {
  const clip = ex && ex.clip_id && byId(S.clips, ex.clip_id);
  return !!clip && !isLoopClip(clip) && ex.end_sec == null && !ex.start_sec && (!ex.reps || ex.reps <= 1);
}
// Time of a video's exercises (each side counted twice).
function clipTime(c) {
  let t = 0;
  for (const ex of S.exercises.filter(e => e.clip_id === c.id)) t += exWorkSecs(ex) * (ex.each_side ? 2 : 1);
  return Math.round(t);
}
function exDose(x) {
  const parts = [];
  if (x.sets && x.sets > 1) parts.push(`${x.sets} sets`);
  if (x.reps) parts.push(`${x.reps} rep${x.reps === 1 ? '' : 's'}`);
  if (x.seconds) parts.push(fmtLen(x.seconds));
  if (x.each_side) parts.push('each side');
  return parts.join(' · ');
}
function rangeLabel(ex) {
  if (!ex.clip_id) return 'No video';
  if (ex.start_sec == null && ex.end_sec == null) return 'Whole video';
  return `${fmtTime(ex.start_sec ?? 0)}–${ex.end_sec != null ? fmtTime(ex.end_sec) : 'end'}`;
}

// ---------- data ----------
async function loadAll() {
  try { await loadOnline(); S.offline = false; }
  catch (e) {
    const snap = await OFF.loadSnapshot();
    if (!snap) throw e;
    await readQueue();
    Object.assign(S, { cats: snap.cats, clips: snap.clips, exercises: snap.exercises, workouts: snap.workouts,
      items: snap.items, schedule: snap.schedule, folders: snap.folders, logs: snap.logs, members: snap.members || [], household: snap.household || null, favs: new Set(snap.favs || []), favClips: new Set(snap.favClips || []), sessions: snap.sessions || [], loaded: true, offline: true });
    mergeQueued();
  }
  updateOfflineBar();
}
function snapshot() {
  const { cats, clips, exercises, workouts, items, schedule, folders, logs, members } = S;
  OFF.saveSnapshot({ cats, clips, exercises, workouts, items, schedule, folders, logs, members, household: S.household, favs: [...(S.favs || [])], favClips: [...(S.favClips || [])], sessions: (S.sessions || []).slice(0, 200) });
}
async function loadOnline() {
  await flushQueue();
  const [cats, clips, exercises, workouts, items, schedule, folders, logs, exClips, admin, members, favs, favClips, sessions, households] = await Promise.all([
    sb.from('categories').select('*').order('position'),
    sb.from('clips').select('*').order('created_at', { ascending: false }),
    sb.from('exercises').select('*').order('created_at'),
    sb.from('workouts').select('*').order('created_at'),
    sb.from('workout_items').select('*').order('position'),
    sb.from('schedule').select('*').order('position'),
    sb.from('folders').select('*').order('position'),
    sb.from('set_logs').select('*').order('performed_at', { ascending: false }).limit(5000),
    sb.from('exercise_clips').select('*'),
    sb.rpc('is_admin'),
    sb.from('household_members').select('*'),
    sb.from('favorites').select('exercise_id'),
    sb.from('favorite_clips').select('clip_id'),
    sb.from('workout_sessions').select('*').order('ended_at', { ascending: false }).limit(1000),
    sb.from('households').select('id,name'),
  ]);
  const err = [cats, clips, exercises, workouts, items, schedule, folders, logs].find(r => r.error);
  // Household's own videos for built-in exercises (older databases without the table just skip this).
  for (const o of (exClips.error ? [] : exClips.data)) {
    const ex = exercises.data.find(x => x.id === o.exercise_id);
    if (ex) { ex.clip_id = o.clip_id; if (o.start_sec != null) ex.start_sec = o.start_sec; ex._ownVideo = true; }
  }
  S.isAdmin = !admin.error && admin.data === true;
  S.members = members && !members.error ? members.data : [];
  S.household = households && !households.error ? (households.data[0] || null) : null;
  S.favs = new Set(favs && !favs.error ? favs.data.map(r => r.exercise_id) : []);
  S.favClips = new Set(favClips && !favClips.error ? favClips.data.map(r => r.clip_id) : []);
  S.sessions = sessions && !sessions.error ? sessions.data : [];
  if (err) throw err.error;
  S.folders = folders.data;
  S.logs = logs.data;
  S.cats = cats.data; S.clips = clips.data; S.exercises = exercises.data;
  S.workouts = workouts.data; S.items = items.data; S.schedule = schedule.data;
  S.loaded = true;
  mergeQueued();
  snapshot();
}

// ---------- offline ----------
let queue = [];
function mergeQueued() {
  for (const r of queue) if (!S.logs.some(l => l.id === r.id)) S.logs.unshift(r);
  S.logs.sort((a, b) => new Date(b.performed_at) - new Date(a.performed_at));
}
async function readQueue() {
  for (const r of await OFF.loadQueue()) if (!queue.some(x => x.id === r.id)) queue.push(r);
}
async function flushQueue() {
  await readQueue();
  if (!queue.length || !navigator.onLine) return;
  const rows = queue.map(({ _pending, ...r }) => r);
  const { error } = await sb.from('set_logs').upsert(rows);
  if (!error) {
    const n = queue.length; queue = []; await OFF.saveQueue(queue);
    S.logs.forEach(l => { delete l._pending; });
    toast(`Synced ${n} set${n === 1 ? '' : 's'} logged offline`);
  }
}
function updateOfflineBar() {
  const bar = $('#offline-bar'); if (!bar) return;
  const off = !navigator.onLine || S.offline;
  bar.hidden = !off && !queue.length;
  bar.textContent = off ? `Offline \u2014 saved videos still play${queue.length ? ` \u00b7 ${queue.length} set${queue.length === 1 ? '' : 's'} waiting to sync` : ''}`
    : `Syncing ${queue.length} set${queue.length === 1 ? '' : 's'}\u2026`;
}
window.addEventListener('online', async () => {
  updateOfflineBar();
  if (!S.session) return;
  try { await loadOnline(); S.offline = false; } catch {}
  updateOfflineBar();
});
window.addEventListener('offline', updateOfflineBar);
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.session || !navigator.onLine || (!S.offline && !queue.length)) return;
  try { await loadOnline(); S.offline = false; } catch {}
  updateOfflineBar();
});

const clipPathsFor = exIds => [...new Set(exIds.map(id => byId(S.exercises, id)).filter(Boolean)
  .map(ex => byId(S.clips, ex.clip_id)).filter(c => c && c.storage_path).map(c => c.storage_path))];
const workoutPaths = wid => clipPathsFor(S.items.filter(i => i.workout_id === wid).map(i => i.exercise_id));
// Built-in exercise animations (MoveKit files) belong to the exercise list, not to "my videos".
// Built-in example links (Snipset's picks) do show in Videos, with a badge.
const myClips = () => S.clips.filter(c => !(c.is_stock && c.storage_path));
// Built-in items are view-only except for admins.
const canEdit = row => !!row && (!row.is_stock || S.isAdmin);
const STOCK_BADGE = '<span class="stock-badge">Snipset</span>';
const allPaths = () => [...new Set(S.clips.filter(c => c.storage_path).map(c => c.storage_path))];

// One download at a time. Tapping the button again while it runs stops it.
let download = null;
async function downloadVideos(paths, btn, doneLabel) {
  if (download) { download.stop = true; if (btn) btn.textContent = 'Stopping\u2026'; return; }
  if (!paths.length) { toast('No video files to save \u2014 links to YouTube or Facebook can\u2019t be saved offline'); return; }
  if (!navigator.onLine) { toast('Connect to the internet to download'); return; }
  OFF.askToKeepStorage();
  const label = btn && btn.innerHTML;
  download = { stop: false, btn };
  const show = (d, n) => { const b = download && download.btn; if (b && b.isConnected) b.textContent = `Downloading\u2026 ${d} of ${n} \u00b7 tap to stop`; };
  show(0, paths.length);
  const r = await OFF.saveVideos(paths, signedUrl, show, () => download.stop);
  const b = download.btn; download = null;
  if (b && b.isConnected) b.innerHTML = doneLabel || label;
  if (r.stopped) toast(`Stopped \u2014 ${r.done} of ${paths.length} checked. Videos already saved stay on this phone.`);
  else toast(r.failed ? `${r.failed} video${r.failed === 1 ? '' : 's'} didn\u2019t download \u2014 try again` : 'Saved on this phone \u2713');
}
async function offlineStatus(paths) {
  let saved = 0; for (const p of paths) if (await OFF.isVideoSaved(p)) saved++;
  return saved;
}
// On Wi-Fi, quietly save today's routine so it plays at the gym.
async function autoSaveToday() {
  const c = navigator.connection;
  if (!navigator.onLine || (c && (c.type === 'cellular' || c.saveData))) return;
  const ids = S.schedule.filter(x => x.day_of_week === todayIdx()).map(x => x.workout_id);
  const paths = [...new Set(ids.flatMap(workoutPaths))];
  if (paths.length) OFF.saveVideos(paths, signedUrl);
}

// ---------- auth ----------
const EYE = {
  show: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  hide: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.6M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.5-.6 4.9-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3 3l18 18"/></svg>',
};
function renderAuth(mode = 'signin', errMsg = '', infoMsg = '') {
  setTitle('Snipset');
  $('#tabbar').hidden = true; $('#fab').hidden = true;
  view.innerHTML = `
    <div class="auth">
      <img class="logo" src="icons/icon-192.png" alt="">
      <h2>${mode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
      <p class="muted">Your saved workout videos, routines and weekly plan, in one place.</p>
      <form class="stack" id="auth-form" style="margin-top:18px">
        <label class="field">Email<input class="input" type="email" name="email" autocomplete="email" required></label>
        <label class="field">Password<span class="pw-wrap"><input class="input" type="password" name="password" minlength="6"
          autocomplete="${mode === 'signin' ? 'current-password' : 'new-password'}" required>
          <button type="button" class="pw-eye" id="pw-eye" aria-label="Show password" aria-pressed="false">${EYE.show}</button></span></label>
        ${errMsg ? `<div class="error">${esc(errMsg)}</div>` : ''}
        ${infoMsg ? `<div class="auth-info">${esc(infoMsg)}</div>` : ''}
        <button class="btn big block" type="submit">${mode === 'signin' ? 'Sign in' : 'Create account'}</button>
        ${mode === 'signin' ? '<button class="btn ghost" type="button" id="auth-forgot">Forgot password?</button><p class="small muted" style="text-align:center;margin:4px 0 0">Snipset is invite-only while we test it.</p>'
          : '<button class="btn ghost" type="button" id="auth-switch">Already have an account? Sign in</button>'}
      </form>
    </div>`;
  $('#pw-eye').onclick = () => {
    const inp = $('#auth-form [name=password]'), show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    const b = $('#pw-eye'); b.innerHTML = show ? EYE.hide : EYE.show;
    b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); b.setAttribute('aria-pressed', String(show));
    inp.focus();
  };
  const fg = $('#auth-forgot');
  if (fg) fg.onclick = async () => {
    const email = $('#auth-form [name=email]').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return renderAuth('signin', 'Type your email above first, then tap \u201cForgot password?\u201d.');
    fg.disabled = true; fg.textContent = 'Sending\u2026';
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: APP_URL });
    if (error) return renderAuth('signin', /rate|many/i.test(error.message) ? 'Too many emails sent just now. Wait a few minutes and try again.' : error.message);
    renderAuth('signin', '', `If ${email} has a Snipset account, we\u2019ve emailed it a link to choose a new password. Open the link on this phone; it works once and expires after an hour.`);
  };
  const sw2 = $('#auth-switch'); if (sw2) sw2.onclick = () => renderAuth(mode === 'signin' ? 'signup' : 'signin');
  $('#auth-form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const email = f.get('email').trim(), password = f.get('password');
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
    const res = mode === 'signin'
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password });
    btn.disabled = false;
    if (res.error) return renderAuth(mode, res.error.message);
    if (!res.data.session) return renderAuth('signin', 'Account created. Sign in to continue.');
  };
}

// ---------- router ----------
function route() {
  if (!S.session) return renderAuth();
  if (!S.loaded) { view.innerHTML = '<p class="muted">Loading…</p>'; return; }
  stopPlayer();
  stopPlayMode();
  closeSheet();
  view.onclick = null;
  const [name, arg, arg2] = location.hash.replace(/^#/, '').split('/').map(decodeURIComponent);
  if (name !== 'library' && name !== 'exercises') { S.picking = null; S.pickDay = null; S.pickTarget = null; }
  const tab = { clip: 'library', exercises: 'library', workout: 'workouts', log: 'history', play: '', today: 'home' }[name] ?? (name || 'home');
  document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  $('#tabbar').hidden = name === 'play';
  $('#fab').hidden = name !== 'library';
  document.body.classList.toggle('playing', name === 'play');
  document.body.classList.remove('picking');
  window.scrollTo(0, 0);
  switch (name) {
    case 'library': return renderLibrary(arg, arg2);
    case 'exercises': return renderExercises(arg);
    case 'clip': return renderClip(arg);
    case 'workouts': return renderWorkouts();
    case 'workout': return renderWorkout(arg);
    case 'week': return renderWeek();
    case 'play': return renderPlay(arg);
    case 'history': return renderHistory();
    case 'log': return renderLog(arg, arg2 || 'track');
    case 'help': return renderHelp();
    default: return renderHome();
  }
}
window.addEventListener('hashchange', route);

// Android back gesture (native app): close a sheet, else go back a screen; false = leave the app.
window.snipsetBack = () => {
  if (!$('#sheet').hidden) { closeSheet(); return true; }
  const h = location.hash || '#home';
  if (h === '#home' || h === '#') return false;
  const before = location.href;
  history.back();
  // Nothing to go back to inside the app (opened straight on this screen): go Home.
  setTimeout(() => { if (location.href === before) location.replace('#home'); }, 250);
  return true;
};
$('#fab').onclick = () => openAddSheet();

// ---------- Home ----------
const unit = () => localStorage.getItem('unit') || 'lb';
const toUnit = (w, from) => (w == null ? null : from === unit() ? Number(w) : from === 'kg' ? Number(w) / 0.45359237 : Number(w) * 0.45359237);
const round1 = v => Math.round(v * 10) / 10;
const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = key => {
  const today = dayKey(Date.now()), yest = dayKey(Date.now() - 864e5);
  if (key === today) return 'Today';
  if (key === yest) return 'Yesterday';
  const [y, m, d] = key.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  // Say whether it was this week or last week, so last Saturday isn't mistaken for today.
  const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - todayIdx());
  const lastMonday = new Date(monday); lastMonday.setDate(monday.getDate() - 7);
  const label = day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  if (day < monday && day >= lastMonday) return `Last ${label}`;
  return label;
};
function fmtDur(s) { s = Math.round(s); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s}s`; }
function fmtSet(l) {
  const w = l.weight != null ? `${round1(Number(l.weight))} ${l.unit}` : '';
  if (l.seconds) return (w ? w + ' \u00b7 ' : '') + fmtDur(l.seconds);
  if (w && l.reps) return `${w} \u00d7 ${l.reps}`;
  if (l.reps) return `${l.reps} rep${l.reps === 1 ? '' : 's'}`;
  return w || '\u2014';
}
const isTimed = x => !!x.seconds && !x.reps;

const HOME_ICONS = {
  exercises: '<svg viewBox="0 0 24 24"><path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10"/></svg>',
  videos: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>',
  routines: '<svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  week: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg>',
  log: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  recipes: '<svg viewBox="0 0 24 24"><path d="M6 13.9A4 4 0 1 1 8 6a5 5 0 0 1 8 0 4 4 0 1 1 2 7.9V20H6z"/><path d="M6 17h12"/></svg>',
  add: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};

// ---------- who's signed in ----------
const myId = () => (S.session && S.session.user && S.session.user.id) || '';
const myEmail = () => (S.session && S.session.user && S.session.user.email) || '';
const myMember = () => (S.members || []).find(m => m.user_id === myId());
const myName = () => (myMember() && myMember().display_name) || '';
const myInitial = () => ((myName() || myEmail() || '?').trim()[0] || '?').toUpperCase();
function householdLine() {
  const others = (S.members || []).filter(m => m.user_id !== myId());
  const names = others.map(m => m.display_name || 'one other person');
  const who = !others.length ? 'just you' : 'you and ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.slice(-1) : names[0]);
  return `${S.household && S.household.name ? esc(S.household.name) + ' \u00b7 ' : ''}${esc(who)}`;
}
function accountCardHTML() {
  return `<div class="acct-card">
    <div class="avatar lg" aria-hidden="true">${esc(myInitial())}</div>
    <div class="grow">
      <div class="acct-name">${myName() ? esc(myName()) : '<span class="muted">No name yet</span>'}
        <button type="button" class="link-btn" id="acct-edit-name">${myName() ? 'Edit' : 'Add your name'}</button></div>
      <div class="sub">${esc(myEmail())}</div>
      <div class="sub">Household: ${householdLine()} <button type="button" class="link-btn" id="acct-edit-hh">Rename</button></div>
      <div class="acct-badges"><span class="plan-badge">Beta tester \u00b7 free during testing</span>${S.isAdmin ? '<span class="plan-badge admin">Admin</span>' : ''}</div>
    </div></div>`;
}
function nameSheet(kind) {
  const isHH = kind === 'household';
  const cur = isHH ? (S.household && S.household.name) || '' : myName();
  openSheet(`<h3>${isHH ? 'Household name' : 'Your name'}</h3>
    <p class="small muted" style="margin-top:-4px">${isHH ? 'Everyone in your household sees this name.' : 'Shown to people in your household, for example \u201cby ' + esc(cur || 'Carole') + '\u201d on routines you make.'}</p>
    <form class="stack" id="name-form">
      <input class="input" name="n" maxlength="40" value="${esc(cur)}" placeholder="${isHH ? 'e.g. The Smiths' : 'First name'}" required>
      <div class="error" id="name-err" hidden></div>
      <button class="btn block" type="submit">Save</button>
    </form>`, sh => {
    const f = sh.querySelector('#name-form'), inp = f.elements.n; inp.focus(); inp.select();
    f.onsubmit = async e => {
      e.preventDefault();
      const v = inp.value.trim(); if (!v) return;
      const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      const { error } = await sb.rpc(isHH ? 'set_my_household_name' : 'set_my_display_name', { new_name: v });
      btn.disabled = false;
      if (error) { const er = sh.querySelector('#name-err'); er.textContent = /function|schema cache/i.test(error.message) ? 'This can\u2019t be saved yet: the database needs a small update (supabase/account_names.sql).' : error.message; er.hidden = false; return; }
      if (isHH) { if (S.household) S.household.name = v; else S.household = { name: v }; }
      else { const m = myMember(); if (m) m.display_name = v; }
      closeSheet(); toast('Saved'); route(); settingsSheet();
    };
  });
}

function renderHome() {
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  setTitle(hello, `<button class="avatar" id="me-btn" title="${esc(myName() ? myName() + ' \u00b7 ' + myEmail() : myEmail())}" aria-label="Account: ${esc(myEmail())}">${esc(myInitial())}</button><button class="icon-btn" id="settings" aria-label="Settings">${HOME_ICONS.gear}</button>`);
  $('#settings').onclick = settingsSheet;
  $('#me-btn').onclick = settingsSheet;
  const d = todayIdx();
  const resume = loadPlayState();
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const planned = S.schedule.filter(s => s.day_of_week === d).map(s => byId(S.workouts, s.workout_id)).filter(Boolean);
  const weekStart = new Date(); weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - todayIdx());
  const weekLogs = S.logs.filter(l => new Date(l.performed_at) >= weekStart);
  const weekSess = (S.sessions || []).filter(x => new Date(x.ended_at) >= weekStart);
  const daysTrained = new Set([...weekLogs.map(l => dayKey(l.performed_at)), ...weekSess.map(x => dayKey(x.ended_at))]).size;
  const plannedDays = new Set(S.schedule.map(s => s.day_of_week)).size;
  // Only videos the household saved itself (Snipset examples weren't "saved" by them).
  const recent = myClips().filter(c => c.category !== 'Recipes' && !c.is_stock).slice(0, 3);
  view.innerHTML = `
    <p class="muted" style="margin:0 2px 12px">${esc(date)}</p>
    ${getStartedHTML()}
    ${(() => {
      const r = resume;
      const rw = r && byId(S.workouts, r.wid);
      if (!rw) return '';
      const all = buildSteps(rw.id);
      const stp = all.slice(r.i).find(x => x.kind === 'work') || all[r.i];
      const where = stp && stp.exNo ? `Exercise ${stp.exNo} of ${stp.exTotal}` : `Step ${r.i + 1} of ${r.total}`;
      const nSets = Object.keys(r.logged || {}).length;
      return `<section class="paused-card"><div class="grow">
          <div class="paused-label">\u23F8 Workout paused</div>
          <div class="paused-title">${esc(rw.name)}</div>
          <div class="paused-sub">${where} \u00b7 ${nSets ? `${nSets} set${nSets === 1 ? '' : 's'} logged` : 'no sets logged yet'}</div></div>
        <div class="paused-actions"><a class="btn accent" href="#play/${rw.id}">${ICON.play} Resume</a>
          <button class="link-btn" id="discard-resume">Discard</button></div></section>`;
    })()}
    <section class="hero">
      <div class="hero-label">Today\u2019s plan</div>
      ${planned.length ? planned.map(w => {
        const st = workoutStats(w);
        const todayKey = dayKey(Date.now());
        const doneSets = S.logs.filter(l => l.workout_id === w.id && dayKey(l.performed_at) === todayKey).length;
        const inProgress = resume && resume.wid === w.id;
        if (finishedOn(w.id, todayKey) && !inProgress) {
          return `<div class="hero-row done"><div class="grow"><div class="hero-title">\u2713 ${esc(w.name)}</div>
            <div class="hero-sub">Done today${doneSets ? ` \u00b7 ${doneSets} set${doneSets === 1 ? '' : 's'} logged` : ''}</div></div>
            <a class="btn secondary hero-done-btn" href="#history">Progress</a></div>
            <a class="hero-again" href="#play/${w.id}">Do it again</a>`;
        }
        if (inProgress) return '';
        return `<div class="hero-row"><div class="grow"><div class="hero-title">${esc(w.name)}</div>
          <div class="hero-sub">${esc(routineCountLabel(w))} \u00b7 ${durLabel(st)}</div></div>
          ${st.count ? `<a class="btn accent" href="#play/${w.id}">${ICON.play} Start</a>` : `<a class="btn secondary" href="#workout/${w.id}">Add exercises</a>`}</div>`;
      }).join('') || '<div class="hero-sub">Finish your unfinished workout above.</div>' : `<div class="hero-title">Nothing planned today</div>
        <div class="hero-sub">Pick a routine to do now, or plan your week.</div>
        <div class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap">
          ${S.workouts.length ? '<a class="btn accent" href="#workouts">Choose a routine</a>' : '<button class="btn accent" type="button" id="hero-build">Build a routine</button>'}
          <a class="btn ghost hero-ghost" href="#week">Plan your week</a></div>`}
    </section>
    <section class="week-card">
      <div class="row spread"><span class="wk-label">This week</span>
        <span class="wk-sum">${plannedDays ? `${daysTrained} of ${plannedDays} planned day${plannedDays === 1 ? '' : 's'}` : `${daysTrained} day${daysTrained === 1 ? '' : 's'} trained`} \u00b7 ${weekLogs.length} set${weekLogs.length === 1 ? '' : 's'}</span></div>
      <div class="wk-days">${DAYS.map((dn, i) => {
        const key = (() => { const x = new Date(weekStart); x.setDate(x.getDate() + i); return dayKey(x.getTime()); })();
        const trained = trainedOn(key);
        const plan = S.schedule.some(s => s.day_of_week === i);
        const cls = trained ? 'done' : i === d ? 'today' : plan ? 'plan' : '';
        return `<a class="wk-day ${cls}" href="#week" title="${dn}"><span>${dn[0]}</span><i>${trained ? '\u2713' : i === d ? '\u25B6' : plan ? '\u2022' : ''}</i></a>`;
      }).join('')}</div>
    </section>
    <div class="quick-row">
      <button type="button" class="quick" id="home-add"><span class="mt-icon">${HOME_ICONS.add}</span><span><b>Save a video</b><small>Link or file</small></span></button>
      <button type="button" class="quick" id="home-build"><span class="mt-icon">${HOME_ICONS.routines}</span><span><b>Build a routine</b><small>Videos, exercises, clips</small></span></button>
    </div>
    <button type="button" class="btn ghost block" id="home-log" style="margin-top:4px">${HOME_ICONS.log} Log a set for any exercise</button>
    ${recent.length ? `<div class="row spread" style="margin-top:14px"><h2 style="margin:0">Recently saved</h2><a href="#library" class="small view-all">View all</a></div>
    <div class="list" style="margin-top:8px">${recent.map(c => {
      const t = thumbFor(c); const exs = S.exercises.filter(x => x.clip_id === c.id), n = exs.length;
      const len = clipTime(c), fa = n === 1 && isFollowAlong(exs[0]);
      return `<a class="item" href="#clip/${c.id}"><div class="mini ${t ? '' : 'novid'}">${t ? `<img src="${esc(t)}" alt="">` : ''}</div>
        <div class="grow"><div class="title">${esc(c.title || 'Untitled')}</div>
        <div class="sub">${esc(c.category)}${clipCuts(c).length ? ` \u00b7 ${clipCuts(c).length} exercise clip${clipCuts(c).length === 1 ? '' : 's'}` : fa || n ? ' \u00b7 Full video' : ''}${len && !clipCuts(c).length ? ` \u00b7 ${fmtLen(len)}` : ''}</div></div></a>`;
    }).join('')}</div>` : ''}`;
  view.querySelectorAll('.hero-again').forEach(a => a.addEventListener('click', clearPlayState));
  wireGetStarted();
  const dr = $('#discard-resume'); if (dr) dr.onclick = async () => {
    if (!(await confirmSheet('Discard the paused workout? Sets you already logged are kept.', 'Discard'))) return;
    clearPlayState(); renderHome();
  };
  $('#home-log').onclick = () => chooseExerciseSheet('Log a set', x => (location.hash = `#log/${x.id}`));
  $('#home-add').onclick = () => openAddSheet();
  $('#home-build').onclick = () => startPick(null);
  const hb = $('#hero-build'); if (hb) hb.onclick = () => startPick(null);
}

// ---------- Getting started ----------
// A checklist on Home for new people: each step ticks itself when it's been done.
const gsKey = () => 'gsHidden:' + ((S.session && S.session.user && S.session.user.id) || '');
// "Start over" remembers what already existed, so the steps only tick for things done after it.
const gsBaseKey = () => 'gsBase:' + ((S.session && S.session.user && S.session.user.id) || '');
function gsBaseline() { try { return JSON.parse(localStorage.getItem(gsBaseKey()) || 'null'); } catch { return null; } }
function restartGetStarted() {
  const base = { t: Date.now(), clips: myClips().map(c => c.id), workouts: S.workouts.map(w => w.id), schedule: S.schedule.map(x => x.id), exercises: S.exercises.map(x => x.id) };
  try { localStorage.setItem(gsBaseKey(), JSON.stringify(base)); localStorage.removeItem(gsKey()); localStorage.removeItem(welKey()); } catch {}
}
// ---------- Welcome (new people only) ----------
// Home shows this until the person builds their own routine or closes it. Nothing here is required.
function welcomeState() {
  const b = gsBaseline();
  const isNew = (list, id) => !b || !(b[list] || []).includes(id);
  const me = myId();
  const own = S.workouts.filter(w => !w.is_stock && isNew('workouts', w.id) && (!w.created_by || w.created_by === me));
  const kinds = new Set(own.flatMap(w => S.items.filter(i => i.workout_id === w.id).map(i => srcOf(byId(S.exercises, i.exercise_id) || {}))));
  return {
    built: own.length > 0,
    video: myClips().some(c => !c.is_stock && isNew('clips', c.id)),
    builtin: kinds.has('builtin'),
    clip: S.exercises.some(x => !x.is_stock && srcOf(x) === 'clip' && (!b || !(b.exercises || []).includes(x.id))),
  };
}
// How the welcome shows: 'open' (full card), 'min' (a one-line bar to bring it back) or 'off'.
// New people get it open; once they've built a routine it tucks itself into the bar rather than vanishing.
// People who already had routines before ever seeing it keep their usual Home.
const welKey = () => 'welState:' + myId();
const welSeenKey = () => 'welSeen:' + myId();
function welMode() {
  let st = null, seen = false, legacyHidden = false;
  try { st = localStorage.getItem(welKey()); seen = localStorage.getItem(welSeenKey()) === '1'; legacyHidden = localStorage.getItem(gsKey()) === '1'; } catch {}
  if (st === 'off' || st === 'open' || st === 'min') return st;
  if (legacyHidden) return 'off';
  if (!welcomeState().built) return 'open';
  return seen ? 'min' : 'off';
}
const setWel = m => { try { if (m) localStorage.setItem(welKey(), m); else localStorage.removeItem(welKey()); localStorage.removeItem(gsKey()); } catch {} };
function getStartedHTML() {
  const mode = welMode();
  if (mode === 'off') return '';
  if (mode === 'min') return `<section class="wel-mini" aria-label="Welcome">
    <button type="button" class="wel-mini-show" id="wel-show"><span class="wel-mini-ic">${SRC.video.icon}${SRC.builtin.icon}${SRC.clip.icon}</span>
      <span class="grow"><b>Three ways to build a workout</b><small>Show the welcome</small></span></button>
    <button class="icon-btn" id="wel-off" aria-label="Remove the welcome from Home">${ICON.x}</button></section>`;
  try { localStorage.setItem(welSeenKey(), '1'); } catch {}
  const st = welcomeState();
  const opt = (k, ic, title, sub) => `<button type="button" class="wel-opt" data-wel="${k}">
      <span class="wel-ic src-${ic}">${SRC[ic].icon}</span>
      <span class="grow"><b>${title}</b><small>${sub}</small></span>
      <span class="wel-go">${st[k] ? '\u2713' : '\u203A'}</span></button>`;
  return `<section class="card welcome" aria-label="Welcome">
    <div class="row spread"><div class="wel-kicker">Welcome to Snipset</div>
      <button class="btn ghost wel-hide" id="gs-hide" aria-label="Hide the welcome">Hide \u2303</button></div>
    <h2 class="wel-title">Three ways to build your workout</h2>
    <p class="wel-lead">Use whole videos, built-in exercises, or clips of the moves you like \u2014 and mix them in one routine.</p>
    <button type="button" class="wel-intro" id="wel-intro"><span class="wel-play">${ICON.play}</span><span><b>See how Snipset works</b><small>30-second overview</small></span></button>
    <div class="wel-opts">
      ${opt('video', 'video', 'Use a workout video', 'Save a video and follow it from start to finish.')}
      ${opt('builtin', 'builtin', 'Build with exercises', 'Choose from hundreds of animated exercises.')}
      ${opt('clip', 'clip', 'Clip moves from videos', 'Cut out the moves you like and reuse them.')}
    </div>
    <button type="button" class="link-btn wel-try" data-wel="try">Just want to move? Try a ready-made routine \u2192</button>
  </section>`;
}
function wireGetStarted() {
  const go = {
    video: () => openAddSheet(),
    builtin: () => startPick(null),
    clip: () => {
      const v = myClips().find(c => !c.is_stock && c.category === 'Workout' && canSplitOrCut(c));
      if (v) { location.hash = `#clip/${v.id}`; setTimeout(() => toast('Tap \u201cCreate an exercise clip\u201d'), 400); }
      else { toast('Save a workout video first, then clip the moves you like'); openAddSheet(); }
    },
    try: () => (location.hash = '#workouts'),
  };
  view.querySelectorAll('[data-wel]').forEach(b => b.onclick = () => go[b.dataset.wel]());
  const wi = $('#wel-intro'); if (wi) wi.onclick = () => introOverlay();
  const h = $('#gs-hide'); if (h) h.onclick = () => { setWel('min'); renderHome(); };
  const sw = $('#wel-show'); if (sw) sw.onclick = () => { setWel('open'); renderHome(); };
  const off = $('#wel-off'); if (off) off.onclick = () => { setWel('off'); renderHome(); toast('Bring it back any time: Settings \u2192 See Snipset as a new user'); };
}
const canSplitOrCut = c => !!c && !isLoopClip(c) && c.platform !== 'facebook' || !!(c && c.storage_path);

// ---------- 30-second overview (placeholder for the intro video) ----------
function introOverlay() {
  document.querySelectorAll('.intro').forEach(x => x.remove());
  // A built-in animation for the "press Start" scene: a side plank if there is one.
  const demo = (() => {
    const has = x => { const c = x.clip_id && byId(S.clips, x.clip_id); return c && isLoopClip(c) && thumbFor(c) ? { name: x.name, t: thumbFor(c) } : null; };
    const stock = S.exercises.filter(x => x.is_stock);
    return stock.filter(x => /side plank/i.test(x.name)).map(has).find(Boolean) || stock.filter(x => /plank|squat/i.test(x.name)).map(has).find(Boolean) || { name: 'Side plank', t: '' };
  })();
  const thumb = demo.t;
  const scenes = [
    { say: 'Great workouts are everywhere.', html: `<div class="in-tiles">${['Yoga flow', 'Dumbbells', 'HIIT', 'Mobility'].map((t, i) => `<div class="in-tile t${i}"><span>${ICON.play}</span><b>${t}</b></div>`).join('')}</div>` },
    { say: 'Snipset keeps the ones you love in one library.', html: `<div class="in-lib"><div class="in-lib-h">Your library</div>${['Yoga flow', 'Dumbbell workout', 'Mobility'].map((t, i) => `<div class="in-row r${i}">${SRC.video.icon}<span>${t}</span></div>`).join('')}</div>` },
    { say: 'Then use them three ways.', html: `<div class="in-three">
        <div class="in-card c0"><span class="wel-ic src-video">${SRC.video.icon}</span><b>Whole video</b><small>Follow along start to finish</small></div>
        <div class="in-card c1"><span class="wel-ic src-builtin">${SRC.builtin.icon}</span><b>Built-in exercises</b><small>Hundreds of animations</small></div>
        <div class="in-card c2"><span class="wel-ic src-clip">${SRC.clip.icon}</span><b>Exercise clips</b><small>Just the moves you like</small></div></div>` },
    { say: 'Mix them into a routine that\u2019s yours.', html: `<div class="in-routine"><div class="in-rt-h">My morning routine</div>
        <div class="in-row r0">${srcTag('video', true)}<span>Standing mobility</span><i>\u2713</i></div>
        <div class="in-row r1">${srcTag('builtin', true)}<span>Side plank</span><i>\u2713</i></div>
        <div class="in-row r2">${srcTag('clip', true)}<span>Hip rotation</span><i>\u2713</i></div></div>` },
    { say: 'Press Start, follow along, and track your progress.', html: `<div class="in-play">${thumb ? `<img src="${esc(thumb)}" alt="">` : `<div class="in-noimg">${SRC.builtin.icon}</div>`}
        <b>${esc(demo.name)}</b><div class="in-timer" id="in-timer">00:30</div><small>Exercise 2 of 3</small></div>` },
    { say: '', html: `<div class="in-end"><div class="in-logo">Snipset</div><div class="in-tag">Your inspiration. Your workout.</div><small>Save it. Shape it. Do it.</small></div>` },
  ];
  const el = document.createElement('div');
  el.className = 'intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'How Snipset works');
  el.innerHTML = `<div class="intro-top"><div class="intro-dots">${scenes.map((_, i) => `<i data-d="${i}"></i>`).join('')}</div>
      <button class="icon-btn intro-x" aria-label="Close">${ICON.x}</button></div>
    <div class="intro-stage">${scenes.map((x, i) => `<div class="intro-scene" data-s="${i}">${x.html}</div>`).join('')}</div>
    <p class="intro-say" aria-live="polite"></p>
    <div class="intro-btns"><button class="btn ghost" id="in-replay" hidden>\u21BB Replay</button><button class="btn accent" id="in-next">Next</button></div>
    <p class="small intro-note">Placeholder for the intro video.</p>`;
  document.body.appendChild(el);
  const say = el.querySelector('.intro-say'), next = el.querySelector('#in-next'), replay = el.querySelector('#in-replay');
  let i = -1, timer = null, tick = null;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = n => {
    i = n; clearTimeout(timer); clearInterval(tick);
    el.querySelectorAll('.intro-scene').forEach(s => s.classList.toggle('on', Number(s.dataset.s) === i));
    el.querySelectorAll('[data-d]').forEach(d => d.classList.toggle('on', Number(d.dataset.d) <= i));
    say.textContent = scenes[i].say;
    const last = i === scenes.length - 1;
    next.textContent = last ? 'Get started' : 'Next'; replay.hidden = !last;
    if (i === 4) { let t = 30; const tm = el.querySelector('#in-timer'); tick = setInterval(() => { t = Math.max(0, t - 1); if (tm) tm.textContent = `00:${String(t).padStart(2, '0')}`; }, 1000); }
    if (!last && !reduce) timer = setTimeout(() => show(i + 1), i === 2 || i === 3 ? 6500 : 5000);
  };
  const close = () => { clearTimeout(timer); clearInterval(tick); el.remove(); };
  next.onclick = () => (i === scenes.length - 1 ? close() : show(i + 1));
  replay.onclick = () => show(0);
  el.querySelector('.intro-x').onclick = close;
  el.querySelector('.intro-stage').onclick = () => { if (i < scenes.length - 1) show(i + 1); };
  show(0);
}

function renderHelp() {
  setTitle('How Snipset works');
  view.innerHTML = `<div class="stack help">
    <button type="button" class="wel-intro" id="help-intro"><span class="wel-play">${ICON.play}</span><span><b>Watch the overview</b><small>30 seconds</small></span></button>
    <section class="card help-hero">
      <h2 style="margin-top:0">Three ways to work out. One routine.</h2>
      <div class="help-three">
        <div><span class="wel-ic src-video">${SRC.video.icon}</span><b>Full videos</b><small>Save a workout video and follow it from start to finish.</small></div>
        <div><span class="wel-ic src-builtin">${SRC.builtin.icon}</span><b>Built-in exercises</b><small>Hundreds of animated exercises, grouped by muscle.</small></div>
        <div><span class="wel-ic src-clip">${SRC.clip.icon}</span><b>Exercise clips</b><small>Cut just the moves you like out of your videos.</small></div>
      </div>
      <div class="help-arrow" aria-hidden="true">\u2193</div>
      <div class="help-routine"><div class="in-rt-h">Your routine</div>
        <div class="in-row">${srcTag('video', true)}<span>Morning stretch</span></div>
        <div class="in-row">${srcTag('builtin', true)}<span>Side plank</span></div>
        <div class="in-row">${srcTag('clip', true)}<span>Alternating sit-through</span></div></div>
    </section>
    <section class="card help-tabs">
      <div><b>Library</b><span>Your saved videos, and all exercises: built-in ones and your clips.</span></div>
      <div><b>Routines</b><span>Your workouts, mixed from any of them.</span></div>
      <div><b>Plan</b><span>Which routines you\u2019ll do on which days.</span></div>
      <div><b>Progress</b><span>What you\u2019ve actually done.</span></div>
    </section>
    <details class="card help-more"><summary><b>Detailed instructions</b></summary>
      <h3>Save videos</h3>
      <p>On Android, share a reel or video from Instagram, TikTok, YouTube or Facebook and pick <b>Snipset</b>. Or tap <b>+</b> in the Library and paste the link.</p>
      <p class="small muted">Some reels (often ones with licensed music) only play in their own app. You can open the original from Snipset, or attach a video file you own or have permission to use.</p>
      <h3>Use a whole video, or clip exercises from it</h3>
      <p>Open a video. <b>Use the whole video</b> adds it to a routine to follow along. <b>Create an exercise clip</b> cuts out one move (a start and end point) to use on its own.</p>
      <h3>Built-in exercises</h3>
      <p>Library \u2192 <b>Exercises</b> has hundreds of animated exercises. Tap the \u2606 to keep favorites at the top, and use <b>Filter</b> to show only the equipment you have.</p>
      <h3>Build a routine</h3>
      <ol><li><b>Choose</b> \u2014 tap <b>Build routine</b> and pick from full videos, built-in exercises and your exercise clips.</li>
        <li><b>Set up</b> \u2014 put them in order and set sets, reps or time, and rest.</li>
        <li><b>Save</b> \u2014 name it, pick days if you like, then save or start right away.</li></ol>
      <p class="small muted">Or start from a ready-made Snipset routine and tap <b>Copy to my routines</b> to change it.</p>
      <h3>Work out</h3>
      <p>Tap <b>Start</b>. Snipset plays each item with a timer and logs your sets as you go. If you stop part-way, Home lets you resume.</p>
      <h3>Plan and track</h3>
      <p><b>Plan</b> sets which routines repeat on which days. <b>Progress</b> shows your workouts, consistency and how each exercise is going.</p>
    </details>
    <button class="btn secondary block" id="gs-show">Show the welcome on Home again</button>
    <button class="btn ghost block" id="gs-restart">Start the welcome over, as if new</button>
    <p class="small muted" style="text-align:center;margin-top:-6px">Nothing is deleted: the ticks come back as you do things from now on.</p>
  </div>`;
  $('#help-intro').onclick = () => introOverlay();
  $('#gs-show').onclick = () => { setWel('open'); location.hash = '#home'; };
  $('#gs-restart').onclick = () => { restartGetStarted(); location.hash = '#home'; };
}

const APP_URL = 'https://snipset.app/';
// kind: 'change' (from Settings), 'recovery' (forgot-password link) or 'invite' (first sign-in from an invitation).
function passwordSheet(kind = 'change') {
  const head = { change: 'Change password', recovery: 'Choose a new password', invite: 'Welcome! Choose your password' }[kind];
  const lead = kind === 'invite' ? 'You\u2019ll use this with your email to sign in to Snipset.'
    : kind === 'recovery' ? 'You\u2019re signed in from the reset link. Pick a new password to finish.' : '';
  openSheet(`<h3>${head}</h3>${lead ? `<p class="small muted" style="margin-top:-4px">${lead}</p>` : ''}
    <form class="stack" id="pw-form">
      <label class="field">New password<input class="input" type="password" name="p1" minlength="6" autocomplete="new-password" required></label>
      <label class="field">Type it again<input class="input" type="password" name="p2" minlength="6" autocomplete="new-password" required></label>
      <label class="row small" style="gap:8px"><input type="checkbox" id="pw-show"> Show passwords</label>
      <div class="error" id="pw-err" hidden></div>
      <button class="btn block" type="submit">Save password</button>
    </form>`, sh => {
    const f = sh.querySelector('#pw-form'), err = sh.querySelector('#pw-err');
    sh.querySelector('#pw-show').onchange = e => f.querySelectorAll('input.input').forEach(i => i.type = e.target.checked ? 'text' : 'password');
    f.onsubmit = async e => {
      e.preventDefault();
      const p1 = f.elements.p1.value, p2 = f.elements.p2.value;
      const fail = m => { err.textContent = m; err.hidden = false; };
      if (p1.length < 6) return fail('Use at least 6 characters.');
      if (p1 !== p2) return fail('The two passwords don\u2019t match.');
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Saving\u2026';
      const { error } = await sb.auth.updateUser({ password: p1 });
      btn.disabled = false; btn.textContent = 'Save password';
      if (error) return fail(/different from the old/i.test(error.message) ? 'That\u2019s your current password. Choose a different one.'
        : /session|expired|jwt/i.test(error.message) ? 'Your sign-in has expired. Sign out, sign in again, then change your password.' : error.message);
      closeSheet(); toast('Password saved');
    };
  });
}

// A link from a Snipset email (password reset or invitation) lands here with sign-in details after the #.
async function readAuthLink() {
  const h = location.hash.slice(1);
  if (!/(^|&)(access_token|error_code|error)=/.test(h)) return null;
  const p = new URLSearchParams(h);
  history.replaceState(null, '', location.pathname + location.search);
  if (p.get('error') || p.get('error_code')) return { error: /expired|invalid/i.test(p.get('error_description') || p.get('error_code') || '')
    ? 'That link has expired or was already used. Tap \u201cForgot password?\u201d to get a new one.' : (p.get('error_description') || 'That link didn\u2019t work.').replace(/\+/g, ' ') };
  const { error } = await sb.auth.setSession({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
  if (error) return { error: 'That link has expired or was already used. Tap \u201cForgot password?\u201d to get a new one.' };
  return { kind: p.get('type') === 'invite' ? 'invite' : p.get('type') === 'recovery' ? 'recovery' : null };
}

function settingsSheet() {
  const email = (S.session && S.session.user && S.session.user.email) || '';
  openSheet(`<h3>Settings</h3>
    <div class="stack">
      ${accountCardHTML()}
      <button class="btn secondary block" id="open-intro">\u25B6 Watch the 30-second overview</button>
      <a class="btn secondary block" href="#help" id="open-help">How Snipset works</a>
      <button class="btn secondary block" id="replay-new">See Snipset as a new user</button>
      <div><div class="small muted" style="font-weight:700;margin-bottom:6px">Weight unit</div>
        <div class="seg"><button data-u="lb" class="${unit() === 'lb' ? 'on' : ''}">lb</button><button data-u="kg" class="${unit() === 'kg' ? 'on' : ''}">kg</button></div></div>
      <div><div class="small muted" style="font-weight:700;margin-bottom:6px">Offline videos</div>
        <p class="small muted" style="margin:0 0 8px" id="off-info">Checking\u2026</p>
        <button class="btn secondary block" id="off-all">Download all exercise videos</button>
        <button class="btn ghost block" id="off-clear" style="margin-top:6px">Remove downloaded videos</button></div>
      ${HEALTH.isNative() ? `<div><div class="small muted" style="font-weight:700;margin-bottom:6px">Google Health (Fitbit)</div>
        <p class="small muted" style="margin:0 0 8px" id="gh-info">Checking\u2026</p>
        <button class="btn secondary block" id="gh-connect" hidden>Connect Google Health</button>
        <button class="btn ghost block" id="gh-settings" style="margin-top:6px" hidden>Open Health Connect</button></div>` : ''}
      <p class="small muted" style="margin:6px 0 0">Your logged sets and weekly plan are private to you; your household shares its videos, exercises and routines.</p>
      <button class="btn secondary block" id="change-pw">Change password</button>
      <button class="btn secondary block" id="sign-out">Sign out on this device</button>
      <p class="small muted" style="margin:14px 0 0;text-align:center">Exercise animations and exercise data by <a href="https://movekit.com" target="_blank" rel="noopener">MoveKit</a> (data under CC BY 4.0).</p>
    </div>`, sh => {
    sh.querySelectorAll('[data-u]').forEach(b => b.onclick = () => {
      localStorage.setItem('unit', b.dataset.u);
      sh.querySelectorAll('[data-u]').forEach(x => x.classList.toggle('on', x === b));
      toast(`Weights in ${b.dataset.u}`);
    });
    sh.querySelector('#open-intro').onclick = () => { closeSheet(); introOverlay(); };
    sh.querySelector('#replay-new').onclick = () => { closeSheet(); restartGetStarted(); if (location.hash === '#home') renderHome(); else location.hash = '#home'; toast('Showing the welcome as a new user would see it. Your data is unchanged.'); };
    sh.querySelector('#acct-edit-name').onclick = () => { closeSheet(); nameSheet('me'); };
    sh.querySelector('#acct-edit-hh').onclick = () => { closeSheet(); nameSheet('household'); };
    sh.querySelector('#change-pw').onclick = () => { closeSheet(); passwordSheet('change'); };
    sh.querySelector('#sign-out').onclick = async () => { closeSheet(); await sb.auth.signOut({ scope: 'local' }); };
    if (HEALTH.isNative()) {
      const gi = sh.querySelector('#gh-info'), gc = sh.querySelector('#gh-connect'), gs = sh.querySelector('#gh-settings');
      const ghRefresh = async () => {
        const st = await HEALTH.status();
        gs.hidden = false;
        if (!st.available) { gi.textContent = st.needsUpdate ? 'Update Health Connect from the Play Store, then come back.' : 'Health Connect isn\u2019t available on this phone.'; gc.hidden = true; return; }
        const on = st.connected && HEALTH.syncWanted();
        gi.textContent = on ? 'Connected. Finished workouts are saved to Google Health, and your Fitbit heart rate shows in Progress.'
          : 'Save finished workouts to Google Health and see your Fitbit heart rate for each workout.';
        gc.hidden = false; gc.textContent = on ? 'Disconnect' : 'Connect Google Health';
        gc.onclick = async () => {
          if (on) { HEALTH.disconnect(); toast('Google Health disconnected'); return ghRefresh(); }
          try { const r = await HEALTH.connect(); toast(r.connected ? 'Google Health connected' : 'Some permissions weren\u2019t allowed'); }
          catch (e) { toast(e.message || 'Couldn\u2019t connect'); }
          ghRefresh();
        };
      };
      gs.onclick = () => HEALTH.openSettings();
      ghRefresh();
    }
    const info = sh.querySelector('#off-info');
    const refresh = async () => {
      const paths = allPaths(), saved = await offlineStatus(paths), est = await OFF.storageEstimate();
      info.textContent = `${saved} of ${paths.length} video files saved on this phone${est ? ` \u00b7 using ${est.usedMB} MB` : ''}. Videos you play are kept automatically. YouTube and Facebook links need a connection.`;
    };
    refresh();
    const offAll = sh.querySelector('#off-all');
    if (download) { download.btn = offAll; offAll.textContent = 'Downloading\u2026 tap to stop'; }
    offAll.onclick = async () => { await downloadVideos(allPaths(), offAll); if (offAll.isConnected) refresh(); };
    sh.querySelector('#off-clear').onclick = async () => { await OFF.removeSavedVideos(); toast('Downloaded videos removed'); refresh(); };
  });
}

function chooseExerciseSheet(title, pick) {
  const list = q0 => {
    const f = q0.toLowerCase();
    const fname = x => (byId(S.folders, exFolderId(x)) || {}).name || '';
    const recent = [...new Set(S.logs.map(l => l.exercise_id))].slice(0, 6).map(id => byId(S.exercises, id)).filter(Boolean);
    const favList = S.exercises.filter(x => isFav(x.id)).sort((a, b) => a.name.localeCompare(b.name));
    const all = S.exercises.filter(x => !f || x.name.toLowerCase().includes(f) || fname(x).toLowerCase().includes(f) || (x.equipment || '').toLowerCase().includes(f))
      .sort((a, b) => (isFav(b.id) - isFav(a.id)) || a.name.localeCompare(b.name));
    const row = x => `<button class="item ex-row" data-pickex="${x.id}"><div class="grow" style="text-align:left">
      <div class="title">${isFav(x.id) ? '<span class="fav-mark" aria-label="Favorite">\u2605</span> ' : ''}${esc(x.name)}</div><div class="sub">${esc(fname(x) || 'No folder')}</div></div></button>`;
    // A long list is slow on phones: show the first 40 and ask to search for the rest.
    const LIMIT = 40, shown = all.slice(0, LIMIT);
    const more = all.length > LIMIT ? `<p class="muted small" style="text-align:center">${all.length - LIMIT} more \u2014 type to search.</p>` : '';
    return (!f && favList.length ? `<h2>\u2605 Favorites</h2><div class="list">${favList.map(row).join('')}</div>` : '') +
      (!f && recent.length ? `<h2>Recent</h2><div class="list">${recent.map(row).join('')}</div>` : '') +
      (!f && (favList.length || recent.length) ? '<h2>All</h2>' : '') +
      `<div class="list">${shown.map(row).join('') || '<p class="muted">No match.</p>'}</div>${more}`;
  };
  openSheet(`<h3>${esc(title)}</h3>
    <input class="input" id="choose-q" placeholder="Search exercises or a muscle group">
    <div id="choose-list" style="margin-top:10px">${list('')}</div>`, sh => {
    const wire = () => sh.querySelectorAll('[data-pickex]').forEach(b => b.onclick = () => { closeSheet(); pick(byId(S.exercises, b.dataset.pickex)); });
    sh.querySelector('#choose-q').oninput = e => { sh.querySelector('#choose-list').innerHTML = list(e.target.value); wire(); };
    wire();
  });
}

// ---------- Favorites (each person's own) ----------
const isFav = id => !!(S.favs && S.favs.has(id));
async function toggleFav(id) {
  if (S.offline) return toast('Favorites need a connection');
  S.favs = S.favs || new Set();
  const on = !S.favs.has(id);
  on ? S.favs.add(id) : S.favs.delete(id);
  const r = on ? await sb.from('favorites').insert({ exercise_id: id }) : await sb.from('favorites').delete().eq('exercise_id', id);
  if (r.error && !/duplicate/i.test(r.error.message)) { on ? S.favs.delete(id) : S.favs.add(id); toast('Could not save the favorite'); return !on; }
  return on;
}
const STAR = on => on ? '\u2605' : '\u2606';
const isFavClip = id => !!(S.favClips && S.favClips.has(id));
async function toggleFavClip(id) {
  if (S.offline) return toast('Favorites need a connection');
  S.favClips = S.favClips || new Set();
  const on = !S.favClips.has(id);
  on ? S.favClips.add(id) : S.favClips.delete(id);
  const r = on ? await sb.from('favorite_clips').insert({ clip_id: id }) : await sb.from('favorite_clips').delete().eq('clip_id', id);
  if (r.error && !/duplicate/i.test(r.error.message)) { on ? S.favClips.delete(id) : S.favClips.add(id); toast('Could not save the favorite'); return !on; }
  return on;
}
const clipStar = c => `<span class="fav-btn ${isFavClip(c.id) ? 'on' : ''}" role="button" tabindex="0" data-favclip="${c.id}" aria-pressed="${isFavClip(c.id)}" aria-label="Favorite ${esc(c.title || 'video')}">${STAR(isFavClip(c.id))}</span>`;

// ---------- Logging ----------
function logsFor(exId) { return S.logs.filter(l => l.exercise_id === exId); }
// Prefill from the last time: same set number if possible, else the latest set.
function lastSetFor(exId, setNo, beforeTs = Infinity) {
  const prev = logsFor(exId).filter(l => new Date(l.performed_at).getTime() < beforeTs);
  if (!prev.length) return null;
  const lastDayKey = dayKey(prev[0].performed_at);
  const sameDay = prev.filter(l => dayKey(l.performed_at) === lastDayKey);
  return sameDay.find(l => l.set_number === setNo) || sameDay[0];
}
async function queueLog(row, existingId) {
  const old = existingId && S.logs.find(l => l.id === existingId);
  const full = { ...(old || {}), ...row, id: existingId || crypto.randomUUID(), user_id: S.session.user.id,
    performed_at: (old && old.performed_at) || new Date().toISOString(), _pending: true };
  queue = queue.filter(r => r.id !== full.id); queue.push(full); await OFF.saveQueue(queue);
  const i = S.logs.findIndex(l => l.id === full.id);
  if (i >= 0) S.logs[i] = full; else S.logs.unshift(full);
  snapshot(); updateOfflineBar();
  return full;
}
async function saveLog(row, existingId) {
  if (!navigator.onLine || S.offline || queue.some(r => r.id === existingId)) return queueLog(row, existingId);
  try { return await saveLogOnline(row, existingId); }
  catch (e) { if (e && /fetch|network/i.test(e.message || '')) return queueLog(row, existingId); throw e; }
}
async function saveLogOnline(row, existingId) {
  const res = existingId
    ? await sb.from('set_logs').update(row).eq('id', existingId).select().single()
    : await sb.from('set_logs').insert(row).select().single();
  if (res.error) {
    if (/fetch|network/i.test(res.error.message || '')) throw res.error;
    toast(res.error.message || 'Something went wrong'); throw res.error;
  }
  const data = res.data;
  const i = S.logs.findIndex(l => l.id === data.id);
  if (i >= 0) S.logs[i] = data; else S.logs.unshift(data);
  snapshot();
  return data;
}

function stepper(name, value, step, label, suffix = '') {
  return `<div class="stepper"><div class="st-label">${label}</div><div class="st-row">
    <button type="button" class="st-btn" data-step="${name}:-${step}" aria-label="Less">\u2212</button>
    <input class="input st-input" name="${name}" inputmode="decimal" value="${value ?? ''}" placeholder="${name === 'weight' ? 'body' : '0'}">
    <button type="button" class="st-btn" data-step="${name}:${step}" aria-label="More">+</button>
    ${suffix ? `<span class="st-suffix">${suffix}</span>` : ''}</div></div>`;
}
function wireSteppers(root) {
  root.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
    const [name, d] = b.dataset.step.split(':');
    const input = root.querySelector(`[name="${name}"]`);
    const v = Math.max(0, round1((Number(input.value) || 0) + Number(d)));
    input.value = v || (name === 'weight' ? '' : 0);
  });
}
const weightStep = () => (unit() === 'kg' ? 2.5 : 5);

function renderLog(exId, tab = 'track') {
  const ex = byId(S.exercises, exId);
  if (!ex) { location.hash = '#exercises'; return; }
  const clip = ex.clip_id && byId(S.clips, ex.clip_id);
  setTitle(ex.name, `${clip ? `<a class="icon-btn" href="#clip/${clip.id}" aria-label="Watch video">${ICON.play}</a>` : ''}
    <button class="icon-btn" id="log-edit" aria-label="Edit exercise">${ICON.edit}</button>`);
  const timed = isTimed(ex);
  const today = dayKey(Date.now());
  const all = logsFor(exId);
  const todays = all.filter(l => dayKey(l.performed_at) === today);
  const last = todays[0] || lastSetFor(exId, 1);
  const lastW = last && last.weight != null ? round1(toUnit(last.weight, last.unit)) : '';
  view.innerHTML = `
    <div class="seg lib-seg">
      ${['track', 'history', 'graph'].map(t => `<a href="#log/${exId}/${t}" class="${tab === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</a>`).join('')}
    </div>
    <div id="log-body" style="margin-top:14px"></div>`;
  const body = $('#log-body');
  $('#log-edit').onclick = () => exerciseSheet(null, ex);

  if (tab === 'track') {
    body.innerHTML = `
      <form class="card stack" id="track">
        ${stepper('weight', lastW, weightStep(), `Weight (${unit()})`)}
        ${timed ? stepper('seconds', last ? last.seconds : ex.seconds, 5, 'Seconds')
                : stepper('reps', last ? last.reps : ex.reps, 1, 'Reps')}
        <div class="row" style="gap:10px">
          <button class="btn big grow" type="submit">Save set</button>
          <button class="btn secondary big" type="button" id="clear">Clear</button>
        </div>
      </form>
      <h2>Today</h2>
      <div class="list">${todays.length ? todays.slice().reverse().map((l, i) => `<div class="item">
          <div class="set-no">${i + 1}</div><div class="grow title">${esc(fmtSet(l))}</div>
          <button class="icon-btn" data-dellog="${l.id}" aria-label="Delete set">${ICON.trash}</button></div>`).join('')
        : '<p class="muted">No sets yet today.</p>'}</div>
      ${!todays.length && last ? `<p class="muted small">Last time (${esc(dayLabel(dayKey(last.performed_at)))}): ${esc(lastSessionSummary(exId))}</p>` : ''}`;
    const f = $('#track');
    wireSteppers(f);
    $('#clear').onclick = () => { f.weight.value = ''; (f.reps || f.seconds).value = ''; };
    f.onsubmit = async e => {
      e.preventDefault();
      const row = {
        exercise_id: exId, set_number: todays.length + 1, unit: unit(),
        weight: num(f.weight.value), reps: f.reps ? num(f.reps.value) : null, seconds: f.seconds ? num(f.seconds.value) : null,
      };
      if (row.weight == null && !row.reps && !row.seconds) return toast('Enter reps, seconds or a weight');
      await saveLog(row);
      toast('Set saved'); renderLog(exId, 'track');
    };
    body.querySelectorAll('[data-dellog]').forEach(b => b.onclick = async () => {
      const id = b.dataset.dellog;
      if (queue.some(r => r.id === id)) { queue = queue.filter(r => r.id !== id); await OFF.saveQueue(queue); updateOfflineBar(); }
      else await q(sb.from('set_logs').delete().eq('id', id));
      S.logs = S.logs.filter(l => l.id !== id); snapshot(); renderLog(exId, 'track');
    });
  } else if (tab === 'history') {
    const days = groupByDay(all);
    body.innerHTML = days.length ? days.map(([k, ls]) => `<h2>${esc(dayLabel(k))}</h2>
      <div class="card">${ls.slice().reverse().map((l, i) => `<div class="hist-set"><span class="set-no">${i + 1}</span>${esc(fmtSet(l))}</div>`).join('')}</div>`).join('')
      : '<div class="card empty"><strong>No history yet</strong>Log a set on the Track tab or during a workout.</div>';
  } else {
    body.innerHTML = graphHTML(ex, all);
  }
}

function groupByDay(logs) {
  const m = new Map();
  for (const l of logs) { const k = dayKey(l.performed_at); if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
  return [...m.entries()];
}
function lastSessionSummary(exId) {
  const days = groupByDay(logsFor(exId));
  if (!days.length) return '';
  return days[0][1].slice().reverse().map(fmtSet).join(', ');
}

function graphHTML(ex, all) {
  if (!all.length) return '<div class="card empty"><strong>Nothing to graph yet</strong>Log a few sessions and your progress shows up here.</div>';
  const days = groupByDay(all).reverse(); // oldest first
  const hasWeight = all.some(l => l.weight != null);
  const metric = hasWeight ? 'Heaviest weight' : isTimed(ex) ? 'Longest hold (seconds)' : 'Most reps in a set';
  const pts = days.map(([k, ls]) => ({
    k, v: hasWeight ? Math.max(...ls.filter(l => l.weight != null).map(l => toUnit(l.weight, l.unit)), 0)
      : Math.max(...ls.map(l => (isTimed(ex) ? l.seconds : l.reps) || 0)),
  }));
  const W = 320, H = 160, pad = 28;
  const max = Math.max(...pts.map(p => p.v), 1), min = Math.min(...pts.map(p => p.v));
  const lo = min === max ? 0 : min * 0.9;
  const x = i => pad + (pts.length === 1 ? (W - 2 * pad) / 2 : i * (W - 2 * pad) / (pts.length - 1));
  const y = v => H - pad - ((v - lo) / (max - lo || 1)) * (H - 2 * pad);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const best = all.reduce((b, l) => {
    const e1 = l.weight != null && l.reps ? toUnit(l.weight, l.unit) * (1 + l.reps / 30) : 0;
    return { w: Math.max(b.w, l.weight != null ? toUnit(l.weight, l.unit) : 0), r: Math.max(b.r, l.reps || 0), s: Math.max(b.s, l.seconds || 0), e: Math.max(b.e, e1) };
  }, { w: 0, r: 0, s: 0, e: 0 });
  const [y0, m0, d0] = pts[0].k.split('-').map(Number), [y1, m1, d1] = pts[pts.length - 1].k.split('-').map(Number);
  const short = (yy, mm, dd) => new Date(yy, mm - 1, dd).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `<div class="card">
      <div class="small muted" style="font-weight:700">${metric}${hasWeight ? ` (${unit()})` : ''}</div>
      <svg viewBox="0 0 ${W} ${H}" class="graph" role="img" aria-label="${metric} over time">
        <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" class="g-axis"/>
        <path d="${line}" class="g-line"/>
        ${pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4" class="g-dot"><title>${p.k}: ${round1(p.v)}</title></circle>`).join('')}
        <text x="${pad}" y="${y(max) - 8}" class="g-label">${round1(max)}</text>
        <text x="${pad}" y="${H - 8}" class="g-label">${short(y0, m0, d0)}</text>
        <text x="${W - pad}" y="${H - 8}" class="g-label" text-anchor="end">${short(y1, m1, d1)}</text>
      </svg>
    </div>
    <h2>Personal bests</h2>
    <div class="stats-row">
      ${best.w ? `<div><b>${round1(best.w)} ${unit()}</b><span>heaviest</span></div>` : ''}
      ${best.e ? `<div><b>${Math.round(best.e)} ${unit()}</b><span>estimated 1-rep max</span></div>` : ''}
      ${best.r ? `<div><b>${best.r}</b><span>most reps in a set</span></div>` : ''}
      ${best.s ? `<div><b>${fmtDur(best.s)}</b><span>longest</span></div>` : ''}
      <div><b>${days.length}</b><span>sessions</span></div>
    </div>`;
}

// ---------- History ----------
// ---------- Finished workouts ----------
// Reaching the end of a routine is saved as a finished workout, even if steps were skipped,
// so Home and Plan can tick it off.
async function recordSession(wid, startTs, endTs, sets) {
  const row = { workout_id: wid, started_at: new Date(startTs).toISOString(), ended_at: new Date(endTs).toISOString(), sets };
  S.sessions = S.sessions || [];
  S.sessions.unshift({ ...row, id: 'local-' + endTs });
  if (S.offline) return;
  try { const r = await sb.from('workout_sessions').insert(row).select().single(); if (!r.error && r.data) S.sessions[0] = r.data; } catch {}
}
const finishedOn = (wid, key) => (S.sessions || []).some(x => x.workout_id === wid && dayKey(x.ended_at) === key)
  || S.logs.some(l => l.workout_id === wid && dayKey(l.performed_at) === key);
const trainedOn = key => (S.sessions || []).some(x => dayKey(x.ended_at) === key) || S.logs.some(l => dayKey(l.performed_at) === key);

// ---------- Progress dashboard ----------
// Sessions are a workout's sets on one day (or the hand-logged sets of a day).
function sessionsOf(logs) {
  const m = new Map();
  for (const l of logs) {
    const k = dayKey(l.performed_at) + '|' + (l.workout_id || '');
    if (!m.has(k)) m.set(k, []); m.get(k).push(l);
  }
  return [...m.values()].map(ls => {
    const t = ls.map(l => new Date(l.performed_at).getTime());
    // time: from the first to the last set, plus the last set itself; never less than the time logged
    const logged = ls.reduce((a, l) => a + (l.seconds || 0), 0);
    const span = (Math.max(...t) - Math.min(...t)) / 1000 + (ls[ls.length - 1].seconds || 45);
    return { logs: ls, start: Math.min(...t), wid: ls[0].workout_id, secs: Math.max(logged, Math.min(span, 3 * 3600)) };
  }).sort((a, b) => b.start - a.start);
}
const fmtHours = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
let progressPeriod = 'week';
function progressDashHTML() {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const from = new Date(now);
  if (progressPeriod === 'week') from.setDate(now.getDate() - todayIdx()); else from.setDate(1);
  const inPeriod = S.logs.filter(l => new Date(l.performed_at) >= from);
  const sess = sessionsOf(inPeriod);
  const time = sess.reduce((a, x) => a + x.secs, 0);
  // consistency: the last 8 weeks, Monday to Sunday
  const trained = new Set(S.logs.map(l => dayKey(l.performed_at)));
  const mon = new Date(now); mon.setDate(now.getDate() - todayIdx() - 7 * 7);
  let cells = '', weeksTrained = 0;
  for (let wk = 0; wk < 8; wk++) {
    let any = false;
    for (let d = 0; d < 7; d++) {
      const day = new Date(mon); day.setDate(mon.getDate() + wk * 7 + d);
      const on = trained.has(dayKey(day)), future = day > now;
      if (on) any = true;
      cells += `<span class="cc ${on ? 'on' : ''} ${future ? 'future' : ''}" title="${day.toLocaleDateString()}"></span>`;
    }
    if (any) weeksTrained++;
  }
  // exercise progress: exercises logged on at least two days
  const byEx = new Map();
  for (const l of S.logs) { if (!byEx.has(l.exercise_id)) byEx.set(l.exercise_id, new Set()); byEx.get(l.exercise_id).add(dayKey(l.performed_at)); }
  const tracked = [...byEx.entries()].filter(([, d]) => d.size >= 2).map(([id, d]) => ({ ex: byId(S.exercises, id), n: d.size })).filter(x => x.ex)
    .sort((a, b) => b.n - a.n);
  let pick = S.progressEx && tracked.find(x => x.ex.id === S.progressEx);
  if (!pick) pick = tracked[0];
  const recent = sessionsOf(S.logs).slice(0, 5);
  return `<div class="seg period-seg" role="group" aria-label="Period">
      <button data-period="week" class="${progressPeriod === 'week' ? 'on' : ''}">This week</button>
      <button data-period="month" class="${progressPeriod === 'month' ? 'on' : ''}">This month</button></div>
    <div class="stat-tiles">
      <div class="stat-tile"><span>Workouts</span><b>${sess.length}</b></div>
      <div class="stat-tile"><span>Sets</span><b>${inPeriod.length}</b></div>
      <div class="stat-tile"><span>Training time</span><b>${sess.length ? fmtHours(time) : '\u2014'}</b></div>
    </div>
    <h2>Consistency <span class="muted">\u00b7 ${weeksTrained} of the last 8 weeks</span></h2>
    <div class="card consistency"><div class="cc-head">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span>${d}</span>`).join('')}</div>
      <div class="cc-grid">${cells}</div></div>
    <h2>Exercise progress</h2>
    ${pick ? `${tracked.length > 1 ? `<select class="input" id="prog-ex" aria-label="Exercise">${tracked.map(x => `<option value="${x.ex.id}" ${x.ex.id === pick.ex.id ? 'selected' : ''}>${esc(x.ex.name)}</option>`).join('')}</select>` : `<div class="small muted" style="margin:-4px 2px 8px">${esc(pick.ex.name)}</div>`}
      <div id="prog-graph">${graphHTML(pick.ex, logsFor(pick.ex.id)).split('<h2>Personal bests</h2>')[0]}</div>`
      : '<div class="card empty"><strong>Your progress chart starts soon</strong>Log the same exercise on two different days and you\u2019ll see how it\u2019s going here.</div>'}
    <h2>Recent workouts</h2>
    <div class="list">${recent.map(x => {
      const w = x.wid && byId(S.workouts, x.wid);
      return `<a class="item" href="#log/${x.logs[0].exercise_id}/history"><div class="grow"><div class="title">${esc(w ? w.name : 'Logged by hand')}</div>
        <div class="sub">${esc(dayLabel(dayKey(x.start)))} \u00b7 ${x.logs.length} set${x.logs.length === 1 ? '' : 's'} \u00b7 ${fmtHours(x.secs)}</div></div></a>`;
    }).join('')}</div>`;
}
function wireProgressDash() {
  view.querySelectorAll('[data-period]').forEach(b => b.onclick = () => { progressPeriod = b.dataset.period; renderHistory(); });
  const sel = $('#prog-ex');
  if (sel) sel.onchange = () => { S.progressEx = sel.value; renderHistory(); };
}

function renderHistory() {
  setTitle('Progress', '<button class="btn secondary" id="hist-log">+ Log a set</button>');
  $('#hist-log').onclick = () => chooseExerciseSheet('Log a set', x => (location.hash = `#log/${x.id}`));
  const days = groupByDay(S.logs);
  view.innerHTML = (days.length ? progressDashHTML() + '<h2>History</h2>' : '') + (days.length ? days.map(([k, ls]) => {
    const byEx = new Map();
    for (const l of ls) { if (!byEx.has(l.exercise_id)) byEx.set(l.exercise_id, []); byEx.get(l.exercise_id).push(l); }
    const sessions = [...new Set(ls.filter(l => l.workout_id).map(l => l.workout_id))].map(wid => {
      const t = ls.filter(l => l.workout_id === wid).map(l => new Date(l.performed_at).getTime());
      return { wid, name: (byId(S.workouts, wid) || {}).name || 'Workout', from: Math.min(...t) - 10 * 60000, to: Math.max(...t) + 2 * 60000 };
    });
    const hrRow = HEALTH.isNative() && HEALTH.syncWanted() ? sessions.map(x =>
      `<button class="chip hr-chip" data-hr="${x.from}:${x.to}">\u2665 ${esc(x.name)}: heart rate</button>`).join('') : '';
    return `<h2>${esc(dayLabel(k))} <span class="muted">\u00b7 ${ls.length} set${ls.length === 1 ? '' : 's'}</span></h2>
      ${hrRow ? `<div class="chips" style="margin-bottom:8px">${hrRow}</div>` : ''}
      <div class="list">${[...byEx.entries()].map(([exId, sets]) => {
        const ex = byId(S.exercises, exId) || { name: '(deleted exercise)' };
        return `<a class="item" href="#log/${exId}/history"><div class="grow"><div class="title">${esc(ex.name)}</div>
          <div class="sub">${esc(sets.slice().reverse().map(fmtSet).join(', '))}</div></div></a>`;
      }).join('')}</div>`;
  }).join('') : `<div class="card empty"><strong>No workouts logged yet</strong>
      Sets you finish in a workout are saved here automatically. You can also log any exercise by hand.</div>`);
  wireProgressDash();
  view.querySelectorAll('[data-hr]').forEach(b => b.onclick = async () => {
    const [from, to] = b.dataset.hr.split(':').map(Number);
    const label = b.textContent.replace(/: heart rate.*$/, '');
    b.textContent = `${label}: checking\u2026`;
    try {
      const hr = await HEALTH.heartRate(from, to);
      b.textContent = hr && hr.count ? `${label}: avg ${hr.avg} \u00b7 peak ${hr.max} bpm` : `${label}: no heart rate yet`;
    } catch (e) { b.textContent = `${label}: ${e.message || 'couldn\u2019t read'}`; }
  });
}

function workoutStats(w) {
  const items = S.items.filter(i => i.workout_id === w.id);
  let secs = 0, unknown = false;
  for (const i of items) {
    const ex = byId(S.exercises, i.exercise_id) || {};
    const known = i.seconds || exWorkSecs(ex);
    if (!known && isFollowAlong(ex)) { unknown = true; continue; } // a video whose length isn't known yet
    const work = known || (i.reps || ex.reps || 10) * 3;
    secs += (i.sets || 1) * (work * (ex.each_side ? 2 : 1) + (i.rest_seconds || 0));
  }
  return { count: items.length, mins: Math.max(1, Math.round(secs / 60)), secs, unknown };
}
// "about 18 min", or "length not set" when it's only videos of unknown length.
const durLabel = st => st.unknown ? (st.secs ? `about ${st.mins} min + video` : 'video length not set') : `about ${st.mins} min`;
// "by you" / "by Mervi" for routines in a household with more than one person.
function madeBy(w) {
  if (w.is_stock || !w.created_by || !S.members || S.members.length < 2) return '';
  const me = S.session && S.session.user && S.session.user.id;
  if (w.created_by === me) return 'by you';
  const m = S.members.find(x => x.user_id === w.created_by);
  return m && m.display_name ? `by ${m.display_name}` : '';
}
function routineCountLabel(w) {
  const exs = S.items.filter(i => i.workout_id === w.id).map(i => byId(S.exercises, i.exercise_id)).filter(Boolean);
  const n = { video: 0, clip: 0, ex: 0 };
  exs.forEach(x => { const k = srcOf(x); if (k === 'video') n.video++; else if (k === 'clip') n.clip++; else n.ex++; });
  const parts = [];
  if (n.video) parts.push(`${n.video} video${n.video === 1 ? '' : 's'}`);
  if (n.ex) parts.push(`${n.ex} exercise${n.ex === 1 ? '' : 's'}`);
  if (n.clip) parts.push(`${n.clip} clip${n.clip === 1 ? '' : 's'}`);
  return parts.join(' \u00b7 ') || 'Empty';
}
function workoutCard(w, withStart) {
  const st = workoutStats(w);
  const by = madeBy(w);
  return `<div class="item">
    <a class="grow" href="#workout/${w.id}" style="color:inherit;text-decoration:none">
      <div class="title">${esc(w.name)} ${w.is_stock ? STOCK_BADGE : ''}</div>
      <div class="sub">${esc(routineCountLabel(w))} · ${durLabel(st)}${by ? ` · ${by}` : ''}</div>
    </a>
    ${withStart && st.count ? `<a class="btn accent" href="#play/${w.id}">${ICON.play} Start</a>` : ''}
  </div>`;
}
function clipTile(c, picking = false) {
  const n = S.exercises.filter(e => e.clip_id === c.id).length;
  const folder = c.folder_id && byId(S.folders, c.folder_id);
  const sub = folder ? `<div class="tile-sub">${esc(folder.name)}</div>` : '';
  if (picking) {
    return `<a class="tile pickable ${S.picking.has('c:' + c.id) ? 'picked' : ''}" href="#" data-pick="c:${c.id}">
      ${clipThumbHTML(c, c.category === 'Workout' && n > 1 ? n : 0)}<span class="tick">\u2713</span>
      <div class="tile-title">${esc(c.title || 'Untitled video')}</div>${sub}</a>`;
  }
  return `<a class="tile" href="#clip/${c.id}">${clipThumbHTML(c, c.category === 'Workout' && n > 1 ? n : 0)}
    <span class="tile-star">${clipStar(c)}</span>
    <div class="tile-title">${esc(c.title || 'Untitled video')}</div>${sub}</a>`;
}

// ---------- Library ----------
const foldersOf = cat => S.folders.filter(f => f.category === cat).sort((a, b) => a.position - b.position);

const PLATFORM_LABEL = { youtube: 'YouTube', facebook: 'Facebook', tiktok: 'TikTok', instagram: 'Instagram', file: 'Your file' };
const libMode = () => (localStorage.getItem('libView') === 'gallery' ? 'gallery' : 'compact');
function clipRow(c, picking = false) {
  const n = S.exercises.filter(e => e.clip_id === c.id).length;
  const folder = c.folder_id && byId(S.folders, c.folder_id);
  const t = thumbFor(c);
  const src = c.storage_path ? 'Your file' : (PLATFORM_LABEL[c.platform] || 'Link');
  const len = clipTime(c);
  const exsOf = S.exercises.filter(e => e.clip_id === c.id);
  const follow = exsOf.length === 1 && isFollowAlong(exsOf[0]);
  const nClips = clipCuts(c).length;
  const bits = [folder ? folder.name : c.category, c.category === 'Workout' ? (nClips ? `${nClips} exercise clip${nClips === 1 ? '' : 's'}` : follow || n ? 'Full video' : null) : null, len && !nClips ? fmtLen(len) : null, src].filter(Boolean);
  const picked = picking && S.picking.has('c:' + c.id);
  const cuts = clipCuts(c);
  const open = cuts.length && openClipGroups().has(c.id);
  const rowHTML = `<a class="item clip-row ${picked ? 'picked' : ''}" href="${picking ? '#' : `#clip/${c.id}`}" ${picking ? `data-pick="c:${c.id}"` : ''} ${c.storage_path ? `data-path="${esc(c.storage_path)}"` : ''}>
    ${picking ? `<span class="tick-box">${picked ? '\u2713' : ''}</span>` : ''}
    <div class="mini ${t ? '' : 'novid'}">${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : ''}</div>
    <div class="grow"><div class="title">${esc(c.title || 'Untitled video')} ${c.is_stock ? STOCK_BADGE : ''}</div>
      <div class="sub">${esc(bits.join(' \u00b7 '))}<span class="off-badge" hidden> \u00b7 \u2713 Available offline</span></div></div>
    ${picking ? '' : clipStar(c)}</a>`;
  if (!cuts.length) return rowHTML;
  return `<div class="clip-group ${open ? 'open' : ''}">${rowHTML}
    <button type="button" class="cg-toggle" data-cgt="${c.id}" aria-expanded="${!!open}"><span class="cg-caret">\u25B8</span> ${SRC.clip.icon} ${cuts.length === 1 ? 'Show its exercise clip' : `Show its ${cuts.length} exercise clips`}</button>
    <div class="cg-list">${cuts.map(x => {
      const key = 'e:' + x.id, on = picking && S.picking.has(key);
      return `<button type="button" class="item cg-row ${on ? 'picked' : ''}" ${picking ? `data-pick="${key}"` : `data-cgex="${x.id}"`}>
        ${picking ? `<span class="tick-box">${on ? '\u2713' : ''}</span>` : ''}
        <div class="grow" style="text-align:left"><div class="title">${esc(x.name)}</div>
          <div class="sub">${esc([rangeLabel(x), exDose(x)].filter(Boolean).join(' \u00b7 '))}</div></div></button>`;
    }).join('')}</div></div>`;
}
// Exercises cut from part of a video (they have a start or an end). A whole-video exercise is the video itself.
const clipCuts = c => S.exercises.filter(x => x.clip_id === c.id && (x.start_sec != null || x.end_sec != null))
  .sort((a, b) => (a.start_sec || 0) - (b.start_sec || 0));
const openClipGroups = () => { try { return new Set(JSON.parse(localStorage.getItem('openClipGroups') || '[]')); } catch { return new Set(); } };
const clipList = (clips, picking, style = '') => libMode() === 'compact'
  ? `<div class="list" ${style}>${clips.map(c => clipRow(c, picking)).join('')}</div>`
  : `<div class="grid" ${style}>${clips.map(c => clipTile(c, picking)).join('')}</div>`;

function renderLibrary(cat, folderId) {
  const picking = !!S.picking;
  // While building a routine the bottom tabs are hidden, so a stray tap can't lose the selection.
  document.body.classList.toggle('picking', picking); $('#tabbar').hidden = picking;
  setTitle(picking ? (S.pickTarget ? pickTitle() : 'Add videos') : 'Library', picking
    ? '<button class="btn ghost" id="pick-cancel">Cancel</button>'
    : '<button class="btn secondary" id="pick-start">Build routine</button>');
  // With no category in the address, open the last one chosen (Workout the first time).
  if (!cat) {
    let saved = null; try { saved = localStorage.getItem('libCat'); } catch {}
    cat = saved || 'Workout';
  } else { try { localStorage.setItem('libCat', cat); } catch {} }
  const favView = cat === 'fav';
  const active = favView ? 'fav' : cat && S.cats.some(c => c.name === cat) ? cat : 'All';
  const folders = active === 'All' || favView ? [] : foldersOf(active);
  const activeFolder = folderId && folders.some(f => f.id === folderId) ? folderId : null;
  let list = favView ? myClips().filter(c => isFavClip(c.id)) : active === 'All' ? myClips() : myClips().filter(c => c.category === active);
  if (activeFolder) list = list.filter(c => c.folder_id === activeFolder);
  // Where the videos come from: the household's own, or examples picked by Snipset.
  const hasStock = myClips().some(c => c.is_stock);
  const src = hasStock ? (localStorage.getItem('libSource') || 'all') : 'all';
  if (src === 'household') list = list.filter(c => !c.is_stock);
  if (src === 'snipset') list = list.filter(c => c.is_stock);
  const veq = S.exEquip || '';
  if (veq) list = list.filter(c => clipEquipMatch(c, veq));
  const vq = (S.vidQuery || '').trim().toLowerCase();
  if (vq) list = list.filter(c => [c.title, c.notes, PLATFORM_LABEL[c.platform], (byId(S.folders, c.folder_id) || {}).name].some(t => (t || '').toLowerCase().includes(vq)));
  const hrefFor = (c, f) => '#library/' + encodeURIComponent(c || 'All') + (c && c !== 'All' && f ? '/' + f : '');

  let body;
  if (!list.length) {
    body = vq ? `<div class="card empty" style="margin-top:12px"><strong>No videos match \u201c${esc(S.vidQuery.trim())}\u201d</strong>Try another word, or switch to All.</div>`
      : favView ? `<div class="card empty" style="margin-top:12px"><strong>No favorite videos yet</strong>Tap the \u2606 on a video to add it here.</div>`
      : `<div class="card empty" style="margin-top:12px"><strong>No videos here yet</strong>
      ${activeFolder ? 'Move videos into this folder from a video\u2019s edit button, or save a new one.' : 'Share a video to Snipset from Facebook or YouTube, or tap + to paste a link.'}</div>`;
  } else if (active !== 'All' && !activeFolder && folders.length) {
    // grouped by folder
    const groups = [...folders.map(f => ({ name: f.name, id: f.id, clips: list.filter(c => c.folder_id === f.id) })),
      { name: 'Not in a folder', id: null, clips: list.filter(c => !c.folder_id || !folders.some(f => f.id === c.folder_id)) }]
      .filter(g => g.clips.length);
    body = groups.map(g => `<h2>${esc(g.name)} <span class="muted">· ${g.clips.length}</span></h2>
      ${clipList(g.clips, picking)}`).join('');
  } else {
    body = clipList(list, picking, 'style="margin-top:10px"');
  }

  view.innerHTML = `
    ${picking ? pickSourcesHTML('video') : libSwitch('videos')}
    <div class="row" style="margin-top:10px;gap:8px">
      <input class="input grow" id="vid-q" type="search" placeholder="Search saved videos" value="${esc(S.vidQuery || '')}" autocomplete="off">
      <button class="btn secondary ${src !== 'all' || veq ? 'on-filter' : ''}" id="vid-filter" aria-label="Filter videos">\u2630 Filter${(src !== 'all') + !!veq ? ` \u00b7 ${(src !== 'all') + !!veq}` : ''}</button>
    </div>
    <div class="chips" id="cats" style="margin-top:8px">
      <a class="chip ${active === 'All' ? 'active' : ''}" href="${hrefFor('All')}">All</a>
      <a class="chip ${favView ? 'active' : ''}" href="#library/fav">\u2605 Favorites</a>
      ${S.cats.map(c => c.name).map(n => `<a class="chip ${n === active ? 'active' : ''}" href="${hrefFor(n)}">${esc(n)}</a>`).join('')}
      ${picking ? '' : '<button class="chip" id="new-cat">+ Category</button>'}
    </div>
    ${active !== 'All' && !favView ? `<div class="chips folder-chips">
      <a class="chip small-chip ${!activeFolder ? 'active' : ''}" href="${hrefFor(active)}">All ${esc(active.toLowerCase())}</a>
      ${folders.map(f => `<a class="chip small-chip ${f.id === activeFolder ? 'active' : ''}" href="${hrefFor(active, f.id)}">${esc(f.name)}</a>`).join('')}
      ${picking ? '' : '<button class="chip small-chip" id="manage-folders">Folders\u2026</button>'}
    </div>` : ''}
    <div class="small muted lib-count">${list.length} video${list.length === 1 ? '' : 's'}
      ${src !== 'all' ? `<button class="chip small-chip active" id="clear-src">${src === 'snipset' ? 'Snipset examples' : 'Your household'} \u2715</button>` : ''}
      ${veq ? `<button class="chip small-chip active" id="clear-veq">${esc(veq === '__mine' ? 'My equipment' : veq)} \u2715</button>` : ''}</div>
    ${picking ? `${builderSteps(1)}<p class="muted small" style="margin:2px 2px 0">Tap a video to add the whole video, or open its clips to pick single exercises.</p>` : ''}
    ${body}
    ${picking ? `<div class="pick-bar"><span><b id="pick-count">${S.picking.size}</b> selected<small class="pick-hint">Next: review and set up</small></span>
      <button class="btn accent" id="pick-done" ${S.picking.size ? '' : 'disabled'}>Continue \u2192</button></div>` : ''}`;

  $('#vid-filter').onclick = () => videoViewSheet(hasStock, () => renderLibrary(cat, folderId));
  const cs = $('#clear-src'); if (cs) cs.onclick = () => { localStorage.setItem('libSource', 'all'); renderLibrary(cat, folderId); };
  const cv = $('#clear-veq'); if (cv) cv.onclick = () => { S.exEquip = ''; renderLibrary(cat, folderId); };
  view.querySelectorAll('.clip-row[data-path]').forEach(async r => {
    if (await OFF.isVideoSaved(r.dataset.path)) { const b = r.querySelector('.off-badge'); if (b) b.hidden = false; }
  });
  const vqi = $('#vid-q');
  vqi.oninput = () => {
    S.vidQuery = vqi.value; const pos = vqi.selectionStart;
    renderLibrary(cat, folderId);
    const again = $('#vid-q'); again.focus(); try { again.setSelectionRange(pos, pos); } catch {}
  };
  if (picking) wirePickSources();
  view.querySelectorAll('[data-cgt]').forEach(b => b.onclick = e => {
    e.preventDefault();
    const g = b.closest('.clip-group'), on = !g.classList.contains('open');
    g.classList.toggle('open', on); b.setAttribute('aria-expanded', on);
    const set = openClipGroups(); on ? set.add(b.dataset.cgt) : set.delete(b.dataset.cgt);
    try { localStorage.setItem('openClipGroups', JSON.stringify([...set])); } catch {}
  });
  view.querySelectorAll('[data-cgex]').forEach(b => b.onclick = () => { const x = byId(S.exercises, b.dataset.cgex); if (x) exerciseSheet(byId(S.clips, x.clip_id), x); });
  if (!picking) view.onclick = async e => {
    const star = e.target.closest && e.target.closest('[data-favclip]');
    if (!star) return;
    e.preventDefault(); e.stopPropagation();
    const on = await toggleFavClip(star.dataset.favclip);
    star.classList.toggle('on', on); star.textContent = STAR(on); star.setAttribute('aria-pressed', on);
    if (favView && !on) { const r = star.closest('.clip-row, .tile'); if (r) r.remove(); }
  };
  const nc = $('#new-cat'); if (nc) nc.onclick = () => newCategorySheet(name => (location.hash = hrefFor(name)));
  const mf = $('#manage-folders'); if (mf) mf.onclick = () => manageFoldersSheet(active);
  const ps = $('#pick-start'); if (ps) ps.onclick = () => startPick(null);
  const pc = $('#pick-cancel'); if (pc) pc.onclick = () => {
    const back = S.pickTarget; S.picking = null; S.pickDay = null; S.pickTarget = null;
    if (back) location.hash = `#workout/${back}`; else route();
  };
  if (picking) {
    $('#fab').hidden = true;
    view.querySelectorAll('[data-pick]').forEach(t => t.onclick = e => {
      e.preventDefault();
      const id = t.dataset.pick;
      if (S.picking.has(id)) S.picking.delete(id); else S.picking.add(id);
      t.classList.toggle('picked', S.picking.has(id));
      const tb = t.querySelector('.tick-box'); if (tb) tb.textContent = S.picking.has(id) ? '\u2713' : '';
      $('#pick-count').textContent = S.picking.size;
      $('#pick-done').disabled = !S.picking.size;
    });
    $('#pick-done').onclick = () => buildRoutineSheet();
  }
}

// A video's equipment comes from its exercises. Videos with no equipment set count as
// available to everyone (most follow-along videos are bodyweight).
function clipEquipMatch(c, eq) {
  if (!eq) return true;
  const kinds = [...new Set(S.exercises.filter(x => x.clip_id === c.id).map(x => x.equipment || ''))];
  if (eq === '__mine') return kinds.every(k => ALWAYS_AVAILABLE.includes(k) || myEquip().includes(k));
  return kinds.includes(eq);
}
// Videos: list or gallery, and whose videos to show.
function videoViewSheet(hasStock, done) {
  const src = localStorage.getItem('libSource') || 'all';
  openSheet(`<h3>Filter videos</h3>
    <h2 style="margin-top:4px">Layout</h2>
    <div class="seg view-seg" role="group" aria-label="Library view">
      <button data-view="compact" class="${libMode() === 'compact' ? 'on' : ''}">\u2630 List</button>
      <button data-view="gallery" class="${libMode() === 'gallery' ? 'on' : ''}">\u25A6 Gallery</button></div>
    ${hasStock ? `<h2>Show videos from</h2><div class="list">
      ${[['all', 'Everyone (your household and Snipset)'], ['household', 'Your household'], ['snipset', 'Snipset examples']].map(([k, l]) =>
        `<label class="item radio-row"><input type="radio" name="src" value="${k}" ${src === k ? 'checked' : ''}><span class="title">${l}</span></label>`).join('')}</div>` : ''}
    ${equipSectionHTML()}
    <p class="small muted">A video\u2019s equipment comes from the exercises in it. Set it on the exercise if it\u2019s missing.</p>
    <button class="btn block" id="vv-done" style="margin-top:10px">Show videos</button>`, sh => {
    const apply = wireEquipSection(sh);
    sh.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
      localStorage.setItem('libView', b.dataset.view);
      sh.querySelectorAll('[data-view]').forEach(x => x.classList.toggle('on', x === b));
    });
    sh.querySelector('#vv-done').onclick = async () => {
      const r = sh.querySelector('[name=src]:checked'); if (r) localStorage.setItem('libSource', r.value);
      await apply(); closeSheet(); done();
    };
  });
}

// Library header: switch between videos and the exercise list.
// While building a routine: the three kinds of content, side by side, all pickable into one routine.
function pickSourcesHTML(active) {
  const opts = [['video', 'Full videos', 'video'], ['builtin', 'Built-in exercises', 'builtin'], ['mine', 'My exercise clips', 'clip']];
  return `<div class="pick-src" role="tablist" aria-label="What to add">${opts.map(([k, l, ic]) =>
    `<button type="button" role="tab" class="pick-src-btn ps-${ic} ${k === active ? 'on' : ''}" aria-selected="${k === active}" data-psrc="${k}">${SRC[ic].icon}<span>${l}</span></button>`).join('')}</div>
    <p class="small muted" style="margin:6px 2px 0">Mix any of these in one routine. Your selection stays when you switch.</p>`;
}
function wirePickSources() {
  view.querySelectorAll('[data-psrc]').forEach(b => b.onclick = () => {
    const k = b.dataset.psrc;
    if (k === 'video') { location.hash = '#library/Workout'; return; }
    S.exSrc = k;
    if (location.hash === '#exercises') route(); else location.hash = '#exercises';
  });
}
function libSwitch(active) {
  return `<div class="seg lib-seg">
    <a href="#library" class="${active === 'videos' ? 'on' : ''}">Videos</a>
    <a href="#exercises" class="${active === 'exercises' ? 'on' : ''}">Exercises</a></div>`;
}

// Equipment the person has (saved on their account), and the Exercises filter.
const myEquip = () => { const m = S.session && S.session.user && S.session.user.user_metadata; return Array.isArray(m && m.equipment) ? m.equipment : []; };
const ALWAYS_AVAILABLE = ['Bodyweight', ''];
const hasEquipFor = x => ALWAYS_AVAILABLE.includes(x.equipment || '') || myEquip().includes(x.equipment);
function equipMatch(x, eq) {
  if (!eq) return true;
  if (eq === '__mine') return hasEquipFor(x);
  return x.equipment === eq;
}
function recentExercises(n = 6) {
  const seen = new Set(), out = [];
  for (const l of S.logs) { if (seen.has(l.exercise_id)) continue; seen.add(l.exercise_id); const x = byId(S.exercises, l.exercise_id); if (x) out.push(x); if (out.length >= n) break; }
  return out;
}

function renderExercises(folderId) {
  const picking = !!S.picking;
  // While building a routine the bottom tabs are hidden, so a stray tap can't lose the selection.
  document.body.classList.toggle('picking', picking); $('#tabbar').hidden = picking;
  setTitle(picking ? pickTitle() : 'Library', picking
    ? '<button class="btn ghost" id="pick-cancel">Cancel</button>'
    : '<button class="btn secondary" id="pick-start">Build routine</button>');
  const folders = foldersOf('Workout');
  const favOnly = folderId === 'fav';
  const looseOnly = folderId === 'other';
  const active = folderId && folders.some(f => f.id === folderId) ? folderId : null;
  const query = (S.exQuery || '').toLowerCase();
  const eq = S.exEquip || '';
  const inFolder = x => folders.some(f => f.id === exFolderId(x));
  const srcWant = picking ? (S.exSrc || 'builtin') : '';
  const srcMatch = x => !srcWant || (srcWant === 'builtin' ? srcOf(x) === 'builtin' : ['clip', 'mine'].includes(srcOf(x)));
  const matches = S.exercises.filter(x => (!query || x.name.toLowerCase().includes(query)) && (!active || exFolderId(x) === active)
    && equipMatch(x, eq) && (!favOnly || isFav(x.id)) && (!looseOnly || !inFolder(x)) && srcMatch(x));
  // With nothing chosen yet, the page is a menu: favorites, recently used, and muscle groups.
  const allList = folderId === 'all';
  const browsing = !active && !favOnly && !looseOnly && !allList && !query && srcWant !== 'mine';
  const groups = [...folders.map(f => ({ f, list: matches.filter(x => exFolderId(x) === f.id) })),
    { f: { name: looseOnly ? 'Other exercises' : 'Not in a folder', id: null }, list: matches.filter(x => !inFolder(x)) }]
    .filter(g => g.list.length);
  const row = x => {
    const clip = x.clip_id && byId(S.clips, x.clip_id); const t = clip && thumbFor(clip);
    const key = 'e:' + x.id;
    return `<button class="item ex-row ${picking && S.picking.has(key) ? 'picked' : ''}" data-ex="${x.id}" ${picking ? `data-pick="${key}"` : ''}>
      ${picking ? `<span class="tick-box">${S.picking.has(key) ? '\u2713' : ''}</span>` : ''}
      <div class="mini ${clip ? '' : 'novid'}">${t ? `<img src="${esc(t)}" alt="" loading="lazy" decoding="async">` : clip ? ICON.film : ''}</div>
      <div class="grow" style="text-align:left"><div class="title">${esc(x.name)}</div>
        <div class="sub">${srcTag(srcOf(x), true)} ${esc([srcOf(x) === 'clip' ? rangeLabel(x) : x.equipment, exDose(x)].filter(Boolean).join(' \u00b7 '))}</div></div>
      ${picking ? '' : `<span class="fav-btn ${isFav(x.id) ? 'on' : ''}" role="button" tabindex="0" data-fav="${x.id}" aria-pressed="${isFav(x.id)}" aria-label="Favorite ${esc(x.name)}">${STAR(isFav(x.id))}</span>`}
    </button>`;
  };
  const eqLabel = eq === '__mine' ? 'My equipment' : eq;
  const crumb = active ? (byId(S.folders, active) || {}).name : favOnly ? '\u2605 Favorites' : looseOnly ? 'Other exercises' : allList ? 'All exercises' : '';
  const browseHTML = () => {
    const favs = matches.filter(x => isFav(x.id)).slice(0, 6);
    const recent = recentExercises(6).filter(x => equipMatch(x, eq));
    const tiles = [...folders.map(f => ({ id: f.id, name: f.name, n: matches.filter(x => exFolderId(x) === f.id).length })),
      { id: 'other', name: 'Other', n: matches.filter(x => !inFolder(x)).length }].filter(t => t.n);
    return `${favs.length ? `<div class="row spread"><h2>\u2605 Favorites</h2><a class="small" href="#exercises/fav">See all</a></div>
        <div class="list">${favs.map(row).join('')}</div>` : ''}
      ${recent.length ? `<h2>Recently used</h2><div class="list">${recent.map(row).join('')}</div>` : ''}
      <h2>Browse by muscle group</h2>
      <div class="group-grid">${tiles.map(t => `<a class="group-tile" href="#exercises/${t.id}"><b>${esc(t.name)}</b><span>${t.n} exercise${t.n === 1 ? '' : 's'}</span></a>`).join('')
        || '<p class="muted">No exercises match this filter.</p>'}</div>
      <a class="btn secondary block" href="#exercises/all" style="margin-top:10px">See all ${matches.length} exercises</a>
      ${picking ? '' : '<button class="btn ghost block" id="manage-folders" style="margin-top:10px">Edit muscle groups\u2026</button>'}`;
  };
  // Phones struggle with hundreds of rows and pictures at once, so each group shows
  // a page of exercises with "Show more" (a bigger page inside one folder or a search).
  const PAGE = 40;
  view.innerHTML = `
    ${picking ? pickSourcesHTML(S.exSrc || 'builtin') : libSwitch('exercises')}
    <div class="row" style="margin:10px 0 4px;gap:8px"><input class="input grow" id="ex-q" type="search" placeholder="Search exercises" value="${esc(S.exQuery || '')}" autocomplete="off">
      <button class="btn secondary ${eq ? 'on-filter' : ''}" id="ex-filter" aria-label="Filters">\u2630 Filter${eq ? ' \u00b7 1' : ''}</button>
      ${picking ? '' : '<button class="btn" id="new-ex" aria-label="New exercise">+ New</button>'}</div>
    ${eq || crumb ? `<div class="chips active-filters">
      ${crumb ? `<a class="chip small-chip" href="#exercises">\u2190 All groups</a><span class="crumb">${esc(crumb)}</span>` : ''}
      ${eq ? `<button class="chip small-chip active" id="clear-eq">${esc(eqLabel)} \u2715</button>` : ''}</div>` : ''}
    ${picking ? builderSteps(1) : ''}
    ${browsing ? browseHTML() : groups.map((g, gi) => `<h2>${esc(g.f.name)} <span class="muted">\u00b7 ${g.list.length}</span></h2>
      <div class="list" data-group="${gi}">${g.list.slice(0, PAGE).map(row).join('')}</div>
      ${g.list.length > PAGE ? `<button class="btn ghost block more-ex" data-more="${gi}">Show more (${g.list.length - PAGE} more)</button>` : ''}`).join('') ||
      (srcWant === 'mine' && !query ? `<div class="card empty" style="margin-top:12px"><strong>No exercise clips yet</strong>Open one of your videos and tap \u201cCreate an exercise clip\u201d to cut out a move. It will show up here.</div>`
        : favOnly && !query && !eq ? `<div class="card empty" style="margin-top:12px"><strong>No favorites yet</strong>Tap the \u2606 next to an exercise to add it here.</div>`
        : `<div class="card empty" style="margin-top:12px"><strong>No exercises found</strong>${eq ? 'Try clearing the equipment filter, or tap + New.' : 'Tap + New to add one.'}</div>`)}
    ${picking ? `<div class="pick-bar"><span><b id="pick-count">${S.picking.size}</b> selected<small class="pick-hint">Next: review and set up</small></span>
      <button class="btn accent" id="pick-done" ${S.picking.size ? '' : 'disabled'}>Continue \u2192</button></div>` : ''}`;
  $('#fab').hidden = true;
  if (picking) wirePickSources();
  const qInput = $('#ex-q');
  qInput.oninput = () => {
    S.exQuery = qInput.value;
    clearTimeout(renderExercises._t);
    renderExercises._t = setTimeout(() => { const pos = qInput.selectionStart; renderExercises(folderId); const n = $('#ex-q'); n.focus(); n.setSelectionRange(pos, pos); }, 200);
  };
  $('#ex-filter').onclick = () => exerciseFilterSheet(() => renderExercises(folderId));
  const ce = $('#clear-eq'); if (ce) ce.onclick = () => { S.exEquip = ''; renderExercises(folderId); };
  const mf = $('#manage-folders'); if (mf) mf.onclick = () => manageFoldersSheet('Workout');
  const ps = $('#pick-start'); if (ps) ps.onclick = () => { S.picking = new Set(); route(); };
  const pc = $('#pick-cancel'); if (pc) pc.onclick = () => {
    const back = S.pickTarget; S.picking = null; S.pickDay = null; S.pickTarget = null;
    if (back) location.hash = `#workout/${back}`; else route();
  };
  const ne = $('#new-ex'); if (ne) ne.onclick = () => exerciseSheet(null, null, { folderId: active, equipment: eq || null });
  view.querySelectorAll('[data-more]').forEach(b => b.onclick = () => {
    const g = groups[Number(b.dataset.more)], box = view.querySelector(`[data-group="${b.dataset.more}"]`);
    const shown = box.querySelectorAll('[data-ex]').length, next = g.list.slice(shown, shown + 40);
    box.insertAdjacentHTML('beforeend', next.map(row).join(''));
    const left = g.list.length - shown - next.length;
    if (left > 0) b.textContent = `Show more (${left} more)`; else b.remove();
  });
  // One handler for all rows (cheaper than one per row, and covers rows added by Show more).
  view.onclick = async e => {
    const star = e.target.closest && e.target.closest('[data-fav]');
    if (star) {
      e.stopPropagation(); e.preventDefault();
      const on = await toggleFav(star.dataset.fav);
      star.classList.toggle('on', on); star.textContent = STAR(on); star.setAttribute('aria-pressed', on);
      if (favOnly && !on) { const r = star.closest('[data-ex]'); if (r) r.remove(); }
      return;
    }
    const b = e.target.closest && e.target.closest('[data-ex]');
    if (!b || !view.contains(b)) return;
    if (picking) {
      const k = b.dataset.pick;
      if (S.picking.has(k)) S.picking.delete(k); else S.picking.add(k);
      b.classList.toggle('picked', S.picking.has(k));
      b.querySelector('.tick-box').textContent = S.picking.has(k) ? '\u2713' : '';
      $('#pick-count').textContent = S.picking.size;
      $('#pick-done').disabled = !S.picking.size;
      return;
    }
    exerciseSheet(null, byId(S.exercises, b.dataset.ex));
  };
  if (picking) $('#pick-done').onclick = () => buildRoutineSheet();
}

// Equipment filter shared by Exercises and Videos: any equipment, only what I have, or one kind;
// plus editing "my equipment" (saved to the account).
function equipSectionHTML() {
  const mine = new Set(myEquip()), cur = S.exEquip || '';
  const opt = (v, label) => `<label class="item radio-row"><input type="radio" name="eqf" value="${esc(v)}" ${cur === v ? 'checked' : ''}><span class="title">${label}</span></label>`;
  return `<h2 style="margin-top:4px">Equipment</h2>
    <div class="list">${opt('', 'Any equipment')}${opt('__mine', 'Only my equipment' + (mine.size ? '' : ' (pick it below)'))}
      ${EQUIPMENT.map(e => opt(e, esc(e))).join('')}</div>
    <h2>My equipment</h2>
    <p class="small muted" style="margin-top:-4px">Bodyweight always counts. Saved to your account.</p>
    <div class="chips wrap-chips" id="my-eq">${EQUIPMENT.filter(e => e !== 'Bodyweight').map(e => `<button type="button" class="chip ${mine.has(e) ? 'active' : ''}" data-myeq="${esc(e)}">${mine.has(e) ? '\u2713 ' : ''}${esc(e)}</button>`).join('')}</div>`;
}
function wireEquipSection(sh) {
  const mine = new Set(myEquip());
  sh.querySelectorAll('[data-myeq]').forEach(b => b.onclick = () => {
    const e = b.dataset.myeq; mine.has(e) ? mine.delete(e) : mine.add(e);
    b.classList.toggle('active', mine.has(e)); b.textContent = (mine.has(e) ? '\u2713 ' : '') + e;
  });
  // returns a function that applies the choices
  return async () => {
    const pick = sh.querySelector('[name=eqf]:checked');
    S.exEquip = pick ? pick.value : '';
    const list = [...mine];
    if (list.join('|') !== myEquip().join('|') && !S.offline) {
      const r = await sb.auth.updateUser({ data: { equipment: list } });
      if (!r.error && r.data && r.data.user && S.session) S.session.user = r.data.user;
      else if (r.error) toast('Could not save your equipment');
    }
  };
}
function exerciseFilterSheet(done) {
  openSheet(`<h3>Filter exercises</h3>${equipSectionHTML()}
    <button class="btn block" id="eqf-done" style="margin-top:14px">Show exercises</button>`, sh => {
    const apply = wireEquipSection(sh);
    sh.querySelector('#eqf-done').onclick = async () => { await apply(); closeSheet(); done(); };
  });
}

function manageFoldersSheet(cat) {
  const draw = () => `<h3>${esc(cat)} folders</h3>
    <div class="list">${foldersOf(cat).map((f, i, arr) => `<div class="item">
      <input class="input grow" data-rename="${f.id}" value="${esc(f.name)}" style="min-height:40px">
      <div class="reorder">
        <button class="icon-btn" data-fmove="${f.id}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button>
        <button class="icon-btn" data-fmove="${f.id}:1" ${i === arr.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.down}</button>
      </div>
      <button class="icon-btn" data-fdel="${f.id}" aria-label="Delete folder">${ICON.trash}</button>
    </div>`).join('') || '<p class="muted">No folders yet.</p>'}</div>
    <form class="row" id="nf" style="margin-top:12px"><input class="input grow" name="name" placeholder="New folder, e.g. Glutes" maxlength="40">
      <button class="btn" type="submit">Add</button></form>
    <button class="btn secondary block" id="fdone" style="margin-top:12px">Done</button>`;
  const wire = sh => {
    sh.querySelector('#nf').onsubmit = async e => {
      e.preventDefault();
      const name = e.target.name.value.trim(); if (!name) return;
      S.folders.push(await q(sb.from('folders').insert({ category: cat, name, position: foldersOf(cat).length }).select().single()));
      sh.innerHTML = draw(); wire(sh);
    };
    sh.querySelectorAll('[data-rename]').forEach(inp => inp.onchange = async () => {
      const f = byId(S.folders, inp.dataset.rename); const name = inp.value.trim(); if (!name) return;
      await q(sb.from('folders').update({ name }).eq('id', f.id)); f.name = name;
    });
    sh.querySelectorAll('[data-fmove]').forEach(b => b.onclick = async () => {
      const [id, d] = b.dataset.fmove.split(':'); const arr = foldersOf(cat);
      const i = arr.findIndex(f => f.id === id), j = i + Number(d);
      [arr[i], arr[j]] = [arr[j], arr[i]]; arr.forEach((f, k) => (f.position = k));
      await Promise.all([arr[i], arr[j]].map(f => sb.from('folders').update({ position: f.position }).eq('id', f.id)));
      sh.innerHTML = draw(); wire(sh);
    });
    sh.querySelectorAll('[data-fdel]').forEach(b => b.onclick = async () => {
      const f = byId(S.folders, b.dataset.fdel);
      const n = myClips().filter(c => c.folder_id === f.id).length;
      if (n && !(await confirmSheet(`Delete \u201c${f.name}\u201d? Its ${n} video${n === 1 ? '' : 's'} stay in ${cat}, just not in a folder.`))) return manageFoldersSheet(cat);
      await q(sb.from('folders').delete().eq('id', f.id));
      S.folders = S.folders.filter(x => x !== f);
      S.clips.forEach(c => { if (c.folder_id === f.id) c.folder_id = null; });
      manageFoldersSheet(cat);
    });
    sh.querySelector('#fdone').onclick = () => { closeSheet(); route(); };
  };
  openSheet(draw(), wire);
}

function newCategorySheet(after) {
  openSheet(`<h3>New category</h3>
    <form class="stack" id="cat-form">
      <input class="input" name="name" placeholder="e.g. Stretching, Smoothies" maxlength="40" required autofocus>
      <button class="btn block" type="submit">Add category</button>
    </form>`, sh => {
    sh.querySelector('#cat-form').onsubmit = async e => {
      e.preventDefault();
      const name = new FormData(e.target).get('name').trim();
      if (!name) return;
      if (!S.cats.some(c => c.name.toLowerCase() === name.toLowerCase())) {
        const row = await q(sb.from('categories').insert({ name, position: S.cats.length }).select().single());
        S.cats.push(row);
      }
      closeSheet(); after && after(name);
    };
  });
}

// "New routine" or "Add to existing", as two buttons instead of a dropdown
// (a dropdown right above the name box kept catching taps on phones).
function routineTargetHTML(preselect) {
  const targets = S.workouts.filter(canEdit);
  const pre = preselect && targets.some(w => w.id === preselect) ? preselect : null;
  const any = targets.length > 0;
  return `<input type="hidden" name="workout" value="__new">
    ${any ? `<div class="seg target-seg"><button type="button" data-target="new">New routine</button>
      <button type="button" data-target="existing">Add to existing</button></div>` : ''}
    <label class="field" data-show="new">Routine name
      <input class="input" name="newname" placeholder="e.g. Monday core" autocomplete="off" enterkeyhint="done"></label>
    ${any ? `<div class="list" data-show="existing">${targets.map((w, i) => `<label class="item radio-row">
      <input type="radio" name="existing" value="${w.id}" ${(pre ? w.id === pre : i === 0) ? 'checked' : ''}><span class="title">${esc(w.name)}</span></label>`).join('')}</div>` : ''}`;
}
function wireRoutineTarget(f, mode) {
  const sh = f;
  const set = m => {
    if (!S.workouts.some(canEdit)) m = 'new';
    sh.querySelectorAll('[data-target]').forEach(b => b.classList.toggle('on', b.dataset.target === m));
    sh.querySelectorAll('[data-show]').forEach(el => (el.hidden = el.dataset.show !== m));
    const picked = sh.querySelector('[name=existing]:checked');
    f.workout.value = m === 'new' ? '__new' : (picked ? picked.value : '__new');
  };
  sh.querySelectorAll('[data-target]').forEach(b => b.onclick = () => set(b.dataset.target));
  sh.querySelectorAll('[name=existing]').forEach(r => r.onchange = () => (f.workout.value = r.value));
  set(mode);
}

// Build a workout ("routine") from the videos picked in the library.
// The picked exercises are listed in the sheet so they can be put in order
// and given their own number of sets (stretches start at 1) before saving.
const isStretch = x => {
  const folder = x && x.folder_id && byId(S.folders, x.folder_id);
  return !!((folder && /stretch/i.test(folder.name)) || /stretch|pose\b/i.test((x && x.name) || ''));
};
function buildRoutineSheet() {
  const keys = [...S.picking];
  const clips = keys.filter(k => k.startsWith('c:')).map(k => byId(S.clips, k.slice(2))).filter(Boolean);
  const rows = [];
  for (const k of keys) {
    if (k.startsWith('e:')) { const x = byId(S.exercises, k.slice(2)); if (x && !rows.some(r => r.ex === x)) rows.push({ ex: x }); continue; }
    const c = byId(S.clips, k.slice(2)); if (!c) continue;
    const mine = S.exercises.filter(x => x.clip_id === c.id);
    // Picking the video means the whole video when it has a whole-video exercise; its cuts are picked one by one.
    const whole = mine.find(x => x.start_sec == null && x.end_sec == null);
    const use = whole ? [whole] : mine;
    if (use.length) use.forEach(x => { if (!rows.some(r => r.ex === x)) rows.push({ ex: x }); });
    else rows.push({ clip: c });
  }
  const DEF = 1;
  rows.forEach(r => { r.sets = r.ex && isStretch(r.ex) ? 1 : DEF; r.touched = false; });
  const nEx = rows.length;
  const preDays = new Set(S.pickDay != null ? [S.pickDay] : []);
  const rowName = r => r.ex ? r.ex.name : (r.clip.title || 'Exercise');
  const listHTML = () => rows.map((r, i) => `<div class="item br-row">
      <div class="grow" style="flex:1;min-width:0"><div class="title">${esc(rowName(r))}</div>${r.ex ? `<div class="sub">${srcTag(srcOf(r.ex), true)}</div>` : ''}</div>
      <label class="br-sets"><span class="small muted">Sets</span><input class="input" type="number" inputmode="numeric" min="1" value="${r.sets}" data-sets="${i}" aria-label="Sets for ${esc(rowName(r))}"></label>
      <div class="reorder">
        <button type="button" class="icon-btn" data-bmove="${i}:-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button>
        <button type="button" class="icon-btn" data-bmove="${i}:1" ${i === rows.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.down}</button>
      </div></div>`).join('');
  openSheet(`${builderSteps(2)}
    <h3>Review and set up</h3>
    <form class="stack" id="br">
      <div><div class="small muted" style="font-weight:700;margin-bottom:6px">${nEx} in this routine \u00b7 order and sets</div>
        <div class="list" id="br-list">${listHTML()}</div></div>
      <div class="fields-2">
        <label class="field">Sets (all)<input class="input" name="sets" type="number" inputmode="numeric" min="1" value="${DEF}"></label>
        <label class="field">Rest between sets (s)<input class="input" name="rest" type="number" inputmode="numeric" min="0" value="0"></label>
      </div>
      <div class="step-sub">3 \u00b7 Save</div>
      ${routineTargetHTML(S.pickTarget)}
      ${folderFieldHTML('', 'data-show="new"')}
      <div><div class="small muted" style="font-weight:700;margin-bottom:6px">Repeat on (optional)</div>
        <div class="chips day-chips" id="br-days">${DAYS.map((d, i) => `<button type="button" class="chip ${preDays.has(i) ? 'active' : ''}" data-d="${i}">${d.slice(0, 3)}</button>`).join('')}</div></div>
      <div class="fields-2">
        <button class="btn big secondary block" type="submit" data-then="view">Save routine</button>
        <button class="btn big accent block" type="submit" data-then="start">Save and start</button>
      </div>
    </form>`, sh => {
    const f = sh.querySelector('#br');
    const list = sh.querySelector('#br-list');
    const days = new Set(preDays);
    const wireList = () => {
      list.querySelectorAll('[data-sets]').forEach(inp => inp.oninput = () => {
        const r = rows[Number(inp.dataset.sets)]; r.sets = Math.max(1, num(inp.value) || 1); r.touched = true;
      });
      list.querySelectorAll('[data-bmove]').forEach(b => b.onclick = () => {
        const [i, d] = b.dataset.bmove.split(':').map(Number), j = i + d;
        if (j < 0 || j >= rows.length) return;
        [rows[i], rows[j]] = [rows[j], rows[i]];
        list.innerHTML = listHTML(); wireList();
        const again = list.querySelector(`[data-bmove="${j}:${d}"]`) || list.querySelector(`[data-bmove="${j}:${-d}"]`);
        if (again) again.focus();
      });
    };
    wireList();
    f.sets.oninput = () => {
      const n = Math.max(1, num(f.sets.value) || 1);
      rows.forEach(r => { if (!r.touched && !(r.ex && isStretch(r.ex))) r.sets = n; });
      list.innerHTML = listHTML(); wireList();
    };
    wireRoutineTarget(f, S.pickTarget ? 'existing' : 'new');
    sh.querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
      const d = Number(b.dataset.d); days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('active');
    });
    let then = 'view';
    f.querySelectorAll('[data-then]').forEach(b => b.addEventListener('click', () => (then = b.dataset.then)));
    f.onsubmit = async e => {
      e.preventDefault();
      if (e.submitter && e.submitter.dataset.then) then = e.submitter.dataset.then;
      const btn = f.querySelector(`[data-then="${then}"]`) || f.querySelector('[type=submit]'); btn.disabled = true;
      try {
        let wid = f.workout.value;
        if (wid === '__new') {
          const name = f.newname.value.trim(); if (!name) { btn.disabled = false; return toast('Give the routine a name'); }
          const folder = f.folder.value.trim();
          const w = await q(sb.from('workouts').insert(folder ? { name, folder } : { name }).select().single()); S.workouts.push(w); wid = w.id;
        }
        for (const r of rows) {
          if (r.ex) continue;
          const ex = await q(sb.from('exercises').insert({ clip_id: r.clip.id, name: r.clip.title || 'Exercise' }).select().single());
          S.exercises.push(ex); r.ex = ex;
        }
        const rest = num(f.rest.value) ?? 0;
        let pos = S.items.filter(i => i.workout_id === wid).length;
        const out = rows.map(r => ({ workout_id: wid, exercise_id: r.ex.id, position: pos++, sets: Math.max(1, r.sets || 1), reps: r.ex.reps, seconds: r.ex.seconds, rest_seconds: rest }));
        S.items.push(...await q(sb.from('workout_items').insert(out).select()));
        const existing = new Set(S.schedule.filter(s => s.workout_id === wid).map(s => s.day_of_week));
        const add = [...days].filter(d => !existing.has(d)).map(d => ({ workout_id: wid, day_of_week: d, position: S.schedule.filter(s => s.day_of_week === d).length }));
        if (add.length) S.schedule.push(...await q(sb.from('schedule').insert(add).select()));
        S.picking = null; S.pickDay = null; S.pickTarget = null;
        closeSheet(); toast('Routine saved');
        location.hash = then === 'start' ? `#play/${wid}` : `#workout/${wid}`;
      } catch { btn.disabled = false; }
    };
  });
}

// ---------- Add a link ----------
function catOptions(selected) {
  return S.cats.map(c => `<option ${c.name === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
function folderOptions(cat, selected) {
  return `<option value="">No folder</option>` +
    foldersOf(cat).map(f => `<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${esc(f.name)}</option>`).join('') +
    `<option value="__new">+ New folder\u2026</option>`;
}
function wireFolderSelect(form) {
  const label = form.folder.closest('label');
  const box = document.createElement('div');
  box.className = 'row'; box.hidden = true;
  box.innerHTML = `<input class="input grow" placeholder="New folder name" maxlength="40"><button class="btn" type="button">Add</button>`;
  (label.parentElement.classList.contains('fields-2') ? label.parentElement : label).after(box);
  const input = box.querySelector('input');
  const add = async () => {
    const name = input.value.trim(); if (!name) return;
    const cat = form.category.value;
    let f = foldersOf(cat).find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!f) { f = await q(sb.from('folders').insert({ category: cat, name, position: foldersOf(cat).length }).select().single()); S.folders.push(f); }
    form.folder.innerHTML = folderOptions(cat, f.id);
    input.value = ''; box.hidden = true;
  };
  box.querySelector('button').onclick = add;
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  form.folder.onchange = () => {
    box.hidden = form.folder.value !== '__new';
    if (!box.hidden) input.focus();
  };
  const prevCat = form.category.onchange;
  form.category.onchange = e => { box.hidden = true; prevCat && prevCat(e); };
}

// Turn a platform's page title into a short, readable exercise or recipe name.
function cleanTitle(title, description) {
  const generic = /^(facebook|reels?|watch|log in.*|instagram|tiktok.*|youtube|video)$/i;
  let t = (title || '').trim();
  if (!t || generic.test(t)) t = (description || '').trim();
  const ig = t.match(/on Instagram:\s*["\u201c](.+?)["\u201d]?$/i);
  if (ig) t = ig[1];
  t = t.split(/\s+\|\s+/).filter(p => !/\b(views?|reactions?|likes?|comments?|shares?)\b/i.test(p) && !/^by\s/i.test(p)).join(' | ') || t;
  t = t.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s{2,}/g, ' ').trim();
  t = t.split(/(?<=[.!?])\s|\n/)[0].trim();
  if (t.length > 70) t = t.slice(0, 70).replace(/\s+\S*$/, '') + '\u2026';
  return generic.test(t) ? '' : t;
}

async function lookupLink(url) {
  try {
    const { data, error } = await sb.functions.invoke('link-info', { body: { url } });
    if (error || !data || data.error) return null;
    return data;
  } catch { return null; }
}

function openAddSheet(prefill = {}) {
  const url = findUrl(prefill.url) || findUrl(prefill.text) || '';
  let title = prefill.title || '';
  if (!title && prefill.text) title = cleanTitle(prefill.text.replace(url, ''), '');
  const cat0 = prefill.category || 'Workout';
  let file = prefill.file || null;
  openSheet(`<h3>${prefill.attachExercise ? 'Add a video to \u201c' + esc(prefill.title || 'exercise') + '\u201d' : 'Save a video'}</h3>
    <form class="stack" id="add-form">
      <label class="field">Link<input class="input" name="url" type="url" inputmode="url" value="${esc(url)}"
        placeholder="Paste a Facebook, YouTube, Instagram or TikTok link" ${url || file ? '' : 'autofocus'}></label>
      <div class="row" id="add-preview" style="gap:12px"></div>
      <div class="file-row">
        <label class="btn secondary icon-label" style="flex:none">${ICON.upload} Video file<input type="file" name="file" accept="video/*" hidden></label>
        <span class="small muted" id="file-label">${file ? esc(file.name || 'Shared video') : 'Optional: a video file you own or have permission to use'}</span>
      </div>
      <label class="field" id="attach-wrap" hidden>This video file is for
        <select class="input" name="attach"></select></label>
      <label class="field">Name<input class="input" name="title" value="${esc(title)}" placeholder="Name it, or leave it for the video\u2019s own title"></label>
      <div class="fields-2">
        <label class="field">Category<select class="input" name="category">${catOptions(cat0)}</select></label>
        <label class="field">Folder<select class="input" name="folder">${folderOptions(cat0, prefill.folder_id || null)}</select></label>
      </div>
      <details id="workout-bits" class="more-details">
        <summary>Exercise details (optional)</summary>
        <div class="stack" style="margin-top:10px">
          <div class="fields-2">
            <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" placeholder="e.g. 12"></label>
            ${timeFieldHTML('or time (min : sec)', null)}
          </div>
          <label class="toggle"><input type="checkbox" name="each_side"> Each side</label>
        </div>
      </details>
      <button class="btn big block" type="submit">Save video</button>
      <p class="small muted" style="text-align:center;margin:-4px 0 0">You can cut exercises from it or add it to a routine after saving.</p>
    </form>`, sh => {
    const form = sh.querySelector('#add-form');
    const preview = sh.querySelector('#add-preview');
    const bits = sh.querySelector('#workout-bits');
    let info = null, lookedUp = '', titleEdited = !!title, seq = 0;
    form.title.oninput = () => (titleEdited = true);
    const drawPreview = (p, state) => {
      const thumb = (info && info.image) || (p && p.thumbnail);
      preview.innerHTML = !p ? '' : `
        ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:54px;height:72px;object-fit:cover;border-radius:10px">` : ''}
        <div class="small muted">${state === 'loading' ? 'Looking up the video\u2026' : `From ${esc(PLATFORM_LABEL[p.platform] || p.platform)}${p.platform === 'other' ? ' (opens the original link)' : ''}`}</div>`;
      if (!titleEdited) form.title.placeholder = state === 'loading' ? 'Looking up the video\u2026' : 'Name it, or leave it for the video\u2019s own title';
    };
    const update = async () => {
      bits.hidden = form.category.value !== 'Workout' || !!prefill.attachExercise;
      const raw = findUrl(form.url.value) || '';
      const p = raw ? parseLink(raw) : null;
      if (!p) { drawPreview(null); return; }
      if (raw === lookedUp) return drawPreview(p);
      lookedUp = raw; info = null;
      drawPreview(p, 'loading');
      const my = ++seq;
      const res = await lookupLink(raw);
      if (my !== seq) return;
      info = res;
      const suggestion = res ? cleanTitle(res.title, res.description) : '';
      if (!titleEdited && suggestion) form.title.value = suggestion;
      form.title.placeholder = 'e.g. Banded side twist';
      drawPreview(p);
    };
    form.url.oninput = () => { clearTimeout(update._t); update._t = setTimeout(update, 350); };
    form.category.onchange = () => { form.folder.innerHTML = folderOptions(form.category.value, null); update(); };
    wireFolderSelect(form);
    const fileLabel = sh.querySelector('#file-label');
    const attachWrap = sh.querySelector('#attach-wrap');
    const newOnly = [...sh.querySelectorAll('#add-form > :not(#attach-wrap):not(.file-row):not([type=submit]):not(#add-preview)')];
    const showFile = () => {
      fileLabel.textContent = file ? `${file.name || 'Shared video'} \u00b7 ${(file.size / 1048576).toFixed(1)} MB` : fileLabel.textContent;
      if (file && !titleEdited && !form.title.value) form.title.placeholder = 'e.g. Banded side twist';
      if (!file) return;
      const waiting = S.clips.filter(c => !c.storage_path && c.platform !== 'youtube');
      if (!waiting.length) return;
      let last = null;
      try { const l = JSON.parse(localStorage.getItem('lastExternal') || 'null'); if (l && Date.now() - l.t < 3 * 3600e3) last = l.id; } catch {}
      form.attach.innerHTML = `<option value="">A new video</option>` +
        waiting.map(c => `<option value="${c.id}" ${c.id === last ? 'selected' : ''}>${esc(c.title || 'Untitled video')}</option>`).join('');
      attachWrap.hidden = false;
      const sync = () => {
        newOnly.forEach(el => (el.hidden = !!form.attach.value));
        if (!form.attach.value) bits.hidden = form.category.value !== 'Workout';
        form.querySelector('[type=submit]').textContent = form.attach.value ? 'Attach video' : 'Save video';
      };
      form.attach.onchange = sync; sync();
    };
    form.file.onchange = () => { if (form.file.files[0]) { file = form.file.files[0]; showFile(); } };
    showFile();
    update();
    form.onsubmit = async e => {
      e.preventDefault();
      if (file && form.attach && form.attach.value) {
        const target = byId(S.clips, form.attach.value);
        const btn = form.querySelector('[type=submit]'); btn.disabled = true;
        closeSheet();
        location.hash = `#clip/${target.id}`;
        setTimeout(() => {
          const st = document.querySelector('#rec-status') || document.querySelector('#attach-status');
          attachFile(target, file, st);
        }, 50);
        return;
      }
      const raw = findUrl(form.url.value) || form.url.value.trim();
      let p = raw ? parseLink(raw) : null;
      if (!p && !file) return toast('Paste a link or choose a video file');
      if (!p) p = { platform: 'file', videoId: null, url: null };
      // A share link may resolve to a proper video link with an id we can play.
      if (info && info.finalUrl && !p.videoId) {
        const better = parseLink(info.finalUrl);
        if (better && better.videoId && better.platform === p.platform) p = { ...better, url: p.url };
      }
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try {
        let up = null;
        if (file) {
          try { up = await uploadVideoFile(file, msg => (btn.textContent = msg)); }
          catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Save video'; return; }
          up.duration = await fileDuration(file);
        }
        const clip = await q(sb.from('clips').insert({
          url: p.url, platform: p.platform, video_id: p.videoId,
          storage_path: up ? up.path : null,
          ...(up && up.duration ? { duration_sec: up.duration } : {}),
          title: form.title.value.trim() || null,
          thumbnail_url: (info && info.image) || p.thumbnail || (up && up.thumb) || null,
          category: form.category.value,
          folder_id: form.folder.value && form.folder.value !== '__new' ? form.folder.value : null,
          // A file added to a built-in exercise is that exercise's demonstration, not one of "my videos".
          is_stock: !!(S.isAdmin && up && prefill.attachExercise && (byId(S.exercises, prefill.attachExercise) || {}).is_stock),
        }).select().single());
        S.clips.unshift(clip);
        const target = prefill.attachExercise && byId(S.exercises, prefill.attachExercise);
        if (target) {
          // Adding a video to an existing exercise from the list.
          if (target.is_stock && !S.isAdmin) {
            // Your own video for a built-in exercise: kept for your household, the built-in stays as it is.
            await q(sb.from('exercise_clips').upsert({ exercise_id: target.id, clip_id: clip.id, start_sec: p.startHint ?? null }));
          } else {
            await q(sb.from('exercises').update({ clip_id: clip.id, start_sec: p.startHint ?? null }).eq('id', target.id));
          }
          target.clip_id = clip.id; target.start_sec = p.startHint ?? null;
        } else if (clip.category === 'Workout') {
          const ex = await q(sb.from('exercises').insert({
            clip_id: clip.id, name: clip.title || 'Exercise', folder_id: clip.folder_id,
            reps: num(form.reps.value), seconds: num(form.seconds.value), each_side: form.each_side.checked,
            start_sec: p.startHint ?? null,
          }).select().single());
          S.exercises.push(ex);
        }
        closeSheet();
        toast('Saved');
        location.hash = `#clip/${clip.id}`;
      } catch { btn.disabled = false; btn.textContent = 'Save video'; }
    };
  });
}

// ---------- Clip ----------
function renderClip(id) {
  const clip = byId(S.clips, id);
  if (!clip) { location.hash = '#library'; return; }
  setTitle(clip.title || 'Video', `
    ${clip.url ? `<a class="icon-btn" href="${esc(clip.url)}" target="_blank" rel="noopener" aria-label="Open original">${ICON.link}</a>` : ''}
    <button class="icon-btn fav-head ${isFavClip(clip.id) ? 'on' : ''}" id="clip-fav" aria-pressed="${isFavClip(clip.id)}" aria-label="Favorite">${STAR(isFavClip(clip.id))}</button>
    ${canEdit(clip) ? `<button class="icon-btn" id="clip-edit" aria-label="Edit">${ICON.edit}</button>` : ''}`);
  const cf = $('#clip-fav');
  if (cf) cf.onclick = async () => { const on = await toggleFavClip(clip.id); cf.classList.toggle('on', on); cf.textContent = STAR(on); cf.setAttribute('aria-pressed', on); };
  const exs = S.exercises.filter(e => e.clip_id === id);
  const clipLocked = !canEdit(clip);
  view.innerHTML = `
    <div class="player ${clip.platform === 'youtube' && !/\/shorts\//.test(clip.url) ? 'landscape' : ''}" id="player"></div>
    <div class="loop-bar" id="loop-bar" hidden></div>
    <div class="row spread" style="margin-top:10px">
      <span class="muted small">${esc(clip.category)} · ${clip.storage_path ? 'Your video file' : esc(PLATFORM_LABEL[clip.platform] || clip.platform)}</span>
      <span class="muted small" id="now"></span>
    </div>
    ${clip.is_stock ? `<p class="small muted stock-note" style="margin-top:8px">${STOCK_BADGE} An example video picked by Snipset.</p>` : ''}
    <div class="file-row" style="margin-top:8px" ${(clip.platform === 'facebook' && !clip.storage_path) || clipLocked ? 'hidden' : ''}>
      <label class="btn icon-label ${clip.storage_path || clip.platform === 'youtube' ? 'ghost' : 'secondary'}" style="flex:none">
        ${ICON.upload} ${clip.storage_path ? 'Replace video file' : 'Attach a video file'}<input type="file" id="attach" accept="video/*" hidden></label>
      <span class="small muted" id="attach-status">${clip.storage_path || clip.platform === 'youtube' ? '' : 'If it won\u2019t play here, open the original, or attach a video you own or have permission to use.'}</span>
    </div>
    ${clip.category === 'Workout' || exs.length ? (() => {
      const wholes = exs.filter(x => srcOf(x) === 'video'), cuts = exs.filter(x => srcOf(x) !== 'video');
      const exRow = ex => `<div class="item">
          <div class="grow"><div class="title">${esc(ex.name)}</div>
            <div class="sub">${esc([ex.start_sec == null && ex.end_sec == null ? '' : rangeLabel(ex), exDose(ex)].filter(Boolean).join(' \u00b7 ') || 'Start to finish')}</div></div>
          <button class="icon-btn" data-preview="${ex.id}" aria-label="Play ${esc(ex.name)}">${ICON.play}</button>
          ${canEdit(ex) ? `<button class="icon-btn" data-edit="${ex.id}" aria-label="Edit ${esc(ex.name)}">${ICON.edit}</button>` : ''}
        </div>`;
      const len = clip.duration_sec && !isLoopClip(clip) ? fmtLen(clip.duration_sec) : '';
      return `<h2>How would you like to use this video?</h2>
      <section class="use-card use-video">
        <div class="use-head"><span class="use-ic">${SRC.video.icon}</span><div><b>Use the whole video</b><small>Follow along from start to finish${len ? ' \u00b7 ' + len : ''}.</small></div></div>
        ${wholes.length ? `<div class="list">${wholes.map(exRow).join('')}</div>` : ''}
        <button class="btn accent block" id="use-whole">Add the full video to a routine</button>
      </section>
      <section class="use-card use-clips">
        <div class="use-head"><span class="use-ic">${SRC.clip.icon}</span><div><b>Use individual exercises</b><small>Clip the moves you like and use each one on its own.</small></div></div>
        <div class="list" id="ex-list">${cuts.map(exRow).join('') || '<p class="small muted" style="margin:0">No exercise clips yet.</p>'}</div>
        ${!clipLocked && canSplit(clip) ? `<button class="btn secondary block" id="split-ex">\u2702 Split into exercises</button>` : ''}
        <button class="btn secondary block" id="add-ex">+ Create ${cuts.length ? 'another' : 'an'} exercise clip</button>
        ${cuts.length ? `<button class="btn ghost block" id="clips-to-routine">Add exercise clips to a routine</button>` : ''}
      </section>`;
    })() : ''}
    <h2>Notes</h2>
    <textarea class="input" id="notes" ${clipLocked ? 'readonly' : ''} placeholder="${clip.category === 'Recipes' ? 'Ingredients, oven temperature, changes you made…' : 'Anything to remember'}">${esc(clip.notes || '')}</textarea>
    ${clipLocked ? '' : `<div class="notes-bar"><span class="small muted" id="notes-status">Notes save automatically.</span>
      <button class="btn secondary" id="notes-save" hidden>Save</button></div>`}
    ${S.isAdmin && !isLoopClip(clip) && (!clip.is_stock || clip.household_id) ? `<button class="btn secondary block" id="c-publish" style="margin-top:16px">${clip.is_stock ? 'Move back to household videos' : 'Make it a Snipset example'}</button>` : ''}`;

  const needsFile = clip.platform === 'facebook' && !clip.storage_path;
  if (needsFile && !S.tryEmbed.has(clip.id)) {
    $('#player').innerHTML = recordCardHTML(clip);
    $('#player').classList.add('record-host');
    wireRecordCard(clip);
  } else {
    S.player = mountPlayer($('#player'), clip, { start: 0 });
  }
  const now = $('#now');
  const tick = setInterval(() => {
    if (!document.body.contains(now)) return clearInterval(tick);
    const t = S.player && S.player.getTime();
    now.textContent = t != null ? fmtTime(t) : '';
  }, 400);

  if (!clipLocked) $('#clip-edit').onclick = () => editClipSheet(clip);
  const cPub = $('#c-publish');
  if (cPub) cPub.onclick = async () => {
    const on = !clip.is_stock;
    // The video's exercises go with it, so everyone sees them too.
    const exs = S.exercises.filter(x => x.clip_id === clip.id && (on ? !x.is_stock : x.household_id));
    const msg = on
      ? `Show \u201c${clip.title || 'this video'}\u201d to everyone as a Snipset example?` + (exs.length ? ` Its ${exs.length} exercise${exs.length === 1 ? '' : 's'} become built-in too.` : '')
      : `Move \u201c${clip.title || 'this video'}\u201d back to your household videos? Other households will stop seeing it.`;
    if (!(await confirmSheet(msg, on ? 'Make it an example' : 'Move it back'))) return;
    cPub.disabled = true;
    try {
      await q(sb.from('clips').update({ is_stock: on }).eq('id', clip.id)); clip.is_stock = on;
      for (const x of exs) { await q(sb.from('exercises').update({ is_stock: on }).eq('id', x.id)); x.is_stock = on; }
      toast(on ? 'Now a Snipset example' : 'Back in your household videos'); route();
    } catch { cPub.disabled = false; }
  };
  $('#attach').onchange = e => attachFile(clip, e.target.files[0], $('#attach-status'));
  // Notes save by themselves a moment after typing stops (and when leaving the box);
  // the Save button shows while there are changes, for anyone who'd rather tap it.
  const notes = $('#notes'), nStatus = $('#notes-status'), nSave = $('#notes-save');
  let nTimer = null, saved = clip.notes || '';
  const saveNotes = async () => {
    clearTimeout(nTimer);
    const val = notes.value;
    if (val === saved || clipLocked) return;
    if (nStatus) nStatus.textContent = 'Saving\u2026';
    try {
      await q(sb.from('clips').update({ notes: val }).eq('id', clip.id));
      clip.notes = val; saved = val;
      if (notes.value === val) { if (nSave) nSave.hidden = true; if (nStatus) nStatus.textContent = '\u2713 Saved'; }
    } catch { if (nStatus) nStatus.textContent = 'Not saved yet. Tap Save to try again.'; }
  };
  if (!clipLocked) {
    notes.oninput = () => {
      if (nSave) nSave.hidden = notes.value === saved;
      if (nStatus) nStatus.textContent = 'Unsaved changes';
      clearTimeout(nTimer); nTimer = setTimeout(saveNotes, 1500);
    };
    notes.onblur = saveNotes;
    if (nSave) nSave.onclick = saveNotes;
  }
  view.querySelectorAll('[data-preview]').forEach(b => b.onclick = () => {
    const ex = byId(S.exercises, b.dataset.preview);
    stopPlayer();
    S.player = mountPlayer($('#player'), clip, { start: ex.start_sec ?? 0, end: ex.end_sec, loop: true, autoplay: true, muted: false, ...loopOpts() });
    const lb = $('#loop-bar'); if (isPart(ex)) wireLoopBar(lb); else lb.hidden = true;
    $('#player').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => exerciseSheet(clip, byId(S.exercises, b.dataset.edit)));
  const addEx = $('#add-ex'); if (addEx) addEx.onclick = () => exerciseSheet(clip, null);
  const splitB = $('#split-ex'); if (splitB) splitB.onclick = () => splitSheet(clip);
  const uw = $('#use-whole'); if (uw) uw.onclick = async () => {
    // The whole video becomes one follow-along item; make that entry the first time.
    let whole = exs.find(x => srcOf(x) === 'video');
    if (!whole) {
      try {
        whole = await q(sb.from('exercises').insert({ name: clip.title || 'Full video', clip_id: clip.id, folder_id: clip.folder_id || null }).select().single());
        S.exercises.push(whole); exs.push(whole);
      } catch { return; }
    }
    addToWorkoutSheet([whole]);
  };
  const ctr = $('#clips-to-routine'); if (ctr) ctr.onclick = () => addToWorkoutSheet(exs.filter(x => srcOf(x) !== 'video'));
}

// Attach a recording or saved video to an existing clip.
async function attachFile(clip, f, statusEl) {
  if (!f) return;
  const say = msg => { if (statusEl) statusEl.textContent = msg; };
  try {
    stopPlayer();
    const up = await uploadVideoFile(f, say);
    const old = clip.storage_path;
    const patch = { storage_path: up.path };
    const dur = await fileDuration(f);
    if (dur) patch.duration_sec = dur;
    if (!clip.thumbnail_url && up.thumb) patch.thumbnail_url = up.thumb;
    await q(sb.from('clips').update(patch).eq('id', clip.id));
    Object.assign(clip, patch);
    if (old) sb.storage.from('videos').remove([old]);
    localStorage.removeItem('lastExternal');
    toast('Video file added. Now set start and end for each exercise.');
    if (location.hash === `#clip/${clip.id}`) route(); else location.hash = `#clip/${clip.id}`;
  } catch (err) { say(err.message); toast(err.message); }
}

function recordCardHTML(clip) {
  const bg = clip.thumbnail_url ? `background:linear-gradient(rgba(8,18,19,.72),rgba(8,18,19,.88)),center/cover no-repeat url('${esc(clip.thumbnail_url)}')` : '';
  return `<div class="record-card" style="${bg}">
    <div class="record-inner">
      <div class="record-title">This reel can\u2019t play inside Snipset</div>
      <p>Facebook doesn\u2019t let most reels play in other apps. Watch it in Facebook, or attach a video file you own or have permission to use \u2014 then you can trim, loop and play it here.</p>
      <div class="record-actions">
        <a class="btn secondary" id="rec-open" href="${esc(clip.url)}" target="_blank" rel="noopener">Open in Facebook</a>
        <label class="btn accent">Attach a video file<input type="file" id="rec-file" accept="video/*" hidden></label>
      </div>
      <div class="small" id="rec-status" style="min-height:1.2em;margin-top:8px"></div>
      <button class="btn ghost small" id="rec-try" style="color:#cfe3df">Try playing it here anyway</button>
    </div>
  </div>`;
}
function wireRecordCard(clip) {
  $('#rec-open').onclick = () => localStorage.setItem('lastExternal', JSON.stringify({ id: clip.id, t: Date.now() }));
  $('#rec-file').onchange = e => attachFile(clip, e.target.files[0], $('#rec-status'));
  $('#rec-try').onclick = () => { S.tryEmbed.add(clip.id); route(); };
}

function editClipSheet(clip) {
  openSheet(`<h3>Edit video</h3>
    <form class="stack" id="clip-form">
      <label class="field">Name<input class="input" name="title" value="${esc(clip.title || '')}"></label>
      <div class="fields-2">
        <label class="field">Category<select class="input" name="category">${catOptions(clip.category)}</select></label>
        <label class="field">Folder<select class="input" name="folder">${folderOptions(clip.category, clip.folder_id)}</select></label>
      </div>
      <button class="btn block" type="submit">Save</button>
      <button class="btn danger block" type="button" id="del-clip">Delete video</button>
    </form>`, sh => {
    const f = sh.querySelector('#clip-form');
    f.category.onchange = () => (f.folder.innerHTML = folderOptions(f.category.value, null));
    wireFolderSelect(f);
    f.onsubmit = async e => {
      e.preventDefault();
      const fid = f.folder.value && f.folder.value !== '__new' ? f.folder.value : null;
      const patch = { title: f.title.value.trim() || null, category: f.category.value, folder_id: fid };
      await q(sb.from('clips').update(patch).eq('id', clip.id));
      Object.assign(clip, patch);
      if (patch.category === 'Workout' && !S.exercises.some(x => x.clip_id === clip.id)) {
        S.exercises.push(await q(sb.from('exercises').insert({ clip_id: clip.id, name: clip.title || 'Exercise' }).select().single()));
      }
      closeSheet(); route(); toast('Saved');
    };
    sh.querySelector('#del-clip').onclick = async () => {
      const inUse = S.items.some(i => S.exercises.some(x => x.id === i.exercise_id && x.clip_id === clip.id));
      if (!(await confirmSheet('Delete this video? Its exercises stay in your list and workouts, just without a video.'))) return;
      await q(sb.from('clips').delete().eq('id', clip.id), 'Deleted');
      if (clip.storage_path) sb.storage.from('videos').remove([clip.storage_path]);
      await loadAll(); location.hash = '#library';
    };
  });
}

const EQUIPMENT = ['Bodyweight', 'Resistance band', 'Dumbbell', 'Barbell', 'Kettlebell', 'Machine', 'Cable Machine', 'Suspension Straps'];
function equipmentOptions(selected) {
  return `<option value="">Not set</option>` + EQUIPMENT.map(e => `<option ${e === selected ? 'selected' : ''}>${e}</option>`).join('');
}
function workoutFolderOptions(selected) {
  return `<option value="">No folder</option>` +
    foldersOf('Workout').map(f => `<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
}
const exFolderId = ex => ex.folder_id || (ex.clip_id && (byId(S.clips, ex.clip_id) || {}).folder_id) || null;

// ---------- repeat a cut part: until stopped, or a set number of times ----------
const LOOP_CHOICES = [0, 1, 2, 3, 5];
const curLoops = () => { const n = Number(localStorage.getItem('loops') || 0); return LOOP_CHOICES.includes(n) ? n : 0; };
const isPart = ex => !!ex && (ex.start_sec != null || ex.end_sec != null);
function loopBarHTML() {
  const n = curLoops();
  return `<span class="small muted">\u{1F501} Repeat</span>
    ${LOOP_CHOICES.map(k => `<button type="button" class="chip small-chip ${k === n ? 'active' : ''}" data-loops="${k}" aria-pressed="${k === n}">${k ? k + '\u00d7' : '\u221e'}</button>`).join('')}
    <span class="small muted loop-count" id="loop-count"></span>`;
}
function showLoopCount(done, max) {
  const el = $('#loop-count'); if (!el) return;
  el.textContent = max === Infinity ? (done ? `played ${done + 1}\u00d7` : '') : done ? `${done} of ${max} done` : '';
}
function wireLoopBar(bar) {
  bar.innerHTML = loopBarHTML(); bar.hidden = false;
  bar.querySelectorAll('[data-loops]').forEach(b => b.onclick = () => {
    try { localStorage.setItem('loops', b.dataset.loops); } catch {}
    bar.querySelectorAll('[data-loops]').forEach(c => { const on = c === b; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on); });
    if (S.player && S.player.setLoops) S.player.setLoops(Number(b.dataset.loops));
    if (S.player && S.player.play) S.player.play();
  });
}
const loopOpts = () => ({ loops: curLoops(), onLoop: showLoopCount });

// ---------- split a video into exercises: chapters from the description, or mark as you watch ----------
// Archived Dec 30, 2026: hidden until AI imports (option 2) are tested. Set to true to bring the button back.
const SPLIT_ENABLED = false;
const canSplit = clip => SPLIT_ENABLED && !!clip && !isLoopClip(clip) && (clip.platform === 'youtube' || clip.platform === 'vimeo' || !!clip.storage_path);
const TIME_RE = /(?:^|[\s(\[])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\]\-\u2013\u2014:.|])/;
// "0:45 Alternating Sit Through", "Alternating Sit Through - 0:45", "1:02:10 Cool down"
function parseChapters(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(TIME_RE); if (!m) continue;
    const name = (line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length)).replace(/^[\s\-\u2013\u2014:.|)\]]+|[\s\-\u2013\u2014:.|(\[]+$/g, '').replace(/\s{2,}/g, ' ').trim();
    const start = parseTime(m[1]);
    if (start == null || !name) continue;
    out.push({ name: name.slice(0, 80), start, ...moveDose(name) });
  }
  out.sort((a, b) => a.start - b.start);
  return out.length >= 2 ? out : [];
}
// Reps, time and each-side from text like "(8 Reps)", "(15 - 20 Reps)", "(6 Reps/Side)", "(30 sec)", "(6 Slow Reps)".
function moveDose(t) {
  const r = String(t).match(/(\d+)(?:\s*[-\u2013]\s*\d+)?\s*(?:[a-z]+\s+)?(reps?|x\b|seconds?|secs?|s\b|minutes?|mins?)/i);
  const out = { reps: null, seconds: null, each_side: /each side|\/\s*side|per side|\/\s*leg|each leg|\/\s*arm|each arm/i.test(t) };
  if (r) { const n = Number(r[1]); if (/^(rep|x)/i.test(r[2])) out.reps = n; else if (/^min/i.test(r[2])) out.seconds = n * 60; else out.seconds = n; }
  return out;
}
// Lines naming a move with a dose in brackets, e.g. "Alternating Sit Through (8 Reps)". No times.
function parseMoves(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(/^(.{3,90}?)\s*[(\[]\s*(\d+[^)\]]{0,30}?(?:reps?|seconds?|secs?|minutes?|mins?|x)\b[^)\]]{0,20})[)\]]/i);
    if (!m) continue;
    const name = m[1].replace(/^(?:movement|exercise|move)\s*\d+\s*[:.)-]?\s*/i, '').replace(/^\d+\s*[.)]\s*/, '').trim();
    if (!name || /^cues?\b/i.test(name)) continue;
    out.push({ name: name.slice(0, 80), start: null, ...moveDose(m[2]) });
  }
  return out;
}

function splitSheet(clip) {
  const wide = clip.platform === 'youtube' ? !/\/shorts\//.test(clip.url || '') : clip.platform === 'vimeo';
  let items = [], finalEnd = null;
  openSheet(`<h3>Split into exercises</h3>
    <div class="player ${wide ? 'landscape' : ''} trim-player" id="sp-player"></div>
    <div class="trim-times"><span id="sp-now">0:00</span><span class="small muted">${clip.duration_sec ? fmtTime(clip.duration_sec) : ''}</span></div>
    <details class="sp-paste" id="sp-paste">
      <summary><b>Paste the video\u2019s description</b> <span class="muted">(optional)</span></summary>
      <p class="small muted" style="margin:6px 0">If the description has chapter times (like \u201c0:45 Sit Through\u201d), Snipset sets them for you. If it only lists the moves (like \u201cSit Through (8 Reps)\u201d), it fills in the names and reps, and you mark when each one starts.</p>
      <textarea class="input" id="sp-text" rows="5" placeholder="Copy the description from YouTube and paste it here"></textarea>
      <button type="button" class="btn secondary block" id="sp-read" style="margin-top:8px">Find exercises</button>
    </details>
    <p class="small muted" id="sp-hint" style="margin:10px 0 6px">Play the video and tap the button each time a new exercise starts.</p>
    <div class="sp-markbar">
      <button type="button" class="btn big block" id="sp-mark">Mark start of an exercise</button>
      <div class="row" style="gap:8px;margin-top:6px">
        <button type="button" class="btn secondary" id="sp-endmark" style="flex:1">Mark the end</button>
        <button type="button" class="btn ghost" id="sp-undo" style="flex:1">Undo</button>
      </div>
    </div>
    <div class="list" id="sp-list" style="margin-top:12px"></div>
    <button type="button" class="btn block" id="sp-save" style="margin-top:12px" disabled>Save exercises</button>`, sh => {
    const box = sh.querySelector('#sp-player');
    if (S.player) try { S.player.pause(); } catch {}
    const tp = mountPlayer(box, clip, { start: 0 });
    const list = sh.querySelector('#sp-list'), markB = sh.querySelector('#sp-mark'), saveB = sh.querySelector('#sp-save');
    const hint = sh.querySelector('#sp-hint'), nowEl = sh.querySelector('#sp-now');
    const marks = []; // undo history: indexes of items that got a start, or 'end'
    const nextUnmarked = () => items.findIndex(x => x.on && x.start == null);
    const draw = () => {
      const timed = items.filter(x => x.on && x.start != null).sort((a, b) => a.start - b.start);
      list.innerHTML = items.map((x, i) => {
        const nxt = timed[timed.indexOf(x) + 1];
        const end = x.start == null ? null : nxt ? nxt.start : finalEnd;
        return `<div class="item sp-item ${x.on ? '' : 'off'}">
          <input type="checkbox" data-on="${i}" ${x.on ? 'checked' : ''} aria-label="Include">
          <div class="grow"><input class="input sp-name" data-name="${i}" value="${esc(x.name)}">
            <div class="sub">${x.start == null ? '<span class="muted">start not marked yet</span>' : `${fmtTime(x.start)}\u2013${end != null ? fmtTime(end) : 'end'}`}${x.reps ? ` \u00b7 ${x.reps} reps` : ''}${x.seconds ? ` \u00b7 ${fmtLen(x.seconds)}` : ''}${x.each_side ? ' \u00b7 each side' : ''}</div></div>
          ${x.start != null ? `<button type="button" class="chip" data-goi="${i}" aria-label="Play from here">\u25B6</button>` : ''}
        </div>`;
      }).join('');
      const ni = nextUnmarked();
      markB.textContent = ni >= 0 ? `Mark start of \u201c${items[ni].name}\u201d` : items.length ? 'Mark start of another exercise' : 'Mark start of an exercise';
      const n = timed.length;
      saveB.disabled = !n; saveB.textContent = n ? `Save ${n} exercise${n === 1 ? '' : 's'}` : 'Save exercises';
      list.querySelectorAll('[data-on]').forEach(c => c.onchange = () => { items[c.dataset.on].on = c.checked; draw(); });
      list.querySelectorAll('[data-name]').forEach(c => c.oninput = () => { items[c.dataset.name].name = c.value; });
      list.querySelectorAll('[data-goi]').forEach(c => c.onclick = () => { try { tp.seekTo(items[c.dataset.goi].start); tp.play(); } catch {} });
    };
    const timer = setInterval(() => {
      if (!document.body.contains(box)) { clearInterval(timer); try { tp.destroy(); } catch {} return; }
      const t = tp.getTime(); if (t != null) nowEl.textContent = fmtTime(t);
    }, 250);
    markB.onclick = () => {
      const t = tp.getTime(); if (t == null) return toast('Play the video first');
      let i = nextUnmarked();
      if (i < 0) { items.push({ name: `Exercise ${items.length + 1}`, start: null, reps: null, seconds: null, each_side: false, on: true }); i = items.length - 1; }
      items[i].start = Math.round(t * 10) / 10; marks.push(i); draw();
    };
    sh.querySelector('#sp-endmark').onclick = () => {
      const t = tp.getTime(); if (t == null) return toast('Play the video first');
      finalEnd = Math.round(t * 10) / 10; marks.push('end'); draw(); toast('End marked');
    };
    sh.querySelector('#sp-undo').onclick = () => {
      const m = marks.pop(); if (m == null) return;
      if (m === 'end') finalEnd = null; else { const x = items[m]; x.start = null; if (/^Exercise \d+$/.test(x.name) && m === items.length - 1) items.pop(); }
      draw();
    };
    sh.querySelector('#sp-read').onclick = () => {
      const text = sh.querySelector('#sp-text').value;
      const ch = parseChapters(text);
      const found = ch.length ? ch : parseMoves(text);
      if (!found.length) return toast('No chapter times or moves found in that text');
      items = found.map(x => ({ ...x, on: true })); marks.length = 0;
      hint.textContent = ch.length ? `Found ${ch.length} chapters with times. Untick any you don\u2019t want (like an intro), check the names, then save.`
        : `Found ${found.length} exercises. Play the video and tap the button when each one starts.`;
      sh.querySelector('#sp-paste').open = false; draw();
    };
    saveB.onclick = async () => {
      const timed = items.filter(x => x.on && x.start != null && x.name.trim()).sort((a, b) => a.start - b.start);
      if (!timed.length) return;
      saveB.disabled = true; saveB.textContent = 'Saving\u2026';
      const rows = timed.map((x, k) => ({
        name: x.name.trim(), clip_id: clip.id, start_sec: x.start, end_sec: timed[k + 1] ? timed[k + 1].start : finalEnd,
        reps: x.reps, seconds: x.seconds, each_side: !!x.each_side, folder_id: clip.folder_id || null,
      }));
      try {
        const made = await q(sb.from('exercises').insert(rows).select());
        S.exercises.push(...made);
        closeSheet(); toast(`Added ${made.length} exercise${made.length === 1 ? '' : 's'}`); route();
      } catch { saveB.disabled = false; draw(); }
    };
    draw();
  });
}

// ---------- trim editor: the whole video, a timeline, and start/end controls ----------
function trimEditorHTML(clip, startVal, endVal) {
  const wide = clip.platform === 'youtube' ? !/\/shorts\//.test(clip.url || '') : clip.platform === 'vimeo';
  const row = (which, label, val, ph) => `<div class="trim-row">
      <label class="field">${label}<input class="input" name="${which}" value="${esc(val)}" placeholder="${ph}" inputmode="decimal"></label>
      <div class="trim-btns">
        <button type="button" class="btn secondary" data-set="${which}">Set ${which} here</button>
        <button type="button" class="chip" data-nudge="${which}:-0.5" aria-label="${label} half a second earlier">\u2212\u00bds</button>
        <button type="button" class="chip" data-nudge="${which}:0.5" aria-label="${label} half a second later">+\u00bds</button>
        <button type="button" class="chip" data-go="${which}" aria-label="Jump the video to the ${which}">Go</button>
      </div></div>`;
  return `<div class="trim">
    <div class="player trim-player ${wide ? 'landscape' : ''}" id="trim-player"></div>
    <div class="trim-target" role="radiogroup" aria-label="What the timeline sets">
      <span class="small muted">Timeline sets</span>
      <button type="button" class="chip" data-target="start" role="radio">Start</button>
      <button type="button" class="chip" data-target="end" role="radio">End</button>
    </div>
    <div class="trim-bar" id="trim-bar" aria-label="Timeline: drag to move through the video">
      <div class="trim-track"></div><div class="trim-sel" id="trim-sel"></div>
      <div class="trim-mark" data-mark="start"></div><div class="trim-mark" data-mark="end"></div>
      <div class="trim-head" id="trim-head"></div>
    </div>
    <div class="trim-times"><span id="trim-now">0:00</span><span id="trim-dur"></span></div>
    <p class="small muted" style="margin:0">Pick <b>Start</b> or <b>End</b>, then drag along the timeline: the video follows and the highlighted time changes with it. Or play the video and tap <b>Set start here</b> / <b>Set end here</b>. Fine-tune with \u2212\u00bds / +\u00bds and check with <b>Play my cut</b>. Leave both empty to use the whole video.</p>
    ${row('start', 'Start', startVal, '0:00')}
    ${row('end', 'End', endVal, 'end of video')}
    <button type="button" class="btn secondary block" id="trim-preview">\u25B6 Play my cut</button>
  </div>`;
}
function wireTrimEditor(sh, f, clip, startSec) {
  const box = sh.querySelector('#trim-player'), bar = sh.querySelector('#trim-bar');
  const sel = sh.querySelector('#trim-sel'), head = sh.querySelector('#trim-head');
  const mS = bar.querySelector('[data-mark=start]'), mE = bar.querySelector('[data-mark=end]');
  const nowEl = sh.querySelector('#trim-now'), durEl = sh.querySelector('#trim-dur');
  if (S.player) try { S.player.pause(); } catch {}
  let dur = clip.duration_sec || 0, stopAt = null, dragging = false, holdHead = 0, lastSeek = 0, stillUntil = 0, lastT = null;
  const tp = mountPlayer(box, clip, { start: parseTime(f.start.value) ?? startSec ?? 0, onDuration: d => { dur = d; draw(); }, onReady: () => {
    if (primed !== false) return;
    primed = 'starting'; try { tp.setMuted(true); tp.play(); } catch {}
    setTimeout(() => { if (primed === 'starting') { primed = true; try { tp.setMuted(false); } catch {} } }, 5000);
  }, onPlaying: () => {
    if (primed === 'starting') { primed = true; pause(); try { tp.setMuted(false); } catch {} seek(primeAt); return; }
    if (Date.now() < stillUntil) { stillUntil = 0; pause(); }
  } });
  // A YouTube video that hasn't played yet starts playing whenever you seek it. Start it muted for a moment and
  // pause it, so the timeline can then move through it while it stays still.
  let primed = clip.platform === 'youtube' ? false : true;
  const primeAt = parseTime(f.start.value) ?? startSec ?? 0;
  const r1 = x => Math.max(0, Math.round(x * 10) / 10);
  const val = w => parseTime(f[w].value);
  const setVal = (w, t) => { f[w].value = fmtTime(r1(t)); f[w].dispatchEvent(new Event('input', { bubbles: true })); draw(); };
  const seek = t => { try { tp.seekTo(r1(t)); } catch {} };
  const pause = () => { try { tp.pause(); } catch {} };
  // YouTube starts playing when you seek a video that hasn't played yet; stay on the frame instead.
  const cancelPrime = () => { if (primed === 'starting') { primed = true; try { tp.setMuted(false); } catch {} } };
  const seekStill = t => { cancelPrime(); seek(t); pause(); stillUntil = Date.now() + 6000; };
  // Which time the timeline changes: Start until it's set, then End. Tapping a box or chip switches.
  let active = f.start.value.trim() ? 'end' : 'start';
  const setActive = w => {
    active = w;
    sh.querySelectorAll('[data-target]').forEach(c => { const on = c.dataset.target === w; c.classList.toggle('active', on); c.setAttribute('aria-checked', on); });
    f.start.classList.toggle('trim-on', w === 'start'); f.end.classList.toggle('trim-on', w === 'end');
  };
  setActive(active);
  sh.querySelectorAll('[data-target]').forEach(c => c.onclick = () => setActive(c.dataset.target));
  f.start.addEventListener('focus', () => setActive('start'));
  f.end.addEventListener('focus', () => setActive('end'));
  const pct = x => (100 * x / dur) + '%';
  function draw() {
    bar.classList.toggle('nodur', !dur);
    durEl.textContent = dur ? fmtTime(Math.round(dur)) : '';
    if (!dur) return;
    const s = Math.min(val('start') ?? 0, dur), e = Math.min(val('end') ?? dur, dur);
    sel.style.left = pct(s); sel.style.width = pct(Math.max(0, e - s));
    mS.style.left = pct(s); mE.style.left = pct(e);
  }
  const showHead = t => { nowEl.textContent = fmtTime(t); if (dur) head.style.left = pct(Math.min(t, dur)); };
  const timer = setInterval(() => {
    if (!document.body.contains(box)) { clearInterval(timer); try { tp.destroy(); } catch {} return; }
    if (!dur && clip.duration_sec) { dur = clip.duration_sec; draw(); }
    if (dragging || Date.now() < holdHead) return;
    const t = tp.getTime();
    if (t == null) return;
    // If the video started by itself after a seek, stop it on that frame.
    if (Date.now() < stillUntil && lastT != null && t > lastT + 0.05) { stillUntil = 0; pause(); }
    lastT = t;
    showHead(t);
    if (stopAt != null && t >= stopAt) { stopAt = null; pause(); }
  }, 150);
  sh.querySelectorAll('[data-set]').forEach(b => b.onclick = () => {
    const t = tp.getTime(); if (t == null) return toast('Play the video first, then try again');
    setVal(b.dataset.set, t);
    if (b.dataset.set === 'start') setActive('end');
  });
  sh.querySelectorAll('[data-nudge]').forEach(b => b.onclick = () => {
    const [w, d] = b.dataset.nudge.split(':');
    const base = val(w) ?? (w === 'end' && dur ? dur : tp.getTime() || 0);
    const t = Math.min(dur || Infinity, Math.max(0, base + Number(d)));
    setVal(w, t); setActive(w); seekStill(t); showHead(t); holdHead = Date.now() + 1000;
  });
  sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    const t = val(b.dataset.go) ?? (b.dataset.go === 'end' ? dur : 0);
    if (t != null) { seekStill(t); showHead(t); holdHead = Date.now() + 1000; }
  });
  sh.querySelector('#trim-preview').onclick = () => {
    const s = val('start') ?? 0, e = val('end');
    if (e != null && e <= s) return toast('End needs to be after start');
    cancelPrime(); stillUntil = 0; seek(s); stopAt = e; try { tp.play(); } catch {}
  };
  f.addEventListener('input', e => { if (e.target.name === 'start' || e.target.name === 'end') draw(); });
  // Timeline: tap or drag. The video follows, and so does the highlighted time (Start or End).
  const timeAt = ev => { const r = bar.getBoundingClientRect(); return dur * Math.min(1, Math.max(0, (ev.clientX - r.left) / (r.width || 1))); };
  const follow = (ev, final) => {
    let t = timeAt(ev);
    if (active === 'start' && val('end') != null) t = Math.min(t, val('end') - 0.5);
    if (active === 'end') t = Math.max(t, (val('start') ?? 0) + 0.5);
    t = Math.min(Math.max(0, t), dur);
    setVal(active, t); showHead(t);
    if (final) seekStill(t); else if (Date.now() - lastSeek > 250) { lastSeek = Date.now(); seek(t); pause(); }
  };
  bar.addEventListener('pointerdown', ev => {
    if (!dur) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    cancelPrime(); dragging = true; stopAt = null; stillUntil = Date.now() + 6000; pause();
    try { bar.setPointerCapture(ev.pointerId); } catch {}
    ev.preventDefault(); follow(ev);
  });
  bar.addEventListener('pointermove', ev => { if (dragging) follow(ev); });
  const endDrag = ev => { if (!dragging) return; dragging = false; follow(ev, true); holdHead = Date.now() + 1000; };
  bar.addEventListener('pointerup', endDrag); bar.addEventListener('pointercancel', () => { dragging = false; });
  draw();
}

// Edit or create an exercise. clip may be null: exercises don't need a video.
function exerciseSheet(clip, ex, opts = {}) {
  const isNew = !ex;
  const locked = !isNew && !canEdit(ex);
  ex = ex || { name: '', start_sec: null, end_sec: null, reps: null, seconds: null, each_side: false, folder_id: opts.folderId || (clip && clip.folder_id) || null, equipment: opts.equipment || null };
  clip = clip || (ex.clip_id ? byId(S.clips, ex.clip_id) : null);
  // A video we can seek in gets its own player and timeline inside the sheet, so start and end can be set without closing it.
  const trimmable = !!clip && !locked && !isLoopClip(clip) && (clip.platform === 'youtube' || clip.platform === 'vimeo' || !!clip.storage_path);
  const canSeek = !trimmable && clip && S.player && S.player.canSeek && location.hash === `#clip/${clip.id}`;
  const draftKey = ex.id || ('new:' + (clip ? clip.id : ''));
  const draft = S.exDraft && S.exDraft.key === draftKey ? S.exDraft : null;
  const startVal = draft ? draft.start : fmtTime(ex.start_sec), endVal = draft ? draft.end : fmtTime(ex.end_sec);
  openSheet(`<div class="sheet-head"><h3>${isNew ? (clip ? 'Create an exercise clip' : 'New exercise') : locked ? esc(ex.name) : ex.id && srcOf(ex) === 'clip' ? 'Edit exercise clip' : ex.id && srcOf(ex) === 'video' ? 'Edit full video' : 'Edit exercise'}</h3>
    ${!isNew && ex.id ? `<button type="button" class="btn secondary fav-toggle ${isFav(ex.id) ? 'on' : ''}" id="ex-fav" aria-pressed="${isFav(ex.id)}">${STAR(isFav(ex.id))} Favorite</button>` : ''}</div>
    ${locked ? `<p class="small muted stock-note">${STOCK_BADGE} Built-in exercise. You can add your own video, log sets and use it in routines.</p>` : ''}
    <form class="stack ${locked ? 'locked' : ''}" id="ex-form">
      <fieldset ${locked ? 'disabled' : ''} style="all:unset;display:contents">
      <label class="field">Exercise name<input class="input" name="name" value="${esc(ex.name)}" required ${isNew ? 'autofocus' : ''}></label>
      <div class="fields-2">
        <label class="field">Muscle group<select class="input" name="folder">${workoutFolderOptions(exFolderId(ex))}</select></label>
        <label class="field">Equipment<select class="input" name="equipment">${equipmentOptions(ex.equipment)}</select></label>
      </div>
      ${trimmable ? trimEditorHTML(clip, startVal, endVal) : clip ? `
      <p class="small muted" style="margin:0">Start and end of the move in the video (like 0:12). Leave both empty to use the whole video.
        ${canSeek ? 'Or pause the video at the right spot and tap \u201cNow\u201d.' : ''}</p>
      <div class="fields-2">
        <label class="field">Start
          <div class="row"><input class="input" name="start" value="${esc(startVal)}" placeholder="0:00">
          ${canSeek ? '<button class="btn secondary" type="button" data-now="start">Now</button>' : ''}</div></label>
        <label class="field">End
          <div class="row"><input class="input" name="end" value="${esc(endVal)}" placeholder="end">
          ${canSeek ? '<button class="btn secondary" type="button" data-now="end">Now</button>' : ''}</div></label>
      </div>` : ''}
      <div class="fields-2">
        <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" value="${esc(ex.reps ?? '')}"></label>
        ${timeFieldHTML('or time (min : sec)', ex.seconds)}
      </div>
      <label class="toggle"><input type="checkbox" name="each_side" ${ex.each_side ? 'checked' : ''}> Each side</label>
      </fieldset>
      ${!isNew && clip && location.hash !== `#clip/${clip.id}` ? `<a class="btn ghost" href="#clip/${clip.id}">\u25B6 Video: ${esc(clip.title || 'open')}</a>` : ''}
      ${!isNew && (!clip || (locked && !ex._ownVideo)) ? `<button class="btn secondary block" type="button" id="ex-add-video">+ Add ${clip ? 'your own' : 'a'} video to this exercise</button>` : ''}
      ${locked ? '' : `<button class="btn block" type="submit">${isNew ? (clip ? 'Save exercise clip' : 'Add exercise') : 'Save'}</button>`}
      ${!isNew ? `<a class="btn secondary block" href="#log/${ex.id}">Log a set \u00b7 history</a>` : ''}
      ${!isNew && !opts.inWorkout ? '<button class="btn secondary block" type="button" id="ex-to-workout">Add to a routine</button>' : ''}
      ${isNew || locked ? '' : '<button class="btn danger block" type="button" id="del-ex">Delete exercise</button>'}
    </form>`, sh => {
    const favB = sh.querySelector('#ex-fav');
    if (favB) favB.onclick = async () => {
      const on = await toggleFav(ex.id);
      favB.classList.toggle('on', on); favB.setAttribute('aria-pressed', on); favB.textContent = `${STAR(on)} Favorite`;
      const star = view.querySelector(`[data-fav="${ex.id}"]`); if (star) { star.classList.toggle('on', on); star.textContent = STAR(on); }
    };
    const f = sh.querySelector('#ex-form');
    if (trimmable) wireTrimEditor(sh, f, clip, ex.start_sec);
    if (clip) f.addEventListener('input', e => { if (e.target.name === 'start' || e.target.name === 'end') S.exDraft = { key: draftKey, start: f.start.value, end: f.end.value }; });
    sh.querySelectorAll('[data-now]').forEach(b => b.onclick = () => {
      const t = S.player && S.player.getTime();
      if (t != null) f[b.dataset.now].value = fmtTime(t);
    });
    const collect = () => {
      const row = {
        name: f.name.value.trim(), folder_id: f.folder.value || null, equipment: f.equipment.value || null,
        reps: num(f.reps.value), seconds: num(f.seconds.value), each_side: f.each_side.checked,
      };
      if (clip) {
        row.start_sec = parseTime(f.start.value); row.end_sec = parseTime(f.end.value);
      }
      return row;
    };
    f.onsubmit = async e => {
      e.preventDefault();
      if (locked) return;
      const row = collect();
      if (row.start_sec != null && row.end_sec != null && row.end_sec <= row.start_sec) return toast('End needs to be after start');
      S.exDraft = null;
      if (isNew) {
        S.exercises.push(await q(sb.from('exercises').insert({ ...row, clip_id: clip ? clip.id : null }).select().single()));
      } else {
        await q(sb.from('exercises').update(row).eq('id', ex.id));
        Object.assign(ex, row);
      }
      closeSheet(); route(); toast('Saved');
    };
    const addVid = sh.querySelector('#ex-add-video');
    if (addVid) addVid.onclick = async () => {
      if (!locked) { const row = collect(); await q(sb.from('exercises').update(row).eq('id', ex.id)); Object.assign(ex, row); }
      openAddSheet({ attachExercise: ex.id, title: ex.name, category: 'Workout', folder_id: ex.folder_id });
    };
    const tw = sh.querySelector('#ex-to-workout');
    if (tw) tw.onclick = () => addToWorkoutSheet([ex]);
    const del = sh.querySelector('#del-ex');
    if (del) del.onclick = async () => {
      if (!(await confirmSheet('Delete this exercise? It will also leave any workouts.'))) return;
      await q(sb.from('exercises').delete().eq('id', ex.id), 'Deleted');
      await loadAll(); route();
    };
  });
}

function addToWorkoutSheet(exs) {
  openSheet(`<h3>Add to a routine</h3>
    <form class="stack" id="atw">
      ${exs.length > 1 ? `<div class="stack">${exs.map(x => `<label class="toggle"><input type="checkbox" name="ex" value="${x.id}" checked> ${esc(x.name)}</label>`).join('')}</div>` : ''}
      ${routineTargetHTML()}
      <button class="btn block" type="submit">Add</button>
    </form>`, sh => {
    const f = sh.querySelector('#atw');
    wireRoutineTarget(f, 'existing');
    f.onsubmit = async e => {
      e.preventDefault();
      let wid = f.workout.value;
      if (wid === '__new') {
        const name = f.newname.value.trim(); if (!name) return toast('Give the routine a name');
        const w = await q(sb.from('workouts').insert({ name }).select().single());
        S.workouts.push(w); wid = w.id;
      }
      const chosen = exs.length > 1 ? [...f.querySelectorAll('[name=ex]:checked')].map(i => byId(S.exercises, i.value)) : exs;
      await addItems(wid, chosen);
      closeSheet(); toast('Added to routine');
    };
  });
}

async function addItems(workoutId, exs) {
  let pos = S.items.filter(i => i.workout_id === workoutId).length;
  const rows = exs.map(x => ({
    workout_id: workoutId, exercise_id: x.id, position: pos++,
    sets: 1, reps: x.reps, seconds: x.seconds, rest_seconds: 0,
  }));
  const data = await q(sb.from('workout_items').insert(rows).select());
  S.items.push(...data);
}

// ---------- Workouts ----------
function renderWorkouts() {
  setTitle('Routines', '<button class="btn secondary" id="new-w">+ New</button>');
  const mine = S.workouts.filter(w => !w.is_stock), examples = S.workouts.filter(w => w.is_stock);
  view.innerHTML = (examples.length && mine.length ? '<h2 style="margin-top:0">Your household</h2>' : '') + (mine.length
    ? routineGroupsHTML(mine, 'h')
    : `<div class="card empty"><strong>No routines yet</strong>Tap + New, pick the exercises you want, then name your routine.</div>`)
    + (examples.length ? `<h2>Examples from Snipset</h2>
      <p class="muted small" style="margin-top:-4px">Use one as it is, or copy it and make it your own.</p>
      ${routineGroupsHTML(examples, 's')}` : '');
  view.querySelectorAll('details.r-folder').forEach(d => d.ontoggle = () => {
    d.open ? openRoutineFolders.add(d.dataset.key) : openRoutineFolders.delete(d.dataset.key);
    try { localStorage.setItem('openRoutineFolders', JSON.stringify([...openRoutineFolders])); } catch {}
  });
  $('#new-w').onclick = () => startPick(null);
}

// Routine folders: a routine's "folder" groups it on the Routines page.
// Folders show as rows that open and close; routines without one come after them.
let openRoutineFolders;
try { openRoutineFolders = new Set(JSON.parse(localStorage.getItem('openRoutineFolders') || '[]')); } catch { openRoutineFolders = new Set(); }
const folderName = w => (w.folder || '').trim();
const routineFolderNames = () => [...new Set(S.workouts.map(folderName).filter(Boolean))].sort((a, b) => a.localeCompare(b));
function routineGroupsHTML(list, section) {
  const names = [...new Set(list.map(folderName).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const loose = list.filter(w => !folderName(w));
  return names.map(n => {
    const ws = list.filter(w => folderName(w) === n), key = section + ':' + n;
    return `<details class="r-folder" data-key="${esc(key)}" ${openRoutineFolders.has(key) ? 'open' : ''}>
      <summary><span class="r-folder-icon" aria-hidden="true">${ICON.folder}</span><span class="title">${esc(n)}</span>
        <span class="muted small">${ws.length} routine${ws.length === 1 ? '' : 's'}</span></summary>
      <div class="stack">${ws.map(w => workoutCard(w, true)).join('')}</div></details>`;
  }).join('') + (loose.length ? `<div class="stack"${names.length ? ' style="margin-top:10px"' : ''}>${loose.map(w => workoutCard(w, true)).join('')}</div>` : '');
}
const folderFieldHTML = (value = '', extra = '') => `<label class="field" ${extra}>Folder (optional)
  <input class="input" name="folder" list="r-folders" value="${esc(value)}" placeholder="e.g. Core, Stretching, Travel" autocomplete="off">
  <datalist id="r-folders">${routineFolderNames().map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>`;

function renderWorkout(id) {
  const w = byId(S.workouts, id);
  if (!w) { location.hash = '#workouts'; return; }
  const editable = canEdit(w);
  setTitle(w.name, editable ? `<button class="icon-btn" id="w-edit" aria-label="Rename, move to a folder or delete">${ICON.edit}</button>` : '');
  const items = S.items.filter(i => i.workout_id === id).sort((a, b) => a.position - b.position);
  const days = new Set(S.schedule.filter(s => s.workout_id === id).map(s => s.day_of_week));
  const st = workoutStats(w);
  view.innerHTML = `
    ${w.is_stock ? `<div class="card stock-note">${STOCK_BADGE} <span>An example routine from Snipset.${editable ? ' You can edit it as admin.' : ' Copy it to change the exercises, sets or rest.'}</span></div>` : ''}
    ${items.length ? `<a class="btn accent big block" href="#play/${w.id}">${ICON.play} Start workout${st.unknown && !st.secs ? "" : ` · ~${st.mins} min${st.unknown ? "+" : ""}`}</a>` : ''}
    ${w.is_stock ? '<button class="btn secondary block" id="w-copy" style="margin-top:8px">Copy to my routines</button>' : ''}
    ${S.isAdmin && (!w.is_stock || w.household_id) ? `<button class="btn secondary block" id="w-publish" style="margin-top:8px">${w.is_stock ? 'Move back to household routines' : 'Make it a Snipset example'}</button>` : ''}
    ${workoutPaths(id).length ? `<button class="btn secondary block" id="w-offline" style="margin-top:8px">\u2B07 Download for offline</button>` : ''}
    <h2>Days</h2>
    <div class="chips day-chips">${DAYS.map((d, i) => `<button class="chip ${days.has(i) ? 'active' : ''}" data-day="${i}">${d.slice(0, 3)}</button>`).join('')}</div>
    <div class="ex-head"><h2>In this routine</h2>${editable ? '<button class="btn secondary" id="add-items-top">+ Add</button>' : ''}</div>
    ${editable && items.length ? '<p class="small muted" style="margin:-4px 0 8px">Mix full videos, built-in exercises and your exercise clips. Tap one to change its sets, reps or rest; use the arrows to reorder, or the bin to remove it.</p>' : ''}
    <div class="list">
      ${items.map((it, idx) => {
        const ex = byId(S.exercises, it.exercise_id) || { name: '(deleted)' };
        const clip = byId(S.clips, ex.clip_id);
        const t = clip && thumbFor(clip);
        return `<div class="item">
          <div class="mini">${t ? `<img src="${esc(t)}" alt="">` : ''}</div>
          <button class="grow" data-item="${it.id}" style="all:unset;cursor:pointer;flex:1;min-width:0">
            <div class="title">${esc(ex.name)}</div>
            <div class="sub">${ex.id ? srcTag(srcOf(ex), true) + ' ' : ''}${esc(exDose({ ...it, ...(it.reps == null && !it.seconds ? { reps: ex.reps, seconds: ex.seconds } : {}), each_side: ex.each_side }) || (exWorkSecs(ex) ? fmtLen(exWorkSecs(ex)) : 'Set reps or time'))} · rest ${it.rest_seconds}s</div>
          </button>
          <div class="reorder" ${editable ? '' : 'hidden'}>
            <button class="icon-btn" data-move="${it.id}:-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button>
            <button class="icon-btn" data-move="${it.id}:1" ${idx === items.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.down}</button>
          </div>
          ${editable ? `<button class="icon-btn rm-item" data-rm="${it.id}" aria-label="Remove ${esc(ex.name)} from this routine">${ICON.trash}</button>` : ''}
        </div>`;
      }).join('') || '<p class="muted">No exercises yet.</p>'}
    </div>
    ${editable ? '<button class="btn secondary block" id="add-items" style="margin-top:12px">+ Add exercises</button>' : ''}`;

  const offBtn = $('#w-offline');
  if (offBtn) {
    const paths = workoutPaths(id);
    offlineStatus(paths).then(n => { if (n === paths.length && offBtn.isConnected) offBtn.textContent = '\u2713 Saved for offline'; });
    offBtn.onclick = () => downloadVideos(paths, offBtn, '\u2713 Saved for offline');
  }
  const pubBtn = $('#w-publish');
  if (pubBtn) pubBtn.onclick = async () => {
    const on = !w.is_stock;
    // Everyone needs to see the routine's exercises and videos too, so any of
    // the household's own ones in it become built-in as well.
    const exs = items.map(it => byId(S.exercises, it.exercise_id)).filter(x => x && !x.is_stock);
    const cls = exs.map(x => byId(S.clips, x.clip_id)).filter(c => c && !c.is_stock);
    const msg = on
      ? `Show "${w.name}" to everyone as an example routine?` + (exs.length ? ` Its ${exs.length} household exercise${exs.length === 1 ? '' : 's'}${cls.length ? ' and their videos' : ''} become built-in too, so only you can edit them.` : '')
      : `Move "${w.name}" back to your household routines? Other households will stop seeing it.`;
    if (!(await confirmSheet(msg, on ? 'Make it an example' : 'Move it back'))) return;
    pubBtn.disabled = true;
    try {
      if (on) {
        for (const c of cls) { await q(sb.from('clips').update({ is_stock: true }).eq('id', c.id)); c.is_stock = true; }
        for (const x of exs) { await q(sb.from('exercises').update({ is_stock: true }).eq('id', x.id)); x.is_stock = true; }
      }
      await q(sb.from('workouts').update({ is_stock: on }).eq('id', w.id)); w.is_stock = on;
      toast(on ? 'Now a Snipset example' : 'Back in your household routines'); route();
    } catch { pubBtn.disabled = false; }
  };
  const copyBtn = $('#w-copy');
  if (copyBtn) copyBtn.onclick = async () => {
    copyBtn.disabled = true;
    const nw = await q(sb.from('workouts').insert(w.folder ? { name: w.name, notes: w.notes || null, folder: w.folder } : { name: w.name, notes: w.notes || null }).select().single());
    const rows = items.map(({ id: _id, workout_id: _w, ...rest }) => ({ ...rest, workout_id: nw.id }));
    const added = rows.length ? await q(sb.from('workout_items').insert(rows).select()) : [];
    S.workouts.push(nw); S.items.push(...added);
    toast('Copied to your routines'); location.hash = `#workout/${nw.id}`;
  };
  if (editable) $('#w-edit').onclick = () => openSheet(`<h3>Workout</h3>
    <form class="stack" id="wf"><label class="field">Name<input class="input" name="name" value="${esc(w.name)}" required></label>
    ${folderFieldHTML(w.folder || '')}
    <p class="small muted" style="margin:-6px 0 0">Pick a folder or type a new name. Leave it empty to keep the routine outside folders.</p>
    <button class="btn block" type="submit">Save</button>
    <button class="btn danger block" type="button" id="del-w">Delete workout</button></form>`, sh => {
    sh.querySelector('#wf').onsubmit = async e => {
      e.preventDefault(); const name = e.target.name.value.trim();
      const folder = e.target.folder.value.trim() || null;
      await q(sb.from('workouts').update({ name, folder }).eq('id', w.id)); w.name = name; w.folder = folder; closeSheet(); route();
    };
    sh.querySelector('#del-w').onclick = async () => {
      if (!(await confirmSheet(`Delete \u201c${w.name}\u201d? Your saved videos stay.`))) return;
      await q(sb.from('workouts').delete().eq('id', w.id), 'Deleted'); await loadAll(); location.hash = '#workouts';
    };
  });
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = async () => {
    const d = Number(b.dataset.day);
    const existing = S.schedule.find(s => s.workout_id === id && s.day_of_week === d);
    if (existing) {
      await q(sb.from('schedule').delete().eq('id', existing.id));
      S.schedule = S.schedule.filter(s => s !== existing);
    } else {
      S.schedule.push(await q(sb.from('schedule').insert({ workout_id: id, day_of_week: d, position: S.schedule.filter(s => s.day_of_week === d).length }).select().single()));
    }
    b.classList.toggle('active');
  });
  view.querySelectorAll('[data-move]').forEach(b => b.onclick = async () => {
    const [itemId, dir] = b.dataset.move.split(':');
    const i = items.findIndex(x => x.id === itemId), j = i + Number(dir);
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    items.forEach((it, k) => (it.position = k));
    await Promise.all([items[i], items[j]].map(it => sb.from('workout_items').update({ position: it.position }).eq('id', it.id)));
    route();
  });
  if (editable) {
    view.querySelectorAll('[data-item]').forEach(b => b.onclick = () => itemSheet(byId(S.items, b.dataset.item)));
    $('#add-items').onclick = () => startPick(null, id);
    $('#add-items-top').onclick = () => startPick(null, id);
    view.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
      const it = byId(S.items, b.dataset.rm), ex = it && byId(S.exercises, it.exercise_id);
      if (!it || !(await confirmSheet(`Remove ${ex ? ex.name : 'this exercise'} from the routine?`, 'Remove'))) return;
      b.disabled = true;
      try {
        await q(sb.from('workout_items').delete().eq('id', it.id));
        S.items = S.items.filter(x => x !== it);
        const rest = S.items.filter(i => i.workout_id === id).sort((a, c) => a.position - c.position);
        const moved = rest.filter((x, k) => x.position !== k);
        rest.forEach((x, k) => (x.position = k));
        await Promise.all(moved.map(x => sb.from('workout_items').update({ position: x.position }).eq('id', x.id)));
        toast('Removed'); route();
      } catch { b.disabled = false; }
    });
  } else {
    view.querySelectorAll('[data-item]').forEach(b => b.onclick = () => {
      const it = byId(S.items, b.dataset.item), ex = it && byId(S.exercises, it.exercise_id);
      if (ex) exerciseSheet(null, ex, { inWorkout: true });
    });
  }
}

function itemSheet(it) {
  const ex = byId(S.exercises, it.exercise_id) || {};
  openSheet(`<h3>${esc(ex.name || 'Exercise')}</h3>
    <form class="stack" id="itf">
      <div class="fields-2">
        <label class="field">Sets<input class="input" name="sets" type="number" inputmode="numeric" min="1" value="${it.sets}"></label>
        <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" value="${esc(it.reps ?? '')}"></label>
      </div>
      ${timeFieldHTML('or time (min : sec)', it.seconds)}
      <p class="small muted" style="margin:-6px 0 0">For a full video, set the time to the video's length, e.g. 20 : 00.</p>
      <label class="field">Rest after each set (seconds)<input class="input" name="rest" type="number" inputmode="numeric" min="0" value="${it.rest_seconds}"></label>
      <button class="btn block" type="submit">Save</button>
      <button class="btn danger block" type="button" id="rm">Remove from workout</button>
    </form>`, sh => {
    const f = sh.querySelector('#itf');
    f.onsubmit = async e => {
      e.preventDefault();
      const patch = { sets: Math.max(1, num(f.sets.value) || 1), reps: num(f.reps.value), seconds: num(f.seconds.value), rest_seconds: num(f.rest.value) ?? 0 };
      await q(sb.from('workout_items').update(patch).eq('id', it.id)); Object.assign(it, patch); closeSheet(); route();
    };
    sh.querySelector('#rm').onclick = async () => {
      await q(sb.from('workout_items').delete().eq('id', it.id));
      S.items = S.items.filter(x => x !== it); closeSheet(); route();
    };
  });
}


// ---------- Week ----------
function renderWeek() {
  setTitle('Plan');
  // The plan is a weekly pattern that repeats; this week's dates are shown so it's easy to
  // see what's coming, and days already trained are ticked.
  const t = todayIdx();
  const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - t);
  const dateOf = i => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; };
  const range = `${dateOf(0).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} \u2013 ${dateOf(6).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  view.innerHTML = `<p class="muted small plan-note">This week \u00b7 ${range}. Your plan repeats every week.</p>
    <div class="plan">${DAYS.map((d, i) => {
      const day = dateOf(i), key = dayKey(day);
      const rows = S.schedule.filter(s => s.day_of_week === i).sort((a, b) => a.position - b.position)
        .map(s => ({ s, w: byId(S.workouts, s.workout_id) })).filter(r => r.w);
      const trained = trainedOn(key);
      return `<div class="plan-day ${i === t ? 'today' : ''} ${i < t ? 'past' : ''}">
        <div class="plan-date"><span>${d.slice(0, 3)}</span><strong>${day.getDate()}</strong>${trained ? '<em class="done-tick" aria-label="Trained">\u2713</em>' : ''}</div>
        <div class="plan-items">${rows.map(({ s, w }) => {
          const st = workoutStats(w);
          const done = finishedOn(w.id, key);
          return `<div class="plan-item ${done ? 'done' : ''}">
            <a href="#workout/${w.id}" class="grow"><div class="title">${esc(w.name)}${done ? ' <span class="done-label">\u2713 Done</span>' : ''}</div>
              <div class="sub">${esc(routineCountLabel(w))} \u00b7 ${durLabel(st)}</div></a>
            <button class="icon-btn small-x" data-rm="${s.id}" aria-label="Remove ${esc(w.name)} from ${d}">${ICON.x}</button></div>`;
        }).join('') || '<span class="muted small plan-empty">Nothing scheduled</span>'}</div>
        <button class="icon-btn plan-add" data-add-day="${i}" aria-label="Add to ${d}">+</button>
      </div>`;
    }).join('')}</div>`;
  view.querySelectorAll('[data-add-day]').forEach(b => b.onclick = () => planAddSheet(Number(b.dataset.addDay)));
  view.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    await q(sb.from('schedule').delete().eq('id', b.dataset.rm));
    S.schedule = S.schedule.filter(s => s.id !== b.dataset.rm); route();
  });
}
// Pick a routine for a weekday (or go pick exercises to make a new one).
// Add a routine to one or more days of the weekly plan (it repeats every week).
function planAddSheet(day) {
  const days = new Set([day]);
  let pick = null;
  const dayChips = () => DAYS.map((d, i) => {
    const already = pick && S.schedule.some(x => x.workout_id === pick && x.day_of_week === i);
    return `<button type="button" class="chip ${days.has(i) || already ? 'active' : ''}" data-pd="${i}" ${already ? 'disabled title="Already planned"' : ''}>${d.slice(0, 3)}</button>`;
  }).join('');
  openSheet(`<h3>Add to your plan</h3>
    <div class="small muted" style="font-weight:700;margin-bottom:6px">Routine</div>
    <div class="list" id="pa-list">${S.workouts.map(w => { const st = workoutStats(w); return `<label class="item radio-row">
      <input type="radio" name="pw" value="${w.id}"><span class="grow"><span class="title">${esc(w.name)} ${w.is_stock ? STOCK_BADGE : ''}</span>
      <span class="sub" style="display:block">${esc(routineCountLabel(w))} \u00b7 ${durLabel(st)}</span></span></label>`; }).join('')
      || '<p class="muted">No routines yet.</p>'}</div>
    <div class="small muted" style="font-weight:700;margin:12px 0 6px">Days \u00b7 repeats every week</div>
    <div class="chips day-chips" id="pa-days">${dayChips()}</div>
    <div class="row" style="gap:8px;margin-top:6px">
      <button type="button" class="chip small-chip" data-quick="weekdays">Weekdays</button>
      <button type="button" class="chip small-chip" data-quick="all">Every day</button>
      <button type="button" class="chip small-chip" data-quick="none">Clear</button></div>
    <button class="btn block" id="pa-add" style="margin-top:14px" disabled>Add to plan</button>
    <button class="btn ghost block" id="plan-new" style="margin-top:6px">+ Make a new routine for ${DAYS[day]}</button>`, sh => {
    const box = sh.querySelector('#pa-days'), addB = sh.querySelector('#pa-add');
    const refresh = () => {
      box.innerHTML = dayChips();
      const n = [...days].filter(i => !(pick && S.schedule.some(x => x.workout_id === pick && x.day_of_week === i))).length;
      addB.disabled = !pick || !n;
      addB.textContent = n > 1 ? `Add to ${n} days` : 'Add to plan';
      box.querySelectorAll('[data-pd]').forEach(c => c.onclick = () => { const i = Number(c.dataset.pd); days.has(i) ? days.delete(i) : days.add(i); refresh(); });
    };
    sh.querySelectorAll('[name=pw]').forEach(r => r.onchange = () => { pick = r.value; refresh(); });
    sh.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => {
      days.clear();
      if (b.dataset.quick === 'weekdays') [0, 1, 2, 3, 4].forEach(i => days.add(i));
      if (b.dataset.quick === 'all') [0, 1, 2, 3, 4, 5, 6].forEach(i => days.add(i));
      refresh();
    });
    refresh();
    addB.onclick = async () => {
      addB.disabled = true;
      const rows = [...days].filter(i => !S.schedule.some(x => x.workout_id === pick && x.day_of_week === i))
        .map(i => ({ day_of_week: i, workout_id: pick, position: S.schedule.filter(x => x.day_of_week === i).length }));
      if (rows.length) S.schedule.push(...await q(sb.from('schedule').insert(rows).select()));
      closeSheet(); toast(rows.length > 1 ? `Added to ${rows.length} days` : 'Added to your plan'); route();
    };
    sh.querySelector('#plan-new').onclick = () => { closeSheet(); startPick(day); };
  });
}

// The routine builder's three steps, shown at the top of each step.
function builderSteps(n) {
  const names = ['Choose', 'Set up', 'Save'];
  return `<ol class="builder-steps" aria-label="Step ${n} of 3">${names.map((x, i) => `<li class="${i + 1 === n ? 'on' : i + 1 < n ? 'done' : ''}"><b>${i + 1}</b>${x}</li>`).join('')}</ol>`;
}
// Pick videos and exercises from the Library for a new routine, or (with a target)
// to add to an existing one.
const pickTitle = () => { const w = S.pickTarget && byId(S.workouts, S.pickTarget); return w ? `Add to ${w.name}` : 'Build a routine'; };
function startPick(day, target = null) {
  const go = () => { S.picking = new Set(); S.pickDay = day; S.pickTarget = target; S.exSrc = 'builtin'; route(); };
  if (location.hash === '#exercises') go();
  else { location.hash = '#exercises'; setTimeout(go, 0); }
}

// ---------- Play mode ----------
let audioCtx;
function beep(freq = 880, ms = 140) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.25, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + ms / 1000);
    o.start(); o.stop(audioCtx.currentTime + ms / 1000);
  } catch {}
}

// What kind of exercise a workout step is, so the screen shows only the controls it needs:
//  follow   - a whole follow-along video (timed by the video's length when known)
//  timed    - a hold or interval with a timer
//  body     - reps without weights (bodyweight, bands, straps)
//  weighted - reps with a weight
const NO_WEIGHT = /bodyweight|band|suspension|trx|strap|none/i;
function stepMode(it, ex) {
  let reps = it.reps ?? ex.reps, seconds = it.seconds ?? ex.seconds;
  const clip = ex.clip_id && byId(S.clips, ex.clip_id);
  const follow = !!clip && !isLoopClip(clip) && ex.end_sec == null && (!reps || reps <= 1);
  if (follow && !seconds) seconds = exWorkSecs(ex) || null;
  if (seconds && (!reps || reps <= 1)) reps = null; // timed, not "1 rep"
  if (follow) reps = null;
  const mode = follow ? 'follow' : seconds && !reps ? 'timed' : NO_WEIGHT.test(ex.equipment || '') ? 'body' : 'weighted';
  return { reps, seconds, mode };
}
function buildSteps(workoutId) {
  const items = S.items.filter(i => i.workout_id === workoutId).sort((a, b) => a.position - b.position);
  const steps = [];
  items.forEach((it, ii) => {
    const ex = byId(S.exercises, it.exercise_id); if (!ex) return;
    const sets = Math.max(1, it.sets || 1);
    for (let s = 1; s <= sets; s++) {
      steps.push({ kind: 'work', it, ex, set: s, sets, ...stepMode(it, ex), exNo: ii + 1, exTotal: items.length });
      const last = ii === items.length - 1 && s === sets;
      if (!last && it.rest_seconds > 0) steps.push({ kind: 'rest', it, ex, seconds: it.rest_seconds });
    }
  });
  return steps;
}

// Workout progress survives leaving the app (e.g. to watch a reel).
const PLAY_KEY = 'playState';
function loadPlayState(wid) {
  try {
    const s = JSON.parse(localStorage.getItem(PLAY_KEY) || 'null');
    if (!s || Date.now() - s.ts > 6 * 3600e3) return null;
    return !wid || s.wid === wid ? s : null;
  } catch { return null; }
}
const savePlayState = st => localStorage.setItem(PLAY_KEY, JSON.stringify({ ...st, ts: Date.now() }));
const clearPlayState = () => localStorage.removeItem(PLAY_KEY);

function stopPlayMode() {
  if (!S.play) return;
  clearInterval(S.play.timer);
  if (S.play.cleanup) S.play.cleanup();
  if (S.play.wake) { try { S.play.wake.release(); } catch {} }
  S.play = null;
}

// ---------- Google Health (Android app only) ----------
function workoutNotes(logged) {
  const byEx = new Map();
  Object.values(logged || {}).forEach(l => {
    const ex = byId(S.exercises, l.exercise_id); if (!ex) return;
    if (!byEx.has(ex.name)) byEx.set(ex.name, []);
    byEx.get(ex.name).push(fmtSet(l));
  });
  return [...byEx.entries()].map(([n, sets]) => `${n}: ${sets.join(', ')}`).join('\n') || null;
}
function hrLine(hr) {
  return hr && hr.count ? `\u2665 Average ${hr.avg} bpm \u00b7 peak ${hr.max} bpm` : null;
}
async function sendToHealth(w, startTs, endTs, logged) {
  const box = $('#health-done'); if (!box) return;
  box.hidden = false; box.textContent = 'Saving to Google Health\u2026';
  try {
    await HEALTH.writeWorkout({ id: `snipset-${w.id}-${startTs}`, start: startTs, end: endTs, title: w.name, notes: workoutNotes(logged) });
    box.textContent = '\u2713 Saved to Google Health';
  } catch (e) { box.textContent = `Couldn\u2019t save to Google Health (${e.message || 'error'})`; return; }
  try {
    const hr = await HEALTH.heartRate(startTs, endTs);
    const line = hrLine(hr);
    box.innerHTML = `\u2713 Saved to Google Health<br>${line ? esc(line) : 'Heart rate shows up after your Fitbit syncs. Check it later in Progress.'}`;
  } catch {}
}

async function renderPlay(id) {
  const w = byId(S.workouts, id);
  if (!w) { location.hash = '#workouts'; return; }
  const steps = buildSteps(id);
  if (!steps.length) { location.hash = `#workout/${id}`; return; }
  // Starting a different routine while one is paused: ask, rather than quietly replacing it.
  const other = loadPlayState();
  if (other && other.wid !== id) {
    const ow = byId(S.workouts, other.wid);
    if (ow) {
      const ok = await confirmSheet(`\u201c${ow.name}\u201d is paused. Start \u201c${w.name}\u201d instead? The paused workout will be closed; sets you logged in it are kept.`, `Start ${w.name}`);
      if (location.hash !== `#play/${id}`) return;
      if (!ok) { location.hash = `#workout/${id}`; return; }
      clearPlayState();
    }
  }
  setTitle(w.name, `<button class="icon-btn" id="mute" aria-label="Sound">${ICON.mute}</button>
    <a class="icon-btn" href="#workout/${id}" id="exit-play" aria-label="Exit">${ICON.x}</a>`);
  $('#exit-play').onclick = () => clearPlayState();
  view.innerHTML = `
    <div class="play-wrap">
      <div class="progress"><i id="prog"></i></div>
      <div class="player" id="player"></div>
      <div class="loop-bar" id="loop-bar" hidden></div>
      <div class="play-meta"><div class="ex-name" id="ex-name"></div><div class="ex-sub" id="ex-sub"></div></div>
      <div class="big-num" id="big"></div>
      <form class="logrow" id="logrow" onsubmit="return false"></form>
      <div class="play-controls">
        <button class="btn secondary" id="prev">Back</button>
        <button class="btn accent big" id="main"></button>
        <button class="btn secondary" id="next">Next</button>
      </div>
      <div class="up-next" id="upnext"></div>
    </div>`;
  const P = S.play = { steps, i: 0, left: 0, running: false, timer: null, muted: true, clipKey: null, wake: null,
    startTs: Date.now(), logged: {}, sessionLast: {}, addWeight: {}, stepStart: 0 };
  const resumed = loadPlayState(id);
  if (resumed && resumed.i > 0 && resumed.i < steps.length) {
    P.i = resumed.i; P.logged = resumed.logged || {}; P.startTs = resumed.startTs || P.startTs;
    for (const l of Object.values(P.logged)) P.sessionLast[l.exercise_id] = l;
    setTimeout(() => toast('Picked up where you left off'), 300);
  }
  try { if ('wakeLock' in navigator) P.wake = await navigator.wakeLock.request('screen'); } catch {}

  const els = { big: $('#big'), main: $('#main'), name: $('#ex-name'), sub: $('#ex-sub'), prog: $('#prog'), up: $('#upnext'), log: $('#logrow') };
  // Weight/reps row for the current set, prefilled from this session or last time.
  const drawLogRow = st => {
    if (st.kind !== 'work') { els.log.innerHTML = ''; els.log.hidden = true; return; }
    els.log.hidden = false;
    const mine = P.logged[P.i];
    const prev = mine || P.sessionLast[st.ex.id] || lastSetFor(st.ex.id, st.set, P.startTs);
    const w = prev && prev.weight != null ? round1(toUnit(prev.weight, prev.unit)) : '';
    const reps = mine ? mine.reps : (st.reps ?? (prev && prev.reps) ?? '');
    const lastTime = lastSetFor(st.ex.id, st.set, P.startTs);
    const note = mine ? '\u2713 Logged' : lastTime ? `Last time: ${esc(fmtSet(lastTime))}` : '';
    if (st.mode === 'timed' || st.mode === 'follow') {
      els.log.innerHTML = `<div class="logrow-note mode-note">${st.mode === 'follow'
        ? (st.seconds ? 'Follow along with the video. The time is logged when it ends.' : 'Follow along with the video, then tap Done. The time is logged for you.')
        : 'Timed hold. The time is logged when the timer ends.'}${note ? ` \u00b7 ${note}` : ''}</div>`;
      return;
    }
    // Bodyweight-style moves hide the weight box unless someone adds one (or used one last time).
    const showWeight = st.mode === 'weighted' || w !== '' || P.addWeight[st.ex.id];
    els.log.innerHTML = `${showWeight ? stepper('weight', w, weightStep(), `Weight (${unit()})`) : ''}
      ${stepper('reps', reps, 1, 'Reps done')}
      <div class="logrow-note">${note || (showWeight ? 'Leave weight empty for bodyweight' : '')}
        ${showWeight ? '' : `<button type="button" class="link-btn" id="add-weight">+ Add weight</button>`}</div>`;
    wireSteppers(els.log);
    const aw = els.log.querySelector('#add-weight');
    if (aw) aw.onclick = () => { P.addWeight[st.ex.id] = true; drawLogRow(st); };
  };
  const logCurrent = async (secondsDone) => {
    const st = steps[P.i]; if (!st || st.kind !== 'work') return;
    const f = els.log;
    const row = {
      exercise_id: st.ex.id, workout_id: id, set_number: st.set, unit: unit(),
      weight: f.weight ? num(f.weight.value) : null,
      reps: f.reps ? num(f.reps.value) : null,
      seconds: secondsDone != null ? secondsDone : (st.seconds && !st.reps ? st.seconds : null),
    };
    if (row.weight == null && !row.reps && !row.seconds) return;
    const idx = P.i;
    try {
      const saved = await saveLog(row, P.logged[idx] && P.logged[idx].id);
      P.logged[idx] = saved; P.sessionLast[st.ex.id] = saved;
      savePlayState({ wid: id, name: w.name, i: P.i, total: steps.length, logged: P.logged, startTs: P.startTs });
    } catch {}
  };
  $('#mute').onclick = () => {
    P.muted = !P.muted; S.player && S.player.setMuted(P.muted);
    $('#mute').innerHTML = P.muted ? ICON.mute : ICON.vol;
  };

  const show = () => {
    const st = steps[P.i];
    els.prog.style.width = `${(P.i / steps.length) * 100}%`;
    savePlayState({ wid: id, name: w.name, i: P.i, total: steps.length, logged: P.logged, startTs: P.startTs });
    const key = st.ex.id;
    if (P.clipKey !== key) {
      P.clipKey = key;
      stopPlayer();
      const clip = st.ex.clip_id && byId(S.clips, st.ex.clip_id);
      const box = $('#player');
      box.classList.toggle('novideo', !clip);
      if (!clip) {
        box.innerHTML = `<div class="novideo-card"><div class="nv-name">${esc(st.ex.name)}</div>
          ${st.ex.notes ? `<div class="nv-notes">${esc(st.ex.notes)}</div>` : '<div class="nv-notes">No video for this one. Add one any time from the exercise list.</div>'}</div>`;
      } else S.player = mountPlayer(box, clip, { start: st.ex.start_sec ?? 0, end: st.ex.end_sec, loop: true, autoplay: true, muted: P.muted, noEmbed: clip.platform === 'facebook', ...loopOpts() });
      const lb = $('#loop-bar'); if (clip && isPart(st.ex) && !isLoopClip(clip)) wireLoopBar(lb); else lb.hidden = true;
    }
    els.name.textContent = st.ex.name;
    drawLogRow(st);
    if (st.kind === 'rest') {
      els.sub.textContent = 'Rest';
      els.big.className = 'big-num rest';
      P.left = st.seconds; P.running = true;
      els.big.textContent = fmtClock(P.left);
      els.main.textContent = 'Skip rest';
    } else {
      P.stepStart = Date.now();
      els.sub.textContent = `Exercise ${st.exNo} of ${st.exTotal} \u00b7 Set ${st.set} of ${st.sets}${st.ex.each_side ? ' \u00b7 each side' : ''}`;
      els.big.className = 'big-num';
      if (st.seconds) {
        P.left = st.seconds; P.running = false;
        els.big.textContent = fmtClock(P.left);
        els.main.textContent = 'Start';
      } else {
        P.running = false;
        els.big.textContent = st.reps ? `${st.reps} rep${st.reps === 1 ? '' : 's'}` : st.mode === 'follow' ? 'Play' : 'Go';
        els.main.textContent = 'Done';
      }
    }
    const nxt = steps.slice(P.i + 1).find(s => s.kind === 'work');
    els.up.textContent = nxt ? `Up next: ${nxt.ex.name}${nxt.ex.id === st.ex.id ? ` (set ${nxt.set})` : ''}` : 'Last one!';
    $('#prev').disabled = P.i === 0;
  };
  const go = d => {
    const n = P.i + d;
    if (n >= steps.length) return finish();
    if (n < 0) return;
    P.i = n; show();
  };
  const finish = () => {
    const nLogged = Object.keys(P.logged).length;
    clearPlayState();
    stopPlayer(); stopPlayMode();
    beep(660, 150); setTimeout(() => beep(990, 260), 180);
    const startTs = P.startTs, endTs = Date.now();
    const mins = Math.max(1, Math.round((endTs - startTs) / 60000));
    view.innerHTML = `<div class="card empty" style="background:#13201f;color:#f2f5f4;margin-top:10vh">
      <strong style="color:#fff;font-size:26px">Workout done</strong>${esc(w.name)} \u00b7 ${mins} min \u00b7 ${nLogged} set${nLogged === 1 ? '' : 's'} logged
      <div id="health-done" class="health-done" hidden></div>
      <div style="margin-top:10px"><a href="#history" style="color:var(--accent)">See it in Progress</a></div>
      <div style="margin-top:18px"><a class="btn accent" href="#home">Home</a></div></div>`;
    if (HEALTH.isNative() && HEALTH.syncWanted()) sendToHealth(w, startTs, endTs, P.logged);
    recordSession(w.id, startTs, endTs, nLogged);
  };
  els.main.onclick = () => {
    const st = steps[P.i];
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    if (st.kind === 'rest') return go(1);
    if (st.seconds) {
      P.running = !P.running;
      els.main.textContent = P.running ? 'Pause' : 'Resume';
      if (P.running) beep(880, 90);
    } else { logCurrent(st.mode === 'follow' ? Math.max(1, Math.round((Date.now() - (P.stepStart || Date.now())) / 1000)) : undefined); go(1); }
  };
  $('#prev').onclick = () => go(-1);
  $('#next').onclick = () => {
    // Skipping a timed step part-way still logs the time already done.
    const st = steps[P.i];
    if (st && st.kind === 'work' && st.seconds && P.left < st.seconds && !P.logged[P.i]) logCurrent(Math.max(1, st.seconds - P.left));
    go(1);
  };
  const pauseForAway = () => {
    if (!P.running) return;
    P.running = false;
    const st = steps[P.i];
    if (st && st.kind === 'work' && st.seconds) els.main.textContent = 'Resume';
  };
  view.addEventListener('click', e => { if (e.target.closest('[data-external]')) { pauseForAway(); toast('Workout paused. Swipe back to return.'); } });
  const onHide = () => { if (document.hidden && S.play === P) pauseForAway(); };
  document.addEventListener('visibilitychange', onHide);
  P.cleanup = () => document.removeEventListener('visibilitychange', onHide);
  P.timer = setInterval(() => {
    if (!P.running) return;
    P.left -= 1;
    const st = steps[P.i];
    if (P.left <= 3 && P.left > 0) beep(st.kind === 'rest' ? 660 : 880, 90);
    if (P.left <= 0) { beep(1200, 220); if (st.kind === 'work') logCurrent(st.seconds); return go(1); }
    els.big.textContent = fmtClock(P.left);
  }, 1000);
  show();
}

// ---------- share target & boot ----------
let pendingShare = null;
async function readShare() {
  const p = new URLSearchParams(location.search);
  if (p.get('shared')) {
    // Shared from another app; the service worker parked it in IndexedDB.
    try { pendingShare = await takeShared(); } catch {}
  } else if (p.get('url') || p.get('text')) {
    pendingShare = { url: p.get('url'), text: p.get('text'), title: p.get('title') };
  }
  if (p.toString()) history.replaceState(null, '', location.pathname + location.hash);
}
function consumeShare() {
  if (!pendingShare) return;
  const share = pendingShare; pendingShare = null;
  openAddSheet(share);
}

async function boot() {
  await readShare();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  let link = null; try { link = await readAuthLink(); } catch {}
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange(async (_e, session) => {
    const was = !!S.session; S.session = session;
    if (session && !was) { try { await loadAll(); } catch {} route(); consumeShare(); }
    if (!session) { S.loaded = false; route(); }
  });
  if (S.session) { try { await loadAll(); } catch { toast('No connection, and nothing saved on this phone yet'); } }
  if (link && link.error && !S.session) renderAuth('signin', link.error); else route();
  if (S.session && link && link.kind) passwordSheet(link.kind);
  if (S.session) { consumeShare(); setTimeout(autoSaveToday, 4000); }
}
boot();
