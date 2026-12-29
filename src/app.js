import { aggregate, view } from './lib/aggregate.js';
import { CONSENT_REVISION, consentStatus } from './lib/consent.js';
import { claimCooldown, secondsLeft } from './lib/cooldown.js';
import { clearDetails, readDetails, saveDetails } from './lib/detail-cache.js';
import { readFamily } from './lib/family.js';
import { LOCALES, localeTag, setLanguage, steamLanguage, t } from './lib/i18n.js';
import { icon } from './lib/icons.js';
import { clearImages, pruneImages, showSaved } from './lib/images.js';
import { freeGamesMarkdown, libraryView, storeUrl } from './lib/library.js';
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
const ORIGINS = ['https://steamcommunity.com/*', 'https://store.steampowered.com/*', 'https://api.steampowered.com/*'];
const PRIVACY_URL = 'https://github.com/3317/everybodys-steam-wish/blob/main/PRIVACY.md';
const REGIONS = 'AE AR AT AU AZ BD BE BG BO BR BY CA CH CL CN CO CR CY CZ DE DK EC EE ES FI FR GB GE GR HK HR HU ID IE IL IN IS IT JP KR KW KZ LK LT LU LV MA MX MY NL NO NZ OM PE PH PK PL PT PY QA RO RS RU SA SE SG SI SK TH TR TW UA US UY VN ZA'.split(' ');
const TABS = { friends: 'friends', family: 'family', group: 'groups', library: 'myLibrary', settings: 'settings' };
const GAME_FILTERS = { sale: false, released: false, excludeFree: false, familyOnly: false };
const NO_FILTERS = { ...GAME_FILTERS, sort: 'wanted', min: 1, hideOwn: false, hideFamily: false };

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
  filters: {
    friends: { ...NO_FILTERS }, family: { ...NO_FILTERS }, group: { ...NO_FILTERS },
    library: { ...GAME_FILTERS, sort: 'name' },
  },
  settings: {
    region: guessRegion(), language: 'auto', theme: 'auto', adult: false, startTab: 'last', cooldown: true, myLibrary: false,
    updates: true, // zip only
  },
  lastTab: 'friends', panel: true,
  update: null, // {at, version} of the last look for a new version; zip only
  agreed: false, // nothing is read from Steam before the user accepts the notice
  consentRevision: 0,
};
let renewConsent = false;
const people = new Map();     // id -> {id, name, avatar}
const wishlists = new Map();  // id -> {status, apps, at}
// The store can return our own apps before we have a community profile ID.
const SELF = 'self';
const owned = new Map();      // SELF or family SteamID -> {apps, at, listed}
const details = new Map();    // appid -> store item | null
const detailsAt = new Map();  // appid -> when it was read
let detailsChanged = false;
const off = { friends: new Set(), family: new Set(), group: new Set() };
const searches = { friends: '', family: '', group: '', library: '' };
let groups = [];
let group = { url: '', ids: [], more: false };
let tab = 'friends';
let matches = []; // games after filtering and sorting; the first `shown` are on the page
let shown = PAGE;
let running = null;
let cooldownUntil = 0, cooldownTimer;
let freeOutput = null; // A completed export, never saved or reused for another region.

const visibleTabs = () => Object.keys(TABS).filter((key) => key !== 'library' || saved.settings.myLibrary);
const listedApps = () => {
  const mine = owned.get(SELF);
  return mine?.listed ? mine.apps : null;
};

// Group members are strangers, so nothing about them is written to disk.
const peopleToKeep = () => new Set([saved.self, ...saved.friends, ...saved.family, ...saved.added].filter(Boolean));

