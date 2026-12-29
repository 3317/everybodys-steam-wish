/** Counts who wants what. Returns [{appid, wanters: [steamId]}], most wanted first. */
export function aggregate(selectedIds, wishlists) {
  const games = new Map();
  for (const id of selectedIds) {
    for (const appid of new Set(wishlists.get(id)?.apps ?? [])) {
      if (!games.has(appid)) games.set(appid, { appid, wanters: [] });
      games.get(appid).wanters.push(id);
    }
  }
  return [...games.values()].sort((a, b) => b.wanters.length - a.wanters.length || a.appid - b.appid);
}

const by = (key, dir) => (a, b) => {
  const x = key(a), y = key(b);
  if (x == null || y == null) return (x == null) - (y == null); // unknown values always last
  return (x < y ? -1 : x > y ? 1 : 0) * dir;
};

const SORTS = {
  wanted: () => 0,
  discount: by((g) => g.info?.discount, -1),
  price: by((g) => (g.info?.free ? 0 : g.info?.price), 1),
  review: by((g) => g.info?.reviewPct, -1),
  release: by((g) => g.info?.released, -1),
  name: (a, b) => {
    if (!a.info || !b.info) return !a.info - !b.info;
    return a.info.name.localeCompare(b.info.name);
  },
};

/** Applies the toolbar. `details` maps appid -> parsed store item, null when Steam no longer lists it. */
export function view(games, details, {
  sort = 'wanted', min = 1, sale = false, released = false, adult = false, search = '', owned = new Set(),
  excludeFree = false, familyOnly = false, gamesOnly = false,
}) {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return games
    .map((g) => ({ ...g, info: details.get(g.appid) }))
    .filter(({ appid, info, wanters }) => {
      if (owned.has(appid)) return false;
      if (info === null || wanters.length < min) return false;
      if (excludeFree && info?.free !== false) return false;
      if (familyOnly && !info?.familySharing) return false;
      if (gamesOnly && !info?.isGame) return false;
      if (info === undefined) return !sale && !released && !words.length;
      return (!sale || info.discount > 0)
        && (!released || (info.released != null && info.released * 1000 <= Date.now()))
        && (adult || !info.adult)
        && words.every((w) => info.name.toLocaleLowerCase().includes(w));
    })
    .sort((a, b) => (SORTS[sort] ?? SORTS.wanted)(a, b)
      || b.wanters.length - a.wanters.length || a.appid - b.appid);
}
