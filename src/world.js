// Builds the circuit from the centre line in race.json: asphalt, lines, kerbs, run-off, walls, fences,
// pit lane, floodlights and ground. Data coords (x, y ground, z up) map to three.js as (x, z, -y).
import * as THREE from 'three';
import { buildTrackside, runoffMaterial } from './trackside.js';

export const W = (x, y, z = 0) => new THREE.Vector3(x, z, -y);

export function canvasTexture(size, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// A strip that follows the centre line between two lateral offsets, at a height offset.
export function strip(tm, stations, left, right, opts = {}) {
  // Keep the winding facing up whichever way round the two offsets were given.
  if (left(stations[0]) < right(stations[0])) [left, right] = [right, left];
  const pos = [], uv = [], idx = [];
  const { lift = 0, vScale = 0.1 } = opts;
  let v = 0;
  stations.forEach((i, k) => {
    const nx = -tm.ty[i], ny = tm.tx[i], L = left(i), R = right(i);
    pos.push(tm.x[i] + nx * L, tm.zAt(i, L) + lift, -(tm.y[i] + ny * L), tm.x[i] + nx * R, tm.zAt(i, R) + lift, -(tm.y[i] + ny * R));
    if (k > 0) v += tm.seg[stations[k - 1]] * vScale;
    if (opts.ground) uv.push(pos.at(-6) / 3, -pos.at(-4) / 3, pos.at(-3) / 3, -pos.at(-1) / 3); // textured by place, so strips that overlap match
    else uv.push(0, v, 1, v);
    if (k > 0) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// The pit lane as drawn and driven: the recorded path moved sideways by the lane offset, with the tangent,
// height and the width either side (the right side widens where the cars stop in front of the garages).
export const LANE_HALF = 3.2, BOX_DEPTH = 3.6;
export function pitLanePoints(pl) {
  if (!pl?.offset) return [];
  const n = pl.x.length, span = pl.to - pl.from, ramp = (u) => { const a = (u - pl.boxZone[0]) / 25, b = (pl.boxZone[1] - u) / 25, k = Math.max(0, Math.min(1, a, b)); return k * k * (3 - 2 * k); };
  return pl.x.map((_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = pl.x[b] - pl.x[a], dy = pl.y[b] - pl.y[a], l = Math.hypot(dx, dy), tx = dx / l, ty = dy / l, o = pl.offset[i], u = (i / (n - 1)) * span;
    return { x: pl.x[i] - ty * o, y: pl.y[i] + tx * o, z: pl.z[i], tx, ty, u, left: LANE_HALF, right: LANE_HALF + BOX_DEPTH * ramp(u), box: ramp(u) };
  });
}
const insidePoly = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };

export class TrackModel {
  // `buildings` (footprints from world.json) is optional: with it, run-off also stops short of buildings.
  constructor(meta, buildings = null) {
    const { x, y, z, halfWidth, bank, paved, kerbs } = meta.track;
    this.n = x.length; this.x = x; this.y = y; this.z = z; this.hw = halfWidth; this.bank = bank; this.paved = paved; this.kerbs = kerbs;
    this.tx = new Float64Array(this.n); this.ty = new Float64Array(this.n); this.seg = new Float64Array(this.n); this.cum = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n, dx = x[j] - x[i], dy = y[j] - y[i], l = Math.hypot(dx, dy);
      this.tx[i] = dx / l; this.ty[i] = dy / l; this.seg[i] = l; this.cum[i + 1] = this.cum[i] + l;
    }
    this.length = this.cum[this.n];
    this.k = new Float64Array(this.n); // signed curvature (1/m), positive = left
    const span = 8;
    for (let i = 0; i < this.n; i++) {
      const a = (i - span + this.n) % this.n, b = (i + span) % this.n;
      let dh = Math.atan2(this.ty[b], this.tx[b]) - Math.atan2(this.ty[a], this.tx[a]);
      while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      this.k[i] = dh / ((2 * span * this.length) / this.n);
    }
    this.lane = pitLanePoints(meta.pitLane);
    // Where the pit lane leaves and rejoins there is no barrier on that side (`open`); `byPit` marks the
    // stretches where the barrier is the wall between the track and the pit lane.
    this.open = { left: new Uint8Array(this.n), right: new Uint8Array(this.n) }; this.byPit = { left: new Uint8Array(this.n), right: new Uint8Array(this.n) };
    // `free` marks where the paving runs on into another part of the circuit, so nothing stands at its edge.
    this.free = { left: new Uint8Array(this.n), right: new Uint8Array(this.n) };
    this.runoff = { left: this.fit(this.clearance(1, 'left'), 1, 'left', buildings), right: this.fit(this.clearance(-1, 'right'), -1, 'right', buildings) };
  }
  // Cuts the run-off back where the pit lane or a building stands in the way.
  fit(ro, side, name, buildings) {
    const n = this.n, lim = new Float64Array(n).fill(Infinity), near = buildings?.filter((b) => b.b < 4).map((b) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let k = 0; k < b.p.length; k += 2) { x0 = Math.min(x0, b.p[k]); x1 = Math.max(x1, b.p[k]); y0 = Math.min(y0, b.p[k + 1]); y1 = Math.max(y1, b.p[k + 1]); } return { p: b.p, x0, x1, y0, y1 }; }) ?? [];
    for (let i = 0; i < n; i++) {
      const nx = -this.ty[i] * side, ny = this.tx[i] * side;
      for (const q of this.lane) {
        const dx = q.x - this.x[i], dy = q.y - this.y[i], along = dx * this.tx[i] + dy * this.ty[i]; if (along > 2.5 || along < -2.5) continue;
        const lat = dx * nx + dy * ny; if (lat < 0.5 || lat > 45) continue;
        const deep = this.z[i] - q.z; if (deep > 2.5 && lat < this.hw[i] + 4) continue; // the tunnel passes underneath here
        const gap = lat - (dx * q.ty - dy * q.tx > 0 ? q.left : q.right) - this.hw[i]; // from the edge of the track to the edge of the lane
        lim[i] = Math.min(lim[i], deep > 1 ? Math.max(gap, 1.4) : gap); // the lane in its cutting always has a wall above it
      }
      if (lim[i] < Infinity) { this.free[name][i] = 0; this.byPit[name][i] = 1; if (lim[i] < 1.3) this.open[name][i] = 1; }
      for (const b of near) {
        if (this.x[i] < b.x0 - 22 || this.x[i] > b.x1 + 22 || this.y[i] < b.y0 - 22 || this.y[i] > b.y1 + 22) continue;
        for (let d = this.hw[i] + 1; d <= this.hw[i] + ro[i] + 1.5; d += 0.5) if (insidePoly(b.p, this.x[i] + nx * d, this.y[i] + ny * d)) { ro[i] = Math.max(1.5, d - this.hw[i] - 1.5); this.free[name][i] = 0; break; }
      }
    }
    // Towards an opening the barrier closes in on the track, so it meets the pit lane's own wall.
    const toOpen = new Float64Array(n).fill(1e9);
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < 2 * n; k++) { const i = pass ? (2 * n - 1 - k) % n : k % n, j = pass ? (i + 1) % n : (i - 1 + n) % n; toOpen[i] = this.open[name][i] ? 0 : Math.min(toOpen[i], toOpen[j] + this.seg[i]); }
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) { let m = Infinity; for (let j = -2; j <= 2; j++) m = Math.min(m, ro[(i + j + n) % n]); out[i] = this.open[name][i] ? 0 : Math.min(m, lim[i] - 0.6, 1 + toOpen[i] * 0.2); }
    // Round off the steps the windowed minimum leaves, without growing into anything.
    const even = out.slice();
    for (let i = 0; i < n; i++) { let a = 0, w = 0; for (let j = -5; j <= 5; j++) { const k = 6 - Math.abs(j); a += k * out[(i + j + n) % n]; w += k; } even[i] = out[i] < 2.5 ? out[i] : Math.min(a / w, out[i] + 0.6, lim[i] - 0.6); }
    return even;
  }
  stationIndex(s) { s = ((s % this.length) + this.length) % this.length; let lo = 0, hi = this.n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.cum[m] <= s) lo = m; else hi = m - 1; } return lo; }
  // Height of the surface beside the centre line: a banked road tilts, and the ground beyond its edge carries on level.
  zAt(i, d) { return this.bank ? this.z[i] - Math.max(-this.hw[i] - 2, Math.min(this.hw[i] + 2, d)) * this.bank[i] : this.z[i]; }
  point(i, d, lift = 0) { return W(this.x[i] - this.ty[i] * d, this.y[i] + this.tx[i] * d, this.zAt(i, d) + lift); }

  // How far the paving runs on one side. The satellite photo says where the barrier stands (`paved`); it also has to
  // stop where the ground is nearer to some other part of the circuit, which is what happens inside a corner.
  clearance(side, name) {
    const n = this.n, out = new Float64Array(n), slack = 2;
    for (let i = 0; i < n; i++) {
      const nx = -this.ty[i] * side, ny = this.tx[i] * side; let far = this.hw[i] + (this.paved ? Math.max(2, this.paved[name][i]) : 13), cut = false;
      for (let j = 0; j < n; j += 2) {
        const dx = this.x[j] - this.x[i], dy = this.y[j] - this.y[i], out_ = dx * nx + dy * ny; if (out_ <= slack) continue;
        const d = (dx * dx + dy * dy - slack * slack) / (2 * (out_ - slack)); if (d < far) { far = d; cut = true; }
      }
      out[i] = Math.max(1.5, far - this.hw[i]); this.free[name][i] = cut ? 1 : 0;
    }
    return out;
  }
}

