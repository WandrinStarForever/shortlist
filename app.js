import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { findUrl, parseLink, parseTime, fmtTime, mountPlayer } from './players.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const todayIdx = () => (new Date().getDay() + 6) % 7; // 0 = Monday

const S = {
  session: null,
  cats: [], clips: [], exercises: [], workouts: [], items: [], schedule: [],
  loaded: false,
  player: null,
  play: null,
};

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
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}

function setTitle(title, actions = '') {
  $('#page-title').textContent = title;
  $('#topbar-actions').innerHTML = actions;
  document.title = title === 'Shortlist' ? 'Shortlist' : `${title} · Shortlist`;
}

function openSheet(html, onMount) {
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.hidden = false; $('#sheet-backdrop').hidden = false;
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

function thumbFor(clip) {
  return clip.thumbnail_url || (clip.platform === 'youtube' && clip.video_id ? `https://i.ytimg.com/vi/${clip.video_id}/hqdefault.jpg` : null);
}
function clipThumbHTML(clip, count) {
  const t = thumbFor(clip);
  return `<div class="thumb">
    ${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : `<div class="placeholder">${ICON.film}</div>`}
    <span class="badge">${esc(clip.platform)}</span>
    ${count ? `<span class="count">${count} ex</span>` : ''}
  </div>`;
}
function exDose(x) {
  const parts = [];
  if (x.sets && x.sets > 1) parts.push(`${x.sets} sets`);
  if (x.reps) parts.push(`${x.reps} reps`);
  if (x.seconds) parts.push(`${x.seconds}s`);
  if (x.each_side) parts.push('each side');
  return parts.join(' · ');
}
function rangeLabel(ex) {
  if (ex.start_sec == null && ex.end_sec == null) return 'Whole video';
  return `${fmtTime(ex.start_sec ?? 0)}–${ex.end_sec != null ? fmtTime(ex.end_sec) : 'end'}`;
}

// ---------- data ----------
async function loadAll() {
  const [cats, clips, exercises, workouts, items, schedule] = await Promise.all([
    sb.from('categories').select('*').order('position'),
    sb.from('clips').select('*').order('created_at', { ascending: false }),
    sb.from('exercises').select('*').order('created_at'),
    sb.from('workouts').select('*').order('created_at'),
    sb.from('workout_items').select('*').order('position'),
    sb.from('schedule').select('*').order('position'),
  ]);
  const err = [cats, clips, exercises, workouts, items, schedule].find(r => r.error);
  if (err) { toast(err.error.message); throw err.error; }
  S.cats = cats.data; S.clips = clips.data; S.exercises = exercises.data;
  S.workouts = workouts.data; S.items = items.data; S.schedule = schedule.data;
  S.loaded = true;
}

// ---------- auth ----------
function renderAuth(mode = 'signin', errMsg = '') {
  setTitle('Shortlist');
  $('#tabbar').hidden = true; $('#fab').hidden = true;
  view.innerHTML = `
    <div class="auth">
      <img class="logo" src="icons/icon-192.png" alt="">
      <h2>${mode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
      <p class="muted">Your saved videos, workouts and weekly plan, shared between the two of you.</p>
      <form class="stack" id="auth-form" style="margin-top:18px">
        <label class="field">Email<input class="input" type="email" name="email" autocomplete="email" required></label>
        <label class="field">Password<input class="input" type="password" name="password" minlength="6"
          autocomplete="${mode === 'signin' ? 'current-password' : 'new-password'}" required></label>
        ${errMsg ? `<div class="error">${esc(errMsg)}</div>` : ''}
        <button class="btn big block" type="submit">${mode === 'signin' ? 'Sign in' : 'Create account'}</button>
        <button class="btn ghost" type="button" id="auth-switch">
          ${mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button>
      </form>
    </div>`;
  $('#auth-switch').onclick = () => renderAuth(mode === 'signin' ? 'signup' : 'signin');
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
  const [name, arg] = location.hash.replace(/^#/, '').split('/').map(decodeURIComponent);
  const tab = { clip: 'library', workout: 'workouts', play: '' }[name] ?? (name || 'today');
  document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  $('#tabbar').hidden = name === 'play';
  $('#fab').hidden = !['library', 'today', ''].includes(name || '');
  document.body.classList.toggle('playing', name === 'play');
  window.scrollTo(0, 0);
  switch (name) {
    case 'library': return renderLibrary(arg);
    case 'clip': return renderClip(arg);
    case 'workouts': return renderWorkouts();
    case 'workout': return renderWorkout(arg);
    case 'week': return renderWeek();
    case 'play': return renderPlay(arg);
    default: return renderToday();
  }
}
window.addEventListener('hashchange', route);
$('#fab').onclick = () => openAddSheet();

// ---------- Today ----------
function renderToday() {
  const d = todayIdx();
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  setTitle('Today', `<button class="icon-btn" id="logout" aria-label="Sign out">${ICON.logout}</button>`);
  $('#logout').onclick = async () => { if (await confirmSheet('Sign out of Shortlist?', 'Sign out')) sb.auth.signOut(); };
  const planned = S.schedule.filter(s => s.day_of_week === d).map(s => byId(S.workouts, s.workout_id)).filter(Boolean);
  const recent = S.clips.slice(0, 6);
  view.innerHTML = `
    <p class="muted" style="margin:0 2px 6px">${esc(date)}</p>
    <h2>Planned for today</h2>
    ${planned.length ? `<div class="stack">${planned.map(w => workoutCard(w, true)).join('')}</div>` : `
      <div class="card empty"><strong>Nothing planned today</strong>
        ${S.workouts.length ? 'Add a workout to today on the Week tab, or start one below.' : 'Save a few exercise videos, then build your first workout.'}
        <div class="row" style="justify-content:center;margin-top:14px;gap:8px">
          <a class="btn secondary" href="#week">Plan the week</a>
          ${S.workouts.length ? '' : '<button class="btn" id="first-add">Save a video</button>'}
        </div>
      </div>`}
    ${S.workouts.length && !planned.length ? `<h2>Your workouts</h2><div class="stack">${S.workouts.slice(0, 4).map(w => workoutCard(w, true)).join('')}</div>` : ''}
    ${recent.length ? `<h2>Recently saved</h2><div class="grid">${recent.map(c => clipTile(c)).join('')}</div>` : ''}`;
  const fa = $('#first-add'); if (fa) fa.onclick = () => openAddSheet();
}

function workoutStats(w) {
  const items = S.items.filter(i => i.workout_id === w.id);
  let secs = 0;
  for (const i of items) {
    const ex = byId(S.exercises, i.exercise_id) || {};
    const work = i.seconds || ex.seconds || (i.reps || ex.reps || 10) * 3;
    secs += (i.sets || 1) * (work * (ex.each_side ? 2 : 1) + (i.rest_seconds || 0));
  }
  return { count: items.length, mins: Math.max(1, Math.round(secs / 60)) };
}
function workoutCard(w, withStart) {
  const st = workoutStats(w);
  return `<div class="item">
    <a class="grow" href="#workout/${w.id}" style="color:inherit;text-decoration:none">
      <div class="title">${esc(w.name)}</div>
      <div class="sub">${st.count} exercise${st.count === 1 ? '' : 's'} · about ${st.mins} min</div>
    </a>
    ${withStart && st.count ? `<a class="btn accent" href="#play/${w.id}">${ICON.play} Start</a>` : ''}
  </div>`;
}
function clipTile(c) {
  const n = S.exercises.filter(e => e.clip_id === c.id).length;
  return `<a class="tile" href="#clip/${c.id}">${clipThumbHTML(c, c.category === 'Workout' && n > 1 ? n : 0)}
    <div class="tile-title">${esc(c.title || 'Untitled video')}</div></a>`;
}

// ---------- Library ----------
function renderLibrary(cat) {
  setTitle('Library');
  const active = cat && S.cats.some(c => c.name === cat) ? cat : 'All';
  const list = active === 'All' ? S.clips : S.clips.filter(c => c.category === active);
  view.innerHTML = `
    <div class="chips" id="cats">
      ${['All', ...S.cats.map(c => c.name)].map(n => `<button class="chip ${n === active ? 'active' : ''}" data-cat="${esc(n)}">${esc(n)}</button>`).join('')}
      <button class="chip" id="new-cat" aria-label="New category">+ New</button>
    </div>
    ${list.length ? `<div class="grid" style="margin-top:10px">${list.map(clipTile).join('')}</div>` : `
      <div class="card empty" style="margin-top:12px"><strong>No videos here yet</strong>
        Share a video to Shortlist from Facebook or YouTube, or tap + to paste a link.</div>`}`;
  view.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => {
    location.hash = b.dataset.cat === 'All' ? '#library' : `#library/${encodeURIComponent(b.dataset.cat)}`;
  });
  $('#new-cat').onclick = () => newCategorySheet(name => (location.hash = `#library/${encodeURIComponent(name)}`));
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

// ---------- Add a link ----------
function catOptions(selected) {
  return S.cats.map(c => `<option ${c.name === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

function openAddSheet(prefill = {}) {
  const url = findUrl(prefill.url) || findUrl(prefill.text) || '';
  let title = prefill.title || '';
  if (!title && prefill.text) title = prefill.text.replace(url, '').trim().slice(0, 120);
  openSheet(`<h3>Save a video</h3>
    <form class="stack" id="add-form">
      <label class="field">Link<input class="input" name="url" type="url" inputmode="url" value="${esc(url)}"
        placeholder="Paste a Facebook, YouTube, Instagram or TikTok link" required ${url ? '' : 'autofocus'}></label>
      <div id="add-preview" class="small muted"></div>
      <label class="field">Name<input class="input" name="title" value="${esc(title)}" placeholder="e.g. Banded side twist" ${url ? 'autofocus' : ''}></label>
      <label class="field">Category<select class="input" name="category">${catOptions(prefill.category || 'Workout')}</select></label>
      <div id="workout-bits" class="stack">
        <div class="fields-2">
          <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" placeholder="e.g. 12"></label>
          <label class="field">or seconds<input class="input" name="seconds" type="number" inputmode="numeric" min="0" placeholder="e.g. 30"></label>
        </div>
        <label class="toggle"><input type="checkbox" name="each_side"> Each side</label>
      </div>
      <button class="btn big block" type="submit">Save</button>
    </form>`, sh => {
    const form = sh.querySelector('#add-form');
    const preview = sh.querySelector('#add-preview');
    const bits = sh.querySelector('#workout-bits');
    const update = () => {
      const p = form.url.value ? parseLink(findUrl(form.url.value) || form.url.value) : null;
      preview.textContent = p ? `Recognised: ${p.platform}${p.platform === 'other' ? ' (will open the original link)' : ''}` : '';
      bits.hidden = form.category.value !== 'Workout';
    };
    form.url.oninput = update; form.category.onchange = update; update();
    form.onsubmit = async e => {
      e.preventDefault();
      const raw = findUrl(form.url.value) || form.url.value.trim();
      const p = parseLink(raw);
      if (!p) return toast('That doesn\u2019t look like a link');
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try {
        const clip = await q(sb.from('clips').insert({
          url: p.url, platform: p.platform, video_id: p.videoId,
          title: form.title.value.trim() || null, thumbnail_url: p.thumbnail || null,
          category: form.category.value,
        }).select().single());
        S.clips.unshift(clip);
        if (clip.category === 'Workout') {
          const ex = await q(sb.from('exercises').insert({
            clip_id: clip.id, name: clip.title || 'Exercise',
            reps: num(form.reps.value), seconds: num(form.seconds.value), each_side: form.each_side.checked,
            start_sec: p.startHint ?? null,
          }).select().single());
          S.exercises.push(ex);
        }
        closeSheet();
        toast('Saved');
        location.hash = `#clip/${clip.id}`;
      } catch { btn.disabled = false; }
    };
  });
}

