// LEGADO 2026 — efectos de sonido cinematográficos (Web Audio API, 100% sintetizados).
// Sin archivos externos → no toca el CSP (media-src) ni depende de ninguna descarga.
// El AudioContext NACE del primer gesto del operador (política de autoplay; landmine
// #29). El operador puede silenciar/activar con la tecla M. Pensado como FX ligados a
// los momentos (formación de la cruz, revelación, regreso, composición) — NO música de
// fondo: Multimedia maneja su propia musicalización y puede silenciar estos FX.
export class LegadoSound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._unlocked = false;
  }

  unlock() {
    if (this._unlocked) { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      // Lowpass suave para que no suene estridente en PA grande.
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 6500;
      this.master.connect(lp); lp.connect(this.ctx.destination);
      this._unlocked = true;
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { /* sin audio: la experiencia visual sigue intacta */ }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }
  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  _tone({ freq, type = 'sine', dur = 1.4, attack = 0.02, peak = 0.22, detune = 0, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type; osc.frequency.value = freq; if (detune) osc.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  // Campana brillante al revelar un mensaje (raíz + quinta + octava, con shimmer).
  reveal() {
    if (!this._unlocked) return;
    this._tone({ freq: 659.25, type: 'sine', dur: 1.8, peak: 0.26, attack: 0.008 });
    this._tone({ freq: 987.77, type: 'sine', dur: 1.5, peak: 0.16, attack: 0.012, delay: 0.015 });
    this._tone({ freq: 1318.5, type: 'sine', dur: 1.1, peak: 0.09, attack: 0.02, delay: 0.03 });
    this._tone({ freq: 659.25, type: 'triangle', dur: 1.2, peak: 0.05, detune: 6 });
  }

  // Swell cálido cuando la cruz termina de formarse.
  formed() {
    if (!this._unlocked) return;
    this._tone({ freq: 196.0, type: 'triangle', dur: 2.6, peak: 0.12, attack: 0.5 });
    this._tone({ freq: 293.66, type: 'sine', dur: 2.6, peak: 0.10, attack: 0.6, delay: 0.1 });
    this._tone({ freq: 392.0, type: 'sine', dur: 2.4, peak: 0.08, attack: 0.7, delay: 0.2 });
  }

  // Soplo suave y descendente al volver las partículas a la cruz.
  returned() {
    if (!this._unlocked) return;
    this._tone({ freq: 523.25, type: 'sine', dur: 0.7, peak: 0.12, attack: 0.01 });
    this._tone({ freq: 392.0, type: 'sine', dur: 0.9, peak: 0.08, attack: 0.02, delay: 0.06 });
  }

  // Acorde mayor pleno para la composición final.
  composed() {
    if (!this._unlocked) return;
    [261.63, 329.63, 392.0, 523.25].forEach((f, i) =>
      this._tone({ freq: f, type: 'sine', dur: 3.2, peak: 0.14, attack: 0.4, delay: i * 0.12 }));
    this._tone({ freq: 130.81, type: 'triangle', dur: 3.4, peak: 0.12, attack: 0.5 });
  }

  destroy() {
    try { if (this.ctx) this.ctx.close(); } catch { /* noop */ }
    this.ctx = null; this.master = null; this._unlocked = false;
  }
}
