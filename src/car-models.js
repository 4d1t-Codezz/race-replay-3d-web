// Real 2026 cars (Tyler_Dave's CC-BY models from Sketchfab, optimised into public/cars/).
// Each model is flattened into the car frame (+X forward, +Y up, ground at y = 0), and its combined
// wheel meshes are split into four wheels so they can spin and the fronts can steer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addRearLights } from './cars.js';
import { makeDriver } from './driver.js';

const FILE_FOR_TEAM = {
  McLaren: 'mclaren', 'Red Bull Racing': 'redbull', Audi: 'audi', Mercedes: 'mercedes', Ferrari: 'ferrari',
  Cadillac: 'cadillac', 'Haas F1 Team': 'haas', 'Aston Martin': 'aston', Williams: 'williams',
  Alpine: 'williams', 'Racing Bulls': 'redbull', // no free model yet: repainted relatives (below)
};
const REPAINT = { Alpine: { paint: '#1565c8', trim: '#ff6fb5' }, 'Racing Bulls': { paint: '#f3f4f6', trim: '#2246e6' } };
const WHEEL = /wheel_hub|_wheel\b|sidewall|discs|tyre|tire|tread|\brim/i, NOT_WHEEL = /steer/i;
const LOD_DISTANCE = 140;

// The models' dark paint is close to pure black, where the real cars are navy, gunmetal or deep green once the
// lamps are on them. This much colour (linear light) goes into the darkest parts of each team's paint.
const DARK_PAINT = {
  redbull: [0.008, 0.012, 0.072], williams: [0.006, 0.02, 0.11], mercedes: [0.016, 0.019, 0.021], aston: [0.004, 0.03, 0.026], cadillac: [0.017, 0.018, 0.02],
  haas: [0.016, 0.016, 0.017], mclaren: [0.018, 0.018, 0.02], audi: [0.017, 0.018, 0.02], ferrari: [0.012, 0.004, 0.004],
};
const PAINTED = /paint|chasis|chassis/i, CARBON = /carbon|detail/i;
function liveried(root, team) {
  const seen = new Set();
  root.traverse((o) => {
    const m = o.material; if (!o.isMesh || seen.has(m)) return; seen.add(m);
    const painted = PAINTED.test(m.name); if (!painted && !CARBON.test(m.name)) return;
    deepen(m, painted ? DARK_PAINT[team] : [0.011, 0.012, 0.013]);
    if (painted && m.isMeshPhysicalMaterial) { m.clearcoat = 0.7; m.clearcoatRoughness = 0.1; m.roughness = Math.max(m.roughness, 0.34); } // satin under lacquer: the lamps draw the shape of the car along it
  });
}
function deepen(m, rgb) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uDeep = { value: new THREE.Vector3(...rgb) };
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uDeep;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb += uDeep * (1.0 - smoothstep(0.0, 0.09, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b) * 0.8)));');
  };
  m.customProgramCacheKey = () => 'deep';
}

// Where the driver sits: the back of the seat belts and the middle of the steering wheel.
const BELTS = /cinture/i, STEERING = /steeringwheel|_sw\b|sw_handles/i;
function findSeat(root) {
  const belts = new THREE.Box3(), wheel = new THREE.Box3(), box = new THREE.Box3();
  for (const m of root.children) { const n = m.material?.name || ''; if (!BELTS.test(n) && !STEERING.test(n)) continue; box.setFromBufferAttribute(m.geometry.attributes.position); (BELTS.test(n) ? belts : wheel).union(box); }
  const x0 = belts.isEmpty() ? 0 : belts.min.x;
  return { x0, wheel: wheel.isEmpty() ? { x: x0 + 0.68, y: 0.61 } : { x: (wheel.min.x + wheel.max.x) / 2, y: (wheel.min.y + wheel.max.y) / 2 } };
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// Compressed (meshopt-quantised) attributes are small normalised integers; expand them to floats so
// transforms can be baked into them without clamping.
function toFloat(geo) {
  for (const [name, a] of Object.entries(geo.attributes)) {
    if (a.array instanceof Float32Array && !a.normalized) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    geo.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  return geo;
}

// Bakes every mesh's world transform into its geometry so the car is one flat, predictable group.
function flatten(scene) {
  const root = new THREE.Group(), turn = new THREE.Matrix4().makeRotationY(Math.PI / 2); // model faces +Z; ours +X
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const o of meshes) {
    const g = toFloat(o.geometry.clone()); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(turn, o.matrixWorld));
    const m = new THREE.Mesh(g, o.material); m.name = o.material?.name || o.name; m.castShadow = true; m.receiveShadow = true;
    root.add(m);
  }
  const box = new THREE.Box3().setFromObject(root);
  for (const m of root.children) m.geometry.translate(0, -box.min.y, 0);
  return root;
}

