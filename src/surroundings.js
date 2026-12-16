// What stands on the island round the circuit: the street trees, the lamps along its roads, the yachts in the marina
// and the cars parked for the race. Where each one stands was read off the satellite photo by
// scripts/surroundings.py (public/data/surroundings.json).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { W, canvasTexture, applyFloodMask } from './world.js';

const CHUNK = 260, NEAR = 330; // trees and parked cars are drawn in blocks; the simple ones take over beyond NEAR
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function painted(g, col) { const n = g.attributes.position.count, a = new Float32Array(n * 3), c = new THREE.Color(col); for (let k = 0; k < n; k++) c.toArray(a, k * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; }
const box = (w, h, d, x, y, z, col) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y + h / 2, z); return painted(g, col); };

// A street tree: a short trunk and a round crown of leafy cards, shaded as one soft ball.
function treeGeometry(cards, rnd) {
  const trunk = painted(new THREE.CylinderGeometry(0.1, 0.17, 2.4, 6), '#6d5a45'); trunk.translate(0, 1.2, 0); { const uv = trunk.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, 0.5, 0.5); }
  const crown = [], n = new THREE.Vector3(), p = new THREE.Vector3(), centre = new THREE.Vector3(0, 3.9, 0), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1);
  for (let k = 0; k < cards; k++) {
    const y = 1 - (2 * (k + 0.5)) / cards, a = k * 2.39996, r = Math.sqrt(1 - y * y), size = (cards > 10 ? 2.1 : 3.7) * (0.75 + rnd() * 0.5), g = new THREE.PlaneGeometry(size, size);
    n.set(Math.cos(a) * r, y, Math.sin(a) * r); q.setFromUnitVectors(z, n); g.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(z, rnd() * 6.28)); g.applyQuaternion(q);
    const out = 0.75 + rnd() * 0.65; g.translate(n.x * 1.15 * out, 3.9 + n.y * 0.95 * out + (rnd() - 0.5) * 0.5, n.z * 1.15 * out); const P = g.attributes.position, N = g.attributes.normal, c = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i).sub(centre); const v = 0.5 + 0.5 * THREE.MathUtils.clamp(0.5 + p.y / 3.4, 0, 1); c.set([v, v, v], i * 3); p.y += 0.6; p.normalize(); N.setXYZ(i, p.x, p.y, p.z); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); crown.push(g);
  }
  return mergeGeometries([trunk, ...crown]);
}
function leafTexture(rnd) {
  return canvasTexture(256, (c, s) => {
    c.clearRect(0, 0, s, s); c.fillStyle = '#5c6b3c'; c.fillRect(s / 2 - 3, s / 2 - 3, 6, 6);
    for (let k = 0; k < 620; k++) {
      const a = rnd() * 6.283, r = Math.sqrt(rnd()) * s * 0.46 * (0.78 + 0.22 * Math.sin(a * 5 + 1)), v = 0.55 + rnd() * 0.6; c.save(); c.translate(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r); c.rotate(rnd() * 6.283);
      c.fillStyle = `rgb(${(92 * v) | 0},${(112 * v) | 0},${(58 * v) | 0})`; c.beginPath(); c.ellipse(0, 0, 8.5, 3.6, 0, 0, 6.283); c.fill(); c.restore();
    }
  });
}

// A parked car: bonnet, cabin with dark glass, wheels. +X forward. White where the car's own paint goes.
function parkedCar(full) {
  const body = new THREE.Shape(); [[-2.2, 0.28], [2.2, 0.28], [2.25, 0.62], [2.05, 0.82], [0.95, 0.96], [-1.95, 1.02], [-2.2, 0.9]].forEach(([x, y], k) => (k ? body.lineTo(x, y) : body.moveTo(x, y)));
  const cab = new THREE.Shape(); [[0.95, 0.94], [0.2, 1.46], [-1.35, 1.5], [-2, 1]].forEach(([x, y], k) => (k ? cab.lineTo(x, y) : cab.moveTo(x, y)));
  const solid = (shape, w, col) => { const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false }); g.translate(0, 0, -w / 2); return painted(g, col); };
  const parts = [solid(body, 1.82, '#ffffff'), solid(cab, 1.5, '#0b0d10'), box(1.5, 0.05, 1.42, -0.58, 1.47, 0, '#ffffff')];
  if (full) for (const x of [-1.35, 1.38]) for (const z of [-0.84, 0.84]) { const g = new THREE.CylinderGeometry(0.33, 0.33, 0.2, 10); g.rotateX(Math.PI / 2); g.translate(x, 0.33, z); parts.push(painted(g, '#101113')); }
  const flat = parts.map((g) => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }), g = mergeGeometries(flat); g.computeVertexNormals(); return g;
}

