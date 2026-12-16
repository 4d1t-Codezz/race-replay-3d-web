// The people of the pit lane: every team's crew waits in its garage, walks out to its marks before one of its cars
// comes in, changes the wheels and goes back inside. The stops are the real ones, read from the recorded cars.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { W, applyFloodMask } from './world.js';
import { DOOR } from './garages.js';
import { SUITS } from './driver.js';

const V = (a) => new THREE.Vector3(...a);
// Crew suits where they differ from what the driver wears: suit, then helmet and sleeves.
const CREW = {
  McLaren: ['#e4600c', '#1b1c20'], 'Red Bull Racing': ['#16214f', '#c9a227'], Audi: ['#2a2c30', '#c3c6ca'], Mercedes: ['#1b1d21', '#c9ced2'], Ferrari: ['#b3101f', '#e6e6e4'], Cadillac: ['#1c1d20', '#dcdcda'],
  'Haas F1 Team': ['#dcdcda', '#b3181e'], 'Aston Martin': ['#0c5a4e', '#c2d63a'], Williams: ['#143a86', '#e2e6ea'], Alpine: ['#1558b8', '#e07aa6'], 'Racing Bulls': ['#dfe2e6', '#2443b8'],
};
const DARK = 0x17181b, GLOVE = 0x101114, VISOR = 0x0a0c10, BOOT = 0x141518;

// One figure from its joints, facing +Z, feet on the ground. Suit parts take the team's color (aSuit = 1).
function figure(p, extras = []) {
  const parts = [], c = new THREE.Color();
  const put = (g, col, suit = 0, leg = 0) => {
    g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const n = g.attributes.position.count, C = new Float32Array(n * 3); c.set(col);
    for (let k = 0; k < n; k++) c.toArray(C, k * 3);
    g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aSuit', new THREE.BufferAttribute(new Float32Array(n).fill(suit), 1)); g.setAttribute('aLeg', new THREE.BufferAttribute(new Float32Array(n).fill(leg), 1)); parts.push(g);
  };
  const limb = (a, b, r0, r1, col, suit, leg) => {
    const A = V(a), B = V(b), g = new THREE.CapsuleGeometry(1, A.distanceTo(B), 2, 8), P = g.attributes.position, L = A.distanceTo(B);
    for (let k = 0; k < P.count; k++) { const f = THREE.MathUtils.clamp(P.getY(k) / L + 0.5, 0, 1), r = r0 + (r1 - r0) * f, y = P.getY(k); P.setXYZ(k, P.getX(k) * r, Math.abs(y) > L / 2 ? Math.sign(y) * (L / 2 + (Math.abs(y) - L / 2) * r) : y, P.getZ(k) * r); }
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())); const m = A.add(B).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); g.computeVertexNormals(); put(g, col, suit, leg);
  };
  const ball = (o, r, s, col, suit = 0) => { const g = new THREE.SphereGeometry(r, 12, 9); g.scale(...s); g.translate(...o); put(g, col, suit); };
  const { hip, chest, head, legs, arms } = p;
  limb(hip, chest, 0.155, 0.185, 0xffffff, 1); limb([chest[0] - 0.13, chest[1] + 0.06, chest[2]], [chest[0] + 0.13, chest[1] + 0.06, chest[2]], 0.087, 0.087, 0xffffff, 2);
  { // sponsor patches on the chest and back, following the lean of the body
    const spine = V(chest).sub(V(hip)), lean = Math.atan2(spine.z, spine.y);
    for (const [y, z, w, h, turn] of [[0.02, 0.186, 0.17, 0.05, 0], [-0.1, 0.178, 0.12, 0.035, 0], [0.04, -0.187, 0.22, 0.06, Math.PI], [-0.09, -0.178, 0.16, 0.04, Math.PI]]) { const g = new THREE.PlaneGeometry(w, h); g.rotateY(turn); g.translate(0, y, z); g.rotateX(lean); g.translate(...chest); put(g, 0xffffff, 2); }
  }
  ball([(hip[0] + chest[0]) / 2, (hip[1] * 0.75 + chest[1] * 0.25), (hip[2] + chest[2]) / 2], 0.172, [1, 0.22, 0.95], DARK); // belt
  limb([chest[0], chest[1] + 0.1, chest[2] + 0.01], head, 0.07, 0.065, DARK);
  legs.forEach(([knee, foot], k) => {
    const s = k ? -1 : 1, swing = k ? -1 : 1; limb([hip[0] + 0.095 * s, hip[1] - 0.02, hip[2]], knee, 0.095, 0.066, 0xffffff, 1, swing); limb(knee, [foot[0], foot[1] + 0.07, foot[2]], 0.066, 0.052, 0xffffff, 1, swing);
    const b = new THREE.BoxGeometry(0.1, 0.085, 0.27); b.translate(foot[0], foot[1] + 0.045, foot[2] + 0.06); put(b, BOOT, 0, swing);
  });
  arms.forEach(([elbow, hand], k) => { const s = k ? -1 : 1; limb([chest[0] + 0.2 * s, chest[1] + 0.06, chest[2]], elbow, 0.064, 0.05, 0xffffff, 1); limb(elbow, hand, 0.05, 0.04, 0xffffff, 2); ball(hand, 0.052, [1, 1, 1.1], GLOVE); });
  ball([head[0], head[1] + 0.05, head[2] + 0.005], 0.137, [0.93, 1, 1.08], 0xffffff, 2); // helmet, with a dark visor and a stripe over it
  { const g = new THREE.SphereGeometry(0.141, 14, 5, Math.PI * 0.14, Math.PI * 0.72, Math.PI * 0.36, Math.PI * 0.22); g.scale(0.94, 1, 1.08); g.translate(head[0], head[1] + 0.05, head[2] + 0.007); put(g, VISOR); }
  { const g = new THREE.SphereGeometry(0.1395, 3, 10, Math.PI * 0.46, Math.PI * 0.08, 0, Math.PI * 0.36); g.scale(0.94, 1, 1.08); g.translate(head[0], head[1] + 0.05, head[2] + 0.005); put(g, 0xd9dadb); }
  for (const [g, col] of extras) put(g, col);
  return mergeGeometries(parts);
}
const geo = (g, rx, o) => { if (rx) g.rotateX(rx); g.translate(...o); return g; };
const wheel = (o) => [[geo(new THREE.CylinderGeometry(0.355, 0.355, 0.33, 24), Math.PI / 2, o), 0x16171a], [geo(new THREE.TorusGeometry(0.29, 0.012, 5, 28), 0, [o[0], o[1], o[2] + 0.168]), 0xd8b01c], [geo(new THREE.CylinderGeometry(0.2, 0.2, 0.345, 20), Math.PI / 2, o), 0x34363b]];

