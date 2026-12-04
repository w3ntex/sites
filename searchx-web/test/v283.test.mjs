// SearchX 2.8.3: the names the sites credit (performer, channel, creator), "Trouver la vidéo complète"
// and Google Lens. Nothing here looks at faces: only what the sites themselves say.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as F from './fixtures.mjs';

const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = F.mockFetch('');
  if (!globalThis.window) globalThis.window = { scrollTo() {} };
});
after(() => { globalThis.fetch = realFetch; });

// ---- what the sites credit -----------------------------------------------------------------------

test('xHamster: the name on a video says what it is (performer, channel, creator, uploader)', async () => {
  const { extractXHamster, xhRole } = await import('../src/sources/xhamster.js');
  const video = (id, extra) => ({ id, title: `Video ${id}`, pageURL: `https://xhamster.com/videos/v-${id}`, thumbURL: `https://t.example/${id}.jpg`, duration: 600, ...extra });
  const items = extractXHamster({ list: [
    video(1, { landing: { type: 'pornstar', name: 'Riley Reid', link: 'https://xhamster.com/pornstars/riley-reid' } }),
    video(2, { landing: { name: 'Brazzers', link: 'https://xhamster.com/channels/brazzers' } }),
    video(3, { landing: { type: 'creator', name: 'SweetCouple' } }),
    video(4, { uploader: { name: 'joe123' } }),
    video(5, { landing: { name: 'Mystery' } }),
    video(6, {})
  ] });
  assert.deepEqual(items.map(i => [i.by[0] || null, i.byRole || null]), [
    ['Riley Reid', 'star'], ['Brazzers', 'channel'], ['SweetCouple', 'creator'], ['joe123', 'uploader'], ['Mystery', null], [null, null]
  ]);
  assert.equal(xhRole('landing', { link: '/users/supermodel69' }), 'uploader', 'a user page, whatever its name');
  assert.equal(xhRole('channel', {}), 'channel');
});

test('xVideos: the page the name links to says what it is', async () => {
  const { parseXVideos, xvRole } = await import('../src/sources/xvideos.js');
  assert.equal(xvRole('/pornstars/riley-reid'), 'star');
  assert.equal(xvRole('/pornstar-channels/riley-reid'), 'star');
  assert.equal(xvRole('https://www.xvideos.com/channels/brazzers'), 'channel');
  assert.equal(xvRole('/amateur-channels/sweet'), 'creator');
  assert.equal(xvRole('/profiles/joe'), 'uploader');
  assert.equal(xvRole('/video123/whatever'), '');
  const block = (id, href, name) => `<div id="video_${id}" class="thumb-block"><div class="thumb"><a href="/video.x${id}/t">` +
    `<img data-src="https://img.example/${id}.jpg" /></a></div><p class="title"><a href="/video.x${id}/t" title="Title ${id}">Title ${id}</a></p>` +
    `<p class="metadata"><span class="bg"><span class="duration">12 min</span>${href ? `<a href="${href}">` : ''}<span class="name">${name}</span>${href ? '</a>' : ''}</span></p></div>`;
  const items = parseXVideos(block(1, '/pornstars/riley-reid', 'Riley Reid') + block(2, '/profiles/joe', 'joe') + block(3, '', 'Someone'));
  assert.deepEqual(items.map(i => [i.by[0], i.byRole || null]), [['Riley Reid', 'star'], ['joe', 'uploader'], ['Someone', null]]);
});

test('Danbooru keeps the series a post is from; saved items keep roles and series', async () => {
  const { parseDanbooru } = await import('../public/js/shared/apis.js');
  const { slim } = await import('../public/js/library.js');
  const [it] = parseDanbooru([{ id: 9, file_ext: 'mp4', file_url: 'https://cdn.donmai.us/9.mp4', preview_file_url: 'https://cdn.donmai.us/p9.jpg',
    tag_string: 'raiden_shogun genshin_impact animated', tag_string_character: 'raiden_shogun', tag_string_artist: 'some_artist',
    tag_string_copyright: 'genshin_impact original', rating: 'e' }]);
  assert.deepEqual(it.works, ['genshin impact'], '"original" is not a series');
  assert.deepEqual(slim(it).works, ['genshin impact']);
  assert.equal(slim({ id: 'xhamster:1', src: 'xhamster', by: ['Brazzers'], byRole: 'channel' }).byRole, 'channel');
});

