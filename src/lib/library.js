import { view } from './aggregate.js';

export const storeUrl = (appid) => `https://store.steampowered.com/app/${appid}/`;

/** Only base games listed in the store. A library has no wishlist counts. */
export function libraryView(apps, details, filters) {
  const games = apps.map((appid) => ({ appid, wanters: [] }));
  return view(games, details, { ...filters, gamesOnly: true, min: 0 });
}

// A game title must stay inside a single Markdown link, even if it contains markup.
const linkText = (name) => name.replace(/\s+/g, ' ').trim().replace(/[\\[\]*_`~|<>]/g, '\\$&');

/** Share the whole library regardless of display filters, respecting the adult-content preference. */
export function freeGamesMarkdown(apps, details, adult) {
  return libraryView(apps, details, { adult, sort: 'name' })
    .filter(({ info }) => info.free)
    .map(({ appid, info }) => `- [${linkText(info.name)}](${storeUrl(appid)})`)
    .join('\n');
}
