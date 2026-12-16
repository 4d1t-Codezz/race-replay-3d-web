// Race Replay 3D: loads the race, builds Yas Marina, and drives the seat picker, cameras and playback.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RaceData } from './race-data.js';
import { buildWorld, W, applyFloodMask } from './world.js';
import { gridBoxes } from './trackside.js';
import { buildTerrain } from './terrain.js';
import { buildPitLane } from './pitlane.js';
import { buildCrew } from './crew.js';
import { buildSight, createDirector } from './director.js';
import { buildStands, seatView, seatFromHit, emptySeat } from './stands.js';
import { makeStandInCar, updateCar } from './cars.js';
import { makeFireworks } from './fireworks.js';
import { loadCarModels, fitCar } from './car-models.js';
import { RaceAudio } from './audio.js';
import { loadPeople, seatRealPeople, fanUniforms } from './people.js';
import { makeSparks } from './sparks.js';
import { standLight } from './crowd.js';
import { MotionBlurPass, LensShader } from './motion-blur.js';
import { FocusPass, seeThroughWire } from './focus.js';
import { STANDS } from './stands-config.js';
import { buildScenery, loadWorldData } from './scenery.js';
import { buildSurroundings, floodLamps } from './surroundings.js';

const $ = (id) => document.getElementById(id);
const BASE = import.meta.env.BASE_URL;
const store = { get: (k, d) => localStorage.getItem('rr3d-' + k) ?? d, set: (k, v) => localStorage.setItem('rr3d-' + k, v) };

// ---------- Load ----------
async function load() {
  const bar = $('loadbar');
  const meta = await (await fetch(`${BASE}data/race.json`)).json();
  bar.style.width = '15%';
  const res = await fetch(`${BASE}data/race.bin`);
  const total = Number(res.headers.get('content-length')) || 0, reader = res.body.getReader(), chunks = [];
  let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; if (total) bar.style.width = `${15 + (80 * got) / total}%`; }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  return new RaceData(meta, buf.buffer);
}

// The fans in the stands are off unless switched on (the Fans button): they are the heaviest thing in the scene.
const fansOn = store.get('fans', 'off') === 'on';

const race = await load();
const worldGeo = await loadWorldData(BASE); // real map layer: satellite, buildings, grandstands
const meta = race.meta;
// Full quality, unless this is a phone or a computer without a real graphics card; the button always has the last word.
const handheld = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
const weakCard = () => {
  const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' }); if (!gl) return true;
  const info = gl.getExtension('WEBGL_debug_renderer_info'), name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|basic render|(intel(?!.*arc).*(hd|uhd|iris|graphics))|radeon\(tm\) (vega \d+ )?graphics|mali|adreno/i.test(name);
};
let quality = store.get('quality-set') ? store.get('quality', 'high') : handheld || weakCard() ? 'low' : 'high';

// ---------- Renderer, scene, lights ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, quality === 'high' ? 2 : handheld ? 1.6 : 1));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = quality === 'high';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 12000);
// The sky: a photographed sunset that darkens into the haze over a floodlit circuit.
const SUN_AZIMUTH = 245;
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(9000, 48, 32), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { tDusk: { value: null }, tNight: { value: null }, uSun: { value: 0 }, uTurn: { value: 0 }, uDusk: { value: 1 }, uNight: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) } },
  vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
  fragmentShader: `varying vec3 vDir; uniform sampler2D tDusk, tNight; uniform float uSun, uTurn, uDusk, uNight; uniform vec3 uTint;
    void main() {
      vec3 d = normalize(vDir); float u = atan(d.z, d.x) / 6.2831853 + 0.5, v = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
      // Below the horizon the photo is empty: hold the colour of the horizon itself. The seam of the wrap needs the mipmaps kept out of it.
      vec3 dusk = min(textureLod(tDusk, vec2(fract(u + uTurn), max(v, 0.503)), 0.0).rgb, vec3(24.0));
      dusk *= uTint;
      vec3 night = textureLod(tNight, vec2(u, v), 0.0).rgb;
      gl_FragColor = vec4(dusk * uDusk + night * uNight, 1.0);
    }` }));
skyDome.frustumCulled = false; skyDome.renderOrder = -10; scene.add(skyDome);
// One shadow-casting key light: the low sun at dusk, then the floodlights from high overhead at night.
const sun = new THREE.DirectionalLight(0xffd2a0, 2.5);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.radius = 3;
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 1500 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03; // no shadow-acne stripes on the flat track
scene.add(sun, sun.target);
const flood = new THREE.DirectionalLight(0xfff4e4, 0); flood.position.set(0, 500, 0); scene.add(flood);
const hemi = new THREE.HemisphereLight(0xf4e8d8, 0x82745f, 0.8); scene.add(hemi);
scene.fog = new THREE.FogExp2(0x9fb0c8, 0.00018);

// Multisampled HDR target: proper anti-aliasing on geometry edges (plus SMAA at the end for the rest).
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(), { samples: 4, type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, scale: 1.2, samples: 16 });
gtao.normalMaterial.side = THREE.DoubleSide; // or walls seen from their back face let the shading of what's behind them through
{ // Fences, glass, painted marks and the sky must not count as solid for the contact shading.
  const hide = gtao._overrideVisibility.bind(gtao);
  gtao._overrideVisibility = () => { hide(); scene.traverse((o) => { const m = o.material?.[0] ?? o.material; if (o.isMesh && o.visible && (m.transparent || !m.depthWrite || m.alphaTest > 0)) { o.visible = false; gtao._visibilityCache.push(o); } }); };
}
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.45, 0.92);
// A lamp mirrored in the paint is a pinpoint hundreds of times brighter than white, and its glow hid half the car.
// A lens flares a little, not that much: nothing feeds more than a lamp's own brightness into the glow.
bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace('float v = luminance( texel.xyz );', 'texel.rgb *= min( 1.0, 3.0 / max( luminance( texel.xyz ), 1e-4 ) ); float v = luminance( texel.xyz );');
composer.addPass(bloom);
composer.addPass(new OutputPass());
composer.addPass(new SMAAPass());
const lens = new ShaderPass(LensShader); composer.addPass(lens);