test('credits: each name with its role, from the result or from its site', async () => {
  const { credits, creditSearch, ROLE_LABEL } = await import('../public/js/find.js');
  assert.deepEqual(credits({ src: 'redtube', by: ['Riley Reid', 'Abella Danger', 'riley reid'] }),
    [{ name: 'Riley Reid', role: 'star' }, { name: 'Abella Danger', role: 'star' }], 'RedTube lists performers; no doubles');
  assert.deepEqual(credits({ src: 'xhamster', by: ['Brazzers'], byRole: 'channel' }), [{ name: 'Brazzers', role: 'channel' }]);
  assert.deepEqual(credits({ src: 'xhamster', by: ['Mystery'] }), [{ name: 'Mystery', role: 'by' }], 'not said: "Par"');
  assert.deepEqual(credits({ src: 'x', by: ['@someone'] }), [{ name: '@someone', role: 'account' }]);
  assert.deepEqual(credits({ src: 'eporner', by: [] }), []);
  assert.equal(ROLE_LABEL.star, 'Avec');

  assert.deepEqual(creditSearch({ name: 'Riley Reid', role: 'star' }, { src: 'redtube' }), { q: 'Riley Reid', tab: null, label: 'Plus avec Riley Reid' }, 'every site');
  assert.deepEqual(creditSearch({ name: 'Brazzers', role: 'channel' }, { src: 'xhamster' }), { q: 'Brazzers', tab: null, label: 'Plus de Brazzers' });
  assert.deepEqual(creditSearch({ name: 'cutie.pie', role: 'creator' }, { src: 'redgifs' }), { q: '@cutie.pie', tab: 'redgifs', label: 'Tout de cutie.pie' });
  assert.deepEqual(creditSearch({ name: 'some artist', role: 'artist' }, { src: 'danbooru' }), { q: 'some_artist', tab: 'danbooru', label: 'Plus de some artist' });
  assert.equal(creditSearch({ name: 'joe', role: 'uploader' }, { src: 'xvideos' }), null, 'an uploader filters, it is not searched');
  assert.equal(creditSearch({ name: '@someone', role: 'account' }, { src: 'x' }), null);
});

// ---- "Trouver la vidéo complète" ------------------------------------------------------------------

test('full video: credited performers first, then the telling title words, then the tags', async () => {
  const { fullVideoQuery, titleWords } = await import('../public/js/find.js');
  assert.equal(fullVideoQuery({ src: 'redtube', type: 'video', title: 'Riley Reid gets fucked hard by her stepbrother in the kitchen', by: ['Riley Reid'], tags: [] }),
    'Riley Reid stepbrother kitchen');
  assert.equal(fullVideoQuery({ src: 'xhamster', type: 'video', title: 'Brazzers - Office affair with the boss (FULL SCENE)', by: ['Brazzers'], byRole: 'channel', tags: [] }),
    'Brazzers office affair boss');
  assert.equal(fullVideoQuery({ src: 'x', type: 'video', title: 'Full video on my OF 🔥 #RileyReid wakes up her boyfriend https://t.co/abc @someone', by: ['@someone'], tags: [] }),
    'riley reid wakes boyfriend', 'links, accounts, emojis and calls to action removed; #RileyReid split');
  assert.equal(fullVideoQuery({ src: 'reddit', type: 'gif', title: 'r/NSFW_GIF · She loves it [OC] (f)', by: ['u/x'], tags: [] }), null, 'nothing telling');
  assert.equal(fullVideoQuery({ src: 'redgifs', type: 'gif', title: '😈😈', by: ['cutie'], tags: ['Blonde', 'Riding', 'Amateur', 'HD', 'Outdoor'] }), 'blonde riding amateur', 'the tags (3) when the title says nothing');
  assert.equal(fullVideoQuery({ src: 'danbooru', type: 'video', title: 'raiden shogun', by: ['some artist'], works: ['genshin impact'], tags: ['raiden_shogun', 'genshin_impact'] }),
    'genshin impact raiden shogun', 'hentai: the series and the character');
  assert.equal(fullVideoQuery({ src: 'rule34', type: 'image', title: 'x', tags: ['elf'] }), null, 'pictures: Google Lens instead');
  assert.equal(fullVideoQuery({ src: 'hstream', type: 'video', title: 'Overflow - 1', by: ['Overflow'], tags: [] }), null, 'Hstream episodes are already complete');
  assert.deepEqual(titleWords({ title: 'Watch 1080p 4K 60fps POV threesome 2023 (xvideos)' }), ['pov', 'threesome']);
  assert.deepEqual(titleWords({ title: 'Holiday sunset redtube clip 10' }), ['holiday', 'sunset'], 'no site names');
  assert.deepEqual(titleWords({ src: 'x', title: 'Schoolgirl uniform cosplay roleplay' }), ['uniform', 'cosplay', 'roleplay'],
    'the strict (drawn) safety words never go into a generated search');
});

