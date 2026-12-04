// Notifications for the subscriptions (2.8). Nothing to set up: the server makes its own VAPID keys the
// first time. A phone that turns notifications on sends its push address and what it follows; every 15
// minutes (cron, wrangler.jsonc) a few followed accounts are checked in turn, and a phone with new posts
// gets a neutral notification ("3 nouveautés") — it is shown on the locked screen. At most one every 25 min.
//
//   GET  /api/push/key            the server's public key (the phone subscribes with it)
//   POST /api/push/subscribe      { subscription, follows, relay, r34, icon }
//   POST /api/push/unsubscribe    { endpoint }
//   POST /api/push/test           { endpoint }   a notification right now
//
// Storage: one Durable Object (binding PUSH, SQLite, free plan) for the keys and the subscriptions.
// Payloads are encrypted for the phone (RFC 8291, aes128gcm) and signed with VAPID (RFC 8292).

import { isItemAllowed } from '../public/js/shared/safety.js';
import { fitsMode } from '../public/js/modes.js';
import { parseRedGifs, relayBase } from '../public/js/shared/apis.js';
import * as x from './sources/x.js';
import * as redgifs from './sources/redgifs.js';
import * as rule34 from './sources/rule34.js';
import * as danbooru from './sources/danbooru.js';
import * as hstream from './sources/hstream.js';

const enc = new TextEncoder();
const SOURCES = new Set(['x', 'redgifs', 'rule34', 'danbooru', 'hstream']);
const STRICT = new Set(['x', 'rule34', 'danbooru', 'hstream']);
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|mozaws\.net|windows\.com)$/i;
const BATCH = 3;
const CHECK_TIMEOUT = 15000;
const MIN_GAP = 25 * 60 * 1000;
const KNOWN_MAX = 120;

// ---- encodings ------------------------------------------------------------------------------------

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(s) {
  const t = String(s || '');
  const b = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// ---- RFC 8291: message encryption for Web Push (aes128gcm) ----------------------------------------

/**
 * Encrypts `plaintext` for one subscription ({ p256dh, auth }). `asKeyPair` and `salt` are only given by
 * the tests (the example of RFC 8291, appendix A); otherwise both are new for each message.
 */
export async function encryptPayload(plaintext, keys, { asKeyPair = null, salt = null } = {}) {
  const uaPublic = fromB64u(keys.p256dh);
  const authSecret = fromB64u(keys.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('Clés de notification invalides.');
  const kp = asKeyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, kp.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const s = salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(s, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(s, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = concat(typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext, new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, data));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(s, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ct);
}

// ---- RFC 8292: VAPID ------------------------------------------------------------------------------

export async function makeVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { jwk, publicKey: b64u(pub) };
}

/** Authorization header for a push service: a JWT (ES256) for its origin, and the public key. */
export async function vapidAuthorization(endpoint, vapid, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', { ...vapid.jwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

export function validEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

/** Sends one notification; returns the push service's status (201 = sent, 404 / 410 = gone). */
export async function sendPush(sub, message, vapid) {
  if (!validEndpoint(sub.endpoint)) return 410;
  const body = await encryptPayload(JSON.stringify(message), sub.keys);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, vapid, sub.origin || 'https://searchx.workers.dev'),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
      Topic: 'sxfeed'
    },
    body
  });
  return res.status;
}

// ---- what is new for a follow ------------------------------------------------------------------------

export function followId(f) {
  return `${f.src}:${String(f.key).toLowerCase()}`;
}

