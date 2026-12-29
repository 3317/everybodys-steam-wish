// An entire library can be much larger than a wishlist ranking. Keep large store snapshots
// in the browser's Cache Storage so they leave room for settings and lists in storage.local.
const CACHE = 'store-details';
const KEY = 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/'; // cache key only
const MAX_INLINE = 6 * 1024 * 1024;

export const clearDetails = () => caches.delete(CACHE).catch(() => {});

export async function saveDetails(storage, details) {
  const blob = details.items.length > 2000 ? new Blob([JSON.stringify(details)]) : null;
  if (!blob || blob.size <= MAX_INLINE) {
    try {
      await storage.set({ details });
      await clearDetails();
      return;
    } catch (e) {
      if (!/quota/i.test(e.message)) throw e;
    }
  }
  const cache = await caches.open(CACHE);
  await cache.put(KEY, blob ? new Response(blob) : Response.json(details));
  await storage.set({ details: { inCache: true } });
}

export async function readDetails(details) {
  if (!details?.inCache) return details;
  const response = await caches.match(KEY, { cacheName: CACHE });
  return response?.json(); // may have been evicted
}
