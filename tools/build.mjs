// Builds dist/chromium (Chrome, Edge, Brave, Opera, Vivaldi) and dist/firefox, plus a store-ready zip of each.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version, homepage } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const icons = Object.fromEntries([16, 32, 48, 128].map((s) => [s, `icons/star-${s}.png`]));

const base = {
  manifest_version: 3,
  name: '__MSG_extName__',
  description: '__MSG_extDesc__',
  version,
  default_locale: 'en',
  homepage_url: homepage,
  incognito: 'not_allowed', // results are saved, which must not happen for private windows
  icons,
  action: { default_title: '__MSG_extName__', default_icon: icons },
  permissions: ['storage', 'scripting'],
  host_permissions: ['https://steamcommunity.com/*', 'https://store.steampowered.com/*', 'https://api.steampowered.com/*'],
};
const targets = {
  chromium: { ...base, minimum_chrome_version: '123', background: { service_worker: 'background.js' } },
  firefox: {
    ...base,
    author: 'Sumire_Irozuki',
    background: { scripts: ['background.js'] },
    browser_specific_settings: {
      gecko: { id: 'everybodys-steam-wish@sumire-irozuki', strict_min_version: '140.0', data_collection_permissions: { required: ['personallyIdentifyingInfo', 'websiteContent'] } },
    },
  },
};

const locales = readdirSync(join(root, 'locales')).map((file) => {
  const texts = JSON.parse(readFileSync(join(root, 'locales', file), 'utf8'));
  return [file.replace('.json', ''), Object.fromEntries(Object.entries(texts).map(([key, message]) => [key, { message }]))];
});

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

rmSync(join(root, 'dist'), { recursive: true, force: true });
for (const [name, manifest] of Object.entries(targets)) {
  const out = join(root, 'dist', name);
  cpSync(join(root, 'src'), out, { recursive: true });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  for (const [code, messages] of locales) {
    mkdirSync(join(out, '_locales', code), { recursive: true });
    writeFileSync(join(out, '_locales', code, 'messages.json'), JSON.stringify(messages, null, 2));
  }
  zip(out, join(root, 'dist', `everybodys-steam-wish-${version}-${name}.zip`));
  console.log(`dist/${name}`);
}
