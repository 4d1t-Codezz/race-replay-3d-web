// Reads race.json + race.bin (written by scripts/build-race.mjs) and answers "where is car X at time t".
// Shared by the app and the tests, so both see exactly the same motion.

const VIEW = { i32: Int32Array, i16: Int16Array, u8: Uint8Array };

export class RaceData {
  constructor(meta, buffer) {
    this.meta = meta;
    this.frames = meta.frames;
    this.dt = meta.dt;
    this.drivers = meta.drivers;
    this.track = meta.track;
    this.cars = meta.drivers.map((_, ci) => {
      const car = {};
      for (const [name, { type, offset, scale }] of Object.entries(meta.layout)) {
        const T = VIEW[type], raw = new T(buffer, offset + ci * meta.frames * T.BYTES_PER_ELEMENT, meta.frames);
        car[name] = scale ? Float64Array.from(raw, (v) => v * scale) : raw; // s and d are stored in millimetres
      }
      return car;
    });
    const { x, y } = meta.track, n = x.length;
    this.cum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.cum[i + 1] = this.cum[i] + Math.hypot(x[j] - x[i], y[j] - y[i]); }
    this.pitLane = meta.pitLane;
    this.pitSpan = this.pitLane.to - this.pitLane.from;
  }

  index(number) { return this.drivers.findIndex((d) => d.number === number); }

  // Unit direction at a centre-line point: average of the segments either side.
  vertexTangent(i) {
    const { x, y } = this.track, n = x.length, a = (i - 1 + n) % n, b = (i + 1) % n;
    const dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }
  get duration() { return (this.frames - 1) * this.dt; }

  frameAt(t) {
    const f = Math.max(0, Math.min(this.frames - 1.0001, t / this.dt));
    return [Math.floor(f), f - Math.floor(f)];
  }

  // Catmull-Rom interpolation of one stored channel (smooth velocity between 4 Hz samples).
  sample(ci, channel, t, scale = 1) {
    const arr = this.cars[ci][channel], [f, u] = this.frameAt(t), last = this.frames - 1;
    const p0 = arr[Math.max(0, f - 1)], p1 = arr[f], p2 = arr[Math.min(last, f + 1)], p3 = arr[Math.min(last, f + 2)];
    const u2 = u * u, u3 = u2 * u;
    return scale * 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
  }

  distance(ci, t) { return this.sample(ci, 's', t); }
  lateral(ci, t) { return this.sample(ci, 'd', t); }
  // Distance past the point where the pit lane leaves the track, if the car is in it; otherwise -1.
  pitDistance(ci, t) {
    const pit = this.cars[ci].pit, [f] = this.frameAt(t);
    if (!pit[f] && !pit[f + 1]) return -1;
    const L = this.cum.at(-1), u = (((this.distance(ci, t) - this.pitLane.from) % L) + L) % L;
    return u < this.pitSpan ? u : -1;
  }
  inPit(ci, t) { return this.pitDistance(ci, t) >= 0; }
  // Cars that stopped for good are cleared away a couple of minutes later.
  retired(ci, t) { const r = this.meta.retired?.[ci]; return r != null && t > r; }

  // Point on the centre line at distance s, plus the unit tangent (x, y ground plane, z up).
  station(s) {
    const { x, y, z, bank } = this.track, n = x.length, L = this.cum[n]; // bank: how much the road falls per metre to the left
    s = ((s % L) + L) % L;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.cum[mid] <= s) lo = mid; else hi = mid - 1; }
    const j = (lo + 1) % n, seg = this.cum[lo + 1] - this.cum[lo], f = (s - this.cum[lo]) / seg;
    // Direction blends smoothly between the corner points (not one fixed direction per 2 m segment),
    // otherwise a car offset sideways jumps at every segment boundary in tight corners.
    const [ax, ay] = this.vertexTangent(lo), [bx, by] = this.vertexTangent(j);
    let tx = ax + (bx - ax) * f, ty = ay + (by - ay) * f; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    return { x: x[lo] + (x[j] - x[lo]) * f, y: y[lo] + (y[j] - y[lo]) * f, z: z[lo] + (z[j] - z[lo]) * f, tx, ty, index: lo, bank: bank ? bank[lo] + (bank[j] - bank[lo]) * f : 0 };
  }
  // How hard the centre line bends here (1/m, left positive), over about 12 m.
  bend(i) { const n = this.track.x.length, [ax, ay] = this.vertexTangent((i - 3 + n) % n), [bx, by] = this.vertexTangent((i + 3) % n); return Math.atan2(ax * by - ay * bx, ax * bx + ay * by) / (6 * (this.cum[n] / n)); }
  // How fast the racing line moves across the road here (metres across per metre along).
  lineSlope(i) { const r = this.track.racingLine, n = r.length; return (r[(i + 5) % n] - r[(i - 5 + n) % n]) / (10 * (this.cum[n] / n)); }

  // The same for the pit lane: `u` is the lap distance since it split from the track. The two lines are one
  // and the same where they part and meet, so a car crosses from one to the other without a step.
  pitStation(u) {
    const { x, y, z } = this.pitLane, n = x.length, f = Math.max(0, Math.min(n - 1.001, (u / this.pitSpan) * (n - 1))), i = Math.floor(f), k = f - i;
    const tan = (j) => { const a = Math.max(0, j - 1), b = Math.min(n - 1, j + 1), dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy); return [dx / l, dy / l]; };
    const [ax, ay] = tan(i), [bx, by] = tan(i + 1);
    let tx = ax + (bx - ax) * k, ty = ay + (by - ay) * k; const l = Math.hypot(tx, ty); tx /= l; ty /= l;
    return { x: x[i] + (x[i + 1] - x[i]) * k, y: y[i] + (y[i + 1] - y[i]) * k, z: z[i] + (z[i + 1] - z[i]) * k, tx, ty, index: i };
  }

  // World position, heading and slope at time t: the line the car is on (track or pit lane) plus its offset
  // to the side. It points along the line, turned a little when it moves across.
  pose(ci, t) {
    const u = this.pitDistance(ci, t), pit = u >= 0, s = pit ? u : this.distance(ci, t), line = pit ? (q) => this.pitStation(q) : (q) => this.station(q);
    const st = line(s), d = this.lateral(ci, t), h = 0.15;
    const h2 = 0.4, across = (this.lateral(ci, t + h2) - this.lateral(ci, t - h2)) / (2 * h2), along = (this.distance(ci, t + h) - this.distance(ci, t - h)) / (2 * h);
    const slip = pit ? 0.5 : along < 12 ? 0.3 : 0.11; // into a pit box, off the grid, at racing speed
    // On the inside of a corner a metre of lap is less than a metre of road, so the same step across is a steeper angle.
    const tight = pit ? 1 : Math.max(0.35, 1 - this.bend(st.index) * d), aim = pit ? 0 : Math.atan(this.lineSlope(st.index) / tight);
    return {
      x: st.x - st.ty * d, y: st.y + st.tx * d, z: st.z - (pit ? 0 : d * st.bank), pit,
      // The car points along the road plus the angle it is crossing it at. That angle is capped: a car steps
      // across in a pack faster than it could ever turn, and at speed a few degrees is all it takes.
      // On top of that comes the racing line's own angle across the road, which can be a lot more in a corner.
      heading: Math.atan2(st.ty, st.tx) + Math.max(aim - slip, Math.min(aim + slip, Math.atan2(across, Math.max(along * tight, 5)))) * Math.min(1, Math.max(0, along) / 2),
      roll: pit ? 0 : Math.atan(st.bank),
      pitch: Math.atan2(line(s + 1.7).z - line(s - 1.7).z, 3.4),
    };
  }

  // Race order at time t by distance travelled.
  order(t) {
    return this.drivers.map((d, ci) => ({ ci, s: this.distance(ci, t) })).sort((a, b) => b.s - a.s).map((o) => o.ci);
  }
}