async function save() {
  try { await write(); } catch (e) { storageFailed(e); }
}
async function write(consent) {
  const keep = peopleToKeep();
  const relatives = new Set([SELF, ...saved.family]);
  const pick = (map, ids) => Object.fromEntries([...map].filter(([id]) => ids.has(id)));
  saved.people = pick(people, keep);
  saved.wishlists = pick(wishlists, keep);
  saved.owned = pick(owned, relatives);
  saved.off = { friends: [...off.friends], family: [...off.family] };
  await api.storage.local.set({ state: consent ? { ...saved, ...consent } : saved });
  if (!detailsChanged) return;
  detailsChanged = false;
  const items = [...details].map(([appid, item]) => [appid, detailsAt.get(appid), item]);
  await saveDetails(api.storage.local, { language: steamLanguage(), region: saved.settings.region, items })
    .catch((e) => { detailsChanged = true; throw e; });
}
/** Offers to start over: it frees the space, and gets past data that cannot be read. */
function storageFailed(e) {
  console.error(e);
  if ($('notice').hidden) notice(t('errStorage'), button('trash', t('erase'), erase)); // never hide an earlier problem
}

async function restore() {
  const { state, details: snapshot, cooldownUntil: until } = await api.storage.local.get(['state', 'details', 'cooldownUntil']);
  cooldownUntil = until ?? 0;
  if (state) {
    for (const key of Object.keys(saved)) {
      if (state[key] === undefined) continue;
      if (key === 'filters') {
        for (const [name, filters] of Object.entries(saved.filters)) Object.assign(filters, state.filters[name]);
      } else saved[key] = key === 'settings' ? { ...saved.settings, ...state.settings } : state[key];
    }
    if (state.country) saved.settings.region = state.country; // versions before the settings tab
    if (!state.off && saved.self) saved.off.friends = [saved.self];
  }
  const status = consentStatus(state);
  renewConsent = status === 'renew';
  saved.agreed = status === 'current';
  const recent = ([, value]) => Date.now() - value.at < KEEP_FOR;
  for (const p of Object.values(saved.people)) people.set(p.id, p);
  for (const [id, w] of Object.entries(saved.wishlists).filter(recent)) wishlists.set(id, w);
  for (const [id, o] of Object.entries(saved.owned).filter(recent)) owned.set(id === saved.self ? SELF : id, o);
  for (const list of ['friends', 'family']) off[list] = new Set(saved.off[list]);
  await setLanguage(saved.settings.language);
  const store = await readDetails(snapshot);
  if (store?.language === steamLanguage() && (store.region ?? store.country) === saved.settings.region) {
    for (const [appid, at, item] of store.items) if (Date.now() - at < KEEP_FOR) { details.set(appid, item); detailsAt.set(appid, at); }
  }
  const start = saved.settings.startTab === 'last' ? saved.lastTab : saved.settings.startTab;
  tab = visibleTabs().includes(start) ? start : 'friends';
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
function setActionLabel(el, action, name, text = t(action)) {
  const loading = running?.action === action;
  el.setAttribute('aria-busy', String(loading));
  el.replaceChildren(icon(loading ? 'refresh' : name), loading ? t('loading') : text);
}
function loadButton(name, action, onclick, { text, ...props } = {}) {
  const el = h('button', { type: 'button', onclick, disabled: Boolean(running), ...props });
  setActionLabel(el, action, name, text);
  return el;
}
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
async function job(action, fn, site) {
  if (running || !saved.agreed) return;
  const controller = new AbortController();
  running = { action, controller };
  notice('');
  progress(t('loading'));
  render();
  try {
    if (!(await api.permissions.contains({ origins: ORIGINS }))) { askPermission(); return; }
    await fn(controller.signal);
  } catch (e) {
    showError(e, site);
  } finally {
    await save();
    running = null;
    render();
  }
}
function askPermission() {
  notice(t('needPermission'), h('button', {
    onclick: async () => { if (await api.permissions.request({ origins: ORIGINS })) notice(''); },
  }, t('allow')));
}

// ---- Jobs
/** The three explicit actions share a single deadline, independent of how long a request takes. */
function collect(action, fn, site) {
  const pressedAt = Date.now();
  if (saved.settings.cooldown && secondsLeft(cooldownUntil, pressedAt)) return;
  return job(action, async (signal) => {
    if (saved.settings.cooldown) {
      try {
        const claim = await navigator.locks.request('collection', { signal }, () => claimCooldown(api.storage.local, pressedAt));
        cooldownUntil = claim.until;
        updateCooldown();
        if (!claim.started) return;
      } catch (e) {
        if (e.name !== 'AbortError') storageFailed(e);
        return;
      }
    }
    shown = PAGE;
    await fn(signal);
  }, site);
}

async function readFriends(signal) {
  const { self, friends } = await steam.loadFriends(signal);
  if (saved.self && saved.self !== self.id) {
    saved.family = []; saved.added = [];
    wishlists.clear(); owned.clear();
    freeOutput = null;
    off.friends.clear(); off.family.clear();
  }
  if (saved.self !== self.id) off.friends.add(self.id);
  saved.self = self.id;
  people.set(self.id, self);
  friends.sort((a, b) => a.name.localeCompare(b.name));
  for (const p of friends) people.set(p.id, p);
  saved.friends = friends.map((p) => p.id);
}
const loadFriends = () => job('loadFriends', readFriends);

const importFamily = () => job('importFamily', async (signal) => {
  const cards = await readFamily(api, signal);
  await readFriends(signal); // current names and avatars, to tell who is who
  const { ids, unmatched } = matchFamily(cards, saved.friends.map((id) => people.get(id)));
  if (unmatched.length) notice(t('familyUnmatched', unmatched.join(', ')));
  if (!ids.length) return;
  saved.family = [...new Set([saved.self, ...saved.family, ...ids])];
  tab = saved.lastTab = 'family';
}, 'store');

const loadGroups = () => job('loadGroups', async (signal) => { groups = await steam.loadGroups(signal); });

const loadMembers = (url) => job('showMembers', async (signal) => {
  group = { url, ids: [], more: false };
  const { people: found, more } = await steam.loadGroupMembers(url, signal);
  for (const p of found) if (!people.has(p.id)) people.set(p.id, p);
  off.group.clear();
  group = { url, ids: found.map((p) => p.id), more };
});

function addPeople(text) {
  const lines = text.split(/\n/).map((s) => s.trim()).filter(Boolean);
  return lines.length > MAX_PEOPLE ? notice(t('tooMany', MAX_PEOPLE)) : job('add', (signal) => readProfiles(lines, signal));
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
  if (!ids.length) return;
  if (ids.length > MAX_PEOPLE) return notice(t('tooMany', MAX_PEOPLE));
  return collect('run', async (signal) => {
    if (saved.self && !people.get(saved.self)?.avatar) {
      // Only cosmetic, so a failure here must not stop the round-up.
      const me = await steam.loadProfile(`https://steamcommunity.com/profiles/${saved.self}`, signal)
        .catch((e) => { if (e.name === 'AbortError' || e.code === 'busy') throw e; });
      if (me) people.set(me.id, me);
    }
    let done = 0;
    for (const id of ids) {
      progress(t('progressWishlists', ++done, ids.length));
      const fresh = await steam.loadPublicWishlist(id, signal);
      const old = wishlists.get(id), now = Date.now();
      // Keep a friends-only list that was read while signed in; the public API cannot see it. It keeps its age.
      const keep = fresh.status === 'hidden' && old && old.status !== 'hidden';
      wishlists.set(id, keep ? { ...old, checked: now } : { ...fresh, at: now });
    }
    await loadDetails(topApps(ids), signal);
    await loadLibraries(filters, signal, { refresh: true });
  });
}

function retrySignedIn(retry) {
  const ids = chosen(), filters = saved.filters[tab];
  return job('readSignedIn', async (signal) => {
    let done = 0;
    for (const id of retry) {
      progress(t('progressWishlists', ++done, retry.length));
      wishlists.set(id, { ...(await steam.loadWishlistSignedIn(id, signal)), at: Date.now() });
    }
    await loadDetails(topApps(ids), signal);
    await loadLibraries(filters, signal, { refresh: true });
  }, 'store');
}

const topApps = (ids) => aggregate(ids, wishlists).slice(0, MAX_GAMES).map((g) => g.appid);
// Earlier versions saved prices without the app type and Family Sharing category.
const needsDetails = (id) => {
  const info = details.get(id);
  return info !== null && info?.familySharing === undefined;
};

/** Manual runs pass all relevant apps. Automatic completion passes only missing IDs. */
async function loadDetails(apps, signal, { progressive = true } = {}) {
  let done = 0;
  if (apps.length) progress(t('progressGames', done, apps.length));
  for await (const batch of steam.loadDetails(apps, { language: steamLanguage(), country: saved.settings.region }, signal)) {
    for (const [id, item] of batch) { details.set(id, item); detailsAt.set(id, Date.now()); }
    detailsChanged = true;
    done += batch.size;
    progress(t('progressGames', done, apps.length));
    if (progressive && tab !== 'settings') renderResults();
  }
}

function collectLibrary(exportFree) {
  freeOutput = null;
  return collect(exportFree ? 'outputFree' : 'runLibrary', async (signal) => {
    progress(t('progressLibraries', 1, 1));
    const apps = await steam.loadOwnApps(signal);
    owned.set(SELF, { apps, at: Date.now(), listed: true });
    // Check today's offers for every app, even outside the current filters and the wishlist top 2,000.
    await loadDetails(apps, signal, { progressive: !exportFree });
    signal.throwIfAborted();
    if (exportFree) freeOutput = { text: freeGamesMarkdown(apps, details, saved.settings.adult), at: Date.now() };
  }, 'store');
}

/** Whose libraries the ticked filters need. The family's library includes the user's own. */
const librariesFor = (filters) => [
  ...(filters.hideOwn || filters.hideFamily ? [SELF] : []),
  ...(filters.hideFamily ? saved.family.filter((id) => id !== saved.self) : []),
];

async function loadLibraries(filters, signal, { refresh = false } = {}) {
  let ids = librariesFor(filters);
  try {
    if (ids.length && !saved.self) { await readFriends(signal); ids = librariesFor(filters); }
    const todo = refresh ? ids : ids.filter((id) => !owned.has(id));
    let done = 0;
    for (const id of todo) {
      progress(t('progressLibraries', ++done, todo.length));
      const apps = await (id === SELF ? steam.loadOwnApps(signal) : steam.loadOwnedGames(id, signal));
      if (id === SELF) freeOutput = null;
      owned.set(id, { apps, at: Date.now(), listed: owned.get(id)?.listed });
    }
  } catch (e) {
    // A filter that is ticked but not working would mislead, so untick what could not be loaded.
    if (!owned.has(SELF)) filters.hideOwn = false;
    if (ids.some((id) => !owned.has(id))) filters.hideFamily = false;
    throw e;
  }
  const empty = ids.filter((id) => !owned.get(id).apps.length);
  if (empty.length) notice(t('libraryUnreadable', empty.map((id) => nameOf(id === SELF ? saved.self : id)).join(', ')));
}

/** Reads whatever the open tab shows but does not have yet, e.g. after the language or a tab was changed. */
function completeTab() {
  if (!saved.agreed || tab === 'settings' || running) return;
  if (tab === 'library') {
    const missing = listedApps()?.filter(needsDetails);
    if (missing?.length) job(null, (signal) => loadDetails(missing, signal), 'store');
    return;
  }
  const ids = chosen(), filters = saved.filters[tab];
  const missing = topApps(ids).filter(needsDetails);
  const incomplete = missing.length || librariesFor(filters).some((id) => !owned.has(id));
  if (!incomplete || !ids.some((id) => wishlists.has(id))) return;
  job(null, async (signal) => { await loadDetails(missing, signal); await loadLibraries(filters, signal); }, 'store');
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
  $('tabs').replaceChildren(...visibleTabs().map((key) => h('button', {
    type: 'button', role: 'tab', id: `tab-${key}`, 'aria-selected': String(key === tab), 'aria-controls': 'panel',
    onclick: () => openTab(key),
  }, icon(key), t(TABS[key]) + (key === 'friends' && addedOnly().length ? '＋' : ''))));
  if (active?.startsWith('tab-')) $(active)?.focus({ preventScroll: true });
  $('panel').setAttribute('aria-labelledby', `tab-${tab}`);
  const hasSide = saved.agreed && tab !== 'settings' && tab !== 'library';
  document.body.classList.toggle('no-side', !hasSide || !saved.panel);
  $('tabs').hidden = !saved.agreed;
  $('consent').hidden = saved.agreed;
  $('panelToggle').hidden = !hasSide;
  $('panelToggle').setAttribute('aria-expanded', String(saved.panel));
  $('results').hidden = !saved.agreed || tab === 'settings';
  $('libraryTools').hidden = tab !== 'library';
  $(tab === 'library' ? 'libraryActions' : 'runBar').append($('cooldown'));
  $('settings').hidden = !saved.agreed || tab !== 'settings';
  $('progress').hidden = !running;
  renderRun();
  renderUpdate(); // zip only
}

// ---- Rendering: side panel
function renderSource() {
  const parts = {
    friends: () => [
      loadButton(saved.friends.length ? 'refresh' : 'import', 'loadFriends', loadFriends),
      saved.friends.length ? null : h('p', { className: 'hint' }, t('signInHint')),
    ],
    // Once imported, reading the family again lives in the settings.
    family: () => (hasFamily() ? [] : [loadButton('import', 'importFamily', importFamily), h('p', { className: 'hint' }, t('importHint'))]),
    group: () => {
      const input = h('input', { type: 'url', placeholder: t('groupUrl'), 'aria-label': t('groupUrl'), value: group.url });
      const go = () => {
        const url = normalizeGroupUrl(input.value);
        if (url) loadMembers(url); else notice(t('errNotFound', input.value));
      };
      return [
        groups.length
          ? h('select', { 'aria-label': t('chooseGroup'), disabled: Boolean(running), onchange: (e) => { if (e.target.value) loadMembers(e.target.value); } },
            ...options([['', t('chooseGroup')], ...groups.map((g) => [g.url, g.name])], group.url))
          : loadButton('import', 'loadGroups', loadGroups),
        input,
        loadButton('friends', 'showMembers', go),
        group.more ? h('p', { className: 'hint' }, t('groupMore', group.ids.length)) : null,
      ];
    },
  };
  $('source').replaceChildren(...parts[tab]().filter(Boolean));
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
}
function renderRun() {
  const count = chosen().length;
  setActionLabel($('run'), 'run', 'star', t('run', count));
  setActionLabel($('runLibrary'), 'runLibrary', 'library');
  setActionLabel($('outputFree'), 'outputFree', 'copy');
  updateCooldown(count);
}

function updateCooldown(count = chosen().length) {
  clearTimeout(cooldownTimer);
  const now = Date.now();
  const left = saved.settings.cooldown ? secondsLeft(cooldownUntil, now) : 0;
  const disabled = Boolean(running || left);
  $('run').disabled = disabled || !count;
  $('runLibrary').disabled = $('outputFree').disabled = disabled;
  $('cooldown').hidden = !left;
  $('cooldown').textContent = left ? t('secondsLeft', number(left)) : '';
  if (left) cooldownTimer = setTimeout(() => updateCooldown(count), cooldownUntil - now - (left - 1) * 1000);
}

/** Ticking people re-totals instantly from what is already loaded; no network. */
function selectionChanged() {
  save();
  renderRun();
  renderResults();
}

// ---- Rendering: results
function renderFreeOutput() {
  const out = $('freeOutput');
  out.hidden = freeOutput === null;
  out.replaceChildren();
  if (!freeOutput) return;
  const title = h('strong', {}, t('freeMarkdown'));
  if (!freeOutput.text) return out.append(title, h('p', { className: 'hint' }, t('noMatch')));
  const lines = freeOutput.text.split('\n').length;
  title.append(` · ${number(lines)}`);
  const text = h('textarea', {
    id: 'freeMarkdown', readOnly: true, spellcheck: false, value: freeOutput.text,
    rows: Math.min(8, lines + 1), 'aria-label': t('freeMarkdown'),
  });
  const status = h('span', { className: 'hint', role: 'status' }, t('pricesAsOf', dateTime(freeOutput.at)));
  const copy = button('copy', t('copy'), async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = t('copied');
    } catch {
      text.focus();
      text.select();
      status.textContent = t('copyHint');
    }
  }, { id: 'copyFree' });
  const download = button('import', t('exportMarkdown'), () => {
    const file = new Blob([text.value], { type: 'text/markdown;charset=utf-8' });
    const href = URL.createObjectURL(file);
    h('a', { href, download: 'steam-free-games.md' }).click();
    // Give the browser time to start the download before releasing the file.
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }, { id: 'downloadFree', title: t('exportMarkdownHint') });
  const actions = h('span', { className: 'fileActions' }, copy, download);
  out.append(h('div', { className: 'row' }, title, status, actions), text);
}