const world = buildWorld(meta, quality, worldGeo, BASE);
scene.add(world.group);
const tm = world.tm;
{ const t = meta.raceStart - 4; scene.add(gridBoxes(tm, race.drivers.map((_, ci) => ({ s: race.distance(ci, t), d: race.lateral(ci, t) })))); }
const terrain = buildTerrain(tm, worldGeo, world.flood, BASE, applyFloodMask);
scene.add(terrain.group);
const pitLane = buildPitLane(meta, tm, terrain.heightAt, world.flood, quality);
scene.add(pitLane.group);
const crew = buildCrew(race, pitLane.garages, world.flood); scene.add(crew.group);
const standsBuilt = buildStands(tm, STANDS, quality, meta.track.sLine, worldGeo.grandstands, fansOn, { heightAt: terrain.heightAt, flood: world.flood });
scene.add(standsBuilt.group);
const stands = standsBuilt.stands;
const scenery = buildScenery(meta, tm, worldGeo, stands, world.flood, terrain);
scene.add(scenery.group);
// The island round the circuit: trees, street lamps, yachts and parked cars, kept clear of the track, the pit lane,
// the stands and the buildings.
const surroundings = (() => {
  const CELL = 30, near = new Map(), key = (x, y) => Math.floor(x / CELL) * 4096 + Math.floor(y / CELL), put = (x, y, r) => { const k = key(x, y); (near.get(k) || near.set(k, []).get(k)).push([x, y, r]); };
  for (let i = 0; i < tm.n; i += 2) for (const [side, ro] of [[1, tm.runoff.left[i]], [-1, tm.runoff.right[i]]]) for (let o = 0; o <= tm.hw[i] + ro + 8; o += 9) { const at = Math.min(o, tm.hw[i] + ro) * side; put(tm.x[i] - tm.ty[i] * at, tm.y[i] + tm.tx[i] * at, 4); }
  for (const c of tm.lane) for (let o = -c.right; o <= c.left + 8; o += 8) put(c.x - c.ty * o, c.y + c.tx * o, 6);
  for (const s of pitLane.solids) for (let k = 0; k < s.p.length; k += 2) put(s.p[k], s.p[k + 1], 16);
  const v = new THREE.Vector3(), frames = stands.map((st) => ({ inv: st.group.matrixWorld.clone().invert(), half: st.len / 2, deep: st.rows * 0.9 }));
  const walls = scenery.buildings.map((b) => { const xs = b.p.filter((_, k) => k % 2 === 0), ys = b.p.filter((_, k) => k % 2); return { p: b.p, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; }).filter((b) => b.x1 > -1300 && b.x0 < 1400 && b.y1 > -1700 && b.y0 < 1900);
  const inside = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
  const clear = (x, y, margin) => {
    const n = Math.ceil((margin + 16) / CELL), a = Math.floor(x / CELL), b = Math.floor(y / CELL);
    for (let i = a - n; i <= a + n; i++) for (let j = b - n; j <= b + n; j++) for (const [px, py, r] of near.get(i * 4096 + j) || []) if ((px - x) ** 2 + (py - y) ** 2 < (margin + r) ** 2) return false;
    for (const f of frames) { v.set(x, 0, -y).applyMatrix4(f.inv); if (Math.abs(v.x) < f.half + 8 && v.z > -30 && v.z < f.deep + 12) return false; }
    if (margin < 20) for (const w of walls) if (x > w.x0 && x < w.x1 && y > w.y0 && y < w.y1 && inside(w.p, x, y)) return false;
    return true;
  };
  return buildSurroundings(worldGeo.around, { heightAt: terrain.heightAt, flood: world.flood, buildings: scenery.buildings, clear });
})();
scene.add(surroundings.group); floodLamps(world.flood, surroundings.lamps, worldGeo.around.cars);
// The post-race show goes up over the W hotel and the marina.
const fireworks = makeFireworks([scenery.hotelShell?.getWorldPosition(new THREE.Vector3()), stands.find((s) => s.id === 'marina')?.center].filter(Boolean));
scene.add(fireworks.points);

// Soft contact shadow under each car (ambient occlusion from the floor), which the sharp key-light shadow
// alone doesn't give, and which still grounds cars outside the shadow map's range.
const contactShadow = (() => {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 64, 2, 32, 64, 31); gr.addColorStop(0, 'rgba(0,0,0,0.8)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.setTransform(1, 0, 0, 2, 0, -64); g.fillStyle = gr; g.fillRect(0, 0, 64, 128);
  const t = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(2.4, 5.8); geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI / 2); geo.translate(0.3, 0.02, 0);
  return { geo, mat: new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }) };
})();
// Black and navy cars show up under floodlights only by what they mirror, so the cars reflect the ring of
// lamps more strongly than the rest of the scene does.
const carPaint = new Set();
const collectCarPaint = () => { carPaint.clear(); for (const c of cars) c.traverse((o) => { if (o.isMesh && o.material.isMeshStandardMaterial) carPaint.add(o.material); }); };
const CAR_NIGHT_REFLECTION = 0.95;
const addContactShadow = (car) => car.add(new THREE.Mesh(contactShadow.geo, contactShadow.mat));
const cars = race.drivers.map((d) => { const c = makeStandInCar(d); addContactShadow(c); scene.add(c); return c; });
const lastHeading = cars.map(() => 0);
// The streaks of a moving picture go in before the lamps' glow.
const motion = new MotionBlurPass(camera, cars, gtao.normalRenderTarget.depthTexture, innerWidth, innerHeight); composer.insertPass(motion, composer.passes.indexOf(bloom));
const longLens = new FocusPass(camera, gtao.normalRenderTarget.depthTexture); composer.insertPass(longLens, composer.passes.indexOf(motion));
const wire = { value: new THREE.Vector2(0, 100) }; seeThroughWire(world.trackside.fenceMat, wire);
// The real 2026 models stream in after the first frame; stand-ins show until they arrive.
loadCarModels(BASE, [...new Set(race.drivers.map((d) => d.team))])
  .then((templates) => { race.drivers.forEach((d, ci) => { if (fitCar(cars[ci], d, templates)) addContactShadow(cars[ci]); }); collectCarPaint(); warm(cars); })
  .catch((e) => console.error('car models failed to load', e));
// Realistic scanned people for the rows around your seat.
let people = [], nearFans = null;
if (fansOn) loadPeople(BASE).then((p) => { people = p; if (seat) { placeNearFans(); if (nearFans) warm([nearFans.group]); } }).catch((e) => console.error('people failed to load', e));
function placeNearFans() {
  if (nearFans) { nearFans.group.parent?.remove(nearFans.group); nearFans = null; }
  for (const st of stands) st.crowd.restore(); // seats emptied for the last spot fill up again
  if (seat) emptySeat(seat.stand, seat.row, seat.seat);
  if (seat && people.length) nearFans = { ...seatRealPeople(seat.stand, people, seat.eye, 9), stand: seat.stand }; // the scans are 10,000 triangles each: the rows around you, not the whole block
}

