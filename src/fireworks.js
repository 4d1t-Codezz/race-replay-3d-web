// Fireworks over Yas Marina once the winner takes the chequered flag. Every burst is a pure function of the
// replay clock, so scrubbing, pausing and jumping all show the same show. One draw call: all particles live
// in a single Points mesh, and each burst slot is reused through uniforms.
import * as THREE from 'three';

const SLOTS = 24, PER_BURST = 360, LIFE = 3.2, GAP = 0.55, COUNT = 80, START_DELAY = 3;
const COLOURS = ['#ff3b2f', '#ffd23f', '#3fa9ff', '#ffffff', '#b44dff', '#3dff8a', '#ff8a1f', '#ff5fd2'];

// Small deterministic random numbers so burst k always looks the same.
const rand = (k, j) => { const x = Math.sin(k * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };

export function makeFireworks(sites) {
  const n = SLOTS * PER_BURST, slot = new Float32Array(n), dir = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    slot[i] = Math.floor(i / PER_BURST);
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u), sp = 0.85 + Math.random() * 0.3;
    dir.set([r * Math.cos(a) * sp, u * sp, r * Math.sin(a) * sp], i * 3);
    seed[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); // unused: placed in the shader
  g.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
  g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    uAge: { value: new Float32Array(SLOTS).fill(-1) },
    uOrigin: { value: Array.from({ length: SLOTS }, () => new THREE.Vector3()) },
    uColour: { value: Array.from({ length: SLOTS }, () => new THREE.Color()) },
    uSpeed: { value: new Float32Array(SLOTS) },
    uScale: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      #define SLOTS ${SLOTS}
      attribute float aSlot; attribute vec3 aDir; attribute float aSeed;
      uniform float uAge[SLOTS]; uniform vec3 uOrigin[SLOTS]; uniform vec3 uColour[SLOTS]; uniform float uSpeed[SLOTS]; uniform float uScale;
      varying vec3 vColour; varying float vAlpha;
      void main() {
        int s = int(aSlot + 0.5);
        float age = uAge[s];
        if (age < 0.0 || age > ${LIFE.toFixed(1)}) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        // Sparks fly out against air drag, then sag under gravity.
        float k = 1.8, travel = (1.0 - exp(-k * age)) / k;
        vec3 p = uOrigin[s] + aDir * uSpeed[s] * travel + vec3(0.0, -2.2 * age * age, 0.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float fade = 1.0 - smoothstep(0.35, 1.0, age / ${LIFE.toFixed(1)});
        float twinkle = age > 1.4 ? step(0.45, fract(aSeed * 13.0 + age * 9.0)) : 1.0;
        vAlpha = fade * twinkle;
        vColour = mix(vec3(1.0, 0.95, 0.85), uColour[s], smoothstep(0.0, 0.25, age)) * (age < 0.12 ? 9.0 : 4.0);
        gl_PointSize = uScale * 1.6 * (1.0 + 2.0 * exp(-age * 6.0)) / -mv.z;
      }`,
    fragmentShader: `
      varying vec3 vColour; varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(vColour, vAlpha * (1.0 - d * 2.0));
      }`,
  });
  const points = new THREE.Points(g, material);
  points.frustumCulled = false; points.renderOrder = 2;

  const burst = (k) => {
    const site = sites[k % sites.length];
    return {
      origin: site.clone().add(new THREE.Vector3((rand(k, 1) - 0.5) * 140, 110 + rand(k, 2) * 90, (rand(k, 3) - 0.5) * 140)),
      colour: COLOURS[Math.floor(rand(k, 4) * COLOURS.length)], speed: 38 + rand(k, 5) * 26,
    };
  };

  let lastFired = -1;
  return {
    points,
    // Places every live burst for replay time t; returns the bursts that went off since the last call, so
    // the caller can play their bangs (none after a jump, so scrubbing doesn't set off the whole show at once).
    update(t, finish, viewportHeight, jumped) {
      uniforms.uScale.value = viewportHeight;
      const first = finish + START_DELAY, since = t - first, latest = Math.min(COUNT - 1, Math.floor(since / GAP));
      points.visible = since > 0 && since < COUNT * GAP + LIFE;
      const fired = [];
      for (let s = 0; s < SLOTS; s++) uniforms.uAge.value[s] = -1;
      if (!points.visible) { lastFired = latest; return fired; }
      for (let k = Math.max(0, latest - SLOTS + 1); k <= latest; k++) {
        const s = k % SLOTS, b = burst(k), age = since - k * GAP;
        if (age > LIFE) continue;
        uniforms.uAge.value[s] = age; uniforms.uOrigin.value[s].copy(b.origin); uniforms.uColour.value[s].set(b.colour); uniforms.uSpeed.value[s] = b.speed;
        if (k > lastFired && !jumped) fired.push(b.origin);
      }
      lastFired = latest;
      return fired;
    },
  };
}
