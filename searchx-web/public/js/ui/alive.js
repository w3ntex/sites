// Favoris → Vérifier les favoris (2.8): finds the saved results that were deleted from their site and
// offers to remove them. Nothing is removed without a tap, and unclear answers are never "deleted".
import { html, useState, useEffect } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { Sheet, Thumb, SourceBadge, cx } from './common.js';
import { state, closeSheet, toast } from '../state.js';
import { SOURCES } from '../config.js';
import { checkAlive } from '../api.js';
import { favoritesOf, removeFavorites } from '../library.js';
import { runSearch } from '../search.js';
import { haptic } from '../lib/haptics.js';

const PARALLEL = 4;

function searchAgain(it) {
  if (it.src === 'x' && it.user) return { q: `@${it.user}`, tab: 'x' };
  const words = String(it.title || '').replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 5).join(' ');
  return words ? { q: words, tab: it.src } : null;
}

export function AliveSheet() {
  const [favs] = useState(() => favoritesOf());
  const [st, setSt] = useState({ done: 0, dead: [], unknown: 0, running: favs.length > 0 });
  const [picked, setPicked] = useState(new Set());
  useEffect(() => {
    if (!favs.length) return;
    let live = true;
    const ctrl = new AbortController();
    let next = 0;
    let done = 0;
    let unknown = 0;
    const dead = [];
    const work = async () => {
      while (live && next < favs.length) {
        const it = favs[next++];
        let r = 'unknown';
        try { r = await checkAlive(it, ctrl.signal); } catch { r = 'unknown'; }
        if (!live) return;
        done++;
        if (r === 'dead') dead.push(it);
        else if (r === 'unknown') unknown++;
        setSt({ done, dead: dead.slice(), unknown, running: done < favs.length });
      }
    };
    Promise.all(Array.from({ length: Math.min(PARALLEL, favs.length) }, work)).then(() => {
      if (!live) return;
      setSt({ done, dead: dead.slice(), unknown, running: false });
      setPicked(new Set(dead.map(d => d.id)));
    });
    return () => { live = false; ctrl.abort(); };
  }, []);
  const toggle = id => {
    haptic();
    const n = new Set(picked);
    if (n.has(id)) n.delete(id); else n.add(id);
    setPicked(n);
  };
  const pct = favs.length ? Math.round((st.done / favs.length) * 100) : 100;
  return html`<${Sheet} title="Vérifier les favoris" onClose=${closeSheet} tall>${close => html`
    ${!favs.length ? html`<p class="sheet-text">Aucun favori dans ce mode.</p>` : html`
      <p class="sheet-text">${st.running
        ? `Vérification… ${st.done} / ${favs.length}`
        : st.dead.length ? `${st.dead.length} favori${st.dead.length > 1 ? 's ont' : ' a'} été supprimé${st.dead.length > 1 ? 's' : ''} de leur site.` : 'Tous tes favoris sont encore en ligne.'}
        ${!st.running && st.unknown ? html`<br /><span class="muted">${st.unknown} n'ont pas pu être vérifiés (site bloqué ou trop lent) : ils sont gardés.</span>` : null}</p>
      <div class="progress" aria-hidden="true"><i style=${`width:${pct}%`}></i></div>
      ${st.dead.length ? html`<div class="list-card">
        ${st.dead.map(it => {
          const again = searchAgain(it);
          return html`<div class="list-row media-row" key=${it.id}>
            <button type="button" class=${cx('check', picked.has(it.id) && 'on')} aria-label="Choisir" onClick=${() => toggle(it.id)}>
              ${picked.has(it.id) && html`<${Icon} name="check" size=${14} stroke=${3} />`}</button>
            <span class="mr-thumb small"><${Thumb} src=${it.thumb} fallback=${it.thumb2} /></span>
            <span class="list-text"><strong class="two">${it.title}</strong>
              <small><${SourceBadge} src=${it.src} small /> ${SOURCES[it.src]?.name || ''}</small></span>
            ${again && html`<button type="button" class="icon-btn subtle" aria-label="Chercher à nouveau" onClick=${() => {
              haptic(); close(); state.tab = 'search'; runSearch(again.q, { tab: again.tab });
            }}><${Icon} name="search" size=${16} /></button>`}
          </div>`;
        })}
      </div>
      <div class="sheet-buttons col">
        <button type="button" class="btn danger" disabled=${!picked.size || st.running} onClick=${() => {
          haptic();
          const n = removeFavorites([...picked]);
          toast(`${n} favori${n > 1 ? 's' : ''} retiré${n > 1 ? 's' : ''}`);
          close();
        }}>Retirer ${picked.size} favori${picked.size > 1 ? 's' : ''}</button>
      </div>` : null}
      <p class="sheet-hint">Le serveur SearchX demande à chaque site si le contenu existe encore. Seul un « supprimé » clair compte.</p>`}`}<//>`;
}
