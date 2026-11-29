// SearchX 2.8: exclusions, hidden content, subscriptions, series, "Plus comme ça", pins, calculator,
// encrypted backups, notifications (RFC 8291 / 8292), "is it still online", session.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as F from './fixtures.mjs';

const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = F.mockFetch(''); });
after(() => { globalThis.fetch = realFetch; });

// ---- hidden content ------------------------------------------------------------------------------

test('"-word" exclusions: split from the words, French words in English, whole words only', async () => {
  const { splitExclusions, exclusionWords, isExcluded } = await import('../public/js/content.js');
  assert.deepEqual(splitExclusions('milf -anal -big_tits blonde'), { text: 'milf blonde', minus: ['anal', 'big tits'] });
  assert.deepEqual(splitExclusions('x-ray -'), { text: 'x-ray -', minus: [] }, 'a dash inside a word, or alone, is not an exclusion');
  assert.deepEqual(splitExclusions('-anal'), { text: '', minus: ['anal'] });
  const words = exclusionWords(['sodomie', 'Gros seins']);
  assert.ok(words.includes('anal') && words.includes('sodomie') && words.includes('big tits'), words.join(','));
  const it = (title, tags = [], by = []) => ({ title, tags, by });
  assert.equal(isExcluded(it('Hot anal scene'), ['anal']), true);
  assert.equal(isExcluded(it('x', ['Anal_Sex']), ['anal']), true, 'tags, underscores');
  assert.equal(isExcluded(it('Data analysis'), ['anal']), false, 'not inside another word');
  assert.equal(isExcluded(it('Two feet'), ['feets']), true, 'plural typed');
  assert.equal(isExcluded(it('Pretty feets'), ['feet']), true, 'plural in the title');
  assert.equal(isExcluded(it('x', [], ['Violet Studio']), ['violet studio']), true, 'creators too');
  assert.equal(isExcluded(it('nothing'), []), false);
});

test('what a tab shows: hidden creators / results, excluded words and already seen are counted', async () => {
  const { visibleItems, rank } = await import('../public/js/search.js');
  const { maskTester } = await import('../public/js/content.js');
  const items = [
    { id: 'a', src: 'redgifs', type: 'gif', title: 'Blonde anal', tags: [], by: ['x'] },
    { id: 'b', src: 'redgifs', type: 'gif', title: 'Blonde', tags: [], by: ['Hidden Guy'] },
    { id: 'c', src: 'redgifs', type: 'gif', title: 'Blonde beach', tags: [], by: ['y'] },
    { id: 'c', src: 'redgifs', type: 'gif', title: 'duplicate', tags: [], by: [] },
    { id: 'd', src: 'redgifs', type: 'gif', title: 'Blonde pool', tags: [], by: ['y'] },
    { id: 'e', src: 'redgifs', type: 'gif', title: 'Blonde hidden item', tags: [], by: [] }
  ];
  const masked = maskTester({ words: [], creators: [{ key: 'hidden guy' }], items: [{ id: 'e' }] });
  const filters = { media: 'all', dur: 'any', hd: 'any', sort: 'relevance' };
  const { list, count } = visibleItems(items, { filters, words: ['anal'], masked, seen: new Set(['d']) });
  assert.deepEqual(list.map(i => i.id), ['c']);
  assert.deepEqual(count, { excluded: 1, masked: 2, seen: 1 });
  // The feed keeps its own order whatever the sort.
  const feed = [{ id: '1', src: 'redgifs', title: 'zzz' }, { id: '2', src: 'redgifs', title: 'blonde blonde' }];
  assert.deepEqual(rank(feed, 'relevance', '@feed', 'redgifs').map(i => i.id), ['1', '2']);
});

// ---- "Plus comme ça", series, subscriptions, pins ------------------------------------------------

test('"Plus comme ça": telling tags, the Danbooru character first, nothing for X and Hstream', async () => {
  const { usefulTags, relatedQuery } = await import('../public/js/related.js');
  assert.deepEqual(usefulTags({ src: 'rule34', tags: ['1girl', 'highres', 'rating:explicit', 'big_breasts', 'elf', 'tagme', 'elf'] }), ['big breasts', 'elf']);
  assert.deepEqual(usefulTags({ src: 'hstream', tags: ['4k', 'fhd 48fps'] }), [], 'Hstream tags are quality labels');
  assert.equal(relatedQuery({ src: 'x', tags: [], title: 'hello' }), null);
  assert.equal(relatedQuery({ src: 'hstream', tags: [], title: 'Ep - 1' }), null);
  assert.equal(relatedQuery({ src: 'redgifs', tags: ['Blonde', 'Big Tits', 'Amateur'], title: '' }), 'blonde big tits');
  assert.equal(relatedQuery({ src: 'rule34', tags: ['1girl', 'elf', 'large_breasts', 'solo'], title: '' }), 'large_breasts, elf', 'specific booru tags, exact');
  assert.equal(relatedQuery({ src: 'danbooru', tags: ['1girl', 'sample_character', 'thick_thighs', 'elf'], title: 'sample character' }), 'sample_character, thick_thighs');
  assert.equal(relatedQuery({ src: 'eporner', tags: [], title: 'Sunset beach session clip 4' }), 'sunset beach session');
});

