import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.mjs';
import { Icon } from './icons.js';
import { useXUserSuggestions, XUserRow } from './xusers.js';
import { XShareSheet, XShareEntry } from './xshare.js';
import { Sheet, Switch, SourceBadge, Thumb, Spinner, cx } from './common.js';
import { state, closeSheet, openSheet, toast, notify, updateSettings } from '../state.js';
import { SOURCES, SOURCE_ORDER, MEDIA_OPTIONS, DUR_OPTIONS, HD_OPTIONS, SORT_OPTIONS, LAYOUTS, siteSearchUrl, modeOf, modeSources, xAppUrl } from '../config.js';
import {
  setFilters, resetFilters, toggleCreator, clearCreators, showOnlyCreator, retrySource, runSearch, disableSources,
  isFollowing, toggleFollow, setHideSeen, findFullVideo, fullVideoSites
} from '../search.js';
import { credits, creditSearch, ROLE_LABEL, fullVideoQuery, lensUrl } from '../find.js';
import { toggleFavorite, isFavorite, addToPlaylist, addManyToPlaylist, createPlaylist, playlistsOf } from '../library.js';
import { downloadUrl } from '../api.js';
import { haptic } from '../lib/haptics.js';
import { relatedQuery } from '../related.js';
import { isFollowed, toggleFollowOf, followsOf, followName, FOLLOW_LABEL } from '../follows.js';
import { hideItem, hideCreator, isCreatorHidden, addExcludedWord, removeExcludedWord, unhideCreator, clearHiddenItems } from '../content.js';
import { isOffline, canKeepOffline, keepOffline, removeOffline } from '../lib/offline.js';
import { pinFor, togglePin } from '../pins.js';
import { SeriesSheet } from './series.js';
import { AliveSheet } from './alive.js';

/** Single-choice list (filters, lock delay…). */
function OptionsSheet({ title, options, value, onPick }) {
  return html`<${Sheet} title=${title} onClose=${closeSheet}>${close => html`
    <div class="options">
      ${options.map(([v, label]) => html`<button type="button" key=${String(v)} class=${cx('option', v === value && 'on')}
        onClick=${() => { haptic(); onPick(v); close(); }}>
        <span>${label}</span>${v === value && html`<${Icon} name="check" size=${20} />`}
      </button>`)}
    </div>`}<//>`;
}

function SourcesSheet() {
  const f = state.filters;
  const list = modeSources(modeOf(state.settings));
  const toggle = src => {
    const sources = f.sources.includes(src) ? f.sources.filter(s => s !== src) : [...f.sources, src];
    setFilters({ sources: SOURCE_ORDER.filter(s => sources.includes(s)) });
  };
  return html`<${Sheet} title="Sources" onClose=${closeSheet}>
    <div class="options">
      ${list.map(src => html`<div class="option static" key=${src}>
        <${SourceBadge} src=${src} />
        <span class="grow">${SOURCES[src].name}</span>
        <${Switch} checked=${f.sources.includes(src)} onChange=${() => toggle(src)} label=${SOURCES[src].name} />
      </div>`)}
    </div>
    <div class="sheet-buttons">
      <button type="button" class="btn ghost" onClick=${() => setFilters({ sources: [...new Set([...f.sources, ...list])] })}>Tout activer</button>
      <button type="button" class="btn ghost" onClick=${() => setFilters({ sources: f.sources.filter(s => !list.includes(s)) })}>Tout désactiver</button>
    </div>
  <//>`;
}

