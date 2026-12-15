// What you see through the open garage doors: a lit room per team with tool cabinets along the back, tire stacks,
// the overhead gantry with its screens, and strip lights. One mesh; its light is worked out here once, because the
// ceiling lights (not the sky) light a garage and they never move.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const DOOR = { offset: 4.7, half: 3.9, height: 3.5 };
const DEEP = 7.5, TALL = 3.95, HALF = 9.35, COMPOUNDS = [0xd6252b, 0xe7c21c, 0xe4e4e0];

// frames: [{ matrix, color }], local x along the lane, y up from the floor, z into the garage.
export function garageInteriors(frames) {
  const parts = [], v = new THREE.Vector3(), nrm = new THREE.Vector3();
  let frame = null;
  const add = (geo, col, glow = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, N = g.attributes.normal, C = new Float32Array(P.count * 3), c = new THREE.Color(col);
    for (let k = 0; k < P.count; k++) {
      v.fromBufferAttribute(P, k); nrm.fromBufferAttribute(N, k);
      const face = nrm.y > 0.5 ? 1 : nrm.y < -0.5 ? 0.3 : nrm.z < -0.5 ? 0.78 : 0.58; // lit from above, and a little from the door
      const corner = 0.72 + 0.28 * Math.min(1, v.y / 1.2), l = glow || face * corner * (0.8 + 0.2 * Math.cos((v.z / DEEP) * 2.2));
      C[k * 3] = c.r * l; C[k * 3 + 1] = c.g * l; C[k * 3 + 2] = c.b * l;
    }
    g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.deleteAttribute('uv'); g.applyMatrix4(frame); parts.push(g);
  };
  const box = (w, h, d, x, y, z, col, glow) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y + h / 2, z); add(g, col, glow); };
  const tube = (r, h, x, y, z, col, open = false) => { const g = new THREE.CylinderGeometry(r, r, h, 18, 1, open); g.translate(x, y + h / 2, z); add(g, col); };

  frames.forEach(({ matrix, color }, team) => {
    frame = matrix; const tint = new THREE.Color(color), deep = tint.clone().multiplyScalar(0.55), rnd = (k) => { const s = Math.sin((team + 1) * 91.7 + k * 37.3) * 4375.5; return s - Math.floor(s); };
    // The room: painted floor, white panelled walls with a team-color band, dark ceiling.
    for (let a = 0; a < 6; a++) for (let b = 0; b < 3; b++) box((2 * HALF) / 6 - 0.015, 0.03, DEEP / 3 - 0.015, -HALF + ((a + 0.5) * 2 * HALF) / 6, 0, ((b + 0.5) * DEEP) / 3, (a + b) % 2 ? 0x8b8e91 : 0x84878a);
    box(2 * HALF, 0.035, 0.14, 0, 0, 0.5, tint);
    for (let a = 0; a < 12; a++) { const w = (2 * HALF) / 12, x = -HALF + (a + 0.5) * w; box(w - 0.03, TALL, 0.05, x, 0, DEEP, 0xc9cbcd); box(w - 0.03, 0.95, 0.06, x, 1.95, DEEP - 0.02, a % 4 === 3 ? 0x1b1c1f : tint); }
    for (const s of [-1, 1]) { box(0.06, TALL, DEEP - 0.3, s * HALF, 0, DEEP / 2 + 0.15, 0xb9bbbe); box(0.07, 0.5, DEEP - 0.3, s * (HALF - 0.01), 2.2, DEEP / 2 + 0.15, deep); }
    box(2 * HALF, 0.05, DEEP - 0.1, 0, TALL, DEEP / 2 + 0.05, 0x3a3c40);
    box(0.16, 2.5, DEEP - 2.4, 0, 0, DEEP / 2 + 1.1, 0xc2c4c7); box(0.18, 0.5, DEEP - 2.4, 0, 1.75, DEEP / 2 + 1.1, tint); // screen between the two cars
    for (const s of [-1, 1]) {
      const cx = s * DOOR.offset;
      for (const z of [1.1, 3.1, 5.1]) box(6.6, 0.05, 0.16, cx, TALL - 0.08, z, 0xfff8ea, 1.5);
      // Gantry over the car: a black frame carrying air lines and four screens.
      for (const z of [1.7, 4.5]) box(5.6, 0.2, 0.16, cx, 2.95, z, 0x17181a);
      for (const x of [-2.7, 2.7]) { box(0.14, 0.16, 3, cx + x, 2.97, 3.1, 0x17181a); box(0.07, 0.95, 0.07, cx + x, 3.05, 3.1, 0x17181a); }
      for (let k = 0; k < 4; k++) {
        const x = cx - 1.95 + k * 1.3; box(0.86, 0.52, 0.06, x, 2.4, 1.66, 0x0c0d0f);
        box(0.78, 0.44, 0.01, x, 2.44, 1.62, 0x10243a, 1);
        for (let r = 0; r < 4; r++) box(0.15 + 0.5 * rnd(k * 5 + r + s), 0.03, 0.01, x - 0.02, 2.5 + r * 0.095, 1.61, [0x58d68d, 0xf4d03f, 0x5dade2, 0xe8e8e8][(r + k) % 4], 1.1);
      }
      // Tool cabinets along the back wall, with drawers, a worktop and things left on it.
      for (let k = 0; k < 7; k++) {
        const x = cx - 3.15 + k * 1.05; box(0.98, 0.95, 0.62, x, 0.08, DEEP - 0.42, k % 3 === 1 ? 0x232529 : deep); box(1.02, 0.05, 0.66, x, 1.03, DEEP - 0.42, 0x1a1b1d);
        for (let d = 0; d < 3; d++) box(0.8, 0.025, 0.02, x, 0.3 + d * 0.25, DEEP - 0.74, 0xa9acb0);
        if (rnd(k + s * 9) > 0.35) box(0.25 + 0.4 * rnd(k + 20), 0.15 + 0.3 * rnd(k + 40), 0.3, x, 1.08, DEEP - 0.42, rnd(k + 60) > 0.5 ? 0x2c2e33 : 0xb4b7ba);
      }
      // Tires stacked by compound near the outer wall, and a nose and front wing on its stand beside them.
      for (let k = 0; k < 4; k++) { const x = s * (HALF - 0.6 - 0.82 * (k % 2)), z = 1.5 + 0.85 * Math.floor(k / 2) + 0.1; for (let t = 0; t < 4; t++) { tube(0.36, 0.33, x, 0.04 + t * 0.35, z, 0x17181a); tube(0.365, 0.035, x, 0.09 + t * 0.35, z, COMPOUNDS[(k + team) % 3], true); tube(0.2, 0.012, x, 0.04 + 0.33 + t * 0.35, z, 0x3c3e42); } }
      box(1.9, 0.05, 0.42, s * 3.1, 0.95, 5.2, tint); box(1.9, 0.04, 0.2, s * 3.1, 1.06, 5.3, 0x1a1b1d); for (const x of [-0.95, 0.95]) box(0.03, 0.3, 0.5, s * 3.1 + x, 0.88, 5.2, tint); box(0.5, 0.9, 0.5, s * 3.1, 0.04, 5.2, 0x3a3c40);
    }
  });
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  return { mesh: new THREE.Mesh(mergeGeometries(parts), mat), update(night) { mat.color.setScalar(0.62 + 0.28 * night); } };
}
