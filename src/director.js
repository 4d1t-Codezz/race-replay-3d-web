// The TV coverage: which trackside camera is live, which car it follows, and how it frames it.
// A broadcast holds a shot while the car comes to the camera and goes past, changes its subject only on
// a cut, and zooms smoothly. Line of sight is checked against a height map of everything solid, which is
// cheap enough to plan a shot ahead instead of finding out half a second in that a roof is in the way.
import * as THREE from 'three';

const CELL = 3, STEP = 10;
const PAN = 75;  // degrees a second: faster than this and a pan is a blur
const REACH = 430; // metres: beyond this the car is lost among fences and boards
const HOLD = 3.5;  // seconds a trackside camera must be able to keep the car, or it is not worth cutting to

// Height map of solids. Each is a footprint (data x, y pairs) filled from `bottom` to `top` (world height).
export function buildSight(tm, solids, shell, heightAt, posts = []) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < tm.n; i += 4) { x0 = Math.min(x0, tm.x[i]); x1 = Math.max(x1, tm.x[i]); y0 = Math.min(y0, tm.y[i]); y1 = Math.max(y1, tm.y[i]); }
  x0 -= 520; y0 -= 520; x1 += 520; y1 += 520;
  const nx = Math.ceil((x1 - x0) / CELL), ny = Math.ceil((y1 - y0) / CELL), top = new Float32Array(nx * ny).fill(-1e9), bottom = new Float32Array(nx * ny).fill(1e9);
  for (const { p, top: t, bottom: b } of solids) {
    let ax = Infinity, bx = -Infinity, ay = Infinity, by = -Infinity;
    for (let k = 0; k < p.length; k += 2) { ax = Math.min(ax, p[k]); bx = Math.max(bx, p[k]); ay = Math.min(ay, p[k + 1]); by = Math.max(by, p[k + 1]); }
    for (let j = Math.max(0, Math.floor((ay - y0) / CELL)); j <= Math.min(ny - 1, Math.floor((by - y0) / CELL)); j++) {
      for (let i = Math.max(0, Math.floor((ax - x0) / CELL)); i <= Math.min(nx - 1, Math.floor((bx - x0) / CELL)); i++) {
        const x = x0 + (i + 0.5) * CELL, y = y0 + (j + 0.5) * CELL; let inside = false;
        for (let a = 0, c = p.length - 2; a < p.length; c = a, a += 2) if ((p[a + 1] > y) !== (p[c + 1] > y) && x < ((p[c] - p[a]) * (y - p[a + 1])) / (p[c + 1] - p[a + 1]) + p[a]) inside = !inside;
        if (inside) { const k = j * nx + i; top[k] = Math.max(top[k], t); bottom[k] = Math.min(bottom[k], b); }
      }
    }
  }
  // The advertising boards along both edges of the run-off, 1.1 m high: nothing much from close by, but across the
  // circuit a low line of sight ends in one, and all that shows of the car is its airbox.
  const boards = new Float32Array(nx * ny).fill(-1e9);
  for (let i = 0; i < tm.n; i++) for (const [side, ro] of [[1, tm.runoff.left], [-1, tm.runoff.right]]) {
    if ((side > 0 ? tm.open.left : tm.open.right)[i]) continue;
    const q = tm.point(i, side * (tm.hw[i] + ro[i])), k = Math.floor((-q.z - y0) / CELL) * nx + Math.floor((q.x - x0) / CELL);
    boards[k] = Math.max(boards[k], q.y + 1.1);
  }
  // Over the lie of the land and over the boards, down to the middle of the car.
  function overGround(from, to) {
    const dx = to.x - from.x, dy = to.y + 0.6 - from.y, dz = to.z - from.z, len = Math.hypot(dx, dy, dz);
    for (let m = 5; m < len - 3; m += 1.5) {
      const f = m / len, x = from.x + dx * f, y = -(from.z + dz * f), h = from.y + dy * f;
      if (h < heightAt(x, y) + 0.1) return false;
      const i = Math.floor((x - x0) / CELL), j = Math.floor((y - y0) / CELL);
      if (i >= 0 && j >= 0 && i < nx && j < ny && h < boards[j * nx + i]) return false;
    }
    return true;
  }
  const inv = shell ? (shell.updateMatrixWorld(true), shell.matrixWorld.clone().invert()) : null, a = new THREE.Vector3(), b = new THREE.Vector3();
  // Is the straight line between two points (world) free of solids? The last `stop` metres are not tested.
  function clear(fx, fy, fz, tx, ty, tz, stop = 3) {
    const dx = tx - fx, dy = ty - fy, dz = tz - fz, len = Math.hypot(dx, dy, dz), n = Math.ceil((len - stop) / 2.5);
    for (let s = 1; s < n; s++) {
      const f = (s * 2.5) / len, i = Math.floor((fx + dx * f - x0) / CELL), j = Math.floor((-(fz + dz * f) - y0) / CELL);
      if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const k = j * nx + i, h = fy + dy * f;
      if (h < top[k] && h > bottom[k]) return false;
    }
    if (inv) { // the hotel's lattice shell (a unit sphere in its own frame) is no window
      a.set(fx, fy, fz).applyMatrix4(inv); b.set(tx, ty, tz).applyMatrix4(inv);
      const d = b.clone().sub(a), k = Math.max(0, Math.min(1, -a.dot(d) / d.lengthSq())), near = a.clone().addScaledVector(d, k).length();
      if ((a.length() < 1) !== (b.length() < 1) || (near < 1 && a.length() > 1)) return false;
    }
    return true;
  }
  // The shot frames about 18 m by 32 m around the car, so test across that frame, not just the car:
  // a roof or a wall just under the line of sight otherwise fills half the picture.
  function canSee(from, to) {
    const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz) || 1, w = Math.max(7, d * 0.11), sx = (-dz / d) * w, sz = (dx / d) * w;
    return overGround(from, to) && clear(from.x, from.y, from.z, to.x, to.y + 0.8, to.z) && clear(from.x, from.y, from.z, to.x + sx, to.y + 0.8, to.z + sz) && clear(from.x, from.y, from.z, to.x - sx, to.y + 0.8, to.z - sz)
      && clear(from.x, from.y, from.z, to.x, to.y + 4, to.z) && clear(from.x, from.y, from.z, to.x + sx, to.y + 4, to.z + sz) && clear(from.x, from.y, from.z, to.x - sx, to.y + 4, to.z - sz);
  }
  // What a camera can see through but would rather not: how many debris fences, lamp masts and palms
  // stand across the view. Used to choose between cameras, never to rule one out.
  function veil(from, to) {
    const dx = to.x - from.x, dy = to.y + 0.6 - from.y, dz = to.z - from.z, len = Math.hypot(dx, dy, dz); let count = 0, last = -99;
    for (let m = 4; m < len - 3; m += 1.5) {
      const f = m / len, i = Math.floor((from.x + dx * f - x0) / CELL), j = Math.floor((-(from.z + dz * f) - y0) / CELL);
      if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const b = boards[j * nx + i], h = from.y + dy * f;
      if (b > -1e8 && h < b + 3.2 && h > b - 1.1 && m - last > 8) { count++; last = m; }
    }
    const l2 = dx * dx + dz * dz;
    for (const p of posts) {
      const f = ((p.x - from.x) * dx + (p.z - from.z) * dz) / l2; if (f < 0.02 || f > 0.97) continue;
      if (Math.hypot(from.x + dx * f - p.x, from.z + dz * f - p.z) < p.r + 5 * f && from.y + dy * f < p.top) count += p.w;
    }
    return count;
  }
  return { clear, canSee, veil };
}

