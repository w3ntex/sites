import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { Sheet, cx } from './common.js';
import { state, notify, updateSettings, closeSheet, toast, resetEverything, enterDecoy } from '../state.js';
import { hashPin, newSalt, verifyBiometrics, describeAuthError } from '../lib/lock.js';
import { haptic } from '../lib/haptics.js';
import { Petals, isNeon } from './theme.js';
import { CalcLock } from './calc.js';

export function PinPad({ value, length = 4, error = false, onDigit, onDelete, extraKey = null }) {
  return html`<div class="pinpad-wrap">
    <div class=${cx('pin-dots', error && 'shake')}>
      ${Array.from({ length }, (_, i) => html`<span key=${i} class=${cx(i < value.length && 'on')}></span>`)}
    </div>
    <div class="pinpad">
      ${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => html`<button type="button" key=${d} onClick=${() => onDigit(d)}>${d}</button>`)}
      ${extraKey || html`<span></span>`}
      <button type="button" onClick=${() => onDigit('0')}>0</button>
      <button type="button" class="pin-del" aria-label="Effacer" onClick=${onDelete}><${Icon} name="chevronLeft" size=${26} /></button>
    </div>
  </div>`;
}

function unlock() {
  state.locked = false;
  notify();
}

export function LockScreen() {
  const s = state.settings;
  // 2.8: the "Calculatrice" facade, unless asked for the usual screen (long press on its display).
  const [real, setReal] = useState(false);
  if (s.facade && !real) return html`<${CalcLock} onReal=${() => setReal(true)} />`;
  return html`<${SearchXLock} />`;
}

function SearchXLock() {
  const s = state.settings;
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const [showPin, setShowPin] = useState(!s.bioId);
  const [prompting, setPrompting] = useState(false);
  const [msg, setMsg] = useState('');
  const [help, setHelp] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const ctrl = useRef(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  // From a tap, or on its own when the app opens (auto). A previous request can never block a new
  // tap: it is cancelled first. An automatic attempt that iOS refuses (it may want a touch) stays
  // silent: the whole screen remains a tap target.
  const bio = ({ auto = false } = {}) => {
    if (!s.bioId) return;
    try { ctrl.current?.abort(); } catch { /* ignore */ }
    const c = new AbortController();
    ctrl.current = c;
    setMsg('');
    setPrompting(true);
    verifyBiometrics(s.bioId, c.signal)
      .then(ok => { if (ok) unlock(); else if (!auto) setMsg('Face ID a échoué.'); })
      .catch(e => { if (ctrl.current === c && !auto) setMsg(describeAuthError(e)); })
      .finally(() => { if (ctrl.current === c) setPrompting(false); });
    if (!auto) haptic();
  };

  // Face ID straight away when the app opens or comes back to the screen (once each time: never
  // again on its own after a cancel).
  const tried = useRef(false);
  useEffect(() => {
    if (!s.bioId || showPin) return;
    let timer = null;
    const attempt = () => {
      if (document.visibilityState !== 'visible' || tried.current) return;
      tried.current = true;
      clearTimeout(timer);
      timer = setTimeout(() => bio({ auto: true }), 280);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') attempt();
      else { tried.current = false; clearTimeout(timer); }
    };
    attempt();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', attempt);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', attempt);
    };
  }, [showPin]);

  const check = async p => {
    if (await hashPin(p, s.pinSalt) === s.pinHash) { haptic(); unlock(); return; }
    // The decoy code (2.8): the app opens on an empty profile, nothing real is shown.
    if (s.decoyHash && await hashPin(p, s.decoySalt) === s.decoyHash) { haptic(); enterDecoy(); unlock(); return; }
    haptic();
    setError(true);
    setTimeout(() => { setError(false); setPin(''); }, 480);
  };
  const digit = d => {
    if (pin.length >= 4 || error) return;
    haptic();
    const p = pin + d;
    setPin(p);
    if (p.length === 4) check(p);
  };

  const helpPanel = help && html`<div class="lock-help" onClick=${e => e.stopPropagation()}>
    <h3>Impossible d'entrer ?</h3>
    ${s.bioId && html`<button type="button" class="btn" onClick=${() => bio()}><${Icon} name="faceid" size=${18} /> Réessayer Face ID</button>`}
    ${s.pinHash && html`<button type="button" class="btn ghost" onClick=${() => { setHelp(false); setShowPin(true); }}>Utiliser le code SearchX</button>`}
    ${!confirmReset
      ? html`<button type="button" class="btn ghost danger-text" onClick=${() => setConfirmReset(true)}>Réinitialiser SearchX…</button>`
      : html`<div class="reset-confirm">
          <p>Efface tes favoris, playlists, historique et réglages sur ce téléphone, puis rouvre SearchX sans verrouillage. Ta clé Rule34 est gardée. Rien n'est envoyé nulle part.</p>
          <button type="button" class="btn danger" onClick=${() => resetEverything()}>Tout effacer et entrer</button>
          <button type="button" class="btn ghost" onClick=${() => setConfirmReset(false)}>Annuler</button>
        </div>`}
    <button type="button" class="text-btn" onClick=${() => { setHelp(false); setConfirmReset(false); }}>Fermer</button>
  </div>`;

  if (s.bioId && !showPin) {
    return html`<div class="lock-screen">
      ${isNeon() && html`<${Petals} count=${6} />`}
      <button type="button" class="lock-tap" onClick=${() => bio()} aria-label="Déverrouiller avec Face ID">
        <div class="lock-top">
          <div class=${cx('lock-icon big', prompting && 'pulse')}><${Icon} name="faceid" size=${44} stroke=${1.7} /></div>
          ${isNeon() && html`<p class="lock-kicker" lang="ja">ロック中</p>`}
          <h2>SearchX est verrouillé</h2>
          <p class="muted">${prompting ? 'Regarde ton iPhone…' : 'Touche ici pour déverrouiller avec Face ID'}</p>
          ${msg && html`<p class="lock-msg">${msg}</p>`}
        </div>
      </button>
      <div class="lock-links">
        ${s.pinHash && html`<button type="button" class="text-btn" onClick=${() => { haptic(); setShowPin(true); }}>Utiliser le code</button>`}
        <button type="button" class="text-btn muted-btn" onClick=${() => { haptic(); setHelp(true); }}>Impossible d'entrer ?</button>
      </div>
      ${helpPanel}
    </div>`;
  }

  return html`<div class="lock-screen">
    ${isNeon() && html`<${Petals} count=${6} />`}
    <div class="lock-top">
      <div class="lock-icon"><${Icon} name="lock" size=${26} /></div>
      ${isNeon() && html`<p class="lock-kicker" lang="ja">ロック中</p>`}
      <h2>SearchX est verrouillé</h2>
      <p class="muted">Entre ton code${s.bioId ? ' ou utilise Face ID' : ''}</p>
      ${msg && html`<p class="lock-msg">${msg}</p>`}
    </div>
    <${PinPad} value=${pin} error=${error} onDigit=${digit} onDelete=${() => { haptic(); setPin(pin.slice(0, -1)); }}
      extraKey=${s.bioId ? html`<button type="button" class="pin-bio" aria-label="Face ID" onClick=${() => bio()}><${Icon} name="faceid" size=${30} /></button>` : null} />
    <div class="lock-links">
      <button type="button" class="text-btn muted-btn" onClick=${() => { haptic(); setHelp(true); }}>Code oublié ?</button>
    </div>
    ${helpPanel}
  </div>`;
}

