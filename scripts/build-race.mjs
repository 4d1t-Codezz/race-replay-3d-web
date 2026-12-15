// Turns raw OpenF1 data (data-raw/<session>/) into the replay files the app loads:
//   public/data/race.json  track geometry, drivers, events, binary layout
//   public/data/race.bin   per-car 4 Hz motion and telemetry
// (written by refine-motion.mjs, which this script runs last on its own output)
// Usage: node scripts/build-race.mjs [session_key]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gaussianSmooth, resampleClosed, Track, unwrap, resampleTimes, minimumCurvatureLine, nextCornerSide } from './race-geometry.mjs';

const SESSION = Number(process.argv[2] || 11436);
const RAW = path.join(import.meta.dirname, '..', 'data-raw', String(SESSION));
const OUT = path.join(import.meta.dirname, '..', 'public', 'data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8'));
const ms = (iso) => Date.parse(iso);
const DT = 0.25; // seconds per stored frame
const STEP = 2; // metres between centre-line stations

const session = read('session.json'), drivers = read('drivers.json'), laps = read('laps.json'), pits = read('pit.json');
const nums = drivers.map((d) => d.driver_number);
const loc = Object.fromEntries(nums.map((n) => [n, read(`location_${n}.json`).sort((a, b) => ms(a.date) - ms(b.date))]));
const car = Object.fromEntries(nums.map((n) => [n, read(`car_data_${n}.json`).sort((a, b) => ms(a.date) - ms(b.date))]));
const lapsOf = (n) => laps.filter((l) => l.driver_number === n).sort((a, b) => a.lap_number - b.lap_number);

// --- Units: OpenF1 positions are in tenths of a metre; the log line lets you check against 5,281 m.
const best = laps.filter((l) => l.lap_duration && !l.is_pit_out_lap).sort((a, b) => a.lap_duration - b.lap_duration)[0];
const next = laps.find((l) => l.driver_number === best.driver_number && l.lap_number === best.lap_number + 1);
const refPts = loc[best.driver_number].filter((p) => ms(p.date) >= ms(best.date_start) && ms(p.date) < ms(next.date_start));
let rawLen = 0;
for (let i = 1; i < refPts.length; i++) rawLen += Math.hypot(refPts[i].x - refPts[i - 1].x, refPts[i].y - refPts[i - 1].y);
const SCALE = 0.1;
console.log(`reference lap: #${best.driver_number} lap ${best.lap_number}, ${refPts.length} points, ${(rawLen * SCALE).toFixed(0)} m`);

// Centre everything on the track so numbers stay small.
let ox = 0, oy = 0, oz = 0;
for (const p of refPts) { ox += p.x; oy += p.y; oz += p.z; }
ox /= refPts.length; oy /= refPts.length; oz /= refPts.length;
const P = (p) => [(p.x - ox) * SCALE, (p.y - oy) * SCALE, (p.z - oz) * SCALE];

// --- Pit windows (frames where the car is in the pit lane are excluded from track fitting).
const pitWindows = {};
for (const p of pits) {
  const a = ms(p.date) - 22e3, b = ms(p.date) + ((p.lane_duration ?? p.pit_duration ?? 25) * 1e3) + 8e3;
  (pitWindows[p.driver_number] ||= []).push([a, b]);
}
const inPit = (n, t) => (pitWindows[n] || []).some(([a, b]) => t >= a && t <= b);

// --- Centre line. The F1 position feed snaps every car onto one reference line (90% of samples sit
// within 1.3 m of it), so that line is the track's centre and the real racing lines are reconstructed below.
function lineFrom(xs, ys, zs) {
  const r = resampleClosed(xs, ys, zs, 5);
  const sx = gaussianSmooth(r.x, 2, true), sy = gaussianSmooth(r.y, 2, true), sz = gaussianSmooth(r.z, 4, true);
  const f = resampleClosed(Array.from(sx), Array.from(sy), Array.from(sz), STEP);
  return new Track(f.x, f.y, f.z);
}
const ref = refPts.map(P);
const track = lineFrom(ref.map((p) => p[0]), ref.map((p) => p[1]), ref.map((p) => p[2]));
const raceStart = ms(lapsOf(nums[0])[0]?.date_start ?? session.date_start);
const raceEnd = Math.max(...laps.map((l) => ms(l.date_start) + (l.lap_duration || 0) * 1e3));
// The feed can't show width; Yas Marina is about 15 m wide.
const halfWidth = new Float64Array(track.n).fill(7.5);
const racingLine = minimumCurvatureLine(track, halfWidth, 1.3);
console.log(`track length ${track.length.toFixed(0)} m, ${track.n} stations`);

