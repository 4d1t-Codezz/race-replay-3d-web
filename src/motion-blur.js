// What a film camera's open shutter does: everything that moves across the picture while it is open is drawn out
// along its path. Each point's path is worked out from its depth: the world slides past as the camera moves, and a
// point that belongs to a car travels with that car, so a camera that follows a car keeps it sharp against a
// streaming background, as on television.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const CARS = 8, SHUTTER = 1 / 110; // seconds the shutter is open
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class MotionBlurPass extends Pass {
  constructor(camera, cars, depthTexture, width, height) {
    super();
    Object.assign(this, { camera, cars, strength: 1, dt: 1 / 60, primed: false });
    this.target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    // All positions are taken from the camera, not from the middle of the map: kilometres out, single precision shows.
    this.now = { pos: new THREE.Vector3(), rot: new THREE.Matrix4(), dir: new THREE.Vector3() };
    this.prev = { pos: new THREE.Vector3(), viewProj: new THREE.Matrix4(), dir: new THREE.Vector3(), cars: cars.map(() => new THREE.Matrix4()) };
    const mats = () => Array.from({ length: CARS }, () => new THREE.Matrix4());
    this.paths = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { tDepth: { value: depthTexture }, uInvProj: { value: new THREE.Matrix4() }, uRot: { value: new THREE.Matrix4() }, uShift: { value: new THREE.Vector3() }, uPrev: { value: new THREE.Matrix4() }, uScale: { value: 0 }, uAspect: { value: 1 }, uInto: { value: mats() }, uBack: { value: mats() }, uCars: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 uInvProj, uRot, uPrev; uniform vec3 uShift; uniform float uScale, uAspect; uniform mat4 uInto[${CARS}], uBack[${CARS}]; uniform int uCars;
        void main() {
          float z = texture2D(tDepth, vUv).r;
          vec4 v = uInvProj * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0); vec3 p = (uRot * vec4(v.xyz / v.w, 1.0)).xyz, q = p + uShift;
          if (z >= 0.999999) q = p; // the sky is endlessly far off: only turning the camera moves it
          else for (int i = 0; i < ${CARS}; i++) {
            if (i >= uCars) break;
            vec3 c = (uInto[i] * vec4(p, 1.0)).xyz;
            if (abs(c.x - 0.1) < 3.1 && abs(c.z) < 1.15 && c.y > 0.035 && c.y < 1.4) { q = (uBack[i] * vec4(c, 1.0)).xyz; break; }
          }
          vec4 o = uPrev * vec4(q, 1.0); vec2 d = o.w > 0.01 ? (vUv - (o.xy / o.w * 0.5 + 0.5)) * uScale : vec2(0.0);
          float len = length(d * vec2(uAspect, 1.0)); d *= min(1.0, 0.085 / max(len, 1e-5)); // a whole frame smeared end to end is only mush
          gl_FragColor = vec4(d, 0.0, 1.0);
        }` });
    this.blur = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { tDiffuse: { value: null }, tPath: { value: this.target.texture }, uSize: { value: new THREE.Vector2(width, height) } },
      vertexShader: VERT,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse, tPath; uniform vec2 uSize;
        void main() {
          vec4 here = texture2D(tDiffuse, vUv); vec2 d = texture2D(tPath, vUv).rg; float px = length(d * uSize);
          if (px < 0.75) { gl_FragColor = here; return; }
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
          float n = clamp(px * 0.5, 4.0, 18.0); vec3 sum = here.rgb; float w = 1.0;
          for (float k = 0.0; k < n; k += 1.0) {
            vec2 uv = vUv + d * ((k + 0.5 + jitter) / n - 0.5); if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
            float s = length(texture2D(tPath, uv).rg * uSize), a = s > px * 0.3 ? 1.0 : 0.0; // something sharp standing in the way does not smear into it
            sum += min(texture2D(tDiffuse, uv).rgb, vec3(30.0)) * a; w += a;
          }
          gl_FragColor = vec4(sum / w, here.a);
        }` });
    this.quad = new FullScreenQuad();
  }

  setSize(w, h) { this.target.setSize(w, h); this.blur.uniforms.uSize.value.set(w, h); }

  render(renderer, writeBuffer, readBuffer) {
    const { camera, cars, now, prev } = this, u = this.paths.uniforms;
    now.pos.setFromMatrixPosition(camera.matrixWorld); now.rot.extractRotation(camera.matrixWorld); camera.getWorldDirection(now.dir);
    const cut = !this.primed || now.pos.distanceTo(prev.pos) > 12 || now.dir.dot(prev.dir) < 0.9; // another camera, not a move
    u.uInvProj.value.copy(camera.projectionMatrixInverse); u.uRot.value.copy(now.rot); u.uShift.value.subVectors(now.pos, prev.pos); u.uPrev.value.copy(prev.viewProj);
    u.uAspect.value = camera.aspect; u.uScale.value = cut ? 0 : this.strength * Math.min(3, SHUTTER / Math.max(this.dt, 1e-3));
    const near = cars.map((c, i) => [c.visible ? c.position.distanceToSquared(now.pos) : Infinity, i]).sort((a, b) => a[0] - b[0]).slice(0, CARS).filter(([d]) => d < 9e4);
    near.forEach(([, i], k) => {
      const into = u.uInto.value[k].copy(cars[i].matrixWorld); into.elements[12] -= now.pos.x; into.elements[13] -= now.pos.y; into.elements[14] -= now.pos.z; into.invert();
      const back = u.uBack.value[k].copy(prev.cars[i]); back.elements[12] -= prev.pos.x; back.elements[13] -= prev.pos.y; back.elements[14] -= prev.pos.z;
    });
    u.uCars.value = near.length;
    if (u.uScale.value > 0) { renderer.setRenderTarget(this.target); this.quad.material = this.paths; this.quad.render(renderer); } else { renderer.setRenderTarget(this.target); renderer.clear(true, false, false); }
    this.blur.uniforms.tDiffuse.value = readBuffer.texture; this.quad.material = this.blur;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    // Remember where everything was, for the next frame.
    prev.pos.copy(now.pos); prev.dir.copy(now.dir); prev.viewProj.copy(now.rot).invert().premultiply(camera.projectionMatrix); cars.forEach((c, i) => prev.cars[i].copy(c.matrixWorld)); this.primed = true;
  }

  dispose() { this.target.dispose(); this.paths.dispose(); this.blur.dispose(); this.quad.dispose(); }
}

// The last touch of a real camera: a little light lost towards the corners, and the sensor's grain.
export const LensShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1.78 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uTime, uAspect;
    float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv); vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) / uAspect; float r = dot(d, d);
      c.rgb *= 1.0 - 0.42 * r; float l = dot(c.rgb, vec3(0.3, 0.6, 0.1));
      float g = h(gl_FragCoord.xy + floor(uTime * 60.0) * vec2(17.0, 59.0)) + h(gl_FragCoord.xy * 0.71 + floor(uTime * 60.0) * 31.0) - 1.0;
      gl_FragColor = vec4(c.rgb + g * 0.02 * (1.0 - 0.6 * l), c.a);
    }`,
};
