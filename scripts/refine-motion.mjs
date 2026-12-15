// Turns the raw position feed into believable driving. The feed gives each car's place along the lap every
// quarter second, a few metres out, so cars surge, snap sideways and drive through each other. Each car
// also has a speed sensor, which is smooth and accurate. This step:
//   1. drives every car along the lap by its speed sensor, with the feed only correcting slow drift;
//   2. gives the pit lane a real path that leaves and rejoins the track smoothly, with a box per stop;
//   3. works out sideways positions so cars hold a line, keep a side and never overlap.
// build-race.mjs runs it on fresh data. To refine files built before it existed:
//   node scripts/refine-motion.mjs
import fs from 'node:fs';
import path from 'node:path';
import { gaussianSmooth, Track, nextCornerSide } from './race-geometry.mjs';
import { TrackModel } from '../src/world.js';

const CAR_LEN = 5.5, CAR_WID = 2.0;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };

// Weighted smoother: minimises sum w (y - x)^2 + lambda (second difference)^2 + hold (first difference)^2.
// The system is symmetric with two off-diagonals, solved directly, so a whole race takes milliseconds.
function smooth(y, w, lambda, hold) {
  const n = y.length, a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), r = new Float64Array(n);
  for (let i = 0; i < n; i++) { a[i] = w[i] + 1e-9; r[i] = w[i] * y[i]; }
  for (let i = 1; i < n - 1; i++) { a[i - 1] += lambda; a[i] += 4 * lambda; a[i + 1] += lambda; b[i - 1] -= 2 * lambda; b[i] -= 2 * lambda; c[i - 1] += lambda; }
  if (hold) for (let i = 0; i < n - 1; i++) if (hold[i]) { a[i] += hold[i]; a[i + 1] += hold[i]; b[i] -= hold[i]; }
  for (let i = 0; i < n; i++) {
    const d = a[i];
    if (i + 1 < n) { const l1 = b[i] / d; a[i + 1] -= l1 * b[i]; if (i + 2 < n) b[i + 1] -= l1 * c[i]; r[i + 1] -= l1 * r[i]; b[i] = l1; }
    if (i + 2 < n) { const l2 = c[i] / d; a[i + 2] -= l2 * c[i]; r[i + 2] -= l2 * r[i]; c[i] = l2; }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) x[i] = r[i] / a[i] - (i + 1 < n ? b[i] * x[i + 1] : 0) - (i + 2 < n ? c[i] * x[i + 2] : 0);
  return x;
}

