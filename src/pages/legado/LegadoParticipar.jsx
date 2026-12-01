import React, { useEffect, useRef, useState, useCallback } from 'react';
import './legado.css';
import { legadoPublicState, legadoSubmit, legadoFingerprint } from './legadoClient';

const MAX_MSG = 90;
const MAX_SIG = 24;

// Logo oficial de LEGADO 2026 (imagen provista). A nivel de módulo para no
// crear un componente nuevo en cada render (regla react-hooks).
function Wordmark() {
  return (
    <img
      className="lg-logo"
      src="/legado-logo-horizontal.png"
      alt="LEGADO 2026 · Avivamiento Jóvenes CAF"
      draggable="false"
    />
  );
}

// Fondo ambiental sutil: chispas doradas que flotan lento (atan la página con la
// proyección). Liviano (pocas partículas) y respeta prefers-reduced-motion.
function useAmbient(canvasRef) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    let w = 0; let h = 0; let dpr = 1;
    let parts = [];
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(46, Math.round((w * h) / 26000));
      parts = Array.from({ length: n }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        r: 0.6 + Math.random() * 1.9, s: 0.1 + Math.random() * 0.35,
        a: 0.15 + Math.random() * 0.5, t: Math.random() * Math.PI * 2,
      }));
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.y -= p.s; p.t += 0.01; p.x += Math.sin(p.t) * 0.2;
        if (p.y < -4) { p.y = h + 4; p.x = Math.random() * w; }
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
        g.addColorStop(0, `rgba(255,190,90,${p.a})`);
        g.addColorStop(1, 'rgba(255,138,30,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2); ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    resize();
    if (reduce) { draw(); cancelAnimationFrame(raf); } else { draw(); }
    window.addEventListener('resize', resize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [canvasRef]);
}

export function LegadoParticipar() {
  const [phase, setPhase] = useState(null); // null=cargando
  const [title, setTitle] = useState('LEGADO 2026');
  const [message, setMessage] = useState('');
  const [signature, setSignature] = useState('');
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const ambientRef = useRef(null);
  useAmbient(ambientRef);

  const refresh = useCallback(async () => {
    const st = await legadoPublicState();
    setPhase(st.phase || 'disabled');
    if (st.title) setTitle(st.title);
  }, []);

  useEffect(() => {
    document.title = 'LEGADO 2026';
    refresh();
    // Re-chequeo suave de la fase cada 30 s (si el pastor abre/cierra la recepción
    // mientras alguien tiene la página abierta, se actualiza sola).
    const iv = setInterval(refresh, 30000);
    return () => clearInterval(iv);
  }, [refresh]);

  const trimmed = message.trim();
  const canSend = phase === 'open' && consent && trimmed.length >= 2 && trimmed.length <= MAX_MSG && !sending;

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!canSend) return;
    setSending(true); setError('');
    const res = await legadoSubmit({ message: trimmed, signature: signature.trim(), fp: legadoFingerprint() });
    setSending(false);
    if (res.ok) { setDone(true); setMessage(''); setSignature(''); setConsent(false); }
    else setError(res.error || 'No se pudo enviar.');
  };

  return (
    <div className="lg-root">
      <canvas ref={ambientRef} className="lg-ambient" aria-hidden="true" />
      <div className="lg-participar">
        <div className="lg-stage">
          {phase === null && (
            <div className="lg-screen"><Wordmark /><p style={{ marginTop: 18 }}>Cargando…</p></div>
          )}

          {phase === 'disabled' && (
            <div className="lg-screen">
              <Wordmark />
              <p style={{ marginTop: 20 }}>La experiencia todavía no está disponible. Volvé en un ratito 🙌</p>
            </div>
          )}

          {phase === 'finished' && (
            <div className="lg-screen">
              <Wordmark />
              <div className="lg-screen-emoji">✨</div>
              <h2 className="lg-grad-text">¡Gracias!</h2>
              <p>LEGADO 2026 ya terminó. Gracias por ser parte de esta historia. El legado sigue en vos.</p>
            </div>
          )}

          {phase === 'closed' && !done && (
            <div className="lg-screen">
              <Wordmark />
              <div className="lg-screen-emoji">🙏</div>
              <h2 className="lg-grad-text">Recepción cerrada</h2>
              <p>Por ahora no estamos recibiendo más mensajes. ¡Gracias por querer dejar tu legado!</p>
            </div>
          )}

          {phase === 'open' && done && (
            <div className="lg-screen">
              <div className="lg-success-glow">✓</div>
              <h2 className="lg-grad-text">¡Tu legado fue recibido!</h2>
              <p>En un momento va a brillar como una luz en la cruz del escenario. Gracias por dejar tu huella 🔥</p>
              <button type="button" className="lg-link-btn" onClick={() => setDone(false)}>Dejar otro mensaje</button>
            </div>
          )}

          {phase === 'open' && !done && (
            <>
              <Wordmark />
              <p className="lg-prompt">¿Qué <b>legado</b> querés dejar en el próximo año?</p>
              <form className="lg-form" onSubmit={onSubmit}>
                <div className="lg-field">
                  <textarea
                    className="lg-textarea"
                    placeholder="Escribí tu legado en pocas palabras…"
                    maxLength={MAX_MSG}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    autoFocus
                  />
                  <span className={`lg-counter${message.length >= MAX_MSG ? ' lg-over' : ''}`}>{message.length}/{MAX_MSG}</span>
                </div>
                <div className="lg-field">
                  <input
                    className="lg-input"
                    placeholder="Tu nombre (opcional)"
                    maxLength={MAX_SIG}
                    value={signature}
                    onChange={(e) => setSignature(e.target.value)}
                  />
                  <span className="lg-counter">{signature.length}/{MAX_SIG}</span>
                </div>
                <label className="lg-consent">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                  <span>Doy mi permiso para proyectar mi mensaje en pantalla gigante en el congreso</span>
                </label>
                {error && <div style={{ color: '#ff8a8a', fontSize: 14, textAlign: 'center' }}>{error}</div>}
                <button type="submit" className="lg-btn" disabled={!canSend}>
                  {sending ? 'Enviando…' : 'Dejar mi legado'}
                </button>
              </form>
              <div className="lg-foot">Tu mensaje pasa por una revisión antes de proyectarse.<br />No pidas ni compartas datos personales.</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
