// Realistic spectators: RenderPeople's free scanned, rigged people (CC BY 4.0, via Sketchfab), posed seated
// with arms resting or raised and baked into static meshes so hundreds can be instanced. They fill the rows
// around your seat; the simpler figures in crowd.js cover distant seats where detail can't be seen.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { standLight } from './crowd.js';

export const PEOPLE = ['eric', 'carla', 'claudia', 'nathan', 'sophia', 'manuel'];
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// Bone names are `hip_02` in some exports and `rp_sophia_animated_003_idling_hip_02` in others.
const find = (root, bone) => { const re = new RegExp(`(^|_)${bone}_\\d`); let b = null; root.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; };
const wpos = (o) => o.getWorldPosition(new THREE.Vector3());

// Rotates a bone so the direction to its child points along `dir` (world space), keeping the hierarchy.
function aim(bone, child, dir) {
  if (!bone || !child) return;
  bone.updateWorldMatrix(true, true);
  const cur = wpos(child).sub(wpos(bone)).normalize(), q = new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize());
  const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.premultiply(pq.clone().invert().multiply(q).multiply(pq));
  bone.updateWorldMatrix(false, true);
}

// Facing +Z. `cheer` raises both arms.
function pose(root, cheer) {
  const B = (p) => find(root, p), V = (x, y, z) => new THREE.Vector3(x, y, z);
  for (const s of ['l', 'r']) {
    const x = s === 'l' ? 1 : -1;
    aim(B(`upperleg_${s}`), B(`lowerleg_${s}`), V(0.08 * x, -0.12, 1));
    aim(B(`lowerleg_${s}`), B(`foot_${s}`), V(0, -1, 0.12));
    if (cheer) { aim(B(`upperarm_${s}`), B(`lowerarm_${s}`), V(0.35 * x, 1, 0.15)); aim(B(`lowerarm_${s}`), B(`hand_${s}`), V(0.15 * x, 1, 0.05)); }
    else { aim(B(`upperarm_${s}`), B(`lowerarm_${s}`), V(0.22 * x, -0.95, 0.3)); aim(B(`lowerarm_${s}`), B(`hand_${s}`), V(-0.12 * x, -0.3, 1)); }
  }
}

// Bakes a posed skinned mesh into plain geometry, with the hips at (0, 0.12, 0) above the seat.
function bake(scene, cheer) {
  scene.updateMatrixWorld(true);
  let skinned = null; scene.traverse((o) => { if (o.isSkinnedMesh && !skinned) skinned = o; });
  // Turn the model to face +Z (RenderPeople scans face +Z or -Z depending on export).
  const head = find(scene, 'head'), jaw = find(scene, 'jaw');
  const fwd = jaw && head ? wpos(jaw).sub(wpos(head)) : new THREE.Vector3(0, 0, 1);
  scene.rotation.y -= Math.atan2(fwd.x, fwd.z); // turn so the face points along +Z
  scene.updateMatrixWorld(true);
  pose(scene, cheer);
  scene.updateMatrixWorld(true);
  skinned.skeleton.update();
  const src = skinned.geometry, pos = src.attributes.position, out = new Float32Array(pos.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); skinned.applyBoneTransform(i, v); v.applyMatrix4(skinned.matrixWorld); out.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  if (src.attributes.uv) g.setAttribute('uv', src.attributes.uv.clone());
  if (src.index) g.setIndex(src.index.clone());
  // RenderPeople scans are authored in centimetres; bring them to metres.
  g.computeBoundingBox();
  const cm = g.boundingBox.getSize(new THREE.Vector3()).y > 10;
  if (cm) g.scale(0.01, 0.01, 0.01);
  const hip = wpos(find(scene, 'hip'));
  if (cm && Math.abs(hip.y) > 10) hip.multiplyScalar(0.01); // skeleton in the same units
  g.translate(-hip.x, -hip.y + 0.12, -hip.z);
  g.computeVertexNormals();
  return { geometry: g, material: skinned.material };
}

// The scans wear office clothes; race-day crowds wear team kit. Light, unsaturated clothing on the upper
// body takes the per-instance colour (white = keep the scan's own), while skin and hair (warm hues) and
// dark items keep their texture, so the folds and prints still show through.
const MERCH = [['#ff7a00', 5], ['#1b2a5c', 4], ['#c8102e', 3], ['#ffffff', 4], ['#111111', 3], ['#00a19c', 1], ['#0b6e4f', 1], ['#1868db', 1], ['#f5a3c7', 1]];
const MERCH_BAG = MERCH.flatMap(([c, n]) => Array(n).fill(c));
export const merchColor = () => new THREE.Color(MERCH_BAG[(Math.random() * MERCH_BAG.length) | 0]);

// What moves the scanned fans: the crowd clock, how excited their stand is, and where the action is.
export const fanUniforms = { uTime: { value: 0 }, uExcite: { value: 0 }, uFocus: { value: new THREE.Vector3() }, uStandLight: standLight };

