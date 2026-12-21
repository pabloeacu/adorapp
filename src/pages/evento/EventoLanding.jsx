import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useEventoShell } from './useEventoShell';
import { mergeEventConfig, themeToCssVars, splitTitleEmphasis, countdownParts } from './eventConfig';
import './fonts.css';
import './evento.css';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const ERR_MAP = {
  inscripciones_cerradas: 'Las inscripciones ya están cerradas. ¡Gracias por tu interés!',
  cupo_completo: '¡Se agotaron los lugares! Escribinos y te avisamos si se libera alguno.',
  email_invalido: 'Revisá el email: parece que tiene un error.',
  nombre_invalido: 'Escribí tu nombre y apellido.',
  celular_invalido: 'Revisá el número de celular.',
  demasiados_acompanantes: 'Son demasiados acompañantes para una sola reserva.',
  demasiadas_solicitudes: 'Estamos recibiendo muchas reservas. Probá de nuevo en un minuto.',
  evento_inexistente: 'No pudimos encontrar el evento. Probá de nuevo más tarde.',
  acompanante_invalido: 'Completá los datos de cada acompañante: nombre, correo y celular son obligatorios.',
};
function friendlyError(err) {
  const raw = (err?.message || '').toLowerCase();
  if (err?.code === 'PT429' || raw.includes('too many') || raw.includes('demasiadas')) return ERR_MAP.demasiadas_solicitudes;
  for (const key of Object.keys(ERR_MAP)) if (raw.includes(key)) return ERR_MAP[key];
  return 'No pudimos procesar tu reserva ahora. Probá de nuevo en un momento.';
}

// Íconos para las "facts" del evento (set acotado, elegibles desde el editor).
const FACT_SVG = {
  calendar: <path d="M3 9h18M8 2.5v4M16 2.5v4M5.5 4.5h13A1.5 1.5 0 0 1 20 6v14.5A1.5 1.5 0 0 1 18.5 22h-13A1.5 1.5 0 0 1 4 20.5V6a1.5 1.5 0 0 1 1.5-1.5Z" />,
  pin: <><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z" /><circle cx="12" cy="10" r="2.6" /></>,
  ticket: <><path d="M3 9.5 12 4l9 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z" /><path d="M8.5 13.5h7M8.5 16.5h4" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>,
  heart: <path d="M12 20s-7-4.6-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.4-7 10-7 10Z" />,
  star: <path d="m12 3 2.6 5.6 6 .8-4.4 4.1 1.1 6L12 16.9 6.7 19.5l1.1-6L3.4 9.4l6-.8Z" />,
  music: <><path d="M9 18V5l10-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></>,
};
function FactIcon({ name }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {FACT_SVG[name] || FACT_SVG.info}
    </svg>
  );
}

// Música de fondo (si config.music.url). Autoplay-on-gesture, botón de mute, recuerda la elección.
function EventoMusic({ url, volume }) {
  const ref = useRef(null);
  const [on, setOn] = useState(false);
  const wantRef = useRef(true);
  useEffect(() => {
    try { if (localStorage.getItem('evt_music') === 'off') wantRef.current = false; } catch { /* modo privado */ }
    const a = ref.current;
    if (!a) return undefined;
    a.volume = typeof volume === 'number' ? Math.min(1, Math.max(0, volume)) : 0.5;
    const start = () => { if (wantRef.current) a.play().catch(() => {}); };
    start();
    const onFirst = () => { if (wantRef.current && a.paused) start(); };
    const evs = ['pointerdown', 'mousedown', 'click', 'touchstart', 'touchend', 'touchmove', 'keydown', 'scroll', 'wheel'];
    evs.forEach((e) => window.addEventListener(e, onFirst, { passive: true }));
    const onPlay = () => setOn(true);
    const onPause = () => setOn(false);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, onFirst));
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      try { a.pause(); } catch { /* noop */ }
    };
  }, [volume]);
  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      wantRef.current = true;
      try { localStorage.setItem('evt_music', 'on'); } catch { /* noop */ }
      a.play().catch(() => {});
    } else {
      wantRef.current = false;
      try { localStorage.setItem('evt_music', 'off'); } catch { /* noop */ }
      a.pause();
    }
  };
  if (!url) return null;
  return (
    <>
      <audio ref={ref} src={url} loop preload="auto" />
      <button type="button" className={`music-btn${on ? ' on' : ''}`} onClick={toggle}
        aria-label={on ? 'Silenciar música' : 'Reproducir música'} aria-pressed={on}>
        {on ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 6a9 9 0 0 1 0 12" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M22 9l-6 6M16 9l6 6" />
          </svg>
        )}
      </button>
    </>
  );
}

