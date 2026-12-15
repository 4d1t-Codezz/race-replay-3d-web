// Sparks from the titanium skid blocks under the floor. A car throws them when it is pressed onto the
// road: flat out with full downforce, through a dip, over a kerb, and as the nose dives under braking.
// They leave from under the rear of the floor slower than the car, so they stream out behind it in a fan,
// rise, cool from white to orange, fall and skip off the asphalt.
// One draw call for every car: short streaks in a ring buffer, moved in the shader from the replay clock,
// so they freeze when the replay is paused and are cleared when it jumps.
import * as THREE from 'three';

const MAX = 9000, G = 9.8;

export function makeSparks(race, tm) {
  const p0 = new Float32Array(MAX * 6), vel = new Float32Array(MAX * 6), born = new Float32Array(MAX * 4).fill(-1e9), end = new Float32Array(MAX * 2);
  for (let i = 0; i < MAX; i++) end[i * 2 + 1] = 1;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p0, 3)); // where it left the car
  g.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  g.setAttribute('aBorn', new THREE.BufferAttribute(born, 2)); // time it left, and a random number
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1)); // 0 at the head of the streak, 1 at its tail
  for (const k of ['position', 'aVel', 'aBorn']) g.attributes[k].setUsage(THREE.DynamicDrawUsage);
  const uniforms = { uT: { value: 0 }, uGain: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 aVel; attribute vec2 aBorn; attribute float aEnd;
      uniform float uT; varying vec4 vColour;
      void main() {
        float life = 0.1 + 0.32 * aBorn.y * aBorn.y * aBorn.y, age = uT - aBorn.x;
        if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float a = max(0.0, age - aEnd * (0.006 + 0.009 * fract(aBorn.y * 7.0))); // the tail is where the head was a moment ago
        float drag = 1.6, d = (1.0 - exp(-drag * a)) / drag;
        vec3 p = position + vec3(aVel.x * d, 0.0, aVel.z * d);
        float h = 0.04 + aVel.y * a - ${(G / 2).toFixed(1)} * a * a;
        if (h < 0.0) h = -0.32 * h; // skips off the road
        p.y += h - 0.04;
        float k = age / life;
        vec3 hot = vec3(1.0, 0.86, 0.6), cool = vec3(1.0, 0.36, 0.06);
        vColour = vec4(mix(hot, cool, smoothstep(0.1, 0.9, k)) * mix(1.9, 0.6, k), (0.35 + 0.5 * fract(aBorn.y * 13.0)) * (1.0 - smoothstep(0.4, 1.0, k)) * (1.0 - 0.75 * aEnd));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `uniform float uGain; varying vec4 vColour; void main() { gl_FragColor = vec4(vColour.rgb * uGain, vColour.a); }`,
  });
  const mesh = new THREE.LineSegments(g, material); mesh.frustumCulled = false; mesh.renderOrder = 5;
  let head = 0, lastT = -1e9, dirty = false;
  const state = race.drivers.map((d, ci) => ({ pitch: 0, burst: 0, carry: 0, seed: ci * 37.7, brake: 0 }));
  const local = new THREE.Vector3(), fwd = new THREE.Vector3(), side = new THREE.Vector3();
  const noise = (x) => { const i = Math.floor(x), f = x - i, h = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }; return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f); };

  function emit(car, v, n, t, dt) {
    fwd.set(1, 0, 0).applyQuaternion(car.quaternion); side.set(0, 0, 1).applyQuaternion(car.quaternion);
    for (let k = 0; k < n; k++) {
      const i = head; head = (head + 1) % MAX;
      // From under the plank, between the rear wheels' leading edge and the diffuser.
      local.set(-1.55 + Math.random() * 0.9, 0.04, (Math.random() - 0.5) * 0.5); car.localToWorld(local);
      const back = Math.random() * dt; // spread over the frame, so a fast car leaves a stream rather than clumps
      const keep = 0.42 + 0.5 * Math.random(), up = 0.3 + Math.random() ** 3 * 3.2, out = (Math.random() - 0.5) * 2.6, r = Math.random();
      const vx = fwd.x * v * keep + side.x * out, vz = fwd.z * v * keep + side.z * out;
      for (let e = 0; e < 2; e++) {
        const o = (i * 2 + e) * 3;
        p0[o] = local.x - fwd.x * v * back; p0[o + 1] = local.y; p0[o + 2] = local.z - fwd.z * v * back;
        vel[o] = vx; vel[o + 1] = up; vel[o + 2] = vz;
        born[(i * 2 + e) * 2] = t - back; born[(i * 2 + e) * 2 + 1] = r;
      }
    }
    dirty = true;
  }

  // Called every frame with the replay time, the replay seconds that passed, and the cars as drawn.
  function update(t, dt, cars, frame, night) {
    uniforms.uT.value = t; uniforms.uGain.value = 1 - 0.4 * night; // the eye (and the exposure) is wider open at night
    if (Math.abs(t - lastT) > 1.5 || t < lastT) { born.fill(-1e9); dirty = true; for (const s of state) s.burst = 0; }
    lastT = t;
    if (dt > 0 && dt < 0.5) {
      const fuel = 1.25 - 0.55 * Math.min(1, Math.max(0, (t - race.meta.raceStart) / Math.max(1, race.meta.raceEnd - race.meta.raceStart))); // heavy cars run lower
      cars.forEach((car, ci) => {
        const c = race.cars[ci], s = state[ci], v = c.speed[frame] / 3.6;
        const pitch = car.rotation.z, dip = ((pitch - s.pitch) / dt) * v; s.pitch = pitch; // vertical push from the road's shape
        const braking = c.brake[frame] > 50, stamp = braking && !s.brake; s.brake = braking;
        if (!car.visible || c.pit[frame] || v < 52) { s.burst = 0; return; }
        // How hard the floor is pressed down: downforce grows with the square of speed.
        const load = Math.min(1.6, ((v - 52) / 34) ** 2) * fuel;
        const d = Math.abs(race.lateral(ci, t)), kerb = d > 6.3 && d < 8.5 ? 1 : 0;
        // Sparks come in bursts: a bump, a kerb, a compression, the first bite of the brakes.
        const bump = noise(t * 2.3 + s.seed) * noise(t * 0.37 + s.seed * 1.7);
        // A flick of them now and then, at the fast end of the straights: most of a lap there are none.
        if (stamp && v > 78 && noise(t * 3.1 + s.seed) > 0.6) s.burst = Math.max(s.burst, 0.12);
        if (dip > 4.5) s.burst = Math.max(s.burst, 0.1);
        if (kerb && v > 66) s.burst = Math.max(s.burst, 0.06);
        if (bump > 0.78 - 0.1 * load) s.burst = Math.max(s.burst, 0.07);
        if (s.burst <= 0) return;
        s.burst -= dt;
        const rate = (30 + 85 * load) * (0.5 + 0.8 * noise(t * 9 + s.seed * 3.1));
        s.carry += rate * dt; const n = Math.min(60, Math.floor(s.carry)); s.carry -= n;
        if (n > 0) emit(car, v, n, t, dt);
      });
    }
    if (dirty) { for (const k of ['position', 'aVel', 'aBorn']) g.attributes[k].needsUpdate = true; dirty = false; }
  }
  return { mesh, update };
}
