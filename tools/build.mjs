// For releases only: src/ already works as is in Chrome and Edge. This makes the Firefox and store variants and the zips.
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const { minimum_chrome_version, background, ...base } = JSON.parse(readFileSync(join(root, 'src', 'manifest.json'), 'utf8'));
const firefox = {
  ...base,
  author: 'Sumire_Irozuki',
  background: { scripts: [background.service_worker] },
  browser_specific_settings: {
    gecko: {
      id: 'everybodys-steam-wish@sumire-irozuki', strict_min_version: '140.0',
      // Firefox installs new versions listed here by itself. Not allowed in a version listed on addons.mozilla.org.
      update_url: 'https://raw.githubusercontent.com/3317/everybodys-steam-wish/main/firefox-updates.json',
      data_collection_permissions: { required: ['personallyIdentifyingInfo', 'websiteContent'] },
    },
  },
};

// addons.mozilla.org updates its listed version itself. It takes each version number only once, listed or signed.
const { update_url, ...gecko } = firefox.browser_specific_settings.gecko;
const firefoxStore = { ...firefox, browser_specific_settings: { gecko } };

function zip(dir, file) {
  const parts = [], central = [];
  let offset = 0;
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name)).sort();
  for (const path of files) {
    const name = Buffer.from(relative(dir, path).split(sep).join('/')), raw = readFileSync(path), data = deflateRawSync(raw);
    const meta = Buffer.alloc(26);
    // version, flags, deflate, time, date (fixed to 1980-01-01 so builds are reproducible)
    [20, 0, 8, 0, 33].forEach((v, i) => meta.writeUInt16LE(v, i * 2));
    meta.writeUInt32LE(crc32(raw), 10); meta.writeUInt32LE(data.length, 14); meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), meta, name, data);
    const tail = Buffer.alloc(14); // comment, disk, attributes, local header offset
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, tail, name);
    offset += 30 + name.length + data.length;
  }
  const dirData = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirData.length, 12); end.writeUInt32LE(offset, 16);
  writeFileSync(file, Buffer.concat([...parts, dirData, end]));
}

/** Stores and Firefox update extensions themselves, so those variants leave out everything marked "zip only" in src/. */
function leaveOutUpdates(out) {
  rmSync(join(out, 'lib', 'update.js'));
  for (const name of ['app.js', 'app.html', 'background.js']) {
    const text = readFileSync(join(out, name), 'utf8')
      .replace(/^.*zip only: start[^]*?zip only: end.*\r?\n/gm, '').replace(/^.*zip only.*\r?\n/gm, '');
    if (/update\.js|checkUpdate|renderUpdate|fromZip|api\.github\.com|runtime\.reload/.test(text)) throw new Error(`${name}: a line about updates is not marked`);
    writeFileSync(join(out, name), text);
  }
  for (const code of readdirSync(join(out, '_locales'))) {
    const file = join(out, '_locales', code, 'messages.json');
    const texts = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of ['updateCheck', 'updateHint', 'updateAvailable', 'updateHow', 'download', 'reload']) delete texts[key];
    writeFileSync(file, JSON.stringify(texts, null, 2));
  }
}

rmSync(join(root, 'dist'), { recursive: true, force: true });
for (const name of ['chromium', 'store', 'firefox', 'firefox-store']) {
  const out = join(root, 'dist', name);
  cpSync(join(root, 'src'), out, { recursive: true });
  const manifest = { firefox, 'firefox-store': firefoxStore }[name];
  if (manifest) writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (name !== 'chromium') leaveOutUpdates(out);
  zip(out, join(root, 'dist', `everybodys-steam-wish-${base.version}-${name}.zip`));
  console.log(`dist/${name}`);
}

// Mozilla's reviewers rebuild the Firefox variants from this.
const source = join(root, 'dist', 'firefox-source');
for (const name of ['src', 'tools', 'package.json', 'LICENSE']) cpSync(join(root, name), join(source, name), { recursive: true });
cpSync(join(root, 'tools', 'BUILD.md'), join(source, 'README.md'));
zip(source, join(root, 'dist', `everybodys-steam-wish-${base.version}-firefox-source.zip`));
console.log('dist/firefox-source');
