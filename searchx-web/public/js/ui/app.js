import { html, useEffect, useRef } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { Toast, cx } from './common.js';
import { SearchTab } from './search-tab.js';
import { LibraryTab } from './library-tab.js';
import { HistoryTab } from './history-tab.js';
import { SettingsTab } from './settings-tab.js';
import { Viewer } from './viewer.js';
import { MusicIsland } from './music.js';
import { MusicTab } from './music-tab.js';
import { goHome, runFeed } from '../search.js';
import { SheetHost } from './sheets.js';
import { LockScreen } from './lock.js';
import { CalcFace } from './calc.js';
import { openViewer } from './viewer.js';
import { isLeavingLink, noteLink, leftThroughLink, lockAfter, clearLinkGrace } from '../lib/grace.js';
import { state, notify, useAppState, updateSettings, lockEnabled, lockNow, switchTab, exitDecoy } from '../state.js';
import { haptic } from '../lib/haptics.js';
import { authBusy } from '../lib/lock.js';
import { startPanic, silenceAll } from '../lib/panic.js';
import { Petals, isNeon } from './theme.js';

const TABS = [
  ['search', 'Accueil', 'home'],
  ['music', 'Musique', 'music'],
  ['library', 'Favoris', 'heart'],
  ['history', 'Historique', 'history'],
  ['settings', 'Réglages', 'gear']
];
const FILLED = { home: 'homeFill', heart: 'heartFill' };

function AgeGate() {
  const neon = isNeon();
  return html`<div class="age-gate">
    ${neon && html`<${Petals} count=${9} />`}
    <div class="age-inner">
      ${neon
        ? html`<div class="age-stamp" lang="ja"><b>18</b><span>禁</span></div><p class="age-kicker" lang="ja">成人向け</p>`
        : html`<div class="age-stamp porn"><b>18</b><span>+</span></div><p class="age-kicker">Adultes uniquement</p>`}
      <h1>Réservé aux adultes</h1>
      <p>SearchX recherche sur des sites qui hébergent du contenu sexuellement explicite. Tu dois avoir au moins 18 ans
        (ou l'âge de la majorité dans ton pays) pour continuer.</p>
      <button type="button" class="btn big" onClick=${() => { haptic(); updateSettings({ ageOK: true }); }}>J'ai 18 ans ou plus</button>
      <button type="button" class="btn ghost" onClick=${() => { location.href = 'about:blank'; }}>J'ai moins de 18 ans</button>
    </div>
  </div>`;
}

