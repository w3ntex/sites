// Searches pinned on the home screen (2.8): the words, the site shown and the filters, one tap away.

import { state, notify, persist, toast } from './state.js';
import { modeOf } from './config.js';

const MAX = 24;

export function pinsOf(mode = modeOf(state.settings)) {
  return state.pins.filter(p => (p.mode || 'porn') === mode);
}

function sameQuery(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

export function pinFor(q, mode = modeOf(state.settings)) {
  return pinsOf(mode).find(p => sameQuery(p.q, q)) || null;
}

/** Pins (or unpins) the current search with its site and filters. Returns the new state. */
export function togglePin(search = state.search, filters = state.filters) {
  const q = String(search.query || '').trim();
  if (!q || search.feed) return false;
  const mode = modeOf(state.settings);
  const existing = pinFor(q, mode);
  if (existing) {
    state.pins = state.pins.filter(p => p.id !== existing.id);
    persist('pins');
    notify();
    toast('Retirée de l’accueil');
    return false;
  }
  const pin = {
    id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    q, mode, tab: search.tab || null,
    media: filters.media, dur: filters.dur, hd: filters.hd, sort: filters.sort, at: Date.now()
  };
  state.pins = [pin, ...state.pins].slice(0, MAX * 2);
  persist('pins');
  notify();
  toast('Épinglée sur l’accueil');
  return true;
}

export function removePin(id) {
  state.pins = state.pins.filter(p => p.id !== id);
  persist('pins');
  notify();
}

/** Filters a pin changes (only those that differ from the current ones). */
export function pinFilters(pin) {
  const patch = {};
  for (const k of ['media', 'dur', 'hd', 'sort']) if (pin[k] && state.filters[k] !== pin[k]) patch[k] = pin[k];
  return patch;
}
