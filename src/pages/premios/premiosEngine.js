// PREMIOS #AdoraMultinido — motor de Canvas de la proyección: fondo AMBIENTE
// (brasas doradas flotando + destellos sutiles) y BURST de confeti para el reveal
// del ganador. Autocontenido (no toca index.css ni nada global → removible con la
// isla). Composición aditiva + sprites pre-renderizados (barato a 60 fps). Respeta
// prefers-reduced-motion (apaga el ambiente; el confeti igual celebra, breve).

function makeGlowSprite(color, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, color);
  g.addColorStop(0.4, color.replace('rgb', 'rgba').replace(')', ',0.5)'));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  return c;
}

const CONFETTI_COLORS = ['#ffd24a', '#ff8a1e', '#ff2e3f', '#4ad8ff', '#c98bff', '#ffffff'];

export class PremiosEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = 0; this.h = 0;
    this.embers = [];
    this.confetti = [];
    this.raf = 0;
    this.last = 0;
    this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.sprite = makeGlowSprite('rgb(255,190,90)', 64);
  }

  resize() {
    if (!this.canvas) return;
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._seedEmbers();
  }

  _seedEmbers() {
    if (this.reduced) { this.embers = []; return; }
    const n = Math.round(Math.min(70, (this.w * this.h) / 26000));
    this.embers = Array.from({ length: n }, () => ({
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      r: 6 + Math.random() * 16,
      vy: -(4 + Math.random() * 12),
      vx: (Math.random() - 0.5) * 6,
      a: 0.08 + Math.random() * 0.22,
      tw: Math.random() * Math.PI * 2,
    }));
  }

  celebrate(colors) {
    // Burst de confeti desde el centro-arriba (donde aparece el ganador).
    const palette = (colors && colors.length) ? colors : CONFETTI_COLORS;
    const cx = this.w / 2; const cy = this.h * 0.42;
    const n = this.reduced ? 60 : 160;
    for (let i = 0; i < n; i++) {
      const ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
      const sp = 180 + Math.random() * 420;
      this.confetti.push({
        x: cx + (Math.random() - 0.5) * 120,
        y: cy + (Math.random() - 0.5) * 60,
        vx: Math.cos(ang) * sp * (0.5 + Math.random()),
        vy: Math.sin(ang) * sp * (0.5 + Math.random()) - 120,
        g: 520 + Math.random() * 260,
        s: 6 + Math.random() * 8,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        color: palette[Math.floor(Math.random() * palette.length)],
        life: 2.6 + Math.random() * 1.4,
        t: 0,
      });
    }
  }

  start() {
    if (!this.ctx) return;
    this.resize();
    const loop = (ts) => {
      const dt = Math.min(0.05, this.last ? (ts - this.last) / 1000 : 0.016);
      this.last = ts;
      this._frame(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  _frame(dt) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);

    // Ambiente (brasas) — aditivo.
    if (!this.reduced && this.embers.length) {
      ctx.globalCompositeOperation = 'lighter';
      for (const e of this.embers) {
        e.y += e.vy * dt; e.x += e.vx * dt; e.tw += dt * 2;
        if (e.y < -30) { e.y = this.h + 20; e.x = Math.random() * this.w; }
        const a = e.a * (0.6 + 0.4 * Math.sin(e.tw));
        ctx.globalAlpha = a;
        const d = e.r * 2;
        ctx.drawImage(this.sprite, e.x - e.r, e.y - e.r, d, d);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    // Confeti.
    if (this.confetti.length) {
      for (let i = this.confetti.length - 1; i >= 0; i--) {
        const p = this.confetti[i];
        p.t += dt;
        p.vy += p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        const k = Math.max(0, 1 - p.t / p.life);
        if (k <= 0 || p.y > this.h + 40) { this.confetti.splice(i, 1); continue; }
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = k;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0; this.embers = []; this.confetti = [];
  }
}
