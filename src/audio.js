// Zero-dependency Web Audio API sound effects synthesizer for Plasma Pong

export class SoundFX {
  constructor() {
    this.ctx = null;
    this.volume = 0.85; // 0..1
    this.muted = false;
    this.lastJet = 0;
  }

  _ensureCtx() {
    if (this.muted || this.volume <= 0.001) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setVolume(pct) {
    this.volume = Math.max(0, Math.min(1, pct / 100));
  }

  _tone(freqStart, freqEnd, duration, type = "sine", gainScale = 0.25) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(this.volume * gainScale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  _noise(duration, filterFreq, gainScale = 0.14) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; ++i) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.6;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(this.volume * gainScale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  buttonSelect() {
    this._tone(520, 680, 0.045, "triangle", 0.09);
  }

  buttonPress() {
    this._tone(380, 740, 0.08, "sine", 0.14);
  }

  paddleHit(speedRatio = 1) {
    const base = 220 + Math.min(180, speedRatio * 120);
    this._tone(base, base * 1.4, 0.09, "triangle", 0.22);
    this._noise(0.04, 1400, 0.06);
  }

  wallHit() {
    this._tone(160, 110, 0.06, "sine", 0.14);
  }

  jetShoot() {
    const now = performance.now();
    if (now - this.lastJet < 75) return;
    this.lastJet = now;
    this._noise(0.08, 900, 0.07);
  }

  suckHum() {
    const now = performance.now();
    if (now - this.lastJet < 95) return;
    this.lastJet = now;
    this._tone(120, 190, 0.09, "sine", 0.06);
  }

  blast() {
    this._tone(360, 65, 0.28, "sawtooth", 0.24);
    this._noise(0.24, 650, 0.18);
  }

  ballPop() {
    this._tone(480, 90, 0.18, "triangle", 0.24);
    this._noise(0.16, 1100, 0.14);
  }
}
