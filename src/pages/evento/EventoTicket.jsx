import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { qrSvg } from '../../lib/qr';
import { useEventoShell } from './useEventoShell';
import { mergeEventConfig, themeToCssVars } from './eventConfig';
import './fonts.css';
import './evento.css';

function formatCheckedIn(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

// Vista presentacional del ticket (para reutilizar en el preview del editor).
export function EventoTicketView({ data, slug, qrMarkup }) {
  const cfg = useMemo(() => mergeEventConfig(data?.config), [data]);
  const themeVars = useMemo(() => themeToCssVars(cfg.theme), [cfg.theme]);
  const t = data;
  const grupo = t.personas > 1 ? `Grupo de ${t.personas} personas` : 'Entrada personal';
  const cancelled = t.status === 'cancelled';
  const used = !!t.checked_in_at;
  const bandImg = cfg.hero.desktop || cfg.bg.image || '';
  const kicker = cfg.presenta.label || cfg.copy.kicker || 'Tu entrada';
  const entradaFact = cfg.facts.find((f) => f.icon === 'ticket');

  return (
    <div className="evt" style={themeVars}>
      <div className="ticket-page">
        <div className="ticket">
          {bandImg ? (
            <div className="ticket-band">
              <img src={bandImg} alt={t.titulo || ''} />
              <div className="band-lbl">
                <div className="k">{kicker}</div>
                <div className="t">{t.titulo}</div>
              </div>
            </div>
          ) : null}
          <div className="ticket-body">
            <div className="ticket-kicker">Tu entrada</div>
            <div className="ticket-name">{t.nombre}</div>
            <div className="ticket-grupo">{grupo}</div>

            {cancelled ? (
              <div className="ticket-status bad">Esta reserva fue cancelada</div>
            ) : (
              <>
                <div className="ticket-seal">
                  {cfg.presenta.logo ? <img className="seal-broche" src={cfg.presenta.logo} alt="" /> : null}
                  <span className="seal-glow" aria-hidden="true"></span>
                  {cfg.decor.image ? <img className="seal-vortex" src={cfg.decor.image} alt="" aria-hidden="true" /> : null}
                  <div className="qr-tile" dangerouslySetInnerHTML={{ __html: qrMarkup }} />
                </div>
                <div className="ticket-code">{t.code}<small>Mostrá este código en la puerta</small></div>
                {used
                  ? <div className="ticket-status used">✓ Ingreso registrado · {formatCheckedIn(t.checked_in_at)}</div>
                  : <div className="ticket-status ok">Entrada válida</div>}
              </>
            )}

            <div className="ticket-meta">
              {t.fecha ? <div><div className="t">Cuándo</div><div className="v">{t.fecha}</div></div> : null}
              {t.lugar ? <div><div className="t">Dónde</div><div className="v">{t.lugar}</div></div> : null}
              {entradaFact ? <div><div className="t">Entrada</div><div className="v" style={{ color: 'var(--gold-bright)' }}>{entradaFact.v}{entradaFact.small ? ` · ${entradaFact.small}` : ''}</div></div> : null}
            </div>

            <p className="ticket-note">Guardá esta entrada en tu teléfono. En la puerta escaneamos el QR o te buscamos por tu código. ¡Te esperamos! 🙌</p>
          </div>
        </div>
        <div className="ticket-foot">
          {cfg.footer.orgLine ? <div className="ticket-org">{cfg.footer.orgLine}</div> : null}
          {cfg.footer.powered ? <div className="ticket-pw">Powered by <b>{cfg.footer.powered}</b></div> : null}
        </div>
      </div>
    </div>
  );
}

export function EventoTicket() {
  const { slug, token } = useParams();
  useEventoShell('Tu entrada');
  const [state, setState] = useState({ loading: true, data: null, error: false });

  useEffect(() => {
    let alive = true;
    const fetchTicket = async (attempt = 0) => {
      const timeout = new Promise((resolve) => setTimeout(() => resolve({ __timeout: true }), 7000));
      let res;
      try {
        res = await Promise.race([supabase.rpc('event_ticket', { p_token: token }), timeout]);
      } catch {
        res = { error: true };
      }
      if (!alive) return;
      if (res?.__timeout || res?.error) {
        if (attempt < 2) { fetchTicket(attempt + 1); return; }
        setState({ loading: false, data: null, error: true }); return;
      }
      if (!res.data) { setState({ loading: false, data: null, error: true }); return; }
      setState({ loading: false, data: res.data, error: false });
    };
    fetchTicket();
    return () => { alive = false; };
  }, [token]);

  const qrMarkup = useMemo(() => {
    if (!token) return '';
    const url = `${window.location.origin}/evento/${slug}/validar/${token}`;
    return qrSvg(url, { fg: '#0a0806', bg: '#ffffff', margin: 3, ecl: 'M' });
  }, [slug, token]);

  if (state.loading) {
    return <div className="evt"><div className="evt-center"><p>Cargando tu entrada…</p></div></div>;
  }
  if (!state.data || state.error) {
    return (
      <div className="evt">
        <div className="evt-center">
          <h2>No encontramos esta entrada</h2>
          <p>El enlace puede estar incompleto. Revisá el correo que te enviamos y volvé a tocar el botón de tu entrada.</p>
          <Link className="back" to={`/evento/${slug}`}>Volver a la reserva</Link>
        </div>
      </div>
    );
  }
  return <EventoTicketView data={state.data} slug={slug} qrMarkup={qrMarkup} />;
}
