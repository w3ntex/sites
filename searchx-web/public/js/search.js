// Search engine: asks every enabled source of the current mode at once, and shows ONE site at a
// time (tabs), in that site's own order — results are never mixed. Changing sort, duration or
// quality re-ranks what is already loaded (no reload); changing the media type searches again.
// 2.8: "-word" exclusions, hidden creators / results, "Masquer les déjà vus", the subscriptions feed
// (one tab per site too) and the session kept across iOS closing the app.

import { state, notify, emptySearch, toast, persist } from './state.js';
import { SOURCES, SOURCE_ORDER, modeOf, modeSources } from './config.js';
import { searchSource, REFUSED_MESSAGE, RELAY_TIMEOUT_MS } from './api.js';
import { isQueryAllowed } from './shared/safety.js';
import { save } from './lib/storage.js';
import { fitsMode, translateQuery, keywords, matchesKeywords, KEYWORD_FILTERED, isHentaiQuery, forMode } from './modes.js';
import { splitExclusions, exclusionWords, isExcluded, maskTester, seenIds, creatorKey, setContentRefresh } from './content.js';
import { followsOf, feedSources, followKey, followQuery, markSeen, saveSeen, countNew, mergeFeed, touchFollow, isFollowed } from './follows.js';
import { sameSeries } from './series.js';
import { fullVideoQuery, lensUrl } from './find.js';

export { creatorKey };

const SOURCE_TIMEOUT_MS = 35000;
let generation = 0;
const controllers = new Set();

/** Enabled sources of the current mode (in tab order) that can return the chosen media type. */
export function activeSources(f = state.filters) {
  return modeSources(modeOf(state.settings))
    .filter(s => f.sources.includes(s) && (f.media === 'all' || SOURCES[s].types.includes(f.media)));
}

/**
 * The tabs on screen: the enabled sites, or the search's own sites (the sites with subscriptions in
 * the feed, the video sites of "Trouver la vidéo complète").
 */
export function tabSources() {
  const S = state.search;
  return S.sources || (S.feed ? [] : activeSources());
}

function abortAll() {
  for (const c of controllers) c.abort('cancel');
  controllers.clear();
}

const mode = () => modeOf(state.settings);

/** Recent searches of the current mode (each mode keeps its own). */
export function recentList() {
  return state.recents?.[mode()] || [];
}

function rememberRecent(q) {
  const list = recentList().filter(r => r.toLowerCase() !== q.toLowerCase());
  list.unshift(q);
  state.recents = { ...state.recents, [mode()]: list.slice(0, 30) };
  persist('recents');
}

/** all: both modes (Réglages); otherwise only the current mode's list. */
export function clearRecent({ all = false } = {}) {
  state.recents = all ? { porn: [], hentai: [] } : { ...state.recents, [mode()]: [] };
  persist('recents');
  notify();
}

function allowed(q) {
  return isQueryAllowed(q, { drawn: state.settings.mode === 'hentai' });
}

/** "@name": an X account (15 characters at most) — RedGIFs names may be longer and have dots. */
const X_ACCOUNT = /^@\w{1,15}$/;
const AT_NAME = /^@[\w.-]{1,40}$/;

/** @param opts.tab open this site's tab (e.g. "x" for an @account) */
export function runSearch(raw, { tab = null } = {}) {
  const q = String(raw || '').trim();
  if (!q) return;
  if (!allowed(q)) { start(q); return; } // shows the refusal, not remembered
  const { text } = splitExclusions(q);
  if (!text) { toast('Ajoute au moins un mot à chercher (« -mot » exclut un mot).'); return; }
  if (!activeSources().length) {
    toast('Aucune source activée pour ce type de média.');
    return;
  }
  // Porn mode never shows hentai: "hentai", "anime"… are offered in hentai mode instead.
  if (mode() === 'porn' && isHentaiQuery(text)) {
    abortAll();
    generation++;
    state.search = { ...emptySearch(), query: q, text, redirect: 'hentai' };
    notify();
    return;
  }
  rememberRecent(q);
  start(q, { tab: tab || atTab(text) });
}

/**
 * "@name" typed: a followed RedGIFs creator opens RedGIFs. With the RedGIFs relay (real results, an
 * unknown creator is an error), no tab is forced: the first site where the account exists is shown
 * (RedGIFs, then X). Without it, X as before (RedGIFs could only show its own page).
 */