// The pit lane as a second centre line. It starts and ends exactly on the track's own centre line, so a car
// keeps its distance and sideways offset when it switches from one to the other. The middle follows the
// recorded path; at Yas Marina the exit dives under turn 1 and climbs back up beside turns 2 and 3.
export function buildPitLane(track, trackZ, raw) {
  const L = track.length, from = 4900, to = L + 835; // where the two lines are one
  const onTrack = (s) => { const i = track.indexAt(s), f = (((s % L) + L) % L - track.cum[i]) / 2, j = (i + 1) % track.n; return [track.x[i] + (track.x[j] - track.x[i]) * f, track.y[i] + (track.y[j] - track.y[i]) * f]; };
  const pts = [];
  for (let s = from; s <= from + 24; s += 4) pts.push(onTrack(s));
  // Entry: peel off the inside of the last corner onto the recorded lane.
  const a = onTrack(from + 24), a2 = onTrack(from + 26), k0 = raw.x.findIndex((x) => x > -190);
  const b = [raw.x[k0], raw.y[k0]], b2 = [raw.x[k0 + 4], raw.y[k0 + 4]];
  hermite(a, a2, b, b2, 150, 30).forEach((p) => pts.push(p));
  const end = raw.x.findIndex((x, i) => i > 100 && raw.y[i] > 300);
  for (let k = k0; k < end; k++) pts.push([raw.x[k], raw.y[k]]);
  // Exit: rejoin the track after turn 3.
  const c = [raw.x[end], raw.y[end]], c2 = [raw.x[end + 1], raw.y[end + 1]], d = onTrack(to - 40), d2 = onTrack(to - 38);
  hermite(c, c2, d, d2, 170, 30).forEach((p) => pts.push(p));
  for (let s = to - 36; s <= to; s += 4) pts.push(onTrack(s));
  // Even 2 m steps, smoothed so the recorded kinks go.
  const even = (P) => { const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const len = cum.at(-1), n = Math.round(len / 2), out = []; let k = 0; for (let i = 0; i <= n; i++) { const t = (i / n) * len; while (k < P.length - 2 && cum[k + 1] < t) k++; const f = (t - cum[k]) / (cum[k + 1] - cum[k] || 1); out.push([P[k][0] + (P[k + 1][0] - P[k][0]) * f, P[k][1] + (P[k + 1][1] - P[k][1]) * f]); } return { out, len }; };
  const p0 = even(pts).out, xs = Array.from(gaussianSmooth(p0.map((p) => p[0]), 4)), ys = Array.from(gaussianSmooth(p0.map((p) => p[1]), 4));
  // Smoothing pulls the ends in a little; pin them back to the track.
  const fixed = p0.map((p, i) => { const w = Math.min(ease(i / 12), ease((p0.length - 1 - i) / 12)); return [p[0] + (xs[i] - p[0]) * w, p[1] + (ys[i] - p[1]) * w]; });
  // Beside the main straight the lane keeps a wall's width and a strip of grass from the track; the feed
  // has it drifting to within a couple of metres.
  const clear = fixed.map(([x, y], i) => {
    const q = track.project(x, y, -1), a = Math.abs(q.d), k = i < fixed.length * 0.62 ? ease((a - 8) / 3) : 0, push = Math.max(0, 13.6 - a) * k * Math.sign(q.d), j = q.index;
    return [x - track.ty[j] * push, y + track.tx[j] * push];
  });
  const cx = gaussianSmooth(clear.map((p) => p[0]), 3), cy = gaussianSmooth(clear.map((p) => p[1]), 3);
  const { out, len } = even(clear.map((p, i) => { const w = Math.min(ease(i / 12), ease((clear.length - 1 - i) / 12)); return [p[0] + (cx[i] - p[0]) * w, p[1] + (cy[i] - p[1]) * w]; })), n = out.length;
  // Height: with the track where the lanes run together, level along the garages, then the tunnel.
  let cross = 0, cd = Infinity; // where the exit passes under the track
  const near = out.map(([x, y], i) => { const p = track.project(x, y, -1); if (i * 2 > 450 && i * 2 < len - 200 && p.dist < cd) { cd = p.dist; cross = i; } return p; });
  const alongside = near.map((p) => trackZ[p.index]), dip = (i) => { const m = (i - cross) * (len / (n - 1)); return m < 0 ? ease(1 + (m + 16) / 62) : 1 - ease((m - 18) / 85); };
  const zs = gaussianSmooth(Float64Array.from(alongside, (z, i) => { const t = dip(i); return z * (1 - t) + (trackZ[near[cross].index] - 5.6) * t; }), 4);
  const r3 = (v) => +v.toFixed(3);
  return { from, to, length: len, under: near[cross].index, crossing: r3((cross / (n - 1)) * len), x: out.map((p) => r3(p[0])), y: out.map((p) => r3(p[1])), z: Array.from(zs, r3), side: near.map((p) => +p.d.toFixed(2)) };
}
// Smooth curve from a (heading towards a2) to b (arriving along b to b2).
function hermite(a, a2, b, b2, pull, steps) {
  const u = (p, q) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [((q[0] - p[0]) / l) * pull, ((q[1] - p[1]) / l) * pull]; };
  const m0 = u(a, a2), m1 = u(b, b2), out = [];
  for (let i = 1; i < steps; i++) { const t = i / steps, t2 = t * t, t3 = t2 * t; out.push([0, 1].map((k) => (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * m0[k] + (-2 * t3 + 3 * t2) * b[k] + (t3 - t2) * m1[k])); }
  return out;
}

// A smooth bump that is at least as tall as `need` everywhere: widen every peak by `reach` frames, then blur.
function envelope(need, reach) {
  const n = need.length, wide = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j++) if (need[j] > m) m = need[j]; wide[i] = m; }
  for (let i = 0; i < n; i++) { let acc = 0, ws = 0; for (let j = -reach; j <= reach; j++) { const k = clamp(i + j, 0, n - 1), w = 1 + Math.cos((Math.PI * j) / (reach + 1)); acc += wide[k] * w; ws += w; } out[i] = acc / ws; }
  return out;
}
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };

