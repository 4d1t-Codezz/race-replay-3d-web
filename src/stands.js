// Grandstands with seats, a crowd that can cheer, and clickable sections for the seat picker.
// Each stand is described by where it sits along the lap (metres after the start/finish line).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCrowd } from './crowd.js';
import { W, roofMaterial, pbr, applyFloodMask } from './world.js';
import { forecourt, forecourtMaterials, seatShell } from './forecourt.js';

const ROW_DEPTH = 0.9, ROW_RISE = 0.5, SEAT_W = 0.55, SEATED_EYE = 1.24, // seat 0.44 m + seated eye 0.8 m
  MAX_DEPTH = 40, FENCE_GAP = 2.5, MAX_SETBACK = 25;

// Local frame of a stand: +X along the track, +Z away from the track, +Y up; origin at the front edge.
function standFrame(tm, s, side, setback) {
  const i = tm.stationIndex(s), ro = side > 0 ? tm.runoff.left[i] : tm.runoff.right[i];
  const origin = tm.point(i, side * (tm.hw[i] + ro + setback));
  const out = new THREE.Vector3(-tm.ty[i] * side, 0, -tm.tx[i] * side).normalize();
  const along = new THREE.Vector3(out.z, 0, -out.x); // up x out
  const m = new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), out).setPosition(origin);
  return { matrix: m, trackPoint: tm.point(i, 0, 1) };
}

// Frame from a real grandstand footprint (OpenStreetMap, in data metres): long axis along the stand,
// origin on the long edge facing the track, +Z pointing away from the track.
// Real stands can bend round a corner in two or more straight wings; the stand follows the longest wing,
// whose direction is the footprint's longest edge, and keeps only the outline within a stand's depth of it.
function footprintFrame(tm, flat) {
  const P = []; for (let i = 0; i < flat.length; i += 2) P.push([flat[i], flat[i + 1]]);
  let best = 0, ux = 1, uy = 0, ax = 0, ay = 0;
  P.forEach(([x, y], i) => { const [x2, y2] = P[(i + 1) % P.length], l = Math.hypot(x2 - x, y2 - y); if (l > best) { best = l; ux = (x2 - x) / l; uy = (y2 - y) / l; ax = x; ay = y; } });
  const px = -uy, py = ux, wing = P.filter(([x, y]) => Math.abs((x - ax) * px + (y - ay) * py) < MAX_DEPTH);
  let lmin = Infinity, lmax = -Infinity, wmin = Infinity, wmax = -Infinity;
  for (const [x, y] of wing) { const l = (x - ax) * ux + (y - ay) * uy, w = (x - ax) * px + (y - ay) * py; lmin = Math.min(lmin, l); lmax = Math.max(lmax, l); wmin = Math.min(wmin, w); wmax = Math.max(wmax, w); }
  const cx = ax, cy = ay;
  const lc = (lmin + lmax) / 2, mx = cx + ux * lc, my = cy + uy * lc;
  const near = (x, y) => { let bd = Infinity, bi = 0; for (let i = 0; i < tm.n; i += 2) { const d = Math.hypot(tm.x[i] - x, tm.y[i] - y); if (d < bd) { bd = d; bi = i; } } return [bd, bi]; };
  const [dA] = near(mx + px * wmin, my + py * wmin), [dB] = near(mx + px * wmax, my + py * wmax);
  const frontW = dA < dB ? wmin : wmax, outSign = dA < dB ? 1 : -1;
  const ox = mx + px * frontW, oy = my + py * frontW, [, ti] = near(ox, oy);
  const origin = W(ox, oy, tm.z[ti]);
  const out = new THREE.Vector3(px * outSign, 0, -py * outSign).normalize();
  const along = new THREE.Vector3(out.z, 0, -out.x);
  return { matrix: new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), out).setPosition(origin), trackPoint: tm.point(ti, 0, 1), length: lmax - lmin, depth: wmax - wmin };
}

// Stepped seating profile: rows rise away from the track (+Z), extruded along X.
function staircase(rows, length) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (let r = 0; r < rows; r++) { shape.lineTo(r * ROW_DEPTH, (r + 1) * ROW_RISE); shape.lineTo((r + 1) * ROW_DEPTH, (r + 1) * ROW_RISE); }
  shape.lineTo(rows * ROW_DEPTH, 0); shape.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  // Shape x -> local Z, shape y -> Y, extrusion -> X.
  g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)));
  g.translate(-length / 2, 0, 0); g.computeVertexNormals();
  return g;
}