test('Hstream series: names, episode numbers, groups, next and resume', async () => {
  const S = await import('../public/js/series.js');
  const { parseHstream } = await import('../src/sources/hstream.js');
  const eps = parseHstream(F.hstreamHtml(6));
  assert.equal(S.seriesName(eps[0]), 'Sample Series 1');
  assert.equal(S.episodeNumber(eps[1]), 2);
  assert.equal(S.episodeNumber({ id: 'hstream:other-title-12', title: 'Other title' }), 12, 'from the address');
  const groups = S.groupSeries(eps);
  assert.deepEqual(groups.map(g => [g.name, g.episodes.length]), [['Sample Series 1', 2], ['Sample Series 2', 2], ['Sample Series 3', 2]]);
  assert.equal(S.nextEpisode(eps, eps[0]).id, eps[1].id);
  assert.equal(S.nextEpisode(eps, eps[1]), null, 'last episode');
  const one = groups[0].episodes;
  assert.equal(S.resumeEpisode(one, new Set()).id, one[0].id, 'nothing seen: the first one');
  assert.equal(S.resumeEpisode(one, new Set([one[0].id])).id, one[1].id);
  assert.equal(S.resumeEpisode(one, new Set([one[1].id])), null, 'all seen');
});

test('subscriptions: keys, queries, follow / unfollow, what is new since the last visit', async () => {
  const { state } = await import('../public/js/state.js');
  const Fo = await import('../public/js/follows.js');
  assert.equal(Fo.normKey('rule34', 'Big Breasts,'), 'big_breasts');
  assert.equal(Fo.normKey('redgifs', '@SomeOne'), 'SomeOne');
  assert.equal(Fo.followKey('redgifs', '@SomeOne'), 'redgifs:someone');
  assert.equal(Fo.followQuery('danbooru', 'sample artist'), 'sample_artist,', 'exact tag');
  assert.equal(Fo.followQuery('redgifs', 'SomeOne'), '@SomeOne');
  state.follows = [];
  state.xFollows = [{ user: 'acc', name: 'Acc', avatar: '' }];
  assert.equal(Fo.toggleFollowOf('hstream', 'Sample Series 1', { mode: 'hentai' }), true);
  assert.equal(Fo.toggleFollowOf('redgifs', 'creator', { mode: 'porn' }), true);
  assert.equal(Fo.toggleFollowOf('x', 'nope'), false, 'X accounts have their own list');
  assert.deepEqual(Fo.feedSources('porn'), ['redgifs', 'x']);
  assert.deepEqual(Fo.feedSources('hentai'), ['hstream']);
  assert.equal(Fo.isFollowed('redgifs', '@CREATOR'), true);
  assert.equal(Fo.toggleFollowOf('redgifs', 'Creator'), false, 'second tap: unfollowed');
  // New posts: none the first visit, then only what was not there.
  state.feedSeen = {};
  const items = n => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, date: 100 - i }));
  assert.equal(Fo.countNew('redgifs:creator', items(3)), 0);
  const first = items(3);
  Fo.markSeen('redgifs:creator', first);
  assert.ok(first.every(it => !it.isNew));
  const second = [{ id: 'new1', date: 200 }, ...items(3)];
  assert.equal(Fo.countNew('redgifs:creator', second), 1);
  Fo.markSeen('redgifs:creator', second);
  assert.deepEqual(second.filter(it => it.isNew).map(it => it.id), ['new1']);
  assert.deepEqual(Fo.mergeFeed('redgifs', [...items(2), second[0], items(2)[0]]).map(i => i.id), ['new1', 'p0', 'p1'], 'new first, no duplicates');
});