export function atTab(text) {
  if (!AT_NAME.test(text)) return null;
  const on = activeSources();
  if (on.includes('redgifs') && isFollowed('redgifs', text) && !isFollowing(text)) return 'redgifs';
  if (X_ACCOUNT.test(text) && on.includes('x') && !(state.settings.rgRelay && on.includes('redgifs'))) return 'x';
  return null;
}

/** Home: back to the welcome page (searches in progress stopped, results forgotten), at the top. */
export function goHome() {
  abortAll();
  generation++;
  state.search = emptySearch();
  state.tab = 'search';
  notify();
  requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

/**
 * sources: search these sites instead of the enabled ones (the user's choices are left as they are).
 * find: what the search is for ("Trouver la vidéo complète": { kind: 'full', title, thumb, src }).
 */
function start(q, { fresh = false, tab = null, keepTab = false, sources: only = null, find = null } = {}) {
  abortAll();
  const g = ++generation;
  const previousTab = state.search.tab;
  if (!allowed(q)) {
    // Kept in the field so the user sees what was refused; nothing is sent anywhere.
    state.search = { ...emptySearch(), query: q, notice: REFUSED_MESSAGE };
    notify();
    return;
  }
  const { text, minus } = splitExclusions(q);
  const S = emptySearch();
  S.query = q;
  S.text = text;
  S.mode = mode();
  // Sites tag in English: common French words are searched in English.
  S.sent = forMode(translateQuery(text), S.mode);
  S.minus = minus;
  S.words = AT_NAME.test(text) ? [] : keywords(S.sent);
  S.seen = seenIds();
  S.loading = true;
  const sources = only ? only.filter(src => modeSources(S.mode).includes(src)) : activeSources();
  if (only) { S.sources = sources; S.find = find; }
  for (const src of sources) S.per[src] = newPer();
  if (tab && sources.includes(tab)) { S.tab = tab; S.tabChosen = true; }
  else if (keepTab && sources.includes(previousTab)) { S.tab = previousTab; S.tabChosen = true; }
  else S.tab = sources[0] || null;
  state.search = S;
  notify();
  window.scrollTo({ top: 0 });
  Promise.all(sources.map(src => fetchOne(g, src, 1, fresh))).then(() => {
    if (g !== generation) return;
    S.loading = false;
    notify();
  });
}

function newPer() {
  return { state: 'loading', items: [], page: 0, more: true, cursor: null, error: null, debug: '', phone: '', tags: null, via: null, profile: null };
}

/** Words the sites that understand exclusions get with the search (Rule34 tags, X search). */
function sentExclusions(S) {
  return exclusionWords([...S.minus, ...state.blocked.words]).slice(0, 12);
}

async function fetchOne(g, src, page, fresh = false) {
  const S = state.search;
  const per = S.per[src];
  if (!per) return;
  const ctrl = new AbortController();
  controllers.add(ctrl);
  // RedGIFs through the relay may take long for broad words: longer than the relay waits.
  const limit = src === 'redgifs' ? RELAY_TIMEOUT_MS + 5000 : SOURCE_TIMEOUT_MS;
  const timer = setTimeout(() => ctrl.abort('timeout'), limit);
  per.state = 'loading';
  notify();
  try {
    const f = state.filters;
    const res = await searchSource(src, {
      q: S.sent || S.query, page, sort: f.sort, media: f.media, dur: f.dur, hd: f.hd,
      cursor: page > 1 ? per.cursor : '', fresh, not: sentExclusions(S)
    }, ctrl.signal);
    if (g !== generation || state.search !== S) return;
    const known = new Set(per.items.map(i => i.id));
    const fresh_ = (res.items || []).filter(i => i && i.id && !known.has(i.id));
    // Never mix the modes, and keep only what really matches the words where a site's search is loose.
    const strictWords = KEYWORD_FILTERED.has(src) ? S.words : [];
    const added = fresh_.filter(it => fitsMode(it, S.mode) && matchesKeywords(it, strictWords));
    for (const it of added) it.mode = S.mode;
    per.hidden = (per.hidden || 0) + (fresh_.length - added.length);
    per.items = per.items.concat(added);
    per.page = page;
    per.more = Boolean(res.more) && fresh_.length > 0;
    per.cursor = res.cursor || null;
    per.tags = res.tags || per.tags;
    per.profile = res.profile || per.profile;
    per.via = res.via || per.via;
    per.embed = Boolean(res.embed);
    per.relayError = res.relayError || '';
    per.state = 'done';
    per.error = null;
  } catch (e) {
    if (g !== generation || state.search !== S) return;
    const timedOut = ctrl.signal.aborted && ctrl.signal.reason === 'timeout';
    if (ctrl.signal.aborted && !timedOut) return; // cancelled by a newer search
    const msg = timedOut ? `${SOURCES[src].name} n'a pas répondu en ${Math.round(limit / 1000)} secondes.` : (e?.message || 'Erreur inconnue.');
    per.more = false;
    if (page === 1) { per.state = 'error'; per.error = msg; per.kind = e?.kind || ''; per.debug = e?.debug || ''; per.phone = e?.phone || ''; per.hint = e?.relayHint ? 'relay' : ''; }
    else per.state = 'done';
  } finally {
    clearTimeout(timer);
    controllers.delete(ctrl);
  }
  autoTab();
  recompute();
  notify();
  // Few results left after the checks: fetch the next page right away (twice at most).
  if (per.state === 'done' && per.more && per.items.length < 40 && page < 3 && g === generation && state.search === S) {
    fetchOne(g, src, page + 1);
  }
}

/**
 * Until the user picks a tab, show the first site (in tab order) that has results, without
 * jumping away from one that is still loading before it.
 */
function autoTab() {
  const S = state.search;
  if (S.tabChosen) return;
  // For "@name", a site's own page (RedGIFs without relay) does not say the account exists there.
  const at = AT_NAME.test(S.text || '');
  const has = p => p.items.length > 0 || (p.embed && !at);
  const per = S.per[S.tab];
  if (per && (per.state === 'loading' || has(per))) return;
  for (const src of tabSources()) {
    const p = S.per[src];
    if (!p) continue;
    if (p.state === 'loading') return; // wait: an earlier tab may still answer
    if (has(p)) { S.tab = src; return; }
  }
  // Nowhere with results: the site's own page if there is one.
  const page = tabSources().find(src => S.per[src]?.embed);
  if (page) S.tab = page;
}

export function setTab(src) {
  const S = state.search;
  if (!S.per[src]) return;
  S.tab = src;
  S.tabChosen = true;
  S.selectedCreators = [];
  recompute();
  notify();
  window.scrollTo({ top: 0 });
}

export function canLoadMore() {
  const S = state.search;
  const per = S.per[S.tab];
  if ((!S.query && !S.feed) || S.loadingMore || !per) return false;
  return per.state === 'done' && per.more;
}

/**
 * Next page of the site shown. Infinite scroll (auto) stops by itself when the last two pages brought
 * almost nothing on screen — strict filters such as "Vidéos" on an image site would otherwise fetch
 * page after page without end. The "Charger plus" button still works, and a good page resumes it.
 */
export function loadMore({ auto = false } = {}) {
  if (!canLoadMore()) return;
  const S = state.search;
  const src = S.tab;
  const per = S.per[src];
  if (auto && per.autoStop) return;
  const g = generation;
  const before = S.results.length;
  S.loadingMore = true;
  notify();
  fetchOne(g, src, (per.page || 1) + 1).then(() => {
    if (g !== generation) return;
    S.loadingMore = false;
    const gained = S.tab === src ? S.results.length - before : 0;
    per.lean = gained < 6 ? (per.lean || 0) + 1 : 0;
    per.autoStop = per.lean >= 2;
    notify();
  });
}

/** Runs the current search again (e.g. after switching mode). */
export function rerunSearch() {
  if (state.search.feed) { runFeed(); return; }
  if (state.search.query) runSearch(state.search.query);
}

export async function refresh() {
  const S = state.search;
  if (!S.query && !S.feed) return;
  if (S.feed) runFeed({ tab: S.tab, fresh: true });
  else {
    const creators = S.selectedCreators;
    start(S.query, { fresh: true, keepTab: true, sources: S.sources, find: S.find });
    state.search.selectedCreators = creators;
  }
  await new Promise(resolve => {
    const check = () => (!state.search.loading ? resolve() : setTimeout(check, 200));
    check();
  });
}

export function retrySource(src) {
  const S = state.search;
  if (S.feed) { runFeed({ tab: src, fresh: true }); return; }
  if (!S.query || !S.per[src]) return;
  S.per[src] = newPer();
  notify();
  fetchOne(generation, src, 1, true);
}

export function setFilters(patch) {
  const old = state.filters;
  const next = { ...old, ...patch };
  state.filters = next;
  save('filters', next);
  const S = state.search;
  if ((!S.query && !S.feed) || S.notice) { notify(); return; }
  // The feed loads everything of each follow: the filters only change what is shown.
  if (S.feed) { recompute(); notify(); return; }

  // A different media type changes what every source must be asked → new search.
  if (old.media !== next.media) { start(S.query, { keepTab: true, sources: S.sources, find: S.find }); return; }
  for (const p of Object.values(S.per)) { p.lean = 0; p.autoStop = false; }

  // A search on its own sites (vidéo complète) keeps them; the others follow the enabled sites.
  const after = S.sources || activeSources(next);
  for (const src of after) {
    if (!S.per[src]) {
      S.per[src] = newPer();
      fetchOne(generation, src, 1);
    }
  }
  if (!after.includes(S.tab)) { S.tab = after[0] || null; S.tabChosen = false; }
  recompute();
  notify();
}

/** Turns off the given sources (e.g. the ones that failed the test). */
export function disableSources(list) {
  const off = new Set(list);
  setFilters({ sources: state.filters.sources.filter(s => !off.has(s)) });
  state.defaultFilters.sources = state.defaultFilters.sources.filter(s => !off.has(s));
  save('defaultFilters', state.defaultFilters);
}

/** Turns a source on or off, now and by default. */
export function enableSource(src, on) {
  const sources = on ? [...new Set([...state.filters.sources, src])] : state.filters.sources.filter(s => s !== src);
  setFilters({ sources: SOURCE_ORDER.filter(s => sources.includes(s)) });
  const d = state.defaultFilters;
  d.sources = on ? [...new Set([...d.sources, src])] : d.sources.filter(s => s !== src);
  save('defaultFilters', d);
}

export function activeFilterCount(f = state.filters) {
  const d = state.defaultFilters;
  let n = 0;
  if (f.dur !== 'any') n++;
  if (f.hd !== 'any') n++;
  if (f.sort !== d.sort) n++;
  return n;
}

export function resetFilters() {
  setFilters({ ...state.defaultFilters, sources: state.defaultFilters.sources.slice() });
}

// ---- creators -----------------------------------------------------------------------------------

export function toggleCreator(key) {
  const S = state.search;
  S.selectedCreators = S.selectedCreators.includes(key) ? S.selectedCreators.filter(k => k !== key) : [...S.selectedCreators, key];
  recompute();
  notify();
}

export function showOnlyCreator(name) {
  state.search.selectedCreators = [creatorKey(name)];
  recompute();
  notify();
}

export function clearCreators() {
  state.search.selectedCreators = [];
  recompute();
  notify();
}

// ---- ranking (within one site) ------------------------------------------------------------------

function matchesLocal(it, f) {
  if (f.media !== 'all' && it.type !== f.media) return false;
  // X gives neither durations nor resolutions: only the media type applies there.
  if (it.src === 'x') return true;
  if (f.dur !== 'any' && (f.media === 'all' || f.media === 'video')) {
    if (it.type !== 'video' || it.dur == null) return false;
    const d = it.dur;
    if (f.dur === 'short' && !(d < 600)) return false;
    if (f.dur === 'medium' && !(d >= 600 && d <= 1800)) return false;
    if (f.dur === 'long' && !(d > 1800)) return false;
  }
  if (f.hd === 'hd' && !((it.h || 0) >= 720)) return false;
  if (f.hd === 'uhd' && !((it.h || 0) >= 2160)) return false;
  return true;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'with', 'in', 'on', 'de', 'la', 'le', 'les', 'et', 'du', 'des']);