// Splits a mesh that holds all four wheels into one mesh per corner, each centred on its hub.
function splitWheels(root) {
  const corners = new Map(); // key 'FL' etc. -> list of meshes
  for (const m of [...root.children]) {
    const name = m.material?.name || ''; if (!WHEEL.test(name) || NOT_WHEEL.test(name)) continue;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, pos = g.attributes.position;
    const tris = { FL: [], FR: [], RL: [], RR: [] };
    for (let t = 0; t < pos.count; t += 3) {
      const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3, cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
      tris[(cx > 0 ? 'F' : 'R') + (cz < 0 ? 'L' : 'R')].push(t);
    }
    for (const [key, list] of Object.entries(tris)) {
      if (!list.length) continue;
      const part = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) {
        const arr = new attr.array.constructor(list.length * 3 * attr.itemSize);
        list.forEach((t, k) => { for (let v = 0; v < 3; v++) for (let c = 0; c < attr.itemSize; c++) arr[(k * 3 + v) * attr.itemSize + c] = attr.array[(t + v) * attr.itemSize + c]; });
        part.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize, attr.normalized));
      }
      if (!corners.has(key)) corners.set(key, []);
      corners.get(key).push(new THREE.Mesh(part, m.material));
    }
    root.remove(m);
  }
  for (const [key, meshes] of corners) {
    // The front wheels lean in at the top (camber), and their axle leans with them. Turned about a level axle
    // a leaning wheel wobbles, so find the real one: the direction the wheel is thinnest in.
    const axle = axleOf(meshes), level = new THREE.Quaternion().setFromUnitVectors(axle, new THREE.Vector3(0, 0, 1));
    for (const m of meshes) m.geometry.applyQuaternion(level);
    const box = new THREE.Box3(); for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); }
    const c = box.getCenter(new THREE.Vector3()), lean = level.clone().invert();
    const pivot = new THREE.Group(); pivot.position.copy(c).applyQuaternion(lean); pivot.name = 'pivot_' + key; pivot.userData.front = key[0] === 'F';
    const camber = new THREE.Group(); camber.quaternion.copy(lean); pivot.add(camber);
    const spin = new THREE.Group(); spin.name = 'spin_' + key; camber.add(spin);
    for (const m of meshes) { m.geometry.translate(-c.x, -c.y, -c.z); m.castShadow = true; spin.add(m); }
    root.add(pivot);
  }
  return root;
}

// The axis of a wheel from its surface: the direction its area is spread out least in (a round, flat thing).
function axleOf(meshes) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), pts = [], mean = new THREE.Vector3(); let sum = 0;
  for (const m of meshes) {
    const p = m.geometry.attributes.position;
    for (let t = 0; t < p.count; t += 3) {
      a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
      const area = n.subVectors(b, a).cross(c.clone().sub(a)).length(), mid = a.clone().add(b).add(c).divideScalar(3);
      pts.push([mid, area]); mean.addScaledVector(mid, area); sum += area;
    }
  }
  mean.divideScalar(sum);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const [q, w] of pts) { const d = [q.x - mean.x, q.y - mean.y, q.z - mean.z]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (w / sum) * d[i] * d[j]; }
  // Power iteration on (trace - C), whose largest direction is C's smallest.
  const tr = C[0][0] + C[1][1] + C[2][2], v = new THREE.Vector3(0, 0, 1), o = new THREE.Vector3();
  for (let k = 0; k < 200; k++) {
    o.set(tr * v.x - C[0][0] * v.x - C[0][1] * v.y - C[0][2] * v.z, tr * v.y - C[1][0] * v.x - C[1][1] * v.y - C[1][2] * v.z, tr * v.z - C[2][0] * v.x - C[2][1] * v.y - C[2][2] * v.z);
    v.copy(o).normalize();
  }
  return v.z < 0 ? v.negate() : v;
}

