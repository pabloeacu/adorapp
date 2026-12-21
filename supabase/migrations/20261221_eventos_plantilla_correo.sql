-- Motor de eventos reutilizable — plantilla de correo GENÉRICA de la entrada.
-- event_register encola con template_slug = config.email_template (default 'evento-entrada').
-- Usa body_html completo con las variables que arma event_register:
--   texto: {{nombre}} {{grupo}} {{ticket_url}} {{titulo}} {{fecha}} {{lugar}} (ya escapadas)
--   color (theme-aware, hex saneado en origen): {{c_bg}} {{c_panel_a}} {{c_panel_b}}
--          {{c_accent}} {{c_accent_bright}} {{c_accent_deep}} {{c_cream}} {{c_muted}} {{c_faint}}
-- Así el correo respeta la MISMA paleta que la landing del evento (como el preview del editor).

INSERT INTO public.email_templates (slug, descripcion, asunto, from_label, activo, color_acento, mostrar_logo, body_html)
VALUES (
  'evento-entrada',
  'Entrada con QR de un evento (motor de eventos genérico, theme-aware).',
  '¡Tu entrada está lista! 🎟️',
  'adorapp',
  true,
  '#d9b45a',
  false,
  $html$<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:{{c_bg}};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{{c_bg}};">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:linear-gradient(180deg, {{c_panel_a}}, {{c_panel_b}});border:1px solid {{c_accent}}47;border-radius:18px;overflow:hidden;">
  <tr><td style="padding:34px 30px 8px;text-align:center;font-family:Georgia,'Times New Roman',serif;">
    <div style="font-size:12px;letter-spacing:.34em;text-transform:uppercase;color:{{c_accent_deep}};">Tu entrada</div>
    <div style="font-size:26px;color:{{c_cream}};margin-top:10px;font-weight:bold;line-height:1.2;">{{titulo}}</div>
  </td></tr>
  <tr><td style="padding:14px 30px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;color:{{c_muted}};font-size:15px;line-height:1.6;">
    Hola <strong style="color:{{c_cream}};">{{nombre}}</strong>, reservaste {{grupo}}. Tu entrada con código QR está lista.
  </td></tr>
  <tr><td align="center" style="padding:26px 30px 6px;">
    <a href="{{ticket_url}}" style="display:inline-block;background:linear-gradient(180deg, {{c_accent_bright}}, {{c_accent}});color:#2a1e07;font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:16px;text-decoration:none;padding:15px 30px;border-radius:12px;">Ver mi entrada con QR</a>
  </td></tr>
  <tr><td style="padding:4px 30px 0;text-align:center;font-family:Arial,Helvetica,sans-serif;color:{{c_faint}};font-size:12px;">Guardá este enlace: es tu entrada para la puerta.</td></tr>
  <tr><td style="padding:24px 30px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid {{c_accent}}24;">
      <tr><td style="padding:16px 0 0;font-family:Arial,Helvetica,sans-serif;">
        <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:{{c_faint}};">Cuándo</div>
        <div style="font-size:15px;color:{{c_cream}};margin-top:3px;">{{fecha}}</div>
      </td></tr>
      <tr><td style="padding:12px 0 0;font-family:Arial,Helvetica,sans-serif;">
        <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:{{c_faint}};">Dónde</div>
        <div style="font-size:15px;color:{{c_cream}};margin-top:3px;">{{lugar}}</div>
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:26px 30px 32px;text-align:center;font-family:Arial,Helvetica,sans-serif;color:{{c_faint}};font-size:12px;line-height:1.6;">
    En la puerta escaneamos tu QR o te buscamos por tu código. ¡Te esperamos! 🙌<br><br>
    <span style="letter-spacing:.18em;text-transform:uppercase;color:{{c_faint}};">Powered by <strong style="color:{{c_accent}};">AdorApp</strong></span>
  </td></tr>
</table>
</td></tr></table></body></html>$html$
)
ON CONFLICT (slug) DO UPDATE SET
  asunto = EXCLUDED.asunto, from_label = EXCLUDED.from_label, activo = EXCLUDED.activo,
  color_acento = EXCLUDED.color_acento, mostrar_logo = EXCLUDED.mostrar_logo,
  body_html = EXCLUDED.body_html, descripcion = EXCLUDED.descripcion, updated_at = now();
