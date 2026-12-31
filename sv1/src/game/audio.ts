/** Tiny synthesised sound kit – no assets needed. */
class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private charge: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  muted = false;

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.55;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      /* audio is optional */
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.02);
    if (m) this.chargeStop();
  }

  private burst(t: number, dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = "bandpass") {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.6, dur + 0.05);
  }

  strike() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.burst(t, 0.16, 2400 + Math.random() * 600, 0.7, 0.9);
    this.burst(t, 0.07, 6000, 0.5, 0.5, "highpass");
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(230, t);
    o.frequency.exponentialRampToValueAtTime(58, t + 0.13);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.9, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(og).connect(this.master!);
    o.start(t);
    o.stop(t + 0.22);
    for (let i = 0; i < 6; i++) {
      this.burst(t + 0.06 + Math.random() * 0.4, 0.035, 3200 + Math.random() * 2500, 1.2, 0.16 + Math.random() * 0.14);
    }
  }

  lock() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.22);
    this.burst(t, 0.05, 1200, 1, 0.3);
  }

  chargeStart() {
    if (!this.ctx || this.muted || this.charge) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 2.5;
    f.frequency.setValueAtTime(420, t);
    f.frequency.exponentialRampToValueAtTime(1900, t + 1.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 1.4);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t);
    this.charge = { src, gain: g };
  }

  chargeStop() {
    if (!this.charge || !this.ctx) return;
    const { src, gain } = this.charge;
    const t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0.0001, t, 0.02);
    try {
      src.stop(t + 0.12);
    } catch {
      /* already stopped */
    }
    this.charge = null;
  }

  star(i: number) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + i * 0.2;
    [1, 1.5].forEach((m, k) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = (880 + i * 150) * m;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18 / (k + 1), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g).connect(this.master!);
      o.start(t);
      o.stop(t + 0.55);
    });
    this.burst(t, 0.04, 5000, 1, 0.2);
  }
}

export const sfx = new Sfx();