// ---------- Clip ----------
function renderClip(id) {
  const clip = byId(S.clips, id);
  if (!clip) { location.hash = '#library'; return; }
  setTitle(clip.title || 'Video', `
    <a class="icon-btn" href="${esc(clip.url)}" target="_blank" rel="noopener" aria-label="Open original">${ICON.link}</a>
    <button class="icon-btn" id="clip-edit" aria-label="Edit">${ICON.edit}</button>`);
  const exs = S.exercises.filter(e => e.clip_id === id);
  view.innerHTML = `
    <div class="player ${clip.platform === 'youtube' && !/\/shorts\//.test(clip.url) ? 'landscape' : ''}" id="player"></div>
    <div class="row spread" style="margin-top:10px">
      <span class="muted small">${esc(clip.category)} · ${esc(clip.platform)}</span>
      <span class="muted small" id="now"></span>
    </div>
    ${clip.category === 'Workout' || exs.length ? `
      <h2>Exercises from this video</h2>
      <div class="list" id="ex-list">
        ${exs.map(ex => `<div class="item">
          <div class="grow">
            <div class="title">${esc(ex.name)}</div>
            <div class="sub">${esc(rangeLabel(ex))}${exDose(ex) ? ' · ' + esc(exDose(ex)) : ''}</div>
          </div>
          <button class="icon-btn" data-preview="${ex.id}" aria-label="Preview">${ICON.play}</button>
          <button class="icon-btn" data-edit="${ex.id}" aria-label="Edit exercise">${ICON.edit}</button>
        </div>`).join('') || '<p class="muted">No exercises yet.</p>'}
      </div>
      <div class="stack" style="margin-top:10px">
        <button class="btn secondary block" id="add-ex">+ Cut another exercise from this video</button>
        ${exs.length ? '<button class="btn block" id="to-workout">Add to a workout</button>' : ''}
      </div>` : ''}
    <h2>Notes</h2>
    <textarea class="input" id="notes" placeholder="${clip.category === 'Recipes' ? 'Ingredients, oven temperature, changes you made…' : 'Anything to remember'}">${esc(clip.notes || '')}</textarea>`;

  S.player = mountPlayer($('#player'), clip, { start: 0 });
  const now = $('#now');
  const tick = setInterval(() => {
    if (!document.body.contains(now)) return clearInterval(tick);
    const t = S.player && S.player.getTime();
    now.textContent = t != null ? fmtTime(t) : '';
  }, 400);

  $('#clip-edit').onclick = () => editClipSheet(clip);
  const notes = $('#notes');
  notes.onchange = async () => {
    clip.notes = notes.value;
    await q(sb.from('clips').update({ notes: notes.value }).eq('id', clip.id), 'Notes saved');
  };
  view.querySelectorAll('[data-preview]').forEach(b => b.onclick = () => {
    const ex = byId(S.exercises, b.dataset.preview);
    stopPlayer();
    S.player = mountPlayer($('#player'), clip, { start: ex.start_sec ?? 0, end: ex.end_sec, loop: true, autoplay: true, muted: false });
    $('#player').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => exerciseSheet(clip, byId(S.exercises, b.dataset.edit)));
  const addEx = $('#add-ex'); if (addEx) addEx.onclick = () => exerciseSheet(clip, null);
  const tw = $('#to-workout'); if (tw) tw.onclick = () => addToWorkoutSheet(exs);
}

function editClipSheet(clip) {
  openSheet(`<h3>Edit video</h3>
    <form class="stack" id="clip-form">
      <label class="field">Name<input class="input" name="title" value="${esc(clip.title || '')}"></label>
      <label class="field">Category<select class="input" name="category">${catOptions(clip.category)}</select></label>
      <button class="btn block" type="submit">Save</button>
      <button class="btn danger block" type="button" id="del-clip">Delete video</button>
    </form>`, sh => {
    const f = sh.querySelector('#clip-form');
    f.onsubmit = async e => {
      e.preventDefault();
      const patch = { title: f.title.value.trim() || null, category: f.category.value };
      await q(sb.from('clips').update(patch).eq('id', clip.id));
      Object.assign(clip, patch);
      if (patch.category === 'Workout' && !S.exercises.some(x => x.clip_id === clip.id)) {
        S.exercises.push(await q(sb.from('exercises').insert({ clip_id: clip.id, name: clip.title || 'Exercise' }).select().single()));
      }
      closeSheet(); route(); toast('Saved');
    };
    sh.querySelector('#del-clip').onclick = async () => {
      const inUse = S.items.some(i => S.exercises.some(x => x.id === i.exercise_id && x.clip_id === clip.id));
      if (!(await confirmSheet(inUse ? 'Delete this video? Its exercises will also leave your workouts.' : 'Delete this video?'))) return;
      await q(sb.from('clips').delete().eq('id', clip.id), 'Deleted');
      await loadAll(); location.hash = '#library';
    };
  });
}

function exerciseSheet(clip, ex) {
  const isNew = !ex;
  ex = ex || { name: '', start_sec: null, end_sec: null, reps: null, seconds: null, each_side: false };
  const canSeek = S.player && S.player.canSeek;
  openSheet(`<h3>${isNew ? 'Cut an exercise' : 'Edit exercise'}</h3>
    <form class="stack" id="ex-form">
      <label class="field">Exercise name<input class="input" name="name" value="${esc(ex.name)}" required ${isNew ? 'autofocus' : ''}></label>
      <p class="small muted" style="margin:0">Start and end of the move in the video (like 0:12). Leave both empty to use the whole video.
        ${canSeek ? 'Or pause the video at the right spot and tap \u201cNow\u201d.' : ''}</p>
      <div class="fields-2">
        <label class="field">Start
          <div class="row"><input class="input" name="start" value="${esc(fmtTime(ex.start_sec))}" placeholder="0:00">
          ${canSeek ? '<button class="btn secondary" type="button" data-now="start">Now</button>' : ''}</div></label>
        <label class="field">End
          <div class="row"><input class="input" name="end" value="${esc(fmtTime(ex.end_sec))}" placeholder="end">
          ${canSeek ? '<button class="btn secondary" type="button" data-now="end">Now</button>' : ''}</div></label>
      </div>
      <div class="fields-2">
        <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" value="${esc(ex.reps ?? '')}"></label>
        <label class="field">or seconds<input class="input" name="seconds" type="number" inputmode="numeric" min="0" value="${esc(ex.seconds ?? '')}"></label>
      </div>
      <label class="toggle"><input type="checkbox" name="each_side" ${ex.each_side ? 'checked' : ''}> Each side</label>
      <button class="btn block" type="submit">${isNew ? 'Add exercise' : 'Save'}</button>
      ${isNew ? '' : '<button class="btn danger block" type="button" id="del-ex">Delete exercise</button>'}
    </form>`, sh => {
    const f = sh.querySelector('#ex-form');
    sh.querySelectorAll('[data-now]').forEach(b => b.onclick = () => {
      const t = S.player && S.player.getTime();
      if (t != null) f[b.dataset.now].value = fmtTime(t);
    });
    f.onsubmit = async e => {
      e.preventDefault();
      const start = parseTime(f.start.value), end = parseTime(f.end.value);
      if (start != null && end != null && end <= start) return toast('End needs to be after start');
      const row = {
        name: f.name.value.trim(), start_sec: start, end_sec: end,
        reps: num(f.reps.value), seconds: num(f.seconds.value), each_side: f.each_side.checked,
      };
      if (isNew) {
        S.exercises.push(await q(sb.from('exercises').insert({ ...row, clip_id: clip.id }).select().single()));
      } else {
        await q(sb.from('exercises').update(row).eq('id', ex.id));
        Object.assign(ex, row);
      }
      closeSheet(); route(); toast('Saved');
    };
    const del = sh.querySelector('#del-ex');
    if (del) del.onclick = async () => {
      if (!(await confirmSheet('Delete this exercise? It will also leave any workouts.'))) return;
      await q(sb.from('exercises').delete().eq('id', ex.id), 'Deleted');
      await loadAll(); route();
    };
  });
}

function addToWorkoutSheet(exs) {
  openSheet(`<h3>Add to a workout</h3>
    <form class="stack" id="atw">
      ${exs.length > 1 ? `<div class="stack">${exs.map(x => `<label class="toggle"><input type="checkbox" name="ex" value="${x.id}" checked> ${esc(x.name)}</label>`).join('')}</div>` : ''}
      <label class="field">Workout<select class="input" name="workout">
        ${S.workouts.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}
        <option value="__new">+ New workout…</option></select></label>
      <input class="input" name="newname" placeholder="New workout name" ${S.workouts.length ? 'hidden' : ''}>
      <button class="btn block" type="submit">Add</button>
    </form>`, sh => {
    const f = sh.querySelector('#atw');
    if (!S.workouts.length) f.workout.value = '__new';
    f.workout.onchange = () => (f.newname.hidden = f.workout.value !== '__new');
    f.onsubmit = async e => {
      e.preventDefault();
      let wid = f.workout.value;
      if (wid === '__new') {
        const name = f.newname.value.trim(); if (!name) return toast('Give the workout a name');
        const w = await q(sb.from('workouts').insert({ name }).select().single());
        S.workouts.push(w); wid = w.id;
      }
      const chosen = exs.length > 1 ? [...f.querySelectorAll('[name=ex]:checked')].map(i => byId(S.exercises, i.value)) : exs;
      await addItems(wid, chosen);
      closeSheet(); toast('Added to workout');
    };
  });
}

async function addItems(workoutId, exs) {
  let pos = S.items.filter(i => i.workout_id === workoutId).length;
  const rows = exs.map(x => ({
    workout_id: workoutId, exercise_id: x.id, position: pos++,
    sets: 1, reps: x.reps, seconds: x.seconds, rest_seconds: 30,
  }));
  const data = await q(sb.from('workout_items').insert(rows).select());
  S.items.push(...data);
}

// ---------- Workouts ----------
function renderWorkouts() {
  setTitle('Workouts', '<button class="btn secondary" id="new-w">+ New</button>');
  view.innerHTML = S.workouts.length
    ? `<div class="stack">${S.workouts.map(w => workoutCard(w, true)).join('')}</div>`
    : `<div class="card empty"><strong>No workouts yet</strong>Make one, then add exercises from your saved videos.</div>`;
  $('#new-w').onclick = newWorkoutSheet;
}

function newWorkoutSheet() {
  openSheet(`<h3>New workout</h3>
    <form class="stack" id="nw"><input class="input" name="name" placeholder="e.g. Upper body, Monday core" required autofocus>
    <button class="btn block" type="submit">Create</button></form>`, sh => {
    sh.querySelector('#nw').onsubmit = async e => {
      e.preventDefault();
      const w = await q(sb.from('workouts').insert({ name: new FormData(e.target).get('name').trim() }).select().single());
      S.workouts.push(w); closeSheet(); location.hash = `#workout/${w.id}`;
    };
  });
}

function renderWorkout(id) {
  const w = byId(S.workouts, id);
  if (!w) { location.hash = '#workouts'; return; }
  setTitle(w.name, `<button class="icon-btn" id="w-edit" aria-label="Rename or delete">${ICON.edit}</button>`);
  const items = S.items.filter(i => i.workout_id === id).sort((a, b) => a.position - b.position);
  const days = new Set(S.schedule.filter(s => s.workout_id === id).map(s => s.day_of_week));
  const st = workoutStats(w);
  view.innerHTML = `
    ${items.length ? `<a class="btn accent big block" href="#play/${w.id}">${ICON.play} Start workout · ~${st.mins} min</a>` : ''}
    <h2>Days</h2>
    <div class="chips">${DAYS.map((d, i) => `<button class="chip ${days.has(i) ? 'active' : ''}" data-day="${i}">${d.slice(0, 3)}</button>`).join('')}</div>
    <h2>Exercises</h2>
    <div class="list">
      ${items.map((it, idx) => {
        const ex = byId(S.exercises, it.exercise_id) || { name: '(deleted)' };
        const clip = byId(S.clips, ex.clip_id);
        const t = clip && thumbFor(clip);
        return `<div class="item">
          <div class="mini">${t ? `<img src="${esc(t)}" alt="">` : ''}</div>
          <button class="grow" data-item="${it.id}" style="all:unset;cursor:pointer;flex:1;min-width:0">
            <div class="title">${esc(ex.name)}</div>
            <div class="sub">${esc(exDose({ ...it, each_side: ex.each_side }) || 'Set reps or time')} · rest ${it.rest_seconds}s</div>
          </button>
          <div class="reorder">
            <button class="icon-btn" data-move="${it.id}:-1" ${idx === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button>
            <button class="icon-btn" data-move="${it.id}:1" ${idx === items.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.down}</button>
          </div>
        </div>`;
      }).join('') || '<p class="muted">No exercises yet.</p>'}
    </div>
    <button class="btn secondary block" id="add-items" style="margin-top:12px">+ Add exercises</button>`;

  $('#w-edit').onclick = () => openSheet(`<h3>Workout</h3>
    <form class="stack" id="wf"><label class="field">Name<input class="input" name="name" value="${esc(w.name)}" required></label>
    <button class="btn block" type="submit">Save</button>
    <button class="btn danger block" type="button" id="del-w">Delete workout</button></form>`, sh => {
    sh.querySelector('#wf').onsubmit = async e => {
      e.preventDefault(); const name = e.target.name.value.trim();
      await q(sb.from('workouts').update({ name }).eq('id', w.id)); w.name = name; closeSheet(); route();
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
  view.querySelectorAll('[data-item]').forEach(b => b.onclick = () => itemSheet(byId(S.items, b.dataset.item)));
  $('#add-items').onclick = () => pickExercisesSheet(id);
}

function itemSheet(it) {
  const ex = byId(S.exercises, it.exercise_id) || {};
  openSheet(`<h3>${esc(ex.name || 'Exercise')}</h3>
    <form class="stack" id="itf">
      <div class="fields-3">
        <label class="field">Sets<input class="input" name="sets" type="number" inputmode="numeric" min="1" value="${it.sets}"></label>
        <label class="field">Reps<input class="input" name="reps" type="number" inputmode="numeric" min="0" value="${esc(it.reps ?? '')}"></label>
        <label class="field">or secs<input class="input" name="seconds" type="number" inputmode="numeric" min="0" value="${esc(it.seconds ?? '')}"></label>
      </div>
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

function pickExercisesSheet(workoutId) {
  const render = filter => {
    const f = filter.toLowerCase();
    return S.exercises
      .filter(x => !f || x.name.toLowerCase().includes(f))
      .map(x => {
        const clip = byId(S.clips, x.clip_id); const t = clip && thumbFor(clip);
        return `<label class="item" style="cursor:pointer">
          <input type="checkbox" value="${x.id}" style="width:20px;height:20px;accent-color:var(--brand)">
          <div class="mini">${t ? `<img src="${esc(t)}" alt="">` : ''}</div>
          <div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${esc(rangeLabel(x))}${exDose(x) ? ' · ' + esc(exDose(x)) : ''}</div></div>
        </label>`;
      }).join('') || '<p class="muted">No exercises yet. Save a workout video first.</p>';
  };
  openSheet(`<h3>Add exercises</h3>
    <div class="stack">
      <input class="input" id="pick-q" placeholder="Search exercises">
      <div class="list" id="pick-list">${render('')}</div>
      <button class="btn block" id="pick-add">Add selected</button>
    </div>`, sh => {
    const chosen = new Set();
    const list = sh.querySelector('#pick-list');
    list.onchange = e => { if (e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value); };
    sh.querySelector('#pick-q').oninput = e => {
      list.innerHTML = render(e.target.value);
      list.querySelectorAll('input').forEach(i => (i.checked = chosen.has(i.value)));
    };
    sh.querySelector('#pick-add').onclick = async () => {
      if (!chosen.size) return toast('Pick at least one');
      await addItems(workoutId, [...chosen].map(id => byId(S.exercises, id)));
      closeSheet(); route();
    };
  });
}

// ---------- Week ----------
function renderWeek() {
  setTitle('Week');
  const t = todayIdx();
  view.innerHTML = `<div class="stack">${DAYS.map((d, i) => {
    const rows = S.schedule.filter(s => s.day_of_week === i).sort((a, b) => a.position - b.position);
    return `<div class="day ${i === t ? 'today' : ''}">
      <div class="row spread"><span class="day-name">${d}${i === t ? ' · today' : ''}</span>
        ${S.workouts.length ? `<select class="input" data-add-day="${i}" style="width:auto;min-height:36px;padding:4px 10px;font-size:14px">
          <option value="">+ Add</option>${S.workouts.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select>` : ''}
      </div>
      <div>${rows.map(s => {
        const w = byId(S.workouts, s.workout_id);
        return w ? `<span class="pill"><a href="#workout/${w.id}" style="color:inherit;text-decoration:none">${esc(w.name)}</a>
          <button data-rm="${s.id}" aria-label="Remove">${ICON.x}</button></span>` : '';
      }).join('') || '<span class="muted small">Rest day</span>'}</div>
    </div>`;
  }).join('')}</div>
  ${S.workouts.length ? '' : '<p class="muted" style="text-align:center;margin-top:14px">Create a workout first, then plan it here.</p>'}`;
  view.querySelectorAll('[data-add-day]').forEach(sel => sel.onchange = async () => {
    if (!sel.value) return;
    const d = Number(sel.dataset.addDay);
    S.schedule.push(await q(sb.from('schedule').insert({ day_of_week: d, workout_id: sel.value, position: S.schedule.filter(s => s.day_of_week === d).length }).select().single()));
    route();
  });
  view.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    await q(sb.from('schedule').delete().eq('id', b.dataset.rm));
    S.schedule = S.schedule.filter(s => s.id !== b.dataset.rm); route();
  });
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

function buildSteps(workoutId) {
  const items = S.items.filter(i => i.workout_id === workoutId).sort((a, b) => a.position - b.position);
  const steps = [];
  items.forEach((it, ii) => {
    const ex = byId(S.exercises, it.exercise_id); if (!ex) return;
    const sets = Math.max(1, it.sets || 1);
    for (let s = 1; s <= sets; s++) {
      steps.push({ kind: 'work', it, ex, set: s, sets, reps: it.reps ?? ex.reps, seconds: it.seconds ?? ex.seconds });
      const last = ii === items.length - 1 && s === sets;
      if (!last && it.rest_seconds > 0) steps.push({ kind: 'rest', it, ex, seconds: it.rest_seconds });
    }
  });
  return steps;
}

function stopPlayMode() {
  if (!S.play) return;
  clearInterval(S.play.timer);
  if (S.play.wake) { try { S.play.wake.release(); } catch {} }
  S.play = null;
}

async function renderPlay(id) {
  const w = byId(S.workouts, id);
  if (!w) { location.hash = '#workouts'; return; }
  const steps = buildSteps(id);
  if (!steps.length) { location.hash = `#workout/${id}`; return; }
  setTitle(w.name, `<button class="icon-btn" id="mute" aria-label="Sound">${ICON.mute}</button>
    <a class="icon-btn" href="#workout/${id}" aria-label="Exit">${ICON.x}</a>`);
  view.innerHTML = `
    <div class="play-wrap">
      <div class="progress"><i id="prog"></i></div>
      <div class="player" id="player"></div>
      <div class="play-meta"><div class="ex-name" id="ex-name"></div><div class="ex-sub" id="ex-sub"></div></div>
      <div class="big-num" id="big"></div>
      <div class="play-controls">
        <button class="btn secondary" id="prev">Back</button>
        <button class="btn accent big" id="main"></button>
        <button class="btn secondary" id="next">Next</button>
      </div>
      <div class="up-next" id="upnext"></div>
    </div>`;
  const P = S.play = { steps, i: 0, left: 0, running: false, timer: null, muted: true, clipKey: null, wake: null };
  try { if ('wakeLock' in navigator) P.wake = await navigator.wakeLock.request('screen'); } catch {}

  const els = { big: $('#big'), main: $('#main'), name: $('#ex-name'), sub: $('#ex-sub'), prog: $('#prog'), up: $('#upnext') };
  $('#mute').onclick = () => {
    P.muted = !P.muted; S.player && S.player.setMuted(P.muted);
    $('#mute').innerHTML = P.muted ? ICON.mute : ICON.vol;
  };

  const show = () => {
    const st = steps[P.i];
    els.prog.style.width = `${(P.i / steps.length) * 100}%`;
    const key = st.ex.id;
    if (P.clipKey !== key) {
      P.clipKey = key;
      stopPlayer();
      const clip = byId(S.clips, st.ex.clip_id);
      S.player = mountPlayer($('#player'), clip, { start: st.ex.start_sec ?? 0, end: st.ex.end_sec, loop: true, autoplay: true, muted: P.muted });
    }
    els.name.textContent = st.ex.name;
    if (st.kind === 'rest') {
      els.sub.textContent = 'Rest';
      els.big.className = 'big-num rest';
      P.left = st.seconds; P.running = true;
      els.big.textContent = `${P.left}s`;
      els.main.textContent = 'Skip rest';
    } else {
      els.sub.textContent = `Set ${st.set} of ${st.sets}${st.ex.each_side ? ' · each side' : ''}`;
      els.big.className = 'big-num';
      if (st.seconds) {
        P.left = st.seconds; P.running = false;
        els.big.textContent = `${P.left}s`;
        els.main.textContent = 'Start';
      } else {
        P.running = false;
        els.big.textContent = st.reps ? `${st.reps} reps` : 'Go';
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
    stopPlayer(); stopPlayMode();
    beep(660, 150); setTimeout(() => beep(990, 260), 180);
    view.innerHTML = `<div class="card empty" style="background:#13201f;color:#f2f5f4;margin-top:10vh">
      <strong style="color:#fff;font-size:26px">Workout done</strong>${esc(w.name)} · ${steps.filter(s => s.kind === 'work').length} sets
      <div style="margin-top:18px"><a class="btn accent" href="#today">Back to Today</a></div></div>`;
  };
  els.main.onclick = () => {
    const st = steps[P.i];
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    if (st.kind === 'rest') return go(1);
    if (st.seconds) {
      P.running = !P.running;
      els.main.textContent = P.running ? 'Pause' : 'Resume';
      if (P.running) beep(880, 90);
    } else go(1);
  };
  $('#prev').onclick = () => go(-1);
  $('#next').onclick = () => go(1);
  P.timer = setInterval(() => {
    if (!P.running) return;
    P.left -= 1;
    const st = steps[P.i];
    if (P.left <= 3 && P.left > 0) beep(st.kind === 'rest' ? 660 : 880, 90);
    if (P.left <= 0) { beep(1200, 220); return go(1); }
    els.big.textContent = `${P.left}s`;
  }, 1000);
  show();
}

// ---------- share target & boot ----------
function readShare() {
  const p = new URLSearchParams(location.search);
  const share = { url: p.get('url'), text: p.get('text'), title: p.get('title') };
  if (share.url || share.text) {
    history.replaceState(null, '', location.pathname + location.hash);
    sessionStorage.setItem('pendingShare', JSON.stringify(share));
  }
}
function consumeShare() {
  const raw = sessionStorage.getItem('pendingShare');
  if (!raw) return;
  sessionStorage.removeItem('pendingShare');
  openAddSheet(JSON.parse(raw));
}

async function boot() {
  readShare();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange(async (_e, session) => {
    const was = !!S.session; S.session = session;
    if (session && !was) { await loadAll(); route(); consumeShare(); }
    if (!session) { S.loaded = false; route(); }
  });
  if (S.session) { await loadAll(); }
  route();
  if (S.session) consumeShare();
}
boot();
