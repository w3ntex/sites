// Who is in a post, and where its full video is (2.8.3).
// - credits(): the names the sites themselves credit, with their role: RedTube's performers, the
//   performer / channel / account an xHamster or xVideos video links to, the RedGIFs creator, the
//   Danbooru artist. Nothing is guessed from the picture.
// - fullVideoQuery(): words to find the long version on the video sites: the credited names first,
//   then the telling words of the title, then the tags.
// - lensUrl(): Google Lens with the post's picture (a reverse image search, done by Google).
// SearchX itself never analyses faces and never tries to recognise anyone.

import { usefulTags, GENERIC } from './related.js';
import { isBlockedText } from './shared/safety.js';

/** What `by` means on each site, when the result itself does not say (byRole). */
const SOURCE_ROLE = {
  redtube: 'star', redgifs: 'creator', danbooru: 'artist', rule34: 'uploader', yandere: 'uploader',
  x: 'account', reddit: 'poster', hstream: 'series'
};

/** Words shown before the names (none for X accounts and Reddit posters: the name says it). */
export const ROLE_LABEL = {
  star: 'Avec', channel: 'Chaîne', creator: 'Créateur', uploader: 'Mis en ligne par', artist: 'Artiste',
  series: 'Série', account: '', poster: '', by: 'Par'
};

export const ROLE_ICON = {
  star: 'star', channel: 'film', creator: 'user', uploader: 'upload', artist: 'edit', series: 'stack', account: 'at', poster: 'user', by: 'user'
};

/** The credited names of a result, each with its role: [{ name, role }], 4 at most. */
export function credits(item) {
  if (!item) return [];
  const role = item.byRole || SOURCE_ROLE[item.src] || 'by';
  const out = [];
  const seen = new Set();
  for (const raw of item.by || []) {
    const name = String(raw ?? '').trim();
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    out.push({ name, role });
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * The search a credited name opens ("Plus avec …"), or null when the name only means something on
 * its own site (an uploader, an X account, a Reddit poster: those filter the results instead).
 * { q, tab, label }: q searched on every site, tab shown first.
 */
export function creditSearch(c, item) {
  if (!c?.name) return null;
  if (c.role === 'creator' && item?.src === 'redgifs') return { q: `@${c.name}`, tab: 'redgifs', label: `Tout de ${c.name}` };
  if (c.role === 'artist') return { q: c.name.replace(/ /g, '_'), tab: item?.src || null, label: `Plus de ${c.name}` };
  if (c.role === 'star') return { q: c.name, tab: null, label: `Plus avec ${c.name}` };
  if (c.role === 'channel' || c.role === 'creator') return { q: c.name, tab: null, label: `Plus de ${c.name}` };
  return null;
}

// ---- "Trouver la vidéo complète" ----------------------------------------------------------------

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'with', 'in', 'on', 'at', 'to', 'for', 'by', 'from', 'into', 'onto', 'over', 'under', 'about',
  'after', 'before', 'while', 'during', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'do', 'does', 'did', 'done', 'doing',
  'have', 'has', 'had', 'having', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must', 'shall', 'this', 'that', 'these',
  'those', 'there', 'here', 'what', 'when', 'where', 'why', 'how', 'who', 'whom', 'which', 'you', 'your', 'yours', 'she', 'her', 'hers',
  'him', 'his', 'they', 'them', 'their', 'our', 'ours', 'its', 'it', 'me', 'my', 'mine', 'we', 'us', 'not', 'no', 'yes', 'so', 'if',
  'then', 'than', 'too', 'very', 'just', 'only', 'also', 'still', 'again', 'ever', 'never', 'always', 'all', 'any', 'some', 'every',
  'each', 'much', 'many', 'more', 'most', 'up', 'out', 'off', 'down', 'one', 'two', 'get', 'gets', 'got', 'getting', 'let', 'lets',
  "let's", "i'm", "it's", "don't", "can't", "won't", 'dont', 'cant', 'wont', 'im', 'ur', 'u',
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'et', 'ou', 'avec', 'pour', 'par', 'dans', 'sur', 'sous', 'en', 'au', 'aux',
  'ce', 'cette', 'ces', 'son', 'sa', 'ses', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'qui', 'que', 'quoi', 'elle', 'il', 'elles', 'ils',
  'est', 'sont', 'pas', 'plus', 'tres', 'très', 'tout', 'toute', 'tous'
]);