function CreatorsSheet() {
  const [q, setQ] = useState('');
  const S = state.search;
  const list = q.trim() ? S.creators.filter(c => c.key.includes(q.trim().toLowerCase())) : S.creators;
  return html`<${Sheet} title=${`Créateurs (${S.creators.length})`} onClose=${closeSheet} tall
    actions=${S.selectedCreators.length ? html`<button type="button" class="text-btn" onClick=${() => clearCreators()}>Tout afficher</button>` : null}>
    ${close => html`
    <div class="sheet-search">
      <${Icon} name="search" size=${16} />
      <input type="search" placeholder="Chercher un créateur" value=${q} onInput=${e => setQ(e.currentTarget.value)}
        autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" />
    </div>
    <div class="creator-list">
      ${list.map(c => {
        const on = S.selectedCreators.includes(c.key);
        return html`<div class=${cx('creator-row', on && 'on')} key=${c.key}>
          <button type="button" class="creator-main" onClick=${() => { haptic(); toggleCreator(c.key); }}>
            <span class="avatar"><${Thumb} src=${c.thumb} /></span>
            <span class="creator-text">
              <span class="creator-name">${c.name}</span>
              <span class="creator-sub">${c.sources.map(s => html`<${SourceBadge} src=${s} small key=${s} />`)}
                ${c.count} résultat${c.count > 1 ? 's' : ''}</span>
            </span>
            <span class=${cx('check', on && 'on')}>${on && html`<${Icon} name="check" size=${14} stroke=${3} />`}</span>
          </button>
          <button type="button" class="icon-btn subtle" aria-label="Rechercher ce créateur"
            onClick=${() => { close(); runSearch(c.name.replace(/^[@]|^u\//, '')); }}>
            <${Icon} name="search" size=${18} />
          </button>
        </div>`;
      })}
      ${!list.length && html`<p class="muted center pad">Aucun créateur trouvé.</p>`}
    </div>
    <p class="sheet-hint">Touche un créateur pour filtrer (plusieurs possibles). La loupe lance une nouvelle recherche sur son nom.</p>
    `}
  <//>`;
}