function cleanFollows(list) {
  const out = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const src = String(f?.src || '');
    const key = String(f?.key || '').trim().slice(0, 80);
    if (!SOURCES.has(src) || !key || !/^[^\s/?#][^/?#]*$/.test(key)) continue;
    const mode = f.mode === 'hentai' ? 'hentai' : 'porn';
    out.set(followId({ src, key }), { src, key, mode });
  }
  return [...out.values()].slice(0, 150);
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}

/** Ids of a follow's latest posts (X: one per post, not per photo), newest first. */
export async function latestIds(f, sub = {}, env = {}) {
  const keep = items => items.filter(it => isItemAllowed(it, { drawn: STRICT.has(f.src) || f.mode === 'hentai' }) && fitsMode(it, f.mode));
  if (f.src === 'x') {
    const r = await x.search({ q: `@${f.key}`, page: 1 });
    return [...new Set(keep(r.items).map(it => it.tweet || it.id))];
  }
  if (f.src === 'redgifs') {
    const relay = relayBase(sub.relay);
    let items;
    if (relay) {
      const res = await fetch(`${relay}/api/redgifs?${new URLSearchParams({ user: f.key.toLowerCase(), order: 'latest', count: '20', page: '1' })}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`relais ${res.status}`);
      items = parseRedGifs(await res.json());
    } else {
      items = (await redgifs.search({ q: `@${f.key}`, page: 1, sort: 'newest', media: 'all', scope: '', env })).items;
    }
    return keep(items).map(it => it.id);
  }
  if (f.src === 'rule34') {
    const h = new Headers();
    if (sub.r34?.key) h.set('x-r34-key', String(sub.r34.key));
    if (sub.r34?.user) h.set('x-r34-user', String(sub.r34.user));
    const r = await rule34.search({ q: `${f.key},`, page: 1, sort: 'newest', media: 'all', env, request: { headers: h }, not: [] });
    return keep(r.items).map(it => it.id);
  }
  if (f.src === 'danbooru') {
    const r = await danbooru.search({ q: `${f.key},`, page: 1 });
    return keep(r.items).map(it => it.id);
  }
  if (f.src === 'hstream') {
    const r = await hstream.search({ q: f.key, page: 1, sort: 'newest' });
    const name = f.key.toLowerCase();
    return keep(r.items).filter(it => String(it.by?.[0] || '').toLowerCase() === name).map(it => it.id);
  }
  return [];
}

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Storage with the Durable Object API, in memory (local preview and tests). */
export class MemoryStorage {
  constructor() { this.map = new Map(); }
  async get(k) { return this.map.get(k); }
  async put(k, v) { this.map.set(k, v); }
  async delete(k) { return this.map.delete(k); }
  async deleteAll() { this.map.clear(); }
  async list({ prefix = '' } = {}) { return new Map([...this.map].filter(([k]) => k.startsWith(prefix))); }
}

export class Push {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env || {};
    this.check = latestIds; // replaced by the tests
  }

  async vapid() {
    let v = await this.storage.get('vapid');
    if (!v) { v = await makeVapidKeys(); await this.storage.put('vapid', v); }
    return v;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
    switch (url.pathname) {
      case '/key': return reply({ ok: true, publicKey: (await this.vapid()).publicKey });
      case '/subscribe': {
        const s = body.subscription || {};
        if (!validEndpoint(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) return reply({ ok: false, error: 'Abonnement invalide.' }, 400);
        const id = `sub:${await sha(s.endpoint)}`;
        const old = (await this.storage.get(id)) || {};
        await this.storage.put(id, {
          endpoint: s.endpoint, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) },
          follows: cleanFollows(body.follows), relay: relayBase(body.relay) || '',
          r34: body.r34?.key && body.r34?.user ? { key: String(body.r34.key).slice(0, 200), user: String(body.r34.user).slice(0, 40) } : null,
          icon: /^icons\/[a-z]+-192\.png$/.test(body.icon || '') ? body.icon : '',
          origin: /^https:\/\/[^/]+$/.test(body.origin || '') ? body.origin : (old.origin || ''),
          known: old.known || {}, pending: old.pending || 0, lastPush: old.lastPush || 0, at: Date.now()
        });
        return reply({ ok: true });
      }
      case '/unsubscribe': {
        if (body.endpoint) await this.storage.delete(`sub:${await sha(String(body.endpoint))}`);
        return reply({ ok: true });
      }
      case '/test': {
        const sub = body.endpoint ? await this.storage.get(`sub:${await sha(String(body.endpoint))}`) : null;
        if (!sub) return reply({ ok: false, error: "Cet iPhone n'est pas abonné aux notifications." }, 404);
        const status = await sendPush(sub, { title: 'SearchX', body: 'Les notifications marchent.', tag: 'sx-test', url: './', icon: sub.icon }, await this.vapid());
        if (status === 404 || status === 410) { await this.storage.delete(`sub:${await sha(sub.endpoint)}`); return reply({ ok: false, error: "L'abonnement a expiré : désactive puis réactive les notifications." }, 410); }
        return status >= 200 && status < 300 ? reply({ ok: true }) : reply({ ok: false, error: `Le service de notifications a répondu ${status}.` }, 502);
      }
      case '/run': return reply({ ok: true, ...(await this.run()) });
      default: return reply({ ok: false, error: 'Introuvable.' }, 404);
    }
  }

  /** One round: a few follows checked (in turn), then the phones with new posts are notified. */
  async run({ batch = BATCH, now = Date.now() } = {}) {
    const subs = [...(await this.storage.list({ prefix: 'sub:' })).entries()];
    const all = new Map();
    for (const [, s] of subs) for (const f of s.follows || []) if (!all.has(followId(f))) all.set(followId(f), { f, sub: s });
    const keys = [...all.keys()].sort();
    if (!keys.length) return { checked: 0, sent: 0 };
    const cursor = ((await this.storage.get('cursor')) || 0) % keys.length;
    const pick = [];
    for (let i = 0; i < Math.min(batch, keys.length); i++) pick.push(keys[(cursor + i) % keys.length]);
    await this.storage.put('cursor', (cursor + pick.length) % keys.length);
    const latest = new Map();
    await Promise.all(pick.map(async k => {
      const { f, sub } = all.get(k);
      try { latest.set(k, await withTimeout(this.check(f, sub, this.env), CHECK_TIMEOUT)); } catch { /* checked again at its next turn */ }
    }));
    let sent = 0;
    let vapid = null;
    for (const [id, s] of subs) {
      let fresh = 0;
      let changed = false;
      s.known = s.known || {};
      for (const f of s.follows || []) {
        const k = followId(f);
        if (!latest.has(k)) continue;
        const ids = latest.get(k);
        const before = s.known[k];
        if (before) { const seen = new Set(before); fresh += ids.filter(x => !seen.has(x)).length; }
        s.known[k] = [...new Set([...ids, ...(before || [])])].slice(0, KNOWN_MAX);
        changed = true;
      }
      s.pending = (s.pending || 0) + fresh;
      if (s.pending > 0 && now - (s.lastPush || 0) >= MIN_GAP) {
        vapid = vapid || await this.vapid();
        let status = 0;
        try {
          status = await sendPush(s, { title: 'Nouveautés', body: `${s.pending} nouveauté${s.pending > 1 ? 's' : ''}`, tag: 'sx-feed', url: './?feed=1', icon: s.icon }, vapid);
        } catch { status = 0; }
        if (status === 404 || status === 410) { await this.storage.delete(id); continue; }
        if (status >= 200 && status < 300) { s.pending = 0; s.lastPush = now; sent++; }
        changed = true;
      }
      if (changed) await this.storage.put(id, s);
    }
    return { checked: latest.size, sent };
  }
}

let memoryPush = null;
function pushObject(env) {
  const ns = env?.PUSH;
  if (ns?.idFromName) {
    const stub = ns.get(ns.idFromName('main'));
    return { fetch: (path, init) => stub.fetch(`https://push${path}`, init) };
  }
  memoryPush = memoryPush || new Push({ storage: new MemoryStorage() }, env);
  return { fetch: (path, init) => memoryPush.fetch(new Request(`https://push${path}`, init)) };
}

/** /api/push/* */
export async function handlePush(request, url, env, json) {
  const op = url.pathname.slice('/api/push/'.length);
  if (op === 'key' && request.method === 'GET') return pushObject(env).fetch('/key');
  if (!['subscribe', 'unsubscribe', 'test'].includes(op)) return json({ ok: false, error: 'Introuvable.' }, 404);
  if (request.method !== 'POST') return json({ ok: false, error: 'Méthode non autorisée.' }, 405);
  let body = {};
  try { body = await request.json(); } catch { return json({ ok: false, error: 'Requête invalide.' }, 400); }
  if (op === 'subscribe') body.origin = url.origin;
  const res = await pushObject(env).fetch(`/${op}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Cron (every 15 minutes): one round of checks. */
export async function runPush(env) {
  return pushObject(env).fetch('/run', { method: 'POST', body: '{}' });
}