// Scanned CC0 surface sets from Poly Haven (public/tex): colour, normal and roughness maps.
const texLoader = new THREE.TextureLoader();
export function pbr(name, repeat, opts = {}) {
  const load = (suffix, srgb) => {
    const t = texLoader.load(`${import.meta.env.BASE_URL}tex/${name}_${suffix}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 16;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return new THREE.MeshStandardMaterial({ map: load('diff', true), normalMap: load('nor'), roughnessMap: load('rough'), ...opts });
}

// The scanned asphalt leans slightly across each tile, and a low sun turns that into ripples along the whole track.
// Only the grain is wanted: take away the tile's own broad lean, and let the grain settle with distance.
export const GRAIN_NORMAL = `
  vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
  mapN.xy -= textureLod(normalMap, vNormalMapUv, log2(float(textureSize(normalMap, 0).x)) - 4.0).xy * 2.0 - 1.0;
  mapN.xy *= normalScale * (1.0 - 0.75 * smoothstep(30.0, 200.0, length(vViewPosition)));
  normal = normalize(tbn * mapN);`;

// Track asphalt from the scanned set, made neutral grey at a set albedo. The scan is a near-black brown,
// and repeating it every 3 m shows up as stripes from a distance, so slow noise varies its brightness.
export function asphaltMaterial(albedo) {
  // Constant roughness: the scanned roughness map aliases into stripes at a distance under the lights.
  const mat = pbr('asphalt_track', [5, 1], { normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.9 });
  mat.roughnessMap = null;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAlbedo = { value: albedo };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_maps>', GRAIN_NORMAL)
      .replace('#include <common>', `#include <common>
        uniform float uAlbedo;
        float aHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float aNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(aHash(i), aHash(i + vec2(1, 0)), f.x), mix(aHash(i + vec2(0, 1)), aHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float grain = clamp(dot(diffuseColor.rgb, vec3(0.333)) / 0.014, 0.3, 2.5); // the scan averages ~0.014 linear
          vec2 m = vMapUv * vec2(0.6, 3.0); // metres-ish: 3 m per repeat along and across
          float macro = 0.8 + 0.25 * aNoise(m * 0.07) + 0.12 * aNoise(m * 0.31);
          diffuseColor.rgb = vec3(uAlbedo * mix(1.0, grain, 0.45) * macro);
        }`);
  };
  mat.customProgramCacheKey = () => 'asphalt';
  return mat;
}

export function buildWorld(meta, quality, geo, base) {
  const group = new THREE.Group();
  const tm = new TrackModel(meta, geo.buildings);
  const all = Array.from({ length: tm.n + 1 }, (_, i) => i % tm.n);

  // The texture covers about 3 m, so it repeats 5x across the 15 m track and every 3 m along it.
  const asphalt = asphaltMaterial(0.065);
  const road = new THREE.Mesh(strip(tm, all, (i) => tm.hw[i], (i) => -tm.hw[i], { vScale: 1 / 3 }), asphalt);
  road.receiveShadow = true; group.add(road);

  // Rubber laid down along the real racing line: a dark, slightly polished band about a car wide.
  const line = meta.track.racingLine;
  // Rubber laid on the racing line: darkest in the middle, fading to nothing at the sides (the alpha map reads the green channel).
  const rubberTex = canvasTexture(64, (c, s) => { const gr = c.createLinearGradient(0, 0, s, 0); for (const [k, v] of [[0, 0], [0.18, 30], [0.38, 190], [0.5, 255], [0.62, 190], [0.82, 30], [1, 0]]) gr.addColorStop(k, `rgb(${v},${v},${v})`); c.fillStyle = gr; c.fillRect(0, 0, s, s); });
  rubberTex.colorSpace = THREE.NoColorSpace;
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x050505, alphaMap: rubberTex, transparent: true, opacity: 0.42, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const rubber = new THREE.Mesh(strip(tm, all, (i) => line[i] + 2.4, (i) => line[i] - 2.4, { lift: 0.005 }), rubberMat);
  rubber.receiveShadow = true; group.add(rubber);

  // Run-off out to the barriers: older asphalt with the circuit's paint on it, taken from the satellite photo.
  const runoffMat = runoffMaterial(geo, base, 0.12);
  for (const [side, ro] of [[1, tm.runoff.left], [-1, tm.runoff.right]]) {
    const m = new THREE.Mesh(strip(tm, all, (i) => side * tm.hw[i], (i) => side * (tm.hw[i] + ro[i] + 0.3), { lift: -0.01, ground: true }), runoffMat);
    m.receiveShadow = true; group.add(m);
  }

  const white = new THREE.MeshStandardMaterial({ color: 0xc4c4c4, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const side of [1, -1]) group.add(new THREE.Mesh(strip(tm, all, (i) => side * tm.hw[i], (i) => side * (tm.hw[i] - 0.2), { lift: 0.015 }), white));

  const trackside = buildTrackside(tm, meta, quality); group.add(trackside.group);

  // Chequered start/finish line.
  {
    const i = tm.stationIndex(meta.track.sLine);
    const chk = canvasTexture(64, (c) => { for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) { c.fillStyle = (a + b) % 2 ? '#111' : '#f5f5f5'; c.fillRect(a * 8, b * 8, 8, 8); } });
    chk.repeat.set(1, 6);
    group.add(new THREE.Mesh(strip(tm, [i, (i + 1) % tm.n], (k) => tm.hw[k], (k) => -tm.hw[k], { lift: 0.02, vScale: 0.5 }), new THREE.MeshStandardMaterial({ map: chk, polygonOffset: true, polygonOffsetFactor: -3 })));
  }


  const flood = makeFloodMask(tm, trackside.poles);
  // At night everything on the circuit falls off away from the lights the same way.
  applyFloodMask(asphalt, flood, 0.7);
  for (const mat of [runoffMat, rubberMat, white, ...trackside.materials]) applyFloodMask(mat, flood, 0.55);
  return { group, tm, floodHeads: trackside.floodHeads, flood, poles: trackside.poles, trackside };
}

// Floodlight falloff: at night only the circuit is lit. A mask texture (bright near the track and in
// pools under each pole, dark further out; street lamps in green, see surroundings.js) scales the final lighting of materials it is applied to.
export function makeFloodMask(tm, poles) {
  const pad = 450, xs = [], zs = [];
  for (let i = 0; i < tm.n; i += 4) { xs.push(tm.x[i]); zs.push(-tm.y[i]); }
  const minX = Math.min(...xs) - pad, minZ = Math.min(...zs) - pad, size = Math.max(Math.max(...xs) - minX, Math.max(...zs) - minZ) + pad;
  const S = 2048, k = S / size, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  const blob = (x, z, r, a) => { const gr = g.createRadialGradient((x - minX) * k, (z - minZ) * k, 0, (x - minX) * k, (z - minZ) * k, r * k); gr.addColorStop(0, `rgba(255,0,0,${a})`); gr.addColorStop(1, 'rgba(255,0,0,0)'); g.fillStyle = gr; g.fillRect((x - minX - r) * k, (z - minZ - r) * k, 2 * r * k, 2 * r * k); };
  for (let i = 0; i < tm.n; i += 6) blob(tm.x[i], -tm.y[i], 42, 0.16);
  for (const p of poles) blob(p.x, p.z, 30, 0.22);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.NoColorSpace; tex.flipY = false; // canvas rows map to +z
  return { uFloodMask: { value: tex }, uFloodBox: { value: new THREE.Vector3(minX, minZ, size) }, uNight: { value: 0 } };
}
export function applyFloodMask(material, uniforms, floor = 0.04) {
  const prev = material.onBeforeCompile, before = Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey() : '';
  material.onBeforeCompile = (shader, r) => {
    prev?.(shader, r);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFloodXZ;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 floodW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          floodW = instanceMatrix * floodW;
        #endif
        vFloodXZ = (modelMatrix * floodW).xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFloodXZ; uniform sampler2D uFloodMask; uniform vec3 uFloodBox; uniform float uNight;')
      .replace('#include <opaque_fragment>', `vec2 floodMap = texture2D(uFloodMask, (vFloodXZ - uFloodBox.xy) / uFloodBox.z).rg; float floodLit = clamp(floodMap.r * 1.6, ${floor.toFixed(3)}, 1.0);
        outgoingLight *= mix(vec3(1.0), max(vec3(floodLit), floodMap.g * vec3(1.0, 0.74, 0.46) * 0.95), uNight); // green: the street lamps, warmer than the floodlights
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `flood${floor} ${before}`;
  return material;
}

// A flat roof seen from the helicopter: welded membrane strips, each a slightly different grey, with dirt washed
// along the joints. One picture covers `metres` square.
export function roofMaterial(color, repeat, opts = {}) {
  const map = canvasTexture(512, (c, s) => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    c.fillStyle = '#c4c4c2'; c.fillRect(0, 0, s, s);
    const n = 6, w = s / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) { const v = 176 + rnd() * 44; c.fillStyle = `rgb(${v},${v},${v - 3})`; c.fillRect(i * w, ((j * s) / 2 + i * 70) % s, w, s / 2); }
    for (let k = 0; k < 90; k++) { const x = rnd() * s, y = rnd() * s, r = 14 + rnd() * 60, g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(70,66,58,${0.05 + rnd() * 0.1})`); g.addColorStop(1, 'rgba(70,66,58,0)'); c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let i = 0; i < n; i++) { c.fillStyle = 'rgba(40,40,42,0.5)'; c.fillRect(i * w, 0, 2, s); c.fillStyle = 'rgba(255,255,255,0.25)'; c.fillRect(i * w + 2, 0, 1, s); c.fillStyle = 'rgba(40,40,42,0.35)'; c.fillRect(i * w, (i * 70) % s, w, 2); c.fillRect(i * w, (s / 2 + i * 70) % s, w, 2); }
  }, repeat);
  return new THREE.MeshStandardMaterial({ color, map, roughness: 0.85, metalness: 0, ...opts });
}
