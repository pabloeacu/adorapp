import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { X, Search, Check } from 'lucide-react';
import './premios.css';
import { premiosPublicState, premiosNomineesFeed, premiosMyVotes, premiosSubmit, premiosFingerprint } from './premiosClient';
import { matchesSearch } from '../../lib/searchText';
import { getInitials } from '../../lib/initials';

const AREAS = [
  { slug: 'adoracion', label: 'Adoración', logo: '/adoracion-caf-logo.png', cls: 'pr-slot-area-ado' },
  { slug: 'multimedia', label: 'Multimedia', logo: '/area-multimedia.png', cls: 'pr-slot-area-mm' },
  { slug: 'sonido', label: 'Sonido', logo: '/area-sonido.png', cls: 'pr-slot-area-son' },
];

function Medallon({ nominee, cls = 'pr-ava', iniCls = 'pr-ini' }) {
  if (nominee?.avatar) return <img className={cls} src={nominee.avatar} alt="" draggable="false" />;
  return <span className={iniCls}>{getInitials(nominee?.name || '')}</span>;
}

// Contenedor de pantalla (módulo-level: definir componentes dentro del render está
// prohibido por react-hooks/static-components).
function Shell({ children }) {
  return (
    <div className="pr-root">
      <div className="pr-vote"><div className="pr-stage">{children}</div></div>
    </div>
  );
}