function TabBar() {
  const index = Math.max(0, TABS.findIndex(([id]) => id === state.tab));
  return html`<nav class="tabbar" aria-label="Navigation" style=${`--tabs:${TABS.length};--i:${index}`}>
    <span class="tab-glider" aria-hidden="true"></span>
    ${TABS.map(([id, label, icon]) => html`<button type="button" key=${id} class=${cx('tab-btn', state.tab === id && 'on')}
      aria-current=${state.tab === id ? 'page' : undefined}
      onClick=${() => {
        haptic();
        if (state.tab === id) {
          // Accueil again: back to the welcome page (results forgotten), at the top.
          if (id === 'search' && (state.search.query || state.search.feed)) { goHome(); return; }
          if (id === 'library' && state.playlistId) { state.playlistId = null; notify(); }
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        switchTab(id);
      }}>
      <${Icon} name=${state.tab === id && FILLED[icon] ? FILLED[icon] : icon} size=${24} stroke=${state.tab === id ? 2.3 : 1.9} />
      <span>${label}</span>
    </button>`)}
  </nav>`;
}


// ---- privacy: cover + lock when leaving the app -----------------------------------------------------

function mediaHasFocus() {
  const a = document.activeElement;
  if (a && a.tagName === 'IFRAME') return true; // tapping into an embedded player blurs the page
  if (document.fullscreenElement || document.webkitFullscreenElement) return true;
  return [...document.querySelectorAll('video')].some(v => v.webkitDisplayingFullscreen);
}

function setCover(on) {
  // Applied straight to the page (no re-render needed) so it is in place as early as possible.
  document.documentElement.classList.toggle('sx-cover', on);
  if (state.hidden !== on) { state.hidden = on; notify(); }
  if (on) watchCover();
}

// Safety net: the cover only exists for the app-switcher snapshot. If the app is actually on
// screen for a moment while covered (iOS didn't send the "back" events), remove it.
let coverWatch = null;
function watchCover() {
  clearInterval(coverWatch);
  let visibleFor = 0;
  coverWatch = setInterval(() => {
    if (!document.documentElement.classList.contains('sx-cover')) { clearInterval(coverWatch); return; }
    visibleFor = document.visibilityState === 'visible' && !touchingEdge ? visibleFor + 300 : 0;
    if (visibleFor >= 1500) { edgeCover = false; setCover(false); clearInterval(coverWatch); }
  }, 300);
}

let hiddenAt = 0;
// Left through a link tapped in the app (Google Lens, the site, the X app): the lock waits (lib/grace.js).
let viaLink = false;

function onLeave() {
  if (authBusy) return;
  if (state.settings.blur) setCover(true);
  if (!hiddenAt) {
    hiddenAt = Date.now();
    viaLink = leftThroughLink({ allowed: lockEnabled() && state.settings.linkGrace !== false && !state.locked && !state.decoy, now: hiddenAt });
  }
  document.querySelectorAll('video').forEach(v => { try { v.pause(); } catch { /* ignore */ } });
  // Locking also leaves the decoy profile (2.8): the next code decides again.
  if (lockEnabled() && !(state.settings.lockDelay > 0) && !viaLink) { state.locked = true; exitDecoy(); notify(); }
}

function onReturn() {
  if (lockEnabled() && hiddenAt && Date.now() - hiddenAt >= lockAfter({ lockDelay: state.settings.lockDelay, viaLink })) { state.locked = true; exitDecoy(); }
  hiddenAt = 0;
  viaLink = false;
  clearLinkGrace();
  edgeCover = false;
  setCover(false);
  notify();
}

/** Panic gesture (2.8): silence, close everything, lock (the calculator facade shows if it is on). */
function panic() {
  silenceAll();
  state.viewer = null;
  state.sheet = null;
  if (lockEnabled()) lockNow();
  notify();
}

function installPrivacyHandlers() {
  startPanic(panic);
  // A tap on a link that leaves the app is noted: coming back from it needs no Face ID for a while.
  document.addEventListener('click', e => { if (isLeavingLink(e.target?.closest?.('a[href]'))) noteLink(); }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onLeave(); else onReturn();
  });
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('pageshow', e => { if (e.persisted) onReturn(); });
  // App switcher / Control Center: the page loses focus before it is hidden. Cover early.
  window.addEventListener('blur', () => {
    setTimeout(() => {
      if (authBusy || mediaHasFocus() || document.hasFocus()) return;
      if (state.settings.blur) setCover(true);
    }, 0);
  });
  window.addEventListener('focus', () => { if (document.visibilityState === 'visible' && !edgeCover) setCover(false); });

  // iOS takes the app-switcher snapshot *before* the page hears that it is leaving, so covering on
  // visibilitychange is too late. Leaving always starts with a swipe from the home-indicator strip at
  // the bottom edge: cover the screen the instant a touch starts there, so the black screen is
  // already drawn when the snapshot is taken. A tap that stays in the app uncovers on release.
  window.addEventListener('touchstart', e => {
    const t = e.touches[0];
    const atEdge = t && t.clientY >= window.innerHeight - homeIndicatorZone();
    if (!atEdge) {
      // The user is touching the app: it is on screen, never keep it covered.
      touchingEdge = false;
      if (document.documentElement.classList.contains('sx-cover') && document.visibilityState === 'visible') {
        edgeCover = false;
        setCover(false);
      }
      return;
    }
    if (!state.settings.blur || authBusy) return;
    touchingEdge = true;
    edgeCover = true;
    setCover(true);
  }, { capture: true, passive: true });
  window.addEventListener('touchend', () => {
    touchingEdge = false;
    if (!edgeCover) return;
    edgeCover = false;
    if (document.visibilityState === 'visible') setCover(false);
  }, { capture: true, passive: true });
  window.addEventListener('touchcancel', () => {
    touchingEdge = false;
    // The system took the gesture (home / app switcher). If the user stays after all, uncover.
    if (!edgeCover) return;
    setTimeout(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) { edgeCover = false; setCover(false); }
    }, 1200);
  }, { capture: true, passive: true });
}

