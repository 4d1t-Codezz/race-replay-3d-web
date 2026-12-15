// Pure geometry helpers shared by the race builder and the tests.
// Coordinates are OpenF1's track frame converted to metres: x, y on the ground plane, z up.

export function gaussianSmooth(values, sigma, periodic = false) {
  const n = values.length, r = Math.ceil(sigma * 3), out = new Float64Array(n);
  const k = []; let ks = 0;
  for (let i = -r; i <= r; i++) { const w = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(w); ks += w; }
  for (let i = 0; i < n; i++) {
    let acc = 0, wsum = 0;
    for (let j = -r; j <= r; j++) {
      let idx = i + j;
      if (periodic) idx = ((idx % n) + n) % n;
      else if (idx < 0 || idx >= n) continue;
      acc += values[idx] * k[j + r]; wsum += k[j + r];
    }
    out[i] = acc / (periodic ? ks : wsum);
  }
  return out;
}

// Resamples a closed polyline to evenly spaced points `step` metres apart.
export function resampleClosed(xs, ys, zs, step) {
  const n = xs.length, cum = [0];
  for (let i = 1; i <= n; i++) { const a = i - 1, b = i % n; cum.push(cum[a] + Math.hypot(xs[b] - xs[a], ys[b] - ys[a])); }
  const total = cum[n], count = Math.round(total / step), ox = [], oy = [], oz = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * total) / count;
    while (cum[seg + 1] < s) seg++;
    const a = seg, b = (seg + 1) % n, f = (s - cum[a]) / (cum[seg + 1] - cum[a] || 1);
    ox.push(xs[a] + (xs[b] - xs[a]) * f); oy.push(ys[a] + (ys[b] - ys[a]) * f); oz.push(zs[a] + (zs[b] - zs[a]) * f);
  }
  return { x: ox, y: oy, z: oz, length: total };
}

// A closed centre line with per-station unit tangents; d > 0 means left of the direction of travel.
export class Track {
  constructor(x, y, z) {
    this.x = Float64Array.from(x); this.y = Float64Array.from(y); this.z = Float64Array.from(z);
    this.n = x.length;
    this.seg = new Float64Array(this.n); this.cum = new Float64Array(this.n + 1);
    this.tx = new Float64Array(this.n); this.ty = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n, dx = this.x[j] - this.x[i], dy = this.y[j] - this.y[i], l = Math.hypot(dx, dy);
      this.seg[i] = l; this.cum[i + 1] = this.cum[i] + l; this.tx[i] = dx / l; this.ty[i] = dy / l;
    }
    this.length = this.cum[this.n];
  }
  projectOnSegment(i, px, py) {
    const ax = this.x[i], ay = this.y[i], t = Math.max(0, Math.min(this.seg[i], (px - ax) * this.tx[i] + (py - ay) * this.ty[i]));
    const qx = ax + this.tx[i] * t, qy = ay + this.ty[i] * t;
    const d = -(px - qx) * this.ty[i] + (py - qy) * this.tx[i];
    return [this.cum[i] + t, d, Math.hypot(px - qx, py - qy)];
  }
  // Nearest projection; searches around `hint` (a segment index) first, globally if that fails.
  project(px, py, hint = -1, window = 80) {
    let best = null, bestI = -1;
    const scan = (from, to) => {
      for (let k = from; k <= to; k++) {
        const i = ((k % this.n) + this.n) % this.n, p = this.projectOnSegment(i, px, py);
        if (!best || p[2] < best[2]) { best = p; bestI = i; }
      }
    };
    if (hint >= 0) scan(hint - window, hint + window);
    if (!best || best[2] > 25) scan(0, this.n - 1);
    return { s: best[0], d: best[1], dist: best[2], index: bestI };
  }
  indexAt(s) {
    s = ((s % this.length) + this.length) % this.length;
    let lo = 0, hi = this.n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.cum[mid] <= s) lo = mid; else hi = mid - 1; }
    return lo;
  }
  // Signed curvature at s (positive = left turn), from the heading change over +-span metres.
  curvature(s, span = 15) {
    const a = this.indexAt(s - span), b = this.indexAt(s + span);
    let dh = Math.atan2(this.ty[b], this.tx[b]) - Math.atan2(this.ty[a], this.tx[a]);
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    return dh / (2 * span);
  }
}

// Picks the continuous distance for a lap-relative station that is closest to the previous value.
export function unwrap(sMod, prev, length) {
  if (prev == null) return sMod;
  const base = prev - (((prev % length) + length) % length);
  let best = base + sMod;
  for (const c of [best - length, best + length]) if (Math.abs(c - prev) < Math.abs(best - prev)) best = c;
  return best;
}

// Linear interpolation of irregular samples (times ts ascending) onto a regular grid.
export function resampleTimes(ts, vs, t0, dt, frames) {
  const out = new Float64Array(frames); let j = 0;
  for (let f = 0; f < frames; f++) {
    const t = t0 + f * dt;
    while (j < ts.length - 2 && ts[j + 1] < t) j++;
    if (t <= ts[0]) out[f] = vs[0];
    else if (t >= ts[ts.length - 1]) out[f] = vs[ts.length - 1];
    else { const f2 = (t - ts[j]) / (ts[j + 1] - ts[j] || 1); out[f] = vs[j] + (vs[j + 1] - vs[j]) * f2; }
  }
  return out;
}

// Minimum-curvature racing line as a lateral offset per station, kept `margin` metres inside the edges.
// Each point relaxes toward the position that zeroes the 4th difference of the path (biharmonic
// smoothing), which minimises curvature rather than length, at shrinking spans (coarse to fine).
export function minimumCurvatureLine(tr, hw, margin) {
  const n = tr.n, d = new Float64Array(n);
  const px = (i) => tr.x[i] - tr.ty[i] * d[i], py = (i) => tr.y[i] + tr.tx[i] * d[i];
  for (const [k, iters] of [[30, 400], [15, 400], [6, 600], [2, 300]]) {
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        const a = (i - k + n) % n, b = (i + k) % n, a2 = (i - 2 * k + n) % n, b2 = (i + 2 * k) % n;
        const mx = (4 * (px(a) + px(b)) - (px(a2) + px(b2))) / 6, my = (4 * (py(a) + py(b)) - (py(a2) + py(b2))) / 6;
        const target = -(mx - tr.x[i]) * tr.ty[i] + (my - tr.y[i]) * tr.tx[i], lim = hw[i] - margin;
        d[i] = Math.max(-lim, Math.min(lim, d[i] + 0.5 * (target - d[i])));
      }
    }
  }
  return d;
}

// Which way the next corners bend from s (+1 left, -1 right), weighted toward the nearest one.
export function nextCornerSide(tr, s, reach = 220) {
  let acc = 0;
  for (let k = 10; k <= reach; k += 10) acc += tr.curvature(s + k, 15) * (1 - k / (reach + 10));
  return acc >= 0 ? 1 : -1;
}