// Night sky over a floodlit circuit: near-black overhead, a hazy glow of city and track light low down,
// and a few stars. Equirectangular so it stays fixed to the world as you look around.
skyDome.material.uniforms.tNight.value = (() => {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 1024);
  for (const [at, col] of [[0, '#010207'], [0.3, '#03060f'], [0.42, '#080c17'], [0.47, '#121620'], [0.492, '#262422'], [0.5, '#37302a'], [0.52, '#121214'], [1, '#08080a']]) gr.addColorStop(at, col);
  g.fillStyle = gr; g.fillRect(0, 0, 2048, 1024);
  for (let k = 0; k < 900; k++) { const y = Math.random() ** 1.6 * 400; g.fillStyle = `rgba(255,255,255,${0.15 + Math.random() * 0.5 * (1 - y / 400)})`; g.fillRect(Math.random() * 2048, y, 1.4, 1.4); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; return t;
})();
// Reflections on the paint come from an environment map of the sky, refreshed every few seconds.
const pmrem = new THREE.PMREMGenerator(renderer);
// Image-based lighting: a real HDR sunset sky for dusk. After dark, what a floodlit circuit reflects: a dark
// sky, a hazy glow along the horizon and a ring of floodlight banks far brighter than anything else, so car
// paint shows crisp white highlights (a photographed city panorama put gold neon on every car).
const envMaps = { night: floodlitEnvironment() };
new HDRLoader().load(`${BASE}tex/belfast_sunset_puresky_2k.hdr`, (hdr) => {
  gulfSky(hdr.image); hdr.mapping = THREE.EquirectangularReflectionMapping; envMaps.dusk = pmrem.fromEquirectangular(hdr).texture;
  // Where the sun is in the photographed sky, so the light on the track can come from the same place.
  const { data, width: w, height: h } = hdr.image; let best = -1, at = 0;
  for (let k = 0; k < w * h; k++) { const v = data[k * 4]; if (v > best) { best = v; at = k; } }
  skyDome.material.uniforms.uSun.value = ((at % w) + 0.5) / w; skyDome.material.uniforms.tDusk.value = hdr; hdr.needsUpdate = true;
});
// The photographed sky is an overcast northern one. Over the Gulf in December the evening sky is clear and dusty:
// keep the photo's sun and a trace of its cloud, on a gradient from peach at the horizon to a soft blue overhead.
function gulfSky({ data, width: w, height: h }) {
  const dec = THREE.DataUtils.fromHalfFloat, enc = THREE.DataUtils.toHalfFloat; let best = -1, sun = 0;
  for (let k = 0; k < w * h; k++) if (data[k * 4] > best) { best = data[k * 4]; sun = k % w; }
  for (let y = 0; y < h; y++) {
    const el = 90 - ((y + 0.5) / h) * 180; let mean = 0; const L = new Float32Array(w);
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; L[x] = dec(data[i]) * 0.3 + dec(data[i + 1]) * 0.6 + dec(data[i + 2]) * 0.1; mean += Math.min(L[x], 4) / w; }
    const low = Math.exp(-Math.max(el, 0) / 7), mid = Math.exp(-Math.max(el, 0) / 26);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; let a = Math.abs(x - sun) / w * 360; if (a > 180) a = 360 - a;
      const side = Math.exp(-(a * a) / 4200), cloud = Math.min(2.2, Math.max(0.5, L[x] / (mean + 1e-4))) ** 0.28, disc = Math.max(0, Math.min(L[x], 900) - 60) * 0.8;
      const c = [0.135 + 0.2 * mid + 0.42 * low + (0.5 * low + 0.2 * mid) * side, 0.215 + 0.14 * mid + 0.2 * low + (0.24 * low + 0.09 * mid) * side, 0.385 + 0.06 * mid - 0.1 * low - 0.06 * low * side].map((v) => v + 1.6 * Math.exp(-(a * a + (el - 3) ** 2 * 2.5) / 90)), ground = el < 0 ? 0.35 : 1;
      data[i] = enc((c[0] * cloud + disc) * ground); data[i + 1] = enc((c[1] * cloud + disc * 0.72) * ground); data[i + 2] = enc((c[2] * cloud + disc * 0.42) * ground);
    }
  }
}
function floodlitEnvironment() {
  const w = 512, h = 256, data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const el = -90 + ((y + 0.5) / h) * 180; // row 0 is straight down
    const k = el > 0 ? Math.exp(-el / 8) : Math.exp(el / 4);
    const rgb = el > 0 ? [0.004 + 0.05 * k, 0.006 + 0.045 * k, 0.015 + 0.05 * k] : [0.075 + 0.05 * k, 0.073 + 0.048 * k, 0.069 + 0.046 * k];
    for (let x = 0; x < w; x++) data.set([...rgb, 1], (y * w + x) * 4);
  }
  for (let n = 0; n < 24; n++) {
    const cx = Math.round((n / 24 + Math.random() * 0.02) * w), cy = Math.round(((90 + 12 + Math.random() * 13) / 180) * h);
    for (let dy = -3; dy <= 3; dy++) for (let dx = -6; dx <= 6; dx++) {
      const i = ((cy + dy) * w + (((cx + dx) % w) + w) % w) * 4, f = 22 * Math.exp(-(dx * dx) / 6 - (dy * dy) / 2);
      data[i] += f; data[i + 1] += f * 0.98; data[i + 2] += f * 0.93;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.LinearSRGBColorSpace; tex.needsUpdate = true;
  const env = pmrem.fromEquirectangular(tex).texture; tex.dispose();
  return env;
}

// ---------- Race clock ----------
const VER = race.index(3), PIA = race.index(81);
const lapStartOf = (ci, lap) => meta.laps[ci][lap - 1];
const tPass = (() => {
  const a = lapStartOf(PIA, 57), b = lapStartOf(PIA, 58);
  for (let t = a; t < b; t += 0.05) if (race.distance(VER, t) > race.distance(PIA, t)) return t;
  return a;
})();
const START_POINTS = { lights: meta.raceStart - 150, lap55: lapStartOf(VER, 55) - 2, pass: tPass - 20, final: lapStartOf(VER, 58) - 4 };
const clock = { t: START_POINTS.pass, speed: 1, playing: false };
$('timeline').max = race.duration;

const lapOf = (ci, t) => { let lap = 0; for (const s of meta.laps[ci]) if (s <= t) lap++; return lap; };
const leaderLap = (t) => Math.max(1, Math.min(meta.session.laps, lapOf(race.order(t)[0], t)));
function compoundAt(ci, t) {
  const lap = lapOf(ci, t), num = race.drivers[ci].number;
  return meta.stints.find((s) => s.driver === num && lap >= s.from && lap <= (s.to ?? 99))?.compound;
}

// ---------- Time of day (Yas is UTC+4; lights out is 17:03, just before sunset) ----------
const LIGHT = { key: 2.6, flood: 1.5, hemi: 0.75 };
function updateSky(t) {
  const local = new Date(Date.parse(meta.session.t0) + t * 1000 + 4 * 3600e3);
  const h = local.getUTCHours() + local.getUTCMinutes() / 60 + local.getUTCSeconds() / 3600;
  const elev = 6 - (h - 17.05) * 13.5; // degrees: ~0 at 17:30, about -16 by 18:30
  const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(SUN_AZIMUTH));
  const day = THREE.MathUtils.clamp((elev + 4) / 10, 0, 1), night = 1 - THREE.MathUtils.clamp((elev + 8) / 10, 0, 1);
  // Key light: sun by day; after dusk the same light becomes the floodlights. The circuit is lit from all round,
  // so its lamps come from nearly overhead and leave only a soft shadow.
  const floodDir = new THREE.Vector3(0.1, 1, 0.14).normalize();
  const keyDir = elev > 0 ? dir : floodDir.clone().lerp(dir.clone().setY(Math.max(0.05, dir.y)), day).normalize();
  sun.intensity = 3.1 * day + LIGHT.key * night; sun.color.setRGB(1, 0.72 + 0.25 * night, 0.46 + 0.46 * night); sun.shadow.intensity = 1 - 0.35 * night;
  sun.shadow.normalBias = night > 0.5 ? 0.03 : 0.32; // a sun this low otherwise draws the shadow map's own steps across the road
  flood.intensity = LIGHT.flood * Math.max(night, 0.3); hemi.intensity = 1.15 + 0.1 * day + (LIGHT.hemi - 0.8) * night;
  world.floodHeads.emissiveIntensity = 1.2 + 2.6 * night; // the masts are switched on well before lights out
  scenery.update(performance.now() / 1000, night); terrain.update(performance.now() / 1000, night); pitLane.update(night);
  world.flood.uNight.value = night; standLight.value = night;
  renderer.toneMappingExposure = 0.92 + 0.06 * day + 0.36 * night; // the circuit is lit for television
  const env = night > 0.5 ? envMaps.night : envMaps.dusk, su = skyDome.material.uniforms;
  if (env && scene.environment !== env) scene.environment = env;
  for (const mat of carPaint) { mat.envMap = night > 0.5 ? envMaps.night : null; mat.envMapIntensity = CAR_NIGHT_REFLECTION; }
  // Turn the photographed sky so that its sun stands where the light comes from.
  const az = Math.atan2(dir.z, dir.x) / (2 * Math.PI) + 0.5; su.uTurn.value = su.uSun.value - az; scene.environmentRotation.y = night > 0.5 ? 0 : su.uTurn.value * 2 * Math.PI;
  const glow = THREE.MathUtils.clamp((elev + 11) / 16, 0, 1); su.uDusk.value = 0.95 * glow * glow; su.uTint.value.setRGB(1, 0.94 + 0.06 * day, 0.9 + 0.1 * day); su.uNight.value = 1 - glow;
  scene.environmentIntensity = 0.95 + 0.1 * day - 0.5 * night; // the lamps mirrored in the paint otherwise burn out
  scene.fog.color.setRGB(0.013 + 0.40 * day * day, 0.014 + 0.35 * day * day, 0.022 + 0.30 * day * day); scene.fog.density = mode === 'overview' || mode === 'stand' ? 0.00005 : 0.00016; // the haze on the horizon, peach at sunset
  bloom.strength = 0.05 + 0.17 * night; bloom.threshold = 0.92 + 0.5 * night; // at night only the lamps and sparks glow, not every glint on the paint
  for (const st of stands) st.roofTop.color.setScalar(0.42 - 0.36 * night); // the floodlights point at the track, not up at the roofs
  return keyDir;
}

