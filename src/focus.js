// A long lens holds only one distance sharp. On the broadcast the car is in focus and what is well behind it goes
// soft, a post close to the camera becomes a haze, and the wire of a fence the camera shoots through disappears.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const MOST = 16; // the widest blur drawn, in pixels of a picture 1080 high (radius)

export class FocusPass extends Pass {
  constructor(camera, depthTexture) {
    super(); this.camera = camera; this.distance = 100; this.opening = 0; this.enabled = false;
    this.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { tDiffuse: { value: null }, tDepth: { value: depthTexture }, uSize: { value: new THREE.Vector2(1, 1) }, uClip: { value: new THREE.Vector2(0.1, 12000) }, uFocus: { value: 100 }, uLens: { value: 0 }, uMost: { value: MOST } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse, tDepth; uniform vec2 uSize, uClip; uniform float uFocus, uLens, uMost;
        float away(vec2 uv) { float z = texture2D(tDepth, uv).r; return uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x)); }
        float circle(float d) { return clamp(uLens * (1.0 / uFocus - 1.0 / max(d, 0.5)), -uMost, uMost * 0.6); } // + behind, - in front
        void main() {
          vec4 here = texture2D(tDiffuse, vUv); float d0 = away(vUv), c0 = circle(d0); vec3 sum = min(here.rgb, vec3(30.0)); float w = 1.0;
          float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
          for (int k = 0; k < 28; k++) {
            float f = sqrt((float(k) + 0.5) / 28.0), r = f * uMost, a = float(k) * 2.3999632 + turn; vec2 uv = vUv + vec2(cos(a), sin(a)) * r / uSize;
            float d = away(uv), c = circle(d), reach = abs(c);
            // What lies behind cannot spread over something in front of it that is sharper.
            if (d > d0) reach = min(reach, abs(c0));
            float m = smoothstep(r - 1.0, r + 1.0, reach) ; sum += min(texture2D(tDiffuse, uv).rgb, vec3(30.0)) * m; w += m;
          }
          gl_FragColor = vec4(sum / w, here.a);
        }` });
    this.quad = new FullScreenQuad(this.material);
  }
  setSize(w, h) { this.material.uniforms.uSize.value.set(w, h); }
  // `opening`: the width of the lens's front glass that is in use, in metres; 0 is everything sharp.
  set(opening, distance) { this.opening = opening; this.distance = distance; this.enabled = opening > 0; }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms, { camera } = this, high = u.uSize.value.y;
    u.tDiffuse.value = readBuffer.texture; u.uClip.value.set(camera.near, camera.far); u.uFocus.value = this.distance; u.uMost.value = MOST * (high / 1080);
    u.uLens.value = (this.opening / 2) * camera.projectionMatrix.elements[5] * high * 0.5;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
  }
  dispose() { this.material.dispose(); this.quad.dispose(); }
}

// The debris fence: wire a few millimetres thick, spread out by the same lens until nothing is left of it.
export function seeThroughWire(material, focus) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer); shader.uniforms.uWireFocus = focus;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uWireFocus;')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n{ float smear = uWireFocus.x * abs(1.0 - length(vViewPosition) / uWireFocus.y); diffuseColor.a *= 0.012 / (0.012 + smear); }');
  };
  material.customProgramCacheKey = () => `${key.call(material)} wire`; material.needsUpdate = true;
}