// --- Per-car motion on a regular time grid.
const T0 = raceStart - 6 * 60e3; // formation lap and grid
const TEND = raceEnd + 120e3;
const FRAMES = Math.ceil((TEND - T0) / 1e3 / DT);
const L = track.length;
const cars = {};
for (const n of nums) {
  const pts = loc[n];
  if (!pts.length) continue;
  const ts = [], ss = [], ds = [], xs = [], ys = [], zs = [], pit = [];
  let hint = -1, prev = null;
  for (const p of pts) {
    const t = ms(p.date), [x, y, z] = P(p), pr = track.project(x, y, hint);
    hint = pr.index;
    const s = unwrap(pr.s, prev, L);
    ts.push((t - T0) / 1e3); ss.push(s); ds.push(pr.d); xs.push(x); ys.push(y); zs.push(z); pit.push(inPit(n, t) || pr.dist > 30 ? 1 : 0);
    prev = s;
  }
  // In the pit lane the projection onto the circuit is meaningless (the exit dives under the track),
  // so distance is interpolated across each pit visit instead.
  for (let i = 0; i < ss.length; i++) {
    if (!pit[i]) continue;
    let j = i; while (j < ss.length && pit[j]) j++;
    const a = i > 0 ? ss[i - 1] : ss[i], b = j < ss.length ? Math.max(ss[j], a) : a, ta = i > 0 ? ts[i - 1] : ts[i], tb = j < ss.length ? ts[j] : ts[ss.length - 1];
    for (let k = i; k < j; k++) ss[k] = a + ((b - a) * (ts[k] - ta)) / (tb - ta || 1);
    i = j;
  }
  const s = gaussianSmooth(resampleTimes(ts, ss, 0, DT, FRAMES), 1.2);
  for (let f = 1; f < FRAMES; f++) if (s[f] < s[f - 1]) s[f] = s[f - 1]; // cars never drive backwards on the timeline
  const cd = car[n], ct = cd.map((c) => (ms(c.date) - T0) / 1e3);
  const tel = (k) => resampleTimes(ct, cd.map((c) => c[k] ?? 0), 0, DT, FRAMES);
  cars[n] = {
    s, d: null,
    x: gaussianSmooth(resampleTimes(ts, xs, 0, DT, FRAMES), 1), y: gaussianSmooth(resampleTimes(ts, ys, 0, DT, FRAMES), 1), z: gaussianSmooth(resampleTimes(ts, zs, 0, DT, FRAMES), 2),
    pit: resampleTimes(ts, pit, 0, DT, FRAMES),
    speed: tel('speed'), rpm: tel('rpm'), gear: tel('n_gear'), throttle: tel('throttle'), brake: tel('brake'),
  };
}