test('full video: searched on the video sites only, the enabled sites and filters kept', async () => {
  const { state } = await import('../public/js/state.js');
  const { findFullVideo, fullVideoSites, tabSources, snapshotSearch, setFilters } = await import('../public/js/search.js');
  state.settings.mode = 'porn';
  state.filters = { ...state.filters, sources: ['redgifs', 'x', 'eporner'], media: 'gif', dur: 'short', hd: 'any', sort: 'relevance' };
  assert.deepEqual(fullVideoSites(), ['eporner', 'xhamster', 'redtube'], 'xVideos only when it is on');
  const clip = { id: 'redgifs:1', src: 'redgifs', type: 'gif', title: 'Riley Reid kitchen', by: ['cutie'], tags: [], thumb: 'https://thumbs.example/1.jpg' };
  assert.equal(findFullVideo(clip), true);
  const S = state.search;
  assert.equal(S.query, 'riley reid kitchen');
  assert.deepEqual(tabSources(), ['eporner', 'xhamster', 'redtube']);
  assert.deepEqual(Object.keys(S.per).sort(), ['eporner', 'redtube', 'xhamster']);
  assert.equal(S.find.kind, 'full');
  assert.equal(S.find.lens, `https://lens.google.com/uploadbyurl?url=${encodeURIComponent('https://thumbs.example/1.jpg')}`);
  assert.deepEqual(state.filters.sources, ['redgifs', 'x', 'eporner'], 'the enabled sites are not changed');
  assert.equal(state.filters.media, 'all', '"GIFs" would hide every video');
  assert.equal(state.filters.dur, 'any', '"< 10 min" would hide the full video');
  setFilters({ sort: 'newest' });
  assert.deepEqual(Object.keys(state.search.per).sort(), ['eporner', 'redtube', 'xhamster'], 'a filter change does not bring the other sites in');
  const snap = snapshotSearch(state.search);
  assert.deepEqual(snap.sources, ['eporner', 'xhamster', 'redtube']);
  assert.equal(snap.find.kind, 'full', 'kept when iOS closes the app');
  state.settings.mode = 'hentai';
  assert.deepEqual(fullVideoSites(), ['hstream', 'r34video']);
  state.settings.mode = 'porn';
  assert.equal(findFullVideo({ id: 'reddit:1', src: 'reddit', type: 'gif', title: 'r/x · She loves it', by: [], tags: [] }), false, 'too little to search');
  await new Promise(r => setTimeout(r, 1200)); // let the mock sites answer
});

// ---- Google Lens ---------------------------------------------------------------------------------

