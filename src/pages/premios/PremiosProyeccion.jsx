import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Keyboard } from 'lucide-react';
import './premios.css';
import { premiosProjectionFeed } from './premiosClient';
import { PremiosEngine } from './premiosEngine';
import { PremiosSound } from './premiosSound';
import { generateRehearsalFeed, REHEARSAL_SEEDS } from './premiosRehearsal';
import { getInitials } from '../../lib/initials';

const POLL_MS = 2500;
const INTRO_MS = 2200;
const SUSPENSE_MS = 1900;

// Columnas (orden de lectura izq→der). Adoración primero.
const COLS = [
  { slug: 'adoracion', label: 'Adoración', logo: '/adoracion-caf-logo.png', limit: 5 },
  { slug: 'multimedia', label: 'Multimedia', logo: '/area-multimedia.png', limit: 6 },
  { slug: 'sonido', label: 'Sonido', logo: '/area-sonido.png', limit: 6 },
];
// Orden del REVEAL: la mayoría (Adoración) CIERRA, para el clímax y el aplauso más fuerte.
// Confeti DORADO parejo en las 3 áreas (sin color hinche; los logos distinguen).
const GOLD_CONFETTI = ['#ffe9b0', '#ffd24a', '#ff8a1e', '#ffffff'];
const REVEAL = [
  { slug: 'multimedia', label: 'Multimedia', logo: '/area-multimedia.png', areaCls: 'pr-reveal-area-mm', colors: GOLD_CONFETTI },
  { slug: 'sonido', label: 'Sonido', logo: '/area-sonido.png', areaCls: 'pr-reveal-area-son', colors: GOLD_CONFETTI },
  { slug: 'adoracion', label: 'Adoración', logo: '/adoracion-caf-logo.png', areaCls: 'pr-reveal-area-ado', colors: GOLD_CONFETTI },
];

function Medallon({ nominee, cls, iniCls }) {
  if (nominee?.avatar) return <img className={cls} src={nominee.avatar} alt="" draggable="false" />;
  return <span className={`${cls} ${iniCls}`}>{getInitials(nominee?.name || '')}</span>;
}

