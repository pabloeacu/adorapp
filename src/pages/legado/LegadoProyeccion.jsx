import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import './legado.css';
import { legadoProjectionFeed } from './legadoClient';
import { LegadoEngine } from './legadoEngine';
import { LegadoSound } from './legadoSound';
import { generateRehearsalExpressions, REHEARSAL_SIZES } from './legadoRehearsal';

const POLL_MS = 2500;

// Tamaño del mensaje revelado según su longitud (los cortos impactan grande; los
// largos se achican y envuelven, sin desbordar nunca el ancho de la pantalla).
function revealFontSize(msg) {
  const n = (msg || '').length;
  if (n <= 20) return 'clamp(36px, 6.4vw, 80px)';
  if (n <= 40) return 'clamp(30px, 5vw, 60px)';
  if (n <= 64) return 'clamp(26px, 3.9vw, 48px)';
  return 'clamp(22px, 3.1vw, 38px)';
}

export function LegadoProyeccion() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const rehearsalN = params.get('ensayo') ? Math.max(1, parseInt(params.get('ensayo'), 10) || 0) : 0;
  const isRehearsal = rehearsalN > 0;

  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const soundRef = useRef(null);
  const rehearsalListRef = useRef([]);
  const wakeRef = useRef(null);

  const [status, setStatus] = useState('loading'); // loading | ok | badslug
  const [reveal, setReveal] = useState({ on: false, message: '', signature: '' });
  const [stats, setStats] = useState({ total: 0, featured: 0, revealed: null, black: false, compose: false });
  const [clean, setClean] = useState(false);
  const [help, setHelp] = useState(true);
  const [muted, setMuted] = useState(false);

  // ── Motor + sonido ─────────────────────────────────────────────────────────
  useEffect(() => {
    document.title = isRehearsal ? 'LEGADO · Ensayo' : 'LEGADO · Proyección';
    const sound = new LegadoSound();
    soundRef.current = sound;
    const engine = new LegadoEngine(canvasRef.current, {
      sound,
      onReveal: (expr) => setReveal({ on: true, message: expr.message || '', signature: expr.signature || '' }),
      onReturn: () => setReveal((r) => ({ ...r, on: false })),
      onStats: (s) => setStats(s),
    });
    engineRef.current = engine;
    if (import.meta.env && import.meta.env.DEV) window.__lgEngine = engine;
    engine.start();

    if (isRehearsal) {
      const list = generateRehearsalExpressions(rehearsalN);
      rehearsalListRef.current = list;
      engine.setExpressions(list);
      setStatus('ok');
    }

    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      engine.destroy();
      sound.destroy();
    };
  }, [isRehearsal, rehearsalN]);

  // ── Sondeo del feed real (aprobadas-solo, a prueba de fugas) ────────────────
  useEffect(() => {
    if (isRehearsal) return undefined;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const res = await legadoProjectionFeed(slug);
        if (!alive) return;
        if (res && res.transient) {        // error transitorio (red): mantener último estado y reintentar
          timer = window.setTimeout(tick, POLL_MS);
          return;
        }
        if (!res || res.ok === false) {    // slug REALMENTE inválido: no reintentar
          setStatus('badslug');
          return;
        }
        setStatus('ok');
        if (engineRef.current) engineRef.current.setExpressions(res.expressions || []);
      } catch { /* red inestable: nunca romper la proyección */ }
      if (alive) timer = window.setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [slug, isRehearsal]);

  // ── Wake lock (mantener la pantalla despierta durante el servicio) ──────────
  useEffect(() => {
    let released = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === 'visible' && navigator.wakeLock && !released) {
          const sentinel = await navigator.wakeLock.request('screen');
          // Si el componente se desmontó mientras el request estaba en vuelo, soltamos
          // el lock recién obtenido en vez de dejarlo colgado (sin referencia).
          if (released) { try { await sentinel.release(); } catch { /* noop */ } return; }
          wakeRef.current = sentinel;
        }
      } catch { /* best-effort */ }
    };
    acquire();
    const onVis = () => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      released = true; document.removeEventListener('visibilitychange', onVis);
      try { if (wakeRef.current) { wakeRef.current.release(); wakeRef.current = null; } } catch { /* noop */ }
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    } catch { /* noop */ }
  }, []);

  const loadRehearsal = useCallback((n) => {
    const list = generateRehearsalExpressions(n);
    rehearsalListRef.current = list;
    engineRef.current?.reform();
    engineRef.current?.setExpressions(list);
  }, []);

  // ── Teclado del operador ────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => {
      soundRef.current?.unlock();
      const eng = engineRef.current;
      if (!eng) return;
      const k = e.key;
      // Ensayo: 1..7 tamaños, A agregar, D quitar.
      if (isRehearsal && k >= '1' && k <= '7') {
        e.preventDefault(); loadRehearsal(REHEARSAL_SIZES[parseInt(k, 10) - 1]); return;
      }
      switch (k) {
        case ' ': e.preventDefault(); eng.revealRandom(); break;
        case 'ArrowRight': e.preventDefault(); eng.revealStep(1); break;
        case 'ArrowLeft': e.preventDefault(); eng.revealStep(-1); break;
        case 'f': case 'F': eng.revealFeatured(); break;
        case 'Escape': case 'Backspace': e.preventDefault(); eng.returnToCross(); break;
        case 'b': case 'B': eng.toggleBlackout(); break;
        case 'k': case 'K': eng.toggleCompose(); break;
        case 'c': case 'C': setClean((v) => !v); break;
        case 'h': case 'H': setHelp((v) => !v); break;
        case 'm': case 'M': setMuted(soundRef.current?.toggleMute() ?? false); break;
        case '0': eng.reform(); break;
        case 'Enter': toggleFullscreen(); break;
        case 'a': case 'A':
          if (isRehearsal) {
            const extra = generateRehearsalExpressions(1)[0];
            extra.id = 'ensayo-add-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
            rehearsalListRef.current = rehearsalListRef.current.concat(extra);
            eng.setExpressions(rehearsalListRef.current);
          }
          break;
        case 'd': case 'D':
          if (isRehearsal && rehearsalListRef.current.length > 0) {
            const arr = rehearsalListRef.current.slice();
            arr.splice(Math.floor(Math.random() * arr.length), 1);
            rehearsalListRef.current = arr;
            eng.setExpressions(arr);
          }
          break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isRehearsal, loadRehearsal, toggleFullscreen]);

  const onCanvasClick = (e) => {
    soundRef.current?.unlock();
    const rect = canvasRef.current.getBoundingClientRect();
    engineRef.current?.pickAt(e.clientX - rect.left, e.clientY - rect.top);
  };

  return (
    <div className={`lg-root lg-proy${clean ? ' lg-hide-cursor' : ''}`}>
      <canvas ref={canvasRef} onClick={onCanvasClick} onDoubleClick={toggleFullscreen} />

      {isRehearsal && <div className="lg-badge-rehearsal">● Modo ensayo · {stats.total} luces</div>}

      {/* Revelación cinematográfica del mensaje seleccionado. El tamaño se ajusta
          por longitud para que ningún mensaje (hasta 90 caracteres) se desborde. */}
      <div className={`lg-reveal${reveal.on ? ' lg-on' : ''}`} aria-hidden={!reveal.on}>
        <div className="lg-reveal-msg lg-grad-text" style={{ fontSize: revealFontSize(reveal.message) }}>{reveal.message}</div>
        {reveal.signature && <div className="lg-reveal-sig">{reveal.signature}</div>}
      </div>

      {/* Mensajes de estado */}
      {status === 'loading' && !isRehearsal && (
        <div className="lg-proy-msg"><div><h2 className="lg-grad-text">LEGADO 2026</h2><p>Conectando…</p></div></div>
      )}
      {status === 'badslug' && (
        <div className="lg-proy-msg"><div><h2 className="lg-grad-text">Proyección no disponible</h2><p>El enlace de proyección no es válido. Pedí el enlace actualizado desde el panel de Eventos.</p></div></div>
      )}
      {status === 'ok' && stats.total === 0 && !isRehearsal && (
        <div className="lg-proy-msg"><div><h2 className="lg-grad-text">LEGADO 2026</h2><p>Esperando los primeros legados…</p></div></div>
      )}

      {/* HUD del operador */}
      <div className={`lg-hud${clean ? ' lg-off' : ''}`}>
        <span>Luces <b>{stats.total}</b></span>
        <span>Destacadas <b>{stats.featured}</b></span>
        {stats.black && <span style={{ color: '#ff8a8a' }}>⬛ Pantalla negra</span>}
        {stats.compose && <span style={{ color: '#ffd24a' }}>✦ Composición</span>}
        <span>{muted ? '🔇' : '🔊'}</span>
      </div>

      {/* Ayuda de teclado */}
      <div className={`lg-help${clean ? ' lg-off' : ''}`}>
        <h4>Comandos</h4>
        <div>
          <kbd>Espacio</kbd> azar · <kbd>←</kbd><kbd>→</kbd> recorrer · <kbd>F</kbd> destacadas<br />
          <kbd>Esc</kbd> volver a la cruz · <kbd>K</kbd> composición final<br />
          <kbd>B</kbd> pantalla negra · <kbd>0</kbd> reiniciar · <kbd>C</kbd> pantalla limpia<br />
          <kbd>M</kbd> sonido · <kbd>H</kbd> ocultar ayuda · <kbd>Enter</kbd> pantalla completa
          {isRehearsal && <><br /><kbd>1</kbd>-<kbd>7</kbd> cantidad · <kbd>A</kbd> sumar · <kbd>D</kbd> quitar</>}
        </div>
      </div>
    </div>
  );
}