function poses() {
  const stand = { hip: [0, 0.95, 0], chest: [0, 1.36, 0], head: [0, 1.62, 0.02], legs: [[[0.11, 0.5, 0.02], [0.12, 0, -0.02]], [[-0.11, 0.5, 0.02], [-0.12, 0, -0.02]]] };
  const bent = { hip: [0, 0.84, -0.2], chest: [0, 1.16, 0.06], head: [0, 1.4, 0.2], legs: [[[0.16, 0.45, 0.06], [0.2, 0, -0.12]], [[-0.16, 0.45, 0.06], [-0.2, 0, -0.2]]] };
  const gun = [[geo(new THREE.CylinderGeometry(0.05, 0.06, 0.34, 10), Math.PI / 2, [0, 0.37, 0.62]), 0x8a1d1d], [geo(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 10), Math.PI / 2, [0, 0.37, 0.84]), 0xa8abb0], [geo(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8), 0, [0, 0.27, 0.54]), DARK]];
  const bar = new THREE.CylinderGeometry(0.022, 0.022, 1.15, 8); bar.rotateX(Math.PI / 2 + 0.72); bar.translate(0, 0.53, 0.86);
  return {
    idle: figure({ ...stand, arms: [[[0.28, 1.14, -0.03], [0.25, 0.88, 0.06]], [[-0.28, 1.14, -0.03], [-0.25, 0.88, 0.06]]] }),
    folded: figure({ ...stand, legs: [[[0.12, 0.5, 0.02], [0.15, 0, 0]], [[-0.12, 0.5, 0.03], [-0.16, 0, 0.04]]], arms: [[[0.28, 1.16, 0.06], [-0.1, 1.2, 0.23]], [[-0.28, 1.16, 0.06], [0.1, 1.15, 0.24]]] }),
    gun: figure({ hip: [0, 0.5, -0.14], chest: [0, 0.88, 0.06], head: [0, 1.13, 0.17], legs: [[[0.2, 0.5, 0.26], [0.19, 0, 0.2]], [[-0.15, 0.08, 0.1], [-0.15, 0.02, -0.32]]], arms: [[[0.28, 0.66, 0.2], [0.04, 0.42, 0.5]], [[-0.28, 0.66, 0.18], [-0.04, 0.3, 0.54]]] }, gun),
    carry: figure({ ...bent, arms: [[[0.36, 0.95, 0.2], [0.35, 0.62, 0.42]], [[-0.36, 0.95, 0.2], [-0.35, 0.62, 0.42]]] }, wheel([0, 0.56, 0.46])),
    reach: figure({ ...bent, arms: [[[0.33, 0.95, 0.24], [0.27, 0.66, 0.46]], [[-0.33, 0.95, 0.24], [-0.27, 0.66, 0.46]]] }),
    jack: figure({ hip: [0, 0.9, -0.14], chest: [0, 1.27, 0.03], head: [0, 1.52, 0.12], legs: [[[0.12, 0.48, 0.1], [0.13, 0, 0.12]], [[-0.12, 0.48, -0.12], [-0.13, 0, -0.34]]], arms: [[[0.29, 1.06, 0.12], [0.16, 0.95, 0.4]], [[-0.29, 1.06, 0.12], [-0.16, 0.95, 0.4]]] },
      [[bar, 0xb9bcc0], [geo(new THREE.BoxGeometry(0.42, 0.04, 0.04), 0, [0, 0.94, 0.42]), DARK], [geo(new THREE.BoxGeometry(0.5, 0.07, 0.4), 0, [0, 0.1, 1.3]), 0xb3181e], [geo(new THREE.BoxGeometry(0.4, 0.1, 0.06), 0, [0, 0.16, 1.48]), 0x8d9095]]),
  };
}

