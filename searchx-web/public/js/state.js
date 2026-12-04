import { useState, useEffect } from '../vendor/preact-htm.mjs';
import { load, save } from './lib/storage.js';
import { DEFAULT_FILTERS, DEFAULT_SETTINGS, SOURCE_ORDER } from './config.js';
import { splitRecents } from './modes.js';
import { graceAtBoot } from './lib/grace.js';

function loadFilters(key) {
  const saved = load(key, {}) || {};
  const f = { ...DEFAULT_FILTERS, ...saved };
  // v2.5: new sources per mode; older saved lists are replaced by the new defaults.
  if (saved.v !== DEFAULT_FILTERS.v || !Array.isArray(f.sources)) f.sources = DEFAULT_FILTERS.sources.slice();
  f.sources = f.sources.filter(s => SOURCE_ORDER.includes(s));
  f.v = DEFAULT_FILTERS.v;
  return f;
}

export function emptySearch() {
  return {
    query: '',
    text: '',           // the words searched, without the "-word" exclusions
    per: {},            // per source: { state, items, page, more, cursor, error, tags, profile }
    mode: 'porn',       // the mode the search was made in
    sent: '',           // the words sent to the sites (French words translated)
    words: [],          // keywords every result of a loose site must contain
    minus: [],          // words excluded by this search ("milf -anal")
    redirect: null,     // 'hentai': this search belongs to hentai mode
    tab: null,          // the site shown (results are never mixed)
    tabChosen: false,   // the user picked the tab (no automatic switching any more)
    feed: false,        // the subscriptions feed instead of a search
    sources: null,      // the search's own sites: the feed's, or the video sites of "vidéo complète"
    find: null,         // "Trouver la vidéo complète": { kind: 'full', title, thumb, src, id } of the clip
    seen: null,         // ids already opened when the search started ("Masquer les déjà vus")
    shown: null,        // what the current tab hides: { excluded, masked, seen }
    results: [],
    creators: [],
    selectedCreators: [],
    loading: false,
    loadingMore: false,
    xKind: 'all',       // X account: 'all' | 'video' | 'photo' (like X's media tab menu)
    notice: null
  };
}

export function emptyBlocked() {
  return { words: [], creators: [], items: [] };
}

const savedSettings = load('settings', {}) || {};
const settings = { ...DEFAULT_SETTINGS, ...savedSettings };
// v2.4 → v2.5: "Mode hentai" switch + theme became a single mode (porn / hentai).
if (!savedSettings.mode && (savedSettings.hentai === true || (savedSettings.hentai === undefined && savedSettings.theme === 'hentai'))) settings.mode = 'hentai';
delete settings.hentai;
delete settings.theme;
// 2.7.7: the music keeps playing during videos by default (asked for); applied once to older settings.
if (savedSettings.mixV !== 2) {
  settings.musicMix = true;
  settings.mixV = 2;
  save('settings', settings);
}

// ---- profiles -------------------------------------------------------------------------------------
// Everything personal belongs to a profile: the real one, or the empty one the decoy code opens
// (stored under "decoy.*"). The decoy never shows, changes or sends anything of the real profile.

export const PROFILE_KEYS = ['favorites', 'playlists', 'history', 'recents', 'xFollows', 'follows', 'feedSeen', 'pins', 'blocked', 'offline'];

function loadProfile(prefix = '') {
  return {
    favorites: load(`${prefix}favorites`, []) || [],
    playlists: load(`${prefix}playlists`, []) || [],
    history: load(`${prefix}history`, []) || [],
    recents: load(`${prefix}recents`, null) || (prefix ? { porn: [], hentai: [] } : splitRecents(load('recent', []))), // recent searches, one list per mode
    xFollows: load(`${prefix}xFollows`, []) || [],   // X accounts: [{ user, name, avatar }]
    follows: load(`${prefix}follows`, []) || [],     // RedGIFs creators, Rule34 / Danbooru tags, Hstream series: [{ src, key, name, thumb, mode, at }]
    feedSeen: load(`${prefix}feedSeen`, {}) || {},   // subscriptions: posts already shown, per followed account
    pins: load(`${prefix}pins`, []) || [],           // searches pinned on the home screen
    blocked: { ...emptyBlocked(), ...(load(`${prefix}blocked`, null) || {}) }, // excluded words, hidden creators and results
    offline: load(`${prefix}offline`, []) || []      // files kept on the phone (the files themselves are in IndexedDB)
  };
}

/** The whole app state. Mutated in place by actions, then `notify()` re-renders. */
export const state = {
  tab: 'search',
  settings,
  filters: loadFilters('filters'),
  defaultFilters: loadFilters('defaultFilters'),
  ...loadProfile(),
  search: emptySearch(),
  viewer: null,        // { items, index }
  sheet: null,         // { type, ...props }
  toast: null,         // { msg, id, action }
  playlistId: null,    // open playlist in the Favorites tab
  libSegment: 'favorites',
  // Locked at start, unless iOS closed the app while the user was on a link opened from it (lib/grace.js).
  locked: Boolean(settings.pinHash || settings.bioId) && !graceAtBoot(settings),
  hidden: false,
  update: false,
  decoy: false,        // the decoy code opened the empty profile
  pendingViewer: null, // viewer to open again once unlocked (session restored after iOS closed the app)
  feedNew: {},         // new posts in the subscriptions, per mode (home screen)
  jobs: {}             // files being kept offline: { [id]: progress 0..1 }
};

