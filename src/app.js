import { aggregate, view } from './lib/aggregate.js';
import { readFamily } from './lib/family.js';
import { LOCALES, localeTag, setLanguage, steamLanguage, t } from './lib/i18n.js';
import { icon } from './lib/icons.js';
import { clearImages, pruneImages, showSaved } from './lib/images.js';
import { matchFamily, normalizeGroupUrl, normalizeProfile } from './lib/parse.js';
import * as steam from './lib/steam.js';
import { REPO, currentVersion, fromZip, isNewer, latestVersion } from './lib/update.js'; // zip only

const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

const MAX_PEOPLE = 500;
const MAX_GAMES = 2000;
const PAGE = 50;
const HOUR = 60 * 60 * 1000;
const KEEP_FOR = 7 * 24 * HOUR;  // saved data is shown for this long
const FRESH_FOR = HOUR;          // pressing the button re-reads anything older
const ORIGINS = ['https://steamcommunity.com/*', 'https://store.steampowered.com/*', 'https://api.steampowered.com/*'];
const PRIVACY_URL = 'https://github.com/3317/everybodys-steam-wish/blob/main/PRIVACY.md';
const REGIONS = 'AE AR AT AU AZ BD BE BG BO BR BY CA CH CL CN CO CR CY CZ DE DK EC EE ES FI FR GB GE GR HK HR HU ID IE IL IN IS IT JP KR KW KZ LK LT LU LV MA MX MY NL NO NZ OM PE PH PK PL PT PY QA RO RS RU SA SE SG SI SK TH TR TW UA US UY VN ZA'.split(' ');
const TABS = { friends: 'friends', family: 'family', group: 'groups', settings: 'settings' };
const NO_FILTERS = { sort: 'wanted', min: 1, sale: false, released: false, hideOwn: false, hideFamily: false };

function guessRegion() {
  for (const lang of [api.i18n.getUILanguage(), ...navigator.languages]) {
    const region = lang.match(/-([A-Z]{2})$/)?.[1] ?? { ja: 'JP', ko: 'KR' }[lang];
    if (REGIONS.includes(region)) return region;
  }
  return 'US';
}

// ---- State. `saved` goes to extension storage; everything else dies with the tab.
const saved = {
  self: null, people: {}, friends: [], family: [], added: [], wishlists: {}, owned: {},
  off: { friends: [], family: [] }, // people unticked in each list
  filters: { friends: { ...NO_FILTERS }, family: { ...NO_FILTERS }, group: { ...NO_FILTERS } },
  settings: {
    region: guessRegion(), language: 'auto', theme: 'auto', adult: false, startTab: 'last',
    updates: true, // zip only
  },
  lastTab: 'friends', panel: true,
  update: null, // {at, version} of the last look for a new version; zip only
  agreed: false, // nothing is read from Steam before the user accepts the notice
};
const people = new Map();     // id -> {id, name, avatar}
const wishlists = new Map();  // id -> {status, apps, at}
const owned = new Map();      // id -> {apps, at}, for the user and family only
const details = new Map();    // appid -> store item | null
const detailsAt = new Map();  // appid -> when it was read
let detailsChanged = false;
const off = { friends: new Set(), family: new Set(), group: new Set() };
const searches = { friends: '', family: '', group: '' };
let groups = [];
let group = { url: '', ids: [], more: false };
let tab = 'friends';
let games = [];
let matches = []; // games after filtering and sorting; the first `shown` are on the page
let shown = PAGE;
let running = null;

// Group members are strangers, so nothing about them is written to disk.
const peopleToKeep = () => new Set([saved.self, ...saved.friends, ...saved.family, ...saved.added].filter(Boolean));

async function save() {
  try { await write(); } catch (e) { storageFailed(e); }
}
async function write() {
  const keep = peopleToKeep();
  const relatives = new Set([saved.self, ...saved.family]);
  const pick = (map, ids) => Object.fromEntries([...map].filter(([id]) => ids.has(id)));
  saved.people = pick(people, keep);
  saved.wishlists = pick(wishlists, keep);
  saved.owned = pick(owned, relatives);
  saved.off = { friends: [...off.friends], family: [...off.family] };
  await api.storage.local.set({ state: saved });
  if (!detailsChanged) return;
  detailsChanged = false;
  const items = [...details].map(([appid, item]) => [appid, detailsAt.get(appid), item]);
  await api.storage.local.set({ details: { language: steamLanguage(), region: saved.settings.region, items } })
    .catch((e) => { detailsChanged = true; throw e; });
}
/** Offers to start over: it frees the space, and gets past data that cannot be read. */
function storageFailed(e) {
  console.error(e);
  if ($('notice').hidden) notice(t('errStorage'), button('trash', t('erase'), erase)); // never hide an earlier problem
}

