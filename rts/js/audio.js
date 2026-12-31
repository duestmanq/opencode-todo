// All EMBERGLASS sounds are synthesized at runtime with the Web Audio API.
// No audio files are loaded or shipped.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.muted = false;
    this._last = new Map();
  }

  /** Must be called from a user gesture (the Begin / Restart buttons). */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.28;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this._makeNoiseBuffer(1.0);
    } catch (err) {
      this.ctx = null;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.28, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  _makeNoiseBuffer(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _gate(key, ms) {
    const now = performance.now();
    const prev = this._last.get(key) || 0;
    if (now - prev < ms) return false;
    this._last.set(key, now);
    return true;
  }

  _tone({ freq, endFreq = freq, dur = 0.12, type = 'sine', vol = 0.15, when = 0, attack = 0.006, release = 0.05, detune = 0 }) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    }
    if (detune) osc.detune.setValueAtTime(detune, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + Math.min(attack, dur * 0.4));
    gain.gain.setValueAtTime(Math.max(0.0002, vol), Math.max(t0 + attack, t0 + dur - release));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  _noise({ dur = 0.15, vol = 0.2, when = 0, filter = 'bandpass', freq = 800, endFreq = null, q = 1.0, attack = 0.004 }) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) f.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
    f.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + Math.min(attack, dur * 0.3));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(gain);
    gain.connect(this.master);
    src.start(t0, Math.random() * 0.3, dur + 0.03);
  }

  // -------------------------------------------------------------------------
  // Interface sounds
  // -------------------------------------------------------------------------
  click() {
    this._tone({ freq: 620, endFreq: 840, dur: 0.06, type: 'triangle', vol: 0.11 });
  }

  select() {
    this._tone({ freq: 520, endFreq: 640, dur: 0.05, type: 'sine', vol: 0.1 });
    this._tone({ freq: 780, endFreq: 900, dur: 0.06, type: 'sine', vol: 0.07, when: 0.035 });
  }

  order() {
    this._tone({ freq: 260, endFreq: 350, dur: 0.08, type: 'triangle', vol: 0.12 });
    this._noise({ dur: 0.06, vol: 0.06, filter: 'bandpass', freq: 1100, q: 1.2 });
  }

  error() {
    this._tone({ freq: 180, endFreq: 130, dur: 0.17, type: 'sawtooth', vol: 0.11 });
    this._tone({ freq: 120, endFreq: 95, dur: 0.18, type: 'square', vol: 0.045, when: 0.02 });
  }

  place() {
    this._tone({ freq: 300, endFreq: 420, dur: 0.09, type: 'triangle', vol: 0.12 });
    this._noise({ dur: 0.16, vol: 0.16, filter: 'lowpass', freq: 500, q: 0.7 });
  }

  queue() {
    this._tone({ freq: 480, endFreq: 560, dur: 0.06, type: 'triangle', vol: 0.1 });
    this._tone({ freq: 700, endFreq: 720, dur: 0.07, type: 'sine', vol: 0.07, when: 0.04 });
  }

  start() {
    this._tone({ freq: 196, endFreq: 392, dur: 0.5, type: 'triangle', vol: 0.14, attack: 0.05, release: 0.2 });
    [392, 523, 659, 784].forEach((f, i) => {
      this._tone({ freq: f, dur: 0.22, type: 'sine', vol: 0.085, when: 0.22 + i * 0.08, release: 0.12 });
    });
  }

  // -------------------------------------------------------------------------
  // Simulation events
  // -------------------------------------------------------------------------
  playEvent(ev) {
    if (!this.ctx || this.muted) return;
    switch (ev.type) {
      case 'attack': {
        if (ev.kind === 'melee') {
          if (!this._gate('melee', 55)) break;
          this._noise({ dur: 0.07, vol: 0.15, filter: 'bandpass', freq: 950, q: 1.2 });
          this._tone({ freq: 125, endFreq: 62, dur: 0.1, type: 'sine', vol: 0.16 });
        } else if (ev.kind === 'ranged') {
          if (!this._gate('ranged', 55)) break;
          const base = ev.team === 'player' ? 980 : 760;
          this._tone({ freq: base, endFreq: base * 0.3, dur: 0.14, type: 'sawtooth', vol: 0.075 });
          this._tone({ freq: base * 1.55, endFreq: base * 0.52, dur: 0.1, type: 'sine', vol: 0.045 });
        } else if (ev.kind === 'tower') {
          if (!this._gate('tower', 75)) break;
          const base = ev.team === 'player' ? 1450 : 1050;
          this._tone({ freq: base, endFreq: base * 0.24, dur: 0.22, type: 'sawtooth', vol: 0.075 });
          this._tone({ freq: base * 0.42, endFreq: base * 0.16, dur: 0.24, type: 'triangle', vol: 0.09 });
          this._noise({ dur: 0.12, vol: 0.06, filter: 'highpass', freq: 1800, q: 0.7 });
        }
        break;
      }
      case 'death': {
        if (ev.kind === 'building') {
          if (!this._gate('buildingDeath', 120)) break;
          this._noise({ dur: 0.9, vol: 0.36, filter: 'lowpass', freq: 900, endFreq: 140, q: 0.8, attack: 0.01 });
          this._tone({ freq: 95, endFreq: 30, dur: 0.85, type: 'sine', vol: 0.32 });
          this._tone({ freq: 180, endFreq: 48, dur: 0.5, type: 'sawtooth', vol: 0.12 });
          this._noise({ dur: 0.35, vol: 0.15, filter: 'bandpass', freq: 2400, q: 1.3, when: 0.08 });
        } else {
          if (!this._gate('unitDeath', 45)) break;
          this._noise({ dur: 0.28, vol: 0.16, filter: 'bandpass', freq: 700, endFreq: 240, q: 0.9 });
          this._tone({ freq: 190, endFreq: 64, dur: 0.2, type: 'triangle', vol: 0.13 });
        }
        break;
      }
      case 'deposit': {
        if (ev.team !== 'player') break;
        if (!this._gate('deposit', 95)) break;
        this._tone({ freq: 880, endFreq: 880, dur: 0.12, type: 'sine', vol: 0.085 });
        this._tone({ freq: 1320, endFreq: 1320, dur: 0.15, type: 'sine', vol: 0.07, when: 0.055 });
        break;
      }
      case 'trained': {
        if (ev.team !== 'player' || !this._gate('trained', 140)) break;
        [523, 659, 784].forEach((f, i) => this._tone({ freq: f, dur: 0.14, type: 'triangle', vol: 0.085, when: i * 0.06, release: 0.08 }));
        break;
      }
      case 'queued': {
        if (ev.team === 'player') this.queue();
        break;
      }
      case 'place': {
        if (ev.team === 'player') this.place();
        break;
      }
      case 'buildComplete': {
        if (ev.team !== 'player') break;
        [392, 523.25, 659.25, 783.99].forEach((f, i) => this._tone({ freq: f, dur: 0.32, type: 'sine', vol: 0.09, when: i * 0.075, release: 0.2 }));
        this._tone({ freq: 196, dur: 0.55, type: 'triangle', vol: 0.06, when: 0.1, release: 0.3 });
        break;
      }
      case 'depleted': {
        if (!this._gate('depleted', 150)) break;
        this._noise({ dur: 0.38, vol: 0.12, filter: 'highpass', freq: 2200, endFreq: 4200, q: 1.2 });
        this._tone({ freq: 1480, endFreq: 620, dur: 0.3, type: 'sine', vol: 0.06 });
        break;
      }
      case 'wave': {
        this._tone({ freq: 82, endFreq: 78, dur: 0.95, type: 'sawtooth', vol: 0.14, attack: 0.09, release: 0.25 });
        this._tone({ freq: 123, endFreq: 117, dur: 0.85, type: 'square', vol: 0.05, attack: 0.1, release: 0.25, when: 0.04 });
        this._tone({ freq: 164, endFreq: 156, dur: 0.7, type: 'sawtooth', vol: 0.07, attack: 0.08, release: 0.25, when: 0.42 });
        break;
      }
      case 'gameover': {
        if (ev.result === 'victory') {
          [392, 493.88, 587.33, 783.99, 987.77, 1174.66].forEach((f, i) => {
            this._tone({ freq: f, dur: 0.5, type: 'triangle', vol: 0.11, when: i * 0.12, release: 0.28 });
            this._tone({ freq: f / 2, dur: 0.55, type: 'sine', vol: 0.07, when: i * 0.12, release: 0.3 });
          });
        } else {
          [392, 329.63, 277.18, 220, 164.81].forEach((f, i) => {
            this._tone({ freq: f, endFreq: f * 0.94, dur: 0.55, type: 'triangle', vol: 0.12, when: i * 0.17, release: 0.3 });
            this._tone({ freq: f / 2, dur: 0.6, type: 'sawtooth', vol: 0.045, when: i * 0.17, release: 0.3 });
          });
        }
        break;
      }
      default:
        break;
    }
  }
}
