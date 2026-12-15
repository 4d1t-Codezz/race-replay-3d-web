// What lies between a grandstand and the back of the barrier: a paved walkway along the foot of the stand, a kerb,
// a service road with painted edges, and the handrail in front of the first row.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { W, asphaltMaterial, canvasTexture, applyFloodMask } from './world.js';

const STEP = 3, WALK = 3.2, WALL_BACK = 0.55, MAX_GAP = 45, MIN_GAP = 1.5, RAIL_Y = 1.05;

export function forecourtMaterials(flood) {
  const road = asphaltMaterial(0.1);
  // Concrete slabs 0.6 m square, each a slightly different shade, with sand in the joints.
  const slabs = canvasTexture(512, (c, s) => {
    const n = 8, q = s / n;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const v = 138 + ((a * 37 + b * 61) % 23) - 11; c.fillStyle = `rgb(${v},${v - 5},${v - 14})`; c.fillRect(a * q, b * q, q, q);
      c.strokeStyle = 'rgba(70,64,54,.75)'; c.lineWidth = 2.5; c.strokeRect(a * q, b * q, q, q);
    }
    for (let k = 0; k < 5000; k++) { c.fillStyle = `rgba(${k % 2 ? '255,250,240' : '40,36,30'},.06)`; c.fillRect((k * 97.3) % s, (k * 53.9 + k * k * 0.013) % s, 2, 2); }
  });
  const walk = new THREE.MeshStandardMaterial({ map: slabs, color: 0xb4b0a8, roughness: 0.9 });
  const kerb = new THREE.MeshStandardMaterial({ color: 0x9c9a94, roughness: 0.9 });
  const paint = new THREE.MeshStandardMaterial({ color: 0xb98a1c, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashes = canvasTexture(64, (c, s) => { c.clearRect(0, 0, s, s); c.fillStyle = '#fff'; c.fillRect(0, 0, s, s * 0.4); });
  const dash = new THREE.MeshStandardMaterial({ map: dashes, color: 0xb9b8b2, alphaTest: 0.5, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa9adb2, roughness: 0.45, metalness: 0.7 });
  for (const m of [road, walk, kerb, paint, dash, steel]) { m.side = THREE.DoubleSide; applyFloodMask(m, flood, 0.5); }
  return { road, walk, kerb, paint, dash, steel };
}

// Distance from the front edge of the stand to the back of the nearest barrier, every STEP metres along it.
function gaps(tm, inv, len) {
  const n = Math.max(2, Math.round(len / STEP)) + 1, out = new Array(n).fill(Infinity), x0 = -len / 2, dx = len / (n - 1);
  let last = null;
  for (const [side, ro] of [[1, tm.runoff.left], [-1, tm.runoff.right]]) { last = null; for (let k = 0; k <= tm.n; k++) {
    const i = k % tm.n, q = tm.point(i, side * (tm.hw[i] + ro[i] + WALL_BACK)).applyMatrix4(inv);
    if (last && q.z < 0 && last.z < 0 && q.z > -80) {
      const a = Math.min(q.x, last.x), b = Math.max(q.x, last.x);
      for (let j = Math.max(0, Math.ceil((a - x0) / dx)); j < n && x0 + j * dx <= b; j++) { const t = b > a ? (x0 + j * dx - last.x) / (q.x - last.x) : 0; out[j] = Math.min(out[j], -(last.z + (q.z - last.z) * t)); }
    }
    last = q;
  } }
  return { n, x0, dx, gap: out };
}

export function forecourt(tm, matrix, len, rise, heightAt, mats) {
  const g = new THREE.Group(), inv = matrix.clone().invert(), { n, x0, dx, gap } = gaps(tm, inv, len), v = new THREE.Vector3();
  const ground = (x, z) => { v.set(x, 0, z).applyMatrix4(matrix); v.y = heightAt(v.x, -v.z); return v.applyMatrix4(inv).y; };
  const ok = gap.map((d) => d >= MIN_GAP && d <= MAX_GAP);
  // A band along the stand between two distances from it, laid over the ground. uv is in metres times `scale`.
  const band = (from, to, lift, scale, mat) => {
    const pos = [], uv = [], idx = [], cols = 9;
    for (let j = 0; j < n; j++) for (let c = 0; c < cols; c++) {
      const a = ok[j] ? from(gap[j]) : 0, b = ok[j] ? to(gap[j]) : 0, z = a + (b - a) * (c / (cols - 1)), x = x0 + j * dx;
      pos.push(x, (ok[j] ? ground(x, -z) : 0) + lift, -z); uv.push(z * scale[0], x * scale[1]);
      if (j && c && ok[j] && ok[j - 1]) { const D = j * cols + c, C = D - 1, B = D - cols, A = B - 1; idx.push(A, B, C, B, D, C); }
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    if (geo.attributes.normal.getY(0) < 0 || geo.attributes.normal.getY(idx[0]) < 0) { for (let k = 0; k < idx.length; k += 3) [idx[k], idx[k + 1]] = [idx[k + 1], idx[k]]; geo.setIndex(idx); geo.computeVertexNormals(); }
    const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; g.add(mesh);
  };
  const walk = (d) => Math.min(WALK, d * 0.45);
  band(() => -0.2, walk, 0.16, [1 / 4.8, 1 / 4.8], mats.walk);
  band(walk, (d) => walk(d) + 0.16, 0.165, [1, 1], mats.kerb);
  band((d) => walk(d) + 0.15, (d) => d, 0.05, [1 / 15, 1 / 3], mats.road);
  band((d) => walk(d) + 0.45, (d) => walk(d) + 0.57, 0.062, [1, 1], mats.paint);
  band((d) => Math.max(walk(d) + 0.6, d - 0.75), (d) => Math.max(walk(d) + 0.6, d - 0.63), 0.062, [1, 1], mats.paint);

  // Wide enough for two lanes: a broken line down the middle, 3 m in every 7.5.
  const middle = (d, o) => (d - walk(d) > 9 ? (d + walk(d)) / 2 + o : d);
  band((d) => middle(d, -0.06), (d) => middle(d, 0.06), 0.062, [1, 1 / 7.5], mats.dash);

  // Handrail along the front of the first row.
  const parts = [], tube = (r, l, rot, x, y, z) => { const t = new THREE.CylinderGeometry(r, r, l, 6, 1, true); if (rot) t.rotateZ(Math.PI / 2); t.translate(x, y, z); parts.push(t); };
  for (const h of [0.35, 0.7, RAIL_Y]) tube(h === RAIL_Y ? 0.026 : 0.016, len, true, 0, rise + h, 0.06);
  const posts = Math.round(len / 2); for (let k = 0; k <= posts; k++) tube(0.024, RAIL_Y, false, -len / 2 + (k * len) / posts, rise + RAIL_Y / 2, 0.06);
  const rail = new THREE.Mesh(mergeGeometries(parts), mats.steel); rail.castShadow = true; g.add(rail);
  return g;
}

// A moulded seat: one curved shell, dished across, with rounded shoulders, on a steel leg.
export function seatShell(width) {
  const side = [[-0.23, 0.40], [-0.2, 0.425], [-0.08, 0.425], [0.06, 0.42], [0.14, 0.43], [0.19, 0.47], [0.215, 0.54], [0.235, 0.66], [0.255, 0.78], [0.262, 0.83], [0.275, 0.835]];
  const wide = [0.9, 1, 1, 1, 1, 1, 1, 1, 0.97, 0.86, 0.8], across = 6, pos = [], idx = [];
  side.forEach(([z, y], a) => { for (let c = 0; c <= across; c++) {
    const u = (c / across) * 2 - 1, dish = 0.03 * u ** 4, flat = a < 5 ? 1 : 0;
    pos.push(u * width * 0.5 * wide[a], y + dish * flat, z - dish * (1 - flat));
    if (a && c) { const D = a * (across + 1) + c, C = D - 1, B = D - across - 1, A = B - 1; idx.push(A, C, B, B, C, D); }
  } });
  const shell = new THREE.BufferGeometry(); shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); shell.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2)); shell.setIndex(idx); shell.computeVertexNormals();
  const leg = new THREE.BoxGeometry(0.045, 0.4, 0.12); leg.translate(0, 0.21, 0.02);
  return mergeGeometries([shell, leg]);
}
