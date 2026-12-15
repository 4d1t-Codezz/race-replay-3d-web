// Checks the built replay against what really happened in the 2026 Abu Dhabi GP.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RaceData } from '../src/race-data.js';

const dir = path.join(import.meta.dirname, '..', 'public', 'data');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'race.json'), 'utf8'));
const bin = fs.readFileSync(path.join(dir, 'race.bin'));
const race = new RaceData(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const VER = race.index(3), PIA = race.index(81), ANT = race.index(12);
const L = race.track.length;

// Number of start/finish line crossings between lights out and time t.
const crossings = (ci, t) => {
  const s0 = race.distance(ci, meta.raceStart), s1 = race.distance(ci, t);
  return Math.floor((s1 - meta.track.sLine) / L) - Math.floor((s0 - meta.track.sLine) / L);
};

// The feed reference line runs ~1.6% short of the official 5,281 m (it is measured differently).
test("track is the length of Yas Marina (5,281 m, within 2%)", () => {
  assert.ok(Math.abs(L - 5281) < 110, `track length ${L.toFixed(0)} m`);
});

test('no car ever moves backwards along the track', () => {
  for (const car of race.cars) for (let f = 1; f < race.frames; f++) assert.ok(car.s[f] >= car.s[f - 1]);
});

test('race leaders complete exactly 58 laps', () => {
  for (const ci of [VER, PIA, ANT]) assert.equal(crossings(ci, meta.raceEnd + 5), 58, race.drivers[ci].code);
});

test('road order at the flag is VER, PIA, ANT', () => {
  const finishTime = (ci) => {
    for (let t = meta.raceEnd - 200; t < meta.raceEnd + 30; t += 0.05) if (crossings(ci, t) >= 58) return t;
    return Infinity;
  };
  const [v, p, a] = [VER, PIA, ANT].map(finishTime);
  assert.ok(v < p && p < a, `VER ${v} PIA ${p} ANT ${a}`);
  assert.ok(Math.abs(p - v - 1.672) < 0.6, `winning margin ${(p - v).toFixed(3)} s, real 1.672 s`);
});

test('Verstappen passes Piastri on the inside of a left-hander on lap 57', () => {
  const lapStart = (ci, lap) => meta.laps[ci][lap - 1];
  const t57 = lapStart(PIA, 57), t58 = lapStart(PIA, 58);
  assert.ok(race.distance(PIA, t57) > race.distance(VER, t57), 'PIA leads at the start of lap 57');
  assert.ok(race.distance(VER, t58) > race.distance(PIA, t58), 'VER leads at the start of lap 58');
  let tPass = null;
  for (let t = t57; t < t58; t += 0.05) if (race.distance(VER, t) > race.distance(PIA, t)) { tPass = t; break; }
  const s = race.distance(PIA, tPass);
  // Strongest heading change near the pass tells us which way the corner turns.
  let k = 0;
  for (let ds = -60; ds <= 140; ds += 5) {
    const a = race.station(s + ds - 15), b = race.station(s + ds + 15);
    let dh = Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx);
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    if (Math.abs(dh) > Math.abs(k)) k = dh;
  }
  assert.ok(k > 0, `corner at the pass turns left (heading change ${k.toFixed(2)} rad)`);
  assert.ok(race.lateral(VER, tPass) > race.lateral(PIA, tPass), 'VER is on the inside (left) of PIA');
  console.log(`pass at t=${tPass.toFixed(1)} s, ${((s - meta.track.sLine) % L + L) % L | 0} m after the line`);
});

// Cars alongside each other must not visibly overlap (a 2026 car is 1.9 m wide and 5.4 m long), e.g. during the pass.
test('cars running side by side never overlap', () => {
  const t0 = meta.laps[PIA][56], t1 = meta.laps[PIA][57];
  for (let t = t0; t < t1; t += 0.1) {
    const pa = race.pose(VER, t), pb = race.pose(PIA, t);
    const ds = Math.abs(race.distance(VER, t) - race.distance(PIA, t));
    if (ds < 5.4) assert.ok(Math.abs(race.lateral(VER, t) - race.lateral(PIA, t)) >= 1.95 || Math.hypot(pa.x - pb.x, pa.y - pb.y) >= 5.4, `t=${t.toFixed(1)} gap ${Math.hypot(pa.x - pb.x, pa.y - pb.y).toFixed(2)} m`);
  }
});