// ---------- Cameras ----------
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enabled = false; orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI * 0.495;
let mode = 'overview', follow = VER, seat = null, flight = null;
const look = { yaw: 0, pitch: 0, fov: 55 };
const currentTarget = new THREE.Vector3();
const bounds = new THREE.Box3(); for (let i = 0; i < tm.n; i += 10) bounds.expandByPoint(tm.point(i, 0));
const mapCenter = bounds.getCenter(new THREE.Vector3()), mapSize = bounds.getSize(new THREE.Vector3());

function overviewPose() {
  const h = (Math.max(mapSize.x / camera.aspect, mapSize.z) * 1.15) / (2 * Math.tan(THREE.MathUtils.degToRad(20)));
  return { pos: mapCenter.clone().add(new THREE.Vector3(0, h * 0.82, h * 0.55)), target: mapCenter.clone().add(new THREE.Vector3(0, 0, -mapSize.z * 0.04)), fov: 40 };
}
function setCamera(pos, target, fov) { camera.position.copy(pos); currentTarget.copy(target); camera.lookAt(target); if (fov && camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); } }
function flyTo(pos, target, fov, ms = 1600, then) {
  flight = { from: camera.position.clone(), fromT: currentTarget.clone(), fromFov: camera.fov, pos, target, fov, t0: performance.now(), ms, then };
}

