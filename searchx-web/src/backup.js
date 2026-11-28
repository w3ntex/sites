// Online backups (2.8). The phone encrypts everything before sending it: this server only keeps
// unreadable bytes, named by a random code, and the SHA-256 of a password check derived on the phone
// (the first upload sets it; reading, replacing or deleting the backup needs it).
//
//   PUT    /api/backup/<code>   body: the encrypted backup (8 MB at most)   header x-sx-auth
//   GET    /api/backup/<code>   the encrypted backup                         header x-sx-auth
//   DELETE /api/backup/<code>                                               header x-sx-auth
//
// Storage: a Durable Object per code (binding BACKUP, SQLite, free plan), cut into 1 MB pieces (a
// stored value is 2 MB at most). Memory of this isolate when there is no binding (local preview, tests).

export const BACKUP_ID_RE = /^[a-z2-7]{24}$/;
const AUTH_RE = /^[\w-]{40,90}$/;
const MAX_BYTES = 8 * 1024 * 1024;
const CHUNK = 1024 * 1024;
const memory = new Map(); // id → { auth, body: Uint8Array, at }

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison of two hex strings. */
function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class Vault {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const auth = await sha256(request.headers.get('x-sx-auth') || '');
    const meta = await this.storage.get('meta');
    if (request.method === 'PUT') {
      if (meta && !sameHex(meta.auth, auth)) return new Response('forbidden', { status: 403 });
      const body = new Uint8Array(await request.arrayBuffer());
      if (!body.length || body.length > MAX_BYTES) return new Response('size', { status: 413 });
      const chunks = Math.ceil(body.length / CHUNK);
      for (let i = 0; i < chunks; i++) await this.storage.put(`c${i}`, body.slice(i * CHUNK, (i + 1) * CHUNK));
      for (let i = chunks; i < (meta?.chunks || 0); i++) await this.storage.delete(`c${i}`);
      await this.storage.put('meta', { auth, chunks, size: body.length, at: Date.now() });
      return new Response('ok');
    }
    if (!meta) return new Response('none', { status: 404 });
    if (!sameHex(meta.auth, auth)) return new Response('forbidden', { status: 403 });
    if (request.method === 'DELETE') {
      await this.storage.deleteAll();
      return new Response('ok');
    }
    const out = new Uint8Array(meta.size);
    let at = 0;
    for (let i = 0; i < meta.chunks; i++) {
      const part = new Uint8Array(await this.storage.get(`c${i}`));
      out.set(part, at);
      at += part.length;
    }
    return new Response(out, { headers: { 'Content-Type': 'application/octet-stream' } });
  }
}

async function memoryVault(request, id) {
  const auth = await sha256(request.headers.get('x-sx-auth') || '');
  const saved = memory.get(id);
  if (request.method === 'PUT') {
    if (saved && !sameHex(saved.auth, auth)) return new Response('forbidden', { status: 403 });
    const body = new Uint8Array(await request.arrayBuffer());
    if (!body.length || body.length > MAX_BYTES) return new Response('size', { status: 413 });
    memory.set(id, { auth, body, at: Date.now() });
    return new Response('ok');
  }
  if (!saved) return new Response('none', { status: 404 });
  if (!sameHex(saved.auth, auth)) return new Response('forbidden', { status: 403 });
  if (request.method === 'DELETE') { memory.delete(id); return new Response('ok'); }
  return new Response(saved.body, { headers: { 'Content-Type': 'application/octet-stream' } });
}

/** /api/backup/<code> (PUT, GET, DELETE). */
export async function handleBackup(request, url, env, json) {
  const m = /^\/api\/backup\/([^/]+)$/.exec(url.pathname);
  if (!m || !BACKUP_ID_RE.test(m[1])) return json({ ok: false, error: 'Code de sauvegarde invalide.' }, 400);
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return json({ ok: false, error: 'Méthode non autorisée.' }, 405);
  if (!AUTH_RE.test(request.headers.get('x-sx-auth') || '')) return json({ ok: false, error: 'Mot de passe manquant.' }, 401);
  const len = Number(request.headers.get('content-length') || 0);
  if (request.method === 'PUT' && len > MAX_BYTES) return json({ ok: false, error: 'Sauvegarde trop lourde (8 Mo au plus).' }, 413);
  const id = m[1];
  let res;
  try {
    const ns = env?.BACKUP;
    if (ns?.idFromName) {
      const stub = ns.get(ns.idFromName(id));
      res = await stub.fetch('https://vault/', { method: request.method, headers: { 'x-sx-auth': request.headers.get('x-sx-auth') }, body: request.method === 'PUT' ? await request.arrayBuffer() : undefined });
    } else {
      res = await memoryVault(request, id);
    }
  } catch (e) {
    return json({ ok: false, error: `Sauvegarde indisponible : ${e?.message || e}` }, 502);
  }
  if (res.status === 404) return json({ ok: false, error: 'Aucune sauvegarde avec ce code sur ce serveur.' }, 404);
  if (res.status === 403) return json({ ok: false, error: 'Mot de passe incorrect pour cette sauvegarde.' }, 403);
  if (res.status === 413) return json({ ok: false, error: 'Sauvegarde trop lourde (8 Mo au plus).' }, 413);
  if (!res.ok) return json({ ok: false, error: `Sauvegarde indisponible (${res.status}).` }, 502);
  if (request.method !== 'GET') return json({ ok: true });
  return new Response(res.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