test('pinned searches: the words, the site and the filters', async () => {
  const { state } = await import('../public/js/state.js');
  const P = await import('../public/js/pins.js');
  state.pins = [];
  state.settings.mode = 'porn';
  const search = { query: 'milf -anal', tab: 'eporner', feed: false };
  assert.equal(P.togglePin(search, { media: 'video', dur: 'long', hd: 'hd', sort: 'views' }), true);
  const pin = P.pinFor('MILF -anal');
  assert.equal(pin.tab, 'eporner');
  state.filters = { ...state.filters, media: 'all', dur: 'any', hd: 'hd', sort: 'relevance' };
  assert.deepEqual(P.pinFilters(pin), { media: 'video', dur: 'long', sort: 'views' }, 'only what differs');
  assert.equal(P.pinsOf('hentai').length, 0, 'each mode has its own');
  assert.equal(P.togglePin(search), false, 'second tap: unpinned');
});

// ---- calculator facade ----------------------------------------------------------------------------

test('calculator: real arithmetic like the iPhone, and the code then "=" is handed back', async () => {
  const { calcInit, press, displayText, clearLabel, formatNumber } = await import('../public/js/lib/calc.js');
  const run = keys => keys.reduce((acc, k) => { const r = press(acc.st, k); return { st: r.st, code: r.code ?? acc.code }; }, { st: calcInit(), code: null });
  assert.equal(run(['1', '2', '+', '3', '0', '=']).st.cur, '42');
  assert.equal(run(['2', '+', '3', '×', '4', '=']).st.cur, '20', 'left to right, like the iPhone');
  assert.equal(run(['0', ',', '1', '+', '0', ',', '2', '=']).st.cur, '0.3');
  assert.equal(run(['5', '÷', '0', '=']).st.cur, 'Erreur');
  assert.equal(run(['5', '÷', '0', '=', '7']).st.cur, '7', 'a key after an error starts again');
  assert.equal(run(['2', '+', '3', '=', '=']).st.cur, '8', '"=" again repeats');
  assert.equal(run(['8', '±']).st.cur, '-8');
  assert.equal(run(['5', '0', '%']).st.cur, '0.5');
  assert.equal(run(['1', '2', '3', '4', '=']).code, '1234');
  assert.equal(run(['9', '9', '+', '1', '2', '3', '4', '=']).code, null, 'not while computing');
  assert.equal(run(['1', '2', ',', '3', '4', '=']).code, null, 'a decimal is not a code');
  assert.equal(displayText('1234567.5'), '1 234 567,5');
  assert.equal(displayText('-0.25'), '-0,25');
  assert.equal(formatNumber(123456789012), '1.23457e11');
  assert.equal(clearLabel(calcInit()), 'AC');
  assert.equal(clearLabel(run(['4']).st), 'C');
});

// ---- online backup --------------------------------------------------------------------------------

test('backup: code format, key from the password, encrypted round trip, wrong password', async () => {
  const B = await import('../public/js/lib/backup.js');
  assert.equal(B.base32(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff])), '77777777');
  assert.equal(B.base32(new TextEncoder().encode('foobar')), 'mzxw6ytboi', 'RFC 4648 test vector (lower case, no padding)');
  const id = B.newBackupId();
  assert.match(id, /^[a-z2-7]{24}$/);
  const code = B.formatCode(id);
  assert.match(code, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){5}$/);
  assert.equal(B.parseCode(code.toLowerCase().replace(/-/g, ' ')), id);
  assert.equal(B.parseCode('too-short'), null);
  const k1 = await B.deriveKeys(id, 'correct horse', 1000);
  const k2 = await B.deriveKeys(id, 'correct horse', 1000);
  const k3 = await B.deriveKeys(id, 'wrong horse', 1000);
  assert.deepEqual(k1, k2, 'same password, same keys');
  assert.notEqual(k1.auth, k3.auth);
  assert.notEqual(k1.auth, B.b64url(k1.key), 'the password check is not the key');
  const data = { app: 'SearchX', favorites: Array.from({ length: 200 }, (_, i) => ({ id: `x${i}`, title: 'same title again' })) };
  const sealed = await B.seal(data, k1.key);
  assert.deepEqual([...sealed.slice(0, 4)], [0x53, 0x58, 0x42, 0x31]);
  assert.equal(sealed[4] & 1, 1, 'compressed');
  assert.ok(sealed.length < JSON.stringify(data).length / 4, 'gzip before encryption');
  assert.ok(!new TextDecoder().decode(sealed).includes('same title'), 'unreadable');
  assert.deepEqual(await B.unseal(sealed, k1.key), data);
  await assert.rejects(B.unseal(sealed, k3.key), /Mot de passe incorrect/);
  const tampered = sealed.slice(); tampered[30] ^= 1;
  await assert.rejects(B.unseal(tampered, k1.key), /Mot de passe incorrect/, 'any change is refused');
});

