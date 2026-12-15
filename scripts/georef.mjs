// Finds where the race-data track sits on Earth by fitting it onto OpenStreetMap's Yas Marina Circuit
// (similarity transform: rotation, scale, shift, optional mirror) with ICP. Writes public/data/geo.json,
// which maps data metres <-> local east/north metres around (lat0, lon0).
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'public/data/race.json'), 'utf8'));
const osm = JSON.parse(fs.readFileSync(path.join(root, 'data-raw/geo/raceway.json'), 'utf8'));

const ways = osm.elements.filter((w) => /yas marina circuit/i.test(w.tags?.name || '') && !w.tags?.tunnel);
const all = ways.flatMap((w) => w.geometry);
const lat0 = all.reduce((a, p) => a + p.lat, 0) / all.length, lon0 = all.reduce((a, p) => a + p.lon, 0) / all.length;
const mLat = 111320, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
const toLocal = (p) => [(p.lon - lon0) * mLon, (p.lat - lat0) * mLat];

// Target: OSM track densified every 4 m.
const target = [];
for (const w of ways) for (let i = 1; i < w.geometry.length; i++) {
  const a = toLocal(w.geometry[i - 1]), b = toLocal(w.geometry[i]), n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
  for (let k = 0; k < n; k++) target.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
}
// Source: our centre line every ~10 m.
const src = [];
for (let i = 0; i < meta.track.x.length; i += 5) src.push([meta.track.x[i], meta.track.y[i]]);

const nearest = (p) => { let best = null, bd = Infinity; for (const q of target) { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; best = q; } } return [best, Math.sqrt(bd)]; };
const apply = (T, p) => { const x = p[0], y = T.mirror ? -p[1] : p[1], c = Math.cos(T.rot), s = Math.sin(T.rot); return [T.scale * (c * x - s * y) + T.tx, T.scale * (s * x + c * y) + T.ty]; };

// Umeyama similarity fit between matched pairs (source already mirrored as needed).
function fit(pairs, mirror) {
  const n = pairs.length; let sx = 0, sy = 0, tx = 0, ty = 0;
  for (const [p, q] of pairs) { sx += p[0]; sy += mirror ? -p[1] : p[1]; tx += q[0]; ty += q[1]; }
  sx /= n; sy /= n; tx /= n; ty /= n;
  let a = 0, b = 0, ss = 0;
  for (const [p, q] of pairs) { const x = p[0] - sx, y = (mirror ? -p[1] : p[1]) - sy, u = q[0] - tx, v = q[1] - ty; a += x * u + y * v; b += x * v - y * u; ss += x * x + y * y; }
  const rot = Math.atan2(b, a), scale = Math.hypot(a, b) / ss, c = Math.cos(rot), s = Math.sin(rot);
  return { rot, scale, mirror, tx: tx - scale * (c * sx - s * sy), ty: ty - scale * (s * sx + c * sy) };
}

let best = null;
for (const mirror of [false, true]) for (let deg = 0; deg < 360; deg += 10) {
  let T = { rot: (deg * Math.PI) / 180, scale: 1, mirror, tx: 0, ty: 0 };
  const c0 = src.reduce((a, p) => { const q = apply(T, p); return [a[0] + q[0] / src.length, a[1] + q[1] / src.length]; }, [0, 0]);
  const t0 = target.reduce((a, q) => [a[0] + q[0] / target.length, a[1] + q[1] / target.length], [0, 0]);
  T.tx = t0[0] - c0[0]; T.ty = t0[1] - c0[1];
  let err = Infinity;
  for (let it = 0; it < 25; it++) {
    const pairs = src.map((p) => [p, nearest(apply(T, p))[0]]);
    T = fit(pairs, mirror);
    err = src.reduce((a, p) => a + nearest(apply(T, p))[1], 0) / src.length;
  }
  if (!best || err < best.err) best = { ...T, err };
}
const out = { lat0, lon0, mPerDegLat: mLat, mPerDegLon: mLon, rot: best.rot, scale: best.scale, mirror: best.mirror, tx: best.tx, ty: best.ty, meanError: best.err };
fs.writeFileSync(path.join(root, 'public/data/geo.json'), JSON.stringify(out, null, 1));
console.log(`fit: rotation ${((best.rot * 180) / Math.PI).toFixed(1)} deg, scale ${best.scale.toFixed(4)}, mirror ${best.mirror}, mean error ${best.err.toFixed(1)} m`);
