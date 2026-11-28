// Online backup (2.8). Favorites, playlists, history, subscriptions… are encrypted on the phone with a key
// made from the user's password (PBKDF2-SHA-256, then AES-256-GCM), and kept on the user's own SearchX
// server (Durable Object "Vault"). The server only ever sees unreadable bytes and a password check
// (derived from the same password, useless for reading). Restoring takes the backup code + the password:
// after reinstalling the app, changing its icon, or on another phone.

import { state, onPersist, notify } from '../state.js';
import { load, save, remove } from './storage.js';
import { exportData, importData } from '../library.js';

const KEY = 'backup';
const MAGIC = [0x53, 0x58, 0x42, 0x31]; // "SXB1"
const ITERATIONS = 210000;
const ALPHA = 'abcdefghijklmnopqrstuvwxyz234567';
const SYNCED = new Set(['favorites', 'playlists', 'history', 'xFollows', 'follows', 'pins', 'blocked']);

export function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
  return out;
}

export function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s) {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

/** A new backup name: 120 random bits, 24 letters / digits. */
export function newBackupId() {
  return base32(crypto.getRandomValues(new Uint8Array(15)));
}

/** "ABCD-EFGH-IJKL-MNOP-QRST-UVWX" (easier to copy into Notes or Passwords). */
export function formatCode(id) {
  return String(id || '').toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
}

/** Whatever was pasted ("abcd efgh…", with dashes) → the backup name, or null. */
export function parseCode(text) {
  const id = String(text || '').toLowerCase().replace(/[^a-z2-7]/g, '');
  return /^[a-z2-7]{24}$/.test(id) ? id : null;
}

/** Password + backup name → AES key (32 bytes) and the server's password check (not usable to read). */
export async function deriveKeys(id, password, iterations = ITERATIONS) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`searchx-backup/v1/${id}`), iterations }, base, 512));
  return { key: bits.slice(0, 32), auth: b64url(bits.slice(32)) };
}

async function streamed(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}

/** Object → "SXB1" | flags | IV (12) | AES-GCM(gzip(JSON)). */
export async function seal(obj, rawKey) {
  let data = new TextEncoder().encode(JSON.stringify(obj));
  let flags = 0;
  if (typeof CompressionStream !== 'undefined') { data = await streamed(data, new CompressionStream('gzip')); flags |= 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new Uint8Array([...MAGIC, flags]) }, key, data));
  const out = new Uint8Array(17 + ct.length);
  out.set(MAGIC, 0);
  out[4] = flags;
  out.set(iv, 5);
  out.set(ct, 17);
  return out;
}

export async function unseal(buf, rawKey) {
  const b = new Uint8Array(buf);
  if (b.length < 18 || MAGIC.some((m, i) => b[i] !== m)) throw new Error("Ce n'est pas une sauvegarde SearchX.");
  const flags = b[4];
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  let data;
  try {
    data = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(5, 17), additionalData: new Uint8Array([...MAGIC, flags]) }, key, b.slice(17)));
  } catch {
    throw new Error('Mot de passe incorrect.');
  }
  if (flags & 1) {
    if (typeof DecompressionStream === 'undefined') throw new Error("Cet iPhone ne sait pas lire cette sauvegarde (mets iOS à jour).");
    data = await streamed(data, new DecompressionStream('gzip'));
  }
  return JSON.parse(new TextDecoder().decode(data));
}

// ---- server -------------------------------------------------------------------------------------

function serverHeaders(auth) {
  const h = { 'x-sx-auth': auth };
  if (state.settings.accessKey) h['x-sx-key'] = state.settings.accessKey;
  return h;
}

async function call(method, id, auth, body = null) {
  let res;
  try {
    res = await fetch(`api/backup/${id}`, { method, headers: { ...serverHeaders(auth), ...(body ? { 'Content-Type': 'application/octet-stream' } : {}) }, body, cache: 'no-store' });
  } catch {
    throw new Error(navigator.onLine === false ? 'Pas de connexion Internet.' : 'Serveur SearchX injoignable.');
  }
  if (res.ok) return res;
  let msg = `Erreur du serveur (${res.status}).`;
  try { const b = await res.json(); if (b?.error) msg = b.error; } catch { /* not JSON */ }
  if (res.status === 403) msg = 'Mot de passe incorrect pour cette sauvegarde.';
  if (res.status === 404) msg = 'Aucune sauvegarde avec ce code sur ce serveur.';
  const e = new Error(msg);
  e.status = res.status;
  throw e;
}

export function backupInfo() {
  const b = load(KEY, null);
  return b && parseCode(b.id) && b.key && b.auth ? b : null;
}

function keep(info) {
  save(KEY, info);
  notify();
}

let running = null;

/** Encrypts and uploads everything now. */
export async function backupNow() {
  const info = backupInfo();
  if (!info) throw new Error("La sauvegarde en ligne n'est pas activée.");
  if (state.decoy) throw new Error('Indisponible.');
  if (running) return running;
  running = (async () => {
    const body = await seal(exportData(), fromB64url(info.key));
    await call('PUT', info.id, info.auth, body);
    keep({ ...backupInfo(), at: Date.now(), size: body.length, error: '' });
  })().finally(() => { running = null; });
  return running;
}

/** First backup: a new code, the password the user chose. Returns the code to note down. */
export async function createBackup(password) {
  if (String(password || '').length < 8) throw new Error('Choisis un mot de passe de 8 caractères au moins.');
  const id = newBackupId();
  const { key, auth } = await deriveKeys(id, password);
  keep({ id, key: b64url(key), auth, at: 0, auto: true, size: 0 });
  try {
    await backupNow();
  } catch (e) {
    remove(KEY);
    throw e;
  }
  return formatCode(id);
}

/** Reads a backup (code + password) and adds it to what is on this phone. Later backups go there too. */
export async function restoreBackup(code, password) {
  const id = parseCode(code);
  if (!id) throw new Error('Code invalide : il a 24 lettres et chiffres (ABCD-EFGH-…).');
  const { key, auth } = await deriveKeys(id, password);
  const res = await call('GET', id, auth);
  const data = await unseal(await res.arrayBuffer(), key);
  const counts = importData(data);
  keep({ id, key: b64url(key), auth, at: Date.now(), auto: true, size: 0 });
  return counts;
}

export async function deleteBackup() {
  const info = backupInfo();
  if (info) {
    try { await call('DELETE', info.id, info.auth); } catch (e) { if (e.status !== 404) throw e; }
  }
  remove(KEY);
  notify();
}

export function setAutoBackup(on) {
  const info = backupInfo();
  if (info) keep({ ...info, auto: on });
}

// ---- automatic backup: after changes (30 s later, every 3 min at most), and once a day -------------

let timer = null;
let lastRun = 0;

function schedule(delay = 30000) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const info = backupInfo();
    if (!info?.auto || state.decoy) return;
    const wait = 3 * 60 * 1000 - (Date.now() - lastRun);
    if (wait > 0) { schedule(wait); return; }
    lastRun = Date.now();
    try { await backupNow(); } catch (e) { keep({ ...backupInfo(), error: e.message || 'échec' }); }
  }, delay);
}

let started = false;
export function startAutoBackup() {
  if (started) return;
  started = true;
  onPersist(keys => {
    if (state.decoy || !backupInfo()?.auto) return;
    if (keys.some(k => SYNCED.has(k))) schedule();
  });
  const info = backupInfo();
  if (info?.auto && Date.now() - (info.at || 0) > 24 * 3600 * 1000) schedule(15000);
}

/** For the settings screen: "il y a 5 min". */
export function sinceLabel(ts) {
  if (!ts) return 'jamais';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}