export function refineMotion(meta, cars, runoff = null, log = console.log) {
  const DT = meta.dt, F = meta.frames, N = cars.length, T = meta.track, L = T.length;
  const track = new Track(Float64Array.from(T.x), Float64Array.from(T.y), Float64Array.from(T.z));
  const pit = buildPitLane(track, T.z, meta.pitLane), span = pit.to - pit.from;
  const pitProject = (x, y, hint) => { // nearest point of the pit lane
    const n = pit.x.length; let bd = Infinity, bi = 0;
    const [lo, hi] = hint < 0 ? [0, n - 2] : [Math.max(0, hint - 25), Math.min(n - 2, hint + 45)];
    for (let i = lo; i <= hi; i++) { const d = (pit.x[i] - x) ** 2 + (pit.y[i] - y) ** 2; if (d < bd) { bd = d; bi = i; } }
    return { i: bi, dist: Math.sqrt(bd), q: bi / (n - 1) };
  };
  const startF = Math.round(meta.raceStart / DT), mod = (x) => ((x % L) + L) % L;
  const out = cars.map(() => ({}));

  // The grid: the feed has the slots a few metres out, so some cars sit nose to tail. Real slots are evenly
  // spaced; fit that spacing through the recorded places.
  const order = cars.map((_, i) => i).sort((a, b) => cars[b].s[startF - 4] - cars[a].s[startF - 4]);
  const mk = (N - 1) / 2, ms = order.reduce((t, c) => t + cars[c].s[startF - 4], 0) / N;
  const gapFit = order.reduce((t, c, k) => t + (k - mk) * (cars[c].s[startF - 4] - ms), 0) / order.reduce((t, c, k) => t + (k - mk) ** 2, 0);
  const slotS = cars.map((_, c) => ms + gapFit * (order.indexOf(c) - mk)), slotD = cars.map((_, c) => (order.indexOf(c) % 2 ? -2.6 : 2.6));

  // ---- 1: what the feed and the sensor say, per car.
  const prep = cars.map((car, ci) => {
    // The sensor reads a tenth of a second behind the positions.
    const v = new Float64Array(F); for (let f = 0; f < F; f++) { const g = Math.min(F - 1.001, f + 0.1 / DT), i = Math.floor(g); v[f] = (car.speed[i] + (car.speed[i + 1] - car.speed[i]) * (g - i)) / 3.6; }
    const vs = gaussianSmooth(v, 0.8); for (let f = 0; f < F; f++) if (car.speed[f] === 0 && (f === 0 || car.speed[f - 1] === 0)) vs[f] = 0;
    const obs = Float64Array.from(car.s), w = new Float64Array(F).fill(1), rate = new Float64Array(F).fill(1), visits = [];
    // Pit visits: read the distance off the pit lane path instead of the track.
    for (let f = 0; f < F; f++) {
      if (!car.pit[f]) continue;
      let g = f; while (g < F && car.pit[g]) g++;
      const base = Math.floor((car.s[f] + 600) / L) * L - L + pit.from; // lap distance where this visit leaves the track
      const visit = { base, f0: -1, f1: -1, stop: null }, seen = [];
      let hint = -1;
      for (let k = Math.max(0, f - 60); k < Math.min(F, g + 60); k++) {
        const p = pitProject(car.x[k] / 10, car.y[k] / 10, hint);
        if (p.dist > 14 || Math.abs(pit.side[p.i]) < 4) continue; // still snapped to the track
        hint = p.i; seen.push([k, base + p.q * span]);
        if (visit.f0 < 0) visit.f0 = k; visit.f1 = k;
      }
      if (visit.f0 >= 0) {
        for (let k = Math.max(0, f - 20); k < Math.min(F, g + 20); k++) w[k] = 0.02; // where the feed is unsure, trust the sensor
        for (const [k, sk] of seen) { obs[k] = sk; w[k] = 1; }
        for (let k = visit.f0; k <= visit.f1; k++) rate[k] = span / pit.length;
        let a = -1, b = -1; for (let k = visit.f0; k <= visit.f1; k++) if (vs[k] < 0.4) { if (a < 0) a = k; b = k; }
        if (a >= 0) visit.stop = { a, b, u: median(seen.filter(([k]) => k >= a && k <= b).map(([, sk]) => sk - base)) };
        visits.push(visit);
      }
      f = g;
    }
    // Until the formation lap the feed has every car frozen on one spot: put each in its own grid slot, and
    // give the sensor the first minute of the lap to close the gap to where the feed picks the car up.
    let arrive = startF; while (arrive > 0 && car.speed[arrive - 1] < 2) arrive--; // pulling up on the grid
    const rolling = (f) => { for (let k = Math.max(0, f - 24); k <= f; k++) if (car.speed[k] > 2) return true; return false; };
    let go = arrive; while (go > 0 && rolling(go - 1)) go--; // pulling away for the formation lap
    for (let f = 0; f < go + 240 && f < arrive - 80; f++) { if (f <= go) { obs[f] = slotS[ci] - L; w[f] = 1e4; vs[f] = 0; } else w[f] = 0; }
    for (let f = arrive + 2; f <= startF + 1; f++) if (vs[f] === 0) { obs[f] = slotS[ci]; w[f] = 200; }
    // A car that stops for good before the flag has retired. If it crawled down the pit lane to do it, the
    // feed never says so: it only shows the car stopping beside the garages at the pit speed limit.
    let last = F - 1; while (last > 0 && vs[last] < 1) last--;
    const gone = last < F - 600 ? last : null;
    if (gone != null && !car.pit[gone]) {
      const u = mod(car.s[gone] - pit.from), base = car.s[gone] - u; let slow = true, f0 = gone;
      for (let f = gone - 40; f > 0 && car.s[f] > base + 330; f--) { if (car.speed[f] > 86) slow = false; f0 = f; }
      if (slow && u > 250 && u < 640) { while (f0 > 0 && car.s[f0] > base + 10) f0--; for (let k = f0; k < F; k++) rate[k] = span / pit.length; visits.push({ base, f0, f1: F - 1, stop: { a: gone + 1, b: F - 1, u: NaN } }); }
    }
    return { vs, obs, w, rate, visits, gone };
  });
  // After the flag the cars pull up in front of the main grandstand. The feed has them stopping on top of
  // each other, so they park in rows of three, first home at the front.
  const endF = Math.round(meta.raceEnd / DT), parked = cars.map((_, c) => { let f = F - 1; while (f > endF && prep[c].vs[f] < 0.3) f--; return f < F - 1 && f > endF ? f : -1; });
  const home = parked.map((f, c) => c).filter((c) => parked[c] >= 0).sort((a, b) => parked[a] - parked[b]);
  const front = Math.max(...home.map((c) => mod(cars[c].s[F - 1] - T.sLine + L / 2))) - L / 2 + T.sLine, park = cars.map(() => null);
  home.forEach((c, k) => {
    const st = front - 7.4 * Math.floor(k / 3), end = cars[c].s[F - 1], s = end + mod(st - end + L / 2) - L / 2;
    park[c] = { s, d: [0, 3.8, -3.8][k % 3] };
    for (let f = parked[c] + 1; f < F; f++) { prep[c].obs[f] = s; prep[c].w[f] = 300; prep[c].vs[f] = 0; }
  });

  // One pit box per team, in the order they stand along the lane and far enough apart to work in.
  const byTeam = {};
  prep.forEach((p, ci) => { for (const v of p.visits) if (v.stop && Number.isFinite(v.stop.u)) (byTeam[meta.drivers[ci].team] ||= []).push(v.stop.u); });
  const boxes = Object.entries(byTeam).map(([team, us]) => ({ team, u: median(us) })).sort((a, b) => a.u - b.u);
  for (let it = 0; it < 200; it++) for (let i = 1; i < boxes.length; i++) { const lack = 8 - (boxes[i].u - boxes[i - 1].u); if (lack > 0) { boxes[i].u += lack / 2; boxes[i - 1].u -= lack / 2; } }
  const boxOf = Object.fromEntries(boxes.map((b) => [b.team, b.u]));

  // ---- 2: distance along the lap, driven by the speed sensor and steered slowly by the feed.
  const gone = prep.map((p) => p.gone);
  prep.forEach(({ vs, obs, w, rate, visits }, ci) => {
    for (const v of visits) if (v.stop) for (let f = v.stop.a; f <= v.stop.b; f++) { obs[f] = v.base + boxOf[meta.drivers[ci].team]; w[f] = 300; }
    const run = new Float64Array(F); for (let f = 1; f < F; f++) run[f] = run[f - 1] + 0.5 * (vs[f] * rate[f] + vs[f - 1] * rate[f - 1]) * DT;
    const hold = new Float64Array(F); for (let f = 0; f < F - 1; f++) hold[f] = vs[f] + vs[f + 1] < 0.3 ? 1e7 : 0;
    const drift = obs.map((s, f) => s - run[f]);
    let r = null;
    for (let pass = 0; pass < 6; pass++) { // feed glitches lose their say
      const ww = w.map((x, f) => (r && x < 100 ? x / (1 + ((drift[f] - r[f]) / 4) ** 2) : x));
      r = smooth(drift, ww, (11 / (2 * Math.PI * DT)) ** 4, hold);
    }
    const s = run.map((x, f) => x + r[f]);
    for (let f = 1; f < F; f++) if (s[f] < s[f - 1]) s[f] = s[f - 1];
    out[ci].s = s; out[ci].v = vs;
    let dev = 0, n = 0; for (let f = 0; f < F; f++) if (w[f] === 1 && !cars[ci].pit[f]) { dev += (s[f] - obs[f]) ** 2; n++; }
    out[ci].rms = Math.sqrt(dev / n);
  });
  const here = (c, f) => !(gone[c] != null && f > gone[c] + 600);
  const markPit = () => cars.forEach((car, ci) => {
    const on = new Uint8Array(F);
    for (const { base, f0, f1 } of prep[ci].visits) for (let f = Math.max(0, f0 - 120); f < Math.min(F, f1 + 120); f++) { const u = out[ci].s[f] - base; if (u > 8 && u < span - 8) on[f] = 1; }
    out[ci].pit = on;
  });
  markPit();

  // ---- 3: sideways. Every car wants the racing line (plus a little of its own), its grid slot before the
  // start, the pit lane and its box in the pits; cars alongside each other want a car's width between them.
  const laneOffset = (u) => (u < 120 ? -4.6 * (1 - ease((u - 40) / 80)) : u > span - 170 ? 4.8 * ease((u - span + 170) / 100) : 0);
  const boxZone = [boxes[0].u - 45, boxes.at(-1).u + 45];
  const visitAt = (ci, f) => { let best = null; for (const v of prep[ci].visits) { const u = out[ci].s[f] - v.base; if (u > -50 && u < span + 50) best = u; } return best; };
  const want = [], weight = [], lo = [], hi = [];
  cars.forEach((car, ci) => {
    const d = new Float64Array(F), w = new Float64Array(F).fill(1), o = out[ci], a = new Float64Array(F).fill(-6.35), b = new Float64Array(F).fill(6.35);
    const seed = ci * 17.3, n1 = (x) => { const i = Math.floor(x), u = ease(x - i), h = (k) => { const y = Math.sin(k * 91.7 + seed) * 43758.5; return (y - Math.floor(y)) * 2 - 1; }; return h(i) * (1 - u) + h(i + 1) * u; };
    for (let f = 0; f < F; f++) {
      const i = track.indexAt(o.s[f]), j = (i + 1) % track.n;
      d[f] = (T.racingLine[i] + T.racingLine[j]) / 2 + 0.45 * n1(o.s[f] / 310);
      if (o.pit[f]) { const u = visitAt(ci, f), c = laneOffset(u), box = u > boxZone[0] && u < boxZone[1]; d[f] = c; w[f] = 6; a[f] = box ? -4.3 : c - (u < 130 ? 1.6 : 0.9); b[f] = c + (box ? 1.8 : u < 130 ? 4 : 0.9); }
      if (f < startF + 24) { // formation and grid
        const toGo = slotS[ci] - o.s[f], away = o.s[f] - o.s[0], g = f <= startF ? Math.max(ease(1 - (toGo - 25) / 110), 1 - ease(away / 130)) : 1 - ease((f - startF - 5) / 19);
        d[f] = d[f] * (1 - g) + slotD[ci] * g; w[f] = 1 + 60 * g;
      }
    }
    for (const v of prep[ci].visits) { // the stop itself, over by the garages
      if (!v.stop) continue;
      const at = v.base + boxOf[meta.drivers[ci].team];
      for (let f = Math.max(0, v.f0 - 40); f <= Math.min(F - 1, v.f1 + 40); f++) { const m = o.s[f] - at, k = m < 0 ? ease(1 + (m + 2) / 14) : 1 - ease((m - 2) / 15); if (k > 0 && o.pit[f]) { d[f] = d[f] * (1 - k) - 3.9 * k; w[f] = 6 + 40 * k; } }
    }
    if (park[ci]) for (let f = endF; f < F; f++) { const k = 1 - ease((park[ci].s - o.s[f] - 4) / 70); if (k > 0) { d[f] = d[f] * (1 - k) + park[ci].d * k; w[f] = 1 + 60 * k; } }
    if (gone[ci] != null && !o.pit[gone[ci]]) { // pulls off towards the side with the room and parks
      const g = gone[ci], i = track.indexAt(o.s[g]), roL = runoff?.left[i] ?? 0, roR = runoff?.right[i] ?? 0, side = roL === roR ? (T.racingLine[i] >= 0 ? 1 : -1) : roL > roR ? 1 : -1, ro = Math.max(roL, roR);
      const park = side * (ro >= 3.5 ? 7.5 + Math.min(ro - 1.6, 3.4) : 6.2);
      for (let f = startF + 1; f < F; f++) { const k = 1 - ease((o.s[g] - o.s[f] - 5) / 130); if (k > 0) { d[f] = d[f] * (1 - k) + park * k; w[f] = 1 + 30 * k; a[f] = Math.min(a[f], park); b[f] = Math.max(b[f], park); } }
    }
    for (let f = 0; f < F; f++) d[f] = clamp(d[f], a[f], b[f]);
    want.push(d); weight.push(w); lo.push(a); hi.push(b);
  });
  let dNow = want.map((d, c) => smooth(d, weight[c], 60).map((v, f) => clamp(v, lo[c][f], hi[c][f])));

  // Where the pit lane runs beside the track: how far to the side of it, and where a car in the lane is
  // out of reach of the cars on the track (behind the wall, or in the tunnel under turn 1).
  const lone = pit.x.map((_, i) => { const p = track.project(pit.x[i], pit.y[i], -1); return Math.abs(p.d) > 9 || Math.abs(pit.z[i] - T.z[p.index]) > 1.2; });
  const off = cars.map(() => new Float64Array(F)), apart = cars.map(() => new Uint8Array(F));
  cars.forEach((_, c) => { for (let f = 0; f < F; f++) if (out[c].pit[f]) { const q = clamp((visitAt(c, f) / span) * (pit.x.length - 1), 0, pit.x.length - 1.001), i = Math.floor(q); off[c][f] = pit.side[i] + (pit.side[i + 1] - pit.side[i]) * (q - i); apart[c][f] = lone[i] ? 1 : 0; } });
  // Metres of road per metre of lap distance for a car `d` to the side: less on the inside of a corner, so
  // two cars there are closer than their lap distances say.
  const curv = Float64Array.from({ length: track.n }, (_, i) => track.curvature(track.cum[i], 8));
  const stretch = (s, d) => clamp(1 - curv[track.indexAt(s)] * d, 0.3, 1.7);
  const real = (a, b, f, g) => Math.abs(g) * (out[a].pit[f] || out[b].pit[f] ? 1 : stretch(out[a].s[f], (dNow[a][f] + dNow[b][f]) / 2));
  const across = (a, b, f) => dNow[a][f] + off[a][f] - dNow[b][f] - off[b][f];

  // Every stretch of time two cars are within `reach` metres along the lap.
  const meetings = (reach) => {
    const list = [];
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
      let cur = null; const sa = out[a].s, sb = out[b].s, pa = out[a].pit, pb = out[b].pit;
      for (let f = 0; f < F; f++) {
        let g = sa[f] - sb[f]; if (g > reach || g < -reach) { g = mod(g); if (g > L / 2) g -= L; }
        if (g < reach && g > -reach && ((pa[f] && pb[f]) || (!apart[a][f] && !apart[b][f])) && here(a, f) && here(b, f)) {
          if (!cur || f > cur.to + 10) list.push((cur = { a, b, from: f, to: f, g0: g, at: f, min: g, flips: false, gaps: new Map() }));
          cur.to = f; cur.gaps.set(f, g); if (g * cur.g0 < 0) cur.flips = true; if (Math.abs(g) < Math.abs(cur.min)) { cur.min = g; cur.at = f; }
        }
      }
    }
    return list;
  };

  // ---- 4: a car that only gets too close to the one ahead (never alongside) is following it: the feed is a
  // few metres out, so open that gap along the road instead of throwing one of them sideways.
  let spaced = 0;
  for (let round = 0; round < 4; round++) {
    for (const p of meetings(14)) {
      if (p.flips) continue;
      const lead = p.g0 > 0 ? p.a : p.b, rear = p.g0 > 0 ? p.b : p.a, f0 = Math.max(1, p.from - 20), f1 = Math.min(F - 1, p.to + 20);
      const need = new Float64Array(f1 - f0 + 1); let skip = false, any = false;
      for (const [f, g] of p.gaps) {
        const k = real(p.a, p.b, f, 1), lack = (CAR_LEN + 1.0) / k - Math.abs(g);
        if (lack <= 0 || Math.abs(across(p.a, p.b, f)) >= 2.7) continue;
        if (Math.abs(g) * k < 2.4 || Math.min(out[lead].v[f], out[rear].v[f]) < 6) { skip = true; break; }
        need[f - f0] = lack; any = true;
      }
      if (skip || !any) continue;
      const e = envelope(need, 8), sl = out[lead].s.slice(f0 - 1, f1 + 1), sr = out[rear].s.slice(f0 - 1, f1 + 1);
      let ok = true; for (let i = 0; i < e.length; i++) { sl[i + 1] += e[i] / 2; sr[i + 1] -= e[i] / 2; if (sl[i + 1] < sl[i] || sr[i + 1] < sr[i]) ok = false; }
      if (!ok || e[0] > 0.01 || e[e.length - 1] > 0.01) continue;
      out[lead].s.set(sl, f0 - 1); out[rear].s.set(sr, f0 - 1); spaced++;
    }
  }

  // ---- 5: cars alongside each other. Each holds one side for the whole of a meeting. Three abreast must
  // agree: if A is left of B and B is left of C, A is left of C.
  const reachable = (p) => { for (const [f, g] of p.gaps) if (Math.abs(g) * (out[p.a].pit[f] || out[p.b].pit[f] ? 1 : stretch(out[p.a].s[f], Math.sign(curv[track.indexAt(out[p.a].s[f])]) * 6.35)) < CAR_LEN + 0.9) return true; return false; };
  const live = meetings(14).filter(reachable).sort((p, q) => p.from - q.from);
  live.forEach((p, k) => {
    const { a, b, from } = p, edges = [];
    for (let j = 0; j < k; j++) { const q = live[j]; if (q.to >= p.from && q.from <= p.to) edges.push(q.side > 0 ? [q.a, q.b] : [q.b, q.a]); }
    const leftOf = (x, y) => { const seen = new Set([x]), todo = [x]; while (todo.length) { const c = todo.pop(); for (const [m, n] of edges) if (m === c && !seen.has(n)) { if (n === y) return true; seen.add(n); todo.push(n); } } return false; };
    const df = across(a, b, from), pa = out[a].pit[p.at], pb = out[b].pit[p.at], dw = want[a][p.at] + off[a][p.at] - want[b][p.at] - off[b][p.at];
    if (leftOf(a, b)) p.side = 1; else if (leftOf(b, a)) p.side = -1;
    else if (pa !== pb) p.side = (pa ? 1 : -1) * (visitAt(pa ? a : b, p.at) < span / 2 ? -1 : 1); // the lane leaves to the right and rejoins from the left
    else if (Math.abs(dw) > 1.5) p.side = Math.sign(dw); // one is parked, in its box or on its grid slot
    else if (from < startF + 60 || Math.abs(df) > 1.2) p.side = Math.sign(df) || 1; // keep the side they are already on
    else { const inside = nextCornerSide(track, mod(out[a].s[from])), behind = p.g0 < 0 ? a : b; p.side = behind === a ? inside : -inside; } // the car coming from behind takes the inside
  });
  const touching = (a, b, f, g) => real(a, b, f, g) < CAR_LEN + 0.9;
  // Two cars a few metres apart round a tight corner point different ways, so their corners reach further.
  const swing = (a, b, f, g) => (out[a].pit[f] || out[b].pit[f] ? 0 : Math.min(1.8, 3.3 * Math.abs(curv[track.indexAt(out[a].s[f])] * g)));
  // How far each of the two moves to open up `lack` metres: evenly, unless one is held or out of room.
  const share = (a, b, f, side, lack) => {
    const da = dNow[a][f], db = dNow[b][f], heldA = weight[a][f] > 30, heldB = weight[b][f] > 30;
    const ra = Math.max(0, side > 0 ? hi[a][f] - da : da - lo[a][f]), rb = Math.max(0, side > 0 ? db - lo[b][f] : hi[b][f] - db);
    let ma = heldA && !heldB ? 0 : heldB && !heldA ? lack : lack / 2, mb = lack - ma;
    if (ma > ra) { mb += ma - ra; ma = ra; } if (mb > rb) { ma = Math.min(ra, ma + mb - rb); mb = rb; }
    return [ma, mb];
  };
  for (let pass = 0; pass < 30; pass++) {
    const push = cars.map(() => ({ y: new Float64Array(F), w: new Float64Array(F) }));
    let left = 0;
    for (const { a, b, side, gaps } of live) for (const [f, g] of gaps) {
      if (!touching(a, b, f, g)) continue;
      const n = CAR_WID + 1.0 + swing(a, b, f, g), da = dNow[a][f], db = dNow[b][f], have = across(a, b, f) * side;
      if (have >= n - 0.02) { if (have < n + 0.3) for (const [c, v] of [[a, da], [b, db]]) { push[c].y[f] += 4 * v; push[c].w[f] += 4; } continue; }
      left++;
      const [ma, mb] = share(a, b, f, side, n - have), k = 12 + pass * 2;
      push[a].y[f] += k * (da + side * ma); push[a].w[f] += k; push[b].y[f] += k * (db - side * mb); push[b].w[f] += k;
    }
    if (!left) break;
    dNow = dNow.map((_, c) => {
      const y = new Float64Array(F), w = new Float64Array(F);
      for (let f = 0; f < F; f++) { w[f] = weight[c][f] + push[c].w[f]; y[f] = clamp((want[c][f] * weight[c][f] + push[c].y[f]) / w[f], lo[c][f], hi[c][f]); }
      return smooth(y, w, 60).map((v, f) => clamp(v, lo[c][f], hi[c][f]));
    });
  }
  // Whatever is still too close gets a smooth nudge apart, repeated until nothing touches; the nudges get
  // shorter if cars in a pack keep pushing each other back.
  let left = 0;
  const nudge = (rounds) => {
    for (let round = 0; round < rounds; round++) {
      left = 0;
      const reach = round < 40 ? 8 : round < 70 ? 4 : round < 100 ? 2 : 0;
      for (const { a, b, side, gaps, from, to } of live) {
        const f0 = Math.max(0, from - 24), f1 = Math.min(F - 1, to + 24), need = new Float64Array(f1 - f0 + 1); let any = false;
        for (const [f, g] of gaps) if (touching(a, b, f, g)) { const lack = CAR_WID + 0.7 + swing(a, b, f, g) - across(a, b, f) * side; if (lack > 0.01) { need[f - f0] = lack + 0.03; any = true; left++; } }
        if (!any) continue;
        const e = envelope(need, reach);
        for (let i = 0; i < e.length; i++) if (e[i] > 0) { const f = f0 + i, [ma, mb] = share(a, b, f, side, e[i]); dNow[a][f] += side * ma; dNow[b][f] -= side * mb; }
      }
      if (process.env.DBG) console.log(round, left);
      if (!left) break;
    }
  };
  nudge(160);
  log(`motion: ${spaced} close followers spaced out, ${live.length} side-by-side meetings, ${left} quarter-seconds still touching, feed drift ${Math.max(...out.map((o) => o.rms)).toFixed(1)} m at worst`);
  out.forEach((o, ci) => { o.d = dNow[ci]; });
  meta.pitLane = { ...pit, boxes: boxes.map((b) => ({ team: b.team, u: +b.u.toFixed(2) })), boxZone: boxZone.map((u) => +u.toFixed(1)), offset: pit.x.map((_, i) => +laneOffset((i / (pit.x.length - 1)) * span).toFixed(2)) };
  meta.retired = gone.map((g) => (g == null ? null : g * DT + 150));
  return out;
}

