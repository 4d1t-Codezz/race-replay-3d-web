// The real surroundings of Yas Marina: satellite imagery for the ground, every OpenStreetMap building
// extruded to its real height (windows light up after dark), the W hotel's LED grid shell over the track,
// Ferrari World's red roof and palms along the circuit. Positions come from public/data/world.json,
// already converted into race-data metres by scripts/build-geo.mjs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { W, canvasTexture, applyFloodMask } from './world.js';
import { roomsBehindGlass } from './interiors.js';

const rand = (a, b) => a + Math.random() * (b - a);
const WINDOW_W = 3.6, FLOOR_H = 3.3, CELLS = 8; // facade texture: 8 x 8 window cells

export async function loadWorldData(base) {
  const [world, around] = await Promise.all(['world', 'surroundings'].map(async (f) => (await fetch(`${base}data/${f}.json`)).json()));
  return { ...world, around };
}

// The three kinds of facade around Yas Island: glass curtain walls (towers and hotels), punched windows in a
// rendered wall, and ribbon windows. One texture cell is one window bay by one floor. The glass is coated,
// so it is glossy and partly metallic (it reflects the sky, blue-grey by day); after dark some rooms light
// up (the emissive map). All maps of a style share one random layout.
const FACADES = ['curtain', 'punched', 'ribbon'];
const PANES = { // glass in one cell, as [x0, y0, x1, y1] fractions, y from the top of the floor
  curtain: [[0.015, 0.02, 0.493, 0.8], [0.507, 0.02, 0.985, 0.8]], // spandrel panel along the floor slab
  punched: [[0.2, 0.2, 0.8, 0.74]],
  ribbon: [[0, 0.24, 0.496, 0.76], [0.504, 0.24, 1, 0.76]],
};
export function facadeTextures(style) {
  const S = 1024, w = S / CELLS, cells = [];
  for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) {
    // A third of rooms lit: warm lamps or cool office light, at varied brightness, some with blinds part-drawn.
    const lit = Math.random() < 0.3 ? { rgb: Math.random() < 0.65 ? [255, 208, 156] : [214, 226, 245], k: 0.3 + Math.random() * 0.7, blind: Math.random() < 0.4 ? Math.random() * 0.6 : 0 } : null;
    cells.push({ i, j, tone: Math.random(), lit });
  }
  const glow = ({ rgb, k }, f) => `rgb(${rgb.map((v) => (v * k * f) | 0).join(',')})`;
  const panes = (fn) => { for (const k of cells) for (const [a, b, d, e] of PANES[style]) fn(k, k.i * w + a * w, k.j * w + b * w, (d - a) * w, (e - b) * w); };
  const map = canvasTexture(S, (c) => {
    c.fillStyle = style === 'curtain' ? '#8f98a2' : '#ffffff'; c.fillRect(0, 0, S, S); // aluminium, or render tinted per building
    panes((k, x, y, pw, ph) => {
      const g = c.createLinearGradient(x, y, x, y + ph), v = 84 + k.tone * 40;
      g.addColorStop(0, `rgb(${v + 14},${v + 24},${v + 32})`); g.addColorStop(1, `rgb(${v * 0.6},${v * 0.75},${v * 0.9})`);
      c.fillStyle = g; c.fillRect(x, y, pw, ph);
      if (style === 'punched') { c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x, y + ph, pw, w * 0.035); c.fillRect(x - w * 0.02, y, w * 0.02, ph); } // reveal shadows
    });
  });
  // Roughness in green, metalness in blue (three.js reads those channels). Glass is glossy but not
  // mirror-sharp, so night reflections don't tile into neon blocks.
  const surface = canvasTexture(S, (c) => { c.fillStyle = 'rgb(0,192,0)'; c.fillRect(0, 0, S, S); panes((k, x, y, pw, ph) => { c.fillStyle = 'rgb(0,58,100)'; c.fillRect(x, y, pw, ph); }); });
  surface.colorSpace = THREE.NoColorSpace;
  const emissiveMap = canvasTexture(S, (c) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
    panes((k, x, y, pw, ph) => {
      if (!k.lit) return;
      const g = c.createLinearGradient(x, y, x, y + ph); // ceiling lights: brightest at the top of the room
      g.addColorStop(0, glow(k.lit, 1)); g.addColorStop(1, glow(k.lit, 0.4));
      c.fillStyle = g; c.fillRect(x, y, pw, ph);
      // Curtains drawn part of the way across, and a lamp: a lit room is never one flat block.
      c.fillStyle = 'rgba(0,0,0,0.6)'; const open = 0.25 + k.tone * 0.5; c.fillRect(x, y, pw * (1 - open) * 0.5, ph); c.fillRect(x + pw * (1 + open) * 0.5, y, pw * (1 - open) * 0.5, ph);
      if (k.lit.blind) { c.fillStyle = glow(k.lit, 0.18); c.fillRect(x, y, pw, ph * k.lit.blind); }
    });
  });
  return { map, roughnessMap: surface, metalnessMap: surface, emissiveMap };
}