test('backup server: only the right password check reads, replaces or deletes; big backups in pieces', async () => {
  const { Vault } = await import('../src/backup.js');
  const data = new Map();
  const storage = {
    get: async k => data.get(k), put: async (k, v) => { data.set(k, v); }, delete: async k => data.delete(k), deleteAll: async () => data.clear()
  };
  const vault = new Vault({ storage });
  const req = (method, auth, body) => vault.fetch(new Request('https://vault/', { method, headers: { 'x-sx-auth': auth }, body }));
  const auth = 'a'.repeat(43);
  const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => i % 251);
  assert.equal((await req('PUT', auth, big)).status, 200);
  assert.equal(data.get('meta').chunks, 3, 'cut into 1 MB pieces');
  assert.ok(!JSON.stringify([...data.keys()]).includes(auth), 'the password check itself is not kept');
  assert.equal((await req('GET', 'b'.repeat(43))).status, 403);
  assert.equal((await req('PUT', 'b'.repeat(43), new Uint8Array([1]))).status, 403, 'no overwrite with another password');
  const back = new Uint8Array(await (await req('GET', auth)).arrayBuffer());
  assert.equal(back.length, big.length);
  assert.ok(back.every((v, i) => v === big[i]));
  assert.equal((await req('PUT', auth, new Uint8Array([1, 2, 3]))).status, 200);
  assert.equal(data.get('meta').chunks, 1);
  assert.equal(data.has('c2'), false, 'old pieces removed');
  assert.equal((await req('DELETE', auth)).status, 200);
  assert.equal((await req('GET', auth)).status, 404);
});

test('backup route: PUT, GET, DELETE through the Worker (memory without a binding), access key', async () => {
  const worker = (await import('../src/worker.js')).default;
  const id = 'abcdefghijklmnopqrstuvwx';
  const call = (method, { auth = 'c'.repeat(43), body, env = {}, key } = {}) => worker.fetch(new Request(`https://app.test/api/backup/${id}`, {
    method, body, headers: { 'x-sx-auth': auth, ...(key ? { 'x-sx-key': key } : {}) }
  }), env, { waitUntil() {} });
  assert.equal((await call('GET')).status, 404);
  assert.equal((await call('PUT', { body: new Uint8Array([9, 8, 7]) })).status, 200);
  assert.deepEqual([...new Uint8Array(await (await call('GET')).arrayBuffer())], [9, 8, 7]);
  assert.equal((await call('GET', { auth: 'd'.repeat(43) })).status, 403);
  assert.equal((await call('GET', { auth: 'x' })).status, 401, 'password check missing');
  assert.equal((await worker.fetch(new Request('https://app.test/api/backup/short', { headers: { 'x-sx-auth': 'c'.repeat(43) } }), {}, {})).status, 400);
  assert.equal((await call('POST')).status, 405);
  assert.equal((await call('GET', { env: { ACCESS_KEY: 'k' } })).status, 401, 'the server access key applies');
  assert.equal((await call('GET', { env: { ACCESS_KEY: 'k' }, key: 'k' })).status, 200);
  assert.equal((await call('DELETE')).status, 200);
  assert.equal((await worker.fetch(new Request('https://app.test/api/search?src=x&q=a', { method: 'POST' }), {}, {})).status, 405, 'other routes stay GET only');
});

// ---- notifications ----------------------------------------------------------------------------------

const b64u = s => Buffer.from(s, 'base64url');

async function rfcKeyPair() {
  // RFC 8291, appendix A: the application server's key pair.
  const pub = b64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url'), ext: true };
  return {
    privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
    publicKey: await crypto.subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, true, [])
  };
}