function renderToolbar() {
  const filters = saved.filters[tab];
  const library = tab === 'library';
  const set = (key, value) => { filters[key] = value; shown = PAGE; save(); };
  const field = (name, control, className = 'field') => h('label', { className }, icon(name), control);
  const toggle = (key, name, label, onchange = renderResults) => h('label', { className: 'chip' },
    h('input', { type: 'checkbox', id: key, checked: filters[key], disabled: Boolean(running) && key.startsWith('hide'),
      onchange: (e) => { set(key, e.target.checked); onchange(); } }), icon(name), t(label));
  const libraries = () => job(null, (signal) => loadLibraries(filters, signal), 'store');
  const search = h('input', { type: 'search', id: 'search', placeholder: t('search'), 'aria-label': t('search'), value: searches[tab],
    oninput: (e) => { searches[tab] = e.target.value; shown = PAGE; renderResults(); } });
  const sorts = ['wanted', 'discount', 'price', 'review', 'release', 'name']
    .filter((s) => !library || s !== 'wanted').map((s) => [s, t(`sort_${s}`)]);
  $('toolbar').replaceChildren(
    field('search', search, 'field grow'),
    field('sort', h('select', { id: 'sort', 'aria-label': t('sort'), onchange: (e) => { set('sort', e.target.value); renderResults(); } }, ...options(sorts, filters.sort))),
    ...(library ? [] : [field('friends', h('select', { id: 'min', 'aria-label': t('sort_wanted'), onchange: (e) => { set('min', Number(e.target.value)); renderResults(); } },
      ...options([1, 2, 3, 5, 10].map((n) => [n, t('minN', n)]), filters.min)))]),
    toggle('sale', 'tag', 'onSale'),
    toggle('released', 'calendar', 'released'),
    toggle('excludeFree', 'tag', 'excludeFree'),
    toggle('familyOnly', 'family', 'familyOnly'),
    ...(library ? [] : [toggle('hideOwn', 'library', 'hideOwn', libraries)]),
    ...(!library && hasFamily() ? [toggle('hideFamily', 'family', 'hideFamily', libraries)] : []));
}