// Where a stand goes and how big it is: from its real footprint when OpenStreetMap has one, otherwise from
// its distance along the lap. `matrix` is the stand's local frame (see standFrame), centred along its length.
export function placeStand(tm, spec, sLine, footprints = []) {
  const fp = footprints.find((f) => f.name === spec.name);
  const frame = fp ? footprintFrame(tm, fp.p) : standFrame(tm, sLine + spec.at, spec.side, spec.setback ?? 2.5);
  const len = fp ? Math.min(260, Math.max(60, frame.length)) : spec.length ?? 120;
  const rows = fp ? Math.max(10, Math.min(24, Math.floor((frame.depth * 0.8) / ROW_DEPTH))) : spec.rows ?? 18;
  // Map footprints are only good to a few metres, so a stand can land on the road (the West Grandstand's
  // front edge sat 3 m from the centre line). Set it back behind the run-off, then keep only the longest
  // stretch that stays clear of any other part of the track (a stand drawn straight past a bend).
  const back = setback(tm, frame.matrix, len, rows);
  const { from, to } = clearSpan(tm, frame.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, back)), len, rows);
  const matrix = frame.matrix.clone().multiply(new THREE.Matrix4().makeTranslation((from + to) / 2, 0, back));
  return { matrix, trackPoint: frame.trackPoint, len: to - from, rows };
}

// How far to move a stand back (local +Z) so its front row stands behind the run-off and fence of the
// stretch of track it faces. Only track running alongside counts; track behind or crossing is clearSpan's job.
function setback(tm, matrix, len, rows) {
  const inv = matrix.clone().invert();
  let back = 0;
  for (let i = 0; i < tm.n; i++) {
    const c = tm.point(i, 0).applyMatrix4(inv);
    if (Math.abs(c.x) > len / 2 || c.z < -30 || c.z > rows * ROW_DEPTH) continue;
    const towards = tm.point(i, 1).applyMatrix4(inv).z > c.z ? 1 : -1; // which side of the road the stand is on
    const edge = tm.point(i, towards * (tm.hw[i] + (towards > 0 ? tm.runoff.left[i] : tm.runoff.right[i]) + FENCE_GAP)).applyMatrix4(inv);
    back = Math.max(back, edge.z);
  }
  return Math.min(back, MAX_SETBACK);
}

// Longest run along a stand (local x, centred on 0) with no track nearby in front of, under or behind it.
// The margin covers the roof, which overhangs the ends by 2 m, plus room to walk past.
function clearSpan(tm, matrix, len, rows) {
  const inv = matrix.clone().invert(), deep = rows * ROW_DEPTH + 3, top = rows * ROW_RISE + 7, margin = 5;
  const blocked = [];
  for (let i = 0; i < tm.n; i++) for (const d of [-tm.hw[i] - 2, 0, tm.hw[i] + 2]) {
    const q = tm.point(i, d).applyMatrix4(inv);
    if (q.z > -3 && q.z < deep && q.y > -3 && q.y < top && Math.abs(q.x) < len / 2 + margin) blocked.push(q.x);
  }
  const cuts = [-len / 2 - margin, ...blocked.sort((a, b) => a - b), len / 2 + margin];
  let from = 0, to = 0;
  for (let k = 1; k < cuts.length; k++) if (cuts[k] - cuts[k - 1] - 2 * margin > to - from) { from = cuts[k - 1] + margin; to = cuts[k] - margin; }
  return { from, to };
}