// Trackside TV cameras every ~90 m on both sides of the track, 8 to 17 m up.
const tvCams = [];
// A camera can't stand inside a building or under one that bridges the track (the hotel).
const underBuilding = (x, y) => worldGeo.buildings.some(({ p }) => {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  }
  return inside;
});
// Each grandstand as one solid, invisible block (tiers, roof and its columns) for the camera checks: the
// tiers alone are one-sided, so a ray from behind a stand passed through it and its columns filled the shot.
// Built in each stand's own frame so angled stands keep a tight box.
const standBlocks = stands.map((st) => {
  st.group.updateMatrixWorld(true);
  st.tiers.geometry.computeBoundingBox();
  const box = st.tiers.geometry.boundingBox.clone().expandByVector(new THREE.Vector3(2, 0, 2)); box.max.y += 15; // roof
  const size = box.getSize(new THREE.Vector3());
  const block = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  block.position.copy(box.getCenter(new THREE.Vector3())); block.visible = false; // raycasts still test hidden meshes
  st.tiers.add(block); block.updateMatrixWorld(true);
  return block;
});
// A camera can't stand inside (or just behind) a stand either, where the crowd would fill the shot.
const insideStand = (pos) => standBlocks.some((block) => {
  block.geometry.boundingBox || block.geometry.computeBoundingBox();
  return block.geometry.boundingBox.clone().expandByScalar(1).containsPoint(block.worldToLocal(pos.clone()));
});
// Real camera platforms stand clear of trees and light poles, so a crown or pole never fills the lens.
const clearOfClutter = (pos) => world.poles.every((p) => Math.hypot(p.x - pos.x, p.z - pos.z) > 14) && world.trackside.screens.every((p) => Math.hypot(p.x - pos.x, p.z - pos.z) > 45);
// ...nor under the hotel's lattice dome, which would sit across the lens (its local frame is a unit sphere).
const underHotelShell = (pos) => {
  const sh = scenery.hotelShell; if (!sh) return false;
  sh.updateMatrixWorld(true); return sh.worldToLocal(pos.clone()).length() < 1.1;
};
// ...and not right beside another stretch of the circuit, whose catch fence would sit across the lens.
const clearOfOtherTrack = (pos, s) => {
  for (let j = 0; j < tm.n; j += 2) {
    const ds = Math.abs(tm.cum[j] - s); if (Math.min(ds, tm.length - ds) < 150) continue;
    const dx = pos.x - tm.x[j], dy = -pos.z - tm.y[j], along = dx * tm.tx[j] + dy * tm.ty[j], off = -dx * tm.ty[j] + dy * tm.tx[j]; if (Math.abs(along) > 8) continue;
    if (Math.abs(off) < tm.hw[j] + Math.min(off > 0 ? tm.runoff.left[j] : tm.runoff.right[j], 25) + 4) return false;
  }
  return true;
};
// Everything solid a camera cannot see through: buildings, the garages, the grandstands.
const corner = new THREE.Vector3();
const solids = [
  ...scenery.buildings.map((b) => { let low = Infinity; for (let k = 0; k < b.p.length; k += 2) low = Math.min(low, terrain.heightAt(b.p[k], b.p[k + 1])); return { p: b.p, bottom: b.b > 3 ? low + b.b : -1e9, top: low + Math.max(b.h, b.b + 4) }; }),
  ...pitLane.solids,
  ...world.trackside.screens.map((q) => ({ p: [[-6, -6], [6, -6], [6, 6], [-6, 6]].flatMap(([a, b]) => [q.x + a, -q.z + b]), bottom: -1e9, top: q.y + 12 })),
  ...standBlocks.map((block) => {
    const bb = block.geometry.boundingBox || (block.geometry.computeBoundingBox(), block.geometry.boundingBox), p = []; let top = -Infinity;
    for (const [x, z] of [[bb.min.x, bb.min.z], [bb.max.x, bb.min.z], [bb.max.x, bb.max.z], [bb.min.x, bb.max.z]]) { block.localToWorld(corner.set(x, bb.max.y, z)); p.push(corner.x, -corner.z); top = Math.max(top, corner.y); }
    return { p, bottom: -1e9, top };
  }),
];
const sight = buildSight(tm, solids, scenery.hotelShell, terrain.heightAt);
// Of the places a camera could stand near each point (a little up or down the track, a taller platform), take the one
// that sees most of the track with no fence or lamp mast across the view.
const worth = (pos) => {
  let sum = 0;
  for (let m = 0; m < tm.length; m += 25) {
    const q = tm.point(tm.stationIndex(m), 0), d = q.distanceTo(pos); if (d < 22 || d > 260 || !sight.canSee(pos, q)) continue;
    sum += 1 / (1 + 2 * sight.veil(pos, q));
  }
  return sum;
};
for (let s0 = 0; s0 < tm.length; s0 += 90) for (const out of [1, -1]) { // both sides: behind the barrier, up on a platform over the fence
  let best = null, most = 0;
  for (const s of [s0, s0 + 14, s0 - 14, s0 + 28, s0 - 28]) {
    const i = tm.stationIndex(s), side = (tm.k[tm.stationIndex(s + 60)] > 0 ? -1 : 1) * out, name = side > 0 ? 'left' : 'right', ro = tm.runoff[name][i];
    if (tm.free[name][i] || tm.open[name][i]) continue;
    for (const up of [0, 3, 6]) {
      const pos = tm.point(i, side * (tm.hw[i] + ro + 2), 8 + up + Math.min(ro, 40) * 0.08);
      if (underBuilding(pos.x, -pos.z) || insideStand(pos) || !clearOfClutter(pos) || underHotelShell(pos) || !clearOfOtherTrack(pos, tm.cum[i])) continue;
      const w = worth(pos) * (1 - up * 0.015); if (w > most) { most = w; best = { s: (s + tm.length) % tm.length, pos }; }
    }
  }
  if (best) tvCams.push(best);
}
const PALM_CLEARANCE = 36;
scenery.clearPalms(tvCams.map((c) => c.pos), PALM_CLEARANCE); // the broadcaster has its sight lines cut back
// Lamp masts, marshal huts and palms that stand between a camera and the stretch of road it covers are left out for
// as long as that camera is on air. They change only on a cut, so nothing is ever seen to come or go.
const seePast = (() => {
  const gone = new THREE.Matrix4().makeScale(0, 0, 0), q = new THREE.Vector3(); let on = -1, hidden = [];
  const props = [...world.trackside.props, ...scenery.palms.map((p, k) => ({ x: p.x, z: p.z, r: 2.6, top: p.y + 12, meshes: scenery.palmMeshes, k }))].filter((p) => !(p.meshes === scenery.palmMeshes && tvCams.some((c) => Math.hypot(c.pos.x - p.x, c.pos.z - p.z) < PALM_CLEARANCE)));
  const across = tvCams.map(({ pos }) => {
    const roads = []; for (let m = 0; m < tm.length; m += 8) { q.copy(tm.point(tm.stationIndex(m), 0)); const d = q.distanceTo(pos); if (d < 300 && sight.canSee(pos, q)) roads.push({ x: q.x - pos.x, y: q.y + 0.3 - pos.y, z: q.z - pos.z, l2: (q.x - pos.x) ** 2 + (q.z - pos.z) ** 2 }); }
    return props.filter((p) => roads.some((r) => { const f = ((p.x - pos.x) * r.x + (p.z - pos.z) * r.z) / r.l2; return f > 0 && f < 0.98 && pos.y + r.y * f < p.top && Math.hypot(r.x * f - p.x + pos.x, r.z * f - p.z + pos.z) < p.r + 0.4 + 7 * f; }));
  });
  return (cam) => {
    if (cam === on) return; on = cam;
    for (const { mesh, k, was } of hidden) { mesh.setMatrixAt(k, was); mesh.instanceMatrix.needsUpdate = true; } hidden = [];
    for (const p of across[cam] || []) for (const mesh of p.meshes) { const was = new THREE.Matrix4(); mesh.getMatrixAt(p.k, was); hidden.push({ mesh, k: p.k, was }); mesh.setMatrixAt(p.k, gone); mesh.instanceMatrix.needsUpdate = true; }
  };
})();
surroundings.clearTrees(tvCams.map((c) => c.pos), Array.from({ length: Math.floor(tm.length / 15) }, (_, k) => tm.point(tm.stationIndex(k * 15), 0)), sight.canSee);
const director = createDirector({ tm, race, cars, cams: tvCams, sight, onboardView, stops: crew.stops });
const chase = { ci: -1, yaw: 0, fov: 55 };
const sparks = makeSparks(race, tm); scene.add(sparks.mesh);

const carWorld = (ci) => cars[ci].position;
// The two views from the car: the driver's own eyes, and the broadcast camera on top of the airbox looking down over
// the helmet and the halo.
function onboardView(car, kind) {
  const x0 = car.userData.seat?.x0 ?? 0, at = (x, y) => car.localToWorld(new THREE.Vector3(x, y, 0));
  return kind === 'onboard' ? { pos: at(x0 + 0.24, 0.98), target: at(x0 + 30, 0.6), fov: 70 } : { pos: at(x0 + 0.06, 1.19), target: at(x0 + 10.06, 1.19 - 10 * Math.tan(0.36)), fov: 64 };
}
function updateCamera(dt, t) {
  if (flight) {
    const k = Math.min(1, (performance.now() - flight.t0) / flight.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const p = flight.from.clone().lerp(flight.pos, e), tg = flight.fromT.clone().lerp(flight.target, e);
    p.y += Math.sin(Math.PI * e) * flight.from.distanceTo(flight.pos) * 0.12;
    setCamera(p, tg, THREE.MathUtils.lerp(flight.fromFov, flight.fov, e));
    if (k >= 1) { const f = flight.then; flight = null; f?.(); }
    return;
  }
  if (mode === 'seat' && seat) {
    const dir = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 - look.pitch, look.yaw);
    camera.position.copy(seat.eye); currentTarget.copy(seat.eye).add(dir); camera.lookAt(currentTarget);
    if (Math.abs(camera.fov - look.fov) > 0.01) { camera.fov += (look.fov - camera.fov) * Math.min(1, dt * 8); camera.updateProjectionMatrix(); }
  } else if (mode === 'free') {
    orbit.update();
  } else if (mode === 'onboard' || mode === 'tcam' || mode === 'chase') {
    const car = cars[follow];
    if (mode === 'chase') {
      // Trails the car on a damped heading, so it swings wide through a bend and settles on the straight.
      const yaw = car.rotation.y, sp = car.userData.vel?.length() || 0;
      if (chase.ci !== follow || camera.position.distanceTo(car.position) > 60) { chase.ci = follow; chase.yaw = yaw; }
      let d = yaw - chase.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      chase.yaw += d * (1 - Math.exp(-dt * 5.5));
      const back = 7.0 + Math.min(2.2, sp * 0.025), p = new THREE.Vector3(car.position.x - Math.cos(chase.yaw) * back, car.position.y + 2.05, car.position.z + Math.sin(chase.yaw) * back);
      camera.position.copy(keepInsideWalls(p, car.position));
      const tg = new THREE.Vector3(car.position.x + Math.cos(yaw) * 5, car.position.y + 0.85, car.position.z - Math.sin(yaw) * 5);
      currentTarget.copy(tg); camera.lookAt(tg);
      const want = 55 + Math.min(9, sp * 0.1); chase.fov += (want - chase.fov) * (1 - Math.exp(-dt * 2));
      if (Math.abs(camera.fov - chase.fov) > 0.01) { camera.fov = chase.fov; camera.updateProjectionMatrix(); }
    } else {
      const v = onboardView(car, mode); camera.position.copy(v.pos); currentTarget.copy(v.target); camera.lookAt(v.target);
      if (camera.fov !== v.fov) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
    }
  } else if (mode === 'tv') {
    currentTarget.copy(director.update(dt, t, camera, clock.playing ? clock.speed : 0)); seePast(director.shot.cam);
  }
}

