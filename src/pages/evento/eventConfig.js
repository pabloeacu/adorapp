// Motor de eventos reutilizable — esquema de "config" por evento.
// Fuente ÚNICA de la forma del branding/contenido editable de un evento. Lo consume:
//   - La landing pública (EventLandingView) — config desde la base.
//   - El editor del panel — config en BORRADOR, con preview en vivo (mismo componente).
//   - El armador del correo de la entrada (buildTicketEmail) — para que el mail replique la landing.
//
// REGLA DE SEGURIDAD: todo el contenido textual es TEXTO PLANO (React lo escapa al renderizar).
// No hay HTML crudo en la landing → sin riesgo de XSS aunque un pastor pegue cualquier cosa.
// Las imágenes/música son URLs del bucket público 'event-assets'.

// Paleta por defecto: champagne-gold sobre obsidiana (sistema estético vigente de AdorApp).
// Las claves ESPEJAN las variables CSS reales de event.css (.evt) para reutilizar ese CSS
// probado 1:1 — themeToCssVars() las inyecta inline en el contenedor y la landing se re-colorea.
export const DEFAULT_THEME = {
  bg: '#0a0806',        // fondo base
  bg2: '#100c07',       // fondo 2 (degradés)
  panel: '#15110a',     // tarjetas/formulario
  panel2: '#1c160d',    // tarjetas (degradé claro)
  gold: '#d9b45a',      // acento dorado
  goldBright: '#f0cd72',// dorado brillante (títulos/CTA)
  goldDeep: '#a9863c',  // dorado profundo (labels)
  cream: '#f3ecdc',     // texto principal / títulos
  muted: '#b7ac93',     // texto secundario
  faint: '#7d745f',     // texto terciario
};

// Deriva rgba de línea desde el dorado (bordes sutiles), para no pedirle al pastor
// configurar cada borde. Acepta hex #RRGGBB.
function goldRgba(hex, alpha) {
  const h = (typeof hex === 'string' ? hex : '#d9b45a').replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16) || 217;
  const g = parseInt(n.slice(2, 4), 16) || 180;
  const b = parseInt(n.slice(4, 6), 16) || 90;
  return `rgba(${r},${g},${b},${alpha})`;
}

export const FACT_ICONS = ['calendar', 'pin', 'ticket', 'clock', 'info', 'heart', 'star', 'music'];

export const DEFAULT_CONFIG = {
  theme: { ...DEFAULT_THEME },
  // Assets (URLs del bucket event-assets). Vacío = no se muestra.
  hero: { desktop: '', mobile: '', alt: '' },   // imagen principal
  decor: { image: '', opacity: 0.5 },           // imagen alusiva/de fondo (decorativa)
  bg: { image: '', overlay: 0.72 },             // imagen de background a pantalla completa (+ velo oscuro)
  music: { url: '', enabled: true, volume: 0.5 },
  presenta: { logo: '', label: '' },            // "<logo> presenta" (si hay logo o label)
  countdown: { enabled: true, targetIso: '' },  // ISO con huso, p.ej. 2026-10-31T19:30:00-03:00
  copy: {
    kicker: '',                                 // sobre-título
    title: 'Un evento que no te podés perder',  // título grande
    titleEmphasis: '',                          // subcadena del título que va en itálica dorada
    sub: '',                                    // bajada
    lead: 'Reservá tu lugar y te enviamos la entrada con tu código QR al correo.',
    formTitle: 'Reservá tu entrada',
    formNote: 'Te la mandamos a tu correo en minutos.',
    cta: 'Reservar mi entrada',
    ctaSub: 'Recibís tu entrada con QR en el correo',
    fineprint: 'Al reservar aceptás recibir tu entrada por correo. Usamos tus datos solo para este evento.',
    thanksTitle: '¡Listo! Tu entrada está reservada',
    thanksSub: 'Te la enviamos a tu correo. Mostrá el QR en la entrada.',
  },
  facts: [
    { icon: 'calendar', t: 'Cuándo', v: '', small: '' },
    { icon: 'pin', t: 'Dónde', v: '', small: '' },
    { icon: 'ticket', t: 'Entrada', v: 'Gratuita', small: '' },
  ],
  comoOptions: ['Instagram', 'WhatsApp', 'Un amigo o familiar', 'En la iglesia', 'Facebook', 'Otro'],
  footer: { orgLine: '', courtesy: '', powered: 'AdorApp' },
  guests: { allow: true, max: 6 },              // acompañantes
};