async function restore() {
  const { state, details: store } = await api.storage.local.get(['state', 'details']);
  if (state) {
    for (const key of Object.keys(saved)) {
      if (state[key] === undefined) continue;
      saved[key] = ['settings', 'filters'].includes(key) ? { ...saved[key], ...state[key] } : state[key];
    }
    if (state.country) saved.settings.region = state.country; // versions before the settings tab
    if (!state.off && saved.self) saved.off.friends = [saved.self];
  }
  const recent = ([, value]) => Date.now() - value.at < KEEP_FOR;
  for (const p of Object.values(saved.people)) people.set(p.id, p);
  for (const [id, w] of Object.entries(saved.wishlists).filter(recent)) wishlists.set(id, w);
  for (const [id, o] of Object.entries(saved.owned).filter(recent)) owned.set(id, o);
  for (const list of ['friends', 'family']) off[list] = new Set(saved.off[list]);
  await setLanguage(saved.settings.language);
  if (store?.language === steamLanguage() && (store.region ?? store.country) === saved.settings.region) {
    for (const [appid, at, item] of store.items) if (Date.now() - at < KEEP_FOR) { details.set(appid, item); detailsAt.set(appid, at); }
  }
  const start = saved.settings.startTab === 'last' ? saved.lastTab : saved.settings.startTab;
  tab = TABS[start] ? start : 'friends';
}

const addedOnly = () => saved.added.filter((id) => !saved.friends.includes(id) && id !== saved.self);
const idsInTab = () => ({
  friends: [saved.self, ...saved.friends, ...addedOnly()].filter(Boolean),
  family: saved.family,
  group: group.ids,
}[tab] ?? []);
const chosen = () => idsInTab().filter((id) => !off[tab].has(id));
const hasFamily = () => saved.family.some((id) => id !== saved.self);

// ---- Small DOM helpers (text only, never innerHTML)
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.filter((c) => c != null && c !== ''));
  return el;
}
const button = (name, text, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, icon(name), text);
const options = (entries, value) => entries.map(([v, text]) => h('option', { value: v, selected: v === value }, text));
const number = (n) => n.toLocaleString(localeTag());
const dateTime = (at) => new Date(at).toLocaleString(localeTag(), { dateStyle: 'short', timeStyle: 'short' });

function nameOf(id) {
  const name = people.get(id)?.name ?? id;
  return id === saved.self ? t('self', name) : name;
}
function avatar(id) {
  const src = people.get(id)?.avatar;
  if (!src) return h('span', { className: 'avatar', title: nameOf(id), 'aria-hidden': 'true' }, [...nameOf(id)][0]);
  const img = h('img', { className: 'avatar', alt: '', title: nameOf(id), loading: 'lazy' });
  if (peopleToKeep().has(id)) return showSaved(img, src);
  img.src = src;
  return img;
}

function notice(text, action) {
  $('notice').hidden = !text;
  $('notice').replaceChildren(...(text ? [icon('alert'), h('span', {}, text), action].filter(Boolean) : []));
}
const progress = (text) => { $('progressText').textContent = text; };

function showError(e, jobSite = 'community') {
  if (e.name === 'AbortError') return;
  const texts = { signedOut: 'errSignedOut', busy: 'errBusy', changed: 'errChanged', familyNone: 'errNoFamily' };
  if (!e.code) console.error(e);
  if (e.code === 'notFound') return notice(t('errNotFound', group.url || 'Steam'));
  const signIn = e.code === 'signedOut' && h('a', {
    target: '_blank', rel: 'noopener',
    href: (e.site ?? jobSite) === 'store' ? 'https://store.steampowered.com/login/' : 'https://steamcommunity.com/login/home/',
  }, t('signIn'));
  notice(t(texts[e.code] ?? 'errNetwork'), signIn);
}