const TAGGED = new Set(['rule34', 'danbooru', 'yandere']);

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[_-]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function makeScorer(query) {
  const phrase = norm(query);
  const words = phrase.split(' ').filter(w => w.length > 1 && !STOP.has(w));
  return it => {
    if (!words.length) return 0;
    if (TAGGED.has(it.src)) {
      // Fetched by exact tag: every post matches; score evenly to keep the site's own order.
      const tags = ` ${norm((it.tags || []).join(' '))} `;
      let s = words.length > 1 && tags.includes(` ${phrase}`) ? 4 : 0;
      for (const w of words) if (tags.includes(` ${w}`)) s += 2;
      return s;
    }
    const title = ` ${norm(it.title)} `;
    const meta = ` ${norm([...(it.tags || []), ...(it.by || [])].join(' '))} `;
    let s = 0;
    if (words.length > 1 && title.includes(` ${phrase} `)) s += 4;
    else if (words.length > 1 && meta.includes(` ${phrase} `)) s += 2;
    for (const w of words) {
      if (title.includes(` ${w} `) || title.includes(` ${w}s `)) s += 2;
      else if (meta.includes(` ${w} `) || meta.includes(` ${w}s `)) s += 1;
      else if (title.includes(w)) s += 1;
    }
    return s;
  };
}

