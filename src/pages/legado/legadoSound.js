// LEGADO 2026 — efectos de sonido cinematográficos de la proyección.
// Audio REAL generado con ElevenLabs (text-to-sound), servido mismo-origen desde
// /public (CSP connect-src 'self' lo permite; se baja con fetch y se decodifica en
// el AudioContext para latencia baja y poder superponerse). Si un archivo falla en
// bajar/decodificar, cae con gracia al respaldo SINTETIZADO (Web Audio), así la
// experiencia nunca se queda muda. El AudioContext NACE del primer gesto del
// operador (política de autoplay; landmine #29). El operador silencia/activa con M.
// NO es música de fondo: son FX ligados a los momentos (revelación, formación de la
// cruz, regreso, composición). Multimedia maneja su propia musicalización y puede
// silenciar estos FX.

const SFX_FILES = {
  reveal: '/legado-sfx-reveal.mp3',     // una campana cálida con cola de brillo (revelar mensaje)
  formed: '/legado-sfx-formed.mp3',     // swell de coro/cuerdas (la cruz termina de formarse)
  returned: '/legado-sfx-returned.mp3', // soplo descendente suave (vuelven a la cruz)
  composed: '/legado-sfx-composed.mp3', // acorde mayor pleno de coro (composición final)
};

export class LegadoSound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._unlocked = false;
    this.buffers = {};   // nombre -> AudioBuffer (vacío hasta que bajan/decodifican)
    this._loading = false;
  }

  unlock() {
    if (this._unlocked) { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      // Lowpass alto: deja respirar el audio real pero recorta estridencias en un PA grande.
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 12000;
      this.master.connect(lp); lp.connect(this.ctx.destination);
      this._unlocked = true;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this._loadBuffers(); // best-effort, en segundo plano
    } catch { /* sin audio: la experiencia visual sigue intacta */ }
  }

  async _loadBuffers() {
    if (this._loading || !this.ctx) return;
    this._loading = true;
    await Promise.all(Object.entries(SFX_FILES).map(async ([name, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        // decodeAudioData con callback por compat con WebKit viejo.
        const buf = await new Promise((resolve, reject) => {
          try { this.ctx.decodeAudioData(arr, resolve, reject); } catch (e) { reject(e); }
        });
        if (buf) this.buffers[name] = buf;
      } catch { /* queda el respaldo sintetizado para este efecto */ }
    }));
  }

  // Reproduce el audio real si ya está cargado. Devuelve false si no hay buffer
  // (todavía no bajó o falló) para que el llamador use el respaldo sintetizado.
  _play(name, gain = 0.9) {
    if (!this.ctx || this.muted) return false;
    const buf = this.buffers[name];
    if (!buf) return false;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = gain;
      src.connect(g); g.connect(this.master);
      src.start();
      return true;
    } catch { return false; }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }
  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  // ── Eventos públicos: audio real primero, respaldo sintetizado si falta ──────
  // Apertura de la experiencia: swell cálido cuando la cruz se despliega al abrir.
  // Se dispara en el PRIMER gesto del operador (el audio recién ahí se desbloquea;
  // la formación inicial ocurre antes del gesto y por eso no sonaba — ver #2).
  opening() { if (!this._unlocked) return; if (!this._play('formed', 0.95)) this._synthFormed(); }
  reveal() { if (!this._unlocked) return; if (!this._play('reveal', 0.95)) this._synthReveal(); }
  formed() { if (!this._unlocked) return; if (!this._play('formed', 0.85)) this._synthFormed(); }
  returned() { if (!this._unlocked) return; if (!this._play('returned', 0.9)) this._synthReturned(); }
  composed() { if (!this._unlocked) return; if (!this._play('composed', 0.9)) this._synthComposed(); }

  // ── Respaldo sintetizado (Web Audio) — idéntico al original, por si el audio
  //    real no llega a cargar. Nunca deja la experiencia muda. ─────────────────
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

  _synthReveal() {
    this._tone({ freq: 659.25, type: 'sine', dur: 1.8, peak: 0.26, attack: 0.008 });
    this._tone({ freq: 987.77, type: 'sine', dur: 1.5, peak: 0.16, attack: 0.012, delay: 0.015 });
    this._tone({ freq: 1318.5, type: 'sine', dur: 1.1, peak: 0.09, attack: 0.02, delay: 0.03 });
    this._tone({ freq: 659.25, type: 'triangle', dur: 1.2, peak: 0.05, detune: 6 });
  }

  _synthFormed() {
    this._tone({ freq: 196.0, type: 'triangle', dur: 2.6, peak: 0.12, attack: 0.5 });
    this._tone({ freq: 293.66, type: 'sine', dur: 2.6, peak: 0.10, attack: 0.6, delay: 0.1 });
    this._tone({ freq: 392.0, type: 'sine', dur: 2.4, peak: 0.08, attack: 0.7, delay: 0.2 });
  }

  _synthReturned() {
    this._tone({ freq: 523.25, type: 'sine', dur: 0.7, peak: 0.12, attack: 0.01 });
    this._tone({ freq: 392.0, type: 'sine', dur: 0.9, peak: 0.08, attack: 0.02, delay: 0.06 });
  }

  _synthComposed() {
    [261.63, 329.63, 392.0, 523.25].forEach((f, i) =>
      this._tone({ freq: f, type: 'sine', dur: 3.2, peak: 0.14, attack: 0.4, delay: i * 0.12 }));
    this._tone({ freq: 130.81, type: 'triangle', dur: 3.4, peak: 0.12, attack: 0.5 });
  }

  destroy() {
    try { if (this.ctx) this.ctx.close(); } catch { /* noop */ }
    this.ctx = null; this.master = null; this._unlocked = false; this.buffers = {}; this._loading = false;
  }
}
