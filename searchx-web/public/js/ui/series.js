// Hstream series (2.8): every episode of a series in order, the ones already opened ticked, "Reprendre"
// at the first one not seen yet, and the series followed (new episodes in the subscriptions).
import { html, useState, useEffect } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { Sheet, Thumb, Spinner, cx } from './common.js';
import { BlurHint, revealThen, isBlurred } from './grid.js';
import { state, closeSheet, toast } from '../state.js';
import { searchSource } from '../api.js';
import { sameSeries, sortEpisodes, episodeNumber, groupSeries, resumeEpisode } from '../series.js';
import { isFollowed, toggleFollowOf } from '../follows.js';
import { seenIds } from '../content.js';
import { openViewer } from './viewer.js';
import { haptic } from '../lib/haptics.js';

export function SeriesSheet({ name, from = null }) {
  const known = () => {
    const pool = [...(state.search.per.hstream?.items || []), ...state.history.map(h => h.item), ...state.favorites, ...(from ? [from] : [])];
    const seen = new Set();
    return sortEpisodes(pool.filter(it => it?.src === 'hstream' && sameSeries(it, name) && !seen.has(it.id) && seen.add(it.id)));
  };
  const [episodes, setEpisodes] = useState(known);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    searchSource('hstream', { q: name, page: 1, sort: 'newest', media: 'all', dur: 'any', hd: 'any', cursor: '', not: [] }, ctrl.signal)
      .then(r => {
        if (ctrl.signal.aborted) return;
        const found = (r.items || []).filter(it => sameSeries(it, name)).map(it => ({ ...it, mode: 'hentai' }));
        const byId = new Map(known().map(e => [e.id, e]));
        for (const e of found) byId.set(e.id, e);
        setEpisodes(sortEpisodes([...byId.values()]));
      })
      .catch(e => { if (!ctrl.signal.aborted) setError(e?.message || 'Hstream ne répond pas.'); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [name]);
  const seen = seenIds();
  const watched = episodes.filter(e => seen.has(e.id)).length;
  const resume = resumeEpisode(episodes, seen);
  const followed = isFollowed('hstream', name);
  const open = (id, close) => { haptic(); close(); setTimeout(() => openViewer(episodes, id), 230); };
  return html`<${Sheet} title=${name} onClose=${closeSheet} tall>${close => html`
    <div class="series-head">
      <div class="series-cover"><${Thumb} src=${episodes[0]?.thumb} /></div>
      <div class="series-meta">
        <p>${episodes.length ? `${episodes.length} épisode${episodes.length > 1 ? 's' : ''} · ${watched} vu${watched > 1 ? 's' : ''}` : loading ? 'Recherche des épisodes…' : 'Aucun épisode trouvé'}</p>
        <div class="series-btns">
          ${resume && html`<button type="button" class="btn small" onClick=${() => open(resume.id, close)}><${Icon} name="play" size=${14} />
            ${watched ? `Reprendre : épisode ${episodeNumber(resume) ?? ''}` : 'Premier épisode'}</button>`}
          <button type="button" class=${cx('btn small', followed ? 'ghost' : '')} onClick=${() => {
            haptic();
            const on = toggleFollowOf('hstream', name, { name, thumb: episodes[0]?.thumb || '', mode: 'hentai' });
            toast(on ? 'Série suivie : ses nouveaux épisodes dans tes abonnements' : 'Série retirée de tes abonnements');
          }}><${Icon} name=${followed ? 'userCheck' : 'userPlus'} size=${14} />${followed ? 'Suivie' : 'Suivre'}</button>
        </div>
      </div>
    </div>
    ${error && !episodes.length ? html`<div class="error-box"><${Icon} name="warn" size=${20} /><p>${error}</p></div>` : null}
    <div class="list-card">
      ${episodes.map(e => html`<button type="button" key=${e.id} class="list-btn" onClick=${revealThen(e.id, () => open(e.id, close))}>
        <div class="list-row media-row">
          <span class="mr-thumb"><${Thumb} src=${e.thumb} /><${BlurHint} id=${e.id} /></span>
          <span class="list-text"><strong>Épisode ${episodeNumber(e) ?? '?'}</strong><small>${e.h >= 2160 ? '4K' : e.h >= 1080 ? 'Full HD' : 'HD'}${e.views ? ` · ${Math.round(e.views / 1000)} k vues` : ''}</small></span>
          ${seen.has(e.id) ? html`<span class="ep-seen"><${Icon} name="check" size=${14} stroke=${3} />Vu</span>` : null}
        </div>
      </button>`)}
      ${loading && html`<div class="list-end"><${Spinner} /></div>`}
    </div>
    <p class="sheet-hint">Un épisode compte comme vu dès que tu l'ouvres dans SearchX.</p>`}<//>`;
}

/** Hstream tab, "Une carte par série": one card per series, with its episode count. */
export function SeriesGrid({ items, onOpen }) {
  const seen = seenIds();
  const groups = groupSeries(items);
  return html`<div class="grid l-grid2">
    ${groups.map(g => {
      const n = g.episodes.filter(e => seen.has(e.id)).length;
      const id = g.cover?.id || g.name;
      return html`<article class=${cx('card', 'c-grid2', isBlurred(id) && 'blurred')} key=${g.name} onClick=${revealThen(id, () => onOpen(g))}>
        <div class="card-thumb"><${Thumb} src=${g.cover?.thumb} /><${BlurHint} id=${id} />
          <span class="badge-dur accent">${g.episodes.length} ép.</span></div>
        <div class="card-body"><h4 class="card-title">${g.name}</h4>
          <div class="card-meta"><span>${n ? `${n} vu${n > 1 ? 's' : ''} sur ${g.episodes.length}` : 'Pas encore vue'}</span></div></div>
      </article>`;
    })}
  </div>`;
}
