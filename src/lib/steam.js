// All network access lives here. Read-only and paced. Nothing runs before the user accepts the notice in the page.
import {
  parseFriends, parseFriendsOwner, parseGroupMembers, parseGroups, parseLastPage, parseOwnedGames, parseProfileXml, parseSelfId, parseStoreItem, parseWishlistPage,
} from './parse.js';

const COMMUNITY = 'https://steamcommunity.com';
const API = 'https://api.steampowered.com';
const GAP_MS = 1000; // about one request per second; 300 ms was seen to trigger HTTP 429
const MAX_MEMBER_PAGES = 5;
const ITEMS_PER_CALL = 100;

export class SteamError extends Error {
  /** @param {'signedOut'|'busy'|'network'|'notFound'|'changed'|'familyNone'} code */
  constructor(code) { super(code); this.code = code; }
}

/** Resolves when a request may start. The lock is shared by all open pages, so the pace holds across tabs too. */
const takeSlot = (signal) => new Promise((resolve, reject) => {
  navigator.locks.request('steam', { signal }, () => {
    resolve();
    return new Promise((release) => setTimeout(release, GAP_MS));
  }).catch(reject);
});

/** `signedIn: false` sends no cookies, so the request is not tied to the user's Steam account. */
async function get(url, { signedIn = false, signal } = {}) {
  await takeSlot(signal);
  let res;
  try {
    // The page decides what needs fetching. Never fulfill a refresh from the HTTP cache.
    res = await fetch(url, { credentials: signedIn ? 'include' : 'omit', signal, cache: 'no-store' });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new SteamError('network');
  }
  // Never retry when Steam pushes back: stop and let the person decide.
  if (res.status === 429 || res.status === 403) throw new SteamError('busy');
  if (!res.ok) throw new SteamError(res.status === 404 ? 'notFound' : 'network');
  return res;
}

const toDoc = (text, type = 'text/html') => new DOMParser().parseFromString(text, type);

export async function loadFriends(signal) {
  const res = await get(`${COMMUNITY}/my/friends/`, { signedIn: true, signal });
  const html = await res.text();
  const self = parseSelfId(html);
  if (!self) throw new SteamError('signedOut');
  const doc = toDoc(html);
  if (!doc.querySelector('#search_results, .friend_block_v2')) throw new SteamError('changed');
  const { name, avatar } = parseFriendsOwner(doc);
  return { self: { id: self, name: name || self, avatar }, friends: parseFriends(doc) };
}

export async function loadGroups(signal) {
  const res = await get(`${COMMUNITY}/my/groups/`, { signedIn: true, signal });
  const html = await res.text();
  if (!parseSelfId(html)) throw new SteamError('signedOut');
  return parseGroups(toDoc(html));
}

/** Publicly visible members only (no cookies). `more` is true when the group is bigger than the limit. */
export async function loadGroupMembers(groupUrl, signal) {
  const people = new Map();
  for (let page = 1; page <= MAX_MEMBER_PAGES; page++) {
    const res = await get(`${groupUrl}/members?p=${page}`, { signal });
    const doc = toDoc(await res.text());
    for (const p of parseGroupMembers(doc)) people.set(p.id, p);
    if (page >= parseLastPage(doc)) {
      if (!people.size) throw new SteamError('notFound');
      return { people: [...people.values()], more: false };
    }
  }
  return { people: [...people.values()], more: true };
}

export async function loadProfile(profileUrl, signal) {
  const res = await get(`${profileUrl}/?xml=1`, { signal });
  const person = parseProfileXml(toDoc(await res.text(), 'text/xml'));
  if (!person) throw new SteamError('notFound');
  return person;
}

/** Public wishlist through Steam's Web API, without cookies. */
export async function loadPublicWishlist(steamId, signal) {
  const res = await get(`${API}/IWishlistService/GetWishlist/v1/?steamid=${steamId}`, { signal });
  const eresult = Number(res.headers.get('x-eresult') ?? 1);
  if (eresult === 15) return { status: 'hidden', apps: [] };
  if (eresult !== 1) throw new SteamError('network');
  const { response } = await res.json();
  return { status: 'ok', apps: (response?.items ?? []).map((i) => i.appid).filter(Number.isInteger) };
}

/** Friends-only wishlist, read from the same page the signed-in user could open by hand. */
export async function loadWishlistSignedIn(steamId, signal) {
  const res = await get(`https://store.steampowered.com/wishlist/profiles/${steamId}/`, { signedIn: true, signal });
  const doc = toDoc(await res.text());
  const result = parseWishlistPage(doc.getElementById('valve-ssr-data')?.textContent ?? '', steamId);
  if (result.status === 'signedOut') throw new SteamError('signedOut');
  if (result.status === 'unknown') throw new SteamError('changed');
  return { status: result.status, apps: result.apps };
}

/** Everything the signed-in user owns, DLC included. */
export async function loadOwnApps(signal) {
  const res = await get('https://store.steampowered.com/dynamicstore/userdata/', { signedIn: true, signal });
  const data = await res.json().catch((e) => {
    if (e.name === 'AbortError') throw e;
    throw new SteamError('changed');
  });
  if (!Array.isArray(data.rgOwnedApps)) throw new SteamError('changed');
  if (!data.rgOwnedPackages?.length) throw new SteamError('signedOut'); // every account has at least one
  return [...new Set(data.rgOwnedApps.filter((id) => Number.isInteger(id) && id > 0))];
}

/** Games (not DLC) shown on someone's games page, as far as they share it with the signed-in user. */
export async function loadOwnedGames(steamId, signal) {
  const res = await get(`${COMMUNITY}/profiles/${steamId}/games/?tab=all`, { signedIn: true, signal });
  const doc = toDoc(await res.text());
  const { status, apps } = parseOwnedGames(doc.getElementById('valve-ssr-data')?.textContent ?? '', steamId);
  if (status === 'signedOut') throw Object.assign(new SteamError('signedOut'), { site: 'community' });
  if (status === 'unknown') throw new SteamError('changed');
  return apps;
}

/** Yields Map(appid -> item | null) one batch at a time. */
export async function* loadDetails(appids, { language, country }, signal) {
  for (let i = 0; i < appids.length; i += ITEMS_PER_CALL) {
    const batch = appids.slice(i, i + ITEMS_PER_CALL);
    const input = {
      ids: batch.map((appid) => ({ appid })),
      context: { language, country_code: country },
      data_request: { include_assets: true, include_release: true, include_reviews: true, include_categories: true },
    };
    const res = await get(`${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, { signal });
    const { response } = await res.json();
    if (!Array.isArray(response?.store_items)) throw new SteamError('changed');
    const out = new Map(batch.map((appid) => [appid, null]));
    for (const raw of response.store_items) {
      const item = parseStoreItem(raw);
      if (item) out.set(raw.id, item);
    }
    yield out;
  }
}
