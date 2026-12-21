import { useCallback, useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  Image as ImageIcon, Music, Trash2, Loader2, Smartphone, Monitor, Save, X, Upload,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Button } from '../ui/Button';
import {
  mergeEventConfig, DEFAULT_THEME, THEME_PRESETS, FACT_ICONS,
} from '../../pages/evento/eventConfig';
import { EventoLandingView } from '../../pages/evento/EventoLanding';
import { EventoTicketView } from '../../pages/evento/EventoTicket';
import { qrSvg } from '../../lib/qr';
import EmailPreview from './EmailPreview';
import '../../pages/evento/fonts.css';
import '../../pages/evento/evento.css';

// ---- helpers de color: derivan una paleta cohesiva desde 1 color base ----
const clampByte = (n) => Math.max(0, Math.min(255, Math.round(n)));
function hexToRgb(h) {
  const s = (h || '#000000').replace('#', '');
  const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
}
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((x) => clampByte(x).toString(16).padStart(2, '0')).join('');
function lighten(hex, amt) { const [r, g, b] = hexToRgb(hex); return rgbToHex(r + (255 - r) * amt, g + (255 - g) * amt, b + (255 - b) * amt); }
function darken(hex, amt) { const [r, g, b] = hexToRgb(hex); return rgbToHex(r * (1 - amt), g * (1 - amt), b * (1 - amt)); }
const deriveBg = (hex) => ({ bg: hex, bg2: lighten(hex, 0.04), panel: lighten(hex, 0.08), panel2: lighten(hex, 0.12) });
const deriveGold = (hex) => ({ gold: hex, goldBright: lighten(hex, 0.18), goldDeep: darken(hex, 0.24) });
const deriveCream = (hex) => ({ cream: hex, muted: darken(hex, 0.26), faint: darken(hex, 0.46) });

// ---- campos reutilizables ----
const inputCls = 'w-full px-3 py-2 rounded-lg bg-neutral-900 border border-neutral-700 text-gray-100 text-sm focus:outline-none focus:border-gold-500/50';
const labelCls = 'block text-[11px] uppercase tracking-wide text-gray-400 mb-1 font-semibold';