function stableSort(list, key) {
  return list.map((it, i) => [it, i, key(it)]).sort((a, b) => (b[2] - a[2]) || (a[1] - b[1])).map(x => x[0]);
}

/**
 * X's own order, newest post first (account timeline, or the search's "Récent" tab): post ids grow
 * with time, so this holds even when pages come from different mirrors or caches. The photos of one
 * post stay in their order.
 */
export function xOrder(a, b) {
  const x = String(a.tweet || ''), y = String(b.tweet || '');
  if (x !== y) return x.length !== y.length ? y.length - x.length : (y > x ? 1 : -1);
  return (Number(String(a.id).split(':')[2]) || 0) - (Number(String(b.id).split(':')[2]) || 0);
}

/** Order shown. X keeps X's own order whatever the sort chosen for the other sites. */
export function rank(list, sort, query, src = '') {
  if (src === 'x') return list.slice().sort(xOrder);
  if (sort === 'views') return stableSort(list, it => it.views ?? it.likes ?? -1);
  if (sort === 'newest') return stableSort(list, it => it.date ?? -1);
  if (sort === 'rating') return stableSort(list, it => it.rating ?? it.likes ?? -1);
  // Relevance: the site's own order, with what really matches the words moved up.
  // An account (@name) and the subscriptions feed keep their own order.
  if (/^@[\w.-]+$/.test(query)) return list;
  return stableSort(list, makeScorer(query));
}

