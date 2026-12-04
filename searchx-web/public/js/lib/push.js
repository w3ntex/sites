// Notifications for the subscriptions (2.8). iOS 16.4+ lets a web app installed on the home screen
// receive notifications. The SearchX server keeps this phone's push address and the list of what it
// follows, checks for new posts every few minutes, and sends a neutral notification ("3 nouveautés"):
// it is shown on the locked screen, so it never says what the posts are.

import { state, onPersist, updateSettings } from '../state.js';
import { INSTALL_ICONS } from '../config.js';
import { allFollows } from '../follows.js';
import { getJSON, sendJSON } from '../api.js';
import { fromB64url } from './backup.js';
import { isStandalone } from './install.js';

export function pushSupported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
}

/** Why notifications can't be turned on here ('' when they can). */
export function pushUnavailable() {
  const ios = typeof navigator !== 'undefined' && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  if (!pushSupported()) {
    return ios && !isStandalone() ? "Installe d'abord SearchX sur l'écran d'accueil (iOS 16.4 ou plus)." : "Ce navigateur ne reçoit pas de notifications.";
  }
  if (Notification.permission === 'denied') return "Notifications refusées : Réglages de l'iPhone → Notifications → SearchX (ou le nom de son icône).";
  return '';
}

function payload(sub) {
  const s = state.settings;
  const icon = (INSTALL_ICONS[s.installIcon] || INSTALL_ICONS.app).icon.replace('-180.png', '-192.png');
  return {
    subscription: sub.toJSON(),
    follows: allFollows().slice(0, 150),
    relay: s.rgRelay || '',
    r34: s.r34key && s.r34user ? { key: s.r34key, user: s.r34user } : null,
    icon
  };
}

function sameKey(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.every((v, i) => v === y[i]);
}

/** From a tap: asks iOS, subscribes this phone, sends what is followed. */
export async function enablePush() {
  const why = pushUnavailable();
  if (why) throw new Error(why);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? "Notifications refusées. Tu peux les autoriser dans les Réglages de l'iPhone." : 'Notifications non autorisées.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await getJSON('api/push/key');
  const key = fromB64url(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another server key (server reset): replaced.
  if (sub && !sameKey(sub.options?.applicationServerKey, key.buffer)) { try { await sub.unsubscribe(); } catch { /* ignore */ } sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await sendJSON('api/push/subscribe', 'POST', payload(sub));
  updateSettings({ push: true });
}

export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      try { await sendJSON('api/push/unsubscribe', 'POST', { endpoint: sub.endpoint }); } catch { /* the server forgets it at the next send */ }
      await sub.unsubscribe();
    }
  } finally {
    updateSettings({ push: false });
  }
}

/** A notification right now, to check that everything works. */
export async function testPush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) throw new Error("Cet iPhone n'est plus abonné : désactive puis réactive les notifications.");
  await sendJSON('api/push/test', 'POST', { endpoint: sub.endpoint });
}

/** Sends the current follows (after a change; once per launch). */
export async function syncPush() {
  if (!state.settings.push || state.decoy || !pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) { updateSettings({ push: false }); return; }
    await sendJSON('api/push/subscribe', 'POST', payload(sub));
  } catch { /* next change, next launch */ }
}

let timer = null;
let started = false;
export function startPushSync() {
  if (started) return;
  started = true;
  onPersist(keys => {
    if (!state.settings.push || state.decoy) return;
    if (keys.includes('xFollows') || keys.includes('follows')) {
      clearTimeout(timer);
      timer = setTimeout(syncPush, 5000);
    }
  });
  if (state.settings.push) setTimeout(syncPush, 12000);
}
