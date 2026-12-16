// The ground. The circuit is not flat (the track climbs about 11 m from the main straight to turn 3), so the
// land is a height field that follows the track and the pit lane and settles to sea level away from them.
// It is coloured by the satellite photo, lit like everything else, and given what a photo taken from orbit
// cannot show close up: grain in the sand and asphalt, blades in the turf and moving water in the marina.
import * as THREE from 'three';
import { W } from './world.js';
import { satTransform, paintMap, PAINT_GLSL } from './trackside.js';

const CELL = 4, PAD = 420;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Heights on a grid: exactly the track's height on and beside the circuit, easing down to `base` beyond.
export function heightField(tm, base) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < tm.n; i++) { x0 = Math.min(x0, tm.x[i]); x1 = Math.max(x1, tm.x[i]); y0 = Math.min(y0, tm.y[i]); y1 = Math.max(y1, tm.y[i]); }
  x0 -= PAD; y0 -= PAD; x1 += PAD; y1 += PAD;
  const nx = Math.ceil((x1 - x0) / CELL) + 1, ny = Math.ceil((y1 - y0) / CELL) + 1, FAR = 1e9;
  const dist = new Float32Array(nx * ny).fill(FAR), zs = new Float32Array(nx * ny).fill(base), lock = new Uint8Array(nx * ny);
  const seed = (x, y, z) => { const i = Math.round((x - x0) / CELL), j = Math.round((y - y0) / CELL); if (i < 0 || j < 0 || i >= nx || j >= ny) return; const k = j * nx + i; zs[k] = lock[k] ? Math.max(zs[k], z) : z; dist[k] = 0; lock[k] = 1; };
  for (let i = 0; i < tm.n; i++) for (let o = -(tm.hw[i] + tm.runoff.right[i] + 3); o <= tm.hw[i] + tm.runoff.left[i] + 3; o += 2) seed(tm.x[i] - tm.ty[i] * o, tm.y[i] + tm.tx[i] * o, tm.zAt(i, o));
  // The pit lane too, except where it drops into its cutting: there the land stays up and the lane is dug in.
  const level = tm.lane.map((q) => { let bd = Infinity, bz = q.z; for (let i = 0; i < tm.n; i += 2) { const d = (tm.x[i] - q.x) ** 2 + (tm.y[i] - q.y) ** 2; if (d < bd) { bd = d; bz = tm.z[i]; } } return bz; });
  tm.lane.forEach((q, k) => { if (q.z > level[k] - 0.3) for (let o = -q.right - 2; o <= q.left + 2; o += 2) seed(q.x - q.ty * o, q.y + q.tx * o, q.z); });
  // Nearest circuit height and the distance to it, swept across the grid forwards then backwards.
  const relax = (k, n, step) => { if (dist[n] + step < dist[k]) { dist[k] = dist[n] + step; zs[k] = zs[n]; } };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i > 0) relax(k, k - 1, 1); if (j > 0) { relax(k, k - nx, 1); if (i > 0) relax(k, k - nx - 1, 1.414); if (i < nx - 1) relax(k, k - nx + 1, 1.414); } }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (i < nx - 1) relax(k, k + 1, 1); if (j < ny - 1) { relax(k, k + nx, 1); if (i < nx - 1) relax(k, k + nx + 1, 1.414); if (i > 0) relax(k, k + nx - 1, 1.414); } }
  let h = new Float32Array(nx * ny);
  for (let k = 0; k < h.length; k++) { const w = 1 - smooth(30, 240, dist[k] * CELL); h[k] = base + (zs[k] - base) * w; }
  // Soften the creases where two parts of the circuit at different heights meet, keeping the circuit itself fixed.
  let tmp = new Float32Array(nx * ny);
  for (let pass = 0; pass < 20; pass++) {
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const k = j * nx + i; tmp[k] = lock[k] ? h[k] : (h[k - 1] + h[k + 1] + h[k - nx] + h[k + nx] + h[k - nx - 1] + h[k - nx + 1] + h[k + nx - 1] + h[k + nx + 1] + h[k]) / 9; }
    for (let i = 0; i < nx; i++) { tmp[i] = h[i]; tmp[(ny - 1) * nx + i] = h[(ny - 1) * nx + i]; } for (let j = 0; j < ny; j++) { tmp[j * nx] = h[j * nx]; tmp[j * nx + nx - 1] = h[j * nx + nx - 1]; }
    [h, tmp] = [tmp, h];
  }
  // Height of the land at a point (data metres), a few centimetres under any road laid on it.
  const heightAt = (x, y) => {
    const fx = (x - x0) / CELL, fy = (y - y0) / CELL; if (fx < 0 || fy < 0 || fx >= nx - 1 || fy >= ny - 1) return base - 0.07;
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * nx + i;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + nx] * (1 - u) + h[k + nx + 1] * u) * v - 0.07;
  };
  return { x0, y0, x1: x0 + (nx - 1) * CELL, y1: y0 + (ny - 1) * CELL, nx, ny, h, heightAt, base };
}