function computeCreators(items) {
  const map = new Map();
  for (const it of items) {
    for (const name of new Set(it.by || [])) {
      const key = creatorKey(name);
      if (!key) continue;
      const e = map.get(key) || { key, name, count: 0, sources: new Set(), thumb: it.thumb };
      e.count++;
      e.sources.add(it.src);
      map.set(key, e);
    }
  }
  return [...map.values()]
    .map(e => ({ ...e, sources: SOURCE_ORDER.filter(s => e.sources.has(s)) }))
    .sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
}

/**
 * What the current tab shows: the filters, without duplicates, hidden results / creators, excluded
 * words and (when asked) results already opened — each counted for the results bar.
 */
export function visibleItems(items, { filters = state.filters, words = [], masked = maskTester(), seen = null } = {}) {
  const ids = new Set();
  const count = { excluded: 0, masked: 0, seen: 0 };
  const list = [];
  for (const it of items) {
    if (!matchesLocal(it, filters) || ids.has(it.id)) continue;
    ids.add(it.id);
    if (masked(it)) { count.masked++; continue; }
    if (words.length && isExcluded(it, words)) { count.excluded++; continue; }
    if (seen && seen.has(it.id)) { count.seen++; continue; }
    list.push(it);
  }
  return { list, count };
}

export function recompute() {
  const S = state.search;
  const f = state.filters;
  const per = S.per[S.tab];
  const { list, count } = visibleItems(per?.items || [], {
    filters: f,
    words: exclusionWords([...(S.minus || []), ...state.blocked.words]),
    seen: state.settings.hideSeen ? (S.seen || (S.seen = seenIds())) : null
  });
  S.shown = count;
  S.creators = computeCreators(list);
  const selected = new Set(S.selectedCreators);
  const filtered = selected.size ? list.filter(it => (it.by || []).some(n => selected.has(creatorKey(n)))) : list;
  const kind = S.tab === 'x' ? S.xKind : 'all';
  const shown = kind === 'video' ? filtered.filter(it => it.type === 'video' || it.type === 'gif')
    : kind === 'photo' ? filtered.filter(it => it.type === 'image') : filtered;
  S.results = rank(shown, f.sort, S.feed ? '@feed' : (S.text || S.query), S.tab);
}