export function PremiosProyeccion() {
  const { slug, cat } = useParams();
  const [params] = useSearchParams();
  const rehearsalSeed = params.get('ensayo') ? Math.max(1, parseInt(params.get('ensayo'), 10) || 1) : 0;
  const isRehearsal = rehearsalSeed > 0;

  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const soundRef = useRef(null);
  const wakeRef = useRef(null);

  const [status, setStatus] = useState(isRehearsal ? 'ok' : 'loading');
  const [feed, setFeed] = useState(() => (isRehearsal ? generateRehearsalFeed(rehearsalSeed) : null));
  const [revealIdx, setRevealIdx] = useState(0);     // 0 = columnas; 1..3 = área revelada
  const [revealPhase, setRevealPhase] = useState('idle'); // idle | suspense | shown
  const [clean, setClean] = useState(false);
  const [help, setHelp] = useState(false);
  const [muted, setMuted] = useState(false);
  const [intro, setIntro] = useState(true);
  const [introOut, setIntroOut] = useState(false);
  const [audioReady, setAudioReady] = useState(false);
  const introRef = useRef(true);
  const introPlayedRef = useRef(false);
  const introT1 = useRef(0); const introT2 = useRef(0);
  const suspenseT = useRef(0);
  const activeIdRef = useRef(null);
  const seedRef = useRef(rehearsalSeed);

  const active = feed?.active || null;
  const canReveal = !!active && active.state === 'revealed';

  // Fuente de los ganadores: snapshot CONGELADO si existe; si no, los buckets vivos.
  const winnersSrc = useMemo(() => {
    if (!active) return { adoracion: [], multimedia: [], sonido: [] };
    const w = active.winners;
    if (w && (w.adoracion || w.multimedia || w.sonido)) return w;
    return active.buckets || { adoracion: [], multimedia: [], sonido: [] };
  }, [active]);

  // ── Motor + sonido ─────────────────────────────────────────────────────────
  useEffect(() => {
    document.title = isRehearsal ? 'Premios · Ensayo' : 'Premios · Proyección';
    const sound = new PremiosSound();
    soundRef.current = sound;
    const engine = new PremiosEngine(canvasRef.current);
    engineRef.current = engine;
    engine.start();
    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); engine.destroy(); sound.destroy(); };
  }, [isRehearsal]);

  // ── Feed real (sondeo) ──────────────────────────────────────────────────────
  useEffect(() => {
    if (isRehearsal) return undefined;
    let alive = true; let timer = 0;
    const tick = async () => {
      try {
        const res = await premiosProjectionFeed(slug, cat);
        if (!alive) return;
        if (res && res.transient) { timer = window.setTimeout(tick, POLL_MS); return; }
        if (!res || res.ok === false) { setStatus('badslug'); return; }
        setStatus('ok');
        setFeed(res);
      } catch { /* red inestable: nunca romper la proyección */ }
      if (alive) timer = window.setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [slug, cat, isRehearsal]);

  // Si cambia la categoría activa o se reabre (sale de 'revealed'), cortar el reveal.
  useEffect(() => {
    const id = active?.id || null;
    if (id !== activeIdRef.current) {
      activeIdRef.current = id;
      clearTimeout(suspenseT.current);
      setRevealIdx(0); setRevealPhase('idle');
    }
    if (active && active.state !== 'revealed' && revealIdx !== 0) {
      clearTimeout(suspenseT.current);
      setRevealIdx(0); setRevealPhase('idle');
    }
  }, [active, revealIdx]);

  // Prefetch de las fotos de los ganadores (para que el slam no las descargue en vivo).
  useEffect(() => {
    if (!canReveal) return;
    REVEAL.forEach((r) => {
      const w = (winnersSrc[r.slug] || [])[0];
      if (w?.avatar) { const im = new Image(); im.src = w.avatar; }
    });
  }, [canReveal, winnersSrc]);

  // ── Wake lock ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let released = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === 'visible' && navigator.wakeLock && !released) {
          const s = await navigator.wakeLock.request('screen');
          if (released) { try { await s.release(); } catch { /* noop */ } return; }
          wakeRef.current = s;
        }
      } catch { /* best-effort */ }
    };
    acquire();
    const onVis = () => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { released = true; document.removeEventListener('visibilitychange', onVis); try { if (wakeRef.current) { wakeRef.current.release(); wakeRef.current = null; } } catch { /* noop */ } };
  }, []);

  const toggleFullscreen = useCallback(() => {
    try { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); } catch { /* noop */ }
  }, []);

  // ── Intro ─────────────────────────────────────────────────────────────────
  const playOpeningForIntro = useCallback(() => {
    if (introPlayedRef.current) return;
    const s = soundRef.current; if (!s || !s._unlocked) return;
    introPlayedRef.current = true; try { s.opening(); } catch { /* noop */ }
  }, []);
  const scheduleEndIntro = useCallback(() => {
    clearTimeout(introT1.current); clearTimeout(introT2.current);
    introT1.current = setTimeout(() => setIntroOut(true), INTRO_MS);
    introT2.current = setTimeout(() => { setIntro(false); introRef.current = false; }, INTRO_MS + 520);
  }, []);
  useEffect(() => { introRef.current = true; scheduleEndIntro(); return () => { clearTimeout(introT1.current); clearTimeout(introT2.current); }; }, [scheduleEndIntro]);

  const ensureAudio = useCallback(() => {
    const s = soundRef.current; if (!s) return;
    const was = s._unlocked; s.unlock();
    if (s._unlocked) setAudioReady(true);
    if (!was && s._unlocked && introRef.current) setTimeout(() => playOpeningForIntro(), 300);
  }, [playOpeningForIntro]);

  // ── Reveal: una presión = suspenso → nombre + confeti. Orden MM→Son→Ado ─────
  const showArea = useCallback((idx) => {
    const area = REVEAL[idx - 1];
    const winner = (winnersSrc[area.slug] || [])[0];
    clearTimeout(suspenseT.current);
    if (!winner) { // área desierta: sin drama, mostrar digno
      setRevealPhase('shown');
      try { soundRef.current?.swoosh(); } catch { /* noop */ }
      return;
    }
    setRevealPhase('suspense');
    try { soundRef.current?.suspense(); } catch { /* noop */ }
    suspenseT.current = setTimeout(() => {
      setRevealPhase('shown');
      try { soundRef.current?.reveal(); } catch { /* noop */ }
      try { engineRef.current?.celebrate(area.colors); } catch { /* noop */ }
    }, SUSPENSE_MS);
  }, [winnersSrc]);

  const advance = useCallback(() => {
    if (!canReveal) return;
    if (revealPhase === 'suspense') { // impaciente: saltar al nombre ya
      const area = REVEAL[revealIdx - 1];
      const winner = (winnersSrc[area.slug] || [])[0];
      clearTimeout(suspenseT.current);
      setRevealPhase('shown');
      if (winner) { try { soundRef.current?.reveal(); } catch { /* noop */ } try { engineRef.current?.celebrate(area.colors); } catch { /* noop */ } }
      return;
    }
    if (revealIdx >= REVEAL.length) { setRevealIdx(0); setRevealPhase('idle'); return; } // cerrar → columnas
    const next = revealIdx + 1;
    setRevealIdx(next); showArea(next);
  }, [canReveal, revealIdx, revealPhase, winnersSrc, showArea]);

  const backToColumns = useCallback(() => { clearTimeout(suspenseT.current); setRevealIdx(0); setRevealPhase('idle'); }, []);

  const loadRehearsal = useCallback((seed) => {
    seedRef.current = seed; backToColumns(); setFeed(generateRehearsalFeed(seed));
  }, [backToColumns]);

  // ── Teclado ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => {
      ensureAudio();
      const k = e.key;
      if (isRehearsal && k >= '1' && k <= '5') { e.preventDefault(); loadRehearsal(REHEARSAL_SEEDS[parseInt(k, 10) - 1]); return; }
      switch (k) {
        case ' ': case 'ArrowRight': e.preventDefault(); advance(); break;
        case 'Escape': case 'Backspace': e.preventDefault(); backToColumns(); break;
        case 'c': case 'C': setClean((v) => !v); break;
        case 'h': case 'H': setHelp((v) => !v); break;
        case 'm': case 'M': setMuted(soundRef.current?.toggleMute() ?? false); break;
        case 'Enter': toggleFullscreen(); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advance, backToColumns, ensureAudio, isRehearsal, loadRehearsal, toggleFullscreen]);

  // ── Datos de la revelación actual ───────────────────────────────────────────
  const revArea = revealIdx >= 1 && revealIdx <= REVEAL.length ? REVEAL[revealIdx - 1] : null;
  const revBucket = revArea ? (winnersSrc[revArea.slug] || []) : [];
  const revWinner = revBucket[0] || null;
  const revTie = revBucket.length > 1 && revBucket[1].votes === revBucket[0].votes;
  // Doble ganador: la misma persona ya ganó un área revelada antes.
  const doubleWith = useMemo(() => {
    if (!revWinner) return null;
    for (let i = 0; i < revealIdx - 1; i++) {
      const prev = (winnersSrc[REVEAL[i].slug] || [])[0];
      if (prev && prev.memberId === revWinner.memberId) return REVEAL[i].label;
    }
    return null;
  }, [revWinner, revealIdx, winnersSrc]);

  const revealOn = revealIdx >= 1;

  return (
    <div className={`pr-root pr-proy${clean ? ' pr-hide-cursor' : ''}`} onClick={ensureAudio}>
      <canvas ref={canvasRef} className="pr-canvas" />

      {isRehearsal && <div className="pr-badge-rehearsal">● Modo ensayo</div>}
      {!audioReady && (
        <button type="button" className="pr-audio-hint" onClick={ensureAudio} aria-label="Activar sonido">
          🔊 Tocá para activar el sonido
        </button>
      )}

      {/* Intro */}
      {intro && (
        <div className={`pr-center pr-intro${introOut ? ' pr-intro-out' : ''}`}>
          <div>
            <div className="pr-proy-eyebrow">Entrega de premios</div>
            <div className="pr-brandline pr-grad-text">#AdoraMultiNido</div>
            <div className="pr-progress"><div className="pr-progress-fill" /></div>
          </div>
        </div>
      )}

      {/* Estados */}
      {status === 'loading' && !isRehearsal && (
        <div className="pr-center"><div>
          <div className="pr-proy-eyebrow">#AdoraMultiNido</div>
          <h2 className="pr-grad-text">Premios</h2>
          <div className="pr-progress"><div className="pr-progress-bar" /></div>
          <p>Conectando…</p>
        </div></div>
      )}
      {status === 'badslug' && (
        <div className="pr-center"><div>
          <h2 className="pr-grad-text">Proyección no disponible</h2>
          <p>El enlace de proyección no es válido. Pedí el actualizado desde el panel de Eventos.</p>
        </div></div>
      )}
      {status === 'ok' && !active && !isRehearsal && (
        <div className="pr-center"><div>
          <div className="pr-proy-eyebrow">Entrega de premios</div>
          <div className="pr-brandline pr-grad-text">#AdoraMultiNido</div>
          <p>Esperando que arranque la próxima consigna…</p>
          <p className="pr-verse">“Amaos los unos a los otros con amor fraternal; en cuanto a honra, prefiriéndoos los unos a los otros.”<cite>Romanos 12:10</cite></p>
        </div></div>
      )}

      {/* Columnas (visibles cuando hay consigna activa) */}
      {active && (
        <div className="pr-safe" aria-hidden={revealOn}>
          <div className="pr-proy-head">
            <div className="pr-proy-eyebrow">Premios · #AdoraMultiNido</div>
            <h1 className="pr-proy-consigna pr-swoosh">{active.name}</h1>
            <div className="pr-proy-voters">{active.voters || 0} {(active.voters || 0) === 1 ? 'persona votó' : 'personas votaron'}</div>
          </div>
          <div className="pr-cols">
            {COLS.map((col) => {
              const list = winnersSrc[col.slug] || [];
              const total = list.reduce((a, n) => a + (n.votes || 0), 0);
              const leader = list.length ? list[0].votes || 1 : 1;
              const shown = list.slice(0, col.limit);
              const more = list.length - shown.length;
              return (
                <div key={col.slug} className="pr-col" data-area={col.slug}>
                  <div className="pr-col-head">
                    <img className="pr-col-logo" src={col.logo} alt="" draggable="false" />
                    <div className="pr-col-name">{col.label}</div>
                    <div className="pr-col-total">{total} {total === 1 ? 'voto' : 'votos'}</div>
                  </div>
                  {shown.length === 0 ? (
                    <div className="pr-col-empty">{active.state === 'revealed' ? 'Quedó desierta' : 'Sin votos todavía'}</div>
                  ) : (
                    <div className="pr-col-body">
                      {shown.map((n, i) => (
                        <div key={n.memberId} className="pr-bar-row">
                          <Medallon nominee={n} cls="pr-bar-ava" iniCls="pr-bar-ini" />
                          <div className="pr-bar-main">
                            <div className="pr-bar-name">{n.name}</div>
                            <div className="pr-bar-track"><div className="pr-bar-fill" style={{ width: `${Math.max(6, Math.round((n.votes / leader) * 100))}%` }} /></div>
                          </div>
                          {i < 3 && <div className="pr-bar-votes">{n.votes}</div>}
                        </div>
                      ))}
                      {more > 0 && <div className="pr-col-more">y {more} {more === 1 ? 'más' : 'más'}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Revelación del ganador (un área por vez) */}
      <div className={`pr-reveal${revealOn ? ' pr-on' : ''}`} aria-hidden={!revealOn}>
        {revArea && (
          <div className="pr-reveal-inner">
            <img className="pr-reveal-logo" src={revArea.logo} alt="" draggable="false" />
            <div className={`pr-reveal-area ${revArea.areaCls}`}>{revArea.label}</div>
            {!revWinner ? (
              <div className="pr-reveal-empty">Quedó desierta este año</div>
            ) : revealPhase === 'suspense' ? (
              <>
                <div className="pr-reveal-photo pr-reveal-photo-ini" style={{ opacity: 0.25 }}>?</div>
                <div className="pr-reveal-name pr-grad-text" style={{ opacity: 0.4 }}>y el ganador es…</div>
              </>
            ) : (
              <>
                {doubleWith && <div className="pr-reveal-tie">¡Doble! También se lleva {doubleWith}</div>}
                <Medallon nominee={revWinner} cls="pr-reveal-photo" iniCls="pr-reveal-photo-ini" />
                <div className="pr-reveal-name pr-grad-text">{revWinner.name}</div>
                {revTie
                  ? <div className="pr-reveal-tie">Empate — lo define el pastor</div>
                  : <div className="pr-reveal-sub">{revWinner.votes} {revWinner.votes === 1 ? 'voto' : 'votos'}</div>}
              </>
            )}
          </div>
        )}
      </div>

      {/* HUD */}
      <div className={`pr-hud${clean ? ' pr-off' : ''}`}>
        {active ? <span>Consigna <b>{active.name}</b></span> : <span>Sin consigna activa</span>}
        {active && <span>Estado <b>{active.state === 'revealed' ? 'revelando' : active.state === 'open' ? 'votando' : active.state}</b></span>}
        {canReveal && <span>Reveal <b>{Math.min(revealIdx, REVEAL.length)}/3</b></span>}
        <span>{muted ? '🔇' : '🔊'}</span>
      </div>

      {!clean && (
        <button type="button" className={`pr-help-toggle${help ? ' pr-active' : ''}`} onClick={() => setHelp((v) => !v)} title="Comandos (H)" aria-label="Mostrar u ocultar comandos">
          <Keyboard size={20} />
        </button>
      )}
      {help && !clean && (
        <div className="pr-help">
          <h4>Comandos</h4>
          <div>
            <kbd>Espacio</kbd>/<kbd>→</kbd> revelar (Multimedia → Sonido → Adoración)<br />
            <kbd>Esc</kbd> volver a las barras · <kbd>M</kbd> sonido<br />
            <kbd>C</kbd> pantalla limpia · <kbd>H</kbd> ocultar comandos · <kbd>Enter</kbd> pantalla completa
            {isRehearsal && <><br /><kbd>1</kbd>-<kbd>5</kbd> variantes de ensayo</>}
          </div>
          {!canReveal && active && <div style={{ marginTop: 8, color: 'var(--pr-faint)' }}>El reveal se habilita cuando el pastor toca “Revelar” en el panel.</div>}
        </div>
      )}
    </div>
  );
}
