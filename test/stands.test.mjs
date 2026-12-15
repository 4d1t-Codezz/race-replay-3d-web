// Checks the grandstands as they are actually placed around the real circuit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { TrackModel } from '../src/world.js';
import { placeStand } from '../src/stands.js';
import { STANDS } from '../src/stands-config.js';

const dir = path.join(import.meta.dirname, '..', 'public', 'data');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'race.json'), 'utf8'));
const world = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
const tm = new TrackModel(meta);

// No part of a stand (tiers, the roof overhanging the front and ends, its columns) may stand on the
// track: the road and a metre either side of it stay clear.
test('no grandstand stands on the track', () => {
  for (const spec of STANDS) {
    const { matrix, len, rows } = placeStand(tm, spec, meta.track.sLine, world.grandstands);
    const inv = matrix.clone().invert(), deep = rows * 0.9 + 2, top = rows * 0.5 + 5;
    const on = [];
    for (let i = 0; i < tm.n; i++) for (const d of [-tm.hw[i] - 1, 0, tm.hw[i] + 1]) {
      const q = tm.point(i, d).applyMatrix4(inv);
      if (Math.abs(q.x) < len / 2 + 2 && q.z > -1.5 && q.z < deep && q.y > -1 && q.y < top) on.push(Math.round(tm.cum[i]));
    }
    assert.equal(on.length, 0, `${spec.name} covers the track at ${on[0]}–${on.at(-1)} m along the centre line`);
    assert.ok(len >= 60, `${spec.name} is only ${len.toFixed(0)} m long`);
  }
});

test('stands face the track they were picked for', () => {
  for (const spec of STANDS) {
    const { matrix, len } = placeStand(tm, spec, meta.track.sLine, world.grandstands);
    let near = Infinity; // closest the front row gets to the centre line, anywhere along the stand
    for (let x = -len / 2; x <= len / 2; x += 5) {
      const front = new THREE.Vector3(x, 0, 0).applyMatrix4(matrix);
      for (let i = 0; i < tm.n; i++) { const c = tm.point(i, 0); near = Math.min(near, Math.hypot(c.x - front.x, c.z - front.z)); }
    }
    assert.ok(near < 60, `${spec.name} front row is ${near.toFixed(0)} m from the track`);
  }
});
