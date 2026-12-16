// Race sound. In a grandstand you hear what a spectator hears: real 2026 F1 pass-bys timed to each
// car's closest approach, the stand's own crowd/track ambience and the crowd roaring at moves near
// you. TV, onboard and chase views add the real TV commentary at the moments it called, team radio,
// and an engine tone generated from the followed car's real RPM and throttle.
import * as THREE from 'three';
import { EngineSound, wheelGun } from './engine-sound.js';

const PASSBYS = 8, PEAK_AT = 2.5; // pass-by clips are 5 s with the loudest point in the middle
const AMBIENCE = { main: 'amb-main', north: 'amb-north', west: 'amb-west', south: 'amb-west', marina: 'amb-marina' };

export class RaceAudio {
  constructor(base, meta, race) {
    this.base = base; this.meta = meta; this.race = race;
    this.ctx = null; this.buffers = {}; this.lastPass = new Float64Array(race.drivers.length).fill(-1e9);
    this.prevT = null; this.playingComm = null; this.playedRadio = new Set(); this.muted = false;
  }

  // Must be called from a click/tap (browsers only allow sound after a user gesture).
  async start(cues) {
    if (this.ctx) { this.ctx.resume(); return; }
    this.cues = cues;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4;
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -4; limit.ratio.value = 20; limit.knee.value = 2; limit.attack.value = 0.001; limit.release.value = 0.08; // twenty cars at once must not clip
    this.master.connect(comp).connect(limit).connect(ctx.destination); this.end = limit;
    this.bus = { cars: this.gain(1), crowd: this.gain(0.8), tv: this.gain(1) };
    const names = [...Array.from({ length: PASSBYS }, (_, i) => `passby_${i + 1}`), 'crowd-roar', 'crowd-celebrate', ...new Set(Object.values(AMBIENCE)), ...cues.commentary.map((c) => c.file)];
    await Promise.all(names.map((n) => this.load(n, `${this.base}audio/${n}.m4a`)));
    this.buffers.wheelgun = wheelGun(ctx); this.engine = new EngineSound(ctx, this.bus.cars);
  }

