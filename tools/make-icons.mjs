// Draws the icon (a white star on a navy-to-blue gradient) without any image dependency. Run once; output is committed.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const rounded = (x, y, cx, cy, w, h, r) => {
  const dx = Math.max(Math.abs(x - cx) - w / 2 + r, 0), dy = Math.max(Math.abs(y - cy) - h / 2 + r, 0);
  return Math.hypot(dx, dy) <= r;
};
const points = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 0.15 : 0.35, angle = (i * Math.PI) / 5 - Math.PI / 2;
  return [0.5 + r * Math.cos(angle), 0.525 + r * Math.sin(angle)];
});
const star = (x, y) => points.reduce((inside, [x1, y1], i) => {
  const [x2, y2] = points[(i + 1) % points.length];
  return (y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !inside : inside;
}, false);
// Position from top to bottom, then red, green, blue.
const GRADIENT = [
  [0.06, 18, 27, 46], [0.19, 21, 29, 57], [0.31, 25, 31, 70], [0.38, 25, 35, 78], [0.44, 22, 44, 88], [0.5, 19, 52, 99],
  [0.56, 15, 61, 108], [0.63, 12, 70, 119], [0.69, 9, 79, 129], [0.75, 7, 90, 141], [0.81, 5, 101, 153], [0.88, 3, 112, 164], [0.94, 1, 123, 176],
];
function background(y) {
  const next = GRADIENT.findIndex(([at]) => at >= y);
  if (next <= 0) return GRADIENT.at(next).slice(1); // above the first stop or below the last
  const [from, to] = [GRADIENT[next - 1], GRADIENT[next]], k = (y - from[0]) / (to[0] - from[0]);
  return [1, 2, 3].map((i) => from[i] + (to[i] - from[i]) * k);
}
function color(x, y) {
  if (!rounded(x, y, 0.5, 0.5, 0.94, 0.94, 0.2)) return [0, 0, 0, 0];
  return star(x, y) ? [255, 255, 255, 255] : [...background(y), 255];
}
function png(size) {
  const S = 6, rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < S * S; i++) {
        const c = color((px + ((i % S) + 0.5) / S) / size, (py + (Math.floor(i / S) + 0.5) / S) / size);
        for (let k = 0; k < 3; k++) sum[k] += c[k] * (c[3] / 255);
        sum[3] += c[3];
      }
      const a = sum[3] / 255;
      for (let k = 0; k < 3; k++) row[1 + px * 4 + k] = a ? Math.round(sum[k] / a) : 0;
      row[1 + px * 4 + 3] = Math.round(sum[3] / (S * S));
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
writeFileSync(new URL('../store/logo-300.png', import.meta.url), png(300)); // Edge Add-ons
for (const s of [16, 32, 48, 128]) writeFileSync(new URL(`../src/icons/star-${s}.png`, import.meta.url), png(s));