setContentRefresh(() => recompute());

/** "Masquer les déjà vus": on or off; the list of what was seen is taken again. */
export function setHideSeen(on) {
  state.settings.hideSeen = on;
  state.search.seen = seenIds();
  recompute();
}

/** X account header: everything, videos only or photos only (like the menu of X's media tab). */
export function setXKind(kind) {
  state.search.xKind = kind;
  recompute();
  notify();
}

export function isAnySourceLoading() {
  const per = state.search.per;
  return tabSources().some(s => per[s]?.state === 'loading');
}

// ---- X accounts ---------------------------------------------------------------------------------

export function isFollowing(user) {
  const u = String(user || '').replace(/^@/, '').toLowerCase();
  return state.xFollows.some(f => f.user.toLowerCase() === u);
}

export function toggleFollow({ user, name = '', avatar = '' }) {
  const u = String(user || '').replace(/^@/, '');
  if (!/^\w{1,15}$/.test(u)) return false;
  if (isFollowing(u)) state.xFollows = state.xFollows.filter(f => f.user.toLowerCase() !== u.toLowerCase());
  else state.xFollows = [{ user: u, name: name || u, avatar: avatar || '' }, ...state.xFollows].slice(0, 60);
  persist('xFollows');
  notify();
  return isFollowing(u);
}

/**
 * Accounts shared from the X app (or another app): followed, then their name and picture are looked
 * up. Returns the accounts that were new.
 */
export async function followShared(users, lookup = null) {
  const added = [];
  for (const raw of users) {
    const u = String(raw || '').replace(/^@/, '');
    if (!/^\w{1,15}$/.test(u) || isFollowing(u)) continue;
    toggleFollow({ user: u });
    added.push(u);
  }
  if (lookup) {
    for (const u of added) {
      try {
        const found = (await lookup(u)).find(p => p.user.toLowerCase() === u.toLowerCase());
        if (found) { updateFollow(found); notify(); }
      } catch { /* the name comes when the account is opened */ }
    }
  }
  return added;
}

/** Keeps the name / avatar of followed accounts fresh when their feed is opened. */
export function updateFollow(profile) {
  if (!profile?.user) return;
  const f = state.xFollows.find(x => x.user.toLowerCase() === profile.user.toLowerCase());
  if (!f || (f.avatar === profile.avatar && f.name === profile.name)) return;
  f.name = profile.name || f.name;
  f.avatar = profile.avatar || f.avatar;
  persist('xFollows');
}

// ---- subscriptions feed -------------------------------------------------------------------------
// The latest posts of every follow, one tab per site like any search. A follow's posts are kept a
// few minutes, so the home screen's count and the feed opened just after share one download.

const FEED_TTL = 4 * 60 * 1000;
const feedCache = new Map(); // follow key → { at, items, embed }

async function mapLimit(list, limit, fn) {
  let i = 0;
  const run = async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, run));
}

/** Latest posts of one follow (cached a few minutes). */
async function fetchFollow(f, signal, { fresh = false } = {}) {
  const fk = followKey(f.src, f.key);
  const hit = feedCache.get(fk);
  if (!fresh && hit && Date.now() - hit.at < FEED_TTL) return hit;
  const res = await searchSource(f.src, {
    q: followQuery(f.src, f.key), page: 1, sort: 'newest', media: 'all', dur: 'any', hd: 'any', cursor: '', fresh, not: []
  }, signal);
  let items = (res.items || []).filter(it => it && it.id);
  if (f.src === 'hstream') items = items.filter(it => sameSeries(it, f.key));
  const out = { at: Date.now(), items, embed: Boolean(res.embed), profile: res.profile || null };
  if (!out.embed) feedCache.set(fk, out);
  return out;
}