let edgeCover = false;
let touchingEdge = false;
let zoneCache = 0;

/** Height of the home-indicator strip (bottom safe area), at least 20 px. */
function homeIndicatorZone() {
  if (zoneCache) return zoneCache;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  zoneCache = Math.max(20, probe.offsetHeight || 0);
  probe.remove();
  return zoneCache;
}

let installed = false;

export function App() {
  const s = useAppState();

  useEffect(() => {
    if (!installed) { installed = true; installPrivacyHandlers(); }
  }, []);

  // No page scrolling behind overlays.
  useEffect(() => {
    document.documentElement.classList.toggle('noscroll', Boolean(s.viewer || s.sheet || (s.locked && lockEnabled()) || !s.settings.ageOK));
    // The app-switcher picture is the calculator when the facade is on (css: html.sx-cover.sx-calc).
    document.documentElement.classList.toggle('sx-calc', Boolean(s.settings.facade && lockEnabled()));
  });

  // Once unlocked: the viewer as it was before iOS closed the app (2.8), the feed asked by a notification.
  const open = s.settings.ageOK && !(s.locked && lockEnabled()) && !s.hidden;
  useEffect(() => {
    if (!open) return;
    if (s.pendingViewer && !s.viewer) {
      const v = s.pendingViewer;
      s.pendingViewer = null;
      const it = v.items[v.index] || v.items[0];
      if (it) openViewer(v.items, it.id, { restored: true, time: v.time || 0 });
    }
    if (s.openFeed) { s.openFeed = false; runFeed(); }
  }, [open, s.pendingViewer, s.openFeed]);

  // Pages slide in from the side of the tab they come from.
  const lastTab = useRef(s.tab);
  const dir = useRef('none');
  if (lastTab.current !== s.tab) {
    const a = TABS.findIndex(([id]) => id === lastTab.current), b = TABS.findIndex(([id]) => id === s.tab);
    dir.current = b > a ? 'next' : 'prev';
    lastTab.current = s.tab;
  }

  let page;
  switch (s.tab) {
    case 'music': page = html`<${MusicTab} />`; break;
    case 'library': page = html`<${LibraryTab} />`; break;
    case 'history': page = html`<${HistoryTab} />`; break;
    case 'settings': page = html`<${SettingsTab} />`; break;
    default: page = html`<${SearchTab} />`;
  }

  const locked = s.settings.ageOK && s.locked && lockEnabled();
  // The Musique tab already shows what plays: no island there (except over the viewer).
  const island = s.settings.ageOK && !locked && !s.hidden && s.settings.musicIsland && (s.tab !== 'music' || s.viewer);
  return html`<div class=${cx('app', s.viewer && 'viewer-open', s.sheet && 'sheet-open')}>
    <div class="page" key=${s.tab} data-dir=${dir.current}>${page}</div>
    <${TabBar} />
    ${s.viewer && html`<${Viewer} key=${s.viewer.key} />`}
    ${island && html`<${MusicIsland} />`}
    <${SheetHost} />
    ${!locked && html`<${Toast} toast=${s.toast} onDone=${() => { s.toast = null; notify(); }} />`}
    ${s.update && html`<button type="button" class="update-pill" onClick=${() => location.reload()}><${Icon} name="refresh" size=${15} /> Nouvelle version · toucher pour recharger</button>`}
    ${!s.settings.ageOK && html`<${AgeGate} />`}
    ${locked && html`<${LockScreen} key="lock" />`}
    ${s.hidden && !locked && html`<div class=${s.settings.facade && lockEnabled() ? 'privacy-cover calc-cover' : 'privacy-cover'}>${s.settings.facade && lockEnabled()
      ? html`<${CalcFace} />` : html`<img src="icons/${s.settings.installIcon || 'app'}-180.png" alt="" />`}</div>`}
  </div>`;
}
