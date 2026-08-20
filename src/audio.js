// Synthesized sound: no audio assets. Pentatonic merge plucks that climb with tile value.

const PENTATONIC = [0, 2, 4, 7, 9]; // major pentatonic semitone offsets

export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.delay = null;
    this.muted = false;
  }

  // Lazily create the context; must be called from a user gesture at least once.
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);

      // one shared feedback delay for a sense of space
      this.delay = this.ctx.createDelay(1);
      this.delay.delayTime.value = 0.22;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.22;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.14;
      this.delay.connect(fb);
      fb.connect(this.delay);
      this.delay.connect(wet);
      wet.connect(this.ctx.destination);
      this.wet = wet;
      this._applyMute();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  }

  setMuted(muted) {
    this.muted = muted;
    this._applyMute();
  }

  // silence live output immediately, including delay tails
  _applyMute() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.muted ? 0 : 0.5, t);
    this.wet.gain.cancelScheduledValues(t);
    this.wet.gain.setValueAtTime(this.muted ? 0 : 0.14, t);
  }

  _tone({ freq, type = 'sine', dur = 0.3, gain = 0.2, when = 0, detune = 0, sweep = null }) {
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (detune) osc.detune.value = detune;
    if (sweep) osc.frequency.exponentialRampToValueAtTime(sweep, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    g.connect(this.delay);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  _noise({ dur = 0.1, gain = 0.06, from = 3000, to = 600, when = 0 }) {
    const t0 = this.ctx.currentTime + when;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, t0);
    filter.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
  }

  _ready() {
    return !this.muted && this.ensure();
  }

  move() {
    if (!this._ready()) return;
    this._noise({ dur: 0.09, gain: 0.05, from: 2400, to: 500 });
  }

  merge(value) {
    if (!this._ready()) return;
    const tier = Math.max(0, Math.log2(value) - 2); // 4 -> 0, 8 -> 1 ...
    const step = PENTATONIC[tier % 5] + 12 * Math.floor(tier / 5);
    const freq = 261.63 * Math.pow(2, step / 12);
    this._tone({ freq, type: 'sine', dur: 0.35, gain: 0.22 });
    this._tone({ freq: freq * 1.5, type: 'triangle', dur: 0.3, gain: 0.1, when: 0.01 });
    if (tier >= 5) {
      // extra sparkle for 128+
      this._tone({ freq: freq * 2, type: 'sine', dur: 0.4, gain: 0.08, when: 0.05 });
      this._noise({ dur: 0.25, gain: 0.03, from: 6000, to: 2000 });
    }
  }

  spawn() {
    if (!this._ready()) return;
    this._tone({ freq: 660, type: 'sine', dur: 0.07, gain: 0.05 });
  }

  undo() {
    if (!this._ready()) return;
    this._tone({ freq: 330, type: 'sine', dur: 0.12, gain: 0.08, sweep: 220 });
  }

  invalid() {
    if (!this._ready()) return;
    this._tone({ freq: 140, type: 'sine', dur: 0.08, gain: 0.06 });
  }

  win() {
    if (!this._ready()) return;
    const base = 523.25;
    [0, 4, 7, 12, 16].forEach((s, i) => {
      this._tone({ freq: base * Math.pow(2, s / 12), type: 'triangle', dur: 0.5, gain: 0.16, when: i * 0.09 });
    });
    this._noise({ dur: 0.6, gain: 0.03, from: 8000, to: 3000, when: 0.1 });
  }

  lose() {
    if (!this._ready()) return;
    const base = 392;
    [0, -3, -7, -12].forEach((s, i) => {
      this._tone({ freq: base * Math.pow(2, s / 12), type: 'sine', dur: 0.55, gain: 0.13, when: i * 0.16 });
    });
  }
}
