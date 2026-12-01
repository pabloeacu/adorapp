// LEGADO 2026 — motor de partículas (Canvas 2D). Cada expresión aprobada es una
// LUZ que vuela a su lugar dentro de una CRUZ. Soporta: formación cinematográfica,
// selección + revelación de una luz, regreso a la cruz, alta/baja dinámica,
// composición final y pantalla negra. 60fps en Full HD con cientos/miles de luces
// gracias a sprites de brillo pre-renderizados + composición aditiva (lighter).
// Escalado de calidad adaptativo: SOLO reduce partículas decorativas y el DPR;
// NUNCA reduce las luces de expresiones reales (§39).
//
// Es una clase pura (sin React): Math.random()/performance.now() acá son correctos.

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGlowSprite(inner, outer, size = 64) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, outer.replace('ALPHA', '0.55'));
  grad.addColorStop(1, outer.replace('ALPHA', '0'));
  g.fillStyle = grad;
  g.beginPath(); g.arc(r, r, r, 0, Math.PI * 2); g.fill();
  // Núcleo nítido
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.beginPath(); g.arc(r, r, r * 0.16, 0, Math.PI * 2); g.fill();
  return c;
}

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

export class LegadoEngine {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.onReveal = opts.onReveal || (() => {});
    this.onReturn = opts.onReturn || (() => {});
    this.onStats = opts.onStats || (() => {});
    this.sound = opts.sound || null;

    this.particles = [];          // orden = orden de expresiones aprobadas
    this.byId = new Map();
    this.ambient = [];
    this.slots = [];
    this.w = 0; this.h = 0; this.dpr = 1;
    this.maxDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.tier = 2;                // 2=alto, 1=medio, 0=bajo (solo afecta decorativo+dpr)
    this.ema = 16.7;
    this.revealIndex = -1;        // posición en this.particles (derivada de revealId)
    this.revealId = null;         // ID de la expresión revelada (la fuente de verdad)
    this.selectedId = null;       // selección LÓGICA (revelada o en transición); sigue el recorrido
    this._navT = 0;               // timer del recorrido estrella→estrella (cierra → abre)
    this.black = false;
    this.compose = false;
    this.sprites = null;
    this._raf = 0;
    this._last = 0;
    this._pendingFormed = false;
    this._running = false;

    // Cielo sutil: estrellas fugaces ocasionales (movimiento cada tantos segundos).
    this.shooting = [];
    this.reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    this._nextShoot = performance.now() + 2500 + Math.random() * 3000;