function gameRow({ appid, wanters, info }) {
  const url = storeUrl(appid);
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
      wanters.length ? h('details', { className: 'wanters' },
        h('summary', { title: label }, h('span', { className: 'badge', role: 'img', 'aria-label': label }, String(wanters.length)),
          ...wanters.slice(0, 8).map(avatar), wanters.length > 8 ? `+${wanters.length - 8}` : null),
        h('ul', {}, ...wanters.map((id) => h('li', {}, avatar(id), nameOf(id))))) : null),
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
  const stale = ids.filter((id) => wishlists.get(id)?.checked);
  const retry = [...unread, ...stale].filter((id) => mine.has(id));
  $('hidden').hidden = !unread.length && !stale.length;
  $('hidden').replaceChildren(icon('lock'),
    ...(unread.length ? [h('span', {}, t('privateLists', unread.length))] : []),
    ...(stale.length ? [h('span', {}, t('staleLists', dateTime(Math.min(...stale.map((id) => wishlists.get(id).at))), stale.length))] : []),
    ...(retry.length ? [
      loadButton('signin', 'readSignedIn', () => retrySignedIn(retry), { text: t('readSignedIn', retry.length) }),
      h('p', { className: 'hint' }, t('readSignedInNote')),
    ] : []));
}

function showGames(results, appids, summary) {
  matches = results;
  $('games').replaceChildren(...matches.slice(0, shown).map(gameRow));
  watchEnd();
  $('toolbar').hidden = !appids.length;
  const oldest = appids.reduce((at, id) => Math.min(at, detailsAt.get(id) ?? at), Date.now());
  $('status').textContent = [
    ...summary,
    Date.now() - oldest > HOUR ? t('pricesAsOf', dateTime(oldest)) : '',
    appids.length && !matches.length && !running ? t('noMatch') : '',
  ].filter(Boolean).join(' · ');
}

