// Subscriptions (2.8). X accounts have been followed since 2.5 (state.xFollows); RedGIFs creators,
// Rule34 / Danbooru tags (an artist is a tag there) and Hstream series join them (state.follows).
// Each one belongs to the mode it was followed in. The feed shows their latest posts one site at a
// time, like any search, and marks what is new since the last visit.

import { state, notify, persist } from './state.js';
import { modeOf, modeSources } from './config.js';

/** What can be followed on each site (X is handled with its own list). */
export const FOLLOWABLE = { redgifs: 'creator', rule34: 'tag', danbooru: 'tag', hstream: 'series' };
export const FOLLOW_LABEL = { x: 'Comptes X', redgifs: 'Créateurs RedGIFs', rule34: 'Tags Rule34', danbooru: 'Artistes Danbooru', hstream: 'Séries Hstream' };

const SEEN_MAX = 300;

/** Stored form of a followed name: "@Name" → "Name", "Big Breasts" → "big_breasts" (tags). */
export function normKey(src, key) {
  const k = String(key || '').trim();
  if (src === 'x' || src === 'redgifs') return k.replace(/^@/, '');
  if (src === 'rule34' || src === 'danbooru') return k.toLowerCase().replace(/,+$/, '').trim().replace(/\s+/g, '_');
  return k.replace(/\s+/g, ' ');
}

export function followKey(src, key) {
  return `${src}:${normKey(src, key).toLowerCase()}`;
}

/** Shown name of a follow. */
export function followName(f) {
  if (f.src === 'x' || f.src === 'redgifs') return f.name && f.name !== f.key ? f.name : `@${f.key}`;
  if (f.src === 'rule34' || f.src === 'danbooru') return f.name || f.key.replace(/_/g, ' ');
  return f.name || f.key;
}

/** Every follow of a mode, X accounts included (porn mode), newest first. */
export function followsOf(mode = modeOf(state.settings)) {
  const x = mode === 'porn' ? state.xFollows.map(f => ({ src: 'x', key: f.user, name: f.name || f.user, thumb: f.avatar || '', mode: 'porn' })) : [];
  return [...x, ...state.follows.filter(f => (f.mode || 'porn') === mode)];
}

/** Sites with at least one follow in this mode, in the mode's tab order. */
export function feedSources(mode = modeOf(state.settings)) {
  const have = new Set(followsOf(mode).map(f => f.src));
  return modeSources(mode).filter(s => have.has(s));
}

export function isFollowed(src, key) {
  const fk = followKey(src, key);
  if (src === 'x') return state.xFollows.some(f => followKey('x', f.user) === fk);
  return state.follows.some(f => followKey(f.src, f.key) === fk);
}

/** Follows or stops following a RedGIFs creator, a tag or a series. Returns the new state. */
export function toggleFollowOf(src, key, { name = '', thumb = '', mode = modeOf(state.settings) } = {}) {
  const k = normKey(src, key);
  if (!k || !FOLLOWABLE[src]) return false;
  const fk = followKey(src, k);
  if (isFollowed(src, k)) {
    state.follows = state.follows.filter(f => followKey(f.src, f.key) !== fk);
  } else {
    state.follows = [{ src, key: k, name: String(name || '').slice(0, 80), thumb: thumb || '', mode, at: Date.now() }, ...state.follows].slice(0, 200);
  }
  persist('follows');
  notify();
  return isFollowed(src, k);
}

/** Keeps the picture / name of a follow fresh when its posts are loaded. */
export function touchFollow(src, key, { name, thumb } = {}) {
  const fk = followKey(src, key);
  const f = state.follows.find(x => followKey(x.src, x.key) === fk);
  if (!f || ((!thumb || f.thumb === thumb) && (!name || f.name === name))) return;
  if (thumb) f.thumb = thumb;
  if (name) f.name = name;
  persist('follows');
}

/** What is searched to get a follow's latest posts (commas: exact booru tags). */
export function followQuery(src, key) {
  const k = normKey(src, key);
  if (src === 'x' || src === 'redgifs') return `@${k}`;
  if (src === 'rule34' || src === 'danbooru') return `${k},`;
  return k;
}

// ---- what is new ----------------------------------------------------------------------------------

/** Posts of a follow that were not there at the last visit (none the first time). */
export function countNew(fk, items) {
  const prev = state.feedSeen[fk];
  if (!prev) return 0;
  const seen = new Set(prev.ids);
  return items.filter(it => !seen.has(it.id)).length;
}

/** Marks the new posts (it.isNew) and remembers everything shown, for the next visit. */
export function markSeen(fk, items) {
  const prev = state.feedSeen[fk];
  const seen = new Set(prev?.ids || []);
  if (prev) for (const it of items) if (!seen.has(it.id)) it.isNew = true;
  const ids = [...new Set([...items.map(it => it.id), ...(prev?.ids || [])])].slice(0, SEEN_MAX);
  state.feedSeen = { ...state.feedSeen, [fk]: { ids, at: Date.now() } };
}

export function saveSeen() {
  persist('feedSeen');
}

/** Order of the feed: X's own order (newest post id first), otherwise newest first. */
export function feedOrder(src) {
  if (src === 'x') {
    return (a, b) => {
      const x = String(a.tweet || ''), y = String(b.tweet || '');
      if (x !== y) return x.length !== y.length ? y.length - x.length : (y > x ? 1 : -1);
      return (Number(String(a.id).split(':')[2]) || 0) - (Number(String(b.id).split(':')[2]) || 0);
    };
  }
  return (a, b) => (b.isNew === true) - (a.isNew === true) || (b.date ?? 0) - (a.date ?? 0);
}

/** Merges the posts of several follows of one site: no duplicates, the site's newest first. */
export function mergeFeed(src, items) {
  const seen = new Set();
  const out = [];
  for (const it of items) if (it?.id && !seen.has(it.id)) { seen.add(it.id); out.push(it); }
  return out.sort(feedOrder(src));
}

/** Everything followed, in both modes (sent to the server for notifications). */
export function allFollows() {
  return [
    ...state.xFollows.map(f => ({ src: 'x', key: f.user, mode: 'porn' })),
    ...state.follows.map(f => ({ src: f.src, key: f.key, mode: f.mode || 'porn' }))
  ];
}