/** Words that say nothing about which video it is (links, calls to action, quality, porn in general). */
const NOISE = new Set([
  'full', 'video', 'videos', 'vid', 'vids', 'movie', 'film', 'link', 'links', 'bio', 'comment', 'comments', 'dm', 'dms', 'onlyfans',
  'fansly', 'manyvids', 'subscribe', 'subscribed', 'follow', 'follows', 'free', 'watch', 'watching', 'check', 'now', 'new', 'today',
  'part', 'scene', 'preview', 'trailer', 'teaser', 'clip', 'clips', 'leak', 'leaked', 'leaks', 'premium', 'exclusive', 'upload',
  'uploaded', 'enjoy', 'please', 'like', 'likes', 'want', 'wants', 'love', 'loves', 'loved', 'make', 'makes', 'made', 'see', 'look',
  'looking', 'first', 'last', 'best', 'good', 'great', 'nice', 'perfect', 'little', 'really', 'way', 'time', 'day', 'night', 'lol',
  'omg', 'wow', 'fuck', 'fucks', 'fucked', 'fucking', 'sex', 'porn', 'porno', 'xxx', 'hot', 'hottest', 'sexy', 'horny', 'hard',
  'hardcore', 'nsfw', 'reddit', 'redgifs', 'twitter', 'tiktok', 'snapchat', 'instagram', 'patreon', 'sauce', 'source', 'name', 'who',
  'anyone', 'know', 'vidéo', 'complète', 'complete', 'version', 'longer', 'long',
  // site names
  'xvideos', 'xhamster', 'redtube', 'eporner', 'pornhub', 'xnxx', 'youporn', 'spankbang', 'hstream', 'rule34', 'r34video', 'danbooru'
]);

function cleanTitle(item) {
  let t = String(item?.title || '');
  if (item?.src === 'reddit') t = t.replace(/^r\/[\w-]+\s*·\s*/, '');
  return t
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/(^|[\s(])@[\w.]+/g, ' ')
    // #RileyReid → "Riley Reid"
    .replace(/#([\p{L}\p{N}_]+)/gu, (_, tag) => ` ${tag.replace(/_/g, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')} `)
    // [OC] (f) [M4F] (4K) {HD}
    .replace(/[[({][^\])}]{0,8}[\])}]/g, ' ');
}

/** The telling words of a title, in order: no links, accounts, emojis, numbers or generic words. */
export function titleWords(item) {
  const out = [];
  const words = cleanTitle(item).toLowerCase().replace(/[^\p{L}\p{N}'’\s-]+/gu, ' ').replace(/’/g, "'").split(/[\s-]+/);
  for (const raw of words) {
    const w = raw.replace(/^'+|'+$/g, '');
    if (w.length < 3 || /^\d+$/.test(w) || /^\d+(p|k|fps)$/.test(w)) continue;
    if (STOP.has(w) || NOISE.has(w) || GENERIC.has(w) || out.includes(w) || isBlockedText(w, true)) continue;
    out.push(w);
  }
  return out;
}

/** Danbooru characters (its title lists them) that are tags of the post too. */
function characters(item) {
  if (item?.src !== 'danbooru') return [];
  const tags = new Set(usefulTags(item, 40));
  return String(item.title || '').split(',').map(c => c.trim().toLowerCase()).filter(c => c && tags.has(c.replace(/_/g, ' ')));
}

/**
 * Words to find the long version of a clip on the video sites, or null when the post says too little
 * (then Google Lens is the way). Images and Hstream episodes (already complete) have none.
 */
export function fullVideoQuery(item) {
  if (!item || item.src === 'hstream' || (item.type !== 'video' && item.type !== 'gif')) return null;
  const cs = credits(item);
  const stars = cs.filter(c => c.role === 'star').map(c => c.name).slice(0, 2);
  const channel = cs.find(c => c.role === 'channel')?.name || '';
  const named = new Set([...stars, channel].join(' ').toLowerCase().split(/\s+/).filter(Boolean));
  const words = titleWords(item).filter(w => !named.has(w));
  let parts;
  if (stars.length) parts = [...stars, ...words.slice(0, 2)];
  else if (item.works?.length) parts = [item.works[0], ...characters(item).slice(0, 1)];
  else if (channel) parts = [channel, ...words.slice(0, 3)];
  else if (words.length >= 2) parts = words.slice(0, 4);
  else parts = [...words, ...usefulTags(item, 8).filter(t => !named.has(t) && !words.includes(t))].slice(0, 3);
  const q = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (!q || isBlockedText(q, true)) return null;
  return q.length > 80 ? q.slice(0, 80).replace(/\s+\S*$/, '') : q;
}

// ---- Google Lens --------------------------------------------------------------------------------

const VIDEO_FILE = /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i;

/** The post's picture Google can download: the image itself, or a video's poster. */
export function lensImage(item) {
  if (!item) return null;
  const list = item.type === 'image' ? [item.media, item.full, item.thumb, item.thumb2] : [item.thumb, item.thumb2];
  return list.find(u => typeof u === 'string' && /^https:\/\/[^/]+\.[^/]+\//i.test(u) && !VIDEO_FILE.test(u)) || null;
}

/** Google Lens on that picture (opened in the browser), or null without a public picture. */
export function lensUrl(item) {
  const img = lensImage(item);
  return img ? `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(img)}` : null;
}
