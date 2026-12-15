// Spectators: seated people built from body parts (skin, shirt, trousers, hair, shoes), drawn as one
// instanced mesh per stand. Each person gets their own clothes and skin tone, turns their head to follow
// the nearest car, and throws their arms up when something happens near their stand.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Light under the grandstand roofs after dark (the floodlights are aimed at the track, not the seats).
export const standLight = { value: 0 };
const SKIN = 0, SHIRT = 1, PANTS = 2, HAIR = 3, SHOE = 4;
const LEFT_ARM = 1, RIGHT_ARM = 2, HEAD = 4;

function tag(geo, part, rig = 0) {
  const g = geo, n = g.attributes.position.count;
  g.deleteAttribute('uv');
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
  g.setAttribute('aRig', new THREE.Float32BufferAttribute(new Float32Array(n).fill(rig), 1));
  return g;
}
function limb(r, a, b, radial) {
  const g = new THREE.CapsuleGeometry(r, a.distanceTo(b), 2, radial);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// A seated adult facing +Z, origin on the seat surface. `radial` sets the detail level.
function personGeometry(radial) {
  const parts = [];
  for (const s of [1, -1]) {
    parts.push(tag(limb(0.075, V(0.1 * s, 0.09, 0), V(0.11 * s, 0.11, 0.42), radial), PANTS));
    parts.push(tag(limb(0.058, V(0.11 * s, 0.11, 0.43), V(0.11 * s, -0.34, 0.47), radial), PANTS));
    const shoe = new THREE.BoxGeometry(0.1, 0.08, 0.25); shoe.translate(0.11 * s, -0.4, 0.52); parts.push(tag(shoe, SHOE));
    const arm = s > 0 ? LEFT_ARM : RIGHT_ARM;
    parts.push(tag(limb(0.052, V(0.2 * s, 0.5, -0.02), V(0.24 * s, 0.27, 0.06), radial), SHIRT, arm));
    parts.push(tag(limb(0.042, V(0.24 * s, 0.27, 0.06), V(0.15 * s, 0.2, 0.3), radial), SKIN, arm));
    const hand = new THREE.SphereGeometry(0.045, radial, Math.max(3, radial >> 1)); hand.translate(0.14 * s, 0.19, 0.34); parts.push(tag(hand, SKIN, arm));
  }
  const torso = new THREE.CapsuleGeometry(0.15, 0.36, 2, radial); torso.scale(1.18, 1, 0.72); torso.translate(0, 0.33, -0.02);
  parts.push(tag(torso, SHIRT));
  parts.push(tag(limb(0.05, V(0, 0.56, -0.02), V(0, 0.68, -0.01), radial), SKIN, HEAD));
  const head = new THREE.SphereGeometry(0.1, radial + 2, radial); head.scale(0.88, 1.12, 1); head.translate(0, 0.78, 0);
  parts.push(tag(head, SKIN, HEAD));
  const hair = new THREE.SphereGeometry(0.106, radial + 2, radial, 0, Math.PI * 2, 0, Math.PI * 0.52); hair.scale(0.9, 1.12, 1.02); hair.rotateX(-0.35); hair.translate(0, 0.8, -0.012);
  parts.push(tag(hair, HAIR, HEAD));
  const nose = new THREE.ConeGeometry(0.018, 0.04, 4); nose.rotateX(Math.PI / 2); nose.translate(0, 0.77, 0.1); parts.push(tag(nose, SKIN, HEAD));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}
// The same person as seven boxes, for the far side of the circuit.
function farGeometry() {
  const box = (w, h, d, x, y, z, part, rig = 0) => { const g = new THREE.BoxGeometry(w, h, d).toNonIndexed(); g.translate(x, y, z); return tag(g, part, rig); };
  return mergeGeometries([
    box(0.36, 0.14, 0.5, 0, 0.1, 0.2, PANTS), box(0.3, 0.42, 0.12, 0, -0.14, 0.46, PANTS),
    box(0.4, 0.5, 0.22, 0, 0.36, -0.02, SHIRT),
    box(0.1, 0.34, 0.12, 0.24, 0.36, 0.06, SHIRT, LEFT_ARM), box(0.1, 0.34, 0.12, -0.24, 0.36, 0.06, SHIRT, RIGHT_ARM),
    box(0.18, 0.2, 0.2, 0, 0.74, 0, SKIN, HEAD), box(0.19, 0.08, 0.21, 0, 0.87, -0.01, HAIR, HEAD),
  ]);
}
let HI = null, LO = null, FAR = null;

const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const SKINS = ['#f1c7a5', '#e0ac85', '#c68863', '#a86b47', '#8d5524', '#5c3a21', '#f6d3b8', '#d49b74'];
const HAIRS = ['#1a1410', '#2b1d14', '#3b2717', '#5a3b22', '#8a6a3f', '#b8955a', '#6e6e6e', '#1a1410'];
const CAPS = ['#ff8000', '#1e2a5a', '#dc0000', '#111111', '#ffffff', '#00a19c'];
const SHIRTS = ['#ff8000', '#ff8000', '#ff8000', '#1e2a5a', '#1e2a5a', '#1e2a5a', '#dc0000', '#dc0000', '#111111', '#111111', '#f4f4f4', '#f4f4f4', '#00a19c', '#5b6770', '#2f4f7f', '#c9b28d', '#7a1f2b', '#2e6b3a', '#e8d84a'];
const PANTS_C = ['#1e2433', '#2b2f38', '#3b4a63', '#c2b49a', '#111111', '#4a4a4a', '#55606e'];

// Builds the crowd for one stand from seat transforms. Returns an object the stand and the frame loop use.
export function makeCrowd(seats, timeUniform) {
  HI ||= personGeometry(8); LO ||= personGeometry(4); FAR ||= farGeometry();
  const n = seats.length;
  const attr = (k) => new THREE.InstancedBufferAttribute(new Float32Array(n * k), k);
  const shirt = attr(3), pants = attr(3), skin = attr(3), hair = attr(3), phase = attr(1);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const kandura = Math.random() < 0.08; // local fans in a white kandura and ghutra
    c.set(kandura ? '#f7f7f2' : pick(SHIRTS)).toArray(shirt.array, i * 3);
    c.set(kandura ? '#f7f7f2' : pick(PANTS_C)).toArray(pants.array, i * 3);
    c.set(pick(SKINS)).toArray(skin.array, i * 3);
    c.set(kandura ? '#f2f2f2' : Math.random() < 0.3 ? pick(CAPS) : pick(HAIRS)).toArray(hair.array, i * 3);
    phase.array[i] = Math.random();
  }
  const uniforms = { uTime: timeUniform, uExcite: { value: 0.1 }, uFocus: { value: new THREE.Vector3() }, uStandLight: standLight };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute float aRig; attribute vec3 iShirt; attribute vec3 iPants; attribute vec3 iSkin; attribute vec3 iHair; attribute float iPhase;
        uniform float uTime; uniform float uExcite; uniform vec3 uFocus; varying vec3 vPartColor;
        vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); }
        vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPartColor = aPart < 0.5 ? iSkin : aPart < 1.5 ? iShirt : aPart < 2.5 ? iPants : aPart < 3.5 ? iHair : vec3(0.04);
        // Nobody in a grandstand sits still. Each person has their own slow clock; every few seconds it
        // deals them something to do: clap, hold a phone up, wave, point, or just shift in the seat.
        float period = 5.0 + 6.0 * fract(iPhase * 7.31), clock = uTime / period + iPhase * 13.0, turn = floor(clock), f = fract(clock);
        float deal = fract(sin(turn * 12.9898 + iPhase * 78.233) * 43758.5453), ease = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.86, 1.0, f));
        float busy = mix(0.42, 0.85, uExcite);
        float clap = step(deal, busy * 0.42) * ease, phone = step(busy * 0.42, deal) * step(deal, busy * 0.62) * ease, wave = step(busy * 0.62, deal) * step(deal, busy * 0.8) * ease;
        // The whole stand goes up together when something happens in front of it, each person in their own time.
        float cheer = smoothstep(0.25 + 0.4 * iPhase, 0.5 + 0.45 * iPhase, uExcite) * step(0.12, iPhase);
        float upper = step(aPart, 1.5) + step(2.5, aPart) * step(aPart, 3.5); // skin, shirt and hair: everything above the seat
        if (aRig > 0.5 && aRig < 2.5) {
          float side = aRig < 1.5 ? 1.0 : -1.0, right = step(side, 0.0);
          vec3 sh = vec3(0.2 * side, 0.5, -0.02);
          float lift = cheer * (1.9 + 0.35 * sin(uTime * (6.0 + 3.0 * iPhase) + iPhase * 40.0));
          lift = max(lift, clap * 0.75);
          lift = max(lift, phone * right * 1.25);
          lift = max(lift, wave * (1.0 - right) * (2.1 + 0.3 * sin(uTime * 7.0 + iPhase * 20.0)));
          transformed = rotX(transformed - sh, -lift) + sh;
          transformed.x += side * cheer * 0.06 * (transformed.y - 0.4);
          // Clapping: the hands meet in front of the chest.
          float beat = 0.5 + 0.5 * sin(uTime * (9.0 + 4.0 * fract(iPhase * 3.7)) + iPhase * 60.0);
          transformed.x -= side * clap * (1.0 - cheer) * (0.07 + 0.07 * beat) * smoothstep(0.25, 0.5, transformed.z + (0.5 - transformed.y));
          transformed.x -= side * phone * right * 0.12 * smoothstep(0.3, 0.6, transformed.y);
        }
        transformed.y += upper * cheer * max(0.0, sin(uTime * 8.0 + iPhase * 30.0)) * 0.07;
        if (aRig > 3.5) {
          mat3 R = mat3(modelMatrix * instanceMatrix);
          vec3 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.7, 0.0, 1.0)).xyz;
          vec3 l = transpose(R) * (uFocus - wp);
          // Mostly on the car, now and then on a neighbour or the big screen, with the odd nod.
          float glance = sin(uTime * (0.23 + 0.31 * iPhase) + iPhase * 90.0), away = smoothstep(0.55, 0.9, glance) * (1.0 - uExcite);
          float yaw = mix(clamp(atan(l.x, l.z), -1.25, 1.25) * (0.7 + 0.3 * iPhase), (fract(iPhase * 5.3) - 0.5) * 1.6, away);
          vec3 nk = vec3(0.0, 0.6, 0.0);
          transformed = rotX(transformed - nk, 0.1 * sin(uTime * (0.7 + iPhase) + iPhase * 33.0) + 0.18 * phone);
          transformed = rotY(transformed, yaw) + nk;
        }
        // Leaning and shifting from the hips.
        if (upper > 0.5) {
          float lean = 0.055 * sin(uTime * (0.35 + 0.5 * iPhase) + iPhase * 50.0) + 0.03 * sin(uTime * 1.7 + iPhase * 17.0) * cheer;
          float nod = 0.05 * sin(uTime * (0.27 + 0.4 * fract(iPhase * 9.1)) + iPhase * 71.0) + 0.1 * cheer;
          float c1 = cos(lean), s1 = sin(lean);
          transformed.xy = vec2(transformed.x * c1 - (transformed.y - 0.1) * s1, transformed.x * s1 + (transformed.y - 0.1) * c1 + 0.1);
          transformed = rotX(transformed - vec3(0.0, 0.1, 0.0), nod) + vec3(0.0, 0.1, 0.0);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPartColor; uniform float uStandLight;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPartColor;')
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(1.0, 0.93, 0.82) * uStandLight * 0.3;\n#include <opaque_fragment>');
  };
  // The stand is cut into blocks of seats about 18 m long. A block out of the picture is not drawn at all,
  // and each block is drawn in as much detail as its distance deserves: round limbs within 25 m, coarse ones
  // to 100 m, and a figure of seven boxes beyond, which at that range is all that reaches the screen.
  const bins = new Map(), at = new THREE.Vector3();
  seats.forEach((m, i) => { const key = Math.floor(at.setFromMatrixPosition(m).x / 18); if (!bins.has(key)) bins.set(key, []); bins.get(key).push(i); });
  const group = new THREE.Group(), hidden = new Map(), where = new Array(n), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const chunks = [...bins.values()].map((list, ci) => {
    const k = list.length, matrix = new THREE.InstancedBufferAttribute(new Float32Array(k * 16), 16);
    const own = [['iShirt', shirt, 3], ['iPants', pants, 3], ['iSkin', skin, 3], ['iHair', hair, 3], ['iPhase', phase, 1]].map(([name, src, size]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(k * size), size);
      list.forEach((i, j) => { for (let q = 0; q < size; q++) a.array[j * size + q] = src.array[i * size + q]; });
      return [name, a];
    });
    list.forEach((i, j) => { seats[i].toArray(matrix.array, j * 16); where[i] = [ci, j]; });
    const levels = [HI, LO, FAR].map((geo) => {
      const g = new THREE.BufferGeometry();
      for (const name in geo.attributes) g.setAttribute(name, geo.attributes[name]); // the body is shared by every block
      for (const [name, a] of own) g.setAttribute(name, a);
      const mesh = new THREE.InstancedMesh(g, material, k);
      mesh.instanceMatrix = matrix; mesh.castShadow = false; mesh.receiveShadow = true; mesh.visible = false;
      group.add(mesh); return mesh;
    });
    levels[0].computeBoundingSphere();
    const sphere = levels[0].boundingSphere.clone(); sphere.radius += 1.2; // room for raised arms
    for (const mesh of levels) mesh.boundingSphere = sphere;
    return { levels, sphere, matrix };
  });
  const setMatrix = (i, m) => { const [ci, j] = where[i], c = chunks[ci]; m.toArray(c.matrix.array, j * 16); c.matrix.needsUpdate = true; };
  return {
    group, uniforms, count: n,
    // Where a spectator sits (a zero-sized matrix if the seat has been emptied).
    getMatrixAt(i, m) { return m.copy(hidden.has(i) ? zero : seats[i]); },
    // Called every frame with the camera in the stand's own frame.
    update(eye) {
      for (const c of chunks) {
        const d = eye.distanceTo(c.sphere.center) - c.sphere.radius, level = d < 25 ? 0 : d < 100 ? 1 : 2;
        c.levels.forEach((mesh, k) => { mesh.visible = k === level; });
      }
    },
    // A seat is emptied for you or for a scanned fan, and filled again when you move elsewhere.
    hide(i) { if (!hidden.has(i)) { hidden.set(i, true); setMatrix(i, zero); } },
    restore() { for (const i of hidden.keys()) setMatrix(i, seats[i]); hidden.clear(); },
  };
}
