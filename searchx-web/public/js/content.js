// What the user chose not to see (2.8):
//  - words excluded in a search ("milf -anal") or for good (Réglages → Contenu masqué);
//  - creators and single results hidden from a result's menu ("Masquer ce créateur", "Pas intéressé");
//  - results already opened ("Masquer les déjà vus").
// Everything is applied when the results are shown, so a change takes effect at once on what is loaded.

import { state, notify, persist, toast } from './state.js';
import { translateQuery } from './modes.js';

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[_#-]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** "milf -anal -big_tits" → { text: 'milf', minus: ['anal', 'big tits'] }. "x-ray" stays a word. */
export function splitExclusions(q) {
  const text = [];
  const minus = [];
  for (const part of String(q || '').trim().split(/\s+/).filter(Boolean)) {
    if (part.length > 2 && /^-[^\s-]/.test(part)) minus.push(part.slice(1).replace(/_/g, ' ').toLowerCase());
    else text.push(part);
  }
  return { text: text.join(' '), minus: [...new Set(minus)] };
}

/** The words to leave out, as typed and in English (the sites tag in English: "sodomie" → anal). */
export function exclusionWords(list) {
  const out = new Set();
  for (const w of list || []) {
    const n = norm(w);
    if (!n) continue;
    out.add(n);
    const en = norm(translateQuery(n));
    if (en) out.add(en);
  }
  return [...out];
}

/** True when the result mentions one of the (normalized) words: title, tags or creators, whole words only. */
export function isExcluded(it, words) {
  if (!words?.length) return false;
  const hay = ` ${norm([it?.title, ...(it?.tags || []), ...(it?.by || [])].join(' '))} `;
  return words.some(w => hay.includes(` ${w} `) || hay.includes(` ${w}s `) ||
    (w.length > 3 && w.endsWith('s') && hay.includes(` ${w.slice(0, -1)} `)));
}

export function creatorKey(name) {
  return String(name || '').toLowerCase().replace(/^[@\s]+|\s+$/g, '');
}

/** Hidden result or result of a hidden creator. */
export function isMasked(it, blocked = state.blocked) {
  if (!it) return false;
  if (blocked.items.some(x => x.id === it.id)) return true;
  if (!blocked.creators.length) return false;
  const keys = new Set(blocked.creators.map(c => c.key));
  return (it.by || []).some(n => keys.has(creatorKey(n)));
}

/** Fast version for a whole list: build the lookups once. */
export function maskTester(blocked = state.blocked) {
  const ids = new Set(blocked.items.map(x => x.id));
  const keys = new Set(blocked.creators.map(c => c.key));
  return it => ids.has(it.id) || (keys.size > 0 && (it.by || []).some(n => keys.has(creatorKey(n))));
}

/** Ids of everything opened in this profile (history). */
export function seenIds() {
  return new Set(state.history.map(e => e.item?.id).filter(Boolean));
}

// ---- changes (each one re-ranks what is on screen through `refresh`) -----------------------------

let refresh = () => {};
/** search.js hands its re-ranking function here (no import cycle). */
export function setContentRefresh(fn) { refresh = fn; }

function changed() {
  persist('blocked');
  refresh();
  notify();
}

export function hideItem(item) {
  if (!item?.id || state.blocked.items.some(x => x.id === item.id)) return;
  state.blocked = { ...state.blocked, items: [{ id: item.id, src: item.src, title: String(item.title || '').slice(0, 80), at: Date.now() }, ...state.blocked.items].slice(0, 3000) };
  changed();
  toast('Masqué : tu ne le verras plus', { label: 'Annuler', run: () => unhideItem(item.id) });
}

export function unhideItem(id) {
  state.blocked = { ...state.blocked, items: state.blocked.items.filter(x => x.id !== id) };
  changed();
}

export function isCreatorHidden(name) {
  const k = creatorKey(name);
  return state.blocked.creators.some(c => c.key === k);
}

export function hideCreator(name, src = '') {
  const key = creatorKey(name);
  if (!key || isCreatorHidden(name)) return;
  state.blocked = { ...state.blocked, creators: [{ key, name: String(name).replace(/^@/, ''), src, at: Date.now() }, ...state.blocked.creators].slice(0, 500) };
  changed();
  toast(`${String(name).replace(/^@/, '')} est masqué`, { label: 'Annuler', run: () => unhideCreator(key) });
}

export function unhideCreator(key) {
  state.blocked = { ...state.blocked, creators: state.blocked.creators.filter(c => c.key !== key) };
  changed();
}

/** Words left out of every search, for good. Returns false when the word was already there. */
export function addExcludedWord(word) {
  const w = String(word || '').trim().replace(/^-+/, '').replace(/_/g, ' ').toLowerCase().slice(0, 40);
  if (!norm(w) || state.blocked.words.includes(w)) return false;
  state.blocked = { ...state.blocked, words: [...state.blocked.words, w].slice(0, 100) };
  changed();
  return true;
}

export function removeExcludedWord(word) {
  state.blocked = { ...state.blocked, words: state.blocked.words.filter(w => w !== word) };
  changed();
}

export function clearHiddenItems() {
  state.blocked = { ...state.blocked, items: [] };
  changed();
}