// --- Lateral positions (not in the feed): each car follows the racing line, and cars that overlap get
// room side by side. The car behind takes the inside of the next corner, as in a real move; a pairing
// keeps its sides for the whole encounter. Cars on the grid sit in two staggered columns.
{
  const live = nums.filter((n) => cars[n]);
  const dev = Object.fromEntries(live.map((n) => [n, new Float64Array(FRAMES)]));
  const sides = new Map();
  const gridOrder = live.slice().sort((a, b) => cars[b].s[Math.floor((raceStart - T0) / 1e3 / DT) - 4] - cars[a].s[Math.floor((raceStart - T0) / 1e3 / DT) - 4]);
  const startFrame = (raceStart - T0) / 1e3 / DT;
  for (let f = 0; f < FRAMES; f++) {
    if (f < startFrame + 8) {
      gridOrder.forEach((n, k) => { const still = Math.max(0, 1 - cars[n].speed[f] / 60); dev[n][f] = (k % 2 ? -2.6 : 2.6) * still; });
      continue;
    }
    const on = live.filter((n) => cars[n].pit[f] < 0.5).map((n) => ({ n, sm: ((cars[n].s[f] % L) + L) % L })).sort((a, b) => a.sm - b.sm);
    for (let i = 0; i < on.length; i++) {
      for (let j = 1; j < on.length; j++) {
        const behind = on[i], ahead = on[(i + j) % on.length], gap = (ahead.sm - behind.sm + L) % L;
        if (gap > 12) break;
        // Sides are fixed per pair (whichever car is ahead), so they don't swap as one passes the other.
        const key = behind.n < ahead.n ? `${behind.n}-${ahead.n}` : `${ahead.n}-${behind.n}`;
        let memo = sides.get(key);
        if (!memo || memo.f < f - 12) memo = { inside: behind.n, side: nextCornerSide(track, ahead.sm) };
        memo.f = f; sides.set(key, memo);
        const sep = 3.6 * Math.max(0, Math.min(1, (12 - gap) / 5));
        const outside = memo.inside === behind.n ? ahead.n : behind.n;
        dev[memo.inside][f] += memo.side * sep * 0.5;
        dev[outside][f] -= memo.side * sep * 0.5;
      }
    }
  }
  for (const n of live) {
    const smooth = gaussianSmooth(dev[n], 4), d = new Float64Array(FRAMES);
    for (let f = 0; f < FRAMES; f++) {
      const i = track.indexAt(cars[n].s[f]), lim = halfWidth[i] - 1.1;
      const lineWeight = f < startFrame ? Math.min(1, cars[n].speed[f] / 60) : 1;
      d[f] = Math.max(-lim, Math.min(lim, racingLine[i] * lineWeight + smooth[f]));
    }
    cars[n].d = d;
  }
  // Final guarantee: cars that overlap lengthwise are at least a car width + gap apart sideways.
  const MIN_SIDE = 2.4, CAR_LEN = 5.8;
  for (let f = Math.ceil(startFrame); f < FRAMES; f++) {
    const on = live.filter((n) => cars[n].pit[f] < 0.5).map((n) => ({ n, sm: ((cars[n].s[f] % L) + L) % L })).sort((a, b) => a.sm - b.sm);
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < on.length; i++) {
      const a = on[i], b = on[(i + 1) % on.length];
      if (a === b || (b.sm - a.sm + L) % L > CAR_LEN) continue;
      const da = cars[a.n].d, db = cars[b.n].d, lim = halfWidth[track.indexAt(cars[a.n].s[f])] - 1.0;
      const gap = Math.abs(da[f] - db[f]);
      if (gap >= MIN_SIDE) continue;
      const dir = da[f] >= db[f] ? 1 : -1, need = MIN_SIDE - gap;
      const ma = Math.min(need / 2, lim - dir * da[f]), mb = Math.min(need - ma, lim + dir * db[f]);
      da[f] += dir * Math.max(0, ma); db[f] -= dir * Math.max(0, mb);
    }
  }
}

// Start/finish line: where each lap's timestamp puts the cars on the centre line.
const lineSamples = [];
for (const l of laps) {
  if (l.lap_number < 2 || !cars[l.driver_number]) continue;
  const f = Math.round((ms(l.date_start) - T0) / 1e3 / DT);
  if (f > 0 && f < FRAMES && cars[l.driver_number].pit[f] < 0.5) lineSamples.push(((cars[l.driver_number].s[f] % L) + L) % L);
}
lineSamples.sort((a, b) => a - b);
const sLine = lineSamples[lineSamples.length >> 1];

// Pit lane centre line, from the first stop that has location data.
const pitPath = (() => {
  const stop = pits.find((p) => loc[p.driver_number]?.length);
  if (!stop) return null;
  const a = ms(stop.date) - 25e3, b = ms(stop.date) + ((stop.lane_duration ?? 25) + 12) * 1e3;
  const pts = loc[stop.driver_number].filter((p) => ms(p.date) >= a && ms(p.date) <= b).map(P);
  const off = pts.map(([x, y]) => track.project(x, y).dist > 9);
  let first = off.indexOf(true), last = off.lastIndexOf(true);
  if (first < 0) return null;
  first = Math.max(0, first - 1); last = Math.min(pts.length - 1, last + 1);
  const seg = pts.slice(first, last + 1);
  return { x: seg.map((p) => +p[0].toFixed(2)), y: seg.map((p) => +p[1].toFixed(2)), z: seg.map((p) => +p[2].toFixed(2)) };
})();