// Where the photo shows water. Colour alone is not enough (the circuit's blue painted run-off and dark turf
// both pass for it), so water is what is dark or teal, has no texture, and comes in large connected pieces.
function waterMask(image, S = 1024) {
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0, S, S);
  const px = g.getImageData(0, 0, S, S), d = px.data, N = S * S, lum = new Float32Array(N);
  for (let k = 0; k < N; k++) lum[k] = 0.3 * d[k * 4] + 0.59 * d[k * 4 + 1] + 0.11 * d[k * 4 + 2];
  // Sums over a square window, from a running table of sums.
  const table = (src) => { const t = new Float64Array((S + 1) * (S + 1)); for (let y = 0; y < S; y++) { let row = 0; for (let x = 0; x < S; x++) { row += src[y * S + x]; t[(y + 1) * (S + 1) + x + 1] = t[y * (S + 1) + x + 1] + row; } } return t; };
  const box = (t, x, y, r) => { const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(S, x + r + 1), y1 = Math.min(S, y + r + 1); return [t[y1 * (S + 1) + x1] - t[y0 * (S + 1) + x1] - t[y1 * (S + 1) + x0] + t[y0 * (S + 1) + x0], (x1 - x0) * (y1 - y0)]; };
  const t1 = table(lum), t2 = table(lum.map((v) => v * v));
  let wet = new Uint8Array(N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const k = y * S + x, r = d[k * 4], gr = d[k * 4 + 1], b = d[k * 4 + 2], [s1, n] = box(t1, x, y, 3), [s2] = box(t2, x, y, 3), sd = Math.sqrt(Math.max(0, s2 / n - (s1 / n) ** 2));
    const deep = lum[k] < 46 && sd < 2.2 && ((r < gr * 0.62 && b > gr * 0.44) || lum[k] < 16), shallow = gr > r * 1.6 && b > r * 1.25 && b < gr * 1.02 && b > gr * 0.6 && sd < 6;
    wet[k] = deep || shallow ? 1 : 0;
  }
  // Shrink then grow (drops specks and thin shadows), grow then shrink (fills boats and jetties).
  const morph = (src, r, all) => { const t = table(src), out = new Uint8Array(N); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const [sum, n] = box(t, x, y, r); out[y * S + x] = all ? (sum === n ? 1 : 0) : sum > 0 ? 1 : 0; } return out; };
  wet = morph(morph(morph(morph(wet, 3, true), 3, false), 3, false), 3, true);
  // Keep only large bodies of water.
  const label = new Int32Array(N), stack = new Int32Array(N); let next = 0;
  for (let k0 = 0; k0 < N; k0++) {
    if (!wet[k0] || label[k0]) continue;
    let top = 0, size = 0; const id = ++next; stack[top++] = k0; label[k0] = id; const members = [];
    while (top) { const k = stack[--top]; size++; if (size < 700) members.push(k); const x = k % S; for (const n of [k - 1, k + 1, k - S, k + S]) { if (n < 0 || n >= N || (n === k - 1 && x === 0) || (n === k + 1 && x === S - 1) || !wet[n] || label[n]) continue; label[n] = id; stack[top++] = n; } }
    if (size < 600) for (const k of members) wet[k] = 0;
  }
  for (let k = 0; k < N; k++) { d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = wet[k] * 255; d[k * 4 + 3] = 255; }
  g.putImageData(px, 0, 0);
  const out = document.createElement('canvas'); out.width = out.height = S; const o = out.getContext('2d');
  o.filter = 'blur(1.5px)'; o.drawImage(c, 0, 0);
  const t = new THREE.CanvasTexture(out); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Everything paved (track, run-off, pit lane) and the pit lane's cutting, drawn into a mask the ground is