    this.sprites = {
      gold: makeGlowSprite('rgba(255,236,175,1)', 'rgba(255,196,90,ALPHA)'),
      orange: makeGlowSprite('rgba(255,210,150,1)', 'rgba(255,138,30,ALPHA)'),
      red: makeGlowSprite('rgba(255,180,160,1)', 'rgba(255,70,80,ALPHA)'),
      featured: makeGlowSprite('rgba(255,252,240,1)', 'rgba(255,214,120,ALPHA)'),
    };
  }

  start() {
    if (this._running) return;
    this._running = true;
    this.resize();
    this._last = performance.now();
    const loop = (ts) => {
      if (!this._running) return;
      const dt = Math.min(48, ts - this._last); this._last = ts;
      this.ema = this.ema * 0.92 + dt * 0.08;
      this._adapt();
      this._update(dt / 16.7);
      this._render();
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  destroy() {
    this._running = false;
    cancelAnimationFrame(this._raf);
    clearTimeout(this._navT);
  }

  _adapt() {
    // Si el frame se alarga sostenidamente, bajamos calidad DECORATIVA (no las luces).
    if (this.ema > 23 && this.tier > 0) { this.tier -= 1; this._applyTier(); }
    else if (this.ema < 14 && this.tier < 2) { this.tier += 1; this._applyTier(); }
  }
  _applyTier() {
    const target = this.tier === 2 ? 1.0 : this.tier === 1 ? 0.6 : 0.3;
    const want = Math.round(this._ambientBase * target);
    if (want < this.ambient.length) this.ambient.length = want;
    else while (this.ambient.length < want) this.ambient.push(this._mkAmbient());
    const wantDpr = this.tier === 2 ? this.maxDpr : this.tier === 1 ? Math.min(this.maxDpr, 1.5) : 1;
    if (Math.abs(wantDpr - this.dpr) > 0.01) { this.dpr = wantDpr; this._applyCanvasSize(); }
  }

  resize() {
    this.dpr = this.tier === 2 ? this.maxDpr : this.tier === 1 ? Math.min(this.maxDpr, 1.5) : 1;
    this._applyCanvasSize();
    this._buildSlots();
    this._ambientBase = Math.min(44, Math.round((this.w * this.h) / 42000));
    this.ambient = Array.from({ length: Math.round(this._ambientBase * (this.tier === 2 ? 1 : this.tier === 1 ? 0.6 : 0.3)) }, () => this._mkAmbient());
    // Re-apuntar luces existentes a sus slots nuevos.
    this.particles.forEach((p, i) => { const s = this._slot(i); p.tx = s.x; p.ty = s.y; });
  }
  _applyCanvasSize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.w = w; this.h = h;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  _mkAmbient() {
    return { x: Math.random() * this.w, y: Math.random() * this.h, r: 0.5 + Math.random() * 1.4, s: 0.05 + Math.random() * 0.25, a: 0.08 + Math.random() * 0.22, t: Math.random() * 6.28 };
  }

  // Estrella fugaz: nace fuera de un borde lateral y cruza en diagonal con cola.
  _spawnShoot() {
    const fromLeft = Math.random() < 0.5;
    const x = fromLeft ? -30 : this.w + 30;
    const y = Math.random() * this.h * 0.55;
    const speed = 5 + Math.random() * 4;
    this.shooting.push({
      x, y, vx: (fromLeft ? 1 : -1) * speed, vy: speed * (0.22 + Math.random() * 0.3),
      life: 1, len: 70 + Math.random() * 90,
    });
  }

  // ── Cruz: generamos slots (posiciones objetivo) que llenan una cruz latina. El
  //    orden está barajado de forma determinista → cualquier prefijo cubre la cruz.
  _buildSlots() {
    const S = Math.min(this.w, this.h);
    const crossH = S * 0.86;            // cruz latina alta
    const beamW = crossH * 0.085;       // haz FINO → línea vertical clara
    const crossW = crossH * 0.52;       // travesaño
    const cx = this.w / 2;
    const cy = this.h * 0.52;
    const barCy = cy - crossH * 0.20;   // travesaño en el tercio superior
    const vx0 = cx - beamW / 2, vx1 = cx + beamW / 2;
    const vy0 = cy - crossH / 2, vy1 = cy + crossH / 2;
    const hx0 = cx - crossW / 2, hx1 = cx + crossW / 2;
    const hy0 = barCy - beamW / 2, hy1 = barCy + beamW / 2;
    const inMask = (x, y) => ((x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1) || (x >= hx0 && x <= hx1 && y >= hy0 && y <= hy1));
    const d = Math.max(5, S / 120);
    const rng = mulberry32(0x6c656761); // seed estable ("lega")
    const pts = [];
    for (let y = vy0; y <= vy1; y += d) {
      for (let x = hx0; x <= hx1; x += d) {
        const jx = x + (rng() - 0.5) * d * 0.4;
        const jy = y + (rng() - 0.5) * d * 0.4;
        if (inMask(jx, jy)) pts.push({ x: jx, y: jy });
      }
    }
    // Shuffle determinista (Fisher-Yates con el mismo rng).
    for (let i = pts.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = pts[i]; pts[i] = pts[j]; pts[j] = t; }
    this.slots = pts;
    this._crossBox = { cx, cy, crossH };
  }
  _slot(i) {
    if (this.slots.length === 0) return { x: this.w / 2, y: this.h / 2 };
    if (i < this.slots.length) return this.slots[i];
    // Más expresiones que slots: punto extra determinista dentro de la caja.
    const rng = mulberry32(i * 2654435761);
    const b = this._crossBox || { cx: this.w / 2, cy: this.h / 2, crossH: this.h * 0.6 };
    return { x: b.cx + (rng() - 0.5) * b.crossH * 0.5, y: b.cy + (rng() - 0.5) * b.crossH };
  }

  // ── Reconciliar expresiones (alta/baja dinámica sin reshuffle visible).
  setExpressions(list) {
    const seen = new Set();
    const now = performance.now();
    let added = 0;
    const next = [];
    list.forEach((expr, i) => {
      seen.add(expr.id);
      let p = this.byId.get(expr.id);
      const slot = this._slot(i);
      if (!p) {
        // Nace fuera de pantalla, en una dirección aleatoria, y vuela a su slot.
        const ang = Math.random() * Math.PI * 2;
        const far = Math.max(this.w, this.h) * (0.7 + Math.random() * 0.5);
        p = {
          id: expr.id, expr,
          x: this.w / 2 + Math.cos(ang) * far, y: this.h / 2 + Math.sin(ang) * far,
          tx: slot.x, ty: slot.y,
          baseSize: (expr.featured ? 15 + Math.random() * 8 : 6.5 + Math.random() * 6),
          size: 1, drawSize: 1,
          color: expr.featured ? 'featured' : (i % 7 === 0 ? 'red' : i % 3 === 0 ? 'orange' : 'gold'),
          tw: Math.random() * 6.28, twSpeed: 0.03 + Math.random() * 0.05,
          wob: Math.random() * 6.28,
          start: now + Math.min(added * 7, 900),
          featured: !!expr.featured, out: false, outA: 1,
        };
        this.byId.set(expr.id, p);
        added += 1;
        this._pendingFormed = true;
      } else {
        p.expr = expr; p.featured = !!expr.featured; p.tx = slot.x; p.ty = slot.y;
        if (expr.featured) { p.color = 'featured'; if (p.baseSize < 14) p.baseSize = 15 + Math.random() * 8; }
      }
      next.push(p);
    });
    // Los que ya no están → salen volando y se descartan.
    this.particles.forEach((p) => { if (!seen.has(p.id)) { p.out = true; } });
    // Mantener en byId también los salientes hasta que se desvanezcan.
    this.particles = next.concat(this.particles.filter((p) => p.out && !seen.has(p.id)));
    // La selección revelada se sigue por ID, no por posición: el array se reordena en
    // cada poll (feed ORDER BY created_at + altas/bajas de moderación), así que un
    // índice crudo apuntaría a OTRA luz (misattribution) o a una saliente. Si la
    // revelada fue des-aprobada/quitada, cerramos la revelación limpio (sin texto colgado).
    if (this.revealId != null) {
      const ri = this.particles.findIndex((p) => !p.out && p.id === this.revealId);
      if (ri < 0) { this.revealId = null; this.revealIndex = -1; this.onReturn(); }
      else this.revealIndex = ri;
    }
    // Si la selección lógica (en transición) se quitó del feed, la soltamos limpio.
    if (this.selectedId != null && !this.particles.some((p) => !p.out && p.id === this.selectedId)) {
      this.selectedId = null; clearTimeout(this._navT);
    }
    this._emitStats();
  }

  _update(k) {
    const now = performance.now();
    let homeCount = 0; let liveCount = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (p.out) {
        p.outA -= 0.04 * k;
        p.y -= 1.5 * k; p.x += (p._od || (p._od = (Math.random() - 0.5) * 3)) * k;
        if (p.outA <= 0) { this.byId.delete(p.id); this.particles.splice(i, 1); }
        continue;
      }
      liveCount += 1;
      if (now < p.start) continue;
      const revealed = (i === this.revealIndex);
      // Objetivo efectivo: la luz revelada va al "atril" (arriba-centro) y crece.
      let txx = p.tx, tyy = p.ty, wantSize = p.baseSize;
      if (revealed) { txx = this.w / 2; tyy = this.h * 0.26; wantSize = Math.min(this.w, this.h) * 0.055; }
      const e = revealed ? 0.12 : 0.08;
      p.x += (txx - p.x) * e * k;
      p.y += (tyy - p.y) * e * k;
      p.size += (wantSize - p.size) * 0.12 * k;
      p.tw += p.twSpeed * k; p.wob += 0.02 * k;
      const near = Math.abs(p.x - txx) < 2 && Math.abs(p.y - tyy) < 2;
      if (near && !revealed) homeCount += 1;
      p._homeJx = near ? Math.sin(p.wob) * 1.2 : 0;
      p._homeJy = near ? Math.cos(p.wob * 0.8) * 1.2 : 0;
    }
    // ¿Terminó una formación? → sonido + stat.
    if (this._pendingFormed && liveCount > 0 && homeCount >= Math.max(1, Math.floor(liveCount * 0.9))) {
      this._pendingFormed = false;
      if (this.sound) this.sound.formed();
    }
    // Decorativo
    for (const a of this.ambient) {
      a.y -= a.s * k; a.t += 0.01 * k; a.x += Math.sin(a.t) * 0.2 * k;
      if (a.y < -4) { a.y = this.h + 4; a.x = Math.random() * this.w; }
    }
    // Estrellas fugaces ocasionales (cada 4–10 s; se saltean con reduced-motion o en negro).
    if (!this.reduceMotion && !this.black) {
      if (now > this._nextShoot) { this._spawnShoot(); this._nextShoot = now + 4000 + Math.random() * 6000; }
      for (let i = this.shooting.length - 1; i >= 0; i--) {
        const s = this.shooting[i];
        s.x += s.vx * k; s.y += s.vy * k; s.life -= 0.010 * k;
        if (s.life <= 0 || s.x < -140 || s.x > this.w + 140 || s.y > this.h + 140) this.shooting.splice(i, 1);
      }
    }
  }

  _render() {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.w, this.h);
    if (this.black) return;

    ctx.globalCompositeOperation = 'lighter';

    // Decorativo (muy tenue; no debe enturbiar la silueta de la cruz)
    for (const a of this.ambient) {
      ctx.globalAlpha = a.a * 0.4;
      const s = a.r * 5;
      ctx.drawImage(this.sprites.gold, a.x - s / 2, a.y - s / 2, s, s);
    }

    // Estrellas fugaces: línea con cola en degradé + cabeza brillante (aditivo).
    for (const sh of this.shooting) {
      const sp = Math.hypot(sh.vx, sh.vy) || 1;
      const tx = sh.x - (sh.vx / sp) * sh.len;
      const ty = sh.y - (sh.vy / sp) * sh.len;
      const a = 0.5 * Math.min(1, sh.life * 1.6);
      const grad = ctx.createLinearGradient(sh.x, sh.y, tx, ty);
      grad.addColorStop(0, `rgba(255,240,210,${a})`);
      grad.addColorStop(1, 'rgba(255,200,120,0)');
      ctx.globalAlpha = 1;
      ctx.strokeStyle = grad; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.globalAlpha = a;
      ctx.drawImage(this.sprites.gold, sh.x - 7, sh.y - 7, 14, 14);
    }

    // Halo ADAPTATIVO a la densidad: muchas luces → halo más chico → la cruz se
    // mantiene nítida y no se empasta en un óvalo de luz.
    const n = this.particles.length;
    const glowMul = n <= 60 ? 2.6 : n <= 150 ? 2.2 : n <= 400 ? 1.85 : 1.65;

    const revealActive = this.revealIndex >= 0 && !!this.particles[this.revealIndex] && !this.particles[this.revealIndex].out;
    const composeT = this.compose ? (0.6 + 0.4 * Math.sin(performance.now() / 420)) : 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (performance.now() < p.start && !p.out) continue;
      const revealed = (i === this.revealIndex);
      let alpha = p.out ? p.outA : (0.72 + 0.28 * Math.sin(p.tw));
      if (revealActive && !revealed) alpha *= 0.14;      // atenuar el resto
      if (this.compose) alpha = Math.max(alpha, composeT);
      const sprite = this.compose ? this.sprites.gold : this.sprites[p.color];
      const s = (p.size || p.baseSize) * (revealed ? 1 : (this.compose ? 1.2 : 1));
      const drawS = s * (revealed ? 3.0 : glowMul);       // halo adaptativo → cruz nítida
      const x = p.x + (p._homeJx || 0);
      const y = p.y + (p._homeJy || 0);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.drawImage(sprite, x - drawS / 2, y - drawS / 2, drawS, drawS);
      // Núcleo extra para la luz revelada
      if (revealed) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(this.sprites.featured, x - s * 1.1, y - s * 1.1, s * 2.2, s * 2.2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ── Comandos ───────────────────────────────────────────────────────────────
  _approvedCount() { return this.particles.filter((p) => !p.out).length; }
  _emitStats() {
    const live = this.particles.filter((p) => !p.out);
    this.onStats({
      total: live.length,
      featured: live.filter((p) => p.featured).length,
      revealed: this.revealIndex >= 0 && this.particles[this.revealIndex] ? this.particles[this.revealIndex].expr : null,
      black: this.black, compose: this.compose,
    });
  }
  _setReveal(idx) {
    const live = this.particles.filter((p) => !p.out);
    if (live.length === 0) return;
    const p = this.particles[idx];
    if (!p || p.out) return;
    this.compose = false;
    this.revealIndex = idx;
    this.revealId = p.id;
    this.selectedId = p.id;
    if (this.sound) this.sound.reveal();
    this.onReveal(p.expr);
    this._emitStats();
  }

  // ── Recorrido COMPLETO estrella→estrella ─────────────────────────────────────
  // Las flechas / azar / click no son un salto instantáneo de mensaje: si hay una
  // estrella abierta, primero la CERRAMOS (su luz vuelve a su punto en la cruz y el
  // mensaje se achica/desvanece) y recién ~550 ms después ABRIMOS la siguiente desde
  // su puntito (crece + sonido de revelación + mensaje). La selección lógica se sigue
  // por selectedId para que el reorder del feed no corte el recorrido.
  _liveIdx() { return this.particles.map((p, i) => (p.out ? -1 : i)).filter((i) => i >= 0); }
  _selectedIdx() { return this.selectedId != null ? this.particles.findIndex((p) => !p.out && p.id === this.selectedId) : -1; }
  _openById(id) {
    const idx = this.particles.findIndex((p) => !p.out && p.id === id);
    if (idx >= 0) this._setReveal(idx);
  }
  _transitionTo(id) {
    if (id == null) return;
    clearTimeout(this._navT);
    const hadReveal = this.revealIndex >= 0 || this.revealId != null;
    this.selectedId = id;
    if (hadReveal) {
      // Cierre visual de la actual (se achica + oculta el mensaje). Sin sonido de cierre
      // para no saturar; la apertura siguiente trae el sonido de revelación.
      this.revealIndex = -1; this.revealId = null;
      this.onReturn();
      this._emitStats();
      this._navT = setTimeout(() => { if (this.selectedId === id) this._openById(id); }, 550);
    } else {
      this._openById(id);
    }
  }
  revealRandom() {
    const live = this._liveIdx();
    if (live.length === 0) return;
    const curIdx = this._selectedIdx();
    let pick = live[Math.floor(Math.random() * live.length)];
    if (live.length > 1 && pick === curIdx) pick = live[(live.indexOf(pick) + 1) % live.length];
    this._transitionTo(this.particles[pick].id);
  }
  revealStep(dir) {
    const live = this._liveIdx();
    if (live.length === 0) return;
    const cur = live.indexOf(this._selectedIdx());
    const nextPos = cur < 0 ? (dir > 0 ? 0 : live.length - 1) : (cur + dir + live.length) % live.length;
    this._transitionTo(this.particles[live[nextPos]].id);
  }
  revealFeatured() {
    const feat = this.particles.map((p, i) => ((!p.out && p.featured) ? i : -1)).filter((i) => i >= 0);
    if (feat.length === 0) { this.revealRandom(); return; }
    const cur = feat.indexOf(this._selectedIdx());
    this._transitionTo(this.particles[feat[(cur + 1 + feat.length) % feat.length]].id);
  }
  pickAt(cssX, cssY) {
    let best = -1; let bestD = 1e9;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i]; if (p.out || performance.now() < p.start) continue;
      const dx = p.x - cssX, dy = p.y - cssY; const dd = dx * dx + dy * dy;
      const rad = Math.max(26, p.size * 2.4);
      if (dd < rad * rad && dd < bestD) { bestD = dd; best = i; }
    }
    if (best >= 0) this._transitionTo(this.particles[best].id);
    return best >= 0;
  }
  returnToCross() {
    clearTimeout(this._navT);
    this.selectedId = null;
    if (this.revealIndex < 0 && this.revealId == null) return;
    this.revealIndex = -1;
    this.revealId = null;
    if (this.sound) this.sound.returned();
    this.onReturn();
    this._emitStats();
  }
  toggleBlackout() { clearTimeout(this._navT); this.black = !this.black; if (this.black) { this.revealIndex = -1; this.revealId = null; this.selectedId = null; this.onReturn(); } this._emitStats(); return this.black; }
  toggleCompose() {
    clearTimeout(this._navT);
    this.compose = !this.compose;
    if (this.compose) { this.revealIndex = -1; this.revealId = null; this.selectedId = null; this.onReturn(); this.black = false; if (this.sound) this.sound.composed(); }
    this._emitStats();
    return this.compose;
  }
  reform() {
    clearTimeout(this._navT);
    this.revealIndex = -1; this.revealId = null; this.selectedId = null; this.onReturn(); this.compose = false; this.black = false;
    const now = performance.now();
    let n = 0;
    this.particles.forEach((p) => {
      if (p.out) return;
      const ang = Math.random() * Math.PI * 2;
      const far = Math.max(this.w, this.h) * (0.7 + Math.random() * 0.5);
      p.x = this.w / 2 + Math.cos(ang) * far; p.y = this.h / 2 + Math.sin(ang) * far;
      p.size = 1; p.start = now + Math.min(n * 7, 900); n += 1;
    });
    this._pendingFormed = true;
    this._emitStats();
  }
}