/** Opens the subscriptions feed (Accueil → Abonnements). */
export function runFeed({ tab = null, fresh = false } = {}) {
  abortAll();
  const g = ++generation;
  const S = emptySearch();
  S.feed = true;
  S.mode = mode();
  S.seen = seenIds();
  const srcs = feedSources(S.mode);
  S.sources = srcs;
  S.loading = srcs.length > 0;
  for (const src of srcs) S.per[src] = { ...newPer(), more: false, page: 1 };
  if (tab && srcs.includes(tab)) { S.tab = tab; S.tabChosen = true; } else S.tab = srcs[0] || null;
  state.search = S;
  state.tab = 'search';
  notify();
  window.scrollTo({ top: 0 });
  Promise.all(srcs.map(src => fetchFeedSource(g, src, fresh))).then(() => {
    if (g !== generation) return;
    S.loading = false;
    saveSeen();
    state.feedNew = { ...state.feedNew, [S.mode]: 0 };
    notify();
  });
}

async function fetchFeedSource(g, src, fresh) {
  const S = state.search;
  const per = S.per[src];
  const follows = followsOf(S.mode).filter(f => f.src === src);
  const errors = [];
  const embeds = [];
  await mapLimit(follows, src === 'x' ? 3 : 2, async f => {
    if (g !== generation || state.search !== S) return;
    const ctrl = new AbortController();
    controllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort('timeout'), SOURCE_TIMEOUT_MS);
    try {
      const got = await fetchFollow(f, ctrl.signal, { fresh });
      if (g !== generation || state.search !== S) return;
      if (got.embed) { embeds.push(f); return; }
      const items = got.items.filter(it => fitsMode(it, S.mode)).map(it => ({ ...it, mode: S.mode, isNew: false }));
      markSeen(followKey(f.src, f.key), items);
      if (src === 'x' && got.profile?.user) updateFollow(got.profile);
      if (src !== 'x' && items[0]?.thumb) touchFollow(f.src, f.key, { thumb: items[0].thumb });
      per.items = mergeFeed(src, per.items.concat(items));
      recompute();
      notify();
    } catch (e) {
      if (g !== generation || state.search !== S) return;
      const timedOut = ctrl.signal.aborted && ctrl.signal.reason === 'timeout';
      if (ctrl.signal.aborted && !timedOut) return;
      errors.push({ f, msg: timedOut ? "pas de réponse en 35 secondes" : (e?.message || 'erreur') });
    } finally {
      clearTimeout(timer);
      controllers.delete(ctrl);
    }
  });
  if (g !== generation || state.search !== S) return;
  per.more = false;
  per.feedErrors = errors.map(({ f, msg }) => ({ key: f.key, name: f.name, msg }));
  per.embedUsers = embeds.map(f => f.key);
  per.embed = false;
  if (!per.items.length && embeds.length) { per.state = 'done'; per.embedFeed = true; }
  else if (!per.items.length && errors.length) { per.state = 'error'; per.error = errors[0].msg; }
  else per.state = 'done';
  autoTab();
  recompute();
  notify();
}

let badgeAt = {};
/**
 * Home screen: how many new posts the subscriptions have (nothing is marked as seen). At most every
 * 15 minutes per mode; the posts are kept for the feed opened just after.
 */
export async function refreshFeedBadge({ force = false } = {}) {
  const m = mode();
  const follows = followsOf(m);
  if (!follows.length) { state.feedNew = { ...state.feedNew, [m]: 0 }; return; }
  if (!force && badgeAt[m] && Date.now() - badgeAt[m] < 15 * 60 * 1000) return;
  badgeAt[m] = Date.now();
  let total = 0;
  await mapLimit(follows, 2, async f => {
    try {
      const got = await fetchFollow(f, AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined);
      if (!got.embed) total += countNew(followKey(f.src, f.key), got.items.filter(it => fitsMode(it, m)));
    } catch { /* counted next time */ }
  });
  if (mode() !== m) return;
  state.feedNew = { ...state.feedNew, [m]: total };
  notify();
}

