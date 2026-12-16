// The pit lane: its road, painted lines and team boxes, the garages, the walls either side and the cutting
// that takes the exit under turn 1. Built along the same path the cars drive (race.json's pitLane).
import * as THREE from 'three';
import { DOOR, garageInteriors } from './garages.js';
import { facadeTextures } from './scenery.js';
import { roomsBehindGlass } from './interiors.js';
import { W, pbr, asphaltMaterial, canvasTexture, roofMaterial, applyFloodMask, LANE_HALF, BOX_DEPTH } from './world.js';

const SHOULDER = 0.6, GARAGE_H = 4.6, ROOF_H = 11.6;
const at = (q, o, z) => W(q.x - q.ty * o, q.y + q.tx * o, z);

// A ribbon along lane points between two sideways offsets (left > right), facing up.
function ribbon(pts, left, right, height, vScale = 1 / 3, uOf = null) {
  const pos = [], uv = [], idx = []; let v = 0;
  pts.forEach((q, k) => {
    if (k) v += Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) * vScale;
    pos.push(...at(q, left(q), height(q)).toArray(), ...at(q, right(q), height(q)).toArray());
    const u = uOf ? uOf(q) : null; uv.push(...(u == null ? [0, v, 1, v] : [u, 1, u, 0]));
    if (k) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// A wall along lane points at a sideways offset, between two heights. `uOf` maps a point to a texture column.
function upright(pts, offset, bottom, top, uOf = null, perMetre = 0.25) {
  const pos = [], uv = [], idx = []; let v = 0;
  pts.forEach((q, k) => {
    if (k) v += Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) * perMetre;
    const b = bottom(q), t = top(q), u = uOf ? uOf(q) : v;
    pos.push(...at(q, offset(q), b).toArray(), ...at(q, offset(q), t).toArray()); uv.push(u, 0, u, uOf ? 1 : (t - b) * perMetre);
    if (k) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// Garage fronts, one panel per team: the frames of two open doors and the team's name above.
function garageTexture(boxes, colors, u0, u1, emissive) {
  const Wd = 8192, H = 256, c = document.createElement('canvas'); c.width = Wd; c.height = H; const g = c.getContext('2d');
  const px = Wd / (u1 - u0), X = (u) => (1 - (u - u0) / (u1 - u0)) * Wd, yOf = (m) => H - (m / GARAGE_H) * H;
  g.fillStyle = emissive ? '#000' : '#c9ccd1'; g.fillRect(0, 0, Wd, H);
  if (!emissive) { g.fillStyle = '#8e9197'; g.fillRect(0, yOf(0.25), Wd, H); for (let u = u0; u < u1; u += 5.05) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(X(u), 0, 2, H); } }
  for (const b of boxes) {
    const col = colors[b.team] || '#888';
    for (const side of [-1, 1]) {
      const x = X(b.u + side * DOOR.offset) - DOOR.half * px, w = 2 * DOOR.half * px, top = yOf(DOOR.height);
      g.fillStyle = emissive ? '#000' : '#5d6066'; g.fillRect(x - 4, top, 4, H - top); g.fillRect(x + w, top, 4, H - top);
    }
    // Fascia above the doors.
    const fx = X(b.u + 9.6), fw = 19.2 * px, fy = yOf(GARAGE_H - 0.08), fh = yOf(3.62) - fy;
    g.fillStyle = emissive ? '#000' : col; g.fillRect(fx, fy, fw, fh);
    g.fillStyle = emissive ? '#000' : 'rgba(0,0,0,0.25)'; g.fillRect(fx, fy + fh - 4, fw, 4);
    if (!emissive) { const dark = parseInt(col.slice(1, 3), 16) * 0.3 + parseInt(col.slice(3, 5), 16) * 0.59 + parseInt(col.slice(5, 7), 16) * 0.11 > 150; g.fillStyle = dark ? '#111' : '#fff'; g.font = `700 ${fh * 0.62}px system-ui, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.team.toUpperCase(), fx + fw / 2, fy + fh * 0.5); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function buildPitLane(meta, tm, heightAt, flood, quality) {
  const group = new THREE.Group(), lane = tm.lane, pl = meta.pitLane;
  if (!lane.length) return { group, solids: [], garages: [], update() {} };
  const ground = lane.map((q) => ({ l: heightAt(...sideXY(q, q.left + SHOULDER)), r: heightAt(...sideXY(q, -q.right - SHOULDER)), c: heightAt(q.x, q.y) }));
  function sideXY(q, o) { return [q.x - q.ty * o, q.y + q.tx * o]; }
  lane.forEach((q, k) => { q.k = k; });

  // Road: darker and smoother than the track, concrete in front of the garages.
  const road = asphaltMaterial(0.075); road.polygonOffset = true; road.polygonOffsetFactor = 2; road.polygonOffsetUnits = 2;
  const surface = new THREE.Mesh(ribbon(lane, (q) => q.left + SHOULDER, (q) => -q.right - SHOULDER, (q) => q.z - 0.03), road); surface.receiveShadow = true; group.add(surface);
  const boxPts = lane.filter((q) => q.box > 0);
  const apronMat = pbr('concrete_wall_008', [1.5, 1], { color: 0x6c6e70, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); apronMat.map = null;
  const apron = new THREE.Mesh(ribbon(boxPts, () => -LANE_HALF - 0.1, (q) => -q.right - SHOULDER, (q) => q.z - 0.02, 1 / 4), apronMat); apron.receiveShadow = true; group.add(apron);

  // Paint: edge lines, the line between the fast lane and the boxes, and each team's box.
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const marks = [], white = new THREE.Color(0xd8d8d4), colored = (g, col) => { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let k = 0; k < n; k++) col.toArray(a, k * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g; };
  const solid = lane.filter((q) => q.u > 110 && q.u < pl.to - pl.from - 60);
  marks.push(colored(ribbon(solid, (q) => q.left - 0.1, (q) => q.left - 0.25, (q) => q.z - 0.012), white), colored(ribbon(solid, (q) => -q.right + 0.25, (q) => -q.right + 0.1, (q) => q.z - 0.012), white));
  marks.push(colored(ribbon(boxPts, () => -LANE_HALF + 0.08, () => -LANE_HALF - 0.08, (q) => q.z - 0.012), new THREE.Color(0xd9b400)));
  const span = pl.to - pl.from, pointAt = (u) => { const f = Math.max(0, Math.min(lane.length - 1.001, (u / span) * (lane.length - 1))), i = Math.floor(f), k = f - i, a = lane[i], b = lane[i + 1]; return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, tx: a.tx, ty: a.ty, u }; };
  const teamColor = Object.fromEntries(meta.drivers.map((d) => [d.team, d.color]));
  const bar = (u0, u1, o0, o1, col) => marks.push(colored(ribbon([pointAt(u0), pointAt(u1)], () => Math.max(o0, o1), () => Math.min(o0, o1), (q) => q.z - 0.008), col));
  for (const b of pl.boxes) {
    const c = new THREE.Color(teamColor[b.team] || '#888'), near = -2.65, far = -5.15, back = b.u - 3.3, front = b.u + 3.3;
    bar(back, front, near, near - 0.12, white); bar(back, front, far, far + 0.12, white); bar(back, back + 0.12, near, far, white);
    bar(front, front + 0.45, near, far, c); // where the front wheels stop
    for (const side of [near - 0.75, far + 0.75]) { bar(b.u + 1.35, b.u + 1.95, side - 0.2, side + 0.2, white); bar(b.u - 2.25, b.u - 1.65, side - 0.2, side + 0.2, white); }
  }
  {
    const merged = new THREE.BufferGeometry(), total = marks.reduce((n, g) => n + g.attributes.position.count, 0), P = new Float32Array(total * 3), C = new Float32Array(total * 3), N = new Float32Array(total * 3), I = []; let o = 0;
    for (const g of marks) { P.set(g.attributes.position.array, o * 3); C.set(g.attributes.color.array, o * 3); N.set(g.attributes.normal.array, o * 3); for (const i of g.index.array) I.push(i + o); o += g.attributes.position.count; }
    merged.setAttribute('position', new THREE.BufferAttribute(P, 3)); merged.setAttribute('color', new THREE.BufferAttribute(C, 3)); merged.setAttribute('normal', new THREE.BufferAttribute(N, 3)); merged.setIndex(I);
    const m = new THREE.Mesh(merged, paint); m.receiveShadow = true; group.add(m);
  }

  // Garages: open doors at lane level, two glazed floors of hospitality above, a roof that shades the boxes.
  const row = lane.filter((q) => q.box >= 0.98), u0 = row[0].u, u1 = row.at(-1).u, uOf = (q) => 1 - (q.u - u0) / (u1 - u0), face = (q) => -q.right - SHOULDER;
  const frontMat = new THREE.MeshStandardMaterial({ map: garageTexture(pl.boxes, teamColor, u0, u1, false), emissiveMap: garageTexture(pl.boxes, teamColor, u0, u1, true), emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.7, side: THREE.DoubleSide });
  // The wall is solid above the doors and between them; behind each pair of doors is the team's garage.
  const nearest = (u) => row.reduce((m, p) => (Math.abs(p.u - u) < Math.abs(m.u - u) ? p : m)), edge = (u) => ({ ...pointAt(u), right: nearest(u).right });
  const wall = (from, to, low, high) => {
    const g = upright([edge(from), ...row.filter((q) => q.u > from + 0.05 && q.u < to - 0.05), edge(to)], face, (q) => q.z + low, (q) => q.z + high, uOf), a = g.attributes.uv;
    for (let k = 0; k < a.count; k++) a.setY(k, (k % 2 ? high : Math.max(0, low)) / GARAGE_H);
    const m = new THREE.Mesh(g, frontMat); m.receiveShadow = true; group.add(m);
  };
  wall(u0, u1, DOOR.height, GARAGE_H);
  { let from = u0; for (const u of pl.boxes.flatMap((b) => [b.u - DOOR.offset, b.u + DOOR.offset]).sort((a, b) => a - b)) { if (u - DOOR.half > from + 0.1) wall(from, u - DOOR.half, -0.05, DOOR.height); from = Math.max(from, u + DOOR.half); } if (from < u1 - 0.1) wall(from, u1, -0.05, DOOR.height); }
  const garages = pl.boxes.map((b) => {
    const q = edge(b.u), o = at(q, face(q) - 0.04, q.z - 0.04), into = at(q, face(q) - 1.04, q.z - 0.04).sub(o).normalize(), up = new THREE.Vector3(0, 1, 0);
    return { matrix: new THREE.Matrix4().makeBasis(up.clone().cross(into), up, into).setPosition(o), color: teamColor[b.team] || '#888', team: b.team };
  }), rooms = garageInteriors(garages);
  group.add(rooms.mesh);
  // Two glazed floors of hospitality and offices, busy on race night.
  const upperMat = roomsBehindGlass(new THREE.MeshStandardMaterial({ ...facadeTextures('curtain'), emissive: 0xffffff, emissiveIntensity: 0, roughness: 1, metalness: 1, side: THREE.DoubleSide }), [3.2, 3.5, 6], { busy: 0.38 });
  const shell = new THREE.MeshStandardMaterial({ color: 0x8d9095, roughness: 0.75, side: THREE.DoubleSide });
  const upper = upright(row, face, (q) => q.z + GARAGE_H, (q) => q.z + ROOF_H, null, 1 / (3.2 * 8)); { const a = upper.attributes.uv; for (let k = 0; k < a.count; k++) a.setY(k, k % 2 ? 2 / 8 : 0); }
  group.add(new THREE.Mesh(upper, upperMat));
  // The terrace along the front of the upper floor: a slab, and a glass balustrade with a steel handrail.
  {
    const mid = GARAGE_H + 3.5, steel = new THREE.MeshStandardMaterial({ color: 0xb4b7ba, roughness: 0.35, metalness: 0.7 }), pane = new THREE.MeshStandardMaterial({ color: 0xa9bcc4, transparent: true, opacity: 0.16, roughness: 0.08, metalness: 0.3, side: THREE.DoubleSide, depthWrite: false });
    for (const [h, reach] of [[GARAGE_H, 1.6], [mid, 1.5]]) {
      const lip = (q) => face(q) + reach;
      for (const g of [ribbon(row, lip, face, (q) => q.z + h + 0.12), ribbon(row, face, lip, (q) => q.z + h - 0.12), upright(row, lip, (q) => q.z + h - 0.12, (q) => q.z + h + 0.12)]) { const m = new THREE.Mesh(g, shell); m.receiveShadow = true; group.add(m); }
      group.add(new THREE.Mesh(upright(row, (q) => lip(q) - 0.08, (q) => q.z + h + 0.14, (q) => q.z + h + 1.12), pane));
      for (const g of [upright(row, (q) => lip(q) - 0.05, (q) => q.z + h + 1.1, (q) => q.z + h + 1.17), ribbon(row, (q) => lip(q) - 0.05, (q) => lip(q) - 0.12, (q) => q.z + h + 1.17)]) group.add(new THREE.Mesh(g, steel));
    }
    applyFloodMask(steel, flood, 0.5); applyFloodMask(pane, flood, 0.5);
  }
  const roofMat = roofMaterial(0x9a9ca0, [1, 1 / 7], { side: THREE.DoubleSide });
  const DEPTH = 17, back = (q) => face(q) - DEPTH;
  group.add(new THREE.Mesh(upright(row, back, (q) => q.z - 2.5, (q) => q.z + ROOF_H), shell));
  const roof = new THREE.Mesh(ribbon(row, (q) => face(q) + 3.2, (q) => back(q) - 0.6, (q) => q.z + ROOF_H + 0.25), roofMat); roof.castShadow = true; group.add(roof);
  group.add(new THREE.Mesh(upright(row, (q) => face(q) + 3.2, (q) => q.z + ROOF_H - 0.35, (q) => q.z + ROOF_H + 0.25), shell)); // roof edge
  // Air handling units, ducts and hatches on the garage roof, as on any building full of offices.
  {
    const units = [], rnd = (a, b) => a + Math.random() * (b - a);
    for (let k = 4; k < row.length - 4; k += 3) for (const depth of [5.5, 11.5]) {
      if (Math.random() < 0.35) continue;
      const q = row[k], o = face(q) - depth + rnd(-1.2, 1.2), duct = Math.random() < 0.3, h = duct ? 0.5 : rnd(0.9, 2.1);
      units.push({ p: at(q, o, q.z + ROOF_H + 0.25 + h / 2), h: Math.atan2(q.ty, q.tx), s: duct ? [rnd(5, 9), h, 0.6] : [rnd(1.6, 4), h, rnd(1.4, 2.4)], c: rnd(0.45, 0.8) });
    }
    const unitMat = new THREE.MeshStandardMaterial({ color: 0xa6a9ad, roughness: 0.6, metalness: 0.3 }), mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), unitMat, units.length), o = new THREE.Object3D();
    units.forEach((u, k) => { o.position.copy(u.p); o.rotation.y = u.h; o.scale.set(...u.s); o.updateMatrix(); mesh.setMatrixAt(k, o.matrix); mesh.setColorAt(k, new THREE.Color().setScalar(u.c)); });
    mesh.castShadow = mesh.receiveShadow = true; applyFloodMask(unitMat, flood, 0.3); group.add(mesh);
  }
  for (const q of [row[0], row.at(-1)]) { // end walls
    const g = new THREE.BufferGeometry(), a = at(q, face(q), q.z - 2.5), b = at(q, back(q), q.z - 2.5), c = at(q, back(q), q.z + ROOF_H), d = at(q, face(q), q.z + ROOF_H);
    g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, a, c, d].flatMap((v) => v.toArray()), 3)); g.computeVertexNormals(); group.add(new THREE.Mesh(g, shell));
  }
  for (const m of group.children) m.castShadow ||= m.material === shell;

  // Walls. Either side of the lane wherever the track's own barrier is not already there, and deep ones
  // where the lane runs in its cutting. Under the track they carry the roof of the tunnel.
  const concrete = pbr('concrete_wall_008', [1, 1], { color: 0x77797a, roughness: 0.85, side: THREE.DoubleSide }); concrete.map = null; // the scan is tan; pit walls are grey
  const station = (x, y) => { let bd = Infinity, bi = 0; for (let i = 0; i < tm.n; i++) { const d = (tm.x[i] - x) ** 2 + (tm.y[i] - y) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  const info = lane.map((q) => { const j = station(q.x, q.y); return { j, lat: -(q.x - tm.x[j]) * tm.ty[j] + (q.y - tm.y[j]) * tm.tx[j] }; });
  for (const side of [1, -1]) {
    const off = (q) => (side > 0 ? q.left + SHOULDER : -q.right - SHOULDER), gr = (q) => (side > 0 ? ground[q.k].l : ground[q.k].r);
    const tops = lane.map((q, k) => {
      if (side < 0 && q.box >= 0.98) return null; // the garages
      const [x, y] = sideXY(q, off(q)), { j, lat } = info[k], w = -(x - tm.x[j]) * tm.ty[j] + (y - tm.y[j]) * tm.tx[j], deep = gr(q) - q.z > 0.5;
      const name = w > 0 ? 'left' : 'right', reach = tm.hw[j] + tm.runoff[name][j], near = Math.hypot(x - tm.x[j], y - tm.y[j]) < 60;
      if (deep) return near && Math.abs(w) < reach + 1.5 ? gr(q) + 0.04 : gr(q) + 1.0; // up to the road above, or to a parapet at ground level
      if (!near) return q.z + 1.0;
      if (Math.abs(w) < tm.hw[j] + 0.5) return null; // on the track itself: where the lane joins
      if (tm.byPit[name][j] && !tm.open[name][j] && Math.abs(w) < Math.abs(lat)) return null; // the track's barrier does it
      return q.z + 1.0;
    });
    let run = [];
    const flush = () => { if (run.length > 1) { const m = new THREE.Mesh(upright(run, off, (q) => q.z - 0.06, (q) => tops[q.k]), concrete); m.castShadow = m.receiveShadow = true; group.add(m); } run = []; };
    lane.forEach((q, k) => { if (tops[k] == null) flush(); else run.push(q); }); flush();
  }
  const under = lane.filter((q, k) => { const { j, lat } = info[k]; return ground[k].c - q.z > 2.5 && Math.abs(lat) < tm.hw[j] + Math.max(tm.runoff.left[j], tm.runoff.right[j]) + 4; });
  if (under.length > 1) group.add(new THREE.Mesh(ribbon(under, (q) => q.left + SHOULDER, (q) => -q.right - SHOULDER, (q) => ground[q.k].c - 0.35, 1 / 4), new THREE.MeshStandardMaterial({ color: 0x4b4d50, roughness: 0.9, side: THREE.DoubleSide })));

  for (const mat of [road, apronMat, paint, concrete, shell, frontMat, upperMat, roofMat]) applyFloodMask(mat, flood, 0.5);
  const solids = [{ p: [...row.map((q) => sideXY(q, face(q))), ...[...row].reverse().map((q) => sideXY(q, back(q)))].flat(), bottom: -1e9, top: W(0, 0, Math.max(...row.map((q) => q.z)) + ROOF_H).y }];
  return { group, solids, garages, update(night) { rooms.update(night); frontMat.emissiveIntensity = 0.12 + 0.75 * night; upperMat.emissiveIntensity = 0.35 + 0.6 * night; upperMat.metalness = 1 - 0.6 * night; upperMat.color.setScalar(0.8 - 0.25 * night); } };
}
