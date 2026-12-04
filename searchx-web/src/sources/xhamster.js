import { upstream, unexpectedPage, decodeEntities, clockToSec, compactNumber, absUrl, num, UpstreamError, DESKTOP_UA, MOBILE_UA } from '../lib.js';

// Tries xHamster's front-end JSON API, then the JSON embedded in the search page (window.initials).
export async function search({ q, page, sort }) {
  let apiError = null;
  try {
    const p = new URLSearchParams({ search: q, page: String(page) });
    const data = await upstream(`https://xhamster.com/api/front/search?${p}`, {
      as: 'json', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
    });
    const items = extractXHamster(data);
    if (items.length) return { items, more: items.length >= 20 };
  } catch (e) {
    apiError = e;
  }

  const p = new URLSearchParams();
  if (page > 1) p.set('page', String(page));
  const s = { views: 'views', newest: 'newest', rating: 'rating' }[sort];
  if (s) p.set('sort', s);
  const qs = p.toString();
  const url = `https://xhamster.com/search/${encodeURIComponent(q)}${qs ? `?${qs}` : ''}`;

  // Desktop page, then the mobile page, then the desktop page again after a pause: the refusals
  // (503) depend on which Cloudflare server the request leaves from, so a retry often passes.
  let lastError = apiError;
  for (const [i, ua] of [DESKTOP_UA, MOBILE_UA, DESKTOP_UA].entries()) {
    if (i === 2) {
      if (!(lastError instanceof UpstreamError && lastError.kind === 'http' && lastError.status === 503)) break;
      await new Promise(r => setTimeout(r, 900));
    }
    let pg;
    try {
      pg = await upstream(url, { ua, as: 'page' });
    } catch (e) {
      lastError = e;
      if (e instanceof UpstreamError && (e.kind === 'http' || e.kind === 'unexpected')) continue;
      throw e;
    }
    const json = initialsJSON(pg.text);
    if (json) {
      try {
        const items = extractXHamster(JSON.parse(json));
        return { items, more: items.length >= 20 };
      } catch { /* try the next variant */ }
    }
    if (/thumb-list|video-thumb/.test(pg.text) && !/thumb-image-container/.test(pg.text)) return { items: [], more: false };
    lastError = unexpectedPage(pg);
  }
  throw lastError || new UpstreamError('parse');
}

export function initialsJSON(html) {
  const m = /window\.initials\s*=\s*/.exec(html);
  if (!m) return null;
  const start = m.index + m[0].length;
  const end = html.indexOf('</script>', start);
  if (end < 0) return null;
  let s = html.slice(start, end).trim();
  if (s.endsWith(';')) s = s.slice(0, -1);
  return s;
}

/**
 * What the name shown on an xHamster video is (2.8.3): a performer ("star"), a studio channel, a
 * creator account or the uploader — from its type, else the page it links to. '' when it does not say.
 */
export function xhRole(key, obj) {
  const type = String(obj?.type || '').toLowerCase();
  const path = String(obj?.link || obj?.url || obj?.pageURL || '').toLowerCase().replace(/^https?:\/\/[^/]+/, '');
  const is = words => words.some(w => type === w || type === `${w}s` || path.startsWith(`/${w}s/`) || path.startsWith(`/${w}/`));
  if (is(['pornstar', 'model'])) return 'star';
  if (is(['channel', 'studio'])) return 'channel';
  if (is(['creator'])) return 'creator';
  if (is(['user', 'uploader'])) return 'uploader';
  return key === 'channel' ? 'channel' : key === 'landing' ? '' : 'uploader';
}

/** Walks arbitrary JSON looking for video thumb objects (have pageURL + thumbURL/imageURL). */
export function extractXHamster(root) {
  const seen = new Set();
  const out = [];
  const visit = (node, depth) => {
    if (!node || depth > 14) return;
    if (Array.isArray(node)) { for (const v of node) visit(v, depth + 1); return; }
    if (typeof node !== 'object') return;

    const page = typeof node.pageURL === 'string' && node.pageURL.includes('/videos/') ? absUrl(node.pageURL) : null;
    const thumb = absUrl(node.thumbURL || node.imageURL);
    if (page && thumb) {
      if (seen.has(page)) return;
      seen.add(page);
      const id = node.id != null ? String(node.id) : page.split('/').pop();
      let creator = null;
      let role = '';
      for (const key of ['landing', 'uploader', 'author', 'user', 'channel']) {
        const n = node[key]?.name;
        if (typeof n === 'string' && n.trim()) { creator = n.trim(); role = xhRole(key, node[key]); break; }
      }
      if (!creator && (node.uploaderName || node.channelName)) {
        creator = node.uploaderName || node.channelName;
        role = node.uploaderName ? 'uploader' : 'channel';
      }
      const ratingRaw = node.rating && typeof node.rating === 'object' ? num(node.rating.value) : null;
      out.push({
        id: `xhamster:${id}`,
        src: 'xhamster',
        title: decodeEntities(node.title || 'Sans titre'),
        dur: typeof node.duration === 'number' ? node.duration : clockToSec(node.duration),
        thumb,
        views: typeof node.views === 'number' ? node.views : compactNumber(node.views),
        rating: ratingRaw == null ? null : Math.round(ratingRaw <= 1 ? ratingRaw * 100 : ratingRaw),
        likes: null,
        url: page,
        type: 'video',
        media: null,
        embed: /^\d+$/.test(id) ? `https://xhamster.com/xembed.php?video=${id}` : null,
        h: node.isUHD ? 2160 : (node.isHD ? 720 : null),
        date: typeof node.created === 'number' ? node.created : null,
        tags: [],
        by: creator ? [decodeEntities(creator)] : [],
        ...(creator && role ? { byRole: role } : {})
      });
      return;
    }
    for (const v of Object.values(node)) visit(v, depth + 1);
  };
  visit(root, 0);
  return out;
}