// Marks round the car, in the car's frame: x forward, z to its side. dir is where they face.
const MARKS = [];
for (const x of [1.7, -1.7]) for (const z of [1, -1]) {
  MARKS.push({ x, z: z * 1.72, fx: 0, fz: -z, job: 'gun' });
  MARKS.push({ x: x + 0.86, z: z * 1.5, fx: -0.35, fz: -z, job: 'off' }, { x: x - 0.86, z: z * 1.6, fx: 0.3, fz: -z, job: 'on' });
}
MARKS.push({ x: 4.35, z: 0, fx: -1, fz: 0, job: 'jack', clear: true }, { x: -4.3, z: 0, fx: 1, fz: 0, job: 'jack', late: { x: -4.3, z: -2.1 } });
MARKS.push({ x: 0.25, z: 1.3, fx: 0, fz: -1, job: 'steady' }, { x: 0.25, z: -1.3, fx: 0, fz: 1, job: 'steady' }, { x: 3.1, z: 1.45, fx: -0.4, fz: -1, job: 'steady' }, { x: 3.1, z: -1.45, fx: -0.4, fz: 1, job: 'steady' });
const OUT = 15, WALK = 1.7; // seconds before the car that the first of them set off, and their pace

// Real stops: where each car stood still in its box, as { ci, t0, t1 }.
export function findStops(race) {
  const out = [];
  race.cars.forEach((car, ci) => {
    let from = -1, last = -1;
    const end = () => { if (from >= 0 && (last - from) * race.dt >= 1.2) out.push({ ci, t0: from * race.dt, t1: (last + 1) * race.dt }); from = -1; };
    for (let f = Math.floor(race.meta.raceStart / race.dt) + 80; f < race.frames; f++) {
      const t = f * race.dt; if (race.retired(ci, t)) break;
      if (car.pit[f] && car.speed[f] < 3) { if (from < 0) from = f; last = f; } else if (from >= 0 && f - last > 8) end();
    }
    end();
  });
  return out;
}

