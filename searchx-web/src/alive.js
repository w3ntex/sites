// Is a saved result still online? (2.8, Favoris → Vérifier les favoris)
//
//   GET /api/alive?src=&url=&media=&thumb=&user=&tweet=   → { ok, state: 'alive' | 'dead' | 'unknown' }
//
// 'dead' only when the site clearly says so (404 / 410, X's "not found", a "deleted" page); anything
// unclear (blocked, timeout, 5xx) is 'unknown', so nothing is removed by mistake. Only the sites SearchX
// searches are contacted.

import { upstream, UpstreamError, MOBILE_UA } from './lib.js';
import * as x from './sources/x.js';

const HOSTS = /(^|\.)(redgifs\.com|rule34\.xxx|redd\.it|reddit\.com|redditmedia\.com|twimg\.com|donmai\.us|yande\.re|xvideos\.com|xvideos-cdn\.com|xhamster\.com|redtube\.com|eporner\.com|hstream\.moe|rule34video\.com)$/i;
const DIRECT = new Set(['redgifs', 'rule34', 'danbooru', 'yandere', 'reddit']);
// Read in the page's title and main heading only (a footer or a script may contain anything).
const GONE_TEXT = /\b(video (has been |was )?(deleted|removed)|video (not found|is no longer available|unavailable)|vidéo (supprimée|introuvable|indisponible)|n'existe plus)\b/i;

function headline(html) {
  const t = String(html || '').slice(0, 200000);
  const title = (/<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(t) || [])[1] || '';
  const h1 = (/<h1[^>]*>([\s\S]{0,300}?)<\/h1>/i.exec(t) || [])[1] || '';
  return `${title} ${h1}`.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

function allowedUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:' && HOSTS.test(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

function verdict(status) {
  if (status === 404 || status === 410) return 'dead';
  if (status >= 200 && status < 400) return 'alive';
  return 'unknown';
}

/** A direct file: HEAD first, a 1-byte GET when HEAD is refused. */
async function fileState(url) {
  const headers = { 'User-Agent': MOBILE_UA, Referer: `${new URL(url).origin}/` };
  try {
    let res = await fetch(url, { method: 'HEAD', headers, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (res.status === 405 || res.status === 403 || res.status === 400) {
      res = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
      try { await res.body?.cancel(); } catch { /* ignore */ }
    }
    return verdict(res.status);
  } catch {
    return 'unknown';
  }
}

async function pageState(url) {
  try {
    const { text, res } = await upstream(url, { as: 'page', ua: MOBILE_UA, timeout: 12000 });
    if (GONE_TEXT.test(headline(text))) return 'dead';
    return verdict(res.status);
  } catch (e) {
    if (e instanceof UpstreamError && e.kind === 'http') return verdict(e.status);
    return 'unknown';
  }
}

export async function checkAlive({ src, url, media, thumb, user, tweet }) {
  if (src === 'x') {
    if (!/^\w{1,15}$/.test(user || '') || !/^\d{5,25}$/.test(tweet || '')) return 'unknown';
    try {
      return (await x.postExists(user, tweet)) ? 'alive' : 'dead';
    } catch {
      return 'unknown';
    }
  }
  const file = allowedUrl(media) || allowedUrl(thumb);
  if (DIRECT.has(src) && file) return fileState(file);
  const page = allowedUrl(url);
  if (page) return pageState(page);
  return file ? fileState(file) : 'unknown';
}

export async function handleAlive(url, json) {
  const p = url.searchParams;
  const state = await checkAlive({
    src: p.get('src') || '', url: p.get('url') || '', media: p.get('media') || '', thumb: p.get('thumb') || '',
    user: p.get('user') || '', tweet: p.get('tweet') || ''
  });
  return json({ ok: true, state });
}
