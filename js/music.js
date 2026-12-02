// Música ambiente gerada no próprio navegador (Web Audio): sem arquivos e sem direitos autorais.
// Três estilos: Animada, Café e Calma. Cada um é uma sequência de acordes tocada por sintetizadores simples.

const midi = (n) => 440 * 2 ** ((n - 69) / 12);

const STYLES = {
  // Acordes em notas MIDI (60 = dó central).
  calma: { bpm: 66, prog: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]] },
  cafe: { bpm: 84, prog: [[62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71], [57, 60, 64, 67]] },
  animada: { bpm: 112, prog: [[60, 64, 67, 72], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]] },
};

export const MUSIC_STYLE_NAMES = { animada: 'Animada', cafe: 'Café', calma: 'Calma' };

export class AmbientMusic {
  constructor() {
    this.ctx = null;
    this.playing = false;
    this.style = 'calma';
    this.volume = 0.6;
    this.timer = null;
  }

  ensure() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    // Ruído reutilizado para chimbal e caixa.
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }

  /** O navegador só deixa tocar som depois de um clique/toque na página. */
  get blocked() { return !!this.ctx && this.ctx.state !== 'running'; }

  async unlock() {
    this.ensure();
    try { await this.ctx.resume(); } catch { /* ainda bloqueado */ }
    return !this.blocked;
  }

  apply({ on, style, volume }) {
    if (style && STYLES[style]) this.style = style;
    if (volume != null) this.setVolume(volume);
    if (on) this.start(); else this.stop();
  }

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.ctx && this.playing) this.master.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.2);
  }

  start() {
    this.ensure();
    this.ctx.resume().catch(() => {});
    if (this.playing) return;
    this.playing = true;
    this.step = 0;
    this.next = this.ctx.currentTime + 0.15;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.8);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.schedule(), 40);
  }

  stop() {
    if (!this.playing || !this.ctx) return;
    this.playing = false;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.5);
    const t = this.timer;
    setTimeout(() => { if (!this.playing) clearInterval(t); }, 2500);
  }

  schedule() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const st = STYLES[this.style];
    const eighth = 60 / st.bpm / 2;
    // Se a aba ficou parada, recomeça do agora (não toca tudo atrasado de uma vez).
    if (this.next < this.ctx.currentTime - 0.5) this.next = this.ctx.currentTime + 0.05;
    while (this.next < this.ctx.currentTime + 0.3) {
      if (this.playing) this.playStep(this.step, this.next, eighth);
      this.next += this.style === 'cafe' && this.step % 2 === 0 ? eighth * 1.18 : this.style === 'cafe' ? eighth * 0.82 : eighth;
      this.step++;
    }
  }

  playStep(step, t, eighth) {
    const st = STYLES[this.style];
    const chord = st.prog[Math.floor(step / 8) % st.prog.length];
    const s = step % 8;
    if (this.style === 'calma') {
      if (s === 0) {
        chord.forEach((n) => this.tone(midi(n), t, eighth * 8.5, { type: 'sine', gain: 0.07, attack: 1.4, release: 2.2 }));
        chord.forEach((n) => this.tone(midi(n) * 1.003, t, eighth * 8.5, { type: 'triangle', gain: 0.025, attack: 1.8, release: 2.2, filter: 900 }));
        this.tone(midi(chord[0] - 12), t, eighth * 8, { type: 'sine', gain: 0.09, attack: 0.8, release: 1.5 });
      }
      if ((s === 3 || s === 6) && Math.random() < 0.7) {
        const n = chord[Math.floor(Math.random() * chord.length)] + 12;
        this.tone(midi(n), t, eighth * 3, { type: 'sine', gain: 0.035, attack: 0.02, release: 1.6 });
      }
    } else if (this.style === 'cafe') {
      if (s === 0 || s === 5) chord.forEach((n) => this.tone(midi(n), t, eighth * 3, { type: 'triangle', gain: 0.045, attack: 0.01, release: 0.9, filter: 2200 }));
      if (s % 2 === 0) {
        const walk = [0, 2, 1, 3][s / 2];
        this.tone(midi(chord[walk % chord.length] - 24), t, eighth * 1.8, { type: 'triangle', gain: 0.12, attack: 0.01, release: 0.25, filter: 700 });
      }
      if (s === 2 || s === 6) this.hit(t, { gain: 0.05, freq: 7000, type: 'highpass', dur: 0.12 });
      if (s % 2 === 1) this.hit(t, { gain: 0.018, freq: 9000, type: 'highpass', dur: 0.05 });
    } else {
      const arp = chord[s % chord.length] + 12;
      this.tone(midi(arp), t, eighth * 0.9, { type: 'sawtooth', gain: 0.03, attack: 0.005, release: 0.18, filter: 2400 });
      if ([0, 3, 4, 7].includes(s)) this.tone(midi(chord[0] - 24), t, eighth * 0.9, { type: 'square', gain: 0.05, attack: 0.005, release: 0.15, filter: 500 });
      if (s === 0 || s === 4) this.kick(t);
      if (s === 2 || s === 6) this.hit(t, { gain: 0.09, freq: 1800, type: 'bandpass', dur: 0.15 });
      this.hit(t, { gain: 0.02, freq: 8000, type: 'highpass', dur: 0.04 });
      if (s === 0) chord.forEach((n) => this.tone(midi(n), t, eighth * 8, { type: 'triangle', gain: 0.018, attack: 0.3, release: 0.8, filter: 1500 }));
    }
  }

  tone(freq, t, dur, { type = 'sine', gain = 0.05, attack = 0.02, release = 0.3, filter = 0 } = {}) {
    const c = this.ctx;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + Math.max(attack, dur - release));
    g.gain.linearRampToValueAtTime(0, t + dur + release);
    let node = osc;
    if (filter) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      node.connect(f);
      node = f;
    }
    node.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + release + 0.05);
  }

  hit(t, { gain, freq, type, dur }) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  kick(t) {
    const c = this.ctx;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.32);
  }
}