// ---------- Seat picker ----------
for (const st of stands) {
  const el = document.createElement('div');
  el.className = 'tag'; el.style.setProperty('--c', '#' + new THREE.Color(st.color).getHexString());
  el.innerHTML = `<b>${st.name}</b><span>${st.view}</span>`;
  el.onclick = () => openStand(st);
  st.tag = el; $('standTags').appendChild(el);
}
let activeStand = null, pickedSeat = null, drag = false;
const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();

function showOverview() {
  mode = 'overview'; activeStand = null; pickedSeat = null; orbit.enabled = false;
  $('picker').classList.remove('hidden'); $('standPanel').classList.add('hidden'); $('controls').classList.add('hidden'); $('startChooser').classList.add('hidden');
  const o = overviewPose(); flyTo(o.pos, o.target, o.fov, 1400);
}
function openStand(st) {
  mode = 'stand'; activeStand = st; pickedSeat = null;
  $('picker').classList.add('hidden'); $('standPanel').classList.remove('hidden'); $('seatPick').classList.add('hidden');
  $('spKicker').textContent = st.view; $('spName').textContent = st.name; $('spBlurb').textContent = st.blurb;
  flyTo(new THREE.Vector3(0, 28, -75).applyMatrix4(st.group.matrixWorld), st.center, 42, 1800);
}
function sit(st, row, s, section = '') {
  seat = { stand: st, row, seat: s, ...seatView(st, row, s) };
  emptySeat(st, row, s);
  placeNearFans();
  const d = seat.look.clone().sub(seat.eye);
  look.yaw = Math.atan2(d.x, d.z); look.pitch = -0.08; look.fov = 55;
  for (const b of st.sections) b.material.opacity = 0;
  $('standPanel').classList.add('hidden'); $('picker').classList.add('hidden');
  flyTo(seat.eye, seat.look, 55, 1600, () => {
    mode = 'seat';
    $('scSeat').textContent = `${st.name} · ${section ? `Section ${section} · ` : ''}Row ${row} · Seat ${s}`;
    $('startChooser').classList.remove('hidden');
  });
}
document.querySelectorAll('[data-start]').forEach((b) => (b.onclick = () => {
  clock.t = START_POINTS[b.dataset.start]; clock.playing = true; $('startChooser').classList.add('hidden');
  audio.start(audioCues);
  $('controls').classList.remove('hidden'); $('camSel').value = 'seat'; poke();
}));
$('backToMap').onclick = showOverview;
$('sitHere').onclick = () => pickedSeat && sit(activeStand, pickedSeat.row, pickedSeat.seat, pickedSeat.section);
$('seatsBtn').onclick = () => { clock.playing = false; showOverview(); };

renderer.domElement.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (mode === 'stand' && activeStand && !flight) {
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(activeStand.sections)[0];
    for (const b of activeStand.sections) b.material.opacity = b === hit?.object || b.userData.section === pickedSeat?.section ? 0.28 : 0;
  }
  if (mode === 'seat' && drag) {
    const k = 0.0035 * (look.fov / 55);
    look.yaw -= e.movementX * k; look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * k, -1.2, 1.2);
  }
});
// One finger (or the mouse) looks around, two fingers zoom.
const fingers = new Map(); let pinch = 0; const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
renderer.domElement.addEventListener('pointerdown', (e) => { fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); drag = fingers.size === 1; pinch = fingers.size === 2 ? spread() : 0; });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && fingers.size === 2) { const now = spread(); if (mode === 'seat') look.fov = THREE.MathUtils.clamp((look.fov * pinch) / Math.max(20, now), 8, 75); pinch = Math.max(20, now); }
});
for (const end of ['pointerup', 'pointercancel']) addEventListener(end, (e) => { fingers.delete(e.pointerId); drag = false; pinch = 0; });
renderer.domElement.addEventListener('click', (e) => {
  if (mode !== 'stand' || !activeStand || flight) return;
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); // a tap has no hover before it
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(activeStand.sections)[0];
  if (!hit) return;
  const { row, seat: s } = seatFromHit(activeStand, hit.point);
  pickedSeat = { section: hit.object.userData.section, row, seat: s };
  $('seatLabel').textContent = `Section ${pickedSeat.section} · Row ${row} · Seat ${s}`;
  $('seatPick').classList.remove('hidden');
});
renderer.domElement.addEventListener('wheel', (e) => { if (mode === 'seat') look.fov = THREE.MathUtils.clamp(look.fov * Math.exp(e.deltaY * 0.001), 8, 75); }, { passive: true });

// ---------- Controls strip (fades out 2.5 s after the mouse stops) ----------
let idleTimer = 0;
function poke() { $('controls').classList.remove('idle'); idleTimer = 2.5; }
addEventListener('mousemove', poke); addEventListener('pointerdown', poke);
race.drivers.forEach((d, ci) => $('carSel').add(new Option(`${d.code} · ${d.number}`, ci)));
$('carSel').value = String(VER);
$('carSel').onchange = (e) => (follow = Number(e.target.value));
$('playBtn').onclick = () => (clock.playing = !clock.playing);
$('speedSel').onchange = (e) => (clock.speed = Number(e.target.value));
$('timeline').oninput = (e) => (clock.t = Number(e.target.value));
$('jumpPass').onclick = () => { clock.t = START_POINTS.pass; clock.playing = true; };
$('camSel').onchange = (e) => setMode(e.target.value);
function setMode(m) {
  if (m === 'seat' && !seat) return showOverview();
  mode = m; orbit.enabled = m === 'free'; if (m === 'tv') director.cut();
  if (m === 'free') { orbit.target.copy(carWorld(follow)); camera.position.copy(carWorld(follow)).add(new THREE.Vector3(-55, 0, 20).applyQuaternion(cars[follow].quaternion).setY(45)); } // above palms and stands
  if (m === 'seat') { camera.fov = look.fov; camera.updateProjectionMatrix(); }
}
$('fansBtn').textContent = fansOn ? 'Fans on' : 'Fans off';
$('fansBtn').onclick = () => { store.set('fans', fansOn ? 'off' : 'on'); location.reload(); };
$('qualityBtn').textContent = quality === 'high' ? 'Realistic' : 'Performance';
$('qualityBtn').onclick = () => { store.set('quality', quality === 'high' ? 'low' : 'high'); store.set('quality-set', '1'); location.reload(); };
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { clock.playing = !clock.playing; e.preventDefault(); }
  if (e.key === 'h') $('controls').classList.toggle('hidden');
  if (e.key === 'm') toggleMute();
  if (e.key === 'c') { const opts = ['seat', 'tv', 'free', 'onboard', 'tcam', 'chase'], next = opts[(opts.indexOf(mode) + 1) % opts.length]; $('camSel').value = next; setMode(next); }
});
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.zoom = Math.max(0.5, Math.min(1, camera.aspect / 1.25)); /* an upright phone sees wider, not a thin slice */ camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(renderer.getPixelRatio() * pace.scale); composer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
function toggleMute() { audio.setMuted(!audio.muted); $('muteBtn').textContent = audio.muted ? 'Sound off' : 'Sound on'; }
$('muteBtn').onclick = toggleMute;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.remove('hidden'); setTimeout(() => el.classList.add('hidden'), 3500); }