/** Runs one job at a time, with a stop button. */
async function job(fn, site) {
  if (running || !saved.agreed) return;
  running = new AbortController();
  notice('');
  progress('…');
  render();
  try {
    if (!(await api.permissions.contains({ origins: ORIGINS }))) { askPermission(); return; }
    await fn(running.signal);
  } catch (e) {
    showError(e, site);
  } finally {
    running = null;
    await save();
    render();
  }
}
function askPermission() {
  notice(t('needPermission'), h('button', {
    onclick: async () => { if (await api.permissions.request({ origins: ORIGINS })) notice(''); },
  }, t('allow')));
}

// ---- Jobs
async function readFriends(signal) {
  const { self, friends } = await steam.loadFriends(signal);
  if (saved.self && saved.self !== self.id) {
    saved.family = []; saved.added = [];
    wishlists.clear(); owned.clear();
    off.friends.clear(); off.family.clear();
  }
  if (saved.self !== self.id) off.friends.add(self.id);
  saved.self = self.id;
  people.set(self.id, self);
  friends.sort((a, b) => a.name.localeCompare(b.name));
  for (const p of friends) people.set(p.id, p);
  saved.friends = friends.map((p) => p.id);
}
const loadFriends = () => job(readFriends);

const importFamily = () => job(async (signal) => {
  const cards = await readFamily(api, signal);
  await readFriends(signal); // current names and avatars, to tell who is who
  const { ids, unmatched } = matchFamily(cards, saved.friends.map((id) => people.get(id)));
  if (unmatched.length) notice(t('familyUnmatched', unmatched.join(', ')));
  if (!ids.length) return;
  saved.family = [...new Set([saved.self, ...saved.family, ...ids])];
  tab = saved.lastTab = 'family';
}, 'store');

const loadGroups = () => job(async (signal) => { groups = await steam.loadGroups(signal); });

const loadMembers = (url) => job(async (signal) => {
  group = { url, ids: [], more: false };
  const { people: found, more } = await steam.loadGroupMembers(url, signal);
  for (const p of found) if (!people.has(p.id)) people.set(p.id, p);
  off.group.clear();
  group = { url, ids: found.map((p) => p.id), more };
});

function addPeople(text) {
  const lines = text.split(/\n/).map((s) => s.trim()).filter(Boolean);
  return lines.length > MAX_PEOPLE ? notice(t('tooMany', MAX_PEOPLE)) : job((signal) => readProfiles(lines, signal));
}
async function readProfiles(lines, signal) {
  const failed = [];
  for (const line of lines) {
    const url = normalizeProfile(line);
    try {
      if (!url) throw new steam.SteamError('notFound');
      const p = await steam.loadProfile(url, signal);
      people.set(p.id, p);
      if (!saved.added.includes(p.id)) saved.added.push(p.id);
    } catch (e) {
      if (e.code !== 'notFound') throw e;
      failed.push(line);
    }
  }
  if (failed.length) notice(t('errNotFound', failed.join(', ')));
}

function roundUp() {
  const ids = chosen(), filters = saved.filters[tab];
  if (ids.length > MAX_PEOPLE) return notice(t('tooMany', MAX_PEOPLE));
  shown = PAGE;
  return job(async (signal) => {
    if (saved.self && !people.get(saved.self)?.avatar) {
      // Only cosmetic, so a failure here must not stop the round-up.
      const me = await steam.loadProfile(`https://steamcommunity.com/profiles/${saved.self}`, signal)
        .catch((e) => { if (e.name === 'AbortError' || e.code === 'busy') throw e; });
      if (me) people.set(me.id, me);
    }
    const lastLook = (list) => list?.checked ?? list?.at;
    const todo = ids.filter((id) => !(Date.now() - lastLook(wishlists.get(id)) < FRESH_FOR));
    let done = 0;
    for (const id of todo) {
      progress(t('progressWishlists', ++done, todo.length));
      const fresh = await steam.loadPublicWishlist(id, signal);
      const old = wishlists.get(id), now = Date.now();
      // Keep a friends-only list that was read while signed in; the public API cannot see it. It keeps its age.
      const keep = fresh.status === 'hidden' && old && old.status !== 'hidden';
      wishlists.set(id, keep ? { ...old, checked: now } : { ...fresh, at: now });
    }
    await loadDetails(ids, signal);
    await loadLibraries(filters, signal);
  });
}

