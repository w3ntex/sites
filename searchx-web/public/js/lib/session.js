// SearchX comes back where it was (2.8). iOS closes web apps whose memory it needs, often while they
// are in the background: the app then starts again from scratch. The search (results included), the
// tab, the scroll position and the item open in the viewer (with its time) are kept on the phone and
// put back when the app opens again. Each profile keeps its own (the decoy one never shows the real one).

import { state, subscribe, storageKey } from '../state.js';
import { load, save } from './storage.js';
import { modeOf } from '../config.js';
import { snapshotSearch, restoreSearch } from '../search.js';
import { slim } from '../library.js';

const VERSION = 1;
const MAX_AGE = 12 * 3600 * 1000;
const VIEWER_BEFORE = 10;
const VIEWER_KEEP = 50;
const TABS = new Set(['search', 'music', 'library', 'history', 'settings']);

let positionOf = () => 0;
/** The viewer hands over how to read the time of the video on screen. */
export function setPlaybackReader(fn) { positionOf = fn; }

function viewerSnapshot() {
  const V = state.viewer;
  if (!V?.items?.length) return null;
  const idx = Math.min(V.items.length - 1, Math.max(0, V.current ?? V.index ?? 0));
  const from = Math.max(0, idx - VIEWER_BEFORE);
  const items = V.items.slice(from, from + VIEWER_KEEP).map(it => ({ ...slim(it), preview: it.preview || null, date: it.date ?? null }));
  return { items, index: idx - from, time: Math.round((positionOf(V.items[idx]?.id) || 0) * 10) / 10 };
}

/** The session as saved (also used by the tests). */
export function snapshot() {
  return {
    v: VERSION,
    at: Date.now(),
    mode: modeOf(state.settings),
    tab: state.tab,
    scroll: typeof window !== 'undefined' ? Math.round(window.scrollY || 0) : 0,
    search: snapshotSearch(),
    // Still waiting for the unlock: kept as it was.
    viewer: viewerSnapshot() || state.pendingViewer || null,
    lib: { segment: state.libSegment, playlistId: state.playlistId }
  };
}

export function saveSession() {
  if (state.locked && !state.viewer && !state.search.query && !state.search.feed) return;
  const s = snapshot();
  const key = storageKey('session');
  if (save(key, s)) return;
  // Too big for the phone's storage: keep the place without the results.
  save(key, { ...s, search: null });
}

let timer = null;
let wasDecoy = false;
function later() {
  // Back from the decoy profile (at the lock): the real place comes back, ready behind the lock.
  if (wasDecoy && !state.decoy) { wasDecoy = false; restoreSession(); }
  wasDecoy = state.decoy;
  clearTimeout(timer);
  timer = setTimeout(saveSession, 1500);
}

/** Puts the last session back (before the first render). Returns true when there was one. */
export function restoreSession() {
  const s = load('session', null);
  if (!s || s.v !== VERSION || !(Date.now() - s.at < MAX_AGE) || s.mode !== modeOf(state.settings)) return false;
  if (s.search) restoreSearch(s.search);
  if (TABS.has(s.tab)) state.tab = s.tab;
  if (s.lib?.segment) state.libSegment = s.lib.segment;
  if (s.lib?.playlistId && state.playlists.some(p => p.id === s.lib.playlistId)) state.playlistId = s.lib.playlistId;
  if (s.viewer?.items?.length) state.pendingViewer = s.viewer;
  if (s.scroll > 0) scrollBack(s.scroll);
  return true;
}

/** Scrolls back once the page is tall enough again (results drawn, pictures sized). */
function scrollBack(y) {
  let frames = 0;
  const step = () => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    if (room >= y - 4 || frames > 90) { window.scrollTo(0, Math.min(y, Math.max(0, room))); return; }
    frames++;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

let started = false;
export function startSession() {
  if (started || typeof document === 'undefined') return;
  started = true;
  subscribe(later);
  window.addEventListener('scroll', later, { passive: true });
  // Leaving the app is when iOS may close it: save right away.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(timer); saveSession(); } });
  window.addEventListener('pagehide', () => { clearTimeout(timer); saveSession(); });
}
