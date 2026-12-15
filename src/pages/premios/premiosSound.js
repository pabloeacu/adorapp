// PREMIOS #AdoraMultiNido — efectos de sonido de la proyección (gala de premios).
// Audio REAL de ElevenLabs servido mismo-origen desde /public (CSP connect-src 'self'
// lo permite; fetch + decode en el AudioContext). Si un archivo falla, cae con gracia
// al respaldo SINTETIZADO (Web Audio) → nunca queda mudo. El AudioContext NACE del
// primer gesto del operador (política de autoplay; landmine #29). El operador silencia
// con M. Multimedia maneja su propia musicalización y puede silenciar estos FX.

const SFX_FILES = {
  opening:  '/premios-sfx-opening.mp3',   // apertura de gala (swell cálido + brillo)
  suspense: '/premios-sfx-suspense.mp3',  // redoble/tensión antes de revelar el ganador
  reveal:   '/premios-sfx-reveal.mp3',    // fanfarria + aplauso al revelar al ganador
  swoosh:   '/premios-sfx-swoosh.mp3',    // transición entre consignas / entre áreas
};

export class PremiosSound {
  constructor() {
    this.ctx = null; this.master = null; this.muted = false;
    this._unlocked = false; this.buffers = {}; this._loading = false;
  }

  unlock() {
    if (this._unlocked) { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 13000;
      this.master.connect(lp); lp.connect(this.ctx.destination);
      this._unlocked = true;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this._loadBuffers();
    } catch { /* sin audio: lo visual sigue intacto */ }
  }

  async _loadBuffers() {
    if (this._loading || !this.ctx) return;
    this._loading = true;
    await Promise.all(Object.entries(SFX_FILES).map(async ([name, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        const buf = await new Promise((resolve, reject) => {
          try { this.ctx.decodeAudioData(arr, resolve, reject); } catch (e) { reject(e); }
        });
        if (buf) this.buffers[name] = buf;
      } catch { /* queda el respaldo sintetizado */ }
    }));
  }

  _play(name, gain = 0.9) {
    if (!this.ctx || this.muted) return false;
    const buf = this.buffers[name];
    if (!buf) return false;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain(); g.gain.value = gain;
      src.connect(g); g.connect(this.master);
      src.start();
      this._lastSrc = src;
      return true;
    } catch { return false; }
  }

  stopSuspense() { /* el redoble real se deja terminar; el sintetizado se agenda corto */ }

  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02); }
  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  // ── Eventos públicos ────────────────────────────────────────────────────────
  opening()  { if (!this._unlocked) return; if (!this._play('opening', 0.95)) this._synthOpening(); }
  suspense() { if (!this._unlocked) return; if (!this._play('suspense', 0.9)) this._synthSuspense(); }
  reveal()   { if (!this._unlocked) return; if (!this._play('reveal', 0.98)) this._synthReveal(); }
  swoosh()   { if (!this._unlocked) return; if (!this._play('swoosh', 0.8)) this._synthSwoosh(); }

  // ── Respaldo sintetizado (Web Audio). Nunca deja la experiencia muda. ────────
  _tone({ freq, type = 'sine', dur = 1.4, attack = 0.02, peak = 0.22, detune = 0, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(); const g = this.ctx.createGain();
    osc.type = type; osc.frequency.value = freq; if (detune) osc.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  _noise({ dur = 0.3, peak = 0.12, delay = 0, hp = 800 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t0); src.stop(t0 + dur + 0.02);
  }
  _synthOpening() {
    [261.63, 329.63, 392.0, 523.25].forEach((f, i) => this._tone({ freq: f, type: 'sine', dur: 2.8, peak: 0.13, attack: 0.4, delay: i * 0.1 }));
    this._tone({ freq: 130.81, type: 'triangle', dur: 3.0, peak: 0.1, attack: 0.5 });
  }
  _synthSuspense() { // redoble: ráfaga de pulsos graves que acelera
    for (let i = 0; i < 18; i++) this._noise({ dur: 0.05, peak: 0.07 + i * 0.004, delay: i * (0.12 - i * 0.004), hp: 300 });
  }
  _synthReveal() { // fanfarria ascendente + "aplauso" de ruido
    this._tone({ freq: 523.25, type: 'triangle', dur: 0.4, peak: 0.22, attack: 0.008 });
    this._tone({ freq: 659.25, type: 'triangle', dur: 0.4, peak: 0.22, attack: 0.008, delay: 0.13 });
    this._tone({ freq: 783.99, type: 'triangle', dur: 1.2, peak: 0.26, attack: 0.008, delay: 0.26 });
    this._tone({ freq: 1046.5, type: 'sine', dur: 1.4, peak: 0.14, attack: 0.02, delay: 0.26 });
    for (let i = 0; i < 24; i++) this._noise({ dur: 0.5, peak: 0.05, delay: 0.4 + Math.random() * 1.6, hp: 1500 });
  }
  _synthSwoosh() { this._noise({ dur: 0.5, peak: 0.1, hp: 500 }); this._tone({ freq: 220, type: 'sine', dur: 0.5, peak: 0.08 }); }

  destroy() {
    try { if (this.ctx) this.ctx.close(); } catch { /* noop */ }
    this.ctx = null; this.master = null; this._unlocked = false; this.buffers = {}; this._loading = false;
  }
}
