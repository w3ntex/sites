// Coming back from a link opened in SearchX (2.8.4). Google Lens, the site of a video or the X app open
// in Safari or in their own app, and on the way back SearchX asked for Face ID / the code again.
// Leaving through such a link (tapped just before), the lock waits 5 minutes (or the chosen delay if
// longer), even when iOS closed SearchX meanwhile. The screen is covered all the same while away
// (app switcher), the decoy profile never gets it, and Réglages → Verrouillage can turn it off.

import { load, save, remove } from './storage.js';

export const LINK_GRACE_MS = 5 * 60 * 1000;
/** The app must be left this soon after the tap for it to count. */
const LEAVE_WITHIN_MS = 4000;

let linkAt = 0;

/** A link that leaves the app: another site (new page) or another app. Downloads stay in the app. */
export function isLeavingLink(a, here = globalThis.location) {
  if (!a || typeof a.getAttribute !== 'function' || a.hasAttribute('download')) return false;
  if (a.getAttribute('target') === '_blank') return true;
  try { return new URL(a.getAttribute('href') || '', here.href).origin !== here.origin; } catch { return true; }
}

/** Called on the tap of such a link. */
export function noteLink(now = Date.now()) {
  linkAt = now;
}

/**
 * The app is being left: through a link just tapped? `allowed`: the lock is on, the setting too, the
 * app is unlocked and on the real profile. Remembered on the phone in case iOS closes SearchX.
 */
export function leftThroughLink({ allowed, now = Date.now() }) {
  const yes = Boolean(allowed) && linkAt > 0 && now - linkAt >= 0 && now - linkAt < LEAVE_WITHIN_MS;
  if (yes) save('linkGrace', { at: now });
  return yes;
}

/** How long (ms) the app may stay away before it locks. */
export function lockAfter({ lockDelay = 0, viaLink = false } = {}) {
  const d = Math.max(0, Number(lockDelay) || 0) * 1000;
  return viaLink ? Math.max(d, LINK_GRACE_MS) : d;
}

/** Back in the app (or locked anyway): the link is forgotten. */
export function clearLinkGrace() {
  linkAt = 0;
  remove('linkGrace');
}

/** At start: iOS closed SearchX while the user was on a link opened from it, less than 5 minutes ago. */
export function graceAtBoot(settings, now = Date.now()) {
  const g = load('linkGrace', null);
  remove('linkGrace'); // used once
  if (!g || !settings || settings.linkGrace === false || !(settings.pinHash || settings.bioId)) return false;
  const away = now - Number(g.at);
  return away >= 0 && away < lockAfter({ lockDelay: settings.lockDelay, viaLink: true });
}