function retrySignedIn(retry) {
  const ids = chosen();
  return job(async (signal) => {
    let done = 0;
    for (const id of retry) {
      progress(t('progressWishlists', ++done, retry.length));
      wishlists.set(id, { ...(await steam.loadWishlistSignedIn(id, signal)), at: Date.now() });
    }
    await loadDetails(ids, signal);
  }, 'store');
}

const topGames = (ids) => aggregate(ids, wishlists).slice(0, MAX_GAMES);

async function loadDetails(ids, signal) {
  const want = topGames(ids).map((g) => g.appid).filter((id) => !(Date.now() - detailsAt.get(id) < FRESH_FOR));
  let done = 0;
  for await (const batch of steam.loadDetails(want, { language: steamLanguage(), country: saved.settings.region }, signal)) {
    for (const [id, item] of batch) { details.set(id, item); detailsAt.set(id, Date.now()); }
    detailsChanged = true;
    done += batch.size;
    progress(t('progressGames', done, want.length));
    if (tab !== 'settings') renderResults();
  }
}

/** Whose libraries the ticked filters need. The family's library includes the user's own. */
const librariesFor = (filters) => [...new Set([
  ...(filters.hideOwn || filters.hideFamily ? [saved.self] : []),
  ...(filters.hideFamily ? saved.family : []),
])];

async function loadLibraries(filters, signal) {
  let ids = librariesFor(filters);
  try {
    if (ids.length && !saved.self) { await readFriends(signal); ids = librariesFor(filters); }
    const todo = ids.filter((id) => !(Date.now() - owned.get(id)?.at < FRESH_FOR));
    let done = 0;
    for (const id of todo) {
      progress(t('progressLibraries', ++done, todo.length));
      const apps = await (id === saved.self ? steam.loadOwnApps(signal) : steam.loadOwnedGames(id, signal));
      owned.set(id, { apps, at: Date.now() });
    }
  } catch (e) {
    // A filter that is ticked but not working would mislead, so untick what could not be loaded.
    if (!owned.has(saved.self)) filters.hideOwn = false;
    if (ids.some((id) => !owned.has(id))) filters.hideFamily = false;
    throw e;
  }
  const empty = ids.filter((id) => !owned.get(id).apps.length);
  if (empty.length) notice(t('libraryUnreadable', empty.map(nameOf).join(', ')));
}

/** Reads whatever the open tab shows but does not have yet, e.g. after the language or a tab was changed. */
function completeTab() {
  if (tab === 'settings' || running) return;
  const ids = chosen(), filters = saved.filters[tab];
  const incomplete = topGames(ids).some((g) => !details.has(g.appid)) || librariesFor(filters).some((id) => !owned.has(id));
  if (!incomplete || !ids.some((id) => wishlists.has(id))) return;
  job(async (signal) => { await loadDetails(ids, signal); await loadLibraries(filters, signal); }, 'store');
}

// zip only: start
/** Looks for a new version at most once a day. Being offline is no reason to bother anyone. */
async function checkUpdate() {
  if (!fromZip() || !saved.settings.updates || Date.now() - saved.update?.at < 24 * HOUR) return;
  const version = await latestVersion() ?? saved.update?.version;
  saved.update = { at: Date.now(), version }; // a failed look counts too
  save();
  renderUpdate();
}
function renderUpdate() {
  const { version } = saved.update ?? {};
  $('update').hidden = !(saved.agreed && saved.settings.updates && fromZip() && version && isNewer(version, currentVersion()));
  if ($('update').hidden) return;
  $('update').replaceChildren(icon('info'), h('strong', {}, t('updateAvailable', version)),
    h('a', { href: `https://github.com/${REPO}/releases/latest`, target: '_blank', rel: 'noopener' }, t('download')),
    button('refresh', t('reload'), async () => { await api.storage.local.set({ reopen: true }); api.runtime.reload(); }),
    h('p', { className: 'hint' }, t('updateHow')));
}
// zip only: end

// ---- Rendering: frame
function openTab(key) {
  tab = saved.lastTab = key;
  shown = PAGE;
  if (!running) notice('');
  save();
  render();
  scrollTo(0, 0);
  $(`tab-${key}`).focus({ preventScroll: true });
  completeTab();
}

