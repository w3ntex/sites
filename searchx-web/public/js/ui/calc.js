// "Calculatrice" facade (2.8): the lock screen is a working calculator, like the iPhone's. The SearchX
// code then "=" opens the app (the decoy code opens the empty profile). A long press on "=" asks for
// Face ID (its iOS window shows the site's address, so it never appears by itself). A long press on the
// display goes to the usual SearchX lock screen (forgotten code).
import { html, useState, useRef } from '../../vendor/preact-htm.mjs';
import { cx } from './common.js';
import { state, notify, enterDecoy } from '../state.js';
import { calcInit, press as calcPress, displayText, clearLabel } from '../lib/calc.js';
import { hashPin, verifyBiometrics } from '../lib/lock.js';

const ROWS = [
  [['clear', 'fn'], ['±', 'fn'], ['%', 'fn'], ['÷', 'op']],
  [['7'], ['8'], ['9'], ['×', 'op']],
  [['4'], ['5'], ['6'], ['−', 'op']],
  [['1'], ['2'], ['3'], ['+', 'op']],
  [['0', 'zero'], [','], ['=', 'op']]
];

function unlock() {
  state.locked = false;
  notify();
}

/**
 * Long press, acted on when the finger lifts: iOS only lets Face ID start from a real gesture
 * (the release counts, a timer while the finger is down does not).
 */
function useHoldRelease(ms, onHold) {
  const t0 = useRef(0);
  const fired = useRef(false);
  return {
    handlers: {
      onPointerDown: () => { fired.current = false; t0.current = Date.now(); },
      onPointerUp: () => { if (t0.current && Date.now() - t0.current >= ms) { fired.current = true; onHold(); } t0.current = 0; },
      onPointerCancel: () => { t0.current = 0; },
      onContextMenu: e => e.preventDefault()
    },
    consumed: () => { const f = fired.current; fired.current = false; return f; }
  };
}

/** Long press without the click that follows it. */
function useHold(ms, onHold) {
  const t = useRef(null);
  const fired = useRef(false);
  const cancel = () => { clearTimeout(t.current); t.current = null; };
  return {
    handlers: {
      onPointerDown: () => { fired.current = false; cancel(); t.current = setTimeout(() => { fired.current = true; onHold(); }, ms); },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: e => e.preventDefault()
    },
    consumed: () => { const f = fired.current; fired.current = false; return f; }
  };
}

/** The calculator's face (also the picture shown in the app switcher). */
export function CalcFace({ st = calcInit(), onKey = null, displayHold = null, eqHold = null }) {
  const text = displayText(st.cur);
  const size = text.length > 11 ? 'xs' : text.length > 9 ? 's' : text.length > 7 ? 'm' : '';
  return html`<div class="calc" aria-label="Calculatrice">
    <div class="calc-display" ...${displayHold || {}}><span class=${cx('calc-num', size)}>${text}</span></div>
    <div class="calc-keys">
      ${ROWS.flat().map(([k, kind]) => {
        const label = k === 'clear' ? clearLabel(st) : k;
        const on = kind === 'op' && k !== '=' && st.op === k && st.fresh;
        return html`<button type="button" key=${k} class=${cx('calc-key', kind || 'num', on && 'on')}
          ...${k === '=' && eqHold ? eqHold : {}} onClick=${onKey ? () => onKey(k === 'clear' ? label : k) : undefined}
          tabIndex=${onKey ? 0 : -1}>${label}</button>`;
      })}
    </div>
  </div>`;
}

export function CalcLock({ onReal }) {
  const s = state.settings;
  const [st, setSt] = useState(calcInit);
  const busy = useRef(false);
  const faceId = () => {
    if (!s.bioId || busy.current) return;
    busy.current = true;
    verifyBiometrics(s.bioId).then(ok => { if (ok) unlock(); }).catch(() => {}).finally(() => { busy.current = false; });
  };
  const eq = useHoldRelease(600, faceId);
  const disp = useHold(1300, onReal);
  const onKey = async key => {
    if (key === '=' && eq.consumed()) return;
    const { st: next, code } = calcPress(st, key);
    setSt(next);
    if (!code) return;
    if (s.pinHash && await hashPin(code, s.pinSalt) === s.pinHash) { unlock(); return; }
    if (s.decoyHash && await hashPin(code, s.decoySalt) === s.decoyHash) { enterDecoy(); unlock(); }
  };
  return html`<div class="lock-screen calc-screen">
    <${CalcFace} st=${st} onKey=${onKey} displayHold=${disp.handlers} eqHold=${eq.handlers} />
  </div>`;
}
