// Steam only serves family data to signed-in pages or token holders. Rather than touch a token, this opens
// Steam's own family page in a background tab, reads the names and avatars it shows, and closes the tab.
import { readFamilyCards } from './parse.js';
import { SteamError } from './steam.js';

const FAMILY_URL = 'https://store.steampowered.com/account/familymanagement';
const MAX_CARDS = 10; // a family has six members at most; leave some room for pending invitations
const POLL_MS = 500;
const TIMEOUT_MS = 15000;

/** Returns [{avatar, name, self}]. On an unclear result the tab is left open to look at. */
export async function readFamily(api, signal) {
  const tab = await api.tabs.create({ url: FAMILY_URL, active: false });
  let close = true;
  try {
    let previous = '';
    for (const end = Date.now() + TIMEOUT_MS; Date.now() < end;) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      signal.throwIfAborted();
      const { status, url = '' } = await api.tabs.get(tab.id).catch(() => { throw new SteamError('familyNone'); });
      if (status !== 'complete') continue;
      if (/\/login\b/.test(url)) throw new SteamError('signedOut');
      // The page can navigate between the two calls; the next round simply tries again.
      const [run] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: readFamilyCards }).catch(() => []);
      const cards = run?.result ?? [];
      const current = JSON.stringify(cards);
      // The list is drawn after load, so wait until it holds still. One card alone may be just the user.
      if (cards.length > 1 && current === previous) {
        if (cards.length > MAX_CARDS) throw new SteamError('changed');
        return cards;
      }
      previous = current;
    }
    throw new SteamError('familyNone');
  } catch (e) {
    if (e.code === 'familyNone' || e.code === 'changed') {
      close = false;
      await api.tabs.update(tab.id, { active: true }).catch(() => {});
    }
    throw e;
  } finally {
    if (close) await api.tabs.remove(tab.id).catch(() => {});
  }
}