function renderFrame() {
  const active = document.activeElement?.id;
  $('tabs').replaceChildren(...Object.entries(TABS).map(([key, label]) => h('button', {
    type: 'button', role: 'tab', id: `tab-${key}`, 'aria-selected': String(key === tab), 'aria-controls': 'panel',
    onclick: () => openTab(key),
  }, icon(key), t(label) + (key === 'friends' && addedOnly().length ? '＋' : ''))));
  if (active?.startsWith('tab-')) $(active)?.focus({ preventScroll: true });
  $('panel').setAttribute('aria-labelledby', `tab-${tab}`);
  document.body.classList.toggle('no-side', !saved.agreed || tab === 'settings' || !saved.panel);
  $('tabs').hidden = !saved.agreed;
  $('consent').hidden = saved.agreed;
  $('panelToggle').hidden = !saved.agreed || tab === 'settings';
  $('panelToggle').setAttribute('aria-expanded', String(saved.panel));
  $('results').hidden = !saved.agreed || tab === 'settings';
  $('settings').hidden = !saved.agreed || tab !== 'settings';
  $('progress').hidden = !running;
  renderUpdate(); // zip only
}

// ---- Rendering: side panel
function renderSource() {
  const parts = {
    friends: () => [
      button(saved.friends.length ? 'refresh' : 'import', t('loadFriends'), loadFriends),
      saved.friends.length ? null : h('p', { className: 'hint' }, t('signInHint')),
    ],
    // Once imported, reading the family again lives in the settings.
    family: () => (hasFamily() ? [] : [button('import', t('importFamily'), importFamily), h('p', { className: 'hint' }, t('importHint'))]),
    group: () => {
      const input = h('input', { type: 'url', placeholder: t('groupUrl'), 'aria-label': t('groupUrl'), value: group.url });
      const go = () => {
        const url = normalizeGroupUrl(input.value);
        if (url) loadMembers(url); else notice(t('errNotFound', input.value));
      };
      return [
        groups.length
          ? h('select', { 'aria-label': t('chooseGroup'), onchange: (e) => { if (e.target.value) loadMembers(e.target.value); } },
            ...options([['', t('chooseGroup')], ...groups.map((g) => [g.url, g.name])], group.url))
          : button('import', t('loadGroups'), loadGroups),
        input,
        button('friends', t('showMembers'), go),
        group.more ? h('p', { className: 'hint' }, t('groupMore', group.ids.length)) : null,
      ];
    },
  };
  $('source').replaceChildren(...parts[tab]().filter(Boolean));
  for (const el of $('source').querySelectorAll('button, select')) el.disabled = Boolean(running);
}

function personRow(id) {
  const list = wishlists.get(id);
  const count = !list ? null
    : list.status === 'ok' ? h('span', { className: 'count' }, number(list.apps.length))
      : h('span', { className: 'count', title: t('private') }, icon('lock'));
  return h('li', {}, h('label', {},
    h('input', {
      type: 'checkbox', checked: !off[tab].has(id),
      onchange: (e) => { off[tab][e.target.checked ? 'delete' : 'add'](id); selectionChanged(); },
    }),
    avatar(id), h('span', { className: 'name' }, nameOf(id)), count));
}

function renderPeople() {
  const ids = idsInTab();
  const extra = tab === 'friends' ? addedOnly() : [];
  const rows = ids.slice(0, ids.length - extra.length).map(personRow);
  if (extra.length) rows.push(h('li', { className: 'divider' }, t('addPeople')), ...extra.map(personRow));
  $('people').replaceChildren(...rows);
  const pick = (method) => () => { for (const id of idsInTab()) off[tab][method](id); renderPeople(); selectionChanged(); };
  $('pickTools').replaceChildren(...(ids.length ? [
    button('all', t('selectAll'), pick('delete'), { className: 'bare', id: 'selectAll' }),
    button('none', t('selectNone'), pick('add'), { className: 'bare', id: 'selectNone' }),
  ] : []));
  renderRun();
}
function renderRun() {
  $('run').replaceChildren(icon('star'), t('run', chosen().length));
  $('run').disabled = !chosen().length || Boolean(running);
}

/** Ticking people re-totals instantly from what is already loaded; no network. */
function selectionChanged() {
  save();
  renderRun();
  renderResults();
}