export function forgetFeedCache() {
  feedCache.clear();
  badgeAt = {};
}

// ---- session (iOS closes web apps it needs memory for; SearchX comes back where it was) -----------

const PER_KEEP = 600;
const OTHER_TAB_KEEP = 150;

/** What is needed to show the search again (results included, the tab shown first). */
export function snapshotSearch(S = state.search) {
  if ((!S.query && !S.feed) || S.notice || S.redirect) return null;
  const per = {};
  for (const [src, p] of Object.entries(S.per)) {
    const keep = src === S.tab ? PER_KEEP : OTHER_TAB_KEEP;
    if (p.state === 'loading' || p.items.length > keep) { per[src] = { state: 'retry' }; continue; }
    per[src] = {
      state: p.state, items: p.items, page: p.page, more: p.more, cursor: p.cursor, error: p.error, tags: p.tags,
      profile: p.profile, via: p.via, embed: p.embed, hidden: p.hidden, embedUsers: p.embedUsers, embedFeed: p.embedFeed
    };
  }
  return {
    query: S.query, text: S.text, mode: S.mode, sent: S.sent, words: S.words, minus: S.minus, tab: S.tab, tabChosen: S.tabChosen,
    feed: S.feed, sources: S.sources, find: S.find || null, xKind: S.xKind, selectedCreators: S.selectedCreators, per
  };
}

/** Shows a saved search again; sites that were still loading are asked again. */
export function restoreSearch(saved) {
  if (!saved || saved.mode !== mode()) return false;
  abortAll();
  const g = ++generation;
  const S = { ...emptySearch(), ...saved, per: {}, loading: false, loadingMore: false, seen: seenIds() };
  const retry = [];
  for (const [src, p] of Object.entries(saved.per || {})) {
    if (!SOURCES[src]) continue;
    if (p.state === 'retry') { S.per[src] = newPer(); retry.push(src); } else S.per[src] = { ...newPer(), ...p };
  }
  if (!Object.keys(S.per).length) return false;
  state.search = S;
  recompute();
  if (retry.length) {
    if (S.feed) {
      S.loading = true;
      Promise.all(retry.map(src => fetchFeedSource(g, src, false))).then(() => { if (g === generation) { S.loading = false; notify(); } });
    } else {
      for (const src of retry) fetchOne(g, src, 1);
    }
  }
  notify();
  return true;
}

// ---- the full video of a clip (2.8.3) -------------------------------------------------------------

/** The sites with full-length videos, per mode. xVideos only when it is on (it often refuses). */
const FULL_SITES = { porn: ['eporner', 'xhamster', 'redtube', 'xvideos'], hentai: ['hstream', 'r34video'] };
const FULL_OPTIONAL = new Set(['xvideos']);

export function fullVideoSites(m = mode()) {
  return (FULL_SITES[m] || []).filter(s => modeSources(m).includes(s) && (!FULL_OPTIONAL.has(s) || state.filters.sources.includes(s)));
}

/**
 * "Trouver la vidéo complète": the long version of a clip, searched on the video sites with the
 * credited names, the title's telling words or the tags. A "GIFs"/"Images" filter or "< 10 min"
 * would hide every full video: those two are set back. Returns false when the post says too little.
 */
export function findFullVideo(item) {
  const q = fullVideoQuery(item);
  const sites = fullVideoSites();
  if (!q || !sites.length) return false;
  const f = state.filters;
  if (!['all', 'video'].includes(f.media) || f.dur === 'short') {
    state.filters = { ...f, media: ['all', 'video'].includes(f.media) ? f.media : 'all', dur: f.dur === 'short' ? 'any' : f.dur };
    save('filters', state.filters);
  }
  state.tab = 'search';
  start(q, {
    sources: sites,
    find: { kind: 'full', title: String(item.title || ''), thumb: item.thumb || '', src: item.src, id: item.id, lens: lensUrl(item) }
  });
  return true;
}

// ---- shortcuts ----------------------------------------------------------------------------------

/** A pinned search: its filters, then the search on its site. */
export function openPin(pin, patch = {}) {
  if (Object.keys(patch).length) {
    state.filters = { ...state.filters, ...patch };
    save('filters', state.filters);
  }
  runSearch(pin.q, { tab: pin.tab || null });
}
