-- Motor de eventos reutilizable — plantilla de correo GENÉRICA de la entrada.
-- event_register encola con template_slug = config.email_template (default 'evento-entrada').
-- Usa body_html completo (como la de The Chosen) con las variables que arma event_register:
-- {{nombre}} {{grupo}} {{ticket_url}} {{titulo}} {{fecha}} {{lugar}} (todas ya escapadas en origen).
-- Estética dorada sobre obsidiana (respeta el patrón de la landing por defecto).

INSERT INTO public.email_templates (slug, descripcion, asunto, from_label, activo, color_acento, mostrar_logo, body_html)
VALUES (
  'evento-entrada',
  'Entrada con QR de un evento (motor de eventos genérico).',
  '¡Tu entrada está lista! 🎟️',
  'adorapp',
  true,
  '#d9b45a',
  false,
  $html$<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0a0806;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a0806;">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:linear-gradient(180deg,#17110a,#120d07);border:1px solid rgba(217,180,90,.28);border-radius:18px;overflow:hidden;">
  <tr><td style="padding:34px 30px 8px;text-align:center;font-family:Georgia,'Times New Roman',serif;">
    <div style="font-size:12px;letter-spacing:.34em;text-transform:uppercase;color:#a9863c;">Tu entrada</div>
    <div style="font-size:26px;color:#f3ecdc;margin-top:10px;font-weight:bold;line-height:1.2;">{{titulo}}</div>
  </td></tr>
  <tr><td style="padding:14px 30px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;color:#b7ac93;font-size:15px;line-height:1.6;">
    Hola <strong style="color:#f3ecdc;">{{nombre}}</strong>, reservaste {{grupo}}. Tu entrada con código QR está lista.
  </td></tr>
  <tr><td align="center" style="padding:26px 30px 6px;">
    <a href="{{ticket_url}}" style="display:inline-block;background:linear-gradient(180deg,#f0cd72,#d9b45a);color:#2a1e07;font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:16px;text-decoration:none;padding:15px 30px;border-radius:12px;">Ver mi entrada con QR</a>
  </td></tr>
  <tr><td style="padding:4px 30px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;color:#7d745f;font-size:12px;">Guardá este enlace: es tu entrada para la puerta.</td></tr>
  <tr><td style="padding:24px 30px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid rgba(217,180,90,.14);">
      <tr><td style="padding:16px 0 0;font-family:Arial,Helvetica,sans-serif;">
        <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#7d745f;">Cuándo</div>
        <div style="font-size:15px;color:#f3ecdc;margin-top:3px;">{{fecha}}</div>
      </td></tr>
      <tr><td style="padding:12px 0 0;font-family:Arial,Helvetica,sans-serif;">
        <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#7d745f;">Dónde</div>
        <div style="font-size:15px;color:#f3ecdc;margin-top:3px;">{{lugar}}</div>
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:26px 30px 32px;text-align:center;font-family:Arial,Helvetica,sans-serif;color:#7d745f;font-size:12px;line-height:1.6;">
    En la puerta escaneamos tu QR o te buscamos por tu código. ¡Te esperamos! 🙌<br><br>
    <span style="letter-spacing:.18em;text-transform:uppercase;color:#7d745f;">Powered by <strong style="color:#d9b45a;">AdorApp</strong></span>
  </td></tr>
</table>
</td></tr></table></body></html>$html$
)
ON CONFLICT (slug) DO UPDATE SET
  asunto = EXCLUDED.asunto, from_label = EXCLUDED.from_label, activo = EXCLUDED.activo,
  color_acento = EXCLUDED.color_acento, mostrar_logo = EXCLUDED.mostrar_logo,
  body_html = EXCLUDED.body_html, descripcion = EXCLUDED.descripcion, updated_at = now();