export async function loadCarModels(base, teams, onProgress) {
  const files = [...new Set(teams.map((t) => FILE_FOR_TEAM[t]).filter(Boolean))];
  const templates = {};
  let done = 0;
  await Promise.all(files.map(async (f) => {
    const [hi, lo] = await Promise.all([loader.loadAsync(`${base}cars/${f}.glb`), loader.loadAsync(`${base}cars/${f}-lod.glb`)]);
    const body = flatten(hi.scene), seat = findSeat(body), t = templates[f] = { hi: splitWheels(body), lo: flatten(lo.scene), seat };
    liveried(t.hi, f); liveried(t.lo, f);
    t.shade = shadowShape(t.lo);
    for (const o of [t.hi, t.lo]) o.traverse((m) => { m.castShadow = false; }); // the simple shape casts for both
    onProgress?.(++done / files.length);
  }));
  return templates;
}

// One plain shape per car for the shadow map, from the simple model: a car's 30 detailed parts, 22 times over,
// were most of what the graphics card drew each frame, for a shadow nobody could tell apart from this one.
function shadowShape(lo) {
  return mergeGeometries(lo.children.map((m) => {
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, out = new THREE.BufferGeometry();
    out.setAttribute('position', g.attributes.position.clone()); return out;
  }));
}
const shadeMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
function shadowCaster(shape) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', shape.attributes.position);
  const m = new THREE.Mesh(g, shadeMat); m.castShadow = true; m.name = 'shade';
  // Drawn in the shadow map only: empty whenever the picture itself is being drawn.
  m.onBeforeRender = () => g.setDrawRange(0, 0); m.onBeforeShadow = () => g.setDrawRange(0, Infinity);
  return m;
}

function repaint(obj, scheme) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const n = (o.material?.name || '').toLowerCase();
    if (/decal|number|_color/.test(n)) { o.visible = false; return; }
    if (/paint/.test(n)) { o.material = o.material.clone(); o.material.map = null; o.material.color.set(scheme.paint); }
    else if (/detail/.test(n)) { o.material = o.material.clone(); o.material.map = null; o.material.color.set(scheme.trim); }
  });
}

// Puts the real model for this driver's team into an existing car group (replacing the stand-in).
export function fitCar(car, driver, templates) {
  const t = templates[FILE_FOR_TEAM[driver.team]];
  if (!t) return false;
  const hi = t.hi.clone(true), lo = t.lo.clone(true);
  if (REPAINT[driver.team]) { repaint(hi, REPAINT[driver.team]); repaint(lo, REPAINT[driver.team]); }
  // Each car gets its own brake-disc material so discs can glow independently.
  const discMat = new THREE.MeshStandardMaterial({ color: 0x2a2220, emissive: 0xff4a10, emissiveIntensity: 0, metalness: 0.6, roughness: 0.4 });
  const wheels = [], steer = [];
  hi.traverse((o) => {
    if (o.name.startsWith('spin_')) wheels.push(o);
    if (o.name.startsWith('pivot_') && o.userData.front) steer.push(o);
    if (o.isMesh && /discs/i.test(o.material?.name || '')) o.material = discMat;
  });
  const lod = new THREE.LOD(); lod.addLevel(hi, 0); lod.addLevel(lo, LOD_DISTANCE);
  const pilot = makeDriver(driver, t.seat);
  car.clear(); car.add(lod, shadowCaster(t.shade), pilot);
  const box = new THREE.Box3().setFromObject(hi);
  car.userData = { wheels, steer, discMat, model: true, seat: t.seat, pilot, rearLight: addRearLights(car, box.min.x + 0.06, 0.95) };
  return true;
}
