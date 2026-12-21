import { useMemo } from 'react';
import { mergeEventConfig } from '../../pages/evento/eventConfig';

// Vista previa del CORREO de la entrada, con la misma estética/colores del evento.
// Espeja la plantilla `evento-entrada` (body_html theme-aware). Es presentacional:
// recibe los mismos datos que event_register le pasa a la plantilla.
export function EmailPreview({ titulo, fecha, lugar, config, nombre = 'María González', personas = 2 }) {
  const cfg = useMemo(() => mergeEventConfig(config), [config]);
  const th = cfg.theme;
  const grupo = personas > 1 ? `un grupo de ${personas} personas` : 'tu entrada personal';
  const asunto = '¡Tu entrada está lista! 🎟️';

  // Paleta derivada del tema del evento (mismos tokens que la landing).
  const bg = th.bg || '#0a0806';
  const panelA = th.panel2 || th.panel || '#17110a';
  const panelB = th.panel || '#120d07';
  const accent = th.gold || '#d9b45a';
  const accentBright = th.goldBright || '#f0cd72';
  const accentDeep = th.goldDeep || '#a9863c';
  const cream = th.cream || '#f3ecdc';
  const muted = th.muted || '#b7ac93';
  const faint = th.faint || '#7d745f';
  const line = 'rgba(255,255,255,0.08)';

  return (
    <div style={{ background: bg, padding: '18px 10px', minHeight: '100%' }}>
      {/* barra de "cliente de correo" simulada */}
      <div style={{ maxWidth: 560, margin: '0 auto 12px', fontFamily: 'Arial, Helvetica, sans-serif', color: faint, fontSize: 11 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: `1px solid ${line}`, paddingBottom: 8, marginBottom: 4 }}>
          <span>De: <b style={{ color: muted }}>adorapp</b></span>
          <span>para vos</span>
        </div>
        <div style={{ color: cream, fontSize: 13, fontWeight: 'bold' }}>{asunto}</div>
      </div>

      {/* cuerpo del correo (espeja body_html) */}
      <div style={{
        maxWidth: 560, margin: '0 auto', background: `linear-gradient(180deg, ${panelA}, ${panelB})`,
        border: `1px solid ${accent}47`, borderRadius: 18, overflow: 'hidden',
      }}>
        <div style={{ padding: '30px 28px 6px', textAlign: 'center', fontFamily: "Georgia, 'Times New Roman', serif" }}>
          <div style={{ fontSize: 11, letterSpacing: '.34em', textTransform: 'uppercase', color: accentDeep }}>Tu entrada</div>
          <div style={{ fontSize: 23, color: cream, marginTop: 10, fontWeight: 'bold', lineHeight: 1.2 }}>{titulo || 'Tu evento'}</div>
        </div>
        <div style={{ padding: '12px 28px 0', textAlign: 'center', fontFamily: 'Arial, Helvetica, sans-serif', color: muted, fontSize: 14, lineHeight: 1.6 }}>
          Hola <strong style={{ color: cream }}>{nombre}</strong>, reservaste {grupo}. Tu entrada con código QR está lista.
        </div>
        <div style={{ padding: '22px 28px 6px', textAlign: 'center' }}>
          <span style={{
            display: 'inline-block', background: `linear-gradient(180deg, ${accentBright}, ${accent})`,
            color: '#2a1e07', fontFamily: 'Arial, Helvetica, sans-serif', fontWeight: 'bold', fontSize: 15,
            padding: '14px 28px', borderRadius: 12,
          }}>Ver mi entrada con QR</span>
        </div>
        <div style={{ padding: '4px 28px 0', textAlign: 'center', fontFamily: 'Arial, Helvetica, sans-serif', color: faint, fontSize: 12 }}>
          Guardá este enlace: es tu entrada para la puerta.
        </div>
        <div style={{ padding: '22px 28px 0' }}>
          <div style={{ borderTop: `1px solid ${accent}24`, paddingTop: 14 }}>
            <div style={{ fontFamily: 'Arial, Helvetica, sans-serif', marginBottom: 12 }}>
              <div style={{ fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', color: faint }}>Cuándo</div>
              <div style={{ fontSize: 14, color: cream, marginTop: 3 }}>{fecha || '—'}</div>
            </div>
            <div style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
              <div style={{ fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', color: faint }}>Dónde</div>
              <div style={{ fontSize: 14, color: cream, marginTop: 3 }}>{lugar || '—'}</div>
            </div>
          </div>
        </div>
        <div style={{ padding: '22px 28px 28px', textAlign: 'center', fontFamily: 'Arial, Helvetica, sans-serif', color: faint, fontSize: 12, lineHeight: 1.6 }}>
          En la puerta escaneamos tu QR o te buscamos por tu código. ¡Te esperamos! 🙌
          <div style={{ marginTop: 14, letterSpacing: '.18em', textTransform: 'uppercase' }}>
            Powered by <strong style={{ color: accent }}>{cfg.footer.powered || 'AdorApp'}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}

export default EmailPreview;