// ---- Rendering: results
function renderToolbar() {
  const filters = saved.filters[tab];
  const set = (key, value) => { filters[key] = value; shown = PAGE; save(); };
  const field = (name, control, className = 'field') => h('label', { className }, icon(name), control);
  const toggle = (key, name, label, onchange = renderResults) => h('label', { className: 'chip' },
    h('input', { type: 'checkbox', id: key, checked: filters[key], disabled: Boolean(running) && key.startsWith('hide'),
      onchange: (e) => { set(key, e.target.checked); onchange(); } }), icon(name), t(label));
  const libraries = () => job((signal) => loadLibraries(filters, signal), 'store');
  const search = h('input', { type: 'search', id: 'search', placeholder: t('search'), 'aria-label': t('search'), value: searches[tab],
    oninput: (e) => { searches[tab] = e.target.value; shown = PAGE; renderResults(); } });
  const sorts = ['wanted', 'discount', 'price', 'review', 'release', 'name'].map((s) => [s, t(`sort_${s}`)]);
  $('toolbar').replaceChildren(
    field('search', search, 'field grow'),
    field('sort', h('select', { id: 'sort', 'aria-label': t('sort'), onchange: (e) => { set('sort', e.target.value); renderResults(); } }, ...options(sorts, filters.sort))),
    field('friends', h('select', { id: 'min', 'aria-label': t('sort_wanted'), onchange: (e) => { set('min', Number(e.target.value)); renderResults(); } },
      ...options([1, 2, 3, 5, 10].map((n) => [n, t('minN', n)]), filters.min))),
    toggle('sale', 'tag', 'onSale'),
    toggle('released', 'calendar', 'released'),
    toggle('hideOwn', 'library', 'hideOwn', libraries),
    ...(hasFamily() ? [toggle('hideFamily', 'family', 'hideFamily', libraries)] : []));
}

function gameRow({ appid, wanters, info }) {
  const url = `https://store.steampowered.com/app/${appid}/`;
  const link = (props, child) => h('a', { href: url, target: '_blank', rel: 'noopener', ...props }, child);
  const isOut = info?.released != null && info.released * 1000 <= Date.now();
  const meta = info ? [
    h('span', {}, icon('calendar'), isOut ? new Date(info.released * 1000).toLocaleDateString(localeTag()) : t('comingSoon')),
    info.reviewCount ? h('span', {}, icon('thumb'), info.reviewText, ' ', t('reviews', info.reviewPct, number(info.reviewCount))) : null,
  ].filter(Boolean) : [];
  const price = info ? h('div', { className: 'price' },
    info.originalText ? h('s', {}, info.originalText) : null,
    info.discount ? h('span', { className: 'off' }, `-${info.discount}%`) : null,
    info.free ? t('free') : info.priceText,
    info.bundle ? h('small', {}, t('bundle', info.bundle)) : null) : h('div');
  const label = t('wanted', wanters.length);
  return h('li', {},
    link({ tabIndex: -1, 'aria-hidden': 'true' }, info?.image
      ? showSaved(h('img', { className: 'cover', alt: '' }), info.image) : h('span', { className: 'cover' })),
    h('div', { className: 'game' },
      link({}, info?.name ?? `App ${appid}`),
      h('div', { className: 'meta' }, ...meta),
      h('details', { className: 'wanters' },
        h('summary', { title: label }, h('span', { className: 'badge', role: 'img', 'aria-label': label }, String(wanters.length)),
          ...wanters.slice(0, 8).map(avatar), wanters.length > 8 ? `+${wanters.length - 8}` : null),
        h('ul', {}, ...wanters.map((id) => h('li', {}, avatar(id), nameOf(id)))))),
    price);
}

// Adds the next rows shortly before the end of the list scrolls into view.
const endObserver = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  $('games').append(...matches.slice(shown, shown + PAGE).map(gameRow));
  shown += PAGE;
  watchEnd();
}, { rootMargin: '1200px' });
function watchEnd() {
  $('more').hidden = matches.length <= shown;
  endObserver.disconnect(); // observing again reports the position afresh, even if it is still in range
  if (!$('more').hidden) endObserver.observe($('more'));
}

