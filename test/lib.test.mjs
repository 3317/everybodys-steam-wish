import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { aggregate, view } from '../src/lib/aggregate.js';
import { accountToSteamId, matchFamily, normalizeGroupUrl, normalizeProfile, parseOwnedGames, parseSelfId, parseStoreItem, parseWishlistPage } from '../src/lib/parse.js';
import { isNewer } from '../src/lib/update.js';
import { LOCALES, matchLocale } from '../src/lib/i18n.js';

const A = '76561190000000001', B = '76561190000000002', C = '76561190000000003';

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
  for (const key of ['friends', 'family', 'groups', 'settings', 'onSale', 'released', 'hideOwn', 'hideFamily', 'language', 'theme', 'startTab', 'updateCheck', 'region', 'showAdult']) assert.ok(en[key], key);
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