/** target 'decoy' (2.8): the second code, which opens an empty profile. */
export function PinSetupSheet({ target = 'pin' } = {}) {
  const decoy = target === 'decoy';
  const [step, setStep] = useState('new');
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const digit = async (d, close) => {
    if (pin.length >= 4 || error) return;
    haptic();
    const p = pin + d;
    setPin(p);
    if (p.length < 4) return;
    if (step === 'new') {
      setTimeout(() => { setFirst(p); setPin(''); setStep('confirm'); }, 180);
      return;
    }
    if (p !== first) {
      setError(true);
      setTimeout(() => { setError(false); setPin(''); setFirst(''); setStep('new'); toast('Les codes ne correspondent pas.'); }, 480);
      return;
    }
    const s = state.settings;
    // The two codes must differ (each opens its own profile).
    const other = decoy ? (s.pinHash && await hashPin(p, s.pinSalt) === s.pinHash) : (s.decoyHash && await hashPin(p, s.decoySalt) === s.decoyHash);
    if (other) {
      setError(true);
      setTimeout(() => { setError(false); setPin(''); setFirst(''); setStep('new'); toast(decoy ? 'Choisis un autre code que ton code SearchX.' : 'Ce code est déjà ton code leurre.'); }, 480);
      return;
    }
    const salt = newSalt();
    if (decoy) updateSettings({ decoySalt: salt, decoyHash: await hashPin(p, salt) });
    else updateSettings({ pinSalt: salt, pinHash: await hashPin(p, salt) });
    toast(decoy ? 'Code leurre activé : il ouvre SearchX vide' : 'Code activé');
    close();
  };
  const title = decoy ? (step === 'new' ? 'Choisis le code leurre' : 'Confirme le code leurre') : (step === 'new' ? 'Choisis un code à 4 chiffres' : 'Confirme le code');
  return html`<${Sheet} title=${title} onClose=${closeSheet}>
    ${close => html`<${PinPad} value=${pin} error=${error} onDigit=${d => digit(d, close)} onDelete=${() => setPin(pin.slice(0, -1))} />`}
  <//>`;
}