export function PremiosVote() {
  const { slug } = useParams();
  const fp = useMemo(() => premiosFingerprint(), []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [state, setState] = useState(null);     // premios_public_state
  const [nominees, setNominees] = useState([]);  // [{memberId,name,areas,avatar}]
  const [picks, setPicks] = useState({ adoracion: null, multimedia: null, sonido: null });
  const [sheet, setSheet] = useState(null);       // area slug abierto en la hoja
  const [q, setQ] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const searchRef = useRef(null);

  useEffect(() => { document.title = 'Premios #AdoraMultiNido'; }, []);

  // Carga (y recarga por "Reintentar"). Rehidrata los 3 casilleros con el voto REAL
  // del dispositivo (premios_my_votes): como el envío manda siempre las 3 áreas
  // (vacío = retractar), si al reabrir el QR arrancaran vacíos, cambiar una sola área
  // borraría las otras dos. Una falla de red en cualquiera de los 3 → pantalla
  // "Reintentar" (no seguir con casilleros vacíos ni disfrazar el error).
  const load = useCallback(async () => {
    setLoading(true); setLoadError(false);
    const [st, nf, mv] = await Promise.all([
      premiosPublicState(slug), premiosNomineesFeed(), premiosMyVotes(slug, fp),
    ]);
    if (st.transient || nf.transient || mv.transient) {
      setLoadError(true); setLoading(false); return;
    }
    setState(st);
    setNominees(nf.ok ? (nf.nominees || []) : []);
    if (mv.ok && mv.picks) {
      setPicks({
        adoracion: mv.picks.adoracion || null,
        multimedia: mv.picks.multimedia || null,
        sonido: mv.picks.sonido || null,
      });
    }
    setLoading(false);
  }, [slug, fp]);

  // Carga al montar y recarga en "Reintentar"; el setState inicial (loading) es el
  // patrón esperado de fetch-on-mount.
  useEffect(() => { load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect

  useEffect(() => { if (sheet) setTimeout(() => searchRef.current?.focus(), 60); }, [sheet]);

  const byArea = useMemo(() => {
    const m = { adoracion: [], multimedia: [], sonido: [] };
    for (const n of nominees) for (const a of (n.areas || [])) if (m[a]) m[a].push(n);
    return m;
  }, [nominees]);

  const sheetList = useMemo(() => {
    if (!sheet) return [];
    const list = byArea[sheet] || [];
    if (!q.trim()) return list;
    return list.filter((n) => matchesSearch(q, n.name));
  }, [sheet, byArea, q]);

  const count = ['adoracion', 'multimedia', 'sonido'].filter((a) => picks[a]).length;

  const submit = async () => {
    if (sending || count === 0) return;
    setSending(true); setErr('');
    const votes = AREAS.map((a) => ({ area: a.slug, memberId: picks[a.slug]?.memberId || '' }));
    const res = await premiosSubmit({ slug, fp, votes });
    setSending(false);
    if (!res.ok) { setErr(res.error || 'No se pudo enviar.'); return; }
    setDone(true);
  };

  const phase = state?.phase || 'disabled';
  const cat = state?.category || null;

  // ── Pantallas de estado ─────────────────────────────────────────────────────
  if (loading) {
    return <Shell><div className="pr-screen"><div className="pr-eyebrow">Premios · #AdoraMultiNido</div><p>Cargando…</p></div></Shell>;
  }
  if (loadError) {
    return <Shell><div className="pr-screen"><div className="pr-eyebrow">#AdoraMultiNido</div><h2 className="pr-grad-text">No pudimos cargar</h2><p>Puede ser la conexión. Probá de nuevo en un momento.</p><button type="button" className="pr-btn" style={{ maxWidth: 240 }} onClick={load}>Reintentar</button></div></Shell>;
  }
  if (phase === 'disabled') {
    return <Shell><div className="pr-screen"><div className="pr-eyebrow">#AdoraMultiNido</div><h2 className="pr-grad-text">Todavía no empezamos</h2><p>Los premios abrirán en un ratito. Volvé a escanear el QR cuando el pastor lo indique.</p></div></Shell>;
  }
  if (phase === 'finished') {
    return <Shell><div className="pr-screen"><h2 className="pr-grad-text">¡Gracias por votar!</h2><p>La votación terminó. Mirá la pantalla gigante para los ganadores. 🏆</p></div></Shell>;
  }
  if (!cat) {
    return <Shell><div className="pr-screen"><h2 className="pr-grad-text">Consigna no disponible</h2><p>Este QR no corresponde a una consigna activa. Pedí el correcto o mirá la pantalla.</p></div></Shell>;
  }
  if (cat.state !== 'open') {
    return <Shell><div className="pr-screen"><div className="pr-eyebrow">{cat.name}</div><h2 className="pr-grad-text">Votación cerrada</h2><p>La votación de esta consigna no está abierta ahora. ¡Atento a la pantalla!</p></div></Shell>;
  }
  if (done) {
    return (
      <Shell>
        <div className="pr-screen">
          <div className="pr-success-glow">🏆</div>
          <h2 className="pr-grad-text">¡Tu voto quedó registrado!</h2>
          <p>Gracias por ser parte de <b style={{ color: 'var(--pr-gold)' }}>{cat.name}</b>. Podés cambiarlo mientras la votación siga abierta.</p>
          <div>
            {AREAS.map((a) => picks[a.slug] && (
              <span key={a.slug} className="pr-chip"><Medallon nominee={picks[a.slug]} cls="pr-ava" iniCls="pr-ini" /> <span>{picks[a.slug].name}</span></span>
            ))}
          </div>
          <button type="button" className="pr-link-btn pr-sheet-close" style={{ maxWidth: 240, border: '1px solid rgba(255,180,90,0.3)', borderRadius: 12 }} onClick={() => { setDone(false); }}>
            Cambiar mi voto
          </button>
        </div>
      </Shell>
    );
  }

  // ── Voto ────────────────────────────────────────────────────────────────────
  return (
    <div className="pr-root">
      <div className="pr-vote">
        <div className="pr-stage">
          <div className="pr-eyebrow">Premios · #AdoraMultiNido</div>
          <div className="pr-consigna pr-grad-text pr-swoosh">{cat.name}</div>
          {cat.subtitle && <div className="pr-sub">{cat.subtitle}</div>}
          <p className="pr-hint">Elegí hasta <b style={{ color: 'var(--pr-gold)' }}>una persona por área</b>. Podés votar en 1, 2 o las 3. Si alguien está en dos áreas, aparece en las dos.</p>

          {AREAS.map((a) => {
            const chosen = picks[a.slug];
            const list = byArea[a.slug] || [];
            return (
              <div key={a.slug} className="pr-slot" data-area={a.slug}>
                <div className="pr-slot-head">
                  <img className="pr-slot-logo" src={a.logo} alt="" draggable="false" />
                  <span className={`pr-slot-name ${a.cls}`}>{a.label}</span>
                </div>
                {list.length === 0 ? (
                  <div className="pr-pick pr-pick-ph" style={{ cursor: 'default' }}>Sin personas en esta área</div>
                ) : (
                  <button type="button" className={`pr-pick${chosen ? ' pr-chosen' : ''}`} onClick={() => { setQ(''); setSheet(a.slug); }}>
                    {chosen ? <><Medallon nominee={chosen} /> <span>{chosen.name}</span></>
                            : <span className="pr-pick-ph">Tocá para elegir a alguien de {a.label}…</span>}
                    {chosen && (
                      <span className="pr-pick-clear" role="button" aria-label="Quitar"
                        onClick={(e) => { e.stopPropagation(); setPicks((p) => ({ ...p, [a.slug]: null })); }}>
                        <X size={18} />
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })}

          {err && <p style={{ color: 'var(--pr-red)', fontSize: 14, textAlign: 'center', margin: '4px 0 10px' }}>{err}</p>}
          <button type="button" className="pr-btn" disabled={count === 0 || sending} onClick={submit}>
            {sending ? 'Enviando…' : count === 0 ? 'Elegí al menos una persona' : `Enviar mi voto (${count})`}
          </button>
          <p className="pr-foot">Tu voto es anónimo. No pedimos tus datos.</p>
        </div>
      </div>

      {/* Hoja de selección */}
      {sheet && (
        <div className="pr-sheet-back" onClick={() => setSheet(null)}>
          <div className="pr-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pr-sheet-head">
              <p className="pr-sheet-title">Elegí a alguien de {AREAS.find((a) => a.slug === sheet)?.label}</p>
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--pr-faint)' }} />
                <input ref={searchRef} className="pr-sheet-search" style={{ paddingLeft: 34 }} value={q}
                  onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre…" />
              </div>
            </div>
            <div className="pr-sheet-list">
              {sheetList.length === 0 ? (
                <div className="pr-opt-empty">Nadie coincide con “{q}”.</div>
              ) : sheetList.map((n) => {
                const sel = picks[sheet]?.memberId === n.memberId;
                return (
                  <button key={n.memberId} type="button" className="pr-opt"
                    onClick={() => { setPicks((p) => ({ ...p, [sheet]: n })); setSheet(null); }}>
                    <Medallon nominee={n} />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
                    {sel && <Check size={18} style={{ color: 'var(--pr-gold)' }} />}
                  </button>
                );
              })}
            </div>
            <button type="button" className="pr-sheet-close" onClick={() => setSheet(null)}>Cerrar</button>
          </div>
        </div>
      )}
    </div>
  );
}