// ---------- Crowds: heads follow the nearest car; fans jump up for moves near their stand ----------
const overtakeSpots = meta.events.overtakes.map((o) => { const ci = race.index(o.by); if (ci < 0) return null; const p = race.pose(ci, o.t); return { t: o.t, pos: W(p.x, p.y, p.z) }; }).filter(Boolean);
// ---------- Sound ----------
const audio = new RaceAudio(BASE, meta, race);
const L_TRACK = tm.length;
const verFinish = (() => { const a = lapStartOf(VER, 58), s0 = race.distance(VER, a); for (let t = a; t < a + 140; t += 0.05) if (race.distance(VER, t) >= s0 + L_TRACK) return t; return meta.raceEnd; })();
const lastOvertake = (by, on, before = Infinity, pos) => meta.events.overtakes.filter((o) => o.by === by && o.on === on && o.t < before && (pos == null || o.position === pos)).at(-1);
const commentary = (() => {
  const verNor = lastOvertake(3, 1), piaLead = lastOvertake(81, 1), verAnt = lastOvertake(3, 12, verNor?.t ?? Infinity);
  return [
    verAnt && { file: 'comm-ver-ant', start: verAnt.t - 2.5 },
    piaLead && { file: 'comm-pia-lead', start: piaLead.t - 2 },
    verNor && { file: 'comm-ver-nor', start: verNor.t - 3 },
    { file: 'comm-pass', start: tPass - 4.7 },
    { file: 'comm-finish', start: verFinish - 7 },
  ].filter(Boolean);
})();
const audioCues = { overtakeSpots, finish: verFinish, lightsOut: meta.raceStart, commentary };
const nearestStand = () => { let best = null, bd = 260; for (const st of stands) { const d = camera.position.distanceTo(st.center); if (d < bd) { bd = d; best = st; } } return best?.id; };

function updateCrowds(dt, t) {
  standsBuilt.crowdTime.value += dt; fanUniforms.uTime.value = standsBuilt.crowdTime.value;
  const big = (t > meta.raceStart - 1 && t < meta.raceStart + 8) || (t > meta.raceEnd - 2 && t < meta.raceEnd + 25);
  const recentAnywhere = overtakeSpots.some((o) => t - o.t > -0.5 && t - o.t < 4);
  for (const st of stands) {
    let best = null, bd = Infinity;
    for (const c of cars) { const d = c.position.distanceToSquared(st.center); if (d < bd) { bd = d; best = c; } }
    if (best) st.crowd.uniforms.uFocus.value.lerp(best.position, Math.min(1, dt * 6));
    const near = overtakeSpots.some((o) => t - o.t > -0.5 && t - o.t < 7 && o.pos.distanceTo(st.center) < 350);
    const target = big || near ? 1 : recentAnywhere ? 0.3 : 0.06;
    const u = st.crowd.uniforms.uExcite; u.value += (target - u.value) * Math.min(1, dt * 3);
    // Detail by the nearest seat, not the stand's centre: a 260 m stand can be beside the camera at one end.
    const q = st.group.worldToLocal(camera.position.clone());
    st.crowd.update(q); st.updateSeats(q);
    if (nearFans?.stand === st) { fanUniforms.uExcite.value = u.value; fanUniforms.uFocus.value.copy(st.crowd.uniforms.uFocus.value); }
  }
}