function merchMaterial(source) {
  const mat = source.clone();
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, fanUniforms);
    // Each scan is baked in two poses, seated and arms up, and every fan moves between them in their own time,
    // leans and shifts in the seat, and turns their head to follow the cars.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying float vBodyY, vBodyZ; attribute vec3 aCheer; attribute vec3 aCheerN;
        uniform float uTime, uExcite; uniform vec3 uFocus; float fanUp;
        float fanRand(float k) { return fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719)) * (1.0 + k)) * 43758.5453); }`)
      .replace('#include <beginnormal_vertex>', `
        float ph = fanRand(0.0), period = 6.0 + 7.0 * fanRand(1.0), clock = uTime / period + ph * 11.0, f = fract(clock);
        float own = step(fract(sin(floor(clock) * 12.9898 + ph * 78.233) * 43758.5453), 0.1 + 0.25 * uExcite) * smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.8, 1.0, f));
        // Arms are either down or up: the stand's mood only decides when each fan's go up (held halfway they stick out sideways).
        float mine = 0.3 + 0.5 * ph;
        fanUp = max(own, smoothstep(mine - 0.04, mine + 0.04, uExcite) * step(0.2, fanRand(2.0)));
        vec3 objectNormal = normalize(mix(normal, aCheerN, fanUp));`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = mix(position, aCheer, fanUp);
        vBodyY = position.y; vBodyZ = position.z;
        float above = smoothstep(0.1, 0.3, transformed.y);
        transformed.y += above * fanUp * 0.05 * max(0.0, sin(uTime * 8.0 + ph * 30.0));
        // Head and neck follow the nearest car.
        float headW = smoothstep(0.58, 0.68, transformed.y) * (1.0 - fanUp * 0.5);
        mat3 R = mat3(modelMatrix * instanceMatrix);
        vec3 toCar = transpose(R) * (uFocus - (modelMatrix * instanceMatrix * vec4(0.0, 0.7, 0.0, 1.0)).xyz);
        float glance = smoothstep(0.6, 0.9, sin(uTime * (0.2 + 0.3 * ph) + ph * 90.0)) * (1.0 - uExcite);
        float yaw = mix(clamp(atan(toCar.x, toCar.z), -1.1, 1.1) * (0.75 + 0.25 * ph), (fanRand(3.0) - 0.5) * 1.4, glance) * headW;
        float cy = cos(yaw), sy = sin(yaw); transformed.xz = vec2(transformed.x * cy + (transformed.z - 0.02) * sy, -transformed.x * sy + (transformed.z - 0.02) * cy + 0.02);
        // Leaning from the hips, never quite still.
        float lean = (0.05 * sin(uTime * (0.33 + 0.45 * ph) + ph * 50.0) + 0.02 * sin(uTime * 1.9 + ph * 17.0) * fanUp) * above;
        float nod = (0.045 * sin(uTime * (0.25 + 0.4 * fanRand(4.0)) + ph * 71.0) + 0.08 * fanUp) * above;
        transformed.x += (transformed.y - 0.12) * lean; transformed.z += (transformed.y - 0.12) * nod;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBodyY, vBodyZ; uniform float uStandLight;')
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(1.0, 0.93, 0.82) * uStandLight * 0.3;\n#include <opaque_fragment>')
      .replace('#include <color_fragment>', `
        #ifdef USE_COLOR
        {
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
          float warm = smoothstep(0.0, 0.03, c.r - c.g) * step(c.b, c.g) * smoothstep(0.18, 0.32, sat);
          float hem = 0.115 + 0.36 * clamp(vBodyZ - 0.08, 0.0, 0.4); // the shirt ends at the lap: thighs reach forward under it
          float torso = smoothstep(hem, hem + 0.02, vBodyY) * (1.0 - smoothstep(0.72, 0.8, vBodyY));
          float keep = step(0.99, min(vColor.r, min(vColor.g, vColor.b)));
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          vec3 dyed = vColor.rgb * (0.25 + 0.95 * smoothstep(0.02, 0.5, lum));
          diffuseColor.rgb = mix(c, dyed, (1.0 - warm) * torso * (1.0 - keep) * smoothstep(0.03, 0.12, lum));
        }
        #endif`);
  };
  mat.customProgramCacheKey = () => 'merch';
  return mat;
}

export async function loadPeople(base) {
  const out = [];
  await Promise.all(PEOPLE.map(async (name) => {
    try {
      const sit = await loader.loadAsync(`${base}people/${name}.glb`), up = await loader.loadAsync(`${base}people/${name}.glb`);
      const a = bake(sit.scene, false), b = bake(up.scene, true);
      const mat = merchMaterial(a.material); mat.roughness = 0.8; mat.metalness = 0;
      a.geometry.setAttribute('aCheer', b.geometry.attributes.position); a.geometry.setAttribute('aCheerN', b.geometry.attributes.normal);
      out.push({ name, sit: a.geometry, material: mat });
    } catch (e) { console.warn('person failed to load', name, e); }
  }));
  return out;
}

// Puts realistic people in the occupied seats near `center` (replacing the simple figures there).
// Returns an object whose setCheer(bool) switches the fans who react between seated and arms-up.
export function seatRealPeople(stand, people, center, radius = 13) {
  if (!people.length) return null;
  const crowd = stand.crowd, picks = [];
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  for (let i = 0; i < crowd.count; i++) {
    crowd.getMatrixAt(i, m); p.setFromMatrixPosition(m);
    const world = p.clone().applyMatrix4(stand.group.matrixWorld);
    if (world.distanceTo(center) > radius || m.elements[0] === 0) continue;
    picks.push({ i, m: m.clone(), variant: (Math.random() * people.length) | 0, kit: merchColor() });
    stand.crowd.hide(i);
  }
  const group = new THREE.Group();
  people.forEach((person, v) => {
    const list = picks.filter((x) => x.variant === v);
    const mesh = new THREE.InstancedMesh(person.sit, person.material, Math.max(1, list.length));
    list.forEach((x, k) => { mesh.setMatrixAt(k, x.m.clone().multiply(new THREE.Matrix4().makeScale(...Array(3).fill(0.96 + Math.random() * 0.08)))); mesh.setColorAt(k, x.kit); });
    mesh.count = list.length; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    group.add(mesh);
  });
  stand.group.add(group);
  return { group, count: picks.length };
}
