// Panic gestures (2.8): three fingers on the screen, or the iPhone turned screen down, lock SearchX at
// once and silence it (videos paused, viewer and menus closed). Réglages → Sécurité → Geste panique.
// The orientation needs iOS's permission ("Mouvement et orientation"), asked from a tap.

import { state } from '../state.js';

let onPanic = () => {};
let started = false;
let downSince = 0;
let last = 0;
let askedThisLaunch = false;

function fire() {
  const now = Date.now();
  if (now - last < 1500) return;
  last = now;
  onPanic();
}

/** Face down: front camera towards the table (beta near ±180°), held a moment so a quick tilt is not enough. */
export function isFaceDown(beta, gamma) {
  if (!Number.isFinite(beta)) return false;
  return Math.abs(beta) > 150 && (!Number.isFinite(gamma) || Math.abs(gamma) < 35);
}

function onOrientation(e) {
  if (!state.settings.panicFlip) return;
  if (isFaceDown(e.beta, e.gamma)) {
    if (!downSince) downSince = Date.now();
    else if (Date.now() - downSince > 350) { downSince = 0; fire(); }
  } else downSince = 0;
}

function onTouch(e) {
  if (state.settings.panic3 && e.touches && e.touches.length >= 3) fire();
}

/** iOS asks once for the motion sensors; from a tap only. Resolves true when allowed. */
export async function askOrientation() {
  const D = typeof DeviceOrientationEvent !== 'undefined' ? DeviceOrientationEvent : null;
  if (!D) return false;
  if (typeof D.requestPermission !== 'function') return true;
  try {
    return (await D.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

export function startPanic(handler) {
  onPanic = handler;
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('touchstart', onTouch, { capture: true, passive: true });
  window.addEventListener('deviceorientation', onOrientation);
  // The permission is not always remembered: asked again at the first tap after a launch (instant when granted).
  window.addEventListener('touchend', () => {
    if (askedThisLaunch || !state.settings.panicFlip) return;
    askedThisLaunch = true;
    askOrientation();
  }, { capture: true, passive: true });
}

/** Stops every sound of the page now (the viewer's player and any other video). */
export function silenceAll() {
  for (const v of document.querySelectorAll('video, audio')) {
    try { v.pause(); v.muted = true; } catch { /* ignore */ }
  }
}