// The chase camera trails the car and swings wide through bends; keep it on the circuit side of the walls
// and above the road, or it cuts through barriers and fences on the inside of a corner.
function keepInsideWalls(p, carPos) {
  const nearest = (q, from, to) => { let bi = from, bd = Infinity; for (let k = from; k <= to; k++) { const i = (k + tm.n) % tm.n, d = (tm.x[i] - q.x) ** 2 + (tm.y[i] + q.z) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  const ic = nearest(carPos, 0, tm.n - 1), i = nearest(p, ic - 40, ic + 40);
  const c = tm.point(i, 0), side = tm.point(i, 1).sub(c), d = p.clone().sub(c).dot(side);
  const wall = (x) => (x > 0 ? tm.hw[i] + tm.runoff.left[i] - 1 : -(tm.hw[i] + tm.runoff.right[i] - 1));
  const carD = carPos.clone().sub(tm.point(ic, 0)).dot(tm.point(ic, 1).sub(tm.point(ic, 0)));
  if (Math.abs(carD) > Math.abs(wall(carD))) return p; // in the pit lane, outside the circuit walls
  if (Math.abs(d) > Math.abs(wall(d))) p.addScaledVector(side, wall(d) - d);
  p.y = Math.max(p.y, c.y + 1.2);
  return p;
}

// ---------- Frame ----------
let lastStepT = 0;
const shadeAt = new THREE.Vector3(); // from a seat, the shadows are drawn round the piece of track you are looking at
function step(dt) {
  if (clock.playing) clock.t = Math.min(race.duration, clock.t + dt * clock.speed);
  const t = clock.t, f = race.frameAt(t)[0];
  race.drivers.forEach((d, ci) => {
    const p = race.pose(ci, t), car = cars[ci];
    const next = W(p.x, p.y, p.z), simStep = clock.playing ? dt * clock.speed : 0;
    car.userData.vel = simStep > 0 ? next.clone().sub(car.position).divideScalar(simStep) : (car.userData.vel || new THREE.Vector3());
    car.position.copy(next); car.position.y += crew.lift(ci, t);
    const h = p.heading ?? lastHeading[ci];
    let dh = h - lastHeading[ci]; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    car.rotation.set(-(p.roll || 0), h, p.pitch, 'YZX'); lastHeading[ci] = h; // nose up and down with the road
    car.visible = !race.retired(ci, t); // a retired car is wheeled away, or into its garage if it stopped in the pits
    const home = !car.visible && crew.parked(ci); if (home) { car.visible = true; car.position.copy(home.position); car.rotation.set(0, home.heading, 0, 'YZX'); }
    const simDt = clock.playing ? dt * clock.speed : 0, c = race.cars[ci];
    updateCar(car, c.speed[f], c.brake[f], simDt, simDt > 0 ? dh / simDt : 0, compoundAt(ci, t), c.throttle[f], t);
  });
  sparks.update(t, clock.playing ? dt * clock.speed : 0, cars, f, world.flood.uNight.value);
  const dir = updateSky(mode === 'overview' || mode === 'stand' ? meta.raceStart - 900 : t);
  const focus = mode === 'seat' && seat ? shadeAt.set(0, 0, -62).applyQuaternion(camera.quaternion).add(seat.eye) : mode === 'overview' || mode === 'stand' ? currentTarget : carWorld(mode === 'tv' ? director.focus : follow);
  sun.position.copy(focus).addScaledVector(dir, 600); sun.target.position.copy(focus);
  updateCamera(dt, t); crew.update(t, camera, world.flood.uNight.value);
  for (const c of cars) if (c.userData.pilot) c.userData.pilot.visible = mode !== 'onboard' || c !== cars[follow]; // you are the driver
  audio.update(dt, {
    t, playing: clock.playing, speed: clock.speed, mode, camera, cars, follow,
    standId: mode === 'seat' && seat ? seat.stand.id : nearestStand(),
    stops: crew.stops, heard: mode === 'tv' ? { ci: director.focus, inside: director.shot.board, far: director.shot.heli && !director.shot.board } : mode === 'onboard' || mode === 'tcam' ? { ci: follow, inside: true } : mode === 'chase' ? { ci: follow } : null,
    engine: (ci) => { // between two samples the revs climb steadily, but a gear change is a jump
      const c = race.cars[ci], [i, u] = race.frameAt(t), n = Math.min(i + 1, race.frames - 1), shift = c.gear[i] !== c.gear[n], k = shift ? +(u > 0.5) : u, mix = (a) => a[i] + (a[n] - a[i]) * k;
      return { rpm: mix(c.rpm), gear: c.gear[u > 0.5 ? n : i], throttle: Math.min(1, (c.throttle[i] + (c.throttle[n] - c.throttle[i]) * u) / 100), brake: c.brake[i] ? 1 : 0, speed: c.speed[i] + (c.speed[n] - c.speed[i]) * u };
    },
    radioFor: (num) => (mode === 'tv' ? race.order(t).slice(0, 3).some((ci) => race.drivers[ci].number === num) : race.drivers[follow].number === num),
  });
  updateCrowds(dt, t);
  const jumped = Math.abs(t - lastStepT) > 1.5; lastStepT = t;
  for (const p of fireworks.update(t, verFinish, renderer.domElement.height, jumped || !clock.playing)) audio.boom(p, camera.position);
  if (mode === 'overview') for (const st of stands) { const v = st.center.clone().project(camera); const half = st.tag.offsetWidth / 2 + 6; st.tag.style.left = `${THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * innerWidth, half, innerWidth - half)}px`; st.tag.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight - 6}px`; }
  if (!$('controls').classList.contains('hidden')) {
    $('timeline').value = t; $('playBtn').textContent = clock.playing ? '❚❚' : '▶';
    $('lapLabel').textContent = t < meta.raceStart ? 'Formation' : `Lap ${leaderLap(t)} / ${meta.session.laps}`;
    if ((idleTimer -= dt) <= 0) $('controls').classList.add('idle');
  }
  if (mode !== 'tv') seePast(-1);
  { // Only the broadcast's own cameras have a long lens: the car they follow is sharp, the rest less so.
    const shot = mode === 'tv' ? director.shot : null, at = shot && cars[shot.focus].position.distanceTo(camera.position), open = shot && !shot.board ? (shot.heli ? 0.02 : shot.pit ? 0.012 : 0.06) : 0;
    longLens.set(open, at || 100); wire.value.set(open, at || 100);
  }
  surroundings.update(camera, world.flood.uNight.value, renderer.domElement.height); motion.dt = dt; lens.uniforms.uTime.value = performance.now() / 1000 % 100; lens.uniforms.uAspect.value = camera.aspect;
  if (quality === 'high') composer.render(dt); else renderer.render(scene, camera);
}

// Models, textures and shaders are only sent to the graphics card the first time they are drawn, which stutters
// when a stand, a building or a car first comes into view mid-race. Draw everything once into a tiny off-screen
// picture instead, while a menu is up: hidden and out-of-view things included.
const warmTarget = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
function warm(roots = [scene]) {
  const hidden = [], culled = [], lods = [];
  for (const root of roots) root.traverse((o) => {
    if (!o.visible) { hidden.push(o); o.visible = true; }
    if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
    if (o.isLOD && o.autoUpdate) { lods.push(o); o.autoUpdate = false; } // or it hides its close-up model again as it is drawn
  });
  const target = renderer.getRenderTarget();
  renderer.setRenderTarget(warmTarget); renderer.render(scene, camera);
  // The ambient-shading pass draws everything a second time with one plain material.
  renderer.setRenderTarget(gtao.normalRenderTarget); scene.overrideMaterial = gtao.normalMaterial; renderer.render(scene, camera); scene.overrideMaterial = null;
  renderer.setRenderTarget(target);
  for (const o of hidden) o.visible = false;
  for (const o of culled) o.frustumCulled = true;
  for (const o of lods) o.autoUpdate = true;
}

// Smooth comes before sharp. When something else is busy on the graphics card and frames start to run late, draw
// the picture a little smaller (it is scaled up to the window) and go back to full size once there is room.
const pace = { scale: 1, late: 0, early: 0, wait: 3 }; resize();
function keepPace(ms) {
  if (quality !== 'high' || document.hidden || ms > 250) return;
  const dt = ms / 1000; if ((pace.wait -= dt) > 0) return;
  pace.mean = (pace.mean ?? ms) + (ms - (pace.mean ?? ms)) * Math.min(1, dt * 2.5);
  pace.late = pace.mean > 15 ? pace.late + dt : 0; pace.early = pace.mean < 10.5 ? pace.early + dt : 0;
  const want = pace.late > 1 ? Math.max(0.6, pace.scale - 0.14) : pace.early > 12 ? Math.min(1, pace.scale + 0.1) : pace.scale;
  if (want === pace.scale) return;
  pace.scale = want; pace.late = pace.early = 0; pace.wait = 1.5; pace.mean = undefined; resize();
}
let last = performance.now();
renderer.setAnimationLoop(() => { const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); keepPace(now - last); last = now; step(dt); });

// Test hook: the in-app browser pane doesn't run animation frames, so tests step time by hand.
window.__replay = { crew, surroundings, scenery, composer,
  advance(seconds, fps = 30) { for (let k = 0; k < Math.max(1, Math.round(seconds * fps)); k++) step(1 / fps); },
  state: () => ({ t: clock.t, mode, playing: clock.playing, tPass, stands: stands.map((s) => s.id) }),
  openStand: (id) => openStand(stands.find((s) => s.id === id)),
  sit: (id, row, s) => sit(stands.find((x) => x.id === id), row, s),
  start: (k) => document.querySelector(`[data-start="${k}"]`).click(),
  setMode, clock, race, camera, cars, stands, audio, follow: (ci) => (follow = ci), passes: composer.passes, orbit, scene, renderer, tm, director, tvCams, sight, warm, pace, motion, lens, longLens, gtao, bloom,
};

$('loadbar').style.width = '100%';
warm();
$('loading').classList.add('hidden');
const o = overviewPose(); setCamera(o.pos.clone().add(new THREE.Vector3(0, 800, 0)), o.target, o.fov);
showOverview();