export function buildStands(tm, specs, quality, sLine, footprints = [], fans = true, ground = null) {
  const paving = ground && forecourtMaterials(ground.flood);
  const group = new THREE.Group();
  const stands = [];
  const crowdTime = { value: 0 };

  for (const spec of specs) {
    const { matrix, trackPoint, len, rows } = placeStand(tm, spec, sLine, footprints);
    const g = new THREE.Group(); g.applyMatrix4(matrix); group.add(g);
    const concrete = pbr('concrete_wall_008', [0.35, 0.35], { color: 0x74767a, roughness: 0.92 }); concrete.map = null; // the scan is tan
    if (ground) applyFloodMask(concrete, ground.flood, 0.5);
    const tiers = new THREE.Mesh(staircase(rows, len), concrete); tiers.castShadow = tiers.receiveShadow = true; g.add(tiers);
    if (ground) g.add(forecourt(tm, matrix, len, ROW_RISE, ground.heightAt, paving));
    const roofH = rows * ROW_RISE + 4.5;
    // A roof's underside is in its own shade: drawn white it reads as a bright wedge from the seats.
    const roofTop = roofMaterial(0xa9abad, [Math.max(1, Math.round(len / 18)), 1]); // pale, but drawn white it burns out at dusk
    const roofUnder = new THREE.MeshStandardMaterial({ color: 0x5d6168, roughness: 0.8, metalness: 0.3 });
    const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 4, 0.35, rows * ROW_DEPTH + 3), [roofTop, roofTop, roofTop, roofUnder, roofTop, roofTop]);
    roof.position.set(0, roofH, (rows * ROW_DEPTH) / 2 + 0.5); roof.rotation.x = -0.06; roof.castShadow = true; g.add(roof);
    for (let x = -len / 2; x <= len / 2; x += 20) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, roofH, 6), concrete); col.position.set(x, roofH / 2, rows * ROW_DEPTH + 0.3); g.add(col);
    }
    // Clad back and end walls close the stand in, as on the real temporary stands.
    const clad = new THREE.MeshStandardMaterial({ color: 0xd9dbe0, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(len, roofH), clad); back.position.set(0, roofH / 2, rows * ROW_DEPTH + 0.6); g.add(back);
    const endShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(rows * ROW_DEPTH + 0.6, 0), new THREE.Vector2(rows * ROW_DEPTH + 0.6, roofH), new THREE.Vector2(0, ROW_RISE + 1.1)]);
    for (const sx of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.ShapeGeometry(endShape), clad);
      end.rotation.y = -Math.PI / 2; end.position.set(sx * (len / 2 + 0.05), 0, 0); end.castShadow = true; g.add(end);
    }
    const board = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(40, len * 0.4), 3.75), new THREE.MeshBasicMaterial({ map: labelTexture(spec.name, spec.color), color: 0x9a9a9a }));
    board.position.set(0, roofH - 1.8, -1.4); board.rotation.y = Math.PI; g.add(board);

    const perRow = Math.floor(len / SEAT_W), occupancy = !fans ? 0 : quality === 'low' ? 0.45 : 0.9;
    // Moulded bucket seats (base + backrest), then one spectator on most of them.
    const seatBase = new THREE.BoxGeometry(SEAT_W * 0.82, 0.08, 0.42); seatBase.translate(0, 0.4, 0);
    const seatBack = new THREE.BoxGeometry(SEAT_W * 0.82, 0.42, 0.06); seatBack.rotateX(-0.12); seatBack.translate(0, 0.62, 0.2);
    const seatGeo = seatShell(SEAT_W * 0.84);
    const seatFar = mergeGeometries([seatBase, seatBack]), seatMat = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.55, side: THREE.DoubleSide }), blocks = new Map();
    if (ground) applyFloodMask(seatMat, ground.flood, 0.6);
    const m = new THREE.Matrix4(), seatToCrowd = new Int32Array(rows * perRow).fill(-1), people = [];
    for (let r = 0; r < rows; r++) for (let sIdx = 0; sIdx < perRow; sIdx++) {
      const x = -len / 2 + (sIdx + 0.5) * SEAT_W, y = (r + 1) * ROW_RISE, z = r * ROW_DEPTH + ROW_DEPTH * 0.55;
      if (isAisle(sIdx)) continue; // stairway: no seat, no fan
      const block = Math.floor((x + len / 2) / 24); if (!blocks.has(block)) blocks.set(block, []);
      blocks.get(block).push(new THREE.Matrix4().makeTranslation(x, y, z)); // backrest away from the track
      if (Math.random() < occupancy) {
        seatToCrowd[r * perRow + sIdx] = people.length;
        people.push(new THREE.Matrix4().makeRotationY(Math.PI + (Math.random() - 0.5) * 0.25).setPosition(x, y + 0.44, z + 0.03)); // back against the backrest, heels clear of the row in front
      }
    }
    const crowd = makeCrowd(people, crowdTime);
    // Seats in blocks of 24 m: one out of the picture is skipped, and from 40 m away the legs are left off.
    const seatBlocks = [...blocks.values()].map((list) => {
      const c = new THREE.Color(), levels = [seatGeo, seatFar].map((geo) => {
        const mesh = new THREE.InstancedMesh(geo, seatMat, list.length);
        list.forEach((mat, i) => { mesh.setMatrixAt(i, mat); mesh.setColorAt(i, c.setScalar(0.86 + 0.14 * Math.abs(Math.sin(i * 91.7)))); }); // sun-faded unevenly
        mesh.receiveShadow = true; mesh.visible = false; g.add(mesh); return mesh;
      });
      levels[0].computeBoundingSphere(); levels[1].boundingSphere = levels[0].boundingSphere;
      return { levels, sphere: levels[0].boundingSphere };
    });
    const updateSeats = (eye) => { for (const b of seatBlocks) { const near = eye.distanceTo(b.sphere.center) - b.sphere.radius < 40; b.levels[0].visible = near; b.levels[1].visible = !near; } };
    g.add(crowd.group);

    // Invisible pick boxes, one per section, lettered A, B, C... along the track.
    const sections = [], nSec = Math.max(2, Math.round(len / 20)), secLen = len / nSec;
    for (let si = 0; si < nSec; si++) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(secLen, rows * ROW_RISE + 2, rows * ROW_DEPTH), new THREE.MeshBasicMaterial({ color: 0x3fa9ff, transparent: true, opacity: 0, depthWrite: false }));
      box.position.set(-len / 2 + (si + 0.5) * secLen, (rows * ROW_RISE) / 2 + 1, (rows * ROW_DEPTH) / 2);
      box.userData = { standId: spec.id, section: String.fromCharCode(65 + si) };
      g.add(box); sections.push(box);
    }
    g.updateMatrixWorld(true);
    const lookPoint = spec.lookAt != null ? tm.point(tm.stationIndex(sLine + spec.lookAt), 0, 0.5) : null;
    stands.push({ ...spec, lookPoint, group: g, tiers, rows, len, perRow, sections, trackPoint, crowd, seatToCrowd, roofTop, updateSeats,
      center: new THREE.Vector3(0, (rows * ROW_RISE) / 2, (rows * ROW_DEPTH) / 2).applyMatrix4(g.matrixWorld) });
  }
  return { group, stands, crowdTime };
}

