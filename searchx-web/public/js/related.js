// "Plus comme ça" (2.8): searches the most telling tags of a result on the same site, and the tags shown
// in the viewer (a tap searches one). Generic and technical tags say nothing about the content: skipped.

export const GENERIC = new Set([
  'hentai', 'porn', 'porno', 'nsfw', 'sex', 'sexy', 'hot', 'cute', 'beautiful', 'amazing', 'best', 'nude', 'naked', 'adult', 'xxx',
  'hd', '4k', 'fhd', 'uhd', '1080p', '720p', '60fps', '48fps', 'video', 'videos', 'gif', 'gifs', 'webm', 'mp4', 'animated', 'animation',
  'sound', 'audio', 'has audio', 'loop', 'clip', 'clips', 'short', 'sample', 'compilation', 'image', 'images', 'photo', 'pic',
  'tagme', 'highres', 'absurdres', 'lowres', 'incredibly absurdres', 'artist request', 'character request', 'copyright request',
  'commentary', 'commentary request', 'translated', 'translation request', 'english text', 'english commentary', 'text', 'watermark',
  'web address', 'signature', 'artist name', 'patreon username', 'patreon logo', 'twitter username', 'dated', 'jpeg artifacts',
  'female', 'male', 'girl', 'boy', 'woman', 'man', 'women', 'men', 'girls', '1girl', '1boy', 'solo', 'solo focus', 'duo',
  'looking at viewer', 'blush', 'smile', 'open mouth', 'closed mouth', 'simple background', 'white background', 'tongue',
  'uncensored', 'censored', 'mosaic censoring', 'rating explicit', 'explicit', 'sample tag', 'sample art', 'verified', 'oc', 'original'
]);

function plain(tag) {
  return String(tag || '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ').toLowerCase();
}

/** Tags worth showing and searching, in the site's order: no meta, generic or rating tags. */
export function usefulTags(item, max = 12) {
  // Hstream's "tags" are quality labels (4K, FHD 48fps): nothing to search there.
  if (item?.src === 'hstream') return [];
  const out = [];
  const seen = new Set();
  for (const t of item?.tags || []) {
    const p = plain(t);
    if (!p || p.length < 2 || p.length > 40 || p.includes(':') || /^\d+$/.test(p) || GENERIC.has(p) || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Words for "Plus comme ça": the character first on Danbooru (its title is the characters),
 * otherwise the two most specific tags (several words before one), else the title words.
 * null when there is nothing to search (X posts: their account is the way to more).
 */
export function relatedQuery(item) {
  if (!item || item.src === 'x' || item.src === 'hstream') return null;
  const tags = usefulTags(item, 30);
  if (item.src === 'danbooru') {
    const chars = String(item.title || '').split(',').map(plain).filter(c => c && tags.includes(c));
    if (chars.length) {
      const other = tags.filter(t => !chars.includes(t)).sort((a, b) => b.split(' ').length - a.split(' ').length)[0];
      return [chars[0], other].filter(Boolean).slice(0, 2).join(', ').replace(/ /g, '_').replace(/,_/g, ', ');
    }
  }
  if (tags.length) {
    // Booru tags come in alphabetical order: prefer the specific ones (several words) there.
    const ordered = ['rule34', 'danbooru', 'yandere'].includes(item.src)
      ? tags.slice().sort((a, b) => b.split(' ').length - a.split(' ').length)
      : tags;
    const two = ordered.slice(0, 2);
    // Booru sites take a comma list as exact tags.
    return ['rule34', 'danbooru', 'yandere'].includes(item.src) ? two.map(t => t.replace(/ /g, '_')).join(', ') : two.join(' ');
  }
  const words = String(item.title || '').toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/)
    .filter(w => w.length > 3 && !GENERIC.has(w) && !/^\d+$/.test(w));
  return words.length ? words.slice(0, 3).join(' ') : null;
}
