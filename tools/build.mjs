// For releases only: src/ already works as is in Chrome and Edge. This makes the Firefox variant and the store zips.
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
      data_collection_permissions: { required: ['personallyIdentifyingInfo', 'websiteContent'] },
    },
  },
};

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
for (const name of ['chromium', 'firefox']) {
  const out = join(root, 'dist', name);
  cpSync(join(root, 'src'), out, { recursive: true });
  if (name === 'firefox') writeFileSync(join(out, 'manifest.json'), JSON.stringify(firefox, null, 2));
  zip(out, join(root, 'dist', `everybodys-steam-wish-${base.version}-${name}.zip`));
  console.log(`dist/${name}`);
}