// Eye position for a seat (row 1 = front) and a default point to look at across the track.
export function seatView(stand, row, seat) {
  const x = -stand.len / 2 + (seat - 0.5) * SEAT_W, r = row - 1;
  const eye = new THREE.Vector3(x, (r + 1) * ROW_RISE + SEATED_EYE, r * ROW_DEPTH + ROW_DEPTH * 0.5).applyMatrix4(stand.group.matrixWorld);
  const look = stand.lookPoint?.clone() ?? new THREE.Vector3(x, 0, -30).applyMatrix4(stand.group.matrixWorld);
  return { eye, look };
}

// Empties the viewer's own seat and the two beside it: at 0.55 m a neighbour fills a third of the view.
export function emptySeat(stand, row, seat) {
  for (const s of [seat - 1, seat, seat + 1]) {
    if (s < 1 || s > stand.perRow) continue;
    const k = stand.seatToCrowd[(row - 1) * stand.perRow + (s - 1)];
    if (k >= 0) stand.crowd.hide(k);
  }
}

// Row/seat under a click on a section pick box.
export function seatFromHit(stand, worldPoint) {
  const local = stand.group.worldToLocal(worldPoint.clone());
  const row = Math.max(1, Math.min(stand.rows, Math.floor(local.z / ROW_DEPTH) + 1));
  let seat = Math.max(1, Math.min(stand.perRow, Math.floor((local.x + stand.len / 2) / SEAT_W) + 1));
  while (isAisle(seat - 1) && seat > 1) seat--; // a click on a stairway takes the seat beside it
  return { row, seat };
}

// Stairways up through the seats every 20 m (two seats wide), as on the real stands.
const AISLE_EVERY = 36;
const isAisle = (seatIndex) => seatIndex % AISLE_EVERY >= AISLE_EVERY - 2;

function labelTexture(text, color) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 96;
  const g = c.getContext('2d'); g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 1024, 96);
  g.fillStyle = '#' + new THREE.Color(color).getHexString(); g.fillRect(0, 88, 1024, 8);
  g.fillStyle = '#fff'; g.font = '600 58px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text.toUpperCase(), 512, 46);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
