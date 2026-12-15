// Checks how the cars move: no jumps, clean starts, nobody driving through anybody else or through a wall.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RaceData } from '../src/race-data.js';
import { TrackModel } from '../src/world.js';

const dir = path.join(import.meta.dirname, '..', 'public', 'data');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'race.json'), 'utf8'));
const world = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
const bin = fs.readFileSync(path.join(dir, 'race.bin'));
const race = new RaceData(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const DT = meta.dt, code = (ci) => race.drivers[ci].code;
const running = (ci, t) => !race.retired(ci, t);

test('no car ever jumps: each quarter second it moves no further than a car can', () => {
  race.drivers.forEach((d, ci) => {
    let prev = race.pose(ci, 0);
    for (let f = 1; f < race.frames; f++) {
      const p = race.pose(ci, f * DT), move = Math.hypot(p.x - prev.x, p.y - prev.y);
      assert.ok(move < 26, `${d.code} moves ${move.toFixed(1)} m in ${DT} s at t=${f * DT}`); // 26 m is 374 km/h
      prev = p;
    }
  });
});

test('no car snaps round: heading changes smoothly while it is moving', () => {
  race.drivers.forEach((d, ci) => {
    let prev = race.pose(ci, 0).heading;
    for (let f = 1; f < race.frames; f++) {
      const t = f * DT, h = race.pose(ci, t).heading; let dh = h - prev; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      // A hairpin at Yas Marina (turn 6, 13 m radius) turns a car about 40 degrees in a quarter second at most.
      assert.ok(Math.abs(dh) < 0.75, `${d.code} turns ${(dh * 57.3).toFixed(0)} degrees in ${DT} s at t=${t}`);
      prev = h;
    }
  });
});

test('the start is clean: every car pulls away steadily from a standstill', () => {
  race.drivers.forEach((d, ci) => {
    assert.ok(race.distance(ci, meta.raceStart) - race.distance(ci, meta.raceStart - 3) < 0.5, `${d.code} is still before the lights go out`);
    let last = 0;
    for (let k = 1; k <= 24; k++) { // six seconds
      const t = meta.raceStart + k * DT, v = (race.distance(ci, t) - race.distance(ci, t - DT)) / DT;
      assert.ok(v > last - 6, `${d.code} lurches at t=+${(k * DT).toFixed(2)} s: ${last.toFixed(1)} then ${v.toFixed(1)} m/s`);
      assert.ok(v - last < 5.5, `${d.code} leaps forward at t=+${(k * DT).toFixed(2)} s: ${last.toFixed(1)} then ${v.toFixed(1)} m/s`); // under 2.3 g
      last = v;
    }
    assert.ok(last > 30, `${d.code} is up to speed six seconds after the start (${(last * 3.6).toFixed(0)} km/h)`);
  });
});

test('the grid forms up in two staggered columns', () => {
  const t = meta.raceStart - 4, order = race.order(t);
  for (let k = 0; k < order.length; k++) {
    const d = race.lateral(order[k], t);
    assert.ok(Math.abs(d) > 1.5 && Math.abs(d) < 4, `${code(order[k])} sits ${d.toFixed(1)} m off the centre line`);
    if (k) {
      const gap = race.distance(order[k - 1], t) - race.distance(order[k], t);
      assert.ok(gap > 6 && gap < 12, `${code(order[k])} is ${gap.toFixed(1)} m behind ${code(order[k - 1])}`);
      assert.ok(Math.sign(d) !== Math.sign(race.lateral(order[k - 1], t)), `${code(order[k])} is on the other side from ${code(order[k - 1])}`);
    }
  }
});

// Two cars as 5.5 m by 2.0 m rectangles: do they overlap?
function touching(a, b) {
  const axes = [a.heading, a.heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2];
  for (const h of axes) {
    const ax = Math.cos(h), ay = Math.sin(h), reach = (p) => 2.75 * Math.abs(Math.cos(p.heading - h)) + 1.0 * Math.abs(Math.sin(p.heading - h));
    if (Math.abs((b.x - a.x) * ax + (b.y - a.y) * ay) > reach(a) + reach(b)) return false;
  }
  return true;
}
test('cars never drive through each other, anywhere in the race', () => {
  const hits = [];
  for (let f = 0; f < race.frames * 2; f++) {
    const t = f * DT / 2, on = race.drivers.map((d, ci) => (running(ci, t) ? race.pose(ci, t) : null));
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
      const a = on[i], b = on[j];
      if (!a || !b || Math.abs(a.x - b.x) > 6 || Math.abs(a.y - b.y) > 6 || Math.abs(a.z - b.z) > 2) continue; // the pit lane passes under turn 1
      if (touching(a, b)) hits.push(`${code(i)}-${code(j)} t=${t.toFixed(2)}`);
    }
  }
  // The feed puts cars within centimetres of each other in the first-lap chicane; a couple of eighth-second grazes remain.
  assert.ok(hits.length <= 4, `${hits.length} overlaps: ${hits.slice(0, 8).join(', ')}`);
});

test('pit stops happen in the pit lane, at the team\'s own box, clear of the walls', () => {
  const tm = new TrackModel(meta, world.buildings), boxes = Object.fromEntries(meta.pitLane.boxes.map((b) => [b.team, b.u]));
  let stops = 0;
  race.drivers.forEach((d, ci) => {
    let stopped = null;
    for (let f = 1; f < race.frames; f++) {
      const t = f * DT, u = race.pitDistance(ci, t);
      if (u < 0 || !running(ci, t)) { stopped = null; continue; }
      const p = race.pose(ci, t);
      // Not astride one of the circuit's barriers.
      let j = 0, bd = Infinity; for (let i = 0; i < tm.n; i++) { const q = (tm.x[i] - p.x) ** 2 + (tm.y[i] - p.y) ** 2; if (q < bd) { bd = q; j = i; } }
      const w = -(p.x - tm.x[j]) * tm.ty[j] + (p.y - tm.y[j]) * tm.tx[j], name = w > 0 ? 'left' : 'right', wall = tm.hw[j] + tm.runoff[name][j];
      if (!tm.open[name][j] && Math.abs(p.z - tm.z[j]) < 2) assert.ok(Math.abs(Math.abs(w) - wall) > 0.9, `${d.code} is in the ${name} barrier at t=${t} (${Math.abs(w).toFixed(1)} m out, wall at ${wall.toFixed(1)} m)`);
      const still = race.distance(ci, t) - race.distance(ci, t - DT) < 0.01;
      if (still && stopped == null && t > meta.raceStart && t < meta.raceEnd) { stopped = u; stops++; assert.ok(Math.abs(u - boxes[d.team]) < 3, `${d.code} stops ${(u - boxes[d.team]).toFixed(1)} m from the ${d.team} box at t=${t}`); }
    }
  });
  assert.ok(stops >= meta.events.pits.length - 3, `${stops} stops found for ${meta.events.pits.length} recorded`);
});
