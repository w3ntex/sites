import { html, useState } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { EmptyState, Thumb, SwipeRow, SourceBadge, SelectBar, cx } from './common.js';
import { BlurHint, revealThen } from './grid.js';
import { openViewer } from './viewer.js';
import { state, openSheet, toast } from '../state.js';
import { deleteHistory, deleteHistoryMany, clearHistory, clearHistorySince, historyOf, addFavorites } from '../library.js';
import { modeOf, MODES } from '../config.js';
import { FilterField } from './library-tab.js';
import { haptic } from '../lib/haptics.js';
import { dayKey, dayLabel, time, duration, watched } from '../lib/format.js';
import { SOURCES } from '../config.js';

const CLEAR_OPTIONS = [['hour', 'La dernière heure'], ['day', "Aujourd'hui"], ['all', "Tout l'historique"]];

export function HistoryTab() {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(null); // multi-select (2.8): a Set of history entries
  const query = q.trim().toLowerCase();
  const mode = modeOf(state.settings);
  const mine = historyOf(mode); // the other mode's history stays out of sight
  const entries = query
    ? mine.filter(e => `${e.item.title} ${(e.item.by || []).join(' ')} ${SOURCES[e.item.src]?.name || ''}`.toLowerCase().includes(query))
    : mine;
  const groups = [];
  let current = null;
  for (const e of entries) {
    const k = dayKey(e.at);
    if (!current || current.key !== k) { current = { key: k, label: dayLabel(e.at), entries: [] }; groups.push(current); }
    current.entries.push(e);
  }
  const confirmClear = () => openSheet('options', {
    title: 'Effacer…', key: 'clearhist', value: null, options: CLEAR_OPTIONS,
    onPick: v => {
      if (v === 'all') setTimeout(() => openSheet('confirm', {
        title: `Effacer l'historique du mode ${MODES[mode].label.toLowerCase()} ?`, text: `${mine.length} élément${mine.length > 1 ? 's' : ''} seront supprimés. C'est définitif.`,
        confirm: "Effacer l'historique", onConfirm: () => clearHistory(mode)
      }), 240);
      else {
        const since = v === 'hour' ? Date.now() - 3600 * 1000 : new Date().setHours(0, 0, 0, 0);
        clearHistorySince(since);
      }
    }
  });
  return html`<div class="tab">
    <header class="topbar plain">
      <div class="title-row">
        <h1 class="page-title" data-jp="履歴">Historique</h1>
        <div class="title-actions">
          ${mine.length ? html`<button type="button" class="text-btn" onClick=${() => { haptic(); setSelected(selected ? null : new Set()); }}>${selected ? 'OK' : 'Sélectionner'}</button>` : null}
          ${mine.length && !selected ? html`<button type="button" class="text-btn danger" onClick=${() => { haptic(); confirmClear(); }}>Effacer</button>` : null}
        </div>
      </div>
      ${mine.length ? html`<${FilterField} value=${q} onInput=${setQ} placeholder="Chercher dans l'historique" />` : null}
    </header>
    <main class="content">
      ${!entries.length ? html`<${EmptyState} icon="history" title=${query ? 'Aucun résultat' : 'Historique vide'}
          text=${query ? "Rien dans l'historique ne correspond." : 'Tout ce que tu ouvres apparaîtra ici, classé par jour.'} />`
        : groups.map(g => html`<section class="day" key=${g.key}>
          <h3 class="day-title">${g.label}</h3>
          <div class="list-card">
            ${g.entries.map(e => html`<${SwipeRow} key=${e.hid} onDelete=${() => deleteHistory(e.hid)}>
              <button type="button" class=${cx('list-btn', selected?.has(e.hid) && 'picked')} onClick=${selected ? () => {
                haptic();
                const n = new Set(selected);
                if (n.has(e.hid)) n.delete(e.hid); else n.add(e.hid);
                setSelected(n);
              } : revealThen(e.item.id, () => { haptic(); openViewer(g.entries.map(x => x.item), e.item.id); })}>
                <div class="list-row media-row">
                  ${selected && html`<span class=${cx('check', selected.has(e.hid) && 'on')}>${selected.has(e.hid) && html`<${Icon} name="check" size=${14} stroke=${3} />`}</span>`}
                  <span class="mr-thumb"><${Thumb} src=${e.item.thumb} fallback=${e.item.thumb2} /><${BlurHint} id=${e.item.id} />
                    <em>${e.item.type === 'video' ? duration(e.item.dur) : e.item.type === 'gif' ? 'GIF' : 'IMG'}</em></span>
                  <span class="list-text"><strong class="two">${e.item.title}</strong>
                    <small><${SourceBadge} src=${e.item.src} small /> ${SOURCES[e.item.src]?.name || ''} · ${time(e.at)}${e.watched ? ` · ${watched(e.watched)}` : ''}</small></span>
                </div>
              </button>
            <//>`)}
          </div>
        </section>`)}
      ${entries.length && !selected ? html`<p class="list-end muted"><${Icon} name="hand" size=${14} /> Glisse une ligne vers la gauche pour la supprimer.</p>` : null}
    </main>
    ${selected && html`<${SelectBar} count=${selected.size} total=${entries.length}
      onAll=${() => setSelected(selected.size === entries.length ? new Set() : new Set(entries.map(e => e.hid)))}
      actions=${[
        { label: 'Favoris', icon: 'heart', run: () => { const n = addFavorites(entries.filter(e => selected.has(e.hid)).map(e => e.item)); toast(n ? `${n} ajouté${n > 1 ? 's' : ''} aux favoris` : 'Déjà dans tes favoris'); setSelected(null); } },
        { label: 'Playlist', icon: 'listPlus', run: () => openSheet('playlist', { items: entries.filter(e => selected.has(e.hid)).map(e => e.item) }) },
        { label: 'Supprimer', icon: 'trash', danger: true, run: () => { const n = selected.size; deleteHistoryMany([...selected]); toast(`${n} élément${n > 1 ? 's' : ''} supprimé${n > 1 ? 's' : ''}`); setSelected(null); } }
      ]} />`}
  </div>`;
}
