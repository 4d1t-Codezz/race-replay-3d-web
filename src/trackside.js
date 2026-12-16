// Everything beside the road, after how Yas Marina looks on race weekend: turquoise painted run-off, red and
// white kerbs, long sponsor boards on concrete, the debris fence on its posts, lamp masts, gantries, screens,
// braking boards and tyre marks. Where paint and kerbs go comes from the satellite photo (align-track.py).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, canvasTexture, GRAIN_NORMAL } from './world.js';

const hash = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const FONT = 'Helvetica Neue, Arial, sans-serif';

// Affine map from data metres to the UVs of a satellite quad (corners tl, tr, br, bl): uv = M * (p - bl).
export function satTransform(sat) {
  const [tl, tr, , bl] = sat.corners, ux = tr[0] - tl[0], uy = tr[1] - tl[1], vx = tl[0] - bl[0], vy = tl[1] - bl[1], det = ux * vy - uy * vx;
  return { m: new THREE.Matrix3().set(vy / det, -vx / det, 0, -uy / det, ux / det, 0, 0, 0, 1), o: new THREE.Vector2(bl[0], bl[1]) };
}

// The circuit's paint as three soft channels (turquoise, turf, pale concrete). A photo pixel is half a metre, so
// the shader cuts each channel at a level instead of showing it: the edge stays sharp however close you get.
let paintUniforms = null;
export function paintMap(geo, base) {
  if (paintUniforms) return paintUniforms;
  const t = new THREE.TextureLoader().load(`${base}geo/paint.jpg`); t.anisotropy = 16;
  const { m, o } = satTransform(geo.sat.near);
  return (paintUniforms = { tPaint: { value: t }, uPaintM: { value: m }, uPaintO: { value: o } });
}
export const PAINT_GLSL = `
  uniform sampler2D tPaint; uniform mat3 uPaintM; uniform vec2 uPaintO;
  vec3 paintAt(vec2 g) {
    vec3 p = texture2D(tPaint, (uPaintM * vec3(g - uPaintO, 1.0)).xy).rgb, c = vec3(0.6, 0.5, 0.55), w = clamp(fwidth(p) * 0.75, 0.03, 0.45);
    return smoothstep(c - w, c + w, p);
  }
  float tHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
  float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y); }
  // Paint wears: patchy where it was rolled on, thinner over the coarse stones.
  vec3 tealPaint(vec2 g, float grain) { return vec3(0.010, 0.205, 0.235) * (0.82 + 0.22 * tNoise(g * 0.09) + 0.14 * tNoise(g * 0.7)) * mix(1.0, grain, 0.22); }
  // Turf mown in stripes, with blades close up.
  vec3 turf(vec2 g, float near) {
    float stripe = smoothstep(0.46, 0.54, abs(fract(dot(g, vec2(0.82, 0.57)) / 11.0) - 0.5) * 2.0);
    float blade = mix(0.5, tNoise(vec2(g.x * 21.0, g.y * 7.0)) * 0.6 + tNoise(g * 13.0) * 0.4, near);
    return mix(vec3(0.040, 0.074, 0.018), vec3(0.054, 0.096, 0.026), stripe) * (0.55 + 0.9 * blade) * (0.85 + 0.3 * tNoise(g * 0.13));
  }`;

// The run-off: asphalt a little older and paler than the track, with the paint and turf on it.
export function runoffMaterial(geo, base, albedo) {
  const mat = pbr('asphalt_track', [1, 1], { normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.92, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  mat.roughnessMap = null; const paint = paintMap(geo, base);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, paint, { uAlbedo: { value: albedo } });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_maps>', GRAIN_NORMAL)
      .replace('#include <common>', `#include <common>\nvarying vec2 vGround; uniform float uAlbedo;${PAINT_GLSL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float grain = clamp(dot(diffuseColor.rgb, vec3(0.333)) / 0.014, 0.3, 2.5), nearBy = 1.0 - smoothstep(25.0, 160.0, length(vViewPosition));
          vec3 p = paintAt(vGround);
          float macro = 0.8 + 0.22 * tNoise(vGround * 0.06) + 0.14 * tNoise(vGround * 0.43);
          vec3 c = uAlbedo * vec3(1.03, 1.0, 0.955) * mix(1.0, grain, 0.42) * macro;
          c = mix(c, vec3(0.2, 0.19, 0.17) * macro * mix(1.0, grain, 0.3), p.b * 0.7);
          c = mix(c, turf(vGround, nearBy), p.g);
          c = mix(c, tealPaint(vGround, grain), p.r);
          diffuseColor.rgb = c;
        }`);
  };
  mat.customProgramCacheKey = () => 'runoff';
  return mat;
}