// A motor yacht one metre long, scaled to each berth: a flared hull and raked decks with bands of dark glass.
function yachtGeometry() {
  const pos = [], col = [], lit = [], white = new THREE.Color('#e9eaea'), navy = new THREE.Color('#1b2430'), c = new THREE.Color();
  const tri = (a, b, d, tone, l = 0) => { for (const p of [a, b, d]) { pos.push(...p); col.push(tone.r, tone.g, tone.b); lit.push(l); } }, quad = (a, b, d, e, tone, l) => { tri(a, b, d, tone, l); tri(a, d, e, tone, l); };
  // Hull sections from stern to bow: half beam at the water and at the deck, and the height of the deck.
  const S = [[-0.5, 0.4, 0.44, 0.085], [-0.2, 0.44, 0.5, 0.09], [0.1, 0.4, 0.49, 0.1], [0.3, 0.25, 0.38, 0.115], [0.42, 0.1, 0.2, 0.125], [0.5, 0, 0.01, 0.135]];
  for (let k = 0; k < S.length - 1; k++) for (const s of [1, -1]) {
    const [x0, w0, d0, h0] = S[k], [x1, w1, d1, h1] = S[k + 1], A = [x0, -0.03, s * w0], B = [x1, -0.03, s * w1], D = [x1, h1, s * d1], E = [x0, h0, s * d0];
    if (s > 0) quad(A, B, D, E, white); else quad(B, A, E, D, white);
    const up = (p, f) => [p[0], f, p[2] > 0 ? p[2] - 0 : p[2]]; quad(up(E, h0), up(D, h1), [x1, h1, 0], [x0, h0, 0], c.set('#b79a70')); // teak
    if (k > 0 && k < 3) { const y0 = h0 * 0.5, y1 = h0 * 0.72, z0 = s * (w0 + (d0 - w0) * 0.7 + 0.006), z1 = s * (w1 + (d1 - w1) * 0.7 + 0.006); quad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], navy, 0.55); }
  }
  quad([-0.5, -0.03, 0.4], [-0.5, -0.03, -0.4], [-0.5, 0.085, -0.44], [-0.5, 0.085, 0.44], white);
  // Decks: each a raked block with glass all round between its floor and its roof.
  const deck = (x0, x1, w, y, h, rake) => {
    const y0 = y, y1 = y + h * 0.28, y2 = y + h * 0.82, y3 = y + h, ring = (yy, g) => { const f = (yy - y) / h; return [[x0 + 0.02 * f, yy, w * g], [x1 - rake * f, yy, w * g * 0.86], [x1 - rake * f + 0.03 * g, yy, 0], [x1 - rake * f, yy, -w * g * 0.86], [x0 + 0.02 * f, yy, -w * g]]; };
    const R = [ring(y0, 1), ring(y1, 1), ring(y2, 0.96), ring(y3, 0.97)];
    for (let r = 0; r < 3; r++) for (let i = 0; i < 5; i++) { const j = (i + 1) % 5; quad(R[r][i], R[r][j], R[r + 1][j], R[r + 1][i], r === 1 ? navy : white, r === 1 ? 1 : 0); }
    const T = ring(y3, 1.1); T[0][0] -= 0.05; T[4][0] -= 0.05; for (let i = 1; i < 4; i++) tri(T[0], T[i], T[i + 1], white); // the roof runs out over the aft deck
  };
  deck(-0.32, 0.27, 0.37, 0.095, 0.085, 0.07); deck(-0.22, 0.14, 0.3, 0.18, 0.075, 0.07); deck(-0.13, 0.02, 0.2, 0.255, 0.035, 0.03);
  quad([-0.12, 0.29, 0.015], [-0.1, 0.29, 0.015], [-0.13, 0.36, 0.01], [-0.145, 0.36, 0.01], white);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('lit', new THREE.Float32BufferAttribute(lit, 1)); g.computeVertexNormals(); return g;
}