test('notifications: message encryption gives exactly the example of RFC 8291', async () => {
  const { encryptPayload } = await import('../src/push.js');
  const body = await encryptPayload('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg'
  }, { asKeyPair: await rfcKeyPair(), salt: b64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(Buffer.from(body).toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('notifications: VAPID token signed for the push service, checked with the public key', async () => {
  const { makeVapidKeys, vapidAuthorization, validEndpoint } = await import('../src/push.js');
  const v = await makeVapidKeys();
  const h = await vapidAuthorization('https://web.push.apple.com/QW1hbmRh', v, 'https://searchx.example.workers.dev', Date.UTC(2026, 10, 28));
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h);
  assert.ok(m, h);
  assert.deepEqual(JSON.parse(b64u(m[1]).toString()), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(b64u(m[2]).toString());
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://searchx.example.workers.dev');
  assert.equal(claims.exp, Date.UTC(2026, 10, 28) / 1000 + 12 * 3600);
  assert.equal(m[4], v.publicKey);
  const pub = await crypto.subtle.importKey('raw', b64u(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64u(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`)));
  assert.equal(validEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(validEndpoint('https://evil.example.com/push'), false, 'never sends anywhere else');
  assert.equal(validEndpoint('http://web.push.apple.com/abc'), false);
});

test('notifications: subscribe, a round of checks, a neutral notification only for new posts', async () => {
  const { Push, MemoryStorage } = await import('../src/push.js');
  const push = new Push({ storage: new MemoryStorage() }, {});
  const latest = new Map([['x:acc', ['3', '2', '1']], ['hstream:sample series 1', ['h1']]]);
  push.check = async f => latest.get(`${f.src}:${f.key.toLowerCase()}`) || [];
  const uaKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', uaKeys.publicKey)).toString('base64url');
  const endpoint = 'https://web.push.apple.com/QW1hbmRhIGFuZCBLYXRl';
  const post = (path, body) => push.fetch(new Request(`https://push${path}`, { method: 'POST', body: JSON.stringify(body) }));
  const key = await (await push.fetch(new Request('https://push/key'))).json();
  assert.match(key.publicKey, /^[\w-]{87}$/, '65-byte public key');
  assert.equal((await post('/subscribe', { subscription: { endpoint: 'https://evil.example/x', keys: { p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg' } } })).status, 400);
  assert.equal((await post('/subscribe', {
    subscription: { endpoint, keys: { p256dh, auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }, origin: 'https://searchx.example.workers.dev',
    follows: [{ src: 'x', key: 'acc', mode: 'porn' }, { src: 'hstream', key: 'Sample Series 1', mode: 'hentai' }, { src: 'evil', key: 'x' }, { src: 'x', key: '../etc' }]
  })).status, 200);
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return new Response('', { status: 201 }); };
  try {
    let r = await push.run({ batch: 5, now: 1e12 });
    assert.deepEqual(r, { checked: 2, sent: 0 }, 'first round: what exists is only noted');
    latest.set('x:acc', ['5', '4', '3', '2', '1']);
    r = await push.run({ batch: 5, now: 1e12 + 1000 });
    assert.deepEqual(r, { checked: 2, sent: 1 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, endpoint);
    assert.equal(sent[0].init.headers['Content-Encoding'], 'aes128gcm');
    assert.match(sent[0].init.headers.Authorization, /^vapid t=.+, k=/);
    // The phone can read it: decrypt like the phone does (RFC 8291) → a neutral text.
    const body = new Uint8Array(sent[0].init.body);
    const salt = body.slice(0, 16);
    const asPublic = body.slice(21, 21 + body[20]);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, uaKeys.privateKey, 256));
    const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
    const enc = new TextEncoder();
    const ikm = await hk(b64u('BTBZMqHH6r4Tts7J_aSIgg'), ecdh, new Uint8Array([...enc.encode('WebPush: info\0'), ...b64u(p256dh), ...asPublic]), 32);
    const cek = await hk(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hk(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), body.slice(21 + body[20])));
    const msg = JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
    assert.deepEqual({ title: msg.title, body: msg.body, url: msg.url }, { title: 'Nouveautés', body: '2 nouveautés', url: './?feed=1' });
    // Nothing new: nothing sent. New again but too soon after the last one: kept for later.
    r = await push.run({ batch: 5, now: 1e12 + 2000 });
    assert.equal(r.sent, 0);
    latest.set('hstream:sample series 1', ['h2', 'h1']);
    r = await push.run({ batch: 5, now: 1e12 + 60 * 1000 });
    assert.equal(r.sent, 0, 'at most one notification every 25 minutes');
    r = await push.run({ batch: 5, now: 1e12 + 30 * 60 * 1000 });
    assert.equal(r.sent, 1, 'then the waiting one');
    // The push service says the phone is gone: the subscription is removed.
    globalThis.fetch = async () => new Response('', { status: 410 });
    latest.set('x:acc', ['6', '5', '4']);
    await push.run({ batch: 5, now: 1e12 + 90 * 60 * 1000 });
    assert.equal((await push.storage.list({ prefix: 'sub:' })).size, 0);
  } finally {
    globalThis.fetch = F.mockFetch('');
  }
});

test('notifications: routes through the Worker, checks in turn when there are many follows', async () => {
  const worker = (await import('../src/worker.js')).default;
  const call = (path, init) => worker.fetch(new Request(`https://app.test${path}`, init), {}, { waitUntil() {} });
  const key = await (await call('/api/push/key')).json();
  assert.equal(key.ok, true);
  assert.equal((await call('/api/push/subscribe', { method: 'GET' })).status, 405);
  assert.equal((await call('/api/push/subscribe', { method: 'POST', body: 'not json' })).status, 400);
  assert.equal((await call('/api/push/test', { method: 'POST', body: JSON.stringify({ endpoint: 'https://web.push.apple.com/none' }) })).status, 404);
  const { Push, MemoryStorage } = await import('../src/push.js');
  const p = new Push({ storage: new MemoryStorage() }, {});
  const checked = [];
  p.check = async f => { checked.push(f.key); return []; };
  await p.storage.put('sub:1', { endpoint: 'https://web.push.apple.com/1', keys: {}, follows: ['a', 'b', 'c', 'd', 'e'].map(k => ({ src: 'x', key: k, mode: 'porn' })), known: {} });
  await p.run({ batch: 3 });
  await p.run({ batch: 3 });
  assert.deepEqual(checked, ['a', 'b', 'c', 'd', 'e', 'a'], 'a few per round, in turn');
});

test('notifications: the real checks read the sites (X posts, Hstream episodes of the series)', async () => {
  const { latestIds } = await import('../src/push.js');
  const x = await latestIds({ src: 'x', key: 'someone', mode: 'porn' });
  assert.ok(x.length > 3 && x.every(id => /^\d+$/.test(id)), 'one id per X post');
  const hs = await latestIds({ src: 'hstream', key: 'Sample Series 1', mode: 'hentai' });
  assert.deepEqual(hs, ['hstream:sample-series-1-1', 'hstream:sample-series-1-2']);
  const rg = await latestIds({ src: 'redgifs', key: 'SomeCreator', mode: 'porn' });
  assert.ok(rg.length > 10);
});

// ---- creators, exclusions on the server -----------------------------------------------------------

test('RedGIFs creators: "@name" asks the creator\'s own posts (server and relay)', async () => {
  const { redgifsSearchUrl, redgifsUserOf, redgifsRelayUrl } = await import('../public/js/shared/apis.js');
  assert.equal(redgifsUserOf('@Some.Creator-1'), 'Some.Creator-1');
  assert.equal(redgifsUserOf('@a b'), null);
  const u = new URL(redgifsSearchUrl({ q: '@Some.Creator', page: 2, sort: 'relevance', media: 'gif' }));
  assert.equal(u.pathname, '/v2/users/some.creator/search');
  assert.equal(u.searchParams.get('order'), 'latest');
  assert.equal(u.searchParams.get('type'), 'g');
  assert.equal(new URL(redgifsRelayUrl('relay.vercel.app', { q: '@Some.Creator', page: 1 })).searchParams.get('user'), 'some.creator');
  const worker = (await import('../src/worker.js')).default;
  const res = await (await worker.fetch(new Request('https://app.test/api/search?src=redgifs&q=%40someone&page=1&sort=relevance&media=all&dur=any&hd=any'), {}, { waitUntil() {} })).json();
  assert.equal(res.ok, true, JSON.stringify(res).slice(0, 200));
  assert.ok(res.items.length > 10 && res.items.every(it => it.by[0] === 'someone'));
});

test('relay version 2: creators; an unknown creator is said so', async () => {
  const { createRequire } = await import('node:module');
  const handler = createRequire(import.meta.url)('../../api/redgifs.js');
  const call = path => new Promise(resolve => {
    const res = { statusCode: 200, setHeader() {}, end: body => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }) };
    handler({ method: 'GET', url: path }, res);
  });
  assert.equal((await call('/api/redgifs?ping=1')).body.version, 3);
  const r = await call('/api/redgifs?user=SomeOne&order=latest');
  assert.equal(r.status, 200);
  assert.ok(r.body.gifs.every(g => g.userName === 'someone'));
  assert.equal((await call('/api/redgifs?user=nobody')).status, 404);
  assert.equal((await call('/api/redgifs?user=bad/name')).status, 400);
});

test('excluded words reach the sites that understand them (Rule34 negative tags, X search)', async () => {
  const urls = [];
  globalThis.fetch = async (input, init) => { urls.push(String(typeof input === 'string' ? input : input.url)); return F.mockFetch('')(input, init); };
  try {
    const worker = (await import('../src/worker.js')).default;
    const res = await worker.fetch(new Request('https://app.test/api/search?src=rule34&q=missionary&page=1&sort=relevance&media=all&dur=any&hd=any&not=big%20tits,rating:safe,anal'), {}, { waitUntil() {} });
    assert.equal(res.status, 200);
    const dapi = urls.find(u => u.includes('page=dapi'));
    const tags = new URL(dapi).searchParams.get('tags').split(' ');
    assert.ok(tags.includes('-big_tits') && tags.includes('-anal'), tags.join(' '));
    assert.ok(!tags.some(t => t.includes('rating:s')), 'never a metatag');
    const { withExclusions } = await import('../src/sources/x.js');
    assert.equal(withExclusions('blonde', ['anal', 'big tits']), 'blonde -anal -"big tits"');
  } finally {
    globalThis.fetch = F.mockFetch('');
  }
});

// ---- still online? -----------------------------------------------------------------------------------

test('"Vérifier les favoris": deleted only when the site clearly says so', async () => {
  const { checkAlive } = await import('../src/alive.js');
  const prev = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(typeof input === 'string' ? input : input.url));
    if (u.hostname === 'media.redgifs.com') return new Response('', { status: u.pathname.includes('gone') ? 404 : u.pathname.includes('busy') ? 503 : 200 });
    if (u.hostname === 'www.eporner.com') return new Response(u.pathname.includes('removed') ? '<html><title>Video has been deleted | Eporner</title></html>' : '<html><title>Clip 404 room | Eporner</title><h1>Clip</h1></html>', { status: 200 });
    if (u.hostname.startsWith('nitter.') && u.pathname.includes('/status/1111111')) return new Response('Tweet not found', { status: 404 });
    if (u.hostname.startsWith('nitter.')) return new Response('<div class="main-tweet">ok</div>', { status: 200 });
    if (u.hostname === 'evil.example') throw new Error('must never be called');
    return new Response('', { status: 200 });
  };
  try {
    assert.equal(await checkAlive({ src: 'redgifs', media: 'https://media.redgifs.com/Ok.mp4' }), 'alive');
    assert.equal(await checkAlive({ src: 'redgifs', media: 'https://media.redgifs.com/gone.mp4' }), 'dead');
    assert.equal(await checkAlive({ src: 'redgifs', media: 'https://media.redgifs.com/busy.mp4' }), 'unknown');
    assert.equal(await checkAlive({ src: 'eporner', url: 'https://www.eporner.com/video-removed/' }), 'dead');
    assert.equal(await checkAlive({ src: 'eporner', url: 'https://www.eporner.com/video-ok/' }), 'alive', '"404" in a title is not a deletion');
    assert.equal(await checkAlive({ src: 'x', user: 'someone', tweet: '1111111' }), 'dead');
    assert.equal(await checkAlive({ src: 'x', user: 'someone', tweet: '2222222' }), 'alive');
    assert.equal(await checkAlive({ src: 'eporner', url: 'https://evil.example/x', media: 'https://evil.example/y' }), 'unknown', 'only the sites SearchX searches');
  } finally {
    globalThis.fetch = prev;
  }
});

// ---- session ---------------------------------------------------------------------------------------

test('session: a search comes back with its results, tab and loading sites asked again', async () => {
  const { state, emptySearch } = await import('../public/js/state.js');
  const { snapshotSearch, restoreSearch } = await import('../public/js/search.js');
  state.settings.mode = 'porn';
  const S = { ...emptySearch(), query: 'blonde -anal', text: 'blonde', mode: 'porn', sent: 'blonde', minus: ['anal'], tab: 'eporner', tabChosen: true };
  S.per.eporner = { state: 'done', items: [{ id: 'eporner:1', src: 'eporner', type: 'video', title: 'Blonde', tags: [], by: [] }], page: 1, more: true, cursor: null, error: null, tags: null };
  S.per.x = { state: 'loading', items: [], page: 0, more: true };
  const snap = JSON.parse(JSON.stringify(snapshotSearch(S)));
  assert.equal(snap.per.x.state, 'retry');
  assert.equal(snap.per.eporner.items.length, 1);
  assert.equal(snapshotSearch({ ...emptySearch() }), null, 'nothing to keep on the home screen');
  state.filters = { ...state.filters, sources: ['eporner', 'x'], media: 'all', dur: 'any', hd: 'any', sort: 'relevance' };
  assert.equal(restoreSearch(snap), true);
  assert.equal(state.search.query, 'blonde -anal');
  assert.equal(state.search.tab, 'eporner');
  assert.deepEqual(state.search.results.map(i => i.id), ['eporner:1']);
  assert.equal(state.search.per.x.state, 'loading', 'asked again');
  assert.equal(restoreSearch({ ...snap, mode: 'hentai' }), false, 'another mode: not restored');
});

test('decoy profile: empty, saved apart, and security changes made there are not kept', async () => {
  const { state, enterDecoy, exitDecoy, updateSettings, storageKey } = await import('../public/js/state.js');
  state.favorites = [{ id: 'real' }];
  state.settings.pinHash = 'real-hash';
  state.settings.decoyHash = 'decoy-hash';
  enterDecoy();
  assert.equal(state.decoy, true);
  assert.deepEqual(state.favorites, []);
  assert.equal(storageKey('favorites'), 'decoy.favorites');
  assert.equal(storageKey('session'), 'decoy.session');
  assert.equal(storageKey('settings'), 'settings');
  updateSettings({ pinHash: null, layout: 'list' });
  exitDecoy();
  assert.equal(state.decoy, false);
  assert.equal(state.settings.pinHash, 'real-hash', 'the real code is back');
  assert.equal(state.settings.layout, 'list', 'harmless settings stay');
});

test('"@name" opens the site where the account exists: RedGIFs with the relay or when followed, X otherwise', async () => {
  const { state } = await import('../public/js/state.js');
  const { atTab } = await import('../public/js/search.js');
  state.settings.mode = 'porn';
  state.filters = { ...state.filters, sources: ['redgifs', 'x'], media: 'all' };
  state.follows = [];
  state.xFollows = [];
  state.settings.rgRelay = '';
  assert.equal(atTab('@someone'), 'x', 'no relay: X as before');
  assert.equal(atTab('blonde'), null);
  state.settings.rgRelay = 'https://relay.example';
  assert.equal(atTab('@someone'), null, 'with the relay: the first site where the account exists');
  state.settings.rgRelay = '';
  assert.equal(atTab('@some.creator'), null, 'not an X name');
  state.follows = [{ src: 'redgifs', key: 'SomeOne', mode: 'porn' }];
  assert.equal(atTab('@someone'), 'redgifs', 'a followed RedGIFs creator');
  state.xFollows = [{ user: 'someone' }];
  assert.equal(atTab('@someone'), 'x', 'followed on X too: X');
  state.follows = [];
  state.xFollows = [];
});

test('relay version 3: a RedGIFs too slow gives a clear 504 in JSON (not Vercel\'s own page)', async () => {
  const { createRequire } = await import('node:module');
  const handler = createRequire(import.meta.url)('../../api/redgifs.js');
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('/auth/temporary')) return new Response(JSON.stringify({ token: 't' }), { status: 200 });
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  };
  try {
    const r = await new Promise(resolve => {
      const res = { statusCode: 200, setHeader() {}, end: body => resolve({ status: res.statusCode, body: JSON.parse(body) }) };
      handler({ method: 'GET', url: '/api/redgifs?query=amateur' }, res);
    });
    assert.equal(r.status, 504);
    assert.match(r.body.error, /trop de temps/);
  } finally {
    globalThis.fetch = prev;
  }
});

test('the app says why RedGIFs came as its own page, and when a creator does not exist', async () => {
  const { state } = await import('../public/js/state.js');
  const { searchSource } = await import('../public/js/api.js');
  const prev = globalThis.fetch;
  state.settings.mode = 'porn';
  state.settings.rgRelay = 'https://relay.example';
  const input = { q: '@nobody', page: 1, sort: 'relevance', media: 'all', dur: 'any', hd: 'any', cursor: '', not: [] };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: "Ce créateur n'existe pas sur RedGIFs." }), { status: 404 });
    await assert.rejects(searchSource('redgifs', input), e => e.kind === 'nouser' && /Aucun créateur « @nobody »/.test(e.message));
    globalThis.fetch = async () => new Response('An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT', { status: 504 });
    const slow = await searchSource('redgifs', { ...input, q: 'amateur' });
    assert.equal(slow.embed, true, "RedGIFs' own page meanwhile");
    assert.equal(slow.relayError, 'RedGIFs a mis trop de temps à répondre');
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Recherche vide.' }), { status: 400 });
    assert.match((await searchSource('redgifs', input)).relayError, /mets à jour le relais/, 'a relay from before 2.8');
  } finally {
    globalThis.fetch = prev;
    state.settings.rgRelay = '';
  }
});