function renderResults() {
  const filters = { ...saved.filters[tab], search: searches[tab], adult: saved.settings.adult };
  if (tab === 'library') {
    const apps = listedApps();
    const results = libraryView(apps ?? [], details, filters);
    $('hidden').hidden = true;
    $('empty').hidden = Boolean(apps);
    $('empty').replaceChildren(icon(tab), h('h2', {}, t('myLibrary')), h('p', {}, t('libraryHint')));
    return showGames(results, apps ?? [], apps ? [t('librarySummary', number(results.length))] : []);
  }
  const ids = chosen();
  const games = aggregate(ids, wishlists);
  const top = games.slice(0, MAX_GAMES);
  const hide = new Set(librariesFor(filters).flatMap((id) => owned.get(id)?.apps ?? []));
  const results = view(top, details, { ...filters, owned: hide });
  renderHidden(ids);
  const read = ids.filter((id) => wishlists.get(id)?.status === 'ok').length;
  $('empty').hidden = ids.some((id) => wishlists.has(id));
  $('empty').replaceChildren(icon(tab), h('h2', {}, t('emptyTitle')), h('p', {}, t('emptyBody')));
  const inLibrary = top.filter((g) => hide.has(g.appid)).length;
  showGames(results, top.map((g) => g.appid), [
    read ? t('summary', number(read), number(games.length)) : '',
    inLibrary ? t('hiddenByLibrary', number(inLibrary)) : '',
    games.length > MAX_GAMES ? t('topOnly', number(MAX_GAMES)) : '',
  ]);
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
  const forgetDetails = () => { details.clear(); detailsAt.clear(); detailsChanged = true; freeOutput = null; };
  const checkbox = (key, after, props = {}) => h('input', {
    type: 'checkbox', id: `set-${key}`, checked: settings[key], ...busy, ...props,
    onchange: (e) => { settings[key] = e.target.checked; after?.(); save(); },
  });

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
      row('panel', 'startTab', choose('startTab', [['last', t('lastTab')], ...visibleTabs().filter((key) => key !== 'settings').map((key) => [key, t(TABS[key])])])),
      // zip only: start
      ...(fromZip() ? [
        row('refresh', 'updateCheck', h('input', { type: 'checkbox', id: 'set-updates', checked: settings.updates, onchange: (e) => { settings.updates = e.target.checked; save(); renderUpdate(); checkUpdate(); } })),
        h('p', { className: 'hint' }, t('updateHint')),
      ] : []),
      // zip only: end
    ),
    section('store', t('secStore'),
      row('globe', 'region', choose('region', regions, forgetDetails)),
      row('adult', 'showAdult', checkbox('adult', () => { freeOutput = null; })),
      h('h4', {}, t('safety')),
      row('clock', 'cooldown', checkbox('cooldown', () => {
        if (!settings.cooldown) {
          cooldownUntil = 0;
          api.storage.local.remove('cooldownUntil').catch(storageFailed);
        }
        updateCooldown();
      })),
      h('p', { className: 'hint' }, t('cooldownHint'))),
    section('beta', 'BETA',
      row('library', 'myLibrary', checkbox('myLibrary', () => {
        if (!settings.myLibrary) {
          freeOutput = null;
          if (settings.startTab === 'library') settings.startTab = 'last';
        }
        render();
        $('set-myLibrary').focus();
      }, { 'aria-describedby': 'libraryPrivacy' })),
      h('p', { id: 'libraryPrivacy', className: 'hint' }, t('consentLibrary'))),
    section('family', t('family'),
      loadButton('import', 'importFamily', importFamily),
      h('p', { className: 'hint' }, t('importHint')),
      personList(saved.family, (id) => { saved.family = saved.family.filter((x) => x !== id); off.family.delete(id); }),
      others.length ? h('select', { id: 'addFamily', 'aria-label': t('addToFamily'), ...busy, onchange: (e) => { saved.family.push(e.target.value); save(); render(); } },
        ...options([['', t('addToFamily')], ...others.map((id) => [id, nameOf(id)])], '')) : null),
    section('friends', t('addPeople'),
      h('p', { className: 'hint' }, t('addHint')), box,
      loadButton('add', 'add', () => addPeople(box.value), { id: 'addPeople' }),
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
  await Promise.all([clearImages(), clearDetails()]);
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
  $('outputHint').textContent = t('outputHint');
  document.querySelector('footer').replaceChildren(icon('info'), h('span', {}, t('about'), ' ',
    h('a', { href: PRIVACY_URL, target: '_blank', rel: 'noopener' }, t('privacyPolicy'))));
}