function renderHidden(ids) {
  const unread = ids.filter((id) => wishlists.get(id)?.status === 'hidden');
  // Signed-in reading is only offered for people the user is connected to, never for group strangers.
  const mine = new Set([saved.self, ...saved.friends, ...saved.family]);
  // Lists the public API could not refresh, so they are older than the last round-up.
  const stale = ids.filter((id) => wishlists.get(id)?.checked && Date.now() - wishlists.get(id).at > FRESH_FOR);
  const retry = [...unread, ...stale].filter((id) => mine.has(id));
  $('hidden').hidden = !unread.length && !stale.length;
  $('hidden').replaceChildren(icon('lock'),
    ...(unread.length ? [h('span', {}, t('privateLists', unread.length))] : []),
    ...(stale.length ? [h('span', {}, t('staleLists', dateTime(Math.min(...stale.map((id) => wishlists.get(id).at))), stale.length))] : []),
    ...(retry.length ? [
      button('signin', t('readSignedIn', retry.length), () => retrySignedIn(retry), { disabled: Boolean(running) }),
      h('p', { className: 'hint' }, t('readSignedInNote')),
    ] : []));
}

function renderResults() {
  const ids = chosen(), filters = saved.filters[tab];
  games = aggregate(ids, wishlists);
  const top = games.slice(0, MAX_GAMES);
  const hide = new Set(librariesFor(filters).flatMap((id) => owned.get(id)?.apps ?? []));
  matches = view(top, details, { ...filters, search: searches[tab], adult: saved.settings.adult, owned: hide });
  $('games').replaceChildren(...matches.slice(0, shown).map(gameRow));
  watchEnd();
  renderHidden(ids);
  const read = ids.filter((id) => wishlists.get(id)?.status === 'ok').length;
  $('toolbar').hidden = !games.length;
  $('empty').hidden = ids.some((id) => wishlists.has(id));
  $('empty').replaceChildren(icon(tab), h('h2', {}, t('emptyTitle')), h('p', {}, t('emptyBody')));
  const inLibrary = top.filter((g) => hide.has(g.appid)).length;
  const oldest = top.reduce((at, g) => Math.min(at, detailsAt.get(g.appid) ?? at), Date.now());
  $('status').textContent = [
    read ? t('summary', number(read), number(games.length)) : '',
    inLibrary ? t('hiddenByLibrary', number(inLibrary)) : '',
    games.length > MAX_GAMES ? t('topOnly', number(MAX_GAMES)) : '',
    Date.now() - oldest > FRESH_FOR ? t('pricesAsOf', dateTime(oldest)) : '',
    games.length && !matches.length ? t('noMatch') : '',
  ].filter(Boolean).join(' · ');
}

// ---- Rendering: settings
function renderSettings() {
  const { settings } = saved;
  const busy = { disabled: Boolean(running) };
  const row = (name, label, control) => h('label', { className: 'row' }, h('span', {}, icon(name), t(label)), control);
  const choose = (key, entries, after) => h('select', { id: `set-${key}`, ...busy, onchange: async (e) => {
    settings[key] = e.target.value;
    await after?.();
    save();
    render();
    $(`set-${key}`).focus();
  } }, ...options(entries, settings[key]));
  const section = (name, title, ...children) => h('section', {}, h('h3', {}, icon(name), title), ...children);
  const personList = (ids, remove) => (ids.length ? h('ul', {}, ...ids.map((id) => h('li', {},
    avatar(id), h('span', { className: 'name' }, nameOf(id)),
    button('trash', '', () => { remove(id); save(); render(); }, { className: 'bare', title: t('remove'), 'aria-label': `${t('remove')}: ${nameOf(id)}`, ...busy })))) : null);
  const forgetDetails = () => { details.clear(); detailsAt.clear(); detailsChanged = true; };

  const regionName = new Intl.DisplayNames([localeTag()], { type: 'region' });
  const regions = REGIONS.map((r) => [r, regionName.of(r)]).sort((a, b) => a[1].localeCompare(b[1], localeTag()));
  const auto = ['auto', t('auto')];
  const others = [saved.self, ...saved.friends, ...addedOnly()].filter((id) => id && !saved.family.includes(id));
  const box = h('textarea', { rows: 3, placeholder: t('addPlaceholder'), 'aria-label': t('addPlaceholder') });

  $('settings').replaceChildren(
    section('theme', t('secDisplay'),
      row('language', 'language', choose('language', [auto, ...Object.entries(LOCALES).map(([key, [, name]]) => [key, name])], async () => {
        const before = steamLanguage();
        await setLanguage(settings.language);
        if (steamLanguage() !== before) forgetDetails();
        renderTexts();
      })),
      row('theme', 'theme', choose('theme', [auto, ['light', t('light')], ['dark', t('dark')]], applyTheme)),
      row('panel', 'startTab', choose('startTab', [['last', t('lastTab')], ...['friends', 'family', 'group'].map((key) => [key, t(TABS[key])])])),
      // zip only: start
      ...(fromZip() ? [
        row('refresh', 'updateCheck', h('input', { type: 'checkbox', id: 'set-updates', checked: settings.updates, onchange: (e) => { settings.updates = e.target.checked; save(); renderUpdate(); checkUpdate(); } })),
        h('p', { className: 'hint' }, t('updateHint')),
      ] : []),
      // zip only: end
    ),
    section('store', t('secStore'),
      row('globe', 'region', choose('region', regions, forgetDetails)),
      row('adult', 'showAdult', h('input', { type: 'checkbox', id: 'set-adult', checked: settings.adult, onchange: (e) => { settings.adult = e.target.checked; save(); } }))),
    section('family', t('family'),
      button('import', t('importFamily'), importFamily, busy),
      h('p', { className: 'hint' }, t('importHint')),
      personList(saved.family, (id) => { saved.family = saved.family.filter((x) => x !== id); off.family.delete(id); }),
      others.length ? h('select', { id: 'addFamily', 'aria-label': t('addToFamily'), ...busy, onchange: (e) => { saved.family.push(e.target.value); save(); render(); } },
        ...options([['', t('addToFamily')], ...others.map((id) => [id, nameOf(id)])], '')) : null),
    section('friends', t('addPeople'),
      h('p', { className: 'hint' }, t('addHint')), box,
      button('add', t('add'), () => addPeople(box.value), { id: 'addPeople', ...busy }),
      personList(saved.added, (id) => { saved.added = saved.added.filter((x) => x !== id); off.friends.delete(id); })),
    section('data', t('secData'), button('trash', t('erase'), erase, { id: 'erase', ...busy })));
}
async function erase(e) {
  const target = e.currentTarget;
  if (!target.dataset.armed) {
    target.dataset.armed = '1';
    target.replaceChildren(icon('trash'), t('eraseConfirm'));
    return;
  }
  await api.storage.local.clear();
  await clearImages();
  location.reload();
}