// Merge profundo y DEFENSIVO de un config parcial sobre los defaults (tolera null/undefined/
// tipos equivocados viniendo de la base). Nunca muta las entradas. Garantiza una forma completa.
export function mergeEventConfig(partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  const d = DEFAULT_CONFIG;
  const obj = (a, b) => ({ ...a, ...(b && typeof b === 'object' && !Array.isArray(b) ? b : {}) });
  return {
    theme: obj(d.theme, p.theme),
    hero: obj(d.hero, p.hero),
    decor: obj(d.decor, p.decor),
    bg: obj(d.bg, p.bg),
    music: obj(d.music, p.music),
    presenta: obj(d.presenta, p.presenta),
    countdown: obj(d.countdown, p.countdown),
    copy: obj(d.copy, p.copy),
    facts: Array.isArray(p.facts) && p.facts.length
      ? p.facts.slice(0, 6).map((f) => obj({ icon: 'info', t: '', v: '', small: '' }, f))
      : d.facts.map((f) => ({ ...f })),
    comoOptions: Array.isArray(p.comoOptions) && p.comoOptions.length
      ? p.comoOptions.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12)
      : [...d.comoOptions],
    footer: obj(d.footer, p.footer),
    guests: obj(d.guests, p.guests),
  };
}

// Convierte el theme en variables CSS (las MISMAS de event.css) para inyectar inline en el
// contenedor .evt → la landing/preview se recolorea entera sin tocar el CSS. Los bordes y el
// "gold-ghost" se derivan del dorado para que el pastor configure pocos colores.
export function themeToCssVars(theme) {
  const t = { ...DEFAULT_THEME, ...(theme || {}) };
  return {
    '--bg': t.bg,
    '--bg-2': t.bg2,
    '--panel': t.panel,
    '--panel-2': t.panel2,
    '--gold': t.gold,
    '--gold-bright': t.goldBright,
    '--gold-deep': t.goldDeep,
    '--gold-ghost': goldRgba(t.gold, 0.14),
    '--cream': t.cream,
    '--muted': t.muted,
    '--faint': t.faint,
    '--line': goldRgba(t.gold, 0.26),
    '--line-soft': goldRgba(t.gold, 0.12),
  };
}

// Presets de paleta curados (combinaciones de color listas y bonitas). El editor ofrece
// estos + permite ajustar el dorado/acento. Cada preset es un theme completo.
export const THEME_PRESETS = [
  { id: 'oro-obsidiana', label: 'Oro & obsidiana', theme: { ...DEFAULT_THEME } },
  { id: 'noche-azul', label: 'Noche azul', theme: {
    bg: '#070b14', bg2: '#0b1220', panel: '#0e1526', panel2: '#14203a',
    gold: '#6ea8ff', goldBright: '#9cc4ff', goldDeep: '#3f6fb0', cream: '#eaf1ff', muted: '#9fb2d4', faint: '#6a7fa6' } },
  { id: 'esmeralda', label: 'Esmeralda', theme: {
    bg: '#06100c', bg2: '#0a1813', panel: '#0c1a14', panel2: '#12271d',
    gold: '#5fd6a0', goldBright: '#92e9c2', goldDeep: '#3a9770', cream: '#e6f5ee', muted: '#a0c6b5', faint: '#688a7b' } },
  { id: 'vino', label: 'Vino & rosa', theme: {
    bg: '#120408', bg2: '#1c080e', panel: '#1a0a10', panel2: '#2a1018',
    gold: '#e58fa6', goldBright: '#f4b3c4', goldDeep: '#b05a71', cream: '#f8e9ee', muted: '#d0a7b2', faint: '#95707b' } },
  { id: 'purpura', label: 'Púrpura real', theme: {
    bg: '#0b0714', bg2: '#140c22', panel: '#140d26', panel2: '#201433',
    gold: '#b48cf0', goldBright: '#cfb3f8', goldDeep: '#7d5bb0', cream: '#efe9f8', muted: '#b9abd4', faint: '#8575a6' } },
];

// Parte un título en [antes, énfasis, después] según `titleEmphasis` (primera coincidencia,
// sin distinguir may/min). Devuelve el título entero como "antes" si no hay énfasis o no matchea.
// Todo plano → el que renderiza solo envuelve la parte "énfasis" en <em>, sin HTML del usuario.
export function splitTitleEmphasis(title, emphasis) {
  const full = typeof title === 'string' ? title : '';
  const emp = typeof emphasis === 'string' ? emphasis.trim() : '';
  if (!emp) return [full, '', ''];
  const i = full.toLowerCase().indexOf(emp.toLowerCase());
  if (i < 0) return [full, '', ''];
  return [full.slice(0, i), full.slice(i, i + emp.length), full.slice(i + emp.length)];
}

// Tiempo restante hasta targetIso (o null si no hay/está deshabilitado). nowMs se inyecta
// (regla de pureza: nada de Date.now() en render — el componente pasa su reloj).
export function countdownParts(targetIso, nowMs) {
  if (!targetIso) return null;
  const target = Date.parse(targetIso);
  if (Number.isNaN(target)) return null;
  const diff = target - nowMs;
  if (diff <= 0) return { today: true };
  return {
    today: false,
    d: Math.floor(diff / 864e5),
    h: String(Math.floor((diff % 864e5) / 36e5)).padStart(2, '0'),
    m: String(Math.floor((diff % 36e5) / 6e4)).padStart(2, '0'),
  };
}