const PALETTE = ['#e9e2d3', '#f2efe8', '#d8cdb8', '#c9c2b6', '#e4ddd0', '#b9c4cf', '#d6d9de', '#efe6d4'];
const GLASS_TINTS = ['#c4d6e0', '#b5cfc9', '#d9cbb4', '#cfd3d8', '#aebfd0'];

// Maps a data-frame point to UVs on a satellite quad (corners tl, tr, br, bl; close to axis-aligned).
function satUV(sat, x, y) {
  const [tl, tr, , bl] = sat.corners;
  return [(x - tl[0]) / (tr[0] - tl[0]), (y - bl[1]) / (tl[1] - bl[1])];
}
function insideSat(sat, x, y) { const [u, v] = satUV(sat, x, y); return u >= 0 && u <= 1 && v >= 0 && v <= 1; }

// Roofs wear the satellite photo from far off. Close up it is only a blur, so there it gives way to its own broad
// tone on gravel ballast, laid in bays with joints.
function roofPhoto(map) {
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRoof;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoof = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vRoof;
        float rHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
        float rNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rHash(i), rHash(i + vec2(1, 0)), f.x), mix(rHash(i + vec2(0, 1)), rHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float far = smoothstep(350.0, 1100.0, length(vViewPosition)); vec3 broad = textureLod(map, vMapUv, 5.5).rgb; float l = dot(broad, vec3(0.2126, 0.7152, 0.0722));
          vec2 r = mat2(0.94, 0.34, -0.34, 0.94) * vRoof, bay = r / vec2(9.0, 6.0), j = abs(fract(bay) - 0.5); float seam = smoothstep(0.492, 0.498, max(j.x, j.y));
          vec3 ballast = mix(vec3(0.17, 0.165, 0.155), vec3(0.33, 0.32, 0.30), clamp(l * 1.3, 0.0, 1.0)) * (0.82 + 0.2 * rNoise(r * 0.12) + 0.16 * rNoise(r * 2.3)) * (0.94 + 0.1 * rHash(floor(bay))) * (1.0 - 0.35 * seam);
          diffuseColor.rgb = mix(ballast, diffuseColor.rgb, far); }`);
  };
  return mat;
}

// Mapped blocks that hang 20 m up with nothing under them are the sail roofs round the turn 5 hairpin: white
// fabric on steel columns, not floors of windows.
const isCanopy = (b) => b.b >= 15 && b.h - b.b < 10;
function canopies(list, heightAt, tm, flood) {
  const pos = [], idx = [], posts = [], group = new THREE.Group();
  for (const b of list) {
    const pts = []; for (let i = 0; i < b.p.length; i += 2) pts.push([b.p[i], b.p[i + 1]]);
    const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cy = pts.reduce((a, q) => a + q[1], 0) / pts.length, near = (x, y) => { let d = 1e9; for (let i = 0; i < tm.n; i += 2) d = Math.min(d, Math.hypot(tm.x[i] - x, tm.y[i] - y) - tm.hw[i]); return d; };
    const y = heightAt(cx, cy) + b.b, all = pts.map(([px, py]) => near(px, py)), lo = Math.min(...all), hi = Math.max(...all), rise = all.map((d) => 3.2 * (1 - (d - lo) / (hi - lo || 1))); // the sail lifts towards the track
    const base = pos.length / 3, n = pts.length; for (const t of [0.5, 0]) pts.forEach(([px, py], k) => { const q = W(px, py, y + rise[k] + t); pos.push(q.x, q.y, q.z); });
    for (const t of THREE.ShapeUtils.triangulateShape(pts.map(([px, py]) => new THREE.Vector2(px, py)), [])) { idx.push(base + t[0], base + t[1], base + t[2], base + n + t[2], base + n + t[1], base + n + t[0]); }
    for (let k = 0; k < n; k++) { const j = (k + 1) % n; idx.push(base + k, base + n + k, base + j, base + j, base + n + k, base + n + j); }
    const back = pts[all.indexOf(hi)], x = back[0] * 0.7 + cx * 0.3, z = back[1] * 0.7 + cy * 0.3; if (near(x, z) > 9) posts.push(W(x, z, heightAt(x, z) - 0.5));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); const flat = g.toNonIndexed(); flat.computeVertexNormals();
  const sail = new THREE.Mesh(flat, applyFloodMask(new THREE.MeshStandardMaterial({ color: 0xc9c7c1, emissive: 0xffe9cf, emissiveIntensity: 0, roughness: 0.8, side: THREE.DoubleSide }), flood, 0.3)); sail.castShadow = sail.receiveShadow = true;
  const col = new THREE.CylinderGeometry(0.28, 0.4, 21.5, 10); col.translate(0, 10.75, 0); const cols = new THREE.InstancedMesh(col, applyFloodMask(new THREE.MeshStandardMaterial({ color: 0x9da0a3, roughness: 0.5, metalness: 0.4 }), flood, 0.3), posts.length), m = new THREE.Matrix4();
  posts.forEach((p, k) => cols.setMatrixAt(k, m.makeTranslation(p.x, p.y, p.z))); cols.castShadow = true; group.add(sail, cols); return group;
}

function buildingsGeometry(list, heightAt, world) {
  const buckets = FACADES.map(() => ({ p: [], uv: [], c: [] })), col = new THREE.Color();
  const roofs = { near: { p: [], uv: [] }, far: { p: [], uv: [] } };
  for (const b of list) {
    const pts = []; for (let i = 0; i < b.p.length; i += 2) pts.push([b.p[i], b.p[i + 1]]);
    // A building stands on the land under it; its walls run a little into the ground so a slope leaves no gap.
    const low = Math.min(...pts.map(([x, y]) => heightAt(x, y))), top = Math.max(b.h, b.b + 4), y0 = low + (b.b || -2), y1 = low + top;
    const hash = Math.abs(Math.round(b.p[0] * 7 + b.p[1] * 3));
    const style = top > 25 ? (hash % 4 ? 0 : 2) : hash % 3; // towers are mostly glass
    col.set(style === 0 ? GLASS_TINTS[hash % GLASS_TINTS.length] : PALETTE[hash % PALETTE.length]);
    const { p: wp, uv: wu, c: wc } = buckets[style];
    let run = (hash % 61) * 12 * CELLS * WINDOW_W; // its own stretch of the pattern, so no two buildings have the same rooms lit
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length], len = Math.hypot(bx - ax, by - ay);
      const A = W(ax, ay, y0), B = W(bx, by, y0), C = W(bx, by, y1), D = W(ax, ay, y1);
      const u0 = run / WINDOW_W / CELLS, u1 = (run + len) / WINDOW_W / CELLS, v0 = (y0 - low) / FLOOR_H / CELLS, v1 = top / FLOOR_H / CELLS;
      for (const [p, u, v] of [[A, u0, v0], [B, u1, v0], [C, u1, v1], [A, u0, v0], [C, u1, v1], [D, u0, v1]]) { wp.push(p.x, p.y, p.z); wu.push(u, v); wc.push(col.r, col.g, col.b); }
      run += len;
    }
    const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, y]) => new THREE.Vector2(x, y)), []);
    const which = insideSat(world.sat.near, pts[0][0], pts[0][1]) ? 'near' : 'far', R = roofs[which];
    for (const t of tris) for (const k of t) { const q = W(pts[k][0], pts[k][1], y1); R.p.push(q.x, q.y, q.z); R.uv.push(...satUV(world.sat[which], pts[k][0], pts[k][1])); }
  }
  const walls = buckets.map(({ p, uv, c }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    g.computeVertexNormals();
    return g;
  });
  const roofGeo = {};
  for (const [k, R] of Object.entries(roofs)) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(R.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(R.uv, 2)); g.computeVertexNormals();
    roofGeo[k] = g;
  }
  return { walls, roofs: roofGeo };
}

// The relief that makes a wall a building: floor slabs standing proud of the windows, a parapet round the roof,
// and plant up on it. Floors only near the circuit; beyond that the painted windows are all that shows.
function buildingRelief(list, heightAt, tm, flood) {
  const pos = [], colr = [], tone = new THREE.Color(), units = [], group = new THREE.Group();
  const quad = (a, b, c, d) => { for (const q of [a, b, c, a, c, d]) { pos.push(q.x, q.y, q.z); colr.push(tone.r, tone.g, tone.b); } };
  for (const b of list) {
    let pts = []; for (let i = 0; i < b.p.length; i += 2) { const q = [b.p[i], b.p[i + 1]], o = pts[pts.length - 1]; if (!o || Math.hypot(q[0] - o[0], q[1] - o[1]) > 0.4) pts.push(q); }
    if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.4) pts.pop();
    const n = pts.length; if (n < 3) continue;
    let area = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += (pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]) / 2; } if (area < 0) pts.reverse(); area = Math.abs(area);
    let near = 1e9; for (let i = 0; i < tm.n; i += 6) for (const [x, y] of pts) near = Math.min(near, Math.hypot(tm.x[i] - x, tm.y[i] - y));
    if (near > 700 || area < 30) continue;
    const low = Math.min(...pts.map(([x, y]) => heightAt(x, y))), top = Math.max(b.h, b.b + 4), hash = Math.abs(Math.round(b.p[0] * 7 + b.p[1] * 3)), glass = (top > 25 ? (hash % 4 ? 0 : 2) : hash % 3) === 0;
    // The outline moved out by d, corners mitred.
    const edge = pts.map((q, i) => { const w = pts[(i + 1) % n], l = Math.hypot(w[0] - q[0], w[1] - q[1]) || 1; return [(w[1] - q[1]) / l, -(w[0] - q[0]) / l]; });
    const out = (d) => pts.map((q, i) => { const a = edge[(i + n - 1) % n], c = edge[i], mx = a[0] + c[0], my = a[1] + c[1], k = d / Math.max(0.35, (mx * mx + my * my) / 2); return [q[0] + mx * k, q[1] + my * k]; });
    const band = (outer, inner, y0, y1) => { for (let i = 0; i < n; i++) { const j = (i + 1) % n, A = (o, k, y) => W(o[k][0], o[k][1], y); quad(A(outer, i, y0), A(outer, j, y0), A(outer, j, y1), A(outer, i, y1)); quad(A(outer, i, y1), A(outer, j, y1), A(inner, j, y1), A(inner, i, y1)); quad(A(inner, i, y0), A(inner, j, y0), A(outer, j, y0), A(outer, i, y0)); } };
    tone.set(PALETTE[hash % PALETTE.length]); if (glass) tone.lerp(new THREE.Color(0x8c9196), 0.65);
    if (near < 260) { const rim = out(glass ? 0.16 : 0.42); for (let k = Math.max(1, Math.ceil((b.b + 0.5) / FLOOR_H)); k * FLOOR_H < top - 1.2; k++) band(rim, pts, low + k * FLOOR_H - 0.2, low + k * FLOOR_H + 0.14); }
    const y1 = low + top, rim = out(glass ? 0.2 : 0.5), back = out(-0.3); band(rim, pts, y1 - 0.35, y1 + 0.1);
    band(out(0.04), back, y1 + 0.05, y1 + 1); for (let i = 0; i < n; i++) { const j = (i + 1) % n; quad(W(...back[j], y1), W(...back[i], y1), W(...back[i], y1 + 1), W(...back[j], y1 + 1)); }
    if (near > 450 || area < 140) continue;
    const within = (x, y) => { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) if ((pts[i][1] > y) !== (pts[j][1] > y) && x < ((pts[j][0] - pts[i][0]) * (y - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c; return c; };
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), yy0 = Math.min(...ys), yy1 = Math.max(...ys), turn = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
    for (let k = 0, want = Math.min(14, Math.ceil(area / 220)); k < want * 3 && want; k++) {
      const x = rand(x0, x1), y = rand(yy0, yy1), w = rand(1.6, 4.2), d = rand(1.4, 2.6), h = rand(0.9, 2.1); if (![[-3, -3], [3, -3], [3, 3], [-3, 3]].every(([a, c]) => within(x + a, y + c))) continue;
      units.push(new THREE.Matrix4().compose(W(x, y, y1 + h / 2), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(w, h, d))); want--;
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.computeVertexNormals();
  const trim = new THREE.Mesh(g, applyFloodMask(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), flood, 0.3)); trim.castShadow = trim.receiveShadow = true;
  const louvre = canvasTexture(128, (c, q) => { c.fillStyle = '#b4b6b5'; c.fillRect(0, 0, q, q); for (let y = 14; y < q - 12; y += 9) { c.fillStyle = '#6d7071'; c.fillRect(10, y, q - 20, 4); c.fillStyle = '#d0d2d1'; c.fillRect(10, y + 4, q - 20, 2); } });
  const plant = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), applyFloodMask(new THREE.MeshStandardMaterial({ map: louvre, roughness: 0.6, metalness: 0.3 }), flood, 0.3), units.length);
  units.forEach((m, k) => plant.setMatrixAt(k, m)); plant.castShadow = plant.receiveShadow = true;
  group.add(trim, plant); return group;
}

// Date palms: a ringed trunk, and some forty fronds in tiers from upright new growth to a drooping skirt of dead ones.
function palmGeometries() {
  const H = 9, lean = (y) => Math.pow(y / H, 2) * 0.5;
  const trunk = new THREE.CylinderGeometry(0.2, 0.3, H, 12, 10); trunk.translate(0, H / 2, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i), fat = 1 + 0.45 * Math.pow(Math.max(0, (y - 7.6) / 1.4), 2); pos.setX(i, pos.getX(i) * fat + lean(y)); pos.setZ(i, pos.getZ(i) * fat); }
  trunk.computeVertexNormals();
  const fronds = [], fresh = new THREE.Color(0xc9d48e), old = new THREE.Color(0x8d9a68), dead = new THREE.Color(0xb08a58), col = new THREE.Color();
  const tiers = [[7, 1.25, 0.5], [10, 0.85, 0.62], [11, 0.4, 0.62], [9, -0.1, 0.5], [7, -0.75, 0.25]]; // how many, starting angle, how much they bend over
  tiers.forEach(([n, start, bend], tier) => {
    for (let k = 0; k < n; k++) {
      const len = rand(3.3, 4.2) * (tier === 4 ? 0.75 : 1), segs = 7, f = new THREE.PlaneGeometry(1.25, len, 2, segs), p = f.attributes.position, c = new Float32Array(p.count * 3);
      let r = 0, y = 0, e = start + rand(-0.12, 0.12); const spine = [[0, 0]];
      for (let j = 0; j < segs; j++) { r += Math.cos(e) * (len / segs); y += Math.sin(e) * (len / segs); e -= bend * rand(0.32, 0.46); spine.push([r, y]); }
      const tone = tier === 4 ? dead : col.copy(fresh).lerp(old, tier / 3.2).clone().multiplyScalar(rand(0.85, 1.12));
      for (let i = 0; i < p.count; i++) {
        const j = Math.round((p.getY(i) / len + 0.5) * segs), side = p.getX(i); // leaflets hang either side of the rib in a shallow V
        p.setXYZ(i, side * 0.86, spine[j][1] - Math.abs(side) * 0.42, spine[j][0]); tone.toArray(c, i * 3);
      }
      f.setAttribute('color', new THREE.BufferAttribute(c, 3)); f.computeVertexNormals();
      f.rotateY(((k + tier * 0.37) / n) * Math.PI * 2 + rand(-0.14, 0.14)); f.translate(lean(H), H + 0.05 - tier * 0.07, 0); fronds.push(f);
    }
  });
  const leaf = canvasTexture(512, (c, s) => {
    c.clearRect(0, 0, s, s); c.lineCap = 'round';
    for (let y = 6; y < s - 4; y += 7) for (const d of [-1, 1]) { // long narrow leaflets, raked towards the tip
      const t = 1 - y / s, w = (s / 2) * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.15 + 0.12) * Math.PI)) * rand(0.86, 1), v = rand(0.8, 1.1);
      c.strokeStyle = `rgb(${92 * v | 0},${118 * v | 0},${62 * v | 0})`; c.lineWidth = rand(4, 5.5); c.beginPath(); c.moveTo(s / 2, y); c.quadraticCurveTo(s / 2 + d * w * 0.5, y - 16, s / 2 + d * w, y - 46); c.stroke();
    }
    c.strokeStyle = '#8f9a62'; c.lineWidth = 7; c.beginPath(); c.moveTo(s / 2, s); c.lineTo(s / 2, 8); c.stroke();
  });
  const bark = canvasTexture(128, (c, s) => {
    c.fillStyle = '#8f7b60'; c.fillRect(0, 0, s, s);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const x = (i + (j % 2) / 2) * s / 4, y = j * s / 4, v = rand(0.75, 1.1); c.fillStyle = `rgb(${128 * v | 0},${108 * v | 0},${82 * v | 0})`; for (const ox of [0, -s]) { c.beginPath(); c.moveTo(x + ox, y); c.lineTo(x + ox + s / 4, y); c.lineTo(x + ox + s / 8, y + s / 4); c.fill(); } c.fillStyle = 'rgba(40,30,20,0.4)'; c.fillRect(0, y, s, 3); }
  }, [3, 14]);
  return { trunk, crown: mergeGeometries(fronds), leaf, bark };
}

export function buildScenery(meta, tm, world, stands, flood, terrain) {
  const group = new THREE.Group(), heightAt = terrain.heightAt, standCenters = stands.map((s) => s.center);
  const inside = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
  // Mapped buildings that the circuit's own models replace: the pit building (the garages are built along
  // the pit lane) and the real grandstands and their canopies (the stands with seats stand there).
  const local = new THREE.Vector3(), frames = stands.map((st) => ({ inv: st.group.matrixWorld.clone().invert(), len: st.len, deep: st.rows * 0.9 }));
  const inStand = (x, y) => frames.some((f) => { local.set(x, 0, -y).applyMatrix4(f.inv); return Math.abs(local.x) < f.len / 2 + 4 && local.z > -4 && local.z < f.deep + 6; });
  const replaced = (b) => {
    for (let k = 0; k < tm.lane.length; k += 2) { const q = tm.lane[k]; for (const o of [q.left + 1, 0, -q.right - 1]) if (inside(b.p, q.x - q.ty * o, q.y + q.tx * o)) return true; }
    let cx = 0, cy = 0; for (let i = 0; i < b.p.length; i += 2) { cx += b.p[i]; cy += b.p[i + 1]; if (inStand(b.p[i], b.p[i + 1])) return true; }
    return inStand(cx / (b.p.length / 2), cy / (b.p.length / 2));
  };
  const buildings = world.buildings.filter((b) => !replaced(b));

  // Real buildings.
  const { walls, roofs } = buildingsGeometry(buildings.filter((b) => !isCanopy(b)), heightAt, world);
  const sails = canopies(buildings.filter(isCanopy), heightAt, tm, flood); group.add(sails);
  const relief = buildingRelief(buildings.filter((b) => !isCanopy(b)), heightAt, tm, flood); group.add(relief);
  const wallMats = FACADES.map((style) => roomsBehindGlass(new THREE.MeshStandardMaterial({ vertexColors: true, ...facadeTextures(style), emissive: 0xffffff, emissiveIntensity: 0, roughness: 1, metalness: 1 }), [WINDOW_W, FLOOR_H, 4.5], { uplight: 1.1 }));
  const wallMeshes = walls.map((g, k) => { const mesh = new THREE.Mesh(g, wallMats[k]); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); return mesh; });
  const roofMats = [], roofMeshes = [];
  for (const k of ['near', 'far']) {
    const mat = applyFloodMask(roofPhoto(terrain.photos[k]), flood, 0.3);
    mat.customProgramCacheKey = () => 'roof-photo';
    roofMats.push(mat);
    const r = new THREE.Mesh(roofs[k], mat); r.castShadow = true; group.add(r); roofMeshes.push(r);
  }

  // W hotel grid shell, centred on the track where it passes under the hotel, along the track.
  let shellMat = null, shell = null;
  if (world.wHotel) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < tm.n; i++) { const d = Math.hypot(tm.x[i] - world.wHotel.x, tm.y[i] - world.wHotel.y); if (d < bd) { bd = d; best = i; } }
    const shellTex = canvasTexture(256, (c, s) => { c.clearRect(0, 0, s, s); c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 3; for (let k = -s; k <= s * 2; k += 32) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k + s, s); c.moveTo(k + s, 0); c.lineTo(k, s); c.stroke(); } });
    shellTex.repeat.set(22, 8);
    shellMat = new THREE.MeshBasicMaterial({ map: shellTex, color: 0x8a5cff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    shell = new THREE.Mesh(new THREE.SphereGeometry(1, 72, 24, 0, Math.PI * 2, 0, Math.PI / 2), shellMat);
    shell.scale.set(110, 50, 44); shell.position.copy(tm.point(best, 0, terrain.base - tm.z[best] + 6)); shell.rotation.y = Math.atan2(-tm.ty[best], tm.tx[best]);
    group.add(shell);
  }

  // Palms just outside the walls, away from the stands.
  const { trunk, crown, leaf, bark } = palmGeometries();
  const spots = [];
  for (let s = 0; s < tm.length; s += 26) for (const side of [1, -1]) {
    if (Math.random() < 0.45) continue;
    const i = tm.stationIndex(s), ro = side > 0 ? tm.runoff.left[i] : tm.runoff.right[i];
    if (ro < 4) continue;
    const p = tm.point(i, side * (tm.hw[i] + ro + rand(3, 9))); p.y = heightAt(p.x, -p.z);
    if (standCenters.some((c) => c.distanceTo(p) < 120) || tm.lane.some((q) => Math.hypot(q.x - p.x, q.y + p.z) < q.right + 26)) continue;
    spots.push(p);
  }
  const trunkMesh = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ map: bark, roughness: 1 }), spots.length);
  const crownMesh = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ map: leaf, vertexColors: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.75 }), spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  spots.forEach((p, k) => { const sc = rand(0.85, 1.3); q.setFromAxisAngle(up, rand(0, Math.PI * 2)); m.compose(p, q, new THREE.Vector3(sc, sc, sc)); trunkMesh.setMatrixAt(k, m); crownMesh.setMatrixAt(k, m); });
  trunkMesh.castShadow = crownMesh.castShadow = true;
  for (const mat of [trunkMesh.material, crownMesh.material]) applyFloodMask(mat, flood, 0.3);
  group.add(trunkMesh, crownMesh);

  return {
    group,
    occluders: [...wallMeshes, ...roofMeshes, trunkMesh, crownMesh], // for camera line-of-sight checks
    palms: spots, palmMeshes: [trunkMesh, crownMesh],
    clearPalms(points, reach) {
      const none = new THREE.Matrix4().makeScale(0, 0, 0);
      spots.forEach((p, k) => { if (points.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < reach)) { trunkMesh.setMatrixAt(k, none); crownMesh.setMatrixAt(k, none); } });
      trunkMesh.instanceMatrix.needsUpdate = crownMesh.instanceMatrix.needsUpdate = true;
    },
    buildings,
    hotelShell: shell,
    update(time, night) {
      for (const mat of wallMats) {
        mat.emissiveIntensity = 0.2 + 0.75 * night; sails.children[0].material.emissiveIntensity = 0.16 * night; // lit from below; only the lit windows glow
        mat.roughness = 1 + 1.5 * night; mat.metalness = 1 - 0.7 * night; // the night panorama is a neon city; Yas glass reads dark
        mat.color.setScalar(0.72 - 0.5 * night); // pale render reads as white glare in the low sun otherwise
      }
      for (const m of roofMats) m.color.setScalar(0.8 - 0.3 * night);
      // Slow violets and blues, as the hotel's LED nodes run on race night.
      if (shellMat) { shellMat.color.setHSL(0.74 + 0.12 * Math.sin(time * 0.05), 0.6, 0.6); shellMat.opacity = 0.16 + 0.34 * night; }
    },
  };
}
