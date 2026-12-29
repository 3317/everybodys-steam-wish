import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { aggregate, view } from '../src/lib/aggregate.js';
import { CONSENT_REVISION, consentStatus } from '../src/lib/consent.js';
import { claimCooldown, secondsLeft } from '../src/lib/cooldown.js';
import { freeGamesMarkdown, libraryView } from '../src/lib/library.js';
import { loadDetails, loadOwnApps, loadPublicWishlist } from '../src/lib/steam.js';
import { accountToSteamId, matchFamily, normalizeGroupUrl, normalizeProfile, parseOwnedGames, parseSelfId, parseStoreItem, parseWishlistPage } from '../src/lib/parse.js';
import { isNewer } from '../src/lib/update.js';
import { LOCALES, matchLocale } from '../src/lib/i18n.js';

const A = '76561190000000001', B = '76561190000000002', C = '76561190000000003';

test('first use and erased data require the initial notice', () => {
  assert.equal(consentStatus(), 'initial');
  assert.equal(consentStatus({}), 'initial');
  assert.equal(consentStatus({ agreed: false, consentRevision: CONSENT_REVISION }), 'initial');
});

test('legacy consent and an outdated revision require renewed agreement', () => {
  assert.equal(consentStatus({ agreed: true }), 'renew');
  assert.equal(consentStatus({ agreed: true, consentRevision: CONSENT_REVISION - 1 }), 'renew');
  assert.equal(consentStatus({ agreed: true, consentRevision: CONSENT_REVISION }), 'current');
});

test('one cooldown starts on the first press and rejected presses do not extend it', async () => {
  const data = {};
  const storage = {
    get: async () => ({ ...data }),
    set: async (changes) => Object.assign(data, changes),
  };
  assert.deepEqual(await claimCooldown(storage, 1000), { started: true, until: 61000 });
  assert.equal(secondsLeft(data.cooldownUntil, 1000), 60);
  assert.equal(secondsLeft(data.cooldownUntil, 60999), 1);
  assert.deepEqual(await claimCooldown(storage, 60999), { started: false, until: 61000 });
  assert.equal(secondsLeft(data.cooldownUntil, 61000), 0);
  assert.equal(secondsLeft(data.cooldownUntil, 62000), 0);
  assert.deepEqual(await claimCooldown(storage, 61000), { started: true, until: 121000 });
});