function renderConsent() {
  const card = $('consent');
  const dialog = $('reconsent');
  const later = button('clock', t('reconsentLater'), () => dialog.close(), { id: 'later' });
  card.replaceChildren(
    h('h2', { id: 'reconsentTitle', tabIndex: -1, autofocus: renewConsent }, renewConsent ? t('reconsentTitle') : t('consentTitle')),
    ...(renewConsent ? [h('p', { id: 'reconsentIntro' }, t('reconsentIntro'))] : []),
    h('p', {}, icon('import'), h('span', {}, t('consentRead'))),
    h('p', {}, icon('library'), h('span', {}, t('consentLibrary'))),
    h('p', {}, icon('globe'), h('span', {}, t('consentSend'))),
    h('p', {}, icon('data'), h('span', {}, t('consentStore'))),
    h('div', { className: 'row' },
      h('a', { href: PRIVACY_URL, target: '_blank', rel: 'noopener' }, t('privacyPolicy')),
      h('div', { className: 'consentActions' },
        renewConsent ? later : null,
        button('all', renewConsent ? t('reconsentAgree') : t('agree'), acceptConsent, { id: 'agree', className: 'primary' }))));
  if (!renewConsent) return;
  // Dismissing the modal leaves the same notice on the page, with no data or network jobs exposed.
  dialog.append(card);
  dialog.onclose = () => {
    dialog.after(card);
    later.remove();
    if (!saved.agreed) card.querySelector('a').focus();
  };
  dialog.showModal();
}
async function acceptConsent() {
  const agree = $('agree');
  agree.disabled = true;
  const dialog = $('reconsent');
  const consent = { agreed: true, consentRevision: CONSENT_REVISION };
  try {
    // Do not start network jobs until the choice has been saved.
    await write(consent);
  } catch (e) {
    agree.disabled = false;
    if (dialog.open) dialog.close();
    storageFailed(e);
    return;
  }
  Object.assign(saved, consent);
  renewConsent = false;
  if (dialog.open) dialog.close();
  notice('');
  await start();
}
async function start() {
  render();
  checkUpdate(); // zip only
  if (await api.permissions.contains({ origins: ORIGINS })) completeTab(); else askPermission();
}

function render() {
  renderFrame();
  if (!saved.agreed) { renderConsent(); return; }
  if (tab === 'settings') { renderSettings(); return; }
  if (tab === 'library') {
    renderFreeOutput();
  } else {
    renderSource();
    renderPeople();
  }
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
$('runLibrary').addEventListener('click', () => collectLibrary(false));
$('outputFree').addEventListener('click', () => collectLibrary(true));
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.cooldownUntil) return;
  cooldownUntil = changes.cooldownUntil.newValue ?? 0;
  updateCooldown();
});
$('stop').addEventListener('click', () => running?.controller.abort());
if (!restored) { // only the notice, so nothing is overwritten
  document.body.classList.add('no-side');
  $('panelToggle').hidden = true;
} else if (saved.agreed) {
  await save(); // prune expired entries
  start();
} else render();