// A surface that follows the circuit with a given cross-section: `shape(i)` lists [distance outwards from the
// edge of the road, height] points. `us` gives the texture position of each point across.
function follow(tm, stations, side, shape, us, vScale = 1) {
  const pos = [], uv = [], idx = [], m = us.length; let v = 0;
  stations.forEach((i, k) => {
    if (k) v += tm.seg[stations[k - 1]] * vScale;
    shape(i).forEach(([o, h], a) => { const p = tm.point(i, side * (tm.hw[i] + o), h); pos.push(p.x, p.y, p.z); uv.push(us[a], v); });
    if (k) for (let a = 0; a < m - 1; a++) { const A = (k - 1) * m + a, B = A + 1, C = A + m, D = C + 1; if (side > 0) idx.push(A, C, B, B, C, D); else idx.push(A, B, C, B, D, C); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------- Sponsor boards ----------
// One row of the picture per brand, each a panel 8 m long. Trackside boards run one brand for hundreds of metres.
const BRANDS = [
  ['#0c0c0e', '#d9b46a', 'ETIHAD'], ['#f6d500', '#101010', 'PIRELLI'], ['#ffcc00', '#d40511', 'DHL'], ['#e2231a', '#ffffff', 'Lenovo'],
  ['#0b1636', '#ffffff', 'crypto.com'], ['#4a1f8f', '#ffffff', 'stc'], ['#00573f', '#d4b461', 'ROLEX'], ['#f3f3f1', '#00843d', 'aramco'],
  ['#101820', '#00d0c6', 'XRG'], ['#f3f3f1', '#13233f', 'ALDAR'], ['#101010', '#b9e400', 'globant'], ['#0f5c2c', '#ffffff', 'Heineken'],
  ['#1c2a39', '#ff9900', 'aws'], ['#f3f3f1', '#e10600', 'F1'], ['#0a6f7a', '#ffffff', 'YAS MARINA CIRCUIT'], ['#a9a69c', null, ''],
];
const PLAIN = 15, ROWS = 16;
function boardTexture() {
  const w = 2048, h = 256, c = document.createElement('canvas'); c.width = w; c.height = h * ROWS; const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  BRANDS.forEach(([bg, fg, text], r) => {
    const y = r * h; g.fillStyle = bg; g.fillRect(0, y, w, h);
    if (fg) { g.font = `800 ${h * 0.66}px ${FONT}`; g.fillStyle = fg; const wide = g.measureText(text).width, n = wide < 700 ? 2 : 1; for (let k = 0; k < n; k++) g.fillText(text, (w * (k + 0.5)) / n, y + h * 0.53, w * 0.94 / n); }
    // Dust thrown up from the track along the bottom, and the joint between two panels.
    const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, 'rgba(255,255,255,0.05)'); gr.addColorStop(0.7, 'rgba(90,80,66,0)'); gr.addColorStop(1, 'rgba(90,80,66,0.42)'); g.fillStyle = gr; g.fillRect(0, y, w, h);
    for (const x of [0, w / 2]) { g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(x, y, 4, h); }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
}
const brand = (name) => BRANDS.findIndex((b) => b[2] === name);
// Which brand stands where: [from, to, left side, right side], metres along the lap.
const STRETCHES = [
  [0, 300, 'ETIHAD', 'ETIHAD'], [300, 480, 'YAS MARINA CIRCUIT', 'ETIHAD'], [480, 700, 'ROLEX', 'aramco'], [700, 930, 'XRG', 'DHL'], [930, 1130, 'DHL', 'globant'],
  [1130, 1360, 'PIRELLI', 'DHL'], [1360, 1500, 'crypto.com', 'crypto.com'], [1500, 1720, 'ALDAR', 'PIRELLI'], [1720, 2010, 'aramco', 'XRG'], [2010, 2300, 'globant', 'aws'], [2300, 2590, 'PIRELLI', 'ROLEX'],
  [2590, 2760, 'DHL', 'YAS MARINA CIRCUIT'], [2760, 3050, 'XRG', 'aramco'], [3050, 3320, 'Heineken', 'crypto.com'], [3320, 3600, 'Lenovo', 'ETIHAD'], [3600, 3870, 'Lenovo', 'Lenovo'], [3870, 4130, 'stc', 'stc'],
  [4130, 4340, 'YAS MARINA CIRCUIT', 'ALDAR'], [4340, 4500, 'F1', 'ROLEX'], [4500, 4760, 'ALDAR', 'PIRELLI'], [4760, 4960, 'aws', 'aramco'], [4960, 9999, 'ETIHAD', 'ETIHAD'],
];
const brandAt = (s, side) => { const r = STRETCHES.find(([a, b]) => s >= a && s < b) ?? STRETCHES[0]; return brand(side > 0 ? r[2] : r[3]); };

// The face of the barrier towards the track, its top and its concrete back.
function boards(tm, stations, side, edge) {
  const pos = [], uv = [], idx = []; let v = 0;
  for (let k = 0; k < stations.length - 1; k++) {
    const i = stations[k], j = stations[k + 1], len = tm.seg[i], row = brandAt(tm.cum[i], side), a = pos.length / 3;
    const u0 = (side > 0 ? v : -v) / 8, u1 = (side > 0 ? v + len : -v - len) / 8, v0 = 1 - (row + 0.985) / ROWS, v1 = 1 - (row + 0.015) / ROWS;
    for (const [q, u] of [[i, u0], [j, u1]]) for (const [h, vv] of [[-0.1, v0], [1.08, v1]]) { const p = tm.point(q, side * (tm.hw[q] + edge(q)), h); pos.push(p.x, p.y, p.z); uv.push(u, vv); }
    if (side > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    v += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------- Painted lettering ----------
function letterTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}
// Flat artwork on the ground at a data point, turned by `rot`, draped over the nearest part of the circuit.
function decal(tm, x, y, w, h, rot, map, opacity = 0.92) {
  const n = 12, g = new THREE.PlaneGeometry(w, h, n, n), p = g.attributes.position, c = Math.cos(rot), s = Math.sin(rot);
  for (let k = 0; k < p.count; k++) {
    const px = x + p.getX(k) * c - p.getY(k) * s, py = y + p.getX(k) * s + p.getY(k) * c; let bd = Infinity, bi = 0;
    for (let i = 0; i < tm.n; i++) { const d = (tm.x[i] - px) ** 2 + (tm.y[i] - py) ** 2; if (d < bd) { bd = d; bi = i; } }
    const off = (px - tm.x[bi]) * -tm.ty[bi] + (py - tm.y[bi]) * tm.tx[bi]; p.setXYZ(k, px, tm.zAt(bi, off) + 0.012, -py);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, transparent: true, opacity, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.receiveShadow = true; m.renderOrder = 1; return m;
}

// A grille of eight-pointed stars, the arabesque at the sides of the turn 5 run-off.
function starGrid(g, w, h, size, col) {
  g.fillStyle = col;
  for (let y = 0; y * size < h + size; y++) for (let x = 0; x * size < w + size; x++) {
    const cx = x * size, cy = y * size, r = size * 0.43 * Math.max(0, 1 - Math.abs(cx / w - 0.5) * 0.6);
    for (const a of [0, Math.PI / 4]) { g.save(); g.translate(cx, cy); g.rotate(a); g.fillRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44); g.restore(); }
  }
  g.globalCompositeOperation = 'destination-out';
  for (let y = 0; y * size < h + size; y++) for (let x = 0; x * size < w + size; x++) { g.beginPath(); g.arc(x * size, y * size, size * 0.13, 0, 7); g.fill(); }
  g.globalCompositeOperation = 'source-over';
}

const box = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };

export function buildTrackside(tm, meta, quality) {
  const group = new THREE.Group(), materials = [], n = tm.n, dummy = new THREE.Object3D();
  const std = (o) => { const m = new THREE.MeshStandardMaterial(o); materials.push(m); return m; };
  const add = (g, m, shadow = false) => { const x = new THREE.Mesh(g, m); x.receiveShadow = true; x.castShadow = shadow; group.add(x); return x; };
  const all = Array.from({ length: n + 1 }, (_, i) => i % n), sides = [[1, 'left'], [-1, 'right']];

  // ---- Kerbs and the turquoise edge band ----
  const bends = []; // [first station, last, apex, direction]
  for (let i = 0; i < n; i++) { if (Math.abs(tm.k[i]) < 0.006) continue; const a = i, sg = Math.sign(tm.k[i]); let apex = i; while (i < n && Math.abs(tm.k[i]) >= 0.006 && Math.sign(tm.k[i]) === sg) { if (Math.abs(tm.k[i]) > Math.abs(tm.k[apex])) apex = i; i++; } if (i - a > 5) bends.push([a, i, apex, sg]); }
  const kerbTex = canvasTexture(256, (c, s) => {
    c.fillStyle = '#d8d6d0'; c.fillRect(0, 0, s, s); c.fillStyle = '#ad2a2c'; c.fillRect(s * 0.1, 0, s * 0.8, s * 0.5);
    for (let k = 0; k < 900; k++) { c.fillStyle = `rgba(20,18,18,${Math.random() * 0.12})`; c.fillRect(Math.random() * s, Math.random() * s, 2, 4 + Math.random() * 26); }
    const gr = c.createLinearGradient(0, 0, s, 0); gr.addColorStop(0, 'rgba(15,15,16,0.5)'); gr.addColorStop(0.45, 'rgba(15,15,16,0.12)'); gr.addColorStop(1, 'rgba(15,15,16,0)'); c.fillStyle = gr; c.fillRect(0, 0, s, s); // rubber from the cars that ride it
  });
  const kerbMat = std({ map: kerbTex, roughness: 0.62 }), bandMat = std({ color: new THREE.Color(0.011, 0.19, 0.22), roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1 });
  const lineMat = std({ color: 0xc9c9c6, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const [side, name] of sides) {
    const on = new Float32Array(n), ro = tm.runoff[name];
    for (const [a, b] of tm.kerbs?.[name] ?? []) for (let i = a; i <= b; i++) on[i % n] = 1;
    for (const [a, b, apex, sg] of bends) { const [from, to] = sg === side ? [a - 5, b + 5] : [apex + 2, b + 9]; for (let i = from; i <= to; i++) on[(i + n) % n] = 1; }
    for (let i = 0; i < n; i++) { let bend = 0; for (let j = -18; j <= 18; j += 3) bend = Math.max(bend, Math.abs(tm.k[(i + j + n) % n])); if (bend < 0.0035) on[i] = 0; } // pale marks on a straight are not a kerb
    const wide = new Float32Array(n), band = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let t = 0; for (let j = -2; j <= 2; j++) t += on[(i + j + n) % n] / 5;
      const room = tm.open[name][i] ? 0 : Math.max(0, ro[i] - 0.25); wide[i] = Math.min(1.5, room) * t; band[i] = room < 1 ? 0 : Math.min(1.9, room) * (1 - t);
    }
    add(follow(tm, all, side, (i) => [[0, 0.004], [wide[i] * 0.45, 0.045 * Math.min(1, wide[i])], [wide[i], 0.05 * Math.min(1, wide[i])], [wide[i] + 0.02, -0.02]], [0, 0.45, 0.98, 1], 0.28), kerbMat);
    add(follow(tm, all, side, (i) => [[0, 0.006], [band[i], 0.006]], [0, 1]), bandMat);
    add(follow(tm, all, side, (i) => [[Math.max(0, band[i] - 0.14), 0.009], [band[i], 0.009]], [0, 1]), lineMat);
  }

  // ---- Barriers: boards on concrete blocks, with the debris fence behind ----
  const boardMat = std({ map: boardTexture(), roughness: 0.5 });
  const concrete = std({ color: 0x9b958a, roughness: 0.95, side: THREE.DoubleSide });
  // The barrier is cast blocks 4 m long (four to a picture, so stains don't repeat on every one): a dark joint, lifting slots, and dirt washed down from the top.
  const blockTex = canvasTexture(1024, (c, s) => {
    c.fillStyle = '#d6d2c9'; c.fillRect(0, 0, s, s);
    for (let k = 0; k < 9000; k++) { const v = Math.random() < 0.5 ? 60 : 250; c.fillStyle = `rgba(${v},${v - 6},${v - 14},${Math.random() * 0.09})`; const r = 1 + Math.random() * 7; c.fillRect(Math.random() * s, Math.random() * s, r * 2, r); }
    for (let k = 0; k < 4; k++) { c.fillStyle = `rgba(${k % 2 ? '255,250,240' : '50,44,36'},${0.05 + k * 0.03})`; c.fillRect(0, (k * s) / 4, s, s / 4); }
    for (let k = 0; k < 90; k++) { c.fillStyle = `rgba(62,52,40,${0.02 + Math.random() * 0.07})`; c.fillRect(s * 0.3, Math.random() * s, s * (0.1 + Math.random() * 0.6), 1 + Math.random() * 6); }
    const gr = c.createLinearGradient(s * 0.75, 0, s, 0); gr.addColorStop(0, 'rgba(70,56,40,0)'); gr.addColorStop(1, 'rgba(70,56,40,0.55)'); c.fillStyle = gr; c.fillRect(s * 0.75, 0, s * 0.25, s);
    c.fillStyle = 'rgba(22,20,18,0.9)'; for (let b = 0; b < 4; b++) { c.fillRect(0, (b * s) / 4, s, 3); for (const y of [0.27, 0.73]) c.fillRect(s * 0.86, (s / 4) * (b + y - 0.035), s * 0.14, (s / 4) * 0.07); }
  });
  const blockMat = std({ map: blockTex, color: 0xb4ada0, roughness: 0.95, side: THREE.DoubleSide });
  const fenceTex = canvasTexture(256, (c, s) => { c.clearRect(0, 0, s, s); c.strokeStyle = 'rgba(150,154,158,0.7)'; c.lineWidth = 2; const q = s / 8; for (let a = 0; a <= 8; a++) { c.beginPath(); c.moveTo(a * q, 0); c.lineTo(a * q, s); c.moveTo(0, a * q); c.lineTo(s, a * q); c.stroke(); } c.strokeStyle = 'rgba(165,168,172,0.95)'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, 2); c.lineTo(s, 2); c.stroke(); });
  const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, metalness: 0.3, roughness: 0.6 });
  const steel = std({ color: 0x85888c, metalness: 0.5, roughness: 0.55 }), posts = [], stretches = { left: [], right: [] };
  for (const [side, name] of sides) {
    const ro = tm.runoff[name], shut = (i) => tm.open[name][i] || tm.free[name][i], edge = (i) => ro[i];
    let first = 0; while (first < n && !shut(first)) first++;
    if (first === n) stretches[name].push(all);
    else { let run = []; for (let k = 1; k <= n; k++) { const i = (first + k) % n; if (shut(i)) { if (run.length > 4) stretches[name].push(run); run = []; } else run.push(i); } if (run.length > 4) stretches[name].push(run); }
    for (const st of stretches[name]) {
      add(boards(tm, st, side, edge), boardMat);
      add(follow(tm, st, side, (i) => [[ro[i], 1.08], [ro[i] + 0.45, 1.08], [ro[i] + 0.5, -0.15]], [0, 0.3, 1], 1 / 16), blockMat);
      if (quality === 'low') continue;
      add(follow(tm, st, side, (i) => [[ro[i] + 0.3, 1.08], [ro[i] + 0.3, 3.6], [ro[i] - 0.25, 4.3]], [0, 2.1, 2.8], 1), fenceMat).receiveShadow = false;
      for (let k = 0; k < st.length - 1; k += 2) posts.push([st[k], side]);
    }
  }
  if (posts.length) { // each post leans in towards the track at the top, as the mesh does
    const leg = box(0.09, 2.7, 0.12, 0, 2.35, 0.32), tip = new THREE.BoxGeometry(0.08, 0.95, 0.1); tip.rotateX(-0.66); tip.translate(0, 3.98, 0.04);
    const mesh = new THREE.InstancedMesh(mergeGeometries([leg, tip]), steel, posts.length);
    posts.forEach(([i, side], k) => { dummy.position.copy(tm.point(i, side * (tm.hw[i] + tm.runoff[side > 0 ? 'left' : 'right'][i]))); dummy.rotation.set(0, outward(i, side), 0); dummy.updateMatrix(); mesh.setMatrixAt(k, dummy.matrix); });
    group.add(mesh);
  }
  // Turn so that local +z points away from the track.
  function outward(i, side) { return Math.atan2(-tm.ty[i] * side, -tm.tx[i] * side); }

  // ---- Energy-absorbing blocks in front of the barrier where a car would go straight on ----
  {
    const spots = [];
    for (const [a, , apex, sg] of bends) {
      const side = -sg, name = side > 0 ? 'left' : 'right'; if (Math.abs(tm.k[apex]) < 0.018) continue;
      for (let i = a + 1; i <= apex + 12; i++) { const j = i % n; if (tm.runoff[name][j] > 9 && !tm.free[name][j] && !tm.open[name][j]) spots.push([j, side]); }
    }
    const geo2 = mergeGeometries([box(1.5, 1.2, 0.8, 0, 0.6, 0)]), mesh = new THREE.InstancedMesh(geo2, std({ color: 0xffffff, roughness: 0.6 }), spots.length * 4), col = new THREE.Color(); let q = 0;
    for (const [i, side] of spots) {
      // On the outside of a bend the barrier is longer than the road beside it: fill the arc.
      const name = side > 0 ? 'left' : 'right', j = (i + 1) % n, a = tm.point(i, side * (tm.hw[i] + tm.runoff[name][i] - 0.5)), b = tm.point(j, side * (tm.hw[j] + tm.runoff[name][j] - 0.5)), len = a.distanceTo(b), m = Math.min(4, Math.max(1, Math.round(len / 1.55)));
      for (let k = 0; k < m; k++) { dummy.position.lerpVectors(a, b, (k + 0.5) / m); dummy.rotation.set(0, Math.atan2(-(b.z - a.z), b.x - a.x), 0); dummy.updateMatrix(); mesh.setMatrixAt(q, dummy.matrix); mesh.setColorAt(q, col.set((i * 3 + k) % 8 < 4 ? 0xb9b9b4 : 0x9c1b1f)); q++; }
    }
    mesh.count = q; mesh.receiveShadow = true; group.add(mesh);
  }

  // ---- Floodlight masts: a tapered pole and a wide rack of lamps, every 55 m on alternate sides ----
  const poles = [], props = []; // props: what stands between a camera and the road, for the broadcast to see past
  for (let s = 0, k = 0; s < tm.length; s += 55, k++) {
    const i = tm.stationIndex(s), side = k % 2 ? 1 : -1, name = side > 0 ? 'left' : 'right', ro = tm.runoff[name][i];
    if (tm.free[name][i] || (ro < 3 && !tm.byPit[name][i])) continue;
    const at = tm.point(i, side * (tm.hw[i] + ro + 2.5));
    if (tm.lane.some((q) => Math.hypot(q.x - at.x, q.y + at.z) < q.right + 6)) continue; // not in the pit lane
    let clear = true; for (let j = 0; j < n && clear; j += 2) if (Math.hypot(tm.x[j] - at.x, tm.y[j] + at.z) < tm.hw[j] + 2) clear = false;
    if (clear) poles.push({ p: at, yaw: outward(i, side) });
  }
  const mast = new THREE.CylinderGeometry(0.16, 0.36, 25, 8); mast.translate(0, 12.5, 0);
  const rack = [mast, box(7.2, 0.12, 0.12, 0, 24.2, -0.2), box(7.2, 0.12, 0.12, 0, 25.4, -0.2), box(0.1, 1.4, 0.1, -3.5, 24.8, -0.2), box(0.1, 1.4, 0.1, 3.5, 24.8, -0.2), box(1.2, 1.3, 0.7, 0, 0.65, 0.2)], lamps = [];
  for (const y of [24.2, 25.4]) for (let k = 0; k < 8; k++) { const h = new THREE.BoxGeometry(0.62, 0.5, 0.22); h.rotateX(-0.75); h.translate(-3.15 + k * 0.9, y, -0.5); lamps.push(h); }
  const headMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, emissive: 0xfff3dc, emissiveIntensity: 0 });
  const strip2 = (geos) => geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const poleMesh = new THREE.InstancedMesh(mergeGeometries(strip2(rack)), steel, poles.length), headMesh = new THREE.InstancedMesh(mergeGeometries(strip2(lamps)), headMat, poles.length);
  poles.forEach(({ p, yaw }, k) => { dummy.position.copy(p); dummy.rotation.set(0, yaw, 0); dummy.updateMatrix(); poleMesh.setMatrixAt(k, dummy.matrix); headMesh.setMatrixAt(k, dummy.matrix); });
  group.add(poleMesh, headMesh); poles.forEach(({ p }, k) => props.push({ x: p.x, z: p.z, r: 0.5, top: p.y + 26, meshes: [poleMesh, headMesh], k }));

  // ---- Gantries over the road ----
  const truss = std({ color: 0x2b2d30, metalness: 0.5, roughness: 0.5 });
  const gantry = (s, bg, fg, text) => {
    const i = tm.stationIndex(s), reach = (name) => tm.hw[i] + Math.min(tm.runoff[name][i], 9) + 1, L = reach('left'), R = reach('right'), w = L + R, parts = [];
    for (const x of [-w / 2, w / 2]) for (const z of [-0.6, 0.6]) parts.push(box(0.22, 8.6, 0.22, x, 4.3, z));
    for (const y of [6.3, 8.5]) for (const z of [-0.6, 0.6]) parts.push(box(w, 0.16, 0.16, 0, y, z));
    for (let k = 0; k <= w / 2.2; k++) { const b = box(0.08, 2.3, 0.08, 0, 0, 0); b.rotateZ(k % 2 ? 0.6 : -0.6); b.translate(-w / 2 + k * 2.2, 7.4, 0.6); parts.push(b, b.clone().translate(0, 0, -1.2)); }
    const g = new THREE.Group(), frame = new THREE.Mesh(mergeGeometries(parts), truss); frame.castShadow = true; g.add(frame);
    const tex = letterTexture(2048, 200, (c, a, b) => { c.fillStyle = bg; c.fillRect(0, 0, a, b); c.fillStyle = fg; c.font = `800 ${b * 0.6}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; const m = Math.max(1, Math.floor(a / (c.measureText(text).width + 220))); for (let k = 0; k < m; k++) c.fillText(text, (a * (k + 0.5)) / m, b * 0.54); });
    const face = std({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 });
    for (const z of [-0.75, 0.75]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.4, 2.3), face); b.position.set(0, 7.4, z); if (z < 0) b.rotation.y = Math.PI; g.add(b); }
    g.position.copy(tm.point(i, (L - R) / 2)); g.rotation.y = Math.atan2(tm.tx[i], -tm.ty[i]) + Math.PI; group.add(g);
  };
  const line = meta.track.sLine;
  gantry(line + 6, '#0c0c0e', '#d9b46a', 'ETIHAD AIRWAYS ABU DHABI GRAND PRIX'); gantry(1130, '#f6d500', '#101010', 'PIRELLI'); gantry(2020, '#0b1636', '#ffffff', 'crypto.com');
  gantry(3300, '#ffcc00', '#d40511', 'DHL'); gantry(3715, '#f3f3f1', '#13233f', 'YAS MARINA CIRCUIT'); gantry(4960, '#00573f', '#d4b461', 'ROLEX');

  // ---- Braking boards: 150, 100 and 50 metres before the heavy stops ----
  {
    const tex = letterTexture(768, 256, (c, w, h) => ['150', '100', '50'].forEach((t, k) => { c.fillStyle = '#f4f4f2'; c.fillRect(k * h, 0, h, h); c.strokeStyle = '#111'; c.lineWidth = 12; c.strokeRect(k * h + 6, 6, h - 12, h - 12); c.fillStyle = '#111'; c.font = `800 ${h * 0.5}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, (k + 0.5) * h, h * 0.54); }));
    const face = std({ map: tex, roughness: 0.6 });
    for (const [a, , apex, sg] of bends) {
      if (Math.abs(tm.k[apex]) < 0.02) continue; let straight = true; for (let j = 12; j < 60; j++) if (Math.abs(tm.k[(a - j + n) % n]) > 0.006) straight = false; if (!straight) continue;
      [150, 100, 50].forEach((m, k) => {
        const i = tm.stationIndex(tm.cum[a] - m + 10), side = -sg, ro = tm.runoff[side > 0 ? 'left' : 'right'][i], p = tm.point(i, side * (tm.hw[i] + Math.min(ro - 0.35, 5)), ro < 6 ? 1.95 : 1.0);
        const g = new THREE.PlaneGeometry(1.3, 1.3), uv = g.attributes.uv; for (let q = 0; q < 4; q++) uv.setX(q, (uv.getX(q) + k) / 3);
        const b = new THREE.Mesh(g, face); b.position.copy(p); b.rotation.y = Math.atan2(-tm.tx[i], tm.ty[i]); const back = new THREE.Mesh(box(1.3, 1.3, 0.06, 0, 0, -0.035), steel); b.add(back); if (ro >= 6) b.add(new THREE.Mesh(box(0.08, 1.0, 0.06, 0, -0.8, -0.04), steel)); group.add(b);
      });
    }
  }

  // ---- Marshal posts with their light panels ----
  const panels = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0x0cff4a, emissiveIntensity: 0.0, roughness: 0.4 });
  {
    const hut = mergeGeometries(strip2([box(2.4, 1.1, 1.6, 0, 1.6, 2.2), box(2.8, 0.12, 2.2, 0, 3.7, 2.2), box(0.1, 2.2, 0.1, -1.15, 2.6, 1.45), box(0.1, 2.2, 0.1, 1.15, 2.6, 1.45), box(0.1, 2.2, 0.1, -1.15, 2.6, 2.95), box(0.1, 2.2, 0.1, 1.15, 2.6, 2.95), box(2.4, 1.1, 1.6, 0, 0.5, 2.2)])), panel = mergeGeometries([box(1.1, 1.1, 0.12, 2.6, 2.1, -0.02)]), at = [];
    for (let s = 95, k = 0; s < tm.length; s += 190, k++) for (const side of k % 2 ? [1, -1] : [-1, 1]) { const i = tm.stationIndex(s), name = side > 0 ? 'left' : 'right'; if (tm.free[name][i] || tm.open[name][i] || tm.byPit[name][i] || tm.runoff[name][i] < 2.2) continue; at.push([i, side, tm.runoff[name][i]]); break; }
    const a = new THREE.InstancedMesh(hut, std({ color: 0xd2cfc6, roughness: 0.8 }), at.length), b = new THREE.InstancedMesh(panel, panels, at.length);
    at.forEach(([i, side, ro], k) => { dummy.position.copy(tm.point(i, side * (tm.hw[i] + ro))); dummy.rotation.set(0, outward(i, side), 0); dummy.updateMatrix(); a.setMatrixAt(k, dummy.matrix); b.setMatrixAt(k, dummy.matrix); const c = new THREE.Vector3(0.6, 0, 2.2).applyMatrix4(dummy.matrix); props.push({ x: c.x, z: c.z, r: 2, top: c.y + 4, meshes: [a, b], k }); });
    a.receiveShadow = true; group.add(a, b);
  }

  // ---- Big screens showing the order ----
  const screenMat = new THREE.MeshBasicMaterial({ map: letterTexture(1024, 576, (c, w, h) => {
    const bg = c.createLinearGradient(0, 0, w, h); bg.addColorStop(0, '#16062e'); bg.addColorStop(1, '#4a0d5c'); c.fillStyle = bg; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e10600'; c.fillRect(0, 0, w, 74); c.fillStyle = '#fff'; c.font = `800 44px ${FONT}`; c.textBaseline = 'middle'; c.fillText('ABU DHABI GRAND PRIX', 34, 40);
    meta.drivers.slice(0, 10).forEach((d, k) => { const x = k < 5 ? 34 : 534, y = 128 + (k % 5) * 90; c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(x, y - 34, 456, 72); c.fillStyle = d.color || '#888'; c.fillRect(x, y - 34, 12, 72); c.fillStyle = '#fff'; c.font = `800 46px ${FONT}`; c.fillText(`${k + 1}  ${d.code}`, x + 34, y + 4); });
  }) });
  const screens = [];
  for (const [s, side, out] of [[1180, 1, 16], [1640, 1, 18], [2480, -1, 14], [3480, 1, 22], [4180, -1, 12], [150, -1, 9]]) {
    const i = tm.stationIndex(s), name = side > 0 ? 'left' : 'right', p = tm.point(i, side * (tm.hw[i] + tm.runoff[name][i] + out)); let clear = true;
    for (let j = 0; j < n && clear; j += 2) if (Math.hypot(tm.x[j] - p.x, tm.y[j] + p.z) < tm.hw[j] + 9) clear = false;
    for (const q of tm.lane) if (Math.hypot(q.x - p.x, q.y + p.z) < 14) clear = false;
    if (!clear) continue;
    const g = new THREE.Group(), legs = new THREE.Mesh(mergeGeometries([box(0.4, 5, 0.4, -4, 2.5, 0), box(0.4, 5, 0.4, 4, 2.5, 0), box(11.4, 6.7, 0.7, 0, 8, 0), box(5, 0.6, 2.6, -3, 0.3, 0), box(5, 0.6, 2.6, 3, 0.3, 0)]), truss), face = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 6.08), screenMat);
    face.position.set(0, 8, 0.36); g.add(legs, face); g.position.copy(p); g.rotation.y = outward(i, side) + Math.PI + side * 0.35; legs.castShadow = true; group.add(g); screens.push(p);
  }

  // ---- Lettering and patterns painted on the run-off ----
  const white = 'rgba(238,240,238,0.96)', dark = 'rgba(24,27,30,0.94)';
  const yas = letterTexture(1024, 1024, (c, w) => {
    c.fillStyle = white; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `italic 900 520px Segoe Script, Brush Script MT, ${FONT}`; c.fillText('yas', w / 2, 610, 900);
    c.font = `800 118px Segoe UI, ${FONT}`; c.fillText('جزيرة ياس', w / 2, 165); c.font = `800 104px ${FONT}`; c.fillText('YAS ISLAND', w / 2, 300);
  });
  const deco = [decal(tm, 38, 1036, 36, 36, Math.PI, yas)]; // it reads from the stand at the end of the run-off
  const stars = letterTexture(512, 1024, (c, w, h) => starGrid(c, w, h, 84, dark));
  deco.push(decal(tm, 12, 1018, 11, 26, 0.34, stars, 0.9), decal(tm, 64, 1018, 11, 26, -0.34, stars, 0.9));
  // The same grilles on the run-off opposite the south grandstand, where the satellite photo shows them.
  const wide = letterTexture(1024, 1024, (c, w, h) => starGrid(c, w, h, 102.4, dark));
  deco.push(decal(tm, 411, -573, 20, 20, -0.75, wide, 0.9), decal(tm, 433, -732, 30, 30, -0.2, wide, 0.9));
  const place = (s, side, out, w, h, map, turn = 0) => { const i = tm.stationIndex(s), d = side * (tm.hw[i] + out); deco.push(decal(tm, tm.x[i] - tm.ty[i] * d, tm.y[i] + tm.tx[i] * d, w, h, Math.atan2(tm.ty[i], tm.tx[i]) + turn, map)); };
  place(392, -1, 13, 26, 9, letterTexture(1024, 356, (c, w, h) => { c.fillStyle = dark; c.beginPath(); c.ellipse(w / 2, h / 2, w * 0.49, h * 0.48, 0, 0, 7); c.fill(); c.fillStyle = white; c.font = `800 170px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('ETIHAD', w / 2, h * 0.53); }));
  for (const m of deco) { materials.push(m.material); group.add(m); }

  // ---- Tyre marks: locked wheels into the corners, and the arcs of cars that ran wide ----
  {
    const pos = [], col = [], idx = []; let seed = 1; const rnd = () => hash(seed++), rl = meta.track.racingLine;
    const trail = (i0, len, off, w, a) => { for (const g of [-0.8, 0.8]) { const b0 = pos.length / 3; for (let k = 0; k <= len; k++) { const i = (i0 + k) % n, f = k / len, d = off(i, f) + g, al = a * Math.min(1, f * 6, (1 - f) * 4); for (const e of [-w / 2, w / 2]) { const p = tm.point(i, d + e, 0.012); pos.push(p.x, p.y, p.z); col.push(1, 1, 1, al); } if (k) { const q = b0 + (k - 1) * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); } } } };
    for (const [a, , apex, sg] of bends) {
      if (Math.abs(tm.k[apex]) < 0.012) continue;
      for (let k = 0; k < 9; k++) { const len = 14 + Math.floor(rnd() * 22), o = (rnd() - 0.5) * 3.4; trail((a - 34 + Math.floor(rnd() * 26) + n) % n, len, (i) => Math.max(-tm.hw[i] + 1.2, Math.min(tm.hw[i] - 1.2, rl[i] + o)), 0.28, 0.07 + rnd() * 0.17); }
      const name = sg > 0 ? 'right' : 'left';
      for (let k = 0; k < 6; k++) { const i0 = (apex - 6 + Math.floor(rnd() * 14)) % n, len = 16 + Math.floor(rnd() * 14), room = Math.min(...Array.from({ length: len }, (_, q) => tm.runoff[name][(i0 + q) % n])); if (room < 5) continue; const wide = Math.min(room - 2, 2 + rnd() * 9); trail(i0, len, (i, f) => -sg * (tm.hw[i] - 1.4 + wide * Math.sin(f * Math.PI)), 0.28, 0.07 + rnd() * 0.14); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); g.setIndex(idx); g.computeVertexNormals();
    const marks = add(g, std({ color: 0x060606, vertexColors: true, transparent: true, depthWrite: false, roughness: 0.75, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -2 })); marks.renderOrder = 2;
  }
  return { group, poles: poles.map((x) => x.p), floodHeads: headMat, materials, stretches, screens, props, fenceMat };
}

// The starting grid: a white bracket ahead of each slot, where the cars line up.
export function gridBoxes(tm, slots) {
  const pos = [], idx = [];
  const bar = (s0, s1, d0, d1) => { const b = pos.length / 3; for (const s of [s0, s1]) for (const d of [d0, d1]) { const i = tm.stationIndex(s), f = (((s % tm.length) + tm.length) % tm.length - tm.cum[i]) / tm.seg[i], a = tm.point(i, d, 0.014), c = tm.point((i + 1) % tm.n, d, 0.014); a.lerp(c, f); pos.push(a.x, a.y, a.z); } idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); };
  for (const { s, d } of slots) { const f = s + 3.1; bar(f, f + 0.15, d - 1.35, d + 1.35); bar(f - 1.4, f, d - 1.35, d - 1.22); bar(f - 1.4, f, d + 1.22, d + 1.35); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xcfcfcc, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -2 })); m.receiveShadow = true; return m;
}
