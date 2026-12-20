// Google Health (Fitbit) through Android Health Connect.
// Only active inside the Snipbook Android app; in a browser every call is a no-op.

const cap = () => window.Capacitor;
export const isNative = () => !!(cap() && cap().isNativePlatform && cap().isNativePlatform());

// The Android app's injected bridge exposes nativePromise(plugin, method, options).
async function hb() {
  if (!isNative()) return null;
  const c = cap();
  const call = m => opts => c.nativePromise('HealthBridge', m, opts || {});
  return { status: call('status'), connect: call('connect'), openSettings: call('openSettings'),
    writeWorkout: call('writeWorkout'), heartRate: call('heartRate') };
}

const KEY = 'healthSync';
export const syncWanted = () => localStorage.getItem(KEY) === 'on';
const setWanted = on => localStorage.setItem(KEY, on ? 'on' : 'off');

export async function status() {
  const p = await hb();
  if (!p) return { native: false };
  try { return { native: true, ...(await p.status()) }; }
  catch (e) { return { native: true, available: false, error: e.message }; }
}

export async function connect() {
  const p = await hb();
  if (!p) return { connected: false };
  const r = await p.connect();
  setWanted(!!r.connected);
  return r;
}
export function disconnect() { setWanted(false); }
export async function openSettings() { const p = await hb(); if (p) await p.openSettings(); }

// Health Connect replaces a record with the same id, so re-sending a workout updates it.
export async function writeWorkout({ id, start, end, title, notes, version = 1 }) {
  const p = await hb();
  if (!p || !syncWanted()) return false;
  await p.writeWorkout({ id, start: new Date(start).toISOString(), end: new Date(end).toISOString(), title, notes, version });
  return true;
}

export async function heartRate(start, end) {
  const p = await hb();
  if (!p || !syncWanted()) return null;
  return p.heartRate({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
}