test('a second Steam request bypasses the browser cache and returns changed wishlists, ownership and prices', async (t) => {
  const locks = { request: async (_name, _options, grant) => { grant(); } };
  t.mock.getter(globalThis, 'navigator', () => ({ locks }));
  t.mock.method(globalThis, 'setTimeout', (release) => release());
  let version = 1;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.cache, 'no-store');
    if (url.includes('dynamicstore/userdata')) {
      assert.equal(options.credentials, 'include');
      return Response.json({ rgOwnedApps: [version], rgOwnedPackages: [1] });
    }
    assert.equal(options.credentials, 'omit');
    if (url.includes('GetWishlist')) return Response.json({ response: { items: [{ appid: version }] } });
    assert.ok(url.includes('GetItems'));
    const item = { id: 1, appid: 1, type: 0, success: 1, best_purchase_option: { final_price_in_cents: version * 100 } };
    return Response.json({ response: { store_items: [item] } });
  });
  for (version of [1, 2]) {
    assert.deepEqual((await loadPublicWishlist(A)).apps, [version]);
    assert.deepEqual(await loadOwnApps(), [version]);
    const { value } = await loadDetails([1], { language: 'japanese', country: 'JP' }).next();
    assert.equal(value.get(1).price, version * 100);
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test('counts each person once and puts the most wanted game first', () => {
  const lists = new Map([[A, { apps: [10, 20, 20] }], [B, { apps: [20] }], [C, { apps: [10, 20] }]]);
  assert.deepEqual(aggregate([A, B], lists), [{ appid: 20, wanters: [A, B] }, { appid: 10, wanters: [A] }]);
  assert.deepEqual(aggregate(['nobody'], lists), []);
});

test('filters and sorts', () => {
  const info = (o) => ({ name: 'x', discount: 0, released: 1, price: 100, reviewPct: 50, ...o });
  const games = [{ appid: 1, wanters: [A, B] }, { appid: 2, wanters: [A] }, { appid: 3, wanters: [A] }, { appid: 4, wanters: [A] }];
  const details = new Map([
    [1, info({ name: 'Blue Sky', price: 300 })], [2, info({ name: 'Red', discount: 50, price: null })],
    [3, null], [4, info({ name: 'Adult', adult: true, price: 1 })]]);
  const ids = (o) => view(games, details, o).map((g) => g.appid);
  assert.deepEqual(ids({}), [1, 2]);
  assert.deepEqual(ids({ adult: true, sort: 'price' }), [4, 1, 2], 'unknown price goes last');
  assert.deepEqual(ids({ sale: true }), [2]);
  assert.deepEqual(ids({ min: 2 }), [1]);
  assert.deepEqual(ids({ search: 'sky blue' }), [1]);
  assert.deepEqual(ids({ sort: 'discount' }), [2, 1]);
  assert.deepEqual(ids({ owned: new Set([1]) }), [2]);
});

test('filters by Steam Family Sharing, price and game type even while details are loading', () => {
  const item = (appid, feature_categoryids, extra) => [appid, parseStoreItem({
    success: 1, appid, name: String(appid), type: 0, categories: { feature_categoryids }, ...extra,
  })];
  const details = new Map([
    item(1, [22, 62]), item(2, [63], { is_free: true }), item(3, undefined),
    item(4, [62], { type: 4 }), item(5, [62], { best_purchase_option: { final_price_in_cents: '0' } }),
    [6, null],
  ]);
  const games = [1, 2, 3, 4, 5, 6, 7].map((appid) => ({ appid, wanters: [A] }));
  const ids = (filters) => view(games, details, filters).map((g) => g.appid);
  assert.deepEqual(ids({}), [1, 2, 3, 4, 5, 7]);
  assert.deepEqual(ids({ excludeFree: true }), [1, 3, 4]);
  assert.deepEqual(ids({ familyOnly: true }), [1, 4, 5]);
  assert.deepEqual(ids({ familyOnly: true, excludeFree: true }), [1, 4]);
  const library = games.map(({ appid }) => ({ appid, wanters: [] }));
  const rows = view(library, details, { min: 0, gamesOnly: true, sort: 'price' });
  assert.deepEqual(rows.map((g) => g.appid), [2, 5, 1, 3]);
});

test('free games include zero-price giveaways but not paid trials, bundles or unknown prices', () => {
  const free = (buy, extra) => parseStoreItem({ success: 1, appid: 1, type: 0, best_purchase_option: buy, ...extra }).free;
  const temporary = { is_free: true, is_free_temporarily: true };
  assert.ok(free(undefined, { is_free: true }));
  assert.ok(free({ final_price_in_cents: '0', discount_pct: 100, is_free_to_keep: true }, temporary));
  assert.ok(free({ final_price_in_cents: 0 }));
  assert.ok(free({ discount_pct: 100 }));
  assert.ok(free({ is_free_to_keep: true }));
  assert.ok(!free({ final_price_in_cents: '599' }, temporary));
  assert.ok(!free(undefined, temporary));
  assert.ok(!free(undefined, { is_free: true, free_weekend: {} }));
  assert.ok(!free({ final_price_in_cents: '0', free_to_keep_ends: 1 }, temporary));
  assert.ok(!free({ final_price_in_cents: '0', bundleid: 9 }));
  assert.ok(!free({ discount_pct: 100, included_game_count: 2 }));
  assert.ok(!free(undefined, { is_free: true, release: { is_coming_soon: true } }));
  assert.ok(!free(undefined));
  for (const price of [undefined, null, '', ' ', 'oops', '-1']) assert.ok(!free({ final_price_in_cents: price }));
});

test('library output lists free owned games as Markdown, respecting adult settings and escaping names', () => {
  const game = (appid, name, extra) => [appid, parseStoreItem({ success: 1, appid, name, type: 0, is_free: true, ...extra })];
  const details = new Map([
    game(1, 'Z [one]\n*two*'),
    game(2, 'A', { is_free: false, best_purchase_option: { final_price_in_cents: '0', discount_pct: 100 } }),
    game(3, 'Paid', { is_free: false, best_purchase_option: { final_price_in_cents: '100' } }),
    game(4, 'Adult', { content_descriptorids: [3] }), game(5, 'DLC', { type: 4 }),
    game(6, 'Not owned'), [7, null],
  ]);
  const apps = [1, 2, 3, 4, 5, 7, 8];
  assert.deepEqual(libraryView(apps, details, { excludeFree: true }).map((g) => g.appid), [3]);
  assert.equal(freeGamesMarkdown(apps, details, false), [
    '- [A](https://store.steampowered.com/app/2/)',
    '- [Z \\[one\\] \\*two\\*](https://store.steampowered.com/app/1/)',
  ].join('\n'));
  assert.ok(freeGamesMarkdown(apps, details, true).includes('[Adult](https://store.steampowered.com/app/4/)'));
  assert.equal(freeGamesMarkdown([3, 4, 5, 7, 8], details, false), '');
});

test('a library export includes owned games beyond the wishlist ranking limit', () => {
  const apps = Array.from({ length: 2001 }, (_, i) => i + 1);
  const details = new Map([[2001, { isGame: true, free: true, name: 'Last' }]]);
  assert.equal(freeGamesMarkdown(apps, details, false), '- [Last](https://store.steampowered.com/app/2001/)');
});

test('accepts the ways people write a profile or group', () => {
  assert.equal(accountToSteamId('22202'), '76561197960287930');
  assert.equal(normalizeProfile('22202'), 'https://steamcommunity.com/profiles/76561197960287930');
  assert.equal(normalizeProfile('https://steamcommunity.com/id/some_name/?l=x'), 'https://steamcommunity.com/id/some_name');
  assert.equal(normalizeProfile('some_name'), 'https://steamcommunity.com/id/some_name');
  assert.equal(normalizeProfile('https://evil.example/id/x'), null);
  assert.equal(normalizeProfile('https://steamcommunity.com.evil.example/id/x'), null);
  assert.equal(normalizeGroupUrl('steamcommunity.com/groups/Valve/members'), 'https://steamcommunity.com/groups/Valve');
  assert.equal(normalizeGroupUrl('https://steamcommunity.com/id/x'), null);
});

test('matches family cards to friends without guessing', () => {
  const a = 'a'.repeat(40), b = 'b'.repeat(40), def = 'fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb';
  const friend = (id, name, hash) => ({ id, name, avatar: `https://avatars.example/${hash}_medium.jpg` });
  const friends = [friend('1', 'Ann', a), friend('2', 'Bob', b), friend('3', 'Cy', b), friend('4', 'Dee', def), friend('5', 'Twin', def), friend('6', 'Twin', def)];
  const card = (name, avatar, self = false) => ({ name, avatar, self });
  assert.deepEqual(matchFamily([card('Me', a, true), card('Renamed', a), card('Cy', b), card('Dee', def)], friends), { ids: ['1', '3', '4'], unmatched: [] });
  assert.deepEqual(matchFamily([card('Stranger', def), card('Twin', def), card('Zed', b)], friends), { ids: [], unmatched: ['Stranger', 'Twin', 'Zed'] });
});

test('detects sign-in state', () => {
  assert.equal(parseSelfId(`g_steamID = "${A}";`), A);
  assert.equal(parseSelfId('g_steamID = false;'), null);
});

test('reads the wishlist page data', () => {
  const page = (loggedIn, queries) => JSON.stringify({ UserConfig: { logged_in: loggedIn }, renderContext: { queryData: JSON.stringify({ queries }) } });
  const q = { queryKey: ['WishlistSortedFiltered', A, 0], state: { data: { steamid: A, items: [{ appid: 7 }] } } };
  assert.deepEqual(parseWishlistPage(page(true, [q]), A), { status: 'ok', apps: [7] });
  assert.equal(parseWishlistPage(page(true, [q]), B).status, 'private');
  assert.equal(parseWishlistPage(page(false, []), A).status, 'signedOut');
  assert.equal(parseWishlistPage('', A).status, 'unknown');
});

test('reads owned games and notices a signed-out page', () => {
  const page = (loggedIn, queries) => JSON.stringify({ UserConfig: { logged_in: loggedIn }, renderContext: { queryData: JSON.stringify({ queries }) } });
  const q = { queryKey: ['OwnedGames', A, 'japanese'], state: { data: [{ appid: 7 }, { appid: 8 }] } };
  assert.deepEqual(parseOwnedGames(page(true, [q]), A), { status: 'ok', apps: [7, 8] });
  assert.deepEqual(parseOwnedGames(page(true, [q]), B), { status: 'ok', apps: [] });
  assert.equal(parseOwnedGames(page(false, []), A).status, 'signedOut');
  assert.equal(parseOwnedGames('<html>', A).status, 'unknown');
});

test('marks bundle prices and drops delisted items', () => {
  assert.equal(parseStoreItem({ success: 15, id: 1 }), null);
  const item = parseStoreItem({ success: 1, appid: 1, name: 'G', best_purchase_option: { bundleid: 9, purchase_option_name: 'Pack', final_price_in_cents: '500', discount_pct: 10 } });
  assert.equal(item.bundle, 'Pack');
  assert.equal(item.price, 500);
});

test('every language has every text, with the same placeholders', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const texts = (code) => Object.fromEntries(Object.entries(JSON.parse(read(`../src/_locales/${code}/messages.json`))).map(([k, v]) => [k, v.message]));
  const src = read('../src/app.js');
  const en = texts('en');
  const used = [...src.matchAll(/\bt\('(\w+)'|: '(err\w+)'/g)].map((m) => m[1] ?? m[2]);
  assert.ok(used.length > 60);
  for (const key of used) assert.ok(en[key], key);
  for (const key of [
    'friends', 'family', 'groups', 'myLibrary', 'settings', 'onSale', 'released', 'excludeFree', 'familyOnly',
    'hideOwn', 'hideFamily', 'language', 'theme', 'startTab', 'updateCheck', 'region', 'showAdult', 'cooldown',
  ]) assert.ok(en[key], key);
  for (const key of ['wanted', 'discount', 'price', 'review', 'release', 'name']) assert.ok(en[`sort_${key}`], key);
  assert.deepEqual(readdirSync(new URL('../src/_locales', import.meta.url)).sort(), Object.keys(LOCALES).sort());
  const subs = (s) => [...new Set(s.match(/\$\d/g))].sort().join();
  for (const code of Object.keys(LOCALES)) {
    const own = texts(code);
    assert.deepEqual(Object.keys(own), Object.keys(en), code);
    for (const key of Object.keys(en)) assert.equal(subs(own[key]), subs(en[key]), `${code} ${key}`);
    assert.ok(own.extDesc.length <= 132, `${code}: stores allow 132 characters`);
  }
});

test('picks the closest language', () => {
  const cases = { ja: 'ja', 'en-GB': 'en', 'pt-BR': 'pt_BR', pt: 'pt_PT', 'es-MX': 'es_419', es: 'es', 'zh-Hant-HK': 'zh_TW', 'zh-CN': 'zh_CN', nb: 'no', eo: 'en' };
  for (const [tag, code] of Object.entries(cases)) assert.equal(matchLocale(tag), code, tag);
});

test('compares versions by number', () => {
  assert.ok(isNewer('1.10.0', '1.9.0'));
  assert.ok(isNewer('1.1', '1.0.9'));
  assert.ok(!isNewer('1.1.0', '1.1'));
  assert.ok(!isNewer('1.0.0', '1.1.0'));
});
