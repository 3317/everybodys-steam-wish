// Pure parsers. They take a Document (or JSON/text) and never touch the network.

const STEAM_ID_BASE = 76561197960265728n;
export const isSteamId = (s) => /^7656119\d{10}$/.test(s);
export const accountToSteamId = (accountId) => String(STEAM_ID_BASE + BigInt(accountId));

const httpsUrl = (value) => (/^https:\/\//.test(value ?? '') ? value : '');

/** Signed-in SteamID from any steamcommunity.com page, or null when signed out. */
export function parseSelfId(html) {
  return html.match(/g_steamID\s*=\s*"(\d{17})"/)?.[1] ?? null;
}

export function parseFriends(doc) {
  const people = new Map();
  for (const el of doc.querySelectorAll('.friend_block_v2[data-steamid]')) {
    const id = el.dataset.steamid;
    if (!isSteamId(id)) continue;
    const content = el.querySelector('.friend_block_content');
    // The name is the first text node; status lines follow in child elements.
    const name = [...(content?.childNodes ?? [])]
      .find((n) => n.nodeType === 3 && n.textContent.trim())?.textContent.trim();
    people.set(id, { id, name: name || id, avatar: httpsUrl(el.querySelector('.player_avatar img')?.getAttribute('src')) });
  }
  return [...people.values()];
}

/** Name and avatar of the profile a friends page belongs to. */
export function parseFriendsOwner(doc) {
  const img = [...doc.querySelectorAll('.friends_header_avatar img')].find((el) => !el.closest('.profile_avatar_frame'));
  const src = img?.getAttribute('src') ?? img?.getAttribute('srcset')?.trim().split(/\s/)[0];
  return { name: doc.querySelector('.friends_header_name')?.textContent.trim() ?? '', avatar: httpsUrl(src) };
}

export function parseGroups(doc) {
  const groups = new Map();
  for (const el of doc.querySelectorAll('.group_block')) {
    const link = el.querySelector('a.linkTitle');
    const url = normalizeGroupUrl(link?.getAttribute('href') ?? '');
    if (url) groups.set(url, { url, name: link.textContent.trim() || url });
  }
  return [...groups.values()];
}

export function parseGroupMembers(doc) {
  const people = new Map();
  for (const el of doc.querySelectorAll('.member_block[data-miniprofile]')) {
    if (!/^\d+$/.test(el.dataset.miniprofile)) continue;
    const id = accountToSteamId(el.dataset.miniprofile);
    people.set(id, {
      id,
      name: el.querySelector('.linkFriend')?.textContent.trim() || id,
      avatar: httpsUrl(el.querySelector('.playerAvatar img')?.getAttribute('src')),
    });
  }
  return [...people.values()];
}

/** Pages can hold fewer than 51 people because hidden members are left out, so trust the page links instead. */
export function parseLastPage(doc) {
  const pages = [...doc.querySelectorAll('a.pagelink')].map((a) => Number(a.getAttribute('href').match(/[?&]p=(\d+)/)?.[1] ?? 1));
  return Math.max(1, ...pages);
}

export function parseProfileXml(doc) {
  const text = (tag) => doc.querySelector(`profile > ${tag}`)?.textContent.trim() ?? '';
  const id = text('steamID64');
  if (!isSteamId(id)) return null;
  return { id, name: text('steamID') || id, avatar: httpsUrl(text('avatarIcon')) };
}

export function normalizeGroupUrl(input) {
  const m = input.trim().match(/^(?:https?:\/\/)?steamcommunity\.com\/(groups\/[\w-]+|gid\/\d+)(?:[/?#]|$)/i);
  return m ? `https://steamcommunity.com/${m[1]}` : null;
}

/**
 * Runs inside Steam's family page (must stay self-contained). The page shows each member as a button with an
 * avatar and a name, and no SteamID, so those two are all there is to return.
 */
export function readFamilyCards() {
  const hashOf = (img) => img?.src.match(/\/([0-9a-f]{40})(?:_\w+)?\.\w+/)?.[1] ?? '';
  const inHeader = 'header, [role=banner], #global_header';
  const own = [...document.querySelectorAll('img[src*="avatars"]')].filter((img) => img.closest(inHeader)).map(hashOf);
  const cards = new Map();
  for (const img of document.querySelectorAll('[role=button] img[src*="avatars"]')) {
    if (img.closest(inHeader)) continue;
    const button = img.closest('[role=button]');
    const name = [...button.querySelectorAll('*')]
      .find((el) => !el.childElementCount && el.textContent.trim())?.textContent.trim() ?? '';
    if (!cards.has(button)) cards.set(button, { avatar: hashOf(img), name });
  }
  const list = [...cards.values()];
  const self = list.find((c) => own.includes(c.avatar));
  return list.map((c) => ({ ...c, self: c === self }));
}

const DEFAULT_AVATAR = 'fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb';

/** Finds each family card among the friends. Anything ambiguous is reported as unmatched, never guessed. */
export function matchFamily(cards, friends) {
  const ids = [], unmatched = [];
  for (const card of cards.filter((c) => !c.self)) {
    const sameAvatar = card.avatar && card.avatar !== DEFAULT_AVATAR ? friends.filter((f) => f.avatar.includes(card.avatar)) : [];
    const sameName = (sameAvatar.length ? sameAvatar : friends).filter((f) => f.name === card.name);
    const hit = sameAvatar.length === 1 ? sameAvatar[0] : sameName.length === 1 ? sameName[0] : null;
    if (hit) ids.push(hit.id); else unmatched.push(card.name || '?');
  }
  return { ids: [...new Set(ids)], unmatched };
}

/** Turns a profile URL, SteamID64, friend code or custom URL name into a profile URL. */
export function normalizeProfile(input) {
  const s = input.trim();
  const m = s.match(/^(?:https?:\/\/)?steamcommunity\.com\/(id\/[\w-]+|profiles\/\d{17})(?:[/?#]|$)/i);
  if (m) return `https://steamcommunity.com/${m[1]}`;
  if (isSteamId(s)) return `https://steamcommunity.com/profiles/${s}`;
  if (/^\d{1,10}$/.test(s)) return `https://steamcommunity.com/profiles/${accountToSteamId(s)}`;
  if (/^[\w-]{2,32}$/.test(s)) return `https://steamcommunity.com/id/${s}`;
  return null;
}

/**
 * Reads the data Steam's own wishlist page embeds for its UI.
 * status: ok | private | signedOut | unknown (page layout changed)
 */
export function parseWishlistPage(jsonText, steamId) {
  try {
    const page = JSON.parse(jsonText);
    const { queries } = JSON.parse(page.renderContext.queryData);
    const list = queries.find((q) =>
      String(q.queryKey?.[0]).startsWith('Wishlist') && q.queryKey[1] === steamId && Array.isArray(q.state?.data?.items));
    if (list) return { status: 'ok', apps: list.state.data.items.map((i) => i.appid).filter(Number.isInteger) };
    return { status: page.UserConfig?.logged_in ? 'private' : 'signedOut', apps: [] };
  } catch {
    return { status: 'unknown', apps: [] };
  }
}

/** Owned games from the data embedded in a profile's games page. A private library looks like an empty one. */
export function parseOwnedGames(jsonText, steamId) {
  try {
    const page = JSON.parse(jsonText);
    const { queries } = JSON.parse(page.renderContext.queryData);
    const list = queries.find((q) => q.queryKey?.[0] === 'OwnedGames' && q.queryKey[1] === steamId);
    if (Array.isArray(list?.state?.data)) return { status: 'ok', apps: list.state.data.map((g) => g.appid).filter(Number.isInteger) };
    return { status: page.UserConfig?.logged_in ? 'ok' : 'signedOut', apps: [] };
  } catch {
    return { status: 'unknown', apps: [] };
  }
}

/** A free weekend may set is_free even when the game still costs money to keep. */
function isFree(item, buy, price, bundle) {
  if (!buy) return item.is_free === true && !item.is_free_temporarily && !item.free_weekend;
  if (bundle || buy.recurrence_info || buy.free_with_master_sub_appid) return false;
  if (item.free_weekend && !buy.is_free_to_keep) return false;
  if (buy.free_to_keep_ends && buy.free_to_keep_ends * 1000 <= Date.now()) return false;
  // A missing price is unknown unless the offer explicitly says it is a giveaway.
  return price === 0 || (buy.final_price_in_cents === undefined && (buy.is_free_to_keep === true || buy.discount_pct === 100));
}

export function parseStoreItem(item) {
  if (item.success !== 1 || !item.appid) return null;
  const buy = item.best_purchase_option;
  const price = /^\d+$/.test(buy?.final_price_in_cents) ? Number(buy.final_price_in_cents) : null;
  // Steam's "best" option is sometimes a bundle; its price is not the price of the game alone.
  const bundle = buy && (buy.bundleid || buy.included_game_count > 1);
  const features = item.categories?.feature_categoryids;
  const comingSoon = item.is_coming_soon || item.release?.is_coming_soon;
  const released = comingSoon ? null : item.release?.steam_release_date ?? null;
  const { asset_url_format: format, header } = item.assets ?? {};
  return {
    appid: item.appid,
    name: item.name || String(item.appid),
    image: format && header
      ? `https://shared.fastly.steamstatic.com/store_item_assets/${format.replace('${FILENAME}', header)}` : '',
    adult: (item.content_descriptorids ?? []).some((d) => d === 3 || d === 4),
    isGame: item.type === 0, // EStoreAppType.Game, excluding DLC, demos and software
    familySharing: Array.isArray(features) && features.includes(62), // Steam Store's Family Sharing category
    free: !comingSoon && (released == null || released * 1000 <= Date.now()) && isFree(item, buy, price, bundle),
    price,
    priceText: buy?.formatted_final_price ?? '',
    originalText: buy?.discount_pct ? buy.formatted_original_price ?? '' : '',
    discount: buy?.discount_pct ?? 0,
    bundle: bundle ? buy.purchase_option_name : '',
    released,
    reviewPct: item.reviews?.summary_filtered?.percent_positive ?? null,
    reviewText: item.reviews?.summary_filtered?.review_score_label ?? '',
    reviewCount: item.reviews?.summary_filtered?.review_count ?? 0,
  };
}
