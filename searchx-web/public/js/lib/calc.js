// Calculator behind the "Calculatrice" facade (2.8): it really calculates, like the iPhone's. Typing the
// SearchX code then "=" (no operation in progress) is how the app opens: `press` hands the typed digits
// back as `code` at that moment, and the lock screen checks them.

const MAX_DIGITS = 9;

export function calcInit() {
  return { cur: '0', acc: null, op: null, fresh: true, typed: '', error: false, lastOp: null, lastArg: null };
}

const num = s => Number(String(s).replace(',', '.'));

function apply(a, op, b) {
  switch (op) {
    case '+': return a + b;
    case '−': return a - b;
    case '×': return a * b;
    case '÷': return b === 0 ? NaN : a / b;
    default: return b;
  }
}

/** A result as the display shows it (9 significant digits at most, then 1,2e9 style). */
export function formatNumber(n) {
  if (!Number.isFinite(n)) return 'Erreur';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e9 || abs < 1e-8) {
    const [m, e] = n.toExponential(5).split('e');
    return `${String(Number(m))}e${Number(e)}`;
  }
  return String(Number(n.toPrecision(MAX_DIGITS)));
}

/** "1234567.5" → "1 234 567,5" (French display). */
export function displayText(cur) {
  const s = String(cur);
  if (s === 'Erreur' || s.includes('e')) return s.replace('.', ',');
  const neg = s.startsWith('-');
  const [int, dec] = (neg ? s.slice(1) : s).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '-' : ''}${grouped}${dec !== undefined ? `,${dec}` : ''}`;
}

const digitsIn = s => String(s).replace(/[^0-9]/g, '').length;

/** One key. Returns { st, code } — code: digits typed then "=" with nothing to compute (the lock checks them). */
export function press(prev, key) {
  let st = prev.error && key !== 'AC' && key !== 'C' ? calcInit() : { ...prev };
  let code = null;
  if (/^[0-9]$/.test(key)) {
    if (st.fresh) { st.cur = key; st.fresh = false; }
    else if (st.cur === '0') st.cur = key;
    else if (st.cur === '-0') st.cur = `-${key}`;
    else if (digitsIn(st.cur) < MAX_DIGITS) st.cur += key;
    st.typed = (st.typed + key).slice(-12);
  } else if (key === ',') {
    if (st.fresh) { st.cur = '0.'; st.fresh = false; }
    else if (!st.cur.includes('.')) st.cur += '.';
    st.typed += ',';
  } else if (['+', '−', '×', '÷'].includes(key)) {
    if (st.op && !st.fresh) {
      const r = apply(st.acc, st.op, num(st.cur));
      if (!Number.isFinite(r)) return { st: { ...calcInit(), cur: 'Erreur', error: true }, code };
      st.acc = r;
      st.cur = formatNumber(r);
    } else if (!st.op) {
      st.acc = num(st.cur);
    }
    st.op = key;
    st.fresh = true;
    st.typed = '';
  } else if (key === '=') {
    if (!st.op && /^\d{4,8}$/.test(st.typed)) code = st.typed;
    if (st.op) {
      const b = num(st.cur);
      const r = apply(st.acc, st.op, b);
      if (!Number.isFinite(r)) return { st: { ...calcInit(), cur: 'Erreur', error: true }, code };
      st = { ...st, cur: formatNumber(r), lastOp: st.op, lastArg: b, acc: null, op: null, fresh: true };
    } else if (st.lastOp) {
      const r = apply(num(st.cur), st.lastOp, st.lastArg);
      if (!Number.isFinite(r)) return { st: { ...calcInit(), cur: 'Erreur', error: true }, code };
      st = { ...st, cur: formatNumber(r), fresh: true };
    } else {
      st.fresh = true;
    }
    st.typed = '';
  } else if (key === 'AC') {
    st = calcInit();
  } else if (key === 'C') {
    st = { ...st, cur: '0', fresh: true, typed: '', error: false };
  } else if (key === '±') {
    st.cur = st.cur.startsWith('-') ? st.cur.slice(1) : `-${st.cur}`;
    st.typed += '±';
  } else if (key === '%') {
    st.cur = formatNumber(num(st.cur) / 100);
    st.fresh = true;
    st.typed += '%';
  }
  return { st, code };
}

/** "AC" until something is typed, then "C" (clears the number being typed), like the iPhone. */
export function clearLabel(st) {
  return !st.fresh && st.cur !== '0' ? 'C' : 'AC';
}