  gain(v) { const g = this.ctx.createGain(); g.gain.value = v; g.connect(this.master); return g; }
  async load(name, url) {
    try { this.buffers[name] = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); } catch { const made = this.generated(name); if (made) this.buffers[name] = made; } // the public web version ships without the recordings
  }
  // Stand-ins for the recordings: a car going by, the murmur of a stand, a crowd's roar.
  generated(name) {
    const ctx = this.ctx, sr = ctx.sampleRate, kind = name.startsWith('passby') ? 'car' : name.startsWith('amb') ? 'murmur' : name.startsWith('crowd') ? 'roar' : null; if (!kind) return null;
    const secs = kind === 'car' ? 5 : kind === 'murmur' ? 9 : 4.5, n = Math.floor(sr * secs), buf = ctx.createBuffer(1, n, sr), x = buf.getChannelData(0); let ph = 0, lo = 0, hi = 0;
    const pitch = 0.94 + Math.random() * 0.12;
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = Math.random() * 2 - 1;
      if (kind === 'car') { // 80 m/s, 14 m away at the closest: level and pitch follow from the geometry
        const along = 80 * (t - 2.5), d = Math.hypot(along, 14), f = 560 * pitch * 343 / (343 + (80 * along) / d), level = (14 / d) ** 1.15; ph += f / sr;
        const p = 2 * Math.PI * ph, tone = Math.sin(p) * 0.5 + Math.sin(p * 2 + 0.6) * 0.34 + Math.sin(p * 3) * 0.2 + Math.sin(p * 0.5) * 0.4 + Math.sin(p * 4.02) * 0.1;
        lo += (w - lo) * (0.08 + 0.3 * level); x[i] = (Math.tanh(tone * 1.7) * 0.6 + lo * 0.7) * level;
      } else { // voices sit between a few hundred hertz and two thousand
        lo += (w - lo) * 0.16; hi += (lo - hi) * 0.03; const swell = kind === 'roar' ? Math.min(1, t * 2.4) * Math.exp(-Math.max(0, t - 1.2) * 0.9) : 0.22 * (1 + 0.25 * Math.sin(t * 2 * Math.PI / 4.5) + 0.12 * Math.sin(t * 2 * Math.PI / 1.5));
        x[i] = (lo - hi) * 1.5 * swell;
      }
    }
    return buf;
  }
  play(name, bus, { gain = 1, rate = 1, offset = 0, panner = null, loop = false } = {}) {
    const buf = this.buffers[name]; if (!buf) return null;
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = loop; src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(g);
    if (panner) { g.connect(panner); panner.connect(bus); } else g.connect(bus);
    src.start(0, Math.max(0, Math.min(buf.duration - 0.05, offset)));
    return { src, g, panner };
  }
  // A firework's bang: a short filtered noise burst that arrives at the speed of sound and fades with distance.
  boom(at, listener) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx, d = at.distanceTo(listener), when = ctx.currentTime + d / 343;
    const len = Math.floor(ctx.sampleRate * 1.6), buf = ctx.createBuffer(1, len, ctx.sampleRate), x = buf.getChannelData(0);
    for (let i = 0; i < len; i++) x[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * (i < 400 ? 0.01 : 0.35)));
    const src = ctx.createBufferSource(); src.buffer = buf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400 * Math.min(1, 300 / d) + 250;
    const g = ctx.createGain(); g.gain.value = Math.min(0.9, 120 / (d + 40));
    src.connect(lp).connect(g).connect(this.bus.crowd); src.start(when);
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05); }

  update(dt, s) {
    if (!this.engine || this.ctx.state !== 'running') return; // still loading, or suspended
    const ctx = this.ctx, now = ctx.currentTime, L = ctx.listener;
    const cam = s.camera, fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    L.positionX.value = cam.position.x; L.positionY.value = cam.position.y; L.positionZ.value = cam.position.z;
    L.forwardX.value = fwd.x; L.forwardY.value = fwd.y; L.forwardZ.value = fwd.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    const live = s.playing && Math.abs(s.speed - 1) < 0.01;
    const t = s.t, prev = this.prevT ?? t; this.prevT = t;
    const jumped = Math.abs(t - prev) > 1.5;

    // Pass-bys: start each clip so its loudest moment lands on the car's closest approach to you.
    if (live) {
      // Riding along, only a car that goes by at a different speed is a pass-by; your own never is.
      const riding = s.heard && (s.heard.inside || s.mode === 'chase') ? s.cars[s.heard.ci].userData.vel : null;
      s.cars.forEach((car, ci) => {
        if (t - this.lastPass[ci] < 4 || (riding && ci === s.heard.ci)) return;
        const own = car.userData.vel, v = riding && own ? own.clone().sub(riding) : own; if (!v || v.lengthSq() < (riding ? 225 : 100)) return;
        const rel = car.position.clone().sub(cam.position), tc = -rel.dot(v) / v.lengthSq();
        if (tc < 0 || tc > PEAK_AT) return;
        const dmin = rel.clone().addScaledVector(v, tc).length();
        if (dmin > 90) return;
        this.lastPass[ci] = t;
        const speed = own.length() * 3.6;
        const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 30; p.rolloffFactor = 0.5;
        const voice = this.play(`passby_${1 + ((Math.random() * PASSBYS) | 0)}`, this.bus.cars, {
          gain: Math.min(1.3, 26 / (dmin + 8)) * Math.min(1, 0.35 + speed / 260), rate: Math.max(0.72, Math.min(1.08, speed / 270)), offset: PEAK_AT - tc, panner: p,
        });
        if (voice) { voice.car = car; (this.voices ||= new Set()).add(voice); voice.src.onended = () => this.voices.delete(voice); }
      });
    }
    for (const vce of this.voices || []) { const q = vce.car.position; vce.panner.positionX.value = q.x; vce.panner.positionY.value = q.y + 0.6; vce.panner.positionZ.value = q.z; }

    // Grandstand ambience for the stand you're in (or nearest), and crowd reactions.
    const amb = AMBIENCE[s.standId] || null;
    if (amb !== this.ambName) {
      this.amb?.g.gain.setTargetAtTime(0, now, 0.4); const old = this.amb; setTimeout(() => old?.src.stop(), 1500);
      this.amb = amb ? this.play(amb, this.bus.crowd, { gain: 0, loop: true, offset: Math.random() * 10 }) : null; this.ambName = amb;
    }
    if (this.amb) this.amb.g.gain.setTargetAtTime(live ? (s.mode === 'seat' ? 0.55 : s.heard?.inside ? 0.012 : s.mode === 'chase' ? 0.05 : 0.11) : 0.05, now, 0.3);
    if (live && !jumped) {
      for (const o of this.cues.overtakeSpots) if (prev < o.t && t >= o.t) {
        const d = o.pos.distanceTo(cam.position);
        if (d < 500) this.play('crowd-roar', this.bus.crowd, { gain: (s.heard?.inside ? 0.12 : 1) * Math.min(1, 160 / (d + 60)), offset: 0.5 });
      }
      if (prev < this.cues.finish && t >= this.cues.finish) this.play('crowd-celebrate', this.bus.crowd, { gain: 0.9 });
      if (prev < this.cues.lightsOut && t >= this.cues.lightsOut) this.play('crowd-roar', this.bus.crowd, { gain: 0.8 });
    }

    // TV commentary and team radio, in broadcast-style views only.
    const broadcast = s.mode !== 'seat' && s.mode !== 'overview' && s.mode !== 'stand';
    const want = broadcast && live ? this.cues.commentary.find((c) => t >= c.start && t < c.start + (this.buffers[c.file]?.duration ?? 0) - 0.3) : null;
    if (want?.file !== this.playingComm?.file || jumped) {
      this.playingComm?.voice?.src.stop(); this.playingComm = null;
      if (want) this.playingComm = { file: want.file, voice: this.play(want.file, this.bus.tv, { gain: 1, offset: t - want.start }) };
    }
    if (broadcast && live && !this.playingComm) {
      for (const r of this.meta.events.radio) {
        if (this.playedRadio.has(r.url) || r.t > t || t - r.t > 1.5) continue;
        if (!s.radioFor(r.driver)) continue;
        this.playedRadio.add(r.url);
        const file = r.url.split('/').pop().replace('.mp3', '');
        this.load(`radio/${file}`, `${this.base}audio/radio/${file}.m4a`).then(() => this.play(`radio/${file}`, this.bus.tv, { gain: 1 }));
      }
    }
    if (jumped) this.playedRadio = new Set([...this.playedRadio].filter((u) => this.meta.events.radio.find((r) => r.url === u)?.t < t));

    // The car the picture is about: heard from inside when you ride on it, from a trackside microphone otherwise.
    const h = live ? s.heard : null;
    if (h) {
      const car = s.cars[h.ci], rel = car.position.clone().sub(cam.position), d = rel.length(), v = car.userData.vel, away = v ? rel.dot(v) / Math.max(1, d) : 0;
      // TV mixes in the microphone nearest the car, so the sound falls off far less than the picture's distance says.
      const mic = h.inside ? 0 : s.mode === 'chase' ? d : 8 + d * 0.3, near = [...(this.voices || [])].some((x) => x.car === car);
      this.engine.update({
        ...s.engine(h.ci), inside: h.inside, doppler: h.inside || s.mode === 'chase' ? 1 : 343 / (343 + THREE.MathUtils.clamp(away, -90, 90) * 0.6),
        level: h.inside ? 0.55 : (h.far ? 0.22 : 0.6) * Math.min(1, 14 / (mic + 6)) * (near ? 0.5 : 1), air: h.inside ? 11000 : 18000 / (1 + mic / 45),
      });
    } else this.engine.silence();

    // Wheel guns at a pit stop: four nuts off, four on.
    if (live && !jumped) for (const st of s.stops || []) for (const [k, at] of [[0, st.t0 + 0.12], [1, st.t0 + 1.3]]) {
      if (!(prev < at && t >= at)) continue; const o = st.frame?.o; if (!o || o.distanceTo(cam.position) > 70) continue;
      for (let w = 0; w < 4; w++) {
        const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.refDistance = 6; const q = o.clone().addScaledVector(st.frame.fwd, w < 2 ? 1.7 : -1.7).addScaledVector(st.frame.side, w % 2 ? 1 : -1); p.positionX.value = q.x; p.positionY.value = q.y + 0.4; p.positionZ.value = q.z;
        setTimeout(() => this.play('wheelgun', this.bus.cars, { gain: 0.5, rate: 0.93 + 0.14 * Math.random() + 0.05 * k, panner: p }), 20 + 130 * Math.random());
      }
    }
  }
}