function Field({ label, value, onChange, placeholder, type = 'text', maxLength }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <input type={type} className={inputCls} value={value ?? ''} placeholder={placeholder}
        maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
      <h3 className="text-sm font-semibold text-gold-200 mb-3">{title}</h3>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

const ACCEPT = { image: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml', audio: 'audio/mpeg,audio/mp3,audio/ogg,audio/wav' };

function AssetRow({ label, kind, accept, url, onUrl, hint, uploading, onPick, canUpload = true }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="flex items-center gap-2">
        {url ? (
          accept === ACCEPT.audio
            ? <Music className="h-9 w-9 text-gold-300 shrink-0" />
            : <img src={url} alt="" className="h-10 w-10 rounded object-cover border border-neutral-700 shrink-0" />
        ) : (
          <span className="h-10 w-10 rounded border border-dashed border-neutral-700 grid place-items-center shrink-0">
            <ImageIcon className="h-4 w-4 text-gray-600" />
          </span>
        )}
        <label className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-800 text-gray-200 text-xs ${canUpload ? 'cursor-pointer hover:bg-neutral-700' : 'opacity-50 cursor-not-allowed pointer-events-none'}`}>
          {uploading === kind ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          {url ? 'Cambiar' : 'Subir'}
          <input type="file" accept={accept} className="hidden" disabled={!canUpload}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; onPick(kind, f, onUrl); }} />
        </label>
        {url ? (
          <button type="button" className="text-gray-500 hover:text-red-400" title="Quitar" onClick={() => onUrl('')}>
            <Trash2 className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {hint ? <p className="text-[11px] text-gray-500 mt-1">{hint}</p> : null}
    </div>
  );
}

export function EventEditor({ initialEvent, onSaved, onCancel }) {
  const isNew = !initialEvent;
  const [slug, setSlug] = useState(initialEvent?.slug || '');
  const [titulo, setTitulo] = useState(initialEvent?.titulo || '');
  const [fecha, setFecha] = useState(initialEvent?.fecha_texto || '');
  const [lugar, setLugar] = useState(initialEvent?.lugar_texto || '');
  const [registrationOpen, setRegistrationOpen] = useState(initialEvent ? !!initialEvent.registration_open : true);
  const [config, setConfig] = useState(() => mergeEventConfig(initialEvent?.config));
  const [previewMode, setPreviewMode] = useState('mobile'); // mobile | desktop
  const [previewView, setPreviewView] = useState('pagina'); // pagina | entrada | correo
  const [uploading, setUploading] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [previewNow] = useState(() => Date.now());

  // merge inmutable de una rama de config
  const patch = useCallback((branch, obj) => {
    setConfig((c) => ({ ...c, [branch]: { ...c[branch], ...obj } }));
  }, []);
  const setFact = (i, key, val) => setConfig((c) => ({
    ...c, facts: c.facts.map((f, idx) => (idx === i ? { ...f, [key]: val } : f)),
  }));

  const uploadAsset = async (kind, file, onUrl) => {
    if (!file) return;
    // Frontera real (no solo la UI): sin identificador no se sube, para no dejar
    // assets huérfanos en una carpeta compartida 'nuevo/' que se pisan entre eventos.
    if (!(slug || '').trim()) { setError('Poné primero el identificador del evento para subir archivos.'); return; }
    const folder = (slug || '').replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'nuevo';
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const path = `${folder}/${kind}-${file.size}-${file.lastModified || 0}.${ext}`;
    setError(''); setUploading(kind);
    const { error: upErr } = await supabase.storage.from('event-assets').upload(path, file, { cacheControl: '3600', upsert: true });
    setUploading('');
    if (upErr) { setError(`No se pudo subir el archivo (${upErr.message}).`); return; }
    const { data } = supabase.storage.from('event-assets').getPublicUrl(path);
    onUrl(data.publicUrl);
  };

  const previewWidth = previewMode === 'mobile' ? 390 : 760;

  const canUpload = !!(slug || '').trim();

  // Datos de ejemplo para previsualizar la ENTRADA y el CORREO con los datos/colores del evento.
  const sampleTicket = useMemo(() => ({
    config, titulo: titulo || 'Tu evento', fecha, lugar,
    nombre: 'María González', personas: config.guests?.allow !== false ? 2 : 1,
    code: 'AB12CD', status: 'confirmed', checked_in_at: null,
  }), [config, titulo, fecha, lugar]);
  const sampleQr = useMemo(
    () => qrSvg(`${window.location.origin}/evento/${slug || 'preview'}/validar/ejemplo`, { fg: '#0a0806', bg: '#ffffff', margin: 3, ecl: 'M' }),
    [slug],
  );

  const save = async () => {
    setError('');
    if (!(slug || '').trim()) { setError('Poné un identificador (slug) para el evento.'); return; }
    if (titulo.trim().length < 2) { setError('Poné el nombre del evento.'); return; }
    setSaving(true);
    const { data, error: rpcErr } = await supabase.rpc('event_save_config', {
      p_slug: slug, p_titulo: titulo, p_fecha: fecha, p_lugar: lugar,
      p_config: config, p_registration_open: registrationOpen, p_closes_at: null, p_capacity: null,
    });
    setSaving(false);
    if (rpcErr || !data?.ok) {
      const raw = (rpcErr?.message || '').toLowerCase();
      if (raw.includes('slug_invalido')) setError('El identificador tiene que tener 3+ letras/números (podés usar guiones).');
      else if (raw.includes('titulo')) setError('Poné el nombre del evento.');
      else if (rpcErr?.code === '42501' || raw.includes('no_autorizado')) setError('Solo un pastor puede guardar eventos.');
      else setError('No se pudo guardar. Probá de nuevo.');
      return;
    }
    onSaved?.(data.slug);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] gap-5">
      {/* ---- Columna de edición ---- */}
      <div className="space-y-4 order-2 lg:order-1">
        <Section title="Identidad del evento">
          <Field label="Nombre del evento" value={titulo} onChange={setTitulo} placeholder="Noche de Adoración" maxLength={120} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Identificador (link)</label>
              <input className={inputCls} value={slug} disabled={!isNew}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="noche-adoracion" />
              <p className="text-[11px] text-gray-500 mt-1">{isNew ? 'Será el link: /evento/' + (slug || 'tu-evento') : 'No se puede cambiar.'}</p>
            </div>
            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 text-sm text-gray-200 cursor-pointer select-none">
                <input type="checkbox" className="h-4 w-4 accent-gold-500" checked={registrationOpen} onChange={(e) => setRegistrationOpen(e.target.checked)} />
                Inscripciones abiertas
              </label>
            </div>
          </div>
          <Field label="Fecha (texto visible)" value={fecha} onChange={setFecha} placeholder="Sábado 31 de enero · 20:00 hs" maxLength={120} />
          <Field label="Lugar (texto visible)" value={lugar} onChange={setLugar} placeholder="Auditorio CAF · San Lorenzo 2738" maxLength={160} />
        </Section>

        <Section title="Colores">
          <div className="flex flex-wrap gap-2">
            {THEME_PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => patch('theme', p.theme)}
                className="px-3 py-1.5 rounded-lg text-xs border border-neutral-700 hover:border-gold-500/50 flex items-center gap-2"
                style={{ background: p.theme.bg, color: p.theme.cream }}>
                <span className="h-3 w-3 rounded-full" style={{ background: p.theme.gold }} />
                {p.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[
              { k: 'bg', label: 'Fondo', derive: deriveBg },
              { k: 'gold', label: 'Acento', derive: deriveGold },
              { k: 'cream', label: 'Texto', derive: deriveCream },
            ].map((c) => (
              <div key={c.k}>
                <label className={labelCls}>{c.label}</label>
                <input type="color" className="h-9 w-full rounded-lg bg-neutral-900 border border-neutral-700 cursor-pointer"
                  value={config.theme[c.k] || DEFAULT_THEME[c.k]}
                  onChange={(e) => patch('theme', c.derive(e.target.value))} />
              </div>
            ))}
          </div>
        </Section>

        <Section title="Imágenes y música">
          <AssetRow label="Imagen principal (hero)" kind="hero" uploading={uploading} canUpload={canUpload} onPick={uploadAsset} accept={ACCEPT.image} url={config.hero.desktop}
            onUrl={(u) => patch('hero', { desktop: u })} hint="Se muestra arriba de todo. Horizontal, buena resolución." />
          <AssetRow label="Logo (quién presenta)" kind="logo" uploading={uploading} canUpload={canUpload} onPick={uploadAsset} accept={ACCEPT.image} url={config.presenta.logo}
            onUrl={(u) => patch('presenta', { logo: u })} hint="Redondo, sobre fondo transparente queda mejor." />
          <AssetRow label="Imagen alusiva (decorativa)" kind="decor" uploading={uploading} canUpload={canUpload} onPick={uploadAsset} accept={ACCEPT.image} url={config.decor.image}
            onUrl={(u) => patch('decor', { image: u })} hint="Opcional. Aparece tenue de fondo (como una marca de agua)." />
          <AssetRow label="Imagen de fondo (full)" kind="bg" uploading={uploading} canUpload={canUpload} onPick={uploadAsset} accept={ACCEPT.image} url={config.bg.image}
            onUrl={(u) => patch('bg', { image: u })} hint="Opcional. Cubre toda la página con un velo oscuro encima." />
          <AssetRow label="Música de fondo" kind="music" uploading={uploading} canUpload={canUpload} onPick={uploadAsset} accept={ACCEPT.audio} url={config.music.url}
            onUrl={(u) => patch('music', { url: u })} hint="Opcional. Suena suave al abrir (se puede silenciar)." />
          {!canUpload ? <p className="text-[11px] text-amber-300/80">Poné primero el identificador para poder subir archivos.</p> : null}
        </Section>

        <Section title="Textos">
          <Field label="Sobre-título (kicker)" value={config.copy.kicker} onChange={(v) => patch('copy', { kicker: v })} placeholder="Encuentro de jóvenes" maxLength={80} />
          <Field label="Título grande" value={config.copy.title} onChange={(v) => patch('copy', { title: v })} placeholder="Una noche para encontrarte con Él" maxLength={140} />
          <Field label="Parte en itálica (del título)" value={config.copy.titleEmphasis} onChange={(v) => patch('copy', { titleEmphasis: v })} placeholder="con Él" maxLength={80} />
          <Field label="Bajada" value={config.copy.sub} onChange={(v) => patch('copy', { sub: v })} placeholder="Alabanza, palabra y comunión…" maxLength={300} />
          <Field label="Texto sobre el formulario" value={config.copy.lead} onChange={(v) => patch('copy', { lead: v })} maxLength={300} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Título del formulario" value={config.copy.formTitle} onChange={(v) => patch('copy', { formTitle: v })} maxLength={80} />
            <Field label="Nota del formulario" value={config.copy.formNote} onChange={(v) => patch('copy', { formNote: v })} maxLength={120} />
            <Field label="Botón (texto)" value={config.copy.cta} onChange={(v) => patch('copy', { cta: v })} maxLength={60} />
            <Field label="Botón (aclaración)" value={config.copy.ctaSub} onChange={(v) => patch('copy', { ctaSub: v })} maxLength={80} />
          </div>
          <Field label="Letra chica" value={config.copy.fineprint} onChange={(v) => patch('copy', { fineprint: v })} maxLength={200} />
        </Section>

        <Section title="Datos del evento (3 recuadros)">
          {config.facts.map((f, i) => (
            <div key={i} className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 items-end">
              <div>
                <label className={labelCls}>Ícono</label>
                <select className={inputCls} value={f.icon} onChange={(e) => setFact(i, 'icon', e.target.value)}>
                  {FACT_ICONS.map((ic) => <option key={ic} value={ic}>{ic}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <input className={inputCls} value={f.t} placeholder="Título (Cuándo)" onChange={(e) => setFact(i, 't', e.target.value)} maxLength={40} />
                <input className={inputCls} value={f.v} placeholder="Valor (Sábado 31…)" onChange={(e) => setFact(i, 'v', e.target.value)} maxLength={120} />
                <input className={inputCls} value={f.small} placeholder="Detalle chico (opcional)" onChange={(e) => setFact(i, 'small', e.target.value)} maxLength={120} />
              </div>
            </div>
          ))}
        </Section>

        <Section title="Cuenta regresiva y acompañantes">
          <label className="inline-flex items-center gap-2 text-sm text-gray-200 cursor-pointer select-none">
            <input type="checkbox" className="h-4 w-4 accent-gold-500" checked={config.countdown.enabled !== false} onChange={(e) => patch('countdown', { enabled: e.target.checked })} />
            Mostrar cuenta regresiva
          </label>
          {config.countdown.enabled !== false ? (
            <Field label="Fecha y hora del evento (para la cuenta)" type="datetime-local"
              value={isoToLocalInput(config.countdown.targetIso)}
              onChange={(v) => patch('countdown', { targetIso: localInputToIso(v) })} />
          ) : null}
          <label className="inline-flex items-center gap-2 text-sm text-gray-200 cursor-pointer select-none">
            <input type="checkbox" className="h-4 w-4 accent-gold-500" checked={config.guests.allow !== false} onChange={(e) => patch('guests', { allow: e.target.checked })} />
            Permitir acompañantes
          </label>
          {config.guests.allow !== false ? (
            <Field label="Máximo de acompañantes" type="number" value={config.guests.max}
              onChange={(v) => patch('guests', { max: Math.max(1, Math.min(12, parseInt(v, 10) || 1)) })} />
          ) : null}
        </Section>

        <Section title="Pie de página">
          <Field label="Línea de organización" value={config.footer.orgLine} onChange={(v) => patch('footer', { orgLine: v })} placeholder="Organiza Ministerio de Adoración · CAF" maxLength={160} />
          <Field label="Cortesía / aclaración" value={config.footer.courtesy} onChange={(v) => patch('footer', { courtesy: v })} maxLength={160} />
        </Section>

        {error ? <p className="text-sm text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">{error}</p> : null}

        <div className="flex items-center gap-2 pt-1">
          <Button onClick={save} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
            {saving ? 'Guardando…' : (isNew ? 'Crear evento' : 'Guardar cambios')}
          </Button>
          <Button variant="secondary" onClick={onCancel}><X className="h-4 w-4 mr-1" />Cancelar</Button>
        </div>
      </div>

      {/* ---- Columna de PREVIEW en vivo ---- */}
      <div className="order-1 lg:order-2">
        <div className="lg:sticky lg:top-4">
          <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
            <div className="flex gap-1 rounded-lg bg-neutral-900 p-0.5 ring-1 ring-neutral-800">
              {[['pagina', 'Página'], ['entrada', 'Entrada'], ['correo', 'Correo']].map(([k, lbl]) => (
                <button key={k} type="button" onClick={() => setPreviewView(k)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${previewView === k ? 'bg-gold-500/20 text-gold-200' : 'text-gray-500 hover:text-gray-300'}`}>
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={() => setPreviewMode('mobile')} title="Celular"
                className={`p-1.5 rounded-lg ${previewMode === 'mobile' ? 'bg-gold-500/20 text-gold-200' : 'text-gray-500 hover:text-gray-300'}`}>
                <Smartphone className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setPreviewMode('desktop')} title="Escritorio"
                className={`p-1.5 rounded-lg ${previewMode === 'desktop' ? 'bg-gold-500/20 text-gold-200' : 'text-gray-500 hover:text-gray-300'}`}>
                <Monitor className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="rounded-2xl border border-neutral-800 bg-black overflow-hidden" style={{ height: '72vh' }}>
            <div style={{ width: previewWidth, height: '100%', margin: '0 auto', overflowY: 'auto', overflowX: 'hidden' }}>
              {previewView === 'pagina' ? (
                <MemoryRouter>
                  <EventoLandingView
                    config={config}
                    slug={slug || 'preview'}
                    registrationOpen={registrationOpen}
                    preview
                    nowMs={previewNow}
                  />
                </MemoryRouter>
              ) : previewView === 'entrada' ? (
                <MemoryRouter>
                  <EventoTicketView data={sampleTicket} slug={slug || 'preview'} qrMarkup={sampleQr} />
                </MemoryRouter>
              ) : (
                <EmailPreview titulo={titulo} fecha={fecha} lugar={lugar} config={config} />
              )}
            </div>
          </div>
          <p className="text-[11px] text-gray-500 mt-2 text-center">
            {previewView === 'pagina' ? 'Así se ve la página pública. El preview no envía nada.'
              : previewView === 'entrada' ? 'Así ve su entrada con QR cada inscripto (datos de ejemplo).'
                : 'Así llega el correo de la entrada (datos de ejemplo).'}
          </p>
        </div>
      </div>
    </div>
  );
}

// datetime-local <-> ISO con huso de Argentina (-03:00), para la cuenta regresiva.
function isoToLocalInput(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]}T${m[2]}` : '';
}
function localInputToIso(v) {
  if (!v) return '';
  return `${v}:00-03:00`;
}
