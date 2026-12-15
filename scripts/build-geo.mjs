// Converts the real-world layers (satellite mosaics, OpenStreetMap buildings and grandstands) into the
// race-data coordinate frame using public/data/geo.json. Writes public/data/world.json.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const g = read('public/data/geo.json'), tiles = read('data-raw/geo/tiles.json'), osm = read('data-raw/geo/buildings.json');

// lat/lon -> local east/north metres -> race-data metres (inverse of the fitted similarity transform).
function toData(lat, lon) {
  const e = (lon - g.lon0) * g.mPerDegLon - g.tx, n = (lat - g.lat0) * g.mPerDegLat - g.ty;
  const c = Math.cos(-g.rot), s = Math.sin(-g.rot);
  const x = (c * e - s * n) / g.scale, y = (s * e + c * n) / g.scale;
  return [+x.toFixed(1), +(g.mirror ? -y : y).toFixed(1)];
}
const tileLon = (x, z) => (x / 2 ** z) * 360 - 180;
const tileLat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

const sat = {};
for (const [name, p] of Object.entries(tiles)) {
  const N = tileLat(p.y0, p.z), S = tileLat(p.y1 + 1, p.z), W = tileLon(p.x0, p.z), E = tileLon(p.x1 + 1, p.z);
  sat[name] = { img: `geo/sat-${name}.jpg`, corners: [toData(N, W), toData(N, E), toData(S, E), toData(S, W)] };
}

const area = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; } return a / 2; };
const num = (v) => { const f = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(f) ? f : null; };
function heightOf(t, a) {
  const h = num(t.height); if (h) return h;
  const lv = num(t['building:levels']); if (lv) return lv * 3.4 + 1.5;
  const k = t.building || 'yes';
  const byKind = { carport: 3, roof: 4, cabin: 3, house: 7, apartments: 24, residential: 18, hangar: 12, service: 5, construction: 6, stadium: 25, commercial: 18, hotel: 30, retail: 10 };
  if (byKind[k]) return byKind[k];
  return a < 150 ? 4 : a < 1000 ? 8 : a < 5000 ? 12 : 16;
}
const rings = (e) => e.type === 'way' ? [e.geometry] : (e.members || []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry);

const race = read('public/data/race.json');
const trackPts = race.track.x.map((x, i) => [x, race.track.y[i]]);
function inside(pts, x, y) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }
function crossesTrack(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return trackPts.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside(pts, x, y));
}
const buildings = [], grandstands = [];
let wHotel = null;
for (const e of osm.elements) {
  const t = e.tags || {};
  for (const ring of rings(e)) {
    if (!ring || ring.length < 4) continue;
    let pts = ring.map((p) => toData(p.lat, p.lon));
    if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
    let a = area(pts); if (a < 0) { pts.reverse(); a = -a; } // counter-clockwise
    if (a < 12) continue;
    if (t.building === 'grandstand') { grandstands.push({ name: t.name || '', p: pts.flat() }); continue; }
    if (/^W (Hotel )?Abu Dhabi/i.test(t.name || '') && (!wHotel || a > wHotel.a)) wHotel = { a, pts };
    // Anything built over the track (the W hotel's bridge) must leave room for the cars underneath.
    const overTrack = crossesTrack(pts);
    buildings.push({ p: pts.flat(), h: +heightOf(t, a).toFixed(1), b: overTrack ? Math.max(11, num(t.min_height) ?? 0) : num(t.min_height) ?? 0 });
  }
}
// The W hotel's footprint gives the grid shell's centre, long axis and size.
let hotel = null;
if (wHotel) {
  const P = wHotel.pts, cx = P.reduce((s, p) => s + p[0], 0) / P.length, cy = P.reduce((s, p) => s + p[1], 0) / P.length;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of P) { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(angle), uy = Math.sin(angle);
  let lmin = Infinity, lmax = -Infinity, wmin = Infinity, wmax = -Infinity;
  for (const [x, y] of P) { const l = (x - cx) * ux + (y - cy) * uy, w = -(x - cx) * uy + (y - cy) * ux; lmin = Math.min(lmin, l); lmax = Math.max(lmax, l); wmin = Math.min(wmin, w); wmax = Math.max(wmax, w); }
  hotel = { x: cx, y: cy, angle, len: lmax - lmin, wid: wmax - wmin };
}
const ferrariWorld = toData(24.4838, 54.6074); // centre of the red roof
fs.writeFileSync(path.join(root, 'public/data/world.json'), JSON.stringify({ sat, buildings, grandstands, wHotel: hotel, ferrariWorld }));
console.log(`${buildings.length} buildings, grandstands: ${grandstands.map((s) => s.name).join(', ')}; W hotel ${hotel ? `${hotel.len.toFixed(0)} x ${hotel.wid.toFixed(0)} m` : 'not found'}`);