// --- Binary layout: all Float32 arrays, then Int16, then Uint8 (keeps every typed-array view aligned).
const order = nums.filter((n) => cars[n]);
const fields = [
  ['s', 'f32', (v) => v], ['d', 'i16', (v) => Math.round(v * 100)], ['x', 'i16', (v) => Math.round(v * 10)], ['y', 'i16', (v) => Math.round(v * 10)], ['z', 'i16', (v) => Math.round(v * 10)],
  ['speed', 'i16', Math.round], ['rpm', 'i16', Math.round], ['gear', 'u8', Math.round], ['throttle', 'u8', Math.round], ['brake', 'u8', Math.round], ['pit', 'u8', (v) => (v >= 0.5 ? 1 : 0)],
];
const size = { f32: 4, i16: 2, u8: 1 };
const layout = {};
let offset = 0;
for (const type of ['f32', 'i16', 'u8']) for (const [name, t] of fields) if (t === type) { layout[name] = { type, offset }; offset += size[type] * FRAMES * order.length; }
const buf = Buffer.alloc(offset), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
for (const [name, type, enc] of fields) {
  order.forEach((n, ci) => {
    const base = layout[name].offset + ci * FRAMES * size[type], arr = cars[n][name];
    for (let f = 0; f < FRAMES; f++) {
      const v = enc(arr[f]);
      if (type === 'f32') dv.setFloat32(base + f * 4, v, true);
      else if (type === 'i16') dv.setInt16(base + f * 2, Math.max(-32768, Math.min(32767, v)), true);
      else dv.setUint8(base + f, Math.max(0, Math.min(255, v)));
    }
  });
}

const tOf = (iso) => +((ms(iso) - T0) / 1e3).toFixed(2);
const position = read('position.json'), stints = read('stints.json');
const finalPos = {};
for (const p of position.sort((a, b) => ms(a.date) - ms(b.date))) finalPos[p.driver_number] = p.position;
const r2 = (a) => Array.from(a, (v) => +v.toFixed(2));
const race = {
  session: { key: SESSION, name: `${session.year} ${session.country_name === 'United Arab Emirates' ? 'Abu Dhabi' : session.location} Grand Prix`, circuit: session.circuit_short_name, start: new Date(raceStart).toISOString(), t0: new Date(T0).toISOString(), gmtOffset: session.gmt_offset, laps: Math.max(...laps.map((l) => l.lap_number)) },
  dt: DT, frames: FRAMES, raceStart: (raceStart - T0) / 1e3, raceEnd: (raceEnd - T0) / 1e3,
  track: { length: L, step: STEP, sLine, racingLine: r2(racingLine), x: r2(track.x), y: r2(track.y), z: r2(track.z), halfWidth: r2(halfWidth) },
  pitLane: pitPath,
  drivers: order.map((n) => {
    const d = drivers.find((x) => x.driver_number === n);
    return { number: n, code: d.name_acronym, first: d.first_name, last: d.last_name, team: d.team_name, color: `#${d.team_colour || '888888'}`, finish: finalPos[n] ?? null };
  }),
  layout,
  laps: order.map((n) => lapsOf(n).map((l) => tOf(l.date_start))),
  stints: stints.map((s) => ({ driver: s.driver_number, compound: s.compound, from: s.lap_start, to: s.lap_end, age: s.tyre_age_at_start })),
  events: {
    overtakes: read('overtakes.json').map((o) => ({ t: tOf(o.date), by: o.overtaking_driver_number, on: o.overtaken_driver_number, position: o.position })),
    pits: pits.map((p) => ({ t: tOf(p.date), driver: p.driver_number, lap: p.lap_number, duration: p.lane_duration ?? p.pit_duration })),
    raceControl: read('race_control.json').map((r) => ({ t: tOf(r.date), lap: r.lap_number, category: r.category, flag: r.flag, message: r.message, driver: r.driver_number })),
    radio: read('team_radio.json').map((r) => ({ t: tOf(r.date), driver: r.driver_number, url: r.recording_url })),
  },
};
// The positions as the feed gives them go to data-raw (kept out of git). The app loads the refined version:
// refine-motion.mjs smooths each car's progress from its own speed sensor, puts pit stops on the real pit
// lane, lines the grid up and keeps cars from passing through each other.
const BUILT = path.join(RAW, 'built');
fs.mkdirSync(BUILT, { recursive: true });
fs.writeFileSync(path.join(BUILT, 'race.json'), JSON.stringify(race));
fs.writeFileSync(path.join(BUILT, 'race.bin'), buf);
console.log(`wrote ${order.length} cars x ${FRAMES} frames (${(buf.length / 1e6).toFixed(1)} MB), line at s=${sLine.toFixed(0)}`);
execFileSync(process.execPath, [path.join(import.meta.dirname, 'refine-motion.mjs'), BUILT], { stdio: 'inherit' });