// cut away under: the roads are their own surfaces, and two surfaces at one height flicker.
function cutMask(tm, hf) {
  const S = 4096, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const kx = S / (hf.x1 - hf.x0), ky = S / (hf.y1 - hf.y0), X = (x) => (x - hf.x0) * kx, Y = (y) => (y - hf.y0) * ky;
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.fillStyle = '#fff';
  const quad = (a, b, c2, d) => { g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.lineTo(X(c2[0]), Y(c2[1])); g.lineTo(X(d[0]), Y(d[1])); g.closePath(); g.fill(); };
  const edge = (i, o) => [tm.x[i] - tm.ty[i] * o, tm.y[i] + tm.tx[i] * o];
  for (let i = 0; i < tm.n; i++) { const j = (i + 1) % tm.n, l = (k) => tm.hw[k] + Math.max(0, tm.runoff.left[k] - 0.5), r = (k) => -(tm.hw[k] + Math.max(0, tm.runoff.right[k] - 0.5)); quad(edge(i, l(i)), edge(j, l(j)), edge(j, r(j)), edge(i, r(i))); }
  const lane = tm.lane, side = (q, o) => [q.x - q.ty * o, q.y + q.tx * o];
  for (let k = 0; k < lane.length - 1; k++) { const a = lane[k], b = lane[k + 1]; quad(side(a, a.left + 0.55), side(b, b.left + 0.55), side(b, -b.right - 0.55), side(a, -a.right - 0.55)); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}

export function buildTerrain(tm, world, flood, base, applyFloodMask) {
  const hf = heightField(tm, Math.min(...tm.z) - 0.35), group = new THREE.Group();
  // The land near the circuit: one vertex every 8 m.
  const STEP = 2, mx = Math.floor((hf.nx - 1) / STEP) + 1, my = Math.floor((hf.ny - 1) / STEP) + 1, pos = new Float32Array(mx * my * 3), idx = new Uint32Array((mx - 1) * (my - 1) * 6);
  for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) { const x = hf.x0 + i * STEP * CELL, y = hf.y0 + j * STEP * CELL, k = (j * mx + i) * 3; pos[k] = x; pos[k + 1] = hf.h[j * STEP * hf.nx + i * STEP] - 0.07; pos[k + 2] = -y; }
  let q = 0; for (let j = 0; j < my - 1; j++) for (let i = 0; i < mx - 1; i++) { const a = j * mx + i, b = a + 1, c = a + mx, d = c + 1; idx[q++] = a; idx[q++] = b; idx[q++] = c; idx[q++] = b; idx[q++] = d; idx[q++] = c; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1)); geo.computeVertexNormals();
  // And the rest of the island and the sea, flat, out to the edge of the wide photo: a frame round the near ground.
  const fc = world.sat.far.corners, X0 = Math.min(...fc.map((c) => c[0])), X1 = Math.max(...fc.map((c) => c[0])), Y0 = Math.min(...fc.map((c) => c[1])), Y1 = Math.max(...fc.map((c) => c[1]));
  const ring = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [hf.x0, hf.y0], [hf.x1, hf.y0], [hf.x1, hf.y1], [hf.x0, hf.y1]].map(([x, y], k) => W(x, y, hf.base - (k < 4 ? 0.3 : 0.07)));
  const farGeo = new THREE.BufferGeometry();
  farGeo.setAttribute('position', new THREE.Float32BufferAttribute(ring.flatMap((v) => v.toArray()), 3));
  farGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ring.flatMap(() => [0, 1, 0]), 3));
  farGeo.setIndex([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);

  const loader = new THREE.TextureLoader(), blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
  const uniforms = {
    tNear: { value: null }, tFar: { value: null }, tWaterNear: { value: blank }, tWaterFar: { value: blank }, tCut: { value: cutMask(tm, hf) }, tGrain: { value: null },
    uNearM: { value: new THREE.Matrix3() }, uNearO: { value: new THREE.Vector2() }, uFarM: { value: new THREE.Matrix3() }, uFarO: { value: new THREE.Vector2() },
    uCutBox: { value: new THREE.Vector4(hf.x0, hf.y0, 1 / (hf.x1 - hf.x0), 1 / (hf.y1 - hf.y0)) }, uTime: { value: 0 }, uDark: { value: 0 }, uBase: { value: hf.base },
  };
  for (const [key, mask, sat] of [['tNear', 'tWaterNear', world.sat.near], ['tFar', 'tWaterFar', world.sat.far]]) {
    const { m, o } = satTransform(sat); uniforms[key === 'tNear' ? 'uNearM' : 'uFarM'].value.copy(m); uniforms[key === 'tNear' ? 'uNearO' : 'uFarO'].value.copy(o);
    const near = key === 'tNear', tex = loader.load(`${base}${sat.img}`, (t) => { if (!near) uniforms[mask].value = waterMask(t.image); });
    if (near) { const w = loader.load(`${base}geo/water-near.png`); w.anisotropy = 8; uniforms[mask].value = w; } // drawn up by scripts/surroundings.py
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16; uniforms[key].value = tex;
  }
  const grain = loader.load(`${base}tex/concrete_wall_008_nor.jpg`); grain.wrapS = grain.wrapT = THREE.RepeatWrapping; grain.anisotropy = 8; uniforms.tGrain.value = grain;

  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, paintMap(world, base));
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGround;
        uniform sampler2D tNear, tFar, tWaterNear, tWaterFar, tCut, tGrain;
        uniform mat3 uNearM, uFarM; uniform vec2 uNearO, uFarO; uniform vec4 uCutBox; uniform float uTime, uDark, uBase;
        ${PAINT_GLSL}
        float gWater, gRough, gQuay; vec3 gBump, gSat;
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }
        float gFbm(vec2 p) { return 0.5 * gNoise(p) + 0.3 * gNoise(p * 2.13 + 7.1) + 0.2 * gNoise(p * 4.37 + 3.3); }`)
      .replace('#include <map_fragment>', `
        vec2 cutUv = (vGround - uCutBox.xy) * uCutBox.zw;
        if (cutUv.x > 0.0 && cutUv.x < 1.0 && cutUv.y > 0.0 && cutUv.y < 1.0 && texture2D(tCut, cutUv).r > 0.5) discard;
        vec2 uvN = (uNearM * vec3(vGround - uNearO, 1.0)).xy, uvF = (uFarM * vec3(vGround - uFarO, 1.0)).xy;
        vec2 in2 = smoothstep(vec2(0.0), vec2(0.02), uvN) * smoothstep(vec2(0.0), vec2(0.02), 1.0 - uvN); float inNear = in2.x * in2.y;
        vec3 sat = mix(texture2D(tFar, uvF).rgb, texture2D(tNear, uvN).rgb, inNear);
        gWater = smoothstep(0.35, 0.65, mix(texture2D(tWaterFar, uvF).r, texture2D(tWaterNear, uvN).r, inNear));
        float shore = texture2D(tWaterNear, uvN).r * inNear; gQuay = smoothstep(0.06, 0.12, shore) * (1.0 - smoothstep(0.4, 0.5, shore));
        float viewD = length(vViewPosition), close = 1.0 - smoothstep(40.0, 320.0, viewD), tiny = 1.0 - smoothstep(14.0, 55.0, viewD), mid = 1.0 - smoothstep(300.0, 1500.0, viewD);
        // What the photo shows here: turf is greener than it is red, sand and paving are not.
        float lum = dot(sat, vec3(0.2126, 0.7152, 0.0722)), green = smoothstep(0.0, 0.035, sat.g - max(sat.r, sat.b) * 1.02), grey = 1.0 - smoothstep(0.04, 0.16, (max(sat.r, max(sat.g, sat.b)) - min(sat.r, min(sat.g, sat.b))) / max(lum, 0.02));
        // Photos from orbit are washed out by haze: pull the brightest roofs and sand back from white.
        // And a photo is lit already: as a surface colour it is about half as bright.
        sat = mix(vec3(lum), sat, 1.25) * (0.5 - 0.2 * smoothstep(0.3, 0.9, lum));
        // Close to the circuit you stand on this ground. There the photo's blur, its tree shadows and its parked cars
        // would show, so keep only its broad tone and build the surface itself: raked sand and gravel, or paving.
        float byTrack = smoothstep(0.03, 0.2, texture2D(uFloodMask, (vFloodXZ - uFloodBox.xy) / uFloodBox.z).r) * inNear * (1.0 - gWater);
        // Further out the photo is fine from the air, but from a stand or a trackside camera it is a smear of old shadows:
        // from low down the same treatment reaches the horizon, with grass and scrub where the photo is green.
        float low = (1.0 - smoothstep(45.0, 190.0, cameraPosition.y - uBase)) * (1.0 - gWater); byTrack = max(byTrack, low);
        { vec3 broad = mix(textureLod(tFar, uvF, 3.5).rgb, textureLod(tNear, uvN, 5.0).rgb, inNear); float bl = dot(broad, vec3(0.2126, 0.7152, 0.0722)), n1 = gFbm(vGround * 0.05), n2 = gFbm(vGround * 0.45);
          vec3 sand = mix(vec3(0.150, 0.126, 0.092), vec3(0.205, 0.176, 0.132), n1) * (0.78 + 0.44 * n2), stone = vec3(0.150, 0.146, 0.136) * (0.85 + 0.3 * n2);
          vec3 built = mix(sand, stone, smoothstep(0.3, 0.7, grey * smoothstep(0.1, 0.3, bl) + (n1 - 0.5) * 0.4)) * (0.8 + 0.5 * clamp(bl, 0.0, 0.8));
          float scrub = smoothstep(0.0, 0.03, broad.g - max(broad.r, broad.b) * 1.01) * smoothstep(0.25, 0.6, n1 * 0.6 + n2 * 0.5) * low;
          // The photo still says what each patch is made of, down to a road's width: tarmac, paving, sand or planting.
          vec3 ph = mix(textureLod(tFar, uvF, 1.0).rgb, textureLod(tNear, uvN, 1.6).rgb, inNear); float pl = dot(ph, vec3(0.2126, 0.7152, 0.0722)), hi = max(ph.r, max(ph.g, ph.b)), chroma = (hi - min(ph.r, min(ph.g, ph.b))) / max(hi, 0.02);
          float plant = smoothstep(0.0, 0.012, ph.g - max(ph.r, ph.b) * 1.03), dull = 1.0 - smoothstep(0.22, 0.5, chroma), dark = 1.0 - smoothstep(0.07, 0.2, pl);
          vec3 tar = vec3(0.052, 0.052, 0.054) * (0.85 + 0.3 * n2), slabs = vec3(0.215, 0.205, 0.185) * (0.6 + 0.55 * clamp(pl * 1.6, 0.0, 1.0)) * (0.92 + 0.16 * n2);
          vec3 real = mix(sand * (0.7 + 0.7 * clamp(pl * 1.5, 0.0, 1.0)), mix(slabs, tar, dark), dull); real = mix(real, mix(vec3(0.026, 0.044, 0.014), vec3(0.040, 0.066, 0.018), n1) * (0.6 + 0.8 * n2), plant);
          float away = 1.0 - smoothstep(0.25, 0.6, texture2D(uFloodMask, (vFloodXZ - uFloodBox.xy) / uFloodBox.z).r) * inNear * 0.5; scrub = mix(scrub, plant, away);
          built = mix(mix(built, vec3(0.050, 0.066, 0.026) * (0.7 + 0.6 * n2), scrub * 0.85), real, away); grey = mix(grey, dull * (1.0 - plant), away);
          sat = mix(sat, built, byTrack * 0.88); green = mix(green * (1.0 - byTrack), scrub, low); }
        // Grain the photo cannot resolve: clumps metres across, then grit, then blades of turf close up.
        float clump = gFbm(vGround * 0.11), grit = gFbm(vGround * 1.7), fine = 0.5 * gNoise(mat2(0.83, 0.56, -0.56, 0.83) * vGround * 7.3) + 0.5 * gNoise(mat2(0.36, -0.93, 0.93, 0.36) * vGround * 12.1), blades = gNoise(vec2(vGround.x * 23.0, vGround.y * 5.0) + clump * 4.0);
        // Paved ground is laid in slabs: joints every four metres, each slab a slightly different grey.
        vec2 slab = vGround / 4.0, joint = abs(fract(slab) - 0.5);
        float paved = grey * (1.0 - green) * smoothstep(0.12, 0.3, lum), seam = smoothstep(0.485, 0.497, max(joint.x, joint.y)), tone = gHash(floor(slab));
        vec3 land = sat * (0.8 + 0.4 * clump * mid) * mix(1.0, 0.62 + 0.76 * mix(grit * 0.55 + mix(0.5, fine, tiny) * 0.45, mix(grit, blades, tiny), green), close);
        land *= mix(1.0, (0.9 + 0.2 * tone) * (1.0 - 0.45 * seam), paved * close);
        land = mix(land, land * vec3(0.92, 1.06, 0.84), green * (clump - 0.4) * mid);
        // Beside the circuit the photo is too coarse to stand on: turquoise paint and turf are laid over it.
        { vec3 p = paintAt(vGround) * inNear; float by = smoothstep(0.02, 0.12, texture2D(uFloodMask, (vFloodXZ - uFloodBox.xy) / uFloodBox.z).r);
          land = mix(land, turf(vGround, close), p.g * mix(0.45, 0.85, close)); land = mix(land, tealPaint(vGround, 1.0), p.r * by * (1.0 - gWater)); }
        // Water: deep green-blue, darker in the middle of the channel, with moving ripples.
        vec2 wv = vGround * 0.22;
        float r1 = gNoise(wv + vec2(uTime * 0.21, uTime * 0.13)), r2 = gNoise(wv * 2.3 - vec2(uTime * 0.17, -uTime * 0.25)), r3 = gNoise(wv * 6.1 + vec2(-uTime * 0.4, uTime * 0.31));
        float e = 0.35;
        vec2 slope = vec2(gNoise(wv + vec2(e, 0.0) + vec2(uTime * 0.21, uTime * 0.13)) - r1, gNoise(wv + vec2(0.0, e) + vec2(uTime * 0.21, uTime * 0.13)) - r1) * 1.1
          + vec2(gNoise(wv * 6.1 + vec2(e, 0.0) + vec2(-uTime * 0.4, uTime * 0.31)) - r3, gNoise(wv * 6.1 + vec2(0.0, e) + vec2(-uTime * 0.4, uTime * 0.31)) - r3) * 0.5;
        vec3 sea = mix(vec3(0.004, 0.022, 0.03), sat * 0.55, 0.3) * (0.8 + 0.4 * r2);
        gSat = sat; land = mix(land, vec3(0.27, 0.255, 0.225) * (0.8 + 0.4 * grit), gQuay); sea *= 1.0 - 0.6 * smoothstep(0.45, 0.5, shore) * (1.0 - smoothstep(0.6, 0.9, shore));
        vec2 gr2 = vec2(vGround.x * 0.8 - vGround.y * 0.6, vGround.x * 0.6 + vGround.y * 0.8);
        vec3 grainN = (texture2D(tGrain, vGround * 0.23).xyz + texture2D(tGrain, gr2 * 0.071 + 0.37).xyz - 1.0) * mix(0.4, 1.0, gFbm(vGround * 0.21)) * 0.75;
        gBump = mix(vec3(grainN.xy * 0.55 * close * (1.0 - 0.5 * green), 0.0), vec3(slope * (0.55 + 0.45 * mid), 0.0), gWater);
        gRough = mix(mix(0.96, 0.86, grey), 0.07, gWater);
        diffuseColor.rgb = mix(land, sea, gWater);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      // Dry ground has almost no sheen, even towards a low sun.
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(0.2, 1.0, gWater); material.specularColorBlended = material.specularColor;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(gBump.x, 0.0, -gBump.y, 0.0)).xyz);`)
      // Away from the floodlights the island is not black: street lights and lit roofs give a faint glow.
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += gSat * gSat * uDark * 0.05 * (1.0 - gWater);
        if (gWater > 0.5 && uDark > 0.02) {
          // At night the water carries the lights on the far shore towards you in long broken streaks: follow the
          // mirrored sight line out over the water and pick up how brightly lit the land is under it.
          vec3 eye = normalize(vec3(vGround.x, uBase, -vGround.y) - cameraPosition); vec2 dir = normalize(vec2(eye.x, -eye.z) + 1e-5), across = vec2(-dir.y, dir.x);
          float wob = (gNoise(vec2(dot(vGround, across) * 0.35, dot(vGround, dir) * 0.9 - uTime * 0.5)) - 0.5) + 0.6 * (gNoise(vGround * 1.9 + uTime * 0.6) - 0.5), fres = 0.04 + 0.96 * pow(1.0 - clamp(-eye.y, 0.0, 1.0), 5.0);
          vec3 glow = vec3(0.0);
          for (int k = 0; k < 7; k++) {
            float far = 14.0 * pow(1.62, float(k)), high = far * max(-eye.y, 0.01); vec2 at = vGround + dir * far + across * wob * far * 0.12;
            vec2 lit = texture2D(uFloodMask, (vec2(at.x, -at.y) - uFloodBox.xy) / uFloodBox.z).rg; float dry = 1.0 - texture2D(tWaterNear, (uNearM * vec3(at - uNearO, 1.0)).xy).r;
            glow += (lit.r * lit.r * vec3(1.0, 0.95, 0.86) * 0.8 + lit.g * vec3(1.0, 0.66, 0.34) * 1.6 + 0.16 * vec3(1.0, 0.74, 0.48)) * dry * exp(-high / 14.0);
          }
          totalEmissiveRadiance += uDark * fres * glow * smoothstep(0.0, 0.6, wob + 0.25) * 6.0;
        }`);
  };
  material.customProgramCacheKey = () => 'ground';
  applyFloodMask(material, flood, 0.22);
  const near = new THREE.Mesh(geo, material), far = new THREE.Mesh(farGeo, material);
  near.receiveShadow = far.receiveShadow = true; near.frustumCulled = false;
  group.add(far, near);
  return { group, heightAt: hf.heightAt, base: hf.base, mesh: near, photos: { near: uniforms.tNear.value, far: uniforms.tFar.value }, update(time, night) { uniforms.uTime.value = time; uniforms.uDark.value = night; } };
}