// Lamps seen from afar are points of light, never smaller on screen than the eye can hold still.
function lampPoints(list) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap((l) => [l.p.x, l.p.y, l.p.z]), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(list.flatMap((l) => l.c), 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(list.map((l) => l.s), 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uOn: { value: 0 }, uHigh: { value: 900 } },
    vertexShader: `attribute vec3 color; attribute float size; varying vec3 vC; uniform float uOn, uHigh;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; float px = size * projectionMatrix[1][1] * uHigh * 0.5 / max(-p.z, 0.1), seen = clamp(px, 3.0, 110.0); gl_PointSize = seen; vC = color * uOn * clamp(px * px / (seen * seen), 0.3, 1.0) * smoothstep(7000.0, 2500.0, -p.z); }`,
    fragmentShader: 'varying vec3 vC; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; gl_FragColor = vec4(vC * (exp(-r * r * 16.0) * 11.0 + 0.3 * pow(1.0 - r, 2.0)), 1.0); }',
  });
  const m = new THREE.Points(g, mat); m.renderOrder = 2; return m;
}

// data: surroundings.json. clear(x, y, margin): nothing of the circuit's own stands within `margin` metres of there.
export function buildSurroundings(data, { heightAt, flood, buildings, clear }) {
  const group = new THREE.Group(), rnd = seeded(20261206), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s3 = new THREE.Vector3(), tone = new THREE.Color(), chunks = [];
  const rows = (a, n) => Array.from({ length: a.length / n }, (_, k) => a.slice(k * n, k * n + n));
  const inBlocks = (list, near, far, material, shade) => {
    const cells = new Map(); for (const it of list) { const k = `${Math.floor(it.p.x / CHUNK)},${Math.floor(it.p.z / CHUNK)}`; (cells.get(k) || cells.set(k, []).get(k)).push(it); }
    for (const items of cells.values()) {
      const pair = [near, far].map((geo) => { const mesh = new THREE.InstancedMesh(geo, material, items.length); items.forEach((it, k) => { mesh.setMatrixAt(k, m.compose(it.p, q.setFromAxisAngle(up, it.a), s3.set(it.s, it.s * (it.tall || 1), it.s))); mesh.setColorAt(k, it.c); }); mesh.computeBoundingSphere(); mesh.receiveShadow = shade; group.add(mesh); return mesh; });
      items.forEach((it, k) => { it.in = pair; it.k = k; }); chunks.push({ pair, at: pair[0].boundingSphere });
    }
  };
  // Trees.
  const leaf = leafTexture(rnd), treeMat = applyFloodMask(new THREE.MeshStandardMaterial({ map: leaf, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9 }), flood, 0.1);
  const trees = rows(data.trees, 3).filter(([x, y]) => clear(x, y, 11)).map(([x, y, s]) => ({ p: W(x, y, heightAt(x, y) - 0.1), a: rnd() * 6.28, s: (0.62 + 0.5 * s) * (0.85 + rnd() * 0.3), tall: 0.85 + rnd() * 0.35, c: new THREE.Color().setHSL(0.19 + rnd() * 0.08, 0.2 + rnd() * 0.25, 0.72 + rnd() * 0.25) }));
  inBlocks(trees, treeGeometry(22, rnd), treeGeometry(7, rnd), treeMat, true);
  // Parked cars: mostly white and silver, as they are in the Gulf.
  const PAINT = ['#f0f0ee', '#f0f0ee', '#e6e7e8', '#b9bcbf', '#8d9195', '#3a3d42', '#17181b', '#17181b', '#6b1a1c', '#22365c', '#a39a88'];
  const carMat = applyFloodMask(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 }), flood, 0.14);
  inBlocks(rows(data.cars, 3).filter(([x, y]) => clear(x, y, 6)).map(([x, y, a]) => ({ p: W(x, y, heightAt(x, y)), a, s: 0.95 + rnd() * 0.15, c: new THREE.Color(PAINT[(rnd() * PAINT.length) | 0]) })), parkedCar(true), parkedCar(false), carMat, true);
  // Street lamps: a pole each, and their light on the ground (drawn into the floodlight map by floodLamps).
  const lamps = rows(data.lamps, 4).filter(([x, y]) => clear(x, y, 9)).map(([x, y, a, w]) => ({ x: x - Math.sin(a) * w, y: y + Math.cos(a) * w, a }));
  const pole = mergeGeometries([box(0.16, 9, 0.16, 0, 0, 0, '#8d9194'), box(0.1, 0.1, 2, 0, 8.9, 0.9, '#8d9194'), box(0.3, 0.1, 0.8, 0, 8.84, 1.9, '#8d9194')]), poles = new THREE.InstancedMesh(pole, applyFloodMask(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }), flood, 0.2), lamps.length), points = [];
  lamps.forEach((l, k) => { const z = heightAt(l.x, l.y), base = W(l.x, l.y, z); poles.setMatrixAt(k, m.compose(base, q.setFromAxisAngle(up, l.a), s3.set(1, 1, 1))); points.push({ p: W(l.x + Math.sin(l.a) * 1.9, l.y - Math.cos(l.a) * 1.9, z + 8.8), c: rnd() < 0.7 ? [1, 0.72, 0.42] : [1, 0.9, 0.76], s: 3.4 }); });
  poles.computeBoundingSphere(); group.add(poles);
  // The rest of the city beyond the photo: a lamp or two outside each building.
  for (const b of buildings) { const x = b.p[0], y = b.p[1]; if (!clear(x, y, 60)) continue; for (let k = 0; k < (b.h > 20 ? 3 : 1); k++) { const px = x + (rnd() - 0.5) * 50, py = y + (rnd() - 0.5) * 50; if (clear(px, py, 25)) points.push({ p: W(px, py, heightAt(px, py) + 5 + rnd() * 4), c: rnd() < 0.75 ? [1, 0.68, 0.36] : [0.9, 0.95, 1], s: 1.6 + rnd() }); } }
  // Yachts, riding at their berths, lit up for race week.
  const boats = rows(data.boats, 5), hull = yachtGeometry(), boatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05, side: THREE.DoubleSide }), boatOn = { value: 0 };
  boatMat.onBeforeCompile = (sh) => {
    sh.uniforms.uBoatOn = boatOn; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float lit; varying float vLit; varying vec3 vBoat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = lit; vBoat = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBoatOn; varying float vLit; varying vec3 vBoat;')
      .replace('#include <emissivemap_fragment>', `{ float bay = floor(vBoat.x * 34.0), on = step(0.25, fract(sin(bay * 12.9898 + floor(vBoat.y * 12.0) * 78.233) * 43758.5453)), bar = step(0.12, fract(vBoat.x * 34.0));
        totalEmissiveRadiance += uBoatOn * (vLit * on * bar * vec3(1.0, 0.74, 0.46) * 0.85 + (1.0 - step(0.01, vLit)) * vec3(0.95, 0.85, 0.7) * 0.10 * smoothstep(-0.03, 0.2, vBoat.y)); }`);
  };
  boatMat.customProgramCacheKey = () => 'yacht'; applyFloodMask(boatMat, flood, 0.3);
  const fleet = new THREE.InstancedMesh(hull, boatMat, boats.length), jetty = new THREE.InstancedMesh(box(1, 0.35, 1, 0, 0, 0, '#b9b3a6'), applyFloodMask(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), flood, 0.2), boats.length);
  boats.forEach(([x, y, a, l, w], k) => {
    const L = l * 1.25, B = Math.min(w * 1.2, L * 0.3), z = heightAt(x, y); fleet.setMatrixAt(k, m.compose(W(x, y, z + 0.05), q.setFromAxisAngle(up, a), s3.set(L, L * 1.05, B))); fleet.setColorAt(k, tone.set(k % 9 === 4 ? '#5a6674' : '#ffffff'));
    const o = B / 2 + 1.1; jetty.setMatrixAt(k, m.compose(W(x - Math.sin(a) * o, y + Math.cos(a) * o, z + 0.1), q, s3.set(L, 1, 1.5))); points.push({ p: W(x, y, z + L * 0.38 + 0.3), c: [1, 0.95, 0.85], s: 1.2 });
  });
  fleet.computeBoundingSphere(); jetty.computeBoundingSphere(); fleet.castShadow = true; group.add(fleet, jetty);
  const lights = lampPoints(points); group.add(lights);
  // The broadcaster has its sight lines cut back: take out the trees that stand across a camera's view of the track.
  function clearTrees(cams, targets, canSee) {
    const G = 12, cells = new Map(), gone = new THREE.Matrix4().makeScale(0, 0, 0); let cut = 0;
    for (const t of trees) { const k = `${Math.floor(t.p.x / G)},${Math.floor(t.p.z / G)}`; (cells.get(k) || cells.set(k, []).get(k)).push(t); }
    for (const c of cams) for (const q of targets) {
      const d = Math.hypot(q.x - c.x, q.z - c.z); if (d < 15 || d > 280 || !canSee(c, q)) continue;
      for (let m = 2; m < d - 4; m += 5) {
        const f = m / d, x = c.x + (q.x - c.x) * f, z = c.z + (q.z - c.z) * f, y = c.y + (q.y - 1 - c.y) * f, i = Math.floor(x / G), j = Math.floor(z / G);
        for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const t of cells.get(`${a},${b}`) || []) if (!t.cut && Math.hypot(t.p.x - x, t.p.z - z) < 3.5 + 6 * f && y < t.p.y + 6.5 * t.s * t.tall) { t.cut = true; cut++; for (const mesh of t.in) { mesh.setMatrixAt(t.k, gone); mesh.instanceMatrix.needsUpdate = true; } }
      }
    }
    return cut;
  }
  return {
    group, lamps, trees, clearTrees, points: points.length,
    update(camera, night, height) {
      for (const { pair, at } of chunks) { const d = camera.position.distanceTo(at.center) - at.radius * 0.5; pair[0].visible = d < NEAR; pair[1].visible = !pair[0].visible && d < 2600; }
      lights.material.uniforms.uOn.value = THREE.MathUtils.smoothstep(night, 0.05, 0.6); lights.material.uniforms.uHigh.value = height; lights.visible = night > 0.05; boatOn.value = 0.15 + 0.85 * night;
    },
  };
}

// The pools of light under the street lamps and over the car parks, added to the green channel of the floodlight map.
export function floodLamps(flood, lamps, cars) {
  const tex = flood.uFloodMask.value, c = tex.image, g = c.getContext('2d'), { x: x0, y: z0, z: size } = flood.uFloodBox.value, k = c.width / size; g.globalCompositeOperation = 'lighter';
  const blob = (x, y, r, a) => { const X = (x - x0) * k, Y = (-y - z0) * k, R = r * k, gr = g.createRadialGradient(X, Y, 0, X, Y, R); gr.addColorStop(0, `rgba(0,255,0,${a})`); gr.addColorStop(0.4, `rgba(0,255,0,${a * 0.42})`); gr.addColorStop(1, 'rgba(0,255,0,0)'); g.fillStyle = gr; g.fillRect(X - R, Y - R, 2 * R, 2 * R); };
  for (const l of lamps) blob(l.x + Math.sin(l.a) * 1.9, l.y - Math.cos(l.a) * 1.9, 30, 0.95);
  for (let i = 0; i < cars.length; i += 3 * 18) blob(cars[i], cars[i + 1], 26, 0.4);
  tex.needsUpdate = true;
}
