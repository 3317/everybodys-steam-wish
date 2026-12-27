// Keeps downloaded covers and avatars in this browser, so a reopened page shows them without downloading again.
const CACHE = 'images';
const MAX_IMAGES = 2000;
const ready = new Map();   // source URL -> blob URL
const pending = new Map(); // source URL -> Promise

async function load(src) {
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* storage can be off, e.g. in private windows */ }
  let res = await cache?.match(src);
  if (!res) {
    res = await fetch(src, { credentials: 'omit' });
    if (!res.ok) throw new Error(`image ${res.status}`);
    await cache?.put(src, res.clone()).catch(() => {}); // a full disk must not hide the picture
  }
  return URL.createObjectURL(await res.blob());
}

const observer = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    const src = target.dataset.src;
    if (!pending.has(src)) pending.set(src, load(src).catch(() => src)); // fall back to a plain image request
    pending.get(src).then((url) => { ready.set(src, url); target.src = url; });
  }
}, { rootMargin: '300px' });

/** Shows `src` in an <img> once it is near the screen. */
export function showSaved(img, src) {
  if (ready.has(src)) { img.src = ready.get(src); return img; }
  img.dataset.src = src;
  observer.observe(img);
  return img;
}

export async function pruneImages() {
  try {
    const cache = await caches.open(CACHE);
    const keys = await cache.keys(); // oldest first
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_IMAGES))) await cache.delete(key);
  } catch { /* nothing saved */ }
}
export const clearImages = () => caches.delete(CACHE).catch(() => {});