export function createDirector({ tm, race, cars, cams, sight, onboardView, stops = [] }) {
  const L = tm.length, nS = Math.ceil(L / STEP), wrap = (s) => ((s % L) + L) % L;
  // What each camera can see of the track, every 10 m: planned once, so a shot can be chosen for how long it lasts.
  for (const c of cams) {
    c.vis = new Uint8Array(nS); c.veil = new Uint8Array(nS);
    for (let k = 0; k < nS; k++) { const p = tm.point(tm.stationIndex(k * STEP), 0); if (p.distanceTo(c.pos) < REACH && sight.canSee(c.pos, p)) { c.vis[k] = 1; c.veil[k] = Math.min(255, sight.veil(c.pos, p)); } }
  }
  const st = { cam: -1, focus: 0, age: 0, told: 99, dir: new THREE.Vector3(1, 0, 0), yaw: 0, blocked: 0, heli: false, board: false, boardAge: 0, check: 0, pair: 0, fov: 20, high: 62, highTo: 62, back: 115, side: 45, last: new THREE.Vector3(), heliPos: new THREE.Vector3(), retry: 0, sway: Math.random() * 100 };
  // Pit stops are covered from a camera on the gantry over the lane, one every so often.
  const pitShots = []; for (const s of [...stops].sort((a, b) => a.t0 - b.t0)) if (s.frame && s.t0 - 5 > (pitShots.at(-1)?.until ?? -1e9) + 25) pitShots.push({ ...s, from: s.t0 - 5, until: Math.min(s.t1, s.t0 + 9) + 1.5 });
  const aim = new THREE.Vector3(), tmp = new THREE.Vector3(), at = new THREE.Vector3(), from = new THREE.Vector3();
  const running = (t) => race.order(t).filter((ci) => !race.retired(ci, t));

  // The closest fight near the front; the leader if nobody is fighting.
  function pickFocus(t, order) {
    let best = order[0], score = Infinity;
    for (let k = 0; k < Math.min(10, order.length - 1); k++) {
      const g = race.distance(order[k], t) - race.distance(order[k + 1], t), sc = g + k * 2.5;
      if (g < 45 && sc < score) { score = sc; best = order[k + 1]; }
    }
    return best;
  }
  const gapAhead = (ci, t, order) => { const k = order.indexOf(ci); return k > 0 ? race.distance(order[k - 1], t) - race.distance(ci, t) : Infinity; };

  // How long a camera can keep a car that is at `s` now: until something hides it, it gets too far away, or it
  // goes by so close that the camera would have to whip round after it.
  const line = Array.from({ length: nS }, (_, k) => tm.point(tm.stationIndex(k * STEP), 0));
  const holds = (c, s, sp) => {
    const v = Math.max(sp, 12); let time = 0, before = null;
    for (let u = 0; u < 900 && time < 9; u += STEP) {
      const k = Math.floor(wrap(s + u) / STEP) % nS;
      if (!c.vis[k]) break;
      const to = line[k].clone().sub(c.pos).normalize();
      if (before && THREE.MathUtils.radToDeg(Math.acos(Math.min(1, to.dot(before)))) * (v / STEP) > PAN) break;
      before = to; time += STEP / v;
    }
    return time;
  };
  // The camera that will hold this car longest, coming towards it rather than going away.
  function pickCam(ci, t, leave = false) {
    const s = wrap(race.distance(ci, t)), pos = cars[ci].position, sp = cars[ci].userData.vel?.length() || 0; let best = -1, score = -Infinity;
    cams.forEach((c, k) => {
      const ahead = wrap(c.s - s), d = c.pos.distanceTo(pos);
      if (d < 22 || d > REACH || (leave && k === st.cam) || !sight.canSee(c.pos, pos)) return;
      if (leave && sight.veil(c.pos, pos)) return;
      const time = holds(c, s, sp); if (time < HOLD) return;
      // How cluttered the view is over the stretch this shot will cover.
      let veil = 0; for (let j = 0; j < 4; j++) veil += c.veil[Math.floor(wrap(s + (j / 3) * Math.min(time, 6) * Math.max(sp, 12)) / STEP) % nS] / 2;
      const sc = Math.min(time, 8) - Math.abs(d - 110) * 0.014 - (ahead > L / 2 ? 2 : 0) - Math.min(veil, 4) * 2.2 - Math.min(sight.veil(c.pos, pos), 2) * 1.5 - (k === st.cam ? 20 : 0);
      if (sc > score) { score = sc; best = k; }
    });
    return best;
  }

  function update(dt, t, camera, speed = 1) {
    let order = running(t); if (!order.length) order = race.order(t);
    const stop = pitShots.find((s) => t >= s.from && t < s.until);
    if (stop) {
      const { o, fwd, side } = stop.frame, pos = cars[stop.ci].position;
      if (st.pit !== stop) { st.pit = stop; st.focus = stop.ci; st.told = 0; st.age = 0; st.dir.set(0, 0, 0); } st.cam = -1; st.heli = st.board = false; st.age += dt; st.sway += dt;
      st.last.copy(pos);
      // Down the lane as the car comes in, then on the work, with the small drift of a camera on a remote head.
      const along = tmp.subVectors(pos, o).dot(fwd); aim.copy(o).addScaledVector(fwd, THREE.MathUtils.clamp(along, -16, 2.5) * 0.8 + 0.4); aim.y += 0.6;
      camera.position.copy(o).addScaledVector(fwd, 6.6).addScaledVector(side, -stop.towards * 4.7); camera.position.y += 3.5;
      aim.x += Math.sin(st.sway * 0.9) * 0.05; aim.y += Math.sin(st.sway * 1.3) * 0.03;
      camera.up.set(0, 1, 0); camera.lookAt(aim); const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(2.9 / camera.position.distanceTo(aim))), 18, 44);
      st.fov = st.age < dt * 1.5 ? fov : st.fov + (fov - st.fov) * (1 - Math.exp(-dt / 0.4)); if (Math.abs(camera.fov - st.fov) > 0.005) { camera.fov = st.fov; camera.updateProjectionMatrix(); }
      return aim;
    }
    if (st.pit) { st.pit = null; st.cam = -1; st.heli = false; st.snap = true; st.told = 99; st.last.copy(cars[st.focus].position); }
    if (!order.includes(st.focus)) st.cam = -1;
    const jumped = cars[st.focus].position.distanceTo(st.last) > 60 + 120 * dt * speed;
    let cut = st.cam < 0 && !st.heli || jumped;
    st.age += dt; st.told += dt; st.retry -= dt;
    if (!cut) {
      const pos = cars[st.focus].position;
      if ((st.check -= dt) <= 0) {
        st.check = 0.1;
        if (st.heli) { if (st.retry <= 0 && st.age > 4.5 && (!st.board || st.boardAge > 4)) { st.retry = 1; cut = pickCam(st.focus, t) >= 0; } }
        else {
          const c = cams[st.cam], d = c.pos.distanceTo(pos);
          st.blocked = sight.canSee(c.pos, pos) ? 0 : st.blocked + 0.1;
          // Degrees a second the camera has to turn to stay on the car, as it is being played back.
          const v = cars[st.focus].userData.vel, rate = v ? THREE.MathUtils.radToDeg(tmp.subVectors(pos, c.pos).normalize().cross(v).length() / d) * speed : 0;
          // A fence or a mast has been across the car for a while, and another camera has a clean view of it: go there.
          st.veiled = sight.veil(c.pos, pos) ? (st.veiled || 0) + 0.1 : 0;
          if (st.age > 4 && st.veiled > 0.75) { st.veiled = 0.25; if (pickCam(st.focus, t, true) >= 0) cut = st.leave = true; }
          if (st.blocked > (st.age < 2.5 ? 0.9 : 0.35) || d > REACH + 20 || (rate > PAN && st.age > 1)) cut = true;
        }
      }
      // A better story elsewhere: leave only after a decent look at this one.
      if (!cut && st.age > 9) { const want = pickFocus(t, order); if (want !== st.focus && (gapAhead(st.focus, t, order) > 70 || st.age > 16)) cut = true; }
    }
    if (cut) {
      // The subject changes only after a good look at it, and never in the middle of a shot.
      const keep = !jumped && st.told < 8 && order.includes(st.focus), want = keep ? st.focus : pickFocus(t, order);
      if (want !== st.focus) { st.focus = want; st.told = 0; }
      let k = st.leave ? pickCam(st.focus, t, true) : -1; st.leave = false; if (k < 0) k = pickCam(st.focus, t);
      if (k >= 0 && k === st.cam && !jumped && !st.heli && st.blocked < 0.3) cut = false; // nothing better: stay with it
      else {
      st.heli = k < 0; st.cam = k; st.age = 0; st.blocked = 0; st.veiled = 0; st.check = 0.5; st.retry = 2; st.snap = true;
      }
    }
    const car = cars[st.focus], order2 = order, k = order2.indexOf(st.focus), partner = k > 0 ? cars[order2[k - 1]] : null;
    st.last.copy(car.position);
    // Frame the fight: with the car ahead close by, aim between the two and widen.
    const sep = partner ? partner.position.distanceTo(car.position) : Infinity, wantPair = sep < 30 ? 1 : 0;
    st.pair = st.snap ? wantPair : st.pair + (wantPair - st.pair) * (1 - Math.exp(-dt / 0.7));
    aim.copy(car.position); if (partner && st.pair > 0.001) aim.lerp(partner.position, 0.5 * st.pair * Math.min(1, 30 / sep));
    aim.y += 0.7;
    let pos;
    if (!st.heli) st.board = false;
    if (st.heli) {
      if (st.snap) st.board = false;
      st.boardAge += dt;
      // The helicopter: high, behind and to one side, drifting after the car rather than bolted to it.
      // It keeps pace with the car; only the side it sits on swings round slowly.
      let turn = car.rotation.y - st.yaw; while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
      st.yaw = st.snap ? car.rotation.y : st.yaw + turn * (1 - Math.exp(-dt / 2.5));
      // Low enough to see along the cars, and higher only where a roof would be in the way.
      if (st.snap || (st.climb = (st.climb ?? 0) - dt) <= 0) {
        st.climb = 0.3; const p = car.position, v = car.userData.vel, best = { high: 0, back: st.back, side: st.side };
        // The bottom of the frame shows the ground between the car and the camera: that must be clear as well,
        // and still be clear a couple of seconds on.
        const open = (h, back, side, ahead = [0, 1.2, 2.4]) => {
          const ox = -Math.cos(st.yaw) * back + Math.sin(st.yaw) * side, oz = Math.sin(st.yaw) * back + Math.cos(st.yaw) * side, near = Math.min(0.3, 26 / Math.hypot(ox, oz));
          return ahead.every((s) => {
            at.copy(p); if (v) at.addScaledVector(v, s); from.set(at.x + ox, at.y + h, at.z + oz);
            return sight.canSee(from, at) && sight.canSee(from, at.set(at.x + ox * near, at.y, at.z + oz * near));
          });
        };
        const heights = [45, 62, 85, 110, 140, 165];
        const search = () => { for (const h of heights) for (const [back, side] of [[115, 45], [115, -45], [-115, 45], [-115, -45], [30, 60], [30, -60]]) if (open(h, back, side, [0, 1.2, 2.4, 3.6, 4.8])) { Object.assign(best, { high: h, back, side }); return; } };
        if (st.snap) search();
        else if (st.board) { if (st.boardAge > 8) { st.yaw = car.rotation.y; search(); if (best.high) { st.board = false; st.snap = true; st.age = 0; st.retry = 4; } } }
        else best.high = heights.find((h) => open(h, st.back, st.side)) ?? 0;
        // Nothing to be seen from the air (the track runs under the hotel): ride on the car, as the broadcast does.
        if (best.high) { st.back = best.back; st.side = best.side; } else if (!st.board && (st.snap || st.age > 3)) { st.board = true; st.boardAge = 0; st.age = 0; }
        if (!best.high) best.high = st.highTo || 85;
        st.highTo = best.high;
      }
      st.high = st.snap ? st.highTo : st.high + (st.highTo - st.high) * (1 - Math.exp(-dt / 1.2));
      pos = st.heliPos.set(car.position.x - Math.cos(st.yaw) * st.back + Math.sin(st.yaw) * st.side, car.position.y + st.high, car.position.z + Math.sin(st.yaw) * st.back + Math.cos(st.yaw) * st.side);
    } else pos = cams[st.cam].pos;
    if (st.board) {
      const v = onboardView(car, 'tcam'); camera.position.copy(v.pos); camera.up.set(0, 1, 0); camera.lookAt(aim.copy(v.target));
      if (camera.fov !== v.fov) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
      st.snap = false; return aim;
    }
    const dist = pos.distanceTo(aim), frame = st.heli ? 14 + st.pair * 4 : 8.5 + st.pair * Math.min(sep, 30) * 0.4;
    const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(frame / dist)), 2.5, 46);
    st.fov = st.snap ? fov : st.fov + (fov - st.fov) * (1 - Math.exp(-dt / 0.35));
    // A long lens on a tripod is never perfectly still.
    st.sway += dt; const sw = dist * 0.0009;
    aim.x += Math.sin(st.sway * 1.3) * sw; aim.y += Math.sin(st.sway * 1.9 + 1) * sw * 0.6; aim.z += Math.cos(st.sway * 1.1 + 2) * sw;
    // An operator pans only so fast: a car that whips past close by leaves the frame, and the next camera takes over.
    tmp.subVectors(aim, pos).normalize();
    const ang = Math.acos(Math.min(1, tmp.dot(st.dir))), most = THREE.MathUtils.degToRad(PAN * 1.3) * dt;
    if (st.snap || ang <= most) st.dir.copy(tmp); else st.dir.lerp(tmp, most / ang).normalize();
    if (!st.snap && !st.heli && ang > THREE.MathUtils.degToRad(st.fov * 0.9) && st.age > 1) st.blocked += dt * 2; // lost it
    st.snap = false;
    camera.position.copy(pos); camera.up.set(0, 1, 0); camera.lookAt(aim.copy(pos).add(st.dir));
    if (Math.abs(camera.fov - st.fov) > 0.005) { camera.fov = st.fov; camera.updateProjectionMatrix(); }
    return aim;
  }
  return { update, get focus() { return st.focus; }, get shot() { return { cam: st.cam, heli: st.heli, board: st.board, pit: !!st.pit, age: st.age, focus: st.focus }; }, cut() { st.cam = -1; st.heli = false; } };
}
