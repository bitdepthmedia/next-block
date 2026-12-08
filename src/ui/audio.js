// Original, synthesized sound. The quiet two-note drone starts only after a gesture.
export class ArcadeAudio {
  constructor(preferences) {
    this.prefs = preferences;
    this.ambient = [];
  }
  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.ctx) {
      this.ctx = new Context();
      this.master = this.ctx.createGain();
      this.fx = this.ctx.createGain();
      this.music = this.ctx.createGain();
      this.fx.connect(this.master);
      this.music.connect(this.master);
      this.master.connect(this.ctx.destination);
      for (const [freq, level] of [
        [55, 0.12],
        [82.41, 0.065],
        [110.07, 0.025],
      ]) {
        const osc = this.ctx.createOscillator(),
          gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = level;
        osc.connect(gain);
        gain.connect(this.music);
        osc.start();
        this.ambient.push(osc);
      }
    }
    this.ctx.resume().catch(() => {});
    this.configure();
  }
  configure(playing = this.playing) {
    this.playing = !!playing;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.prefs.muted ? 0 : 0.55, t, 0.05);
    this.fx.gain.setTargetAtTime(this.prefs.effects / 100, t, 0.05);
    this.music.gain.setTargetAtTime(this.playing ? this.prefs.music / 100 : 0, t, 0.25);
  }
  tone(hz, to, duration, level = 0.14, delay = 0, type = 'sine') {
    if (!this.ctx || this.prefs.muted || !this.prefs.effects) return;
    const ctx = this.ctx,
      t = ctx.currentTime + delay,
      o = ctx.createOscillator(),
      g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(hz, t);
    o.frequency.exponentialRampToValueAtTime(to, t + duration);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g);
    g.connect(this.fx);
    o.start(t);
    o.stop(t + duration + 0.015);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  }
  event(e) {
    switch (e.type) {
      case 'move':
        this.tone(178, 146, 0.038, 0.04);
        break;
      case 'rotate':
      case 'select':
        this.tone(286, 354, 0.065, 0.09);
        break;
      case 'lock':
        this.tone(106, 43, 0.14, 0.3, 0, 'triangle');
        break;
      case 'swap':
        this.tone(270, 540, 0.15);
        break;
      case 'clear':
        for (let i = 0; i < Math.min(5, 2 + e.count); i++)
          this.tone(220 * 1.26 ** i, 220 * 1.26 ** i, 0.19, 0.18, 0.06 * i, 'triangle');
        break;
      case 'block':
        this.tone(147, 73.42, 0.65, 0.22, 0, 'triangle');
        for (const [i, f] of [293.66, 369.99, 440, 587.33].entries())
          this.tone(f, f, 0.8, 0.13, 0.10 + i * 0.13, 'triangle');
        if (e.payoutPoints > 0) {
          this.tone(880, 880, 0.20, 0.10, 1.45);
          this.tone(1174.66, 1174.66, 0.60, 0.12, 1.62);
        }
        break;
      case 'over':
        this.tone(220, 55, 0.7, 0.15, 0, 'triangle');
        break;
      case 'paceRetarget':
        this.tone(240, 240, 0.12, 0.1);
        this.tone(240, e.percent > e.previous ? 320 : e.percent < e.previous ? 180 : 240, 0.18, 0.1, 0.13);
        break;
      case 'feeSpike':
      case 'feeBump':
      case 'purge':
      case 'backlog':
      case 'difficulty':
      case 'halving':
      case 'linkedPair':
      case 'slowBlock':
        this.tone(186, 279, 0.16, 0.12);
        break;
    }
  }
}