function guestOptions(max) {
  const n = Math.min(12, Math.max(0, max || 6));
  const opts = [{ v: '0', label: 'Voy solo/a' }];
  for (let i = 1; i <= n; i++) opts.push({ v: String(i), label: `${i} acompañante${i === 1 ? '' : 's'}` });
  return opts;
}

// Vista PRESENTACIONAL de la landing: función pura de `config`. La usa la ruta pública
// (config desde la base) y el editor del panel (config en borrador) para el preview en vivo.
// `preview` desactiva el envío real y la música (para no reproducir audio en el editor).
export function EventoLandingView({ config, slug, registrationOpen = true, preview = false, nowMs, onSubmitted }) {
  const navigate = useNavigate();
  const cfg = useMemo(() => mergeEventConfig(config), [config]);
  const [tick, setTick] = useState(() => (typeof nowMs === 'number' ? nowMs : Date.now()));
  useEffect(() => {
    if (typeof nowMs === 'number') { setTick(nowMs); return undefined; }
    const id = setInterval(() => setTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, [nowMs]);

  const [form, setForm] = useState({ nombre: '', email: '', celu: '', iglesia: '', como: '' });
  const [acomp, setAcomp] = useState('0');
  const [guests, setGuests] = useState([]);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const formTopRef = useRef(null);

  const allowGuests = cfg.guests.allow !== false;
  const maxGuests = allowGuests ? cfg.guests.max : 0;
  const numGuests = allowGuests ? (parseInt(acomp, 10) || 0) : 0;

  useEffect(() => {
    setGuests((prev) => {
      const next = [];
      for (let i = 0; i < numGuests; i++) next.push(prev[i] || { nombre: '', email: '', celu: '' });
      return next;
    });
  }, [numGuests]);

  const themeVars = useMemo(() => themeToCssVars(cfg.theme), [cfg.theme]);
  const [tBefore, tEmph, tAfter] = splitTitleEmphasis(cfg.copy.title, cfg.copy.titleEmphasis);
  const cd = cfg.countdown.enabled ? countdownParts(cfg.countdown.targetIso, tick) : null;

  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setGuest = (i, k, v) => setGuests((gs) => gs.map((g, idx) => (idx === i ? { ...g, [k]: v } : g)));

  const validate = () => {
    const e = {};
    if (form.nombre.trim().length < 2) e.nombre = true;
    if (!EMAIL_RE.test(form.email.trim())) e.email = true;
    if (form.celu.replace(/\D/g, '').length < 6) e.celu = true;
    guests.forEach((g, i) => {
      if (g.nombre.trim().length < 2) e[`g${i}_nombre`] = true;
      if (!EMAIL_RE.test(g.email.trim())) e[`g${i}_email`] = true;
      if (g.celu.replace(/\D/g, '').length < 6) e[`g${i}_celu`] = true;
    });
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const onSubmit = async (ev) => {
    ev.preventDefault();
    if (preview) { setSubmitError(''); return; } // en el editor el envío es inerte
    if (submitting) return;
    setSubmitError('');
    if (!registrationOpen) { setSubmitError(ERR_MAP.inscripciones_cerradas); return; }
    if (!validate()) {
      setSubmitError('Revisá los campos marcados para completar tu reserva.');
      formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitting(true);
    const payload = {
      event_slug: slug,
      nombre: form.nombre.trim(),
      email: form.email.trim(),
      celular: form.celu.trim(),
      iglesia: form.iglesia.trim(),
      como_se_entero: form.como,
      acompanantes: guests.map((g) => ({ nombre: g.nombre.trim(), email: g.email.trim(), celular: g.celu.trim() })),
    };
    const { data, error } = await supabase.rpc('event_register', { p_payload: payload });
    if (error || !data?.ok || !data?.token) {
      setSubmitting(false);
      setSubmitError(friendlyError(error));
      formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (onSubmitted) onSubmitted(data);
    else navigate(`/evento/${slug}/entrada/${data.token}`);
  };

  const heroDesktop = cfg.hero.desktop;
  const heroMobile = cfg.hero.mobile || cfg.hero.desktop;

  return (
    <div className="evt" style={themeVars}>
      {cfg.bg.image ? (
        <div aria-hidden="true" style={{
          position: 'absolute', inset: 0, zIndex: 0, pointerEvents: 'none',
          backgroundImage: `linear-gradient(rgba(0,0,0,${cfg.bg.overlay}),rgba(0,0,0,${cfg.bg.overlay})), url(${JSON.stringify(cfg.bg.image)})`,
          backgroundSize: 'cover', backgroundPosition: 'center',
        }} />
      ) : null}

      {cfg.decor.image ? (
        <div className="decor" aria-hidden="true" style={{ opacity: cfg.decor.opacity }}>
          <img className="vortex vortex-top" src={cfg.decor.image} alt="" />
        </div>
      ) : null}

      <div className="wrap">
        {(cfg.presenta.logo || cfg.presenta.label) ? (
          <div className="presenta fade">
            {cfg.presenta.logo ? <img src={cfg.presenta.logo} alt={cfg.presenta.label || ''} width="76" height="76" /> : null}
            {cfg.presenta.label ? <span>{cfg.presenta.label}</span> : null}
          </div>
        ) : null}

        {heroDesktop ? (
          <picture className="hero fade">
            {heroMobile ? <source media="(max-width:719px)" srcSet={heroMobile} /> : null}
            <img src={heroDesktop} alt={cfg.hero.alt || cfg.copy.title} />
          </picture>
        ) : null}

        <section className="hook">
          {cfg.copy.kicker ? <p className="kicker fade d1">{cfg.copy.kicker}</p> : null}
          <h1 className="fade d1">{tBefore}{tEmph ? <em>{tEmph}</em> : null}{tAfter}</h1>
          {cfg.copy.sub ? <p className="sub fade d2">{cfg.copy.sub}</p> : null}

          {cd ? (
            <div className={`count fade d2${cd.today ? ' today' : ''}`} aria-label="Cuenta regresiva">
              {cd.today ? (
                <div className="cell"><div className="n">¡Es hoy!</div></div>
              ) : (
                <>
                  <div className="cell"><div className="n">{cd.d}</div><div className="l">Días</div></div>
                  <div className="cell"><div className="n">{cd.h}</div><div className="l">Horas</div></div>
                  <div className="cell"><div className="n">{cd.m}</div><div className="l">Min</div></div>
                </>
              )}
            </div>
          ) : null}
        </section>

        <div className="rule"></div>

        {cfg.facts.length ? (
          <section className="facts fade d3" aria-label="Datos del evento">
            {cfg.facts.map((f, i) => (
              <div className={`fact${i === cfg.facts.length - 1 ? ' free' : ''}`} key={i}>
                <FactIcon name={f.icon} />
                <div><div className="t">{f.t}</div><div className="v">{f.v}{f.small ? <small>{f.small}</small> : null}</div></div>
              </div>
            ))}
          </section>
        ) : null}

        {cfg.copy.lead ? <p className="lead fade d3">{cfg.copy.lead}</p> : null}

        <div className="form-region">
          {cfg.decor.image ? <img className="vortex vortex-form" src={cfg.decor.image} alt="" aria-hidden="true" style={{ opacity: cfg.decor.opacity }} /> : null}
          <section className="formwrap" ref={formTopRef}>
            {registrationOpen ? (
              <form onSubmit={onSubmit} noValidate>
                <h2>{cfg.copy.formTitle}</h2>
                {cfg.copy.formNote ? <p className="note">{cfg.copy.formNote}</p> : null}

                <div className="field">
                  <label htmlFor="ev-nombre">Nombre y apellido <span className="req">*</span></label>
                  <input id="ev-nombre" type="text" placeholder="Tu nombre completo" className={errors.nombre ? 'bad' : ''}
                    value={form.nombre} onChange={(e) => setField('nombre', e.target.value)} />
                </div>
                <div className="row2">
                  <div className="field">
                    <label htmlFor="ev-email">Email <span className="req">*</span></label>
                    <input id="ev-email" type="email" inputMode="email" placeholder="tucorreo@mail.com" className={errors.email ? 'bad' : ''}
                      value={form.email} onChange={(e) => setField('email', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="ev-celu">Celular <span className="req">*</span></label>
                    <input id="ev-celu" type="tel" inputMode="tel" placeholder="11 2345 6789" className={errors.celu ? 'bad' : ''}
                      value={form.celu} onChange={(e) => setField('celu', e.target.value)} />
                  </div>
                </div>
                <div className="row2">
                  <div className="field">
                    <label htmlFor="ev-iglesia">Iglesia</label>
                    <input id="ev-iglesia" type="text" placeholder="¿A qué iglesia vas?"
                      value={form.iglesia} onChange={(e) => setField('iglesia', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="ev-como">¿Cómo te enteraste?</label>
                    <select id="ev-como" value={form.como} onChange={(e) => setField('como', e.target.value)}>
                      <option value="">Elegí una opción…</option>
                      {cfg.comoOptions.map((o) => <option key={o}>{o}</option>)}
                    </select>
                  </div>
                </div>

                {allowGuests ? (
                  <div className="field">
                    <label htmlFor="ev-acomp">¿Cuántos te acompañan?</label>
                    <select id="ev-acomp" value={acomp} onChange={(e) => setAcomp(e.target.value)}>
                      {guestOptions(maxGuests).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                    </select>
                  </div>
                ) : null}

                <div className="guests">
                  {guests.map((g, i) => (
                    <div className="guest-card" key={i}>
                      <div className="gh">Acompañante {i + 1}</div>
                      <div className="field">
                        <label>Nombre y apellido <span className="req">*</span></label>
                        <input type="text" placeholder="Nombre del acompañante" className={errors[`g${i}_nombre`] ? 'bad' : ''}
                          value={g.nombre} onChange={(e) => setGuest(i, 'nombre', e.target.value)} />
                      </div>
                      <div className="row2">
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label>Email <span className="req">*</span></label>
                          <input type="email" inputMode="email" placeholder="correo@mail.com" className={errors[`g${i}_email`] ? 'bad' : ''}
                            value={g.email} onChange={(e) => setGuest(i, 'email', e.target.value)} />
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label>Celular <span className="req">*</span></label>
                          <input type="tel" inputMode="tel" placeholder="11 2345 6789" className={errors[`g${i}_celu`] ? 'bad' : ''}
                            value={g.celu} onChange={(e) => setGuest(i, 'celu', e.target.value)} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {submitError && <p className="err">{submitError}</p>}

                <button className="cta" type="submit" disabled={submitting}>
                  {submitting ? 'Reservando…' : cfg.copy.cta}
                  {cfg.copy.ctaSub ? <small>{cfg.copy.ctaSub}</small> : null}
                </button>
                {cfg.copy.fineprint ? <p className="fineprint">{cfg.copy.fineprint}</p> : null}
              </form>
            ) : (
              <div style={{ textAlign: 'center', padding: '8px 4px' }}>
                <h2>Inscripciones cerradas</h2>
                <p className="note">{cfg.copy.formNote || 'Gracias por tu interés. Las inscripciones para este evento ya no están abiertas.'}</p>
              </div>
            )}
          </section>
        </div>

        <footer className="foot">
          {cfg.footer.orgLine ? <div className="org-line">{cfg.footer.orgLine}</div> : null}
          {cfg.footer.courtesy ? <div className="courtesy">{cfg.footer.courtesy}</div> : null}
          {cfg.footer.powered ? <div className="powered">Powered by <b>{cfg.footer.powered}</b></div> : null}
        </footer>
      </div>
      {!preview ? <EventoMusic url={cfg.music.enabled !== false ? cfg.music.url : ''} volume={cfg.music.volume} /> : null}
    </div>
  );
}

// Ruta pública: carga el evento por slug y monta la vista.
export function EventoLanding() {
  const { slug } = useParams();
  useEventoShell('Reservá tu entrada');
  const [state, setState] = useState({ loading: true, ev: null, error: false });

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.rpc('event_public', { p_slug: slug });
      if (!alive) return;
      if (error || !data?.ok) setState({ loading: false, ev: null, error: true });
      else setState({ loading: false, ev: data, error: false });
    })();
    return () => { alive = false; };
  }, [slug]);

  if (state.loading) {
    return <div className="evt"><div className="evt-center"><p>Cargando…</p></div></div>;
  }
  if (!state.ev || state.error) {
    return (
      <div className="evt">
        <div className="evt-center">
          <h2>No encontramos este evento</h2>
          <p>El enlace puede estar incompleto o el evento ya no está disponible.</p>
        </div>
      </div>
    );
  }
  return (
    <EventoLandingView
      config={state.ev.config}
      slug={state.ev.slug}
      registrationOpen={state.ev.registration_open}
    />
  );
}