const applyTheme = () => {
  const { theme } = saved.settings;
  document.documentElement.style.colorScheme = theme === 'auto' ? '' : theme;
};
function renderTexts() {
  document.documentElement.lang = localeTag();
  document.title = document.querySelector('h1').textContent = t('extName');
  $('panelToggle').replaceChildren(icon('chevron'));
  $('panelToggle').title = t('panel');
  $('panelToggle').setAttribute('aria-label', t('panel'));
  $('stop').replaceChildren(icon('stop'), t('stop'));
  document.querySelector('footer').replaceChildren(icon('info'), h('span', {}, t('about'), ' ',
    h('a', { href: PRIVACY_URL, target: '_blank', rel: 'noopener' }, t('privacyPolicy'))));
}

function renderConsent() {
  $('consent').replaceChildren(
    h('h2', {}, t('consentTitle')),
    h('p', {}, icon('import'), h('span', {}, t('consentRead'))),
    h('p', {}, icon('globe'), h('span', {}, t('consentSend'))),
    h('p', {}, icon('data'), h('span', {}, t('consentStore'))),
    h('div', { className: 'row' },
      h('a', { href: PRIVACY_URL, target: '_blank', rel: 'noopener' }, t('privacyPolicy')),
      button('all', t('agree'), start, { id: 'agree', className: 'primary' })));
}
async function start() {
  saved.agreed = true;
  await save();
  render();
  checkUpdate(); // zip only
  if (await api.permissions.contains({ origins: ORIGINS })) completeTab(); else askPermission();
}

function render() {
  renderFrame();
  if (!saved.agreed) { renderConsent(); return; }
  if (tab === 'settings') { renderSettings(); return; }
  renderSource();
  renderPeople();
  renderToolbar();
  renderResults();
}

// ---- Start
const restored = await restore().then(() => true, async (e) => {
  await setLanguage('auto');
  storageFailed(e);
});
pruneImages();
applyTheme();
renderTexts();
$('panelToggle').addEventListener('click', () => { saved.panel = !saved.panel; save(); renderFrame(); });
$('run').addEventListener('click', roundUp);
$('stop').addEventListener('click', () => running?.abort());
if (!restored) { // only the notice, so nothing is overwritten
  document.body.classList.add('no-side');
  $('panelToggle').hidden = true;
} else if (saved.agreed) start(); else render();