export function buildCrew(race, garages, flood) {
  const group = new THREE.Group(), meta = race.meta, geos = poses(), capacity = garages.length * MARKS.length;
  if (!garages.length) return { group, lift: () => 0, parked: () => null, update() {} };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  applyFloodMask(mat, flood, 0.5);
  const floodPatch = mat.onBeforeCompile, uRoom = { value: 0.7 };
  mat.onBeforeCompile = (s, r) => {
    floodPatch?.call(mat, s, r); s.uniforms.uRoom = uRoom;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSuit; attribute float aLeg; attribute vec4 aInfo; attribute vec3 aTrim; varying vec2 vRoom; varying vec3 vCloth; varying float vSoft;')
      .replace('#include <color_vertex>', 'vColor = vec4(color * (aSuit > 1.5 ? aTrim : mix(vec3(1.0), instanceColor.rgb, aSuit)), 1.0);')
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position); float down = max(0.0, 0.95 - position.y);
        transformed.z += aLeg * aInfo.y * sin(aInfo.x) * down * 0.62; transformed.y += abs(aLeg) * aInfo.y * max(0.0, aLeg * cos(aInfo.x)) * down * 0.12;
        vCloth = position + aInfo.x * 0.37; vSoft = aSuit > 0.5 && aSuit < 1.5 ? 1.0 : 0.0;
        vRoom = vec2(aInfo.z, normalize(mat3(instanceMatrix) * objectNormal).y);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRoom; varying vec3 vCloth; varying float vSoft; uniform float uRoom;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { // folds in the cloth
          vec3 c = vCloth * 34.0 + 1.7 * sin(vCloth.yzx * 19.0), g = cos(c + 1.3 * sin(c.zxy * 0.63)) * vec3(0.5, 1.0, 0.5);
          normal = normalize(normal + (viewMatrix * vec4(g, 0.0)).xyz * 0.2 * vSoft);
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vRoom.x * uRoom * (0.5 + 0.4 * vRoom.y);');
  };
  mat.customProgramCacheKey = () => 'pit-crew';
  const meshes = {};
  for (const [name, g] of Object.entries(geos)) {
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aTrim', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.InstancedMesh(g, mat, capacity); m.setColorAt(0, new THREE.Color()); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.castShadow = m.receiveShadow = true; meshes[name] = m; group.add(m);
  }
  const stops = findStops(race), center = new THREE.Vector3();
  // Each stop's marks on the ground, from where the car really stood.
  const frameOf = (s) => { const p = race.pose(s.ci, (s.t0 + Math.min(s.t1, s.t0 + 4)) / 2), h = p.heading; return { o: W(p.x, p.y, p.z), fwd: new THREE.Vector3(Math.cos(h), 0, -Math.sin(h)), side: new THREE.Vector3(Math.sin(h), 0, Math.cos(h)) }; };
  const teams = garages.map((g, gi) => {
    const rnd = (k) => { const s = Math.sin((gi + 1) * 53.1 + k * 91.7) * 9143.7; return s - Math.floor(s); }, pos = (x, z) => new THREE.Vector3(x, 0.03, z).applyMatrix4(g.matrix);
    const into = new THREE.Vector3().setFromMatrixColumn(g.matrix, 2), along = new THREE.Vector3().setFromMatrixColumn(g.matrix, 0), [suit, trim] = CREW[g.team] || SUITS[g.team] || [g.color, '#d8dadc'];
    center.add(pos(0, 0));
    const crew = MARKS.map((m, k) => {
      const bay = k % 2 ? 1 : -1, row = Math.floor(k / 2), cx = bay * DOOR.offset, wall = row % 2 ? 1 : -1, x = cx + wall * (1.75 + 0.75 * rnd(k)), z = 0.75 + (row / 8) * 3.6 + 0.35 * rnd(k + 30);
      const a = rnd(k + 60) < 0.45 ? Math.PI * (0.9 + 0.2 * rnd(k + 70)) : -wall * Math.PI * (0.35 + 0.3 * rnd(k + 80)); // most look out of the door, or across at the others
      const face = into.clone().multiplyScalar(Math.cos(a)).addScaledVector(along, Math.sin(a));
      return { ...m, home: pos(x, z), door: pos(cx + wall * 1.2, 0.1), face, yaw: Math.atan2(face.x, face.z), pose: rnd(k + 90) < 0.5 ? 'folded' : 'idle', wait: rnd(k + 110) * 3.5, size: 0.94 + 0.1 * rnd(k + 130) };
    });
    const mine = stops.filter((s) => race.drivers[s.ci].team === g.team).sort((a, b) => a.t0 - b.t0);
    for (const s of mine) { const f = frameOf(s); s.frame = f; s.towards = Math.sign(f.side.dot(into)) || 1; s.spots = crew.map((m) => { const at = (q) => f.o.clone().addScaledVector(f.fwd, q.x).addScaledVector(f.side, q.z), d = f.fwd.clone().multiplyScalar(m.fx).addScaledVector(f.side, m.fz); return { p: at(m), early: m.late ? at(m.late) : null, exit: m.clear ? at({ x: 4.5, z: s.towards * 2.5 }) : null, yaw: Math.atan2(d.x, d.z) }; }); }
    return { g, crew, stops: mine, color: { suit: new THREE.Color(suit).lerp(new THREE.Color(0xffffff), 0.02), trim: new THREE.Color(trim).lerp(new THREE.Color(0xffffff), 0.02) } };
  });
  center.divideScalar(garages.length);

  // A car that gave up in the pits is pushed back into its garage.
  const garaged = {};
  race.drivers.forEach((d, ci) => {
    const r = meta.retired?.[ci], gi = garages.findIndex((g) => g.team === d.team); if (r == null || gi < 0 || !race.inPit(ci, r - 1)) return;
    const g = garages[gi], into = new THREE.Vector3().setFromMatrixColumn(g.matrix, 2), bay = race.drivers.findIndex((e) => e.team === d.team) === ci ? -1 : 1;
    garaged[ci] = { position: new THREE.Vector3(bay * DOOR.offset, 0.035, 3.3).applyMatrix4(g.matrix), heading: Math.atan2(into.z, -into.x) };
  });

  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), scale = new THREE.Vector3(), p = new THREE.Vector3();
  const turn = (a, b, f) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * f; };
  const put = (name, tint, at, yaw, size, phase, amp, room) => {
    const m = meshes[name], k = m.count; if (k >= capacity) return; m.count++;
    m.setMatrixAt(k, M.compose(at, q.setFromAxisAngle(up, yaw), scale.setScalar(size))); m.setColorAt(k, tint.suit); m.geometry.attributes.aInfo.setXYZW(k, phase, amp, room, 0); m.geometry.attributes.aTrim.setXYZ(k, tint.trim.r, tint.trim.g, tint.trim.b);
  };
  // Walk home -> door -> mark; `d` metres along the way. Returns the facing while moving.
  const path = (c, spot, d) => {
    const a = c.home.distanceTo(c.door), b = c.door.distanceTo(spot); d = THREE.MathUtils.clamp(d, 0, a + b);
    const [s, e, f] = d < a ? [c.home, c.door, d / a] : [c.door, spot, (d - a) / b]; p.lerpVectors(s, e, f); return { yaw: Math.atan2(e.x - s.x, e.z - s.z), room: d < a ? 1 : Math.max(0, 1 - (d - a) / 1.5), total: a + b };
  };
  let lastT = NaN;
  return {
    group, stops, meshes,
    // How far the jacks have a car off the ground.
    lift(ci, t) { for (const s of stops) if (s.ci === ci && t > s.t0 && t < s.t1) { const end = Math.min(s.t1 - 0.15, s.t0 + 40); return 0.075 * THREE.MathUtils.smoothstep(t, s.t0 + 0.15, s.t0 + 0.4) * (1 - THREE.MathUtils.smoothstep(t, end - 0.25, end)); } return 0; },
    parked: (ci) => garaged[ci] || null,
    update(t, camera, night) {
      uRoom.value = 0.62 + 0.28 * night;
      group.visible = camera.position.distanceToSquared(center) < 520 * 520; if (!group.visible || t === lastT) return; lastT = t;
      for (const m of Object.values(meshes)) m.count = 0;
      for (const team of teams) {
        const s = team.stops.find((x) => t < x.t1 + 22 && t > x.t0 - OUT - 6);
        team.crew.forEach((c, k) => {
          if (s) {
            const spot = s.spots[k], first = spot.early && t < s.t0 + 0.1 ? spot.early : spot.exit && t > s.t1 ? spot.exit : spot.p, dist = path(c, first, 0).total, leave = s.t0 - OUT + c.wait, back = s.t1 + 1 + c.wait * 0.5;
            const going = t < back, d = going ? (t - leave) * WALK : dist - (t - back) * WALK;
            if (d > 0 && d < dist) { const w = path(c, first, d); put('idle', team.color, p, going ? w.yaw : w.yaw + Math.PI, c.size, d * 4.2 + k, 1, w.room); return; }
            if (d >= dist) {
              const since = t - s.t0; p.copy(first); if (spot.early && since > 0.1) p.lerpVectors(spot.early, spot.p, Math.min(1, (since - 0.1) / 0.5));
              if (spot.exit) p.lerpVectors(spot.p, spot.exit, THREE.MathUtils.smoothstep(t, s.t1 - 0.45, s.t1 + 0.3)); // out of the way as the car is released
              const name = c.job === 'gun' ? 'gun' : c.job === 'jack' ? 'jack' : c.job === 'on' ? (since < 1.25 ? 'carry' : 'reach') : c.job === 'off' ? (since > 0.95 ? 'carry' : 'reach') : 'reach';
              put(name, team.color, p, spot.yaw, c.size, 0, 0, 0); return;
            }
          }
          put(c.pose, team.color, c.home, turn(c.yaw, c.yaw + 0.5, 0.5 + 0.5 * Math.sin(t * 0.11 + k * 2.3)), c.size, 0, 0, 1);
        });
      }
      for (const m of Object.values(meshes)) { m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = m.geometry.attributes.aInfo.needsUpdate = m.geometry.attributes.aTrim.needsUpdate = true; m.visible = m.count > 0; }
    },
  };
}
