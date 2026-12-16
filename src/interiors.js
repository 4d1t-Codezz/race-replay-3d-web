// Rooms behind the windows. A lit window painted on a wall is a flat tile; here each window looks into a room with
// its own ceiling lights, back wall, furniture and curtains, found by following the line of sight through the
// glass (no extra triangles). Beyond the distance where a window is a pixel or two, the painted one takes over.
// The material needs the maps from facadeTextures: one texture is 8 x 8 windows, glass marked in the metalness map.
const CELLS = 8;

// cell: [width, height, depth] of a room in metres. uplight: street and garden light on the foot of the wall.
export function roomsBehindGlass(material, cell, { uplight = 0, busy = 0 } = {}) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    prev?.call(material, shader, r);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWallP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWallP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWallP;
      float rmHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      vec3 roomSeen(vec2 cellP, vec3 wallN, vec3 along, vec3 ray) {
        const vec3 SIZE = vec3(${cell.map((v) => v.toFixed(2)).join(', ')});
        vec2 id = floor(cellP), f = fract(cellP); float a = rmHash(id), b = rmHash(id + 17.3), c = rmHash(id + 41.9), e = rmHash(id + 73.1);
        float crowd = mix(0.16, 0.5, rmHash(vec2(floor(cellP.x / ${(CELLS * 12).toFixed(1)}), 3.0))) + (rmHash(vec2(floor(cellP.x / ${(CELLS * 12).toFixed(1)}), id.y)) - 0.5) * 0.3 + ${busy.toFixed(2)};
        if (a > crowd) return vec3(0.0);
        vec3 lamp = b < 0.6 ? vec3(1.0, 0.70, 0.40) : b < 0.85 ? vec3(1.0, 0.86, 0.66) : vec3(0.78, 0.9, 1.0); float bright = 0.25 + 0.75 * c * c;
        vec3 d = vec3(dot(ray, along), ray.y, abs(dot(ray, wallN))) / SIZE, p = vec3(f, 0.0); d = mix(d, vec3(1e-4), lessThan(abs(d), vec3(1e-4)));
        // Curtains just inside the glass, drawn part of the way from either side.
        float open = 0.35 + 0.75 * e, side = abs(f.x - 0.5) * 2.0;
        if (side > open) return lamp * bright * (0.30 + 0.13 * sin(f.x * 95.0)) * (0.55 + 0.45 * f.y);
        vec3 t3 = (step(0.0, d) - p) / d; float t = min(t3.x, min(t3.y, t3.z)); vec3 h = p + d * t, col;
        // Furniture stands in the middle of the room, dark against the far wall.
        float tf = 0.55 / d.z; vec3 q = p + d * tf; float slot = floor(q.x * 5.0 + e * 5.0), tall = 0.08 + 0.36 * rmHash(vec2(slot, a * 91.0)) * step(0.3, rmHash(vec2(slot, b * 57.0)));
        float depth = 1.0 - 0.45 * h.z;
        if (tf < t && q.y < tall) col = lamp * (0.05 + 0.16 * rmHash(vec2(slot, 5.0)));
        else if (t == t3.y) col = d.y > 0.0 ? mix(lamp * 0.42, lamp * 3.2, step(abs(fract(h.x * 2.0) - 0.5), 0.13) * step(abs(fract(h.z * 2.0) - 0.5), 0.3)) : lamp * vec3(0.34, 0.27, 0.21) * depth;
        else if (t == t3.z) { float pic = step(abs(h.x - 0.28 - 0.4 * c), 0.13) * step(abs(h.y - 0.56), 0.13), door = step(abs(h.x - 0.85 + 0.6 * b), 0.09) * step(h.y, 0.68); col = lamp * mix(vec3(0.62, 0.56, 0.5), vec3(0.16, 0.18, 0.2) + 0.25 * vec3(a, c, e), max(pic, door)) * (0.5 + 0.5 * h.y); }
        else col = lamp * vec3(0.5, 0.45, 0.4) * depth * (0.45 + 0.5 * h.y);
        return col * bright;
      }`)
      .replace('#include <emissivemap_fragment>', `{
        vec2 cellP = vEmissiveMapUv * ${CELLS.toFixed(1)}, fw = fwidth(cellP); float far = smoothstep(0.22, 0.62, max(fw.x, fw.y)); vec3 seen = texture2D(emissiveMap, vEmissiveMapUv).rgb * 0.75;
        vec3 dx = dFdx(vWallP), dy = dFdy(vWallP), wallN = cross(dx, dy); wallN /= max(length(wallN), 1e-12); vec3 along = vec3(wallN.z, 0.0, -wallN.x); along /= max(length(along), 1e-4);
        along *= sign(dFdx(cellP.x) * dot(dx, along) + dFdy(cellP.x) * dot(dy, along));
        if (far < 1.0) { float glass = smoothstep(0.12, 0.3, texture2D(metalnessMap, vMetalnessMapUv).b); seen = mix(roomSeen(cellP, wallN, along, normalize(vWallP - cameraPosition)) * glass, seen, far); }
        if (!(seen.r >= 0.0 && seen.r < 20.0 && seen.g < 20.0 && seen.b < 20.0)) seen = vec3(0.0); // a wall seen exactly edge-on has no direction
        totalEmissiveRadiance *= seen;
        ${uplight ? `totalEmissiveRadiance += emissive * diffuseColor.rgb * vec3(1.0, 0.72, 0.44) * ${uplight.toFixed(2)} * exp(-max(cellP.y, 0.0) * ${(cell[1] / 6).toFixed(3)});` : ''}
      }`);
  };
  const key = `rooms ${cell} ${uplight} ${busy} ${material.customProgramCacheKey()}`; material.customProgramCacheKey = () => key;
  return material;
}
