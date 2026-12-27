// Tells people who installed from the GitHub zip about new versions. Store installs are updated by the browser.
const api = globalThis.browser ?? globalThis.chrome;
export const REPO = '3317/everybodys-steam-wish';

export function isNewer(version, than) {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

/** Only the Chromium zip is offered on GitHub, and stores add `update_url` to the manifest. */
export function fromZip() {
  const manifest = api.runtime.getManifest();
  return Boolean(manifest.minimum_chrome_version) && !manifest.update_url;
}
export const currentVersion = () => api.runtime.getManifest().version;

/** Latest version number, or null when it cannot be read. Only the number is used; no code is downloaded. */
export async function latestVersion() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { credentials: 'omit' });
    return (await res.json()).tag_name?.match(/^v(\d+(?:\.\d+){1,3})$/)?.[1] ?? null;
  } catch { return null; }
}
