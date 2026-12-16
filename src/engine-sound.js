// The sound of one car, made from its real rpm, gear, throttle, brake and speed.
// A 2026 engine is a V6 turning a three-pin crank, so its six firings per two turns are not evenly spaced: the note
// repeats at half the firing rate (rpm / 40), with most of its weight on the firing rate itself and the tones
// above it. On top: the exhaust's own resonances, the turbo, the whine of the gears and electric motor, the cut at
// every upshift, the crackle when the driver lifts, and the wind.
const ROOT = 40; // root frequency = rpm / 40

function wave(ctx, bright) {
  const n = 64, re = new Float32Array(n), im = new Float32Array(n);
  for (let k = 1; k < n; k++) {
    const even = k % 2 === 0 ? 1 : 0.42, third = k % 6 === 0 ? 1.25 : 1; // the firing rate and its multiples stand out, the odd orders are the growl
    const a = (even * third) / Math.pow(k, bright ? 0.9 : 1.35), ph = k * k * 0.37 + (k % 3) * 1.1; // spread phases: pulses, not one spike
    re[k] = a * Math.cos(ph); im[k] = a * Math.sin(ph);
  }
  return ctx.createPeriodicWave(re, im);
}

export class EngineSound {
  constructor(ctx, bus) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.gain.value = 0;
    this.pan = ctx.createStereoPanner(); this.air = ctx.createBiquadFilter(); this.air.type = 'lowpass'; this.air.frequency.value = 18000; this.air.Q.value = 0.3;
    this.out.connect(this.air).connect(this.pan).connect(bus);
    const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filter = (type, f, q, g = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; };
    // Exhaust: gentle saturation, then the resonances of the pipe.
    const shaper = ctx.createWaveShaper(), curve = new Float32Array(2048); for (let i = 0; i < 2048; i++) { const x = (i / 2047) * 2 - 1; curve[i] = Math.tanh(1.5 * x + 0.12) - Math.tanh(0.12); } shaper.curve = curve; shaper.oversample = '2x';
    this.low = filter('lowpass', 3000, 0.5);
    const chain = [filter('highpass', 85, 0.6), filter('peaking', 430, 0.9, 7), filter('peaking', 1150, 1.4, 2.5), filter('peaking', 2700, 1.2, 1), this.low]; let last = shaper; for (const c of chain) { last.connect(c); last = c; }
    this.body = gain(0.5, this.out); last.connect(this.body);
    this.hard = gain(0, shaper); this.soft = gain(0.5, shaper); this.oscs = [];
    for (const [bright, to, detune, level] of [[true, this.hard, 0, 0.5], [true, this.hard, 7, 0.3], [false, this.soft, 0, 0.7], [false, this.soft, -6, 0.3]]) {
      const o = ctx.createOscillator(); o.setPeriodicWave(wave(ctx, bright)); o.detune.value = detune; o.connect(gain(level, to)); o.start(); this.oscs.push(o);
    }
    // No two turns of an engine are alike: a little noise on the pitch, and the rasp of the gas itself.
    const sr = ctx.sampleRate, nb = ctx.createBuffer(1, sr * 3, sr), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = () => { const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; s.loopStart = 0; s.start(0, Math.random() * 2.9); return s; };
    const jitter = gain(20); noise().connect(filter('lowpass', 60, 0.4)).connect(jitter); for (const o of this.oscs) jitter.connect(o.detune);
    this.rasp = gain(0, this.out); this.raspF = filter('bandpass', 1500, 0.8); noise().connect(this.raspF).connect(this.rasp);
    const am = gain(0.6); this.pulse = ctx.createOscillator(); this.pulse.type = 'sawtooth'; this.pulse.connect(am); this.raspDepth = gain(0, null); this.pulse.start(); am.connect(this.raspDepth); this.raspDepth.connect(this.rasp.gain);
    this.windG = gain(0, this.out); this.windF = filter('lowpass', 500, 0.4); noise().connect(this.windF).connect(this.windG);
    this.turbo = ctx.createOscillator(); this.turboG = gain(0, this.out); this.turbo.connect(this.turboG); this.turbo.start();
    this.whine = ctx.createOscillator(); this.whine.type = 'triangle'; this.whineG = gain(0, this.out); this.whine.connect(this.whineG); this.whine.start();
    this.pop = gain(0, this.out); noise().connect(filter('bandpass', 260, 0.7)).connect(this.pop);
    this.gear = 0; this.thr = 0; this.nextPop = 0;
  }
  // s: rpm, gear, throttle 0..1, brake 0..1, speed km/h, level, pan -1..1, air Hz, inside (heard from the car), doppler.
  update(s) {
    const now = this.ctx.currentTime, set = (p, v, k) => p.setTargetAtTime(v, now, k), rate = s.doppler || 1, f = (Math.max(3500, s.rpm) / ROOT) * rate, thr = s.throttle;
    for (const o of this.oscs) set(o.frequency, f, 0.018); set(this.pulse.frequency, f * 2, 0.018);
    set(this.hard.gain, 0.12 + 1.3 * thr, 0.035); set(this.soft.gain, 1.0 - 0.4 * thr, 0.05);
    set(this.low.frequency, 900 + 6800 * thr + 0.06 * s.rpm, 0.05); set(this.raspF.frequency, f * 7, 0.05);
    set(this.rasp.gain, 0.04 + 0.1 * thr, 0.05); set(this.raspDepth.gain, 0.1 * thr, 0.05);
    const v = s.speed / 300; set(this.windG.gain, s.inside ? 0.32 * v * v : 0.05 * v, 0.2); set(this.windF.frequency, 250 + 900 * v, 0.2);
    set(this.turbo.frequency, (5200 + 0.28 * s.rpm) * rate, 0.25); set(this.turboG.gain, 0.006 * thr, 0.15);
    set(this.whine.frequency, (s.speed * 7.4 + 180) * rate, 0.05); set(this.whineG.gain, s.inside ? 0.012 * Math.min(1, v * 1.4) * (1 - 0.4 * thr) : 0, 0.1);
    // The ignition is cut for an instant on the way up; on the way down the revs are blipped.
    if (s.gear && this.gear && s.gear > this.gear) { const g = this.body.gain; g.cancelScheduledValues(now); g.setTargetAtTime(0.14, now, 0.006); g.setTargetAtTime(0.56, now + 0.035, 0.01); g.setTargetAtTime(0.5, now + 0.1, 0.05); }
    if ((this.thr > 0.6 && thr < 0.25) || (s.gear && s.gear < this.gear)) this.nextPop = now + 0.55;
    if (now < this.nextPop && Math.random() < 0.35) { const g = this.pop.gain; g.setTargetAtTime(0.25 + 0.5 * Math.random(), now, 0.002); g.setTargetAtTime(0, now + 0.012, 0.012); }
    if (s.gear) this.gear = s.gear; this.thr = thr;
    set(this.air.frequency, s.air || 18000, 0.1); set(this.pan.pan, s.pan || 0, 0.06); set(this.out.gain, s.level * (0.5 + 0.5 * thr), 0.06);
  }
  silence() { this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06); this.gear = 0; }
}

// One wheel gun: the nut spinning, then the hammering as it bites.
export function wheelGun(ctx) {
  const sr = ctx.sampleRate, n = Math.floor(sr * 0.55), b = ctx.createBuffer(1, n, sr), x = b.getChannelData(0); let ph = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, spin = t < 0.28, hz = spin ? 90 + 420 * (t / 0.28) : 62 + 14 * Math.sin(t * 40); ph += hz / sr; const w = Math.random() * 2 - 1; lp += (w - lp) * 0.35;
    const beat = spin ? 0.5 + 0.5 * Math.sin(2 * Math.PI * ph) : Math.exp(-(ph % 1) * 5), ring = Math.sin(2 * Math.PI * 1850 * t) * 0.25 + Math.sin(2 * Math.PI * 3120 * t) * 0.15;
    x[i] = (lp * 0.8 + ring * (spin ? 0.15 : 1)) * beat * Math.min(1, t * 60) * Math.min(1, (0.55 - t) * 18) * (spin ? 0.5 : 0.9);
  }
  return b;
}
