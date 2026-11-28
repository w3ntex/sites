// Files kept on the phone (2.8): a video, GIF or picture saved inside SearchX — behind its lock, not in
// Photos — to watch without a connection. The file comes through the SearchX server (same address as the
// app, so the phone may read it) and goes into IndexedDB. The list of what is kept belongs to the profile
// (state.offline); the files themselves are only read when shown.

import { state, notify, persist, toast } from '../state.js';
import { downloadUrl, xVideoUrl } from '../api.js';
import { slim } from '../library.js';

const DB = 'sx-offline';
const STORE = 'files';
const MAX_BYTES = 600 * 1024 * 1024;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(e => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Stockage refusé.'));
  });
}

const urls = new Map(); // id → { media, thumb } (object URLs of this session)

export function isOffline(id) {
  return state.offline.some(o => o.id === id);
}

/** Direct files only (what "Enregistrer" can download too); X videos once their file is known. */
export function canKeepOffline(item) {
  if (!item) return false;
  if (item.src === 'x' && item.type === 'video' && !item.media) return true;
  return Boolean(downloadUrl(item));
}

/** The file to keep: the picture shown in the viewer (not the original, often huge), the video itself. */
function fileOf(item) {
  return item.type === 'image' ? (item.media || item.full) : (item.full || item.media);
}

async function fetchBlob(url, onProgress = null) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Téléchargement impossible (${res.status}).`;
    try { const b = await res.json(); if (b?.error) msg = b.error; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > MAX_BYTES) throw new Error('Fichier trop lourd pour être gardé (plus de 600 Mo).');
  const type = res.headers.get('content-type') || 'application/octet-stream';
  if (!res.body?.getReader || !onProgress) return res.blob();
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (got > MAX_BYTES) { try { reader.cancel(); } catch { /* ignore */ } throw new Error('Fichier trop lourd pour être gardé (plus de 600 Mo).'); }
    if (total) onProgress(Math.min(0.99, got / total));
  }
  return new Blob(chunks, { type });
}

function setJob(id, value) {
  const jobs = { ...state.jobs };
  if (value == null) delete jobs[id]; else jobs[id] = value;
  state.jobs = jobs;
  notify();
}

/** Downloads the file into the app. */
export async function keepOffline(item) {
  if (!item || isOffline(item.id) || state.jobs[item.id] != null) return false;
  setJob(item.id, 0);
  try {
    let it = item;
    if (it.src === 'x' && it.type === 'video' && !it.media) {
      const v = await xVideoUrl(it);
      if (v.hls) throw new Error('Cette vidéo X est diffusée en streaming : elle ne peut pas être gardée.');
      it = { ...it, media: v.url, full: v.url };
    }
    const file = fileOf(it);
    const url = file ? downloadUrl({ media: file, title: it.title }) : null;
    if (!url) throw new Error("Ce contenu se lit sur le site d'origine : il ne peut pas être gardé.");
    const blob = await fetchBlob(url, p => setJob(item.id, p));
    let thumb = null;
    if (it.thumb) {
      try { const tu = downloadUrl({ media: it.thumb, title: 'miniature' }); if (tu) thumb = await fetchBlob(tu); } catch { /* the picture is optional */ }
    }
    await run('readwrite', s => s.put({ id: it.id, blob, thumb }));
    state.offline = [{ ...slim(it), size: blob.size, mime: blob.type, savedAt: Date.now() }, ...state.offline.filter(o => o.id !== it.id)];
    persist('offline');
    toast('Gardé hors ligne : Favoris → Hors ligne');
    return true;
  } catch (e) {
    toast(e?.name === 'QuotaExceededError' ? "Plus assez de place sur l'iPhone pour garder ce fichier." : (e?.message || 'Impossible de garder ce fichier.'));
    return false;
  } finally {
    setJob(item.id, null);
  }
}

/** Local addresses of a kept file (null when it is not on the phone). */
export async function offlineUrls(id) {
  if (urls.has(id)) return urls.get(id);
  let rec = null;
  try { rec = await run('readonly', s => s.get(id)); } catch { rec = null; }
  if (!rec?.blob) return null;
  const u = { media: URL.createObjectURL(rec.blob), thumb: rec.thumb ? URL.createObjectURL(rec.thumb) : null };
  urls.set(id, u);
  return u;
}

function revoke(id) {
  const u = urls.get(id);
  if (!u) return;
  try { URL.revokeObjectURL(u.media); if (u.thumb) URL.revokeObjectURL(u.thumb); } catch { /* ignore */ }
  urls.delete(id);
}

export async function removeOffline(id) {
  revoke(id);
  try { await run('readwrite', s => s.delete(id)); } catch { /* already gone */ }
  state.offline = state.offline.filter(o => o.id !== id);
  persist('offline');
  notify();
}

export async function clearOffline() {
  for (const o of state.offline) revoke(o.id);
  try { await run('readwrite', s => { for (const o of state.offline) s.delete(o.id); return null; }); } catch { /* ignore */ }
  state.offline = [];
  persist('offline');
  notify();
}

/** Space taken by the kept files (bytes, from the list) and what the phone allows (if it says). */
export async function offlineSpace() {
  const used = state.offline.reduce((n, o) => n + (o.size || 0), 0);
  let quota = null;
  try { const e = await navigator.storage?.estimate?.(); quota = e?.quota ?? null; } catch { /* unknown */ }
  return { used, quota };
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 Mo';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} Ko`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} Mo`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1).replace('.', ',')} Go`;
}