function ItemActionsSheet({ item }) {
  const fav = isFavorite(item.id);
  const dl = downloadUrl(item);
  const xUser = item.src === 'x' ? (item.user || String(item.by?.[0] || '').replace(/^@/, '')) : null;
  const following = xUser && isFollowing(xUser);
  const related = relatedQuery(item);
  const creator = item.by?.[0] ? String(item.by[0]) : (xUser ? `@${xUser}` : '');
  const kept = isOffline(item.id);
  const job = state.jobs[item.id];
  // 2.8.3: the credited names (a search of their own on every site), the full video, Google Lens.
  const cs = credits(item);
  const named = cs.filter(c => c.role === cs[0].role).map(c => c.name).slice(0, 3);
  const moreWith = cs.map(c => ({ c, s: creditSearch(c, item) }))
    .filter(x => x.s && !(item.src === 'redgifs' && x.c.role === 'creator')).slice(0, 3);
  const full = Boolean(fullVideoQuery(item)) && fullVideoSites().length > 0;
  const lens = lensUrl(item);
  // "Seulement …" filters the search: only for a result of the search on screen.
  const inSearch = Boolean(state.search.per[item.src]?.items?.some(i => i.id === item.id));
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ url: item.url });
      else { await navigator.clipboard.writeText(item.url); toast('Lien copié'); }
    } catch { /* cancelled */ }
  };
  const go = (fn, close) => { state.viewer = null; state.tab = 'search'; close(); fn(); };
  // Follow (2.8): a RedGIFs creator, a Danbooru artist, an Hstream series.
  const follow = item.src === 'redgifs' && item.by?.[0] ? { src: 'redgifs', key: item.by[0], label: `${item.by[0]} sur RedGIFs`, thumb: item.thumb }
    : item.src === 'danbooru' && item.by?.[0] ? { src: 'danbooru', key: item.by[0], label: `l'artiste ${item.by[0]}`, thumb: item.thumb }
      : item.src === 'hstream' && item.by?.[0] ? { src: 'hstream', key: item.by[0], label: `la série ${item.by[0]}`, thumb: item.thumb } : null;
  const followed = follow && isFollowed(follow.src, follow.key);
  return html`<${Sheet} title=${null} onClose=${closeSheet}>${close => html`
    <div class="action-head">
      <div class="action-thumb"><${Thumb} src=${item.thumb} fallback=${item.thumb2} /></div>
      <div class="action-title">
        <strong>${item.title}</strong>
        <span>${SOURCES[item.src]?.name || item.src}${cs.length ? ` · ${ROLE_LABEL[cs[0].role] ? `${ROLE_LABEL[cs[0].role]} ` : ''}${named.join(', ')}` : ''}</span>
      </div>
    </div>
    <div class="actions">
      <button type="button" class="action" onClick=${() => { toggleFavorite(item); close(); }}>
        <${Icon} name=${fav ? 'heartFill' : 'heart'} /><span>${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}</span>
      </button>
      <button type="button" class="action" onClick=${() => openSheet('playlist', { item })}>
        <${Icon} name="listPlus" /><span>Ajouter à une playlist…</span>
      </button>
      ${related && html`<button type="button" class="action" onClick=${() => go(() => runSearch(related, { tab: item.src }), close)}>
        <${Icon} name="wand" /><span>Plus comme ça</span>
      </button>`}
      ${moreWith.map(({ c, s }) => html`<button type="button" class="action" key=${`w-${c.name}`} onClick=${() => go(() => runSearch(s.q, { tab: s.tab }), close)}>
        <${Icon} name=${c.role === 'star' ? 'star' : 'search'} /><span>${s.label}${s.tab ? '' : html` <small class="action-sub">tous les sites</small>`}</span>
      </button>`)}
      ${full && html`<button type="button" class="action" onClick=${() => go(() => findFullVideo(item), close)}>
        <${Icon} name="film" /><span>Trouver la vidéo complète</span>
      </button>`}
      ${lens && html`<a class="action" href=${lens} target="_blank" rel="noopener noreferrer" onClick=${() => close()}>
        <${Icon} name="lens" /><span>Recherche par image <small class="action-sub">Google Lens</small></span>
      </a>`}
      ${xUser ? html`<button type="button" class="action" onClick=${() => go(() => runSearch(`@${xUser}`, { tab: 'x' }), close)}>
          <${Icon} name="at" /><span>Voir le compte @${xUser}</span>
        </button>
        <button type="button" class="action" onClick=${() => { toast(toggleFollow({ user: xUser }) ? `@${xUser} suivi` : `@${xUser} n'est plus suivi`); close(); }}>
          <${Icon} name=${following ? 'userCheck' : 'userPlus'} /><span>${following ? `Ne plus suivre @${xUser}` : `Suivre @${xUser}`}</span>
        </button>
        <a class="action" href=${xAppUrl({ tweet: item.tweet })} onClick=${() => close()}>
          <${Icon} name="external" /><span>Ouvrir dans l'app X (ton compte)</span>
        </a>`
      : (inSearch ? item.by || [] : []).slice(0, 3).map(name => html`<button type="button" class="action" key=${name}
        onClick=${() => { showOnlyCreator(name); state.viewer = null; state.tab = 'search'; close(); }}>
        <${Icon} name="user" /><span>Seulement ${name}</span>
      </button>`)}
      ${item.src === 'redgifs' && item.by?.[0] && html`<button type="button" class="action" onClick=${() => go(() => runSearch(`@${item.by[0]}`, { tab: 'redgifs' }), close)}>
        <${Icon} name="user" /><span>Tout de ${item.by[0]}</span>
      </button>`}
      ${item.src === 'hstream' && item.by?.[0] && html`<button type="button" class="action" onClick=${() => openSheet('series', { name: item.by[0], from: item })}>
        <${Icon} name="stack" /><span>Tous les épisodes de la série</span>
      </button>`}
      ${follow && html`<button type="button" class="action" onClick=${() => {
        const on = toggleFollowOf(follow.src, follow.key, { name: follow.key, thumb: follow.thumb });
        toast(on ? 'Ajouté à tes abonnements (Accueil)' : 'Retiré de tes abonnements');
        close();
      }}><${Icon} name=${followed ? 'userCheck' : 'userPlus'} /><span>${followed ? `Ne plus suivre ${follow.label}` : `Suivre ${follow.label}`}</span></button>`}
      ${kept ? html`<button type="button" class="action" onClick=${() => { removeOffline(item.id); toast('Retiré du hors-ligne'); close(); }}>
          <${Icon} name="trash" /><span>Retirer du hors-ligne</span></button>`
        : job != null ? html`<div class="action static"><${Spinner} size=${18} /><span>Mise hors ligne… ${Math.round(job * 100)} %</span></div>`
          : canKeepOffline(item) ? html`<button type="button" class="action" onClick=${() => { keepOffline(item); close(); }}>
            <${Icon} name="offline" /><span>Garder hors ligne (dans l'app)</span></button>` : null}
      ${dl && html`<a class="action" href=${dl} download onClick=${() => { toast('Téléchargement…'); close(); }}>
        <${Icon} name="download" /><span>Télécharger le fichier</span>
      </a>`}
      <button type="button" class="action" onClick=${() => { share(); close(); }}>
        <${Icon} name="share" /><span>Partager le lien</span>
      </button>
      <a class="action" href=${item.url} target="_blank" rel="noopener noreferrer" onClick=${() => close()}>
        <${Icon} name="external" /><span>Ouvrir sur ${SOURCES[item.src]?.name || 'le site'}</span>
      </a>
    </div>
    <div class="actions danger-actions">
      <button type="button" class="action" onClick=${() => { close(); hideItem(item); }}>
        <${Icon} name="eyeOff" /><span>Pas intéressé (masquer)</span>
      </button>
      ${creator && !isCreatorHidden(creator) && html`<button type="button" class="action" onClick=${() => { close(); hideCreator(creator, item.src); }}>
        <${Icon} name="ban" /><span>Masquer ${creator} partout</span>
      </button>`}
    </div>`}<//>`;
}

function PlaylistSheet({ item, items = null }) {
  const [name, setName] = useState('');
  const many = items && items.length ? items : null;
  const add = pid => (many ? addManyToPlaylist(pid, many) > 0 : addToPlaylist(pid, item));
  const create = close => {
    const p = createPlaylist(name);
    add(p.id);
    if (many) state.selection = null;
    close();
  };
  return html`<${Sheet} title=${many ? `Ajouter ${many.length} élément${many.length > 1 ? 's' : ''} à une playlist` : 'Ajouter à une playlist'} onClose=${closeSheet}>${close => html`
    <form class="inline-form" onSubmit=${e => { e.preventDefault(); if (name.trim()) create(close); }}>
      <input type="text" placeholder="Nouvelle playlist" value=${name} onInput=${e => setName(e.currentTarget.value)} maxlength="60" />
      <button type="submit" class="btn small" disabled=${!name.trim()}>Créer</button>
    </form>
    <div class="options">
      ${playlistsOf().map(p => {
        const has = !many && p.items.some(i => i.id === item.id);
        return html`<button type="button" key=${p.id} class=${cx('option', has && 'on')} onClick=${() => { if (add(p.id) || many) close(); }}>
          <span class="pl-cover"><${Thumb} src=${p.items[0]?.thumb} /></span>
          <span class="grow">${p.name}<small>${p.items.length} élément${p.items.length > 1 ? 's' : ''}</small></span>
          ${has && html`<${Icon} name="check" size=${20} />`}
        </button>`;
      })}
      ${!playlistsOf().length && html`<p class="muted center pad">Pas encore de playlist dans ce mode : crée la première ci-dessus.</p>`}
    </div>`}<//>`;
}

function ConfirmSheet({ title, text, confirm = 'Confirmer', danger = true, onConfirm }) {
  return html`<${Sheet} title=${title} onClose=${closeSheet}>${close => html`
    ${text && html`<p class="sheet-text">${text}</p>`}
    <div class="sheet-buttons col">
      <button type="button" class=${cx('btn', danger && 'danger')} onClick=${() => { haptic(); onConfirm(); close(); }}>${confirm}</button>
      <button type="button" class="btn ghost" onClick=${close}>Annuler</button>
    </div>`}<//>`;
}

function PromptSheet({ title, value = '', placeholder = '', confirm = 'OK', onSubmit }) {
  const [v, setV] = useState(value);
  const input = useRef(null);
  useEffect(() => { setTimeout(() => input.current?.focus(), 250); }, []);
  return html`<${Sheet} title=${title} onClose=${closeSheet}>${close => html`
    <form class="inline-form" onSubmit=${e => { e.preventDefault(); if (v.trim()) { onSubmit(v.trim()); close(); } }}>
      <input ref=${input} type="text" value=${v} placeholder=${placeholder} maxlength="60" onInput=${e => setV(e.currentTarget.value)} />
      <button type="submit" class="btn small" disabled=${!v.trim()}>${confirm}</button>
    </form>`}<//>`;
}

function SourceErrorSheet({ src }) {
  const per = state.search.per[src];
  return html`<${Sheet} title=${`${SOURCES[src]?.name} : erreur`} onClose=${closeSheet}>${close => html`
    <div class="error-box"><${Icon} name="warn" size=${20} /><p>${per?.error || 'Erreur inconnue.'}</p></div>
    ${(per?.phone || per?.debug) && html`<div class="debug-box">
      ${per?.phone && html`<p><b>Depuis le téléphone :</b> ${per.phone}</p>`}
      ${per?.debug && html`<p><b>Détail serveur :</b> ${per.debug}</p>`}
    </div>`}
    ${src === 'rule34' && /clé|API/i.test(per?.error || '') && html`<p class="sheet-text">Ajoute ta clé dans Réglages → Sources → Identifiants Rule34.</p>`}
    <div class="sheet-buttons col">
      <button type="button" class="btn" onClick=${() => { retrySource(src); close(); }}>Réessayer</button>
      ${state.search.query && html`<a class="btn ghost" href=${siteSearchUrl(src, state.search.query, { mode: modeOf(state.settings) })} target="_blank" rel="noopener noreferrer"
        onClick=${() => haptic()}><${Icon} name="external" size=${16} /> Chercher « ${state.search.query} » sur ${SOURCES[src]?.name}</a>`}
      <button type="button" class="btn ghost" onClick=${() => { disableSources([src]); toast(`${SOURCES[src].name} désactivé`); close(); }}>Désactiver ${SOURCES[src]?.name}</button>
      ${src === 'rule34' && html`<button type="button" class="btn ghost" onClick=${() => { state.tab = 'settings'; close(); notify(); }}>Ouvrir les réglages</button>`}
    </div>`}<//>`;
}

/** Followed X accounts: add (@name), open, remove. */
function XAccountsSheet() {
  const [name, setName] = useState('');
  const input = useRef(null);
  const user = name.trim().replace(/^@/, '');
  const valid = /^\w{1,15}$/.test(user);
  // Accounts matching what is typed (name or @), to pick the right one.
  const sug = useXUserSuggestions(name);
  const follow = u => {
    haptic();
    if (!isFollowing(u.user)) toggleFollow({ user: u.user, name: u.name && u.name !== `@${u.user}` ? u.name : '', avatar: u.avatar || '' });
    setName('');
    toast(`@${u.user} suivi`);
  };
  const add = () => {
    const first = sug.users.find(u => u.user.toLowerCase() === user.toLowerCase()) || (valid ? { user } : sug.users[0]);
    if (first) follow(first);
  };
  const exact = sug.users.some(u => u.user.toLowerCase() === user.toLowerCase());
  const typing = user.length >= 2;
  return html`<${Sheet} title="Comptes X" onClose=${closeSheet} tall>${close => html`
    <form class="inline-form" onSubmit=${e => { e.preventDefault(); add(); }}>
      <input ref=${input} type="text" placeholder="Nom ou @ du compte" value=${name} onInput=${e => setName(e.currentTarget.value)}
        autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="50" enterkeyhint="search" />
      <button type="submit" class="btn small" disabled=${!valid && !sug.users.length}>Suivre</button>
    </form>
    ${typing && html`<div class="xusers">
      ${sug.users.map(u => html`<${XUserRow} key=${u.user} u=${u} onPick=${follow}
        action=${isFollowing(u.user)
          ? html`<span class="followed"><${Icon} name="check" size=${14} stroke=${3} />Suivi</span>`
          : html`<button type="button" class="btn small" onClick=${() => follow(u)}>Suivre</button>`} />`)}
      ${sug.loading && !sug.users.length ? html`<div class="xusers-note"><${Spinner} size=${16} /> Recherche des comptes…</div>` : null}
      ${!sug.loading && !sug.users.length && !sug.error ? html`<div class="xusers-note">Aucun compte trouvé pour « ${user} ».</div>` : null}
      ${sug.error ? html`<div class="xusers-note">Suggestions indisponibles pour le moment : tape le @ exact du compte.</div>` : null}
      ${valid && !exact && !sug.loading ? html`<${XUserRow} u=${{ user, name: `@${user}` }} onPick=${follow}
        action=${html`<button type="button" class="btn small ghost" onClick=${() => follow({ user })}>Ajouter</button>`} />` : null}
    </div>`}
    ${!typing && html`<${XShareEntry} onOpen=${() => openSheet('custom', { render: () => html`<${XShareSheet} />` })} />`}
    <div class="options">
      ${state.xFollows.map(f => html`<div class="option static" key=${f.user}>
        <span class="xavatar small">${f.avatar ? html`<${Thumb} src=${f.avatar} />` : html`<${Icon} name="user" size=${16} />`}</span>
        <button type="button" class="grow xacc-open" onClick=${() => { close(); state.tab = 'search'; runSearch(`@${f.user}`, { tab: 'x' }); }}>
          ${f.name || f.user}<small>@${f.user}</small></button>
        <button type="button" class="icon-btn subtle" aria-label=${`Ne plus suivre @${f.user}`} onClick=${() => { haptic(); toggleFollow({ user: f.user }); }}>
          <${Icon} name="x" size=${16} /></button>
      </div>`)}
      ${!state.xFollows.length && html`<p class="muted center pad">Aucun compte suivi. Ajoute un compte ci-dessus, ou touche « Suivre » sur la page d'un compte.</p>`}
    </div>
    <p class="sheet-hint">Les comptes suivis s'affichent sur l'accueil du mode porno. Tout reste sur ce téléphone.</p>`}<//>`;
}

/** "…" of the results bar (2.8): pin, already seen, blur, follow, series, hidden content. */
function ResultsMenuSheet() {
  const S = state.search;
  const s = state.settings;
  const per = S.per[S.tab];
  const pinned = Boolean(S.query && pinFor(S.query));
  // What this tab's search can follow: a RedGIFs creator (@name), a Rule34 / Danbooru tag.
  const at = /^@([\w.-]{2,40})$/.exec(S.text || '');
  const tag = (S.tab === 'rule34' || S.tab === 'danbooru') && per?.tags?.length === 1 ? per.tags[0] : null;
  const follow = S.feed ? null : S.tab === 'redgifs' && at ? { src: 'redgifs', key: at[1], label: `@${at[1]} sur RedGIFs` }
    : tag ? { src: S.tab, key: tag, label: `le tag « ${tag.replace(/_/g, ' ')} » (${SOURCES[S.tab].name})` } : null;
  const followed = follow && isFollowed(follow.src, follow.key);
  const toggle = (label, on, fn, icon) => html`<div class="option static">
    <${Icon} name=${icon} size=${20} /><span class="grow">${label}</span>
    <${Switch} checked=${on} onChange=${fn} label=${label} /></div>`;
  return html`<${Sheet} title="Options des résultats" onClose=${closeSheet}>${close => html`
    <div class="options">
      ${!S.feed && S.query && html`<button type="button" class=${cx('option', pinned && 'on')} onClick=${() => { haptic(); togglePin(); close(); }}>
        <${Icon} name=${pinned ? 'pinFill' : 'pin'} size=${20} /><span class="grow">${pinned ? 'Retirer de l’accueil' : 'Épingler sur l’accueil'}<small>Les mots, le site et les filtres, en un geste</small></span></button>`}
      ${follow && html`<button type="button" class=${cx('option', followed && 'on')} onClick=${() => {
        haptic();
        const on = toggleFollowOf(follow.src, follow.key, { name: follow.key, thumb: S.results[0]?.thumb || '' });
        toast(on ? 'Ajouté à tes abonnements (Accueil)' : 'Retiré de tes abonnements');
        close();
      }}><${Icon} name=${followed ? 'userCheck' : 'userPlus'} size=${20} /><span class="grow">${followed ? `Ne plus suivre ${follow.label}` : `Suivre ${follow.label}`}<small>Ses nouveautés dans tes abonnements</small></span></button>`}
      ${toggle('Masquer les déjà vus', Boolean(s.hideSeen), v => { setHideSeen(v); updateSettings({ hideSeen: v }); }, 'eyeOff')}
      ${toggle('Flouter les miniatures', Boolean(s.blurThumbs), v => updateSettings({ blurThumbs: v }), 'eye')}
      ${S.tab === 'hstream' && toggle('Une carte par série', Boolean(s.hsGroup), v => updateSettings({ hsGroup: v }), 'stack')}
      <button type="button" class="option" onClick=${() => { haptic(); openSheet('hidden'); }}>
        <${Icon} name="ban" size=${20} /><span class="grow">Contenu masqué…<small>Mots exclus, créateurs et résultats masqués</small></span>
        <${Icon} name="chevronRight" size=${18} /></button>
    </div>
    <p class="sheet-hint">Astuce : « -mot » dans la recherche exclut un mot (ex. « milf -anal »).</p>`}<//>`;
}

/** Subscriptions of the mode (2.8): X accounts, RedGIFs creators, tags, series. */
function FollowsSheet() {
  const mode = modeOf(state.settings);
  const list = followsOf(mode);
  const groups = modeSources(mode).filter(src => src === 'x' || FOLLOW_LABEL[src]).map(src => [src, list.filter(f => f.src === src)]).filter(([src, l]) => l.length || src === 'x' && mode === 'porn');
  const remove = f => {
    haptic();
    if (f.src === 'x') toggleFollow({ user: f.key });
    else toggleFollowOf(f.src, f.key);
  };
  return html`<${Sheet} title="Abonnements" onClose=${closeSheet} tall>${close => html`
    ${!list.length && html`<p class="sheet-text">Rien de suivi dans ce mode. ${mode === 'porn'
      ? 'Suis un compte X (@nom), ou un créateur RedGIFs depuis le menu d’un résultat (appui long).'
      : 'Suis une série Hstream, un artiste Danbooru ou un tag Rule34 depuis le menu d’un résultat (appui long) ou le bouton « … » des résultats.'}</p>`}
    ${groups.map(([src, l]) => html`<div class="follow-group" key=${src}>
      <h4 class="follow-head"><${SourceBadge} src=${src} small /> ${FOLLOW_LABEL[src] || SOURCES[src].name}
        ${src === 'x' && html`<button type="button" class="text-btn" onClick=${() => openSheet('xaccounts')}>Ajouter</button>`}</h4>
      <div class="options">
        ${l.map(f => html`<div class="option static" key=${`${f.src}:${f.key}`}>
          <span class="xavatar small">${f.thumb ? html`<${Thumb} src=${f.thumb} />` : html`<${Icon} name=${f.src === 'hstream' ? 'stack' : f.src === 'x' || f.src === 'redgifs' ? 'user' : 'tag'} size=${16} />`}</span>
          <button type="button" class="grow xacc-open" onClick=${() => {
            close(); state.tab = 'search';
            if (f.src === 'hstream') setTimeout(() => openSheet('series', { name: f.key }), 240);
            else runSearch(f.src === 'x' || f.src === 'redgifs' ? `@${f.key}` : f.key.replace(/_/g, ' '), { tab: f.src });
          }}>${followName(f)}<small>${SOURCES[f.src]?.name}</small></button>
          <button type="button" class="icon-btn subtle" aria-label=${`Ne plus suivre ${followName(f)}`} onClick=${() => remove(f)}><${Icon} name="x" size=${16} /></button>
        </div>`)}
        ${!l.length && html`<p class="muted center pad">Aucun compte suivi.</p>`}
      </div>
    </div>`)}
    <p class="sheet-hint">Les nouveautés arrivent dans Accueil → Abonnements, un onglet par site. Tout reste sur ce téléphone${state.settings.push ? ' (et sur ton serveur, pour les notifications)' : ''}.</p>`}<//>`;
}

/** Réglages → Contenu masqué (2.8). */
function HiddenSheet() {
  const [word, setWord] = useState('');
  const b = state.blocked;
  const add = () => {
    const w = word.trim();
    if (!w) return;
    haptic();
    if (addExcludedWord(w)) toast(`« ${w} » exclu de toutes les recherches`);
    setWord('');
  };
  return html`<${Sheet} title="Contenu masqué" onClose=${closeSheet} tall>${close => html`
    <p class="sheet-text">Les résultats qui contiennent ces mots (titre, tags, créateur) ne s'affichent plus, dans toutes les recherches. Pour une seule recherche : « -mot » (ex. « milf -anal »).</p>
    <form class="inline-form" onSubmit=${e => { e.preventDefault(); add(); }}>
      <input type="text" placeholder="Mot à exclure" value=${word} onInput=${e => setWord(e.currentTarget.value)} maxlength="40"
        autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" />
      <button type="submit" class="btn small" disabled=${!word.trim()}>Exclure</button>
    </form>
    ${b.words.length ? html`<div class="chips wrap">${b.words.map(w => html`<button type="button" key=${w} class="chip small" onClick=${() => { haptic(); removeExcludedWord(w); }}>
      -${w}<${Icon} name="x" size=${12} /></button>`)}</div>` : null}
    <h4 class="follow-head">Créateurs masqués</h4>
    <div class="options">
      ${b.creators.map(c => html`<div class="option static" key=${c.key}>
        <${Icon} name="ban" size=${18} /><span class="grow">${c.name}${c.src && SOURCES[c.src] ? html`<small>${SOURCES[c.src].name}</small>` : null}</span>
        <button type="button" class="text-btn" onClick=${() => { haptic(); unhideCreator(c.key); }}>Réafficher</button>
      </div>`)}
      ${!b.creators.length && html`<p class="muted center pad">Aucun. Menu d'un résultat (appui long) → « Masquer … partout ».</p>`}
    </div>
    <h4 class="follow-head">Résultats masqués</h4>
    <div class="options">
      <div class="option static"><${Icon} name="eyeOff" size=${18} /><span class="grow">${b.items.length} résultat${b.items.length > 1 ? 's' : ''} « Pas intéressé »</span>
        ${b.items.length ? html`<button type="button" class="text-btn" onClick=${() => { haptic(); clearHiddenItems(); toast('Tout est réaffiché'); }}>Tout réafficher</button>` : null}</div>
    </div>`}<//>`;
}

function FiltersSheet({ target = 'current' }) {
  const isDefault = target === 'default';
  const f = isDefault ? state.defaultFilters : state.filters;
  const set = patch => {
    if (isDefault) {
      state.defaultFilters = { ...state.defaultFilters, ...patch };
      try { localStorage.setItem('sx.defaultFilters', JSON.stringify(state.defaultFilters)); } catch { /* ignore */ }
      notify();
    } else setFilters(patch);
  };
  const pick = (label, icon, options, k, disabled = false) => html`<div class=${cx('pick', disabled && 'disabled')}>
    <span class="pick-label"><${Icon} name=${icon} size=${15} />${label}</span>
    <div class="pick-opts">${options.map(([v, l]) => html`<button type="button" key=${v} class=${cx('pill', f[k] === v && 'on')} disabled=${disabled}
      onClick=${() => { haptic(); set({ [k]: v }); }}>${l}</button>`)}</div>
  </div>`;
  const toggleSource = src => {
    const sources = f.sources.includes(src) ? f.sources.filter(x => x !== src) : [...f.sources, src];
    set({ sources: SOURCE_ORDER.filter(x => sources.includes(x)) });
  };
  const mine = modeSources(modeOf(state.settings));
  const durOK = f.media === 'all' || f.media === 'video';
  return html`<${Sheet} title=${isDefault ? 'Filtres par défaut' : 'Filtres'} onClose=${closeSheet} tall
    actions=${!isDefault ? html`<button type="button" class="text-btn" onClick=${() => { haptic(); resetFilters(); }}>Réinitialiser</button>` : null}>
    ${pick('Type', 'layers', MEDIA_OPTIONS, 'media')}
    ${pick('Durée', 'timer', DUR_OPTIONS, 'dur', !durOK)}
    ${pick('Qualité', 'sparkles', HD_OPTIONS, 'hd')}
    ${pick('Trier par', 'sort', SORT_OPTIONS, 'sort')}
    <div class="pick">
      <span class="pick-label"><${Icon} name="sliders" size=${15} />Sites (${mine.filter(s => f.sources.includes(s)).length}/${mine.length})</span>
      <div class="pick-opts">${mine.map(src => html`<button type="button" key=${src}
        class=${cx('pill src-pill', f.sources.includes(src) && 'on')} style=${`--c:${SOURCES[src].color}`}
        onClick=${() => { haptic(); toggleSource(src); }}><i class="dotc"></i>${SOURCES[src].name}</button>`)}</div>
    </div>
    ${!isDefault && html`<div class="pick">
      <span class="pick-label"><${Icon} name="list" size=${15} />Affichage</span>
      <div class="pick-opts">${LAYOUTS.map(([v, l]) => html`<button type="button" key=${v} class=${cx('pill', state.settings.layout === v && 'on')}
        onClick=${() => { haptic(); updateSettings({ layout: v }); }}>${l}</button>`)}
        <button type="button" class=${cx('pill', state.settings.previews && 'on')} onClick=${() => { haptic(); updateSettings({ previews: !state.settings.previews }); }}>
          Aperçus animés</button></div>
    </div>`}
    <p class="sheet-hint">${isDefault ? 'Appliqués au démarrage et quand tu réinitialises les filtres.'
      : "Durée, qualité et tri s'appliquent tout de suite aux résultats déjà chargés. Changer le type relance la recherche. Chaque site s'affiche dans son propre onglet."}</p>
  <//>`;
}

export function SheetHost() {
  const s = state.sheet;
  if (!s) return null;
  switch (s.type) {
    case 'options': return html`<${OptionsSheet} key=${s.key || s.title} ...${s} />`;
    case 'sources': return html`<${SourcesSheet} />`;
    case 'creators': return html`<${CreatorsSheet} />`;
    case 'item': return html`<${ItemActionsSheet} key=${s.item.id} item=${s.item} />`;
    case 'playlist': return html`<${PlaylistSheet} key=${s.items ? 'pl-many' : `pl-${s.item.id}`} item=${s.item} items=${s.items} />`;
    case 'resultsMenu': return html`<${ResultsMenuSheet} />`;
    case 'follows': return html`<${FollowsSheet} />`;
    case 'hidden': return html`<${HiddenSheet} />`;
    case 'series': return html`<${SeriesSheet} key=${s.name} name=${s.name} from=${s.from} />`;
    case 'alive': return html`<${AliveSheet} />`;
    case 'confirm': return html`<${ConfirmSheet} ...${s} />`;
    case 'prompt': return html`<${PromptSheet} key=${s.title} ...${s} />`;
    case 'sourceError': return html`<${SourceErrorSheet} src=${s.src} />`;
    case 'filters': return html`<${FiltersSheet} target=${s.target} />`;
    case 'xaccounts': return html`<${XAccountsSheet} />`;
    default: return s.render ? s.render() : null;
  }
}