test('Google Lens: the picture itself, or a video\'s poster; nothing without a public picture', async () => {
  const { lensImage, lensUrl } = await import('../public/js/find.js');
  assert.equal(lensImage({ type: 'image', media: 'https://cdn.example/sample.jpg', full: 'https://cdn.example/full.png', thumb: 'https://cdn.example/t.jpg' }), 'https://cdn.example/sample.jpg');
  assert.equal(lensImage({ type: 'video', media: 'https://cdn.example/v.mp4', thumb: 'https://cdn.example/poster.jpg' }), 'https://cdn.example/poster.jpg', 'never the video file');
  assert.equal(lensImage({ type: 'gif', thumb: 'https://cdn.example/clip.mp4', thumb2: 'https://cdn.example/still.jpg' }), 'https://cdn.example/still.jpg');
  assert.equal(lensImage({ type: 'image', media: 'blob:https://app/1', thumb: '/__mock/img/a.svg' }), null, 'offline or local pictures: Google cannot fetch them');
  assert.equal(lensUrl({ type: 'image', media: 'http://insecure.example/a.jpg' }), null);
  assert.equal(lensUrl({ type: 'video', thumb: 'https://ei.rdtcdn.com/a b.jpg?x=1&y=2' }),
    'https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fei.rdtcdn.com%2Fa%20b.jpg%3Fx%3D1%26y%3D2');
});

// ---- 2.8.4: back from a link opened in the app, no Face ID again ------------------------------------

test('link grace: leaving through a link just tapped lets the app come back unlocked for 5 minutes', async () => {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  try {
    const G = await import('../public/js/lib/grace.js');
    const here = { href: 'https://app.example/', origin: 'https://app.example' };
    const a = (attrs) => ({ getAttribute: n => attrs[n] ?? null, hasAttribute: n => n in attrs });
    assert.equal(G.isLeavingLink(a({ href: 'https://lens.google.com/uploadbyurl?url=x', target: '_blank' }), here), true);
    assert.equal(G.isLeavingLink(a({ href: 'https://www.redtube.com/1' }), here), true, 'another site');
    assert.equal(G.isLeavingLink(a({ href: 'twitter://user?screen_name=x' }), here), true, 'another app');
    assert.equal(G.isLeavingLink(a({ href: '/js/app.js' }), here), false, 'stays in the app');
    assert.equal(G.isLeavingLink(a({ href: 'https://cdn.example/v.mp4', download: '' }), here), false, 'a download stays');
    assert.equal(G.isLeavingLink(null, here), false);

    G.noteLink(1000);
    assert.equal(G.leftThroughLink({ allowed: false, now: 2000 }), false, 'lock off, decoy profile or setting off');
    assert.equal(G.leftThroughLink({ allowed: true, now: 6000 }), false, 'left long after the tap: a normal leave');
    assert.equal(store.has('sx.linkGrace'), false);
    assert.equal(G.leftThroughLink({ allowed: true, now: 2500 }), true);
    assert.deepEqual(JSON.parse(store.get('sx.linkGrace')), { at: 2500 }, 'remembered in case iOS closes the app');

    assert.equal(G.lockAfter({ lockDelay: 0 }), 0);
    assert.equal(G.lockAfter({ lockDelay: 0, viaLink: true }), 5 * 60 * 1000);
    assert.equal(G.lockAfter({ lockDelay: 900, viaLink: true }), 900 * 1000, 'a longer delay chosen stays');
    G.clearLinkGrace();
    assert.equal(store.has('sx.linkGrace'), false, 'forgotten once back');

    const now = 10 * 60 * 1000;
    const on = { pinHash: 'h', lockDelay: 0 };
    store.set('sx.linkGrace', JSON.stringify({ at: now - 60 * 1000 }));
    assert.equal(G.graceAtBoot(on, now), true, 'iOS restarted the app 1 min after the link: no unlock needed');
    assert.equal(G.graceAtBoot(on, now), false, 'used once');
    store.set('sx.linkGrace', JSON.stringify({ at: now - 6 * 60 * 1000 }));
    assert.equal(G.graceAtBoot(on, now), false, 'after 5 minutes: locked');
    store.set('sx.linkGrace', JSON.stringify({ at: now - 60 * 1000 }));
    assert.equal(G.graceAtBoot({ ...on, linkGrace: false }, now), false, 'turned off in Réglages');
    store.set('sx.linkGrace', JSON.stringify({ at: now + 60 * 1000 }));
    assert.equal(G.graceAtBoot(on, now), false, 'a date in the future is not trusted');
  } finally {
    globalThis.localStorage = prev;
  }
});