const listeners = new Set();
let scheduled = false;

export function notify() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const l of listeners) l();
  });
}

export function setState(patch) {
  Object.assign(state, patch);
  notify();
}

/** Re-renders the calling component whenever the state changes. */
export function useAppState() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force(x => x + 1);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  return state;
}

/** Runs `fn` after every state change (outside the UI: session, backups…). */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Storage name of a key in the current profile. */
export function storageKey(k) {
  return state.decoy && (PROFILE_KEYS.includes(k) || k === 'session') ? `decoy.${k}` : k;
}

const persistHooks = new Set();

/** Called with the keys saved, after each persist() (automatic backup, notifications). */
export function onPersist(fn) {
  persistHooks.add(fn);
  return () => persistHooks.delete(fn);
}

export function persist(...keys) {
  for (const k of keys) {
    if (k === 'settings') saveSettings();
    else save(storageKey(k), state[k]);
  }
  for (const fn of persistHooks) {
    try { fn(keys); } catch { /* a hook never breaks a save */ }
  }
}

const scrollMemory = {};
export function switchTab(id) {
  scrollMemory[state.tab] = window.scrollY;
  state.tab = id;
  notify();
  requestAnimationFrame(() => window.scrollTo(0, scrollMemory[id] || 0));
}

export function lockEnabled() {
  return Boolean(state.settings.pinHash || state.settings.bioId);
}

export function lockNow() {
  if (!lockEnabled()) return;
  state.locked = true;
  state.viewer = null;
  state.sheet = null;
  exitDecoy();
  notify();
}

// Security settings changed in the decoy profile only last until the next lock: the real ones stay saved.
const SECURITY_KEYS = ['pinHash', 'pinSalt', 'bioId', 'decoyHash', 'decoySalt', 'facade', 'lockDelay', 'linkGrace', 'panic3', 'panicFlip', 'blur', 'push'];
let realSecurity = null;

function saveSettings() {
  save('settings', state.decoy && realSecurity ? { ...state.settings, ...realSecurity } : state.settings);
}

function resetView() {
  state.search = emptySearch();
  state.viewer = null;
  state.sheet = null;
  state.playlistId = null;
  state.pendingViewer = null;
  state.feedNew = {};
  state.tab = 'search';
}

/** The decoy code was typed: an empty profile (nothing of the real one is shown, changed or sent). */
export function enterDecoy() {
  if (state.decoy) return;
  realSecurity = Object.fromEntries(SECURITY_KEYS.map(k => [k, state.settings[k]]));
  state.decoy = true;
  Object.assign(state, loadProfile('decoy.'));
  resetView();
  notify();
}

/** Back to the real profile (at the next lock). */
export function exitDecoy() {
  if (!state.decoy) return;
  state.decoy = false;
  if (realSecurity) Object.assign(state.settings, realSecurity);
  realSecurity = null;
  saveSettings();
  Object.assign(state, loadProfile());
  resetView();
  notify();
}

// Connection settings survive a reset: they are not personal data, and re-entering an API key is a pain.
const KEPT_ON_RESET = ['r34key', 'r34user', 'accessKey', 'rgRelay'];

/** Last resort when locked out: erase everything personal stored by SearchX on this phone, then restart. */
export async function resetEverything() {
  const kept = {};
  for (const k of KEPT_ON_RESET) if (state.settings[k]) kept[k] = state.settings[k];
  try {
    // The Spotify connection is kept too (it is the user's Spotify account, not SearchX data).
    for (const k of Object.keys(localStorage)) if (k.startsWith('sx.') && k !== 'sx.spotify' && k !== 'sx.spotify.clientId') localStorage.removeItem(k);
  } catch { /* ignore */ }
  if (Object.keys(kept).length) save('settings', kept);
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* ignore */ }
  // Files kept offline are personal too.
  await new Promise(resolve => {
    try {
      const req = indexedDB.deleteDatabase('sx-offline');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    } catch { resolve(); }
  });
  location.reload();
}

export function updateSettings(patch) {
  Object.assign(state.settings, patch);
  saveSettings();
  notify();
}

let toastId = 0;
/** Short message at the bottom. `action`: { label, run } adds a button (e.g. "Annuler"). */
export function toast(msg, action = null) {
  const id = ++toastId;
  state.toast = { msg, id, action };
  notify();
  setTimeout(() => {
    if (state.toast?.id === id) { state.toast = null; notify(); }
  }, action ? 4200 : 2400);
}

export function openSheet(type, props = {}) {
  state.sheet = { type, ...props };
  notify();
}

export function closeSheet() {
  state.sheet = null;
  notify();
}