const FIELDS = [['s', 'i32', 0.001], ['d', 'i16', 0.001], ['speed', 'i16'], ['rpm', 'i16'], ['gear', 'u8'], ['throttle', 'u8'], ['brake', 'u8'], ['pit', 'u8']];
const SIZE = { i32: 4, i16: 2, u8: 1 }, VIEW = { i32: Int32Array, i16: Int16Array, u8: Uint8Array };
// Writes every car's channels into one buffer and records where each one is in meta.layout.
export function packCars(meta, cars) {
  const F = meta.frames, layout = {}; let offset = 0;
  for (const [name, type, scale] of FIELDS) { layout[name] = { type, offset, ...(scale && { scale }) }; offset += SIZE[type] * F * cars.length; }
  const buf = new ArrayBuffer(offset);
  for (const [name, type, scale = 1] of FIELDS) cars.forEach((c, ci) => { const v = new VIEW[type](buf, layout[name].offset + ci * F * SIZE[type], F); for (let f = 0; f < F; f++) v[f] = Math.round(c[name][f] / scale); });
  meta.layout = layout;
  return Buffer.from(buf);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const IN = process.argv[2] || path.join(import.meta.dirname, '..', 'public', 'data'), OUT = path.join(import.meta.dirname, '..', 'public', 'data');
  const meta = JSON.parse(fs.readFileSync(path.join(IN, 'race.json'), 'utf8')), bin = fs.readFileSync(path.join(IN, 'race.bin'));
  if (meta.retired) { console.error('These files are already refined. Start from the ones build-race.mjs wrote.'); process.exit(1); }
  const buf = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), V = { f32: Float32Array, i16: Int16Array, u8: Uint8Array };
  const cars = meta.drivers.map((_, ci) => Object.fromEntries(Object.entries(meta.layout).map(([k, { type, offset }]) => [k, new V[type](buf, offset + ci * meta.frames * V[type].BYTES_PER_ELEMENT, meta.frames)])));
  const fine = refineMotion(meta, cars, new TrackModel(meta).runoff);
  fs.writeFileSync(path.join(OUT, 'race.bin'), packCars(meta, cars.map((c, i) => ({ ...c, s: fine[i].s, d: fine[i].d, pit: fine[i].pit }))));
  fs.writeFileSync(path.join(OUT, 'race.json'), JSON.stringify(meta));
  console.log('refined', cars.length, 'cars');
}
