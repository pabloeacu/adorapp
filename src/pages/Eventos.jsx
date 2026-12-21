import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Ticket, Users, RefreshCw, Search, CheckCircle2, Clock,
  Mail, Download, Lock, Unlock, Send, Pencil, X, QrCode, ChevronDown, ChevronRight,
  ScanLine, Copy, Power, Link2, FileText, Plus, Settings, Trash2, ExternalLink,
} from 'lucide-react';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { supabase } from '../lib/supabase';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { PageLoader } from '../components/ui/PageLoader';
import { isChunkLoadError, recoverFromStaleChunk } from '../lib/chunkRecovery';
import logoAvivamiento from '../assets/thechosen/logo-avivamiento.png';
import logoCaf from '../assets/thechosen/logo-caf-white.png';
import { PremiosPanel } from '../components/premios/PremiosPanel';
import { EventEditor } from '../components/eventos/EventEditor';

const TZ = 'America/Argentina/Buenos_Aires';
const slugFilename = (s, suffix) => `${(s || 'evento').replace(/[^a-z0-9-]/gi, '')}-${suffix}`;
const fmtDate = (iso) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: TZ }); }
  catch { return '—'; }
};
const norm = (s) => (s || '').toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const EMAIL_CHIP = {
  sent: 'bg-green-500/15 text-green-300',
  pending: 'bg-amber-500/15 text-amber-300',
  failed: 'bg-red-500/15 text-red-300',
  bounced: 'bg-red-500/15 text-red-300',
};
const EMAIL_LABEL = { sent: 'Enviado', pending: 'En cola', failed: 'Falló', bounced: 'Rebotó' };

export function Eventos() {
  useDocumentTitle('Eventos');
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState([]);
  const [slug, setSlug] = useState('');
  const [editing, setEditing] = useState(null); // null | event object | 'new'
  const [ev, setEv] = useState(null);
  const [regs, setRegs] = useState([]);
  const [guestsByReg, setGuestsByReg] = useState({});
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [editEmail, setEditEmail] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [toast, setToast] = useState('');
  const [staff, setStaff] = useState({ loading: true, hasKey: false, enabled: false, key: null });
  const [staffBusy, setStaffBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(null); // 'pdf' | 'xlsx'
  const [tab, setTab] = useState('entradas');        // 'entradas' | 'premios'
  const [loadError, setLoadError] = useState(false);

  // Carga la lista de eventos + el evento seleccionado (selSlug, o el primero).
  const load = useCallback(async (selSlug) => {
    setLoading(true);
    const { data: evList, error: evErr } = await supabase.from('event_events').select('*').order('created_at', { ascending: false });
    // Distinguir "no se pudo cargar" (hipo transitorio) de "no hay eventos": nunca
    // pisar la vista con lista vacía ante un error → mostrar aviso + reintentar.
    if (evErr) { setLoadError(true); setLoading(false); return; }
    setLoadError(false);
    const list = evList || [];
    setEvents(list);
    const use = (selSlug && list.some((e) => e.slug === selSlug)) ? selSlug : (list[0]?.slug || '');
    setSlug(use);
    if (!use) {
      setEv(null); setRegs([]); setGuestsByReg({});
      setStaff({ loading: false, hasKey: false, enabled: false, key: null });
      setLoading(false); return;
    }
    setEv(list.find((e) => e.slug === use) || null);
    const { data: rows, error: rErr } = await supabase.from('event_registrations')
      .select('*').eq('event_slug', use).order('created_at', { ascending: false });
    if (rErr) { setLoadError(true); setLoading(false); return; }
    const regRows = rows || [];
    setRegs(regRows);
    const ids = regRows.map((r) => r.id);
    const gmap = {};
    if (ids.length) {
      const { data: gs } = await supabase.from('event_guests').select('*').in('registration_id', ids);
      (gs || []).forEach((g) => { (gmap[g.registration_id] ||= []).push(g); });
    }
    setGuestsByReg(gmap);
    const { data: st } = await supabase.rpc('event_staff_status', { p_slug: use });
    setStaff({ loading: false, hasKey: !!st?.has_key, enabled: !!st?.enabled, key: st?.key || null });
    setLoading(false);
  }, []);

  const staffLink = staff.key ? `${window.location.origin}/evento/${slug}/control?k=${staff.key}` : '';
  const genStaffKey = async () => {
    setStaffBusy(true);
    const { data, error } = await supabase.rpc('event_staff_key_ensure', { p_slug: slug });
    setStaffBusy(false);
    if (error || !data?.ok) { flash('No se pudo generar el enlace.'); return; }
    setStaff((s) => ({ ...s, hasKey: true, key: data.key, enabled: !!data.enabled }));
  };
  const toggleStaff = async () => {
    const next = !staff.enabled;
    setStaffBusy(true);
    const { data, error } = await supabase.rpc('event_staff_set_enabled', { p_slug: slug, p_enabled: next });
    setStaffBusy(false);
    if (error || !data?.ok) { flash('No se pudo cambiar el estado.'); return; }
    setStaff((s) => ({ ...s, enabled: next }));
    flash(next ? 'Control de acceso ACTIVADO.' : 'Control de acceso DESACTIVADO.');
  };
  const rotateStaffKey = async () => {
    if (!window.confirm('¿Regenerar el enlace? El anterior dejará de funcionar y tendrás que compartir el nuevo con el equipo.')) return;
    setStaffBusy(true);
    const { data, error } = await supabase.rpc('event_staff_rotate', { p_slug: slug });
    setStaffBusy(false);
    if (error || !data?.ok) { flash('No se pudo regenerar.'); return; }
    setStaff((s) => ({ ...s, hasKey: true, key: data.key }));
    flash('Enlace regenerado. Compartí el nuevo.');
  };
  const copyStaffLink = async () => {
    try { await navigator.clipboard.writeText(staffLink); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { flash('No se pudo copiar; seleccioná y copiá el enlace a mano.'); }
  };

  useEffect(() => { load(); }, [load]);

  const flash = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };

  const toggleExpand = (id) => setExpanded((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const stats = useMemo(() => {
    const active = regs.filter((r) => r.status !== 'cancelled');
    const personas = active.reduce((a, r) => a + 1 + (r.acompanantes || 0), 0);
    const ingresados = active.filter((r) => r.checked_in_at).reduce((a, r) => a + 1 + (r.acompanantes || 0), 0);
    return { reservas: active.length, personas, ingresados };
  }, [regs]);

  const filtered = useMemo(() => {
    const nq = norm(q.trim());
    if (!nq) return regs;
    return regs.filter((r) => {
      if (norm(r.nombre).includes(nq) || norm(r.email).includes(nq) ||
        norm(r.ticket_token?.slice(0, 6)).includes(nq) || norm(r.celular).includes(nq)) return true;
      // también matchea por el nombre/correo de un acompañante
      return (guestsByReg[r.id] || []).some((g) =>
        norm(g.nombre).includes(nq) || norm(g.email).includes(nq) || norm(g.celular).includes(nq));
    });
  }, [regs, q, guestsByReg]);

  const toggleOpen = async () => {
    if (!ev) return;
    setBusyId('toggle');
    const { data, error } = await supabase.rpc('event_set_open', { p_slug: slug, p_open: !ev.registration_open });
    setBusyId(null);
    if (error || !data?.ok) { flash('No se pudo cambiar el estado.'); return; }
    setEv((e) => ({ ...e, registration_open: !e.registration_open }));
    setEvents((list) => list.map((x) => (x.slug === slug ? { ...x, registration_open: !x.registration_open } : x)));
    flash(data.open ? 'Inscripciones ABIERTAS.' : 'Inscripciones CERRADAS.');
  };

  const deleteEvent = async () => {
    if (!ev) return;
    if (!window.confirm(`¿Eliminar el evento "${ev.titulo}" y TODAS sus inscripciones? Esta acción no se puede deshacer.`)) return;
    setBusyId('delete');
    const { data, error } = await supabase.rpc('event_delete', { p_slug: slug });
    setBusyId(null);
    if (error || !data?.ok) { flash('No se pudo eliminar el evento.'); return; }
    flash('Evento eliminado.');
    load();
  };

  const checkIn = async (r) => {
    setBusyId(r.id);
    const { data, error } = await supabase.rpc('event_check_in', { p_token: r.ticket_token });
    setBusyId(null);
    if (error || !data?.ok) { flash('No se pudo registrar el ingreso.'); return; }
    setRegs((rs) => rs.map((x) => (x.id === r.id ? { ...x, checked_in_at: data.checked_in_at || new Date().toISOString() } : x)));
    flash(data.already ? `${r.nombre} ya había ingresado.` : `✓ Ingreso de ${r.nombre} registrado.`);
  };

  const resend = async (r, newEmail) => {
    setBusyId(r.id);
    const { data, error } = await supabase.rpc('event_resend', { p_id: r.id, p_new_email: newEmail || null });
    setBusyId(null);
    setEditId(null);
    if (error || !data?.ok) { flash('No se pudo reenviar el correo.'); return; }
    setRegs((rs) => rs.map((x) => (x.id === r.id ? { ...x, email: data.email, email_status: 'pending' } : x)));
    flash(`Correo reencolado a ${data.email}.`);
  };

  // Prepara los logos (dataURL + proporción) para embeberlos en el PDF, achicándolos
  // en un canvas para no inflar el archivo.
  const prepareReportImages = async () => {
    const toData = (src, maxW = 600) => new Promise((resolve) => {
      const im = new Image();
      im.onload = () => {
        const ratio = im.naturalHeight / im.naturalWidth || 1;
        const w = Math.min(maxW, im.naturalWidth || maxW);
        const h = Math.max(1, Math.round(w * ratio));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        try {
          cv.getContext('2d').drawImage(im, 0, 0, w, h);
          resolve({ dataUrl: cv.toDataURL('image/png'), ratio });
        } catch { resolve(null); }
      };
      im.onerror = () => resolve(null);
      im.src = src;
    });
    const [joven, caf] = await Promise.all([toData(logoAvivamiento), toData(logoCaf)]);
    return { joven, caf };
  };

  const downloadBlob = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // PDF "con la onda del evento": tapa + tablero con gráficos + listado completo.
  const exportPdf = async () => {
    if (exporting) return;
    setExporting('pdf');
    try {
      const [{ buildEventPdfBlob }, images] = await Promise.all([
        import('../lib/eventReport'),
        prepareReportImages(),
      ]);
      const blob = await buildEventPdfBlob(ev, regs, guestsByReg, { images });
      downloadBlob(blob, slugFilename(slug, 'reporte.pdf'));
    } catch (err) {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
      flash('No se pudo generar el PDF. Probá de nuevo.');
    } finally {
      setExporting(null);
    }
  };

  // Planilla Excel: una fila por persona (titular + cada acompañante).
  const exportXlsx = async () => {
    if (exporting) return;
    setExporting('xlsx');
    try {
      const { buildEventXlsxBlob } = await import('../lib/eventReport');
      const blob = await buildEventXlsxBlob(regs, guestsByReg);
      downloadBlob(blob, slugFilename(slug, 'inscriptos.xlsx'));
    } catch (err) {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
      flash('No se pudo generar el Excel. Probá de nuevo.');
    } finally {
      setExporting(null);
    }
  };

  if (loading) return <PageLoader />;

  const tabBar = (
    <div className="flex gap-2 mb-5">
      <button
        type="button"
        onClick={() => setTab('entradas')}
        className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${tab === 'entradas' ? 'bg-gold-500/20 text-gold-200 ring-1 ring-gold-500/40' : 'text-gray-400 hover:text-gray-200'}`}
      >
        Entradas
      </button>
      <button
        type="button"
        onClick={() => setTab('premios')}
        className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${tab === 'premios' ? 'bg-gold-500/20 text-gold-200 ring-1 ring-gold-500/40' : 'text-gray-400 hover:text-gray-200'}`}
      >
        Premios
      </button>
    </div>
  );

  // El editor va PRIMERO (antes de la pestaña Premios): mientras se configura un
  // evento, cambiar de pestaña no debe desmontar el editor y descartar el borrador.
  // Es una vista enfocada, sin tabBar; sale por "Volver"/Guardar.
  if (editing) {
    return (
      <div className="max-w-6xl mx-auto px-3 sm:px-4 pb-20">
        <div className="mb-4 pt-1">
          <h1 className="text-xl font-bold text-gray-100">{editing === 'new' ? 'Nuevo evento' : `Configurar · ${editing.titulo}`}</h1>
          <p className="text-sm text-gray-400">Armá la página pública del evento y mirá el preview en vivo.</p>
        </div>
        <EventEditor
          initialEvent={editing === 'new' ? null : editing}
          onSaved={(s) => { setEditing(null); load(s); flash('Evento guardado.'); }}
          onCancel={() => setEditing(null)}
        />
      </div>
    );
  }

  if (tab === 'premios') {
    return (
      <div className="max-w-5xl mx-auto px-3 sm:px-4 pb-20">
        {tabBar}
        <PremiosPanel />
      </div>
    );
  }

  // No se pudo cargar (error transitorio): NO mostrar "no hay eventos" en falso.
  if (loadError) {
    return (
      <div className="max-w-5xl mx-auto px-3 sm:px-4 pb-20">
        {tabBar}
        <Card padding="lg" className="text-center">
          <span className="flex h-12 w-12 mx-auto items-center justify-center rounded-xl bg-neutral-800 ring-1 ring-gold-500/25 mb-3">
            <RefreshCw className="h-6 w-6 text-gold-300" />
          </span>
          <h2 className="text-lg font-bold text-gray-100 mb-1">No pudimos cargar los eventos</h2>
          <p className="text-sm text-gray-400 mb-4">Puede ser un problema momentáneo de conexión. Tus eventos siguen guardados; probá de nuevo.</p>
          <Button onClick={() => load(slug)}><RefreshCw className="h-4 w-4 mr-1" />Reintentar</Button>
        </Card>
      </div>
    );
  }

  // Sin eventos todavía: invitación a crear el primero.
  if (!slug) {
    return (
      <div className="max-w-5xl mx-auto px-3 sm:px-4 pb-20">
        {tabBar}
        <Card padding="lg" className="text-center">
          <span className="flex h-12 w-12 mx-auto items-center justify-center rounded-xl bg-neutral-800 ring-1 ring-gold-500/25 mb-3">
            <Ticket className="h-6 w-6 text-gold-300" />
          </span>
          <h2 className="text-lg font-bold text-gray-100 mb-1">Todavía no hay eventos</h2>
          <p className="text-sm text-gray-400 mb-4">Creá un evento con su página de entradas, QR por correo y control en la puerta.</p>
          <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4 mr-1" />Crear evento</Button>
        </Card>
      </div>
    );
  }

  const publicUrl = `${window.location.origin}/evento/${slug}`;

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-4 pb-20">
      {tabBar}
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-neutral-800 ring-1 ring-gold-500/25 shrink-0">
          <Ticket className="h-5 w-5 text-gold-300" />
        </span>
        <div className="min-w-0 flex-1">
          {events.length > 1 ? (
            <select value={slug} onChange={(e) => load(e.target.value)}
              className="text-xl font-bold text-gray-100 bg-transparent border-0 focus:outline-none cursor-pointer -ml-0.5">
              {events.map((e) => <option key={e.slug} value={e.slug} className="bg-neutral-900">{e.titulo}</option>)}
            </select>
          ) : (
            <h1 className="text-xl font-bold text-gray-100 truncate">{ev?.titulo}</h1>
          )}
          <p className="text-sm text-gray-400">{ev?.fecha_texto || 'Entradas del evento'}</p>
        </div>
      </div>

      {/* Acciones del evento */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Button onClick={() => setEditing(ev)}><Settings className="h-4 w-4 mr-1" />Configurar</Button>
        <Button variant="secondary" onClick={() => setEditing('new')}><Plus className="h-4 w-4 mr-1" />Nuevo evento</Button>
        <a href={publicUrl} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center px-3 py-2 rounded-lg bg-neutral-800 text-gray-200 text-sm hover:bg-neutral-700">
          <ExternalLink className="h-4 w-4 mr-1" />Ver página
        </a>
        <button type="button" onClick={deleteEvent} disabled={busyId === 'delete'}
          className="inline-flex items-center px-3 py-2 rounded-lg text-sm text-gray-500 hover:text-red-400 ml-auto" title="Eliminar evento">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Conteos */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <Card padding="md" className="text-center">
          <Users className="h-5 w-5 text-gold-300 mx-auto mb-1" />
          <div className="text-2xl font-bold text-gray-100">{stats.personas}</div>
          <div className="text-xs text-gray-400">personas</div>
        </Card>
        <Card padding="md" className="text-center">
          <Ticket className="h-5 w-5 text-gold-300 mx-auto mb-1" />
          <div className="text-2xl font-bold text-gray-100">{stats.reservas}</div>
          <div className="text-xs text-gray-400">reservas</div>
        </Card>
        <Card padding="md" className="text-center">
          <CheckCircle2 className="h-5 w-5 text-green-400 mx-auto mb-1" />
          <div className="text-2xl font-bold text-gray-100">{stats.ingresados}</div>
          <div className="text-xs text-gray-400">ingresaron</div>
        </Card>
      </div>

      {/* Controles */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg ${ev?.registration_open ? 'bg-green-500/15 text-green-300' : 'bg-red-500/15 text-red-300'}`}>
          {ev?.registration_open ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          {ev?.registration_open ? 'Inscripciones abiertas' : 'Inscripciones cerradas'}
        </div>
        <Button variant="secondary" onClick={toggleOpen} disabled={busyId === 'toggle'}>
          {ev?.registration_open ? 'Cerrar inscripciones' : 'Abrir inscripciones'}
        </Button>
        <Button variant="secondary" onClick={() => load(slug)}><RefreshCw className="h-4 w-4 mr-1" />Actualizar</Button>
        <Button variant="secondary" onClick={exportPdf} disabled={!!exporting}>
          <FileText className="h-4 w-4 mr-1" />{exporting === 'pdf' ? 'Generando…' : 'PDF del evento'}
        </Button>
        <Button variant="secondary" onClick={exportXlsx} disabled={!!exporting}>
          <Download className="h-4 w-4 mr-1" />{exporting === 'xlsx' ? 'Generando…' : 'Excel'}
        </Button>
      </div>

      {/* Control de acceso en la puerta (enlace para el equipo de puerta) */}
      <Card padding="md" className="mb-4">
        <div className="flex items-center gap-2 mb-2">
          <ScanLine className="h-4 w-4 text-gold-300" />
          <h2 className="text-sm font-semibold text-gray-100">Control de acceso en la puerta</h2>
        </div>
        {staff.loading ? (
          <p className="text-xs text-gray-500">Cargando…</p>
        ) : !staff.hasKey ? (
          <div>
            <p className="text-xs text-gray-400 mb-2">Generá un enlace para que el equipo de puerta escanee las entradas y marque los ingresos, sin cuenta de AdorApp. Podés dárselo a varias personas a la vez.</p>
            <Button variant="secondary" onClick={genStaffKey} disabled={staffBusy}><Link2 className="h-4 w-4 mr-1" />Generar enlace de acceso</Button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-xs px-2 py-1 rounded inline-flex items-center gap-1 ${staff.enabled ? 'bg-green-500/15 text-green-300' : 'bg-neutral-800 text-gray-400'}`}>
                <Power className="h-3 w-3" />{staff.enabled ? 'Activado' : 'Desactivado'}
              </span>
              <Button variant="secondary" onClick={toggleStaff} disabled={staffBusy}>{staff.enabled ? 'Desactivar' : 'Activar'}</Button>
              <Button variant="ghost" onClick={rotateStaffKey} disabled={staffBusy} title="Regenerar enlace"><RefreshCw className="h-4 w-4" /></Button>
            </div>
            <div className="flex items-center gap-2">
              <input readOnly value={staffLink} onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 px-2 py-1.5 rounded bg-neutral-900 border border-neutral-700 text-gray-300 text-xs" />
              <Button variant="secondary" onClick={copyStaffLink}><Copy className="h-4 w-4 mr-1" />{copied ? 'Copiado' : 'Copiar'}</Button>
            </div>
            <p className="text-xs text-gray-500">
              Compartilo SOLO con el equipo de puerta (por WhatsApp). {staff.enabled ? 'Está activo ahora.' : 'Activalo antes del evento.'} Desactivalo o regeneralo cuando termine.
            </p>
          </div>
        )}
      </Card>

      {/* Buscador / check-in */}
      <div className="relative mb-4">
        <Search className="h-4 w-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nombre, email, código o celular (para check-in en la puerta)…"
          className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-neutral-900 border border-neutral-700 text-gray-100 text-sm focus:outline-none focus:border-gold-500/50"
        />
      </div>

      {toast && <div className="mb-3 text-sm text-center text-gold-200 bg-gold-500/10 border border-gold-500/25 rounded-lg py-2 px-3">{toast}</div>}

      {/* Lista */}
      {filtered.length === 0 ? (
        <Card padding="lg" className="text-center text-gray-400">
          {regs.length === 0 ? 'Todavía no hay reservas.' : 'Sin resultados para tu búsqueda.'}
        </Card>
      ) : (
        <div className="space-y-2">
          {filtered.map((r) => {
            const personas = 1 + (r.acompanantes || 0);
            const used = !!r.checked_in_at;
            const cancelled = r.status === 'cancelled';
            const gs = guestsByReg[r.id] || [];
            const isOpen = expanded.has(r.id);
            return (
              <Card key={r.id} padding="md" className={cancelled ? 'opacity-60' : ''}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-gray-100">{r.nombre}</span>
                      <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-neutral-800 text-gold-300">{(r.ticket_token || '').slice(0, 6).toUpperCase()}</span>
                      {gs.length > 0 && (
                        <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-gold-500/10 text-gold-300 ring-1 ring-gold-500/20">titular</span>
                      )}
                      {personas > 1 && <span className="text-xs text-gray-400 inline-flex items-center gap-1"><Users className="h-3 w-3" />{personas} personas</span>}
                      {cancelled && <span className="text-xs text-red-300">cancelada</span>}
                    </div>
                    <div className="mt-1 text-sm text-gray-400 flex items-center gap-2 flex-wrap">
                      {editId === r.id ? (
                        <span className="inline-flex items-center gap-1">
                          <input value={editEmail} onChange={(e) => setEditEmail(e.target.value)}
                            className="px-2 py-1 rounded bg-neutral-900 border border-neutral-700 text-gray-100 text-sm" />
                          <button className="text-green-400" onClick={() => resend(r, editEmail.trim())} title="Guardar y reenviar"><Send className="h-4 w-4" /></button>
                          <button className="text-gray-500" onClick={() => setEditId(null)}><X className="h-4 w-4" /></button>
                        </span>
                      ) : (
                        <>
                          <span className="inline-flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{r.email}</span>
                          <button className="text-gray-500 hover:text-gold-300" onClick={() => { setEditId(r.id); setEditEmail(r.email); }} title="Editar correo"><Pencil className="h-3.5 w-3.5" /></button>
                        </>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-gray-500 flex items-center gap-2 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded ${EMAIL_CHIP[r.email_status] || 'bg-neutral-800 text-gray-400'}`}>{EMAIL_LABEL[r.email_status] || r.email_status}</span>
                      <span>{r.celular}</span>
                      {r.iglesia && <span>· {r.iglesia}</span>}
                      <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{fmtDate(r.created_at)}</span>
                    </div>

                    {/* Acompañantes (dependientes de esta reserva) */}
                    {gs.length > 0 && (
                      <div className="mt-2">
                        <button
                          className="text-xs text-gold-300 inline-flex items-center gap-1 hover:text-gold-200"
                          onClick={() => toggleExpand(r.id)}
                          aria-expanded={isOpen}
                        >
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          {isOpen ? 'Ocultar' : 'Ver'} {gs.length} acompañante{gs.length > 1 ? 's' : ''}
                        </button>
                        {isOpen && (
                          <ul className="mt-1.5 space-y-1 border-l-2 border-gold-500/20 pl-3">
                            {gs.map((g) => (
                              <li key={g.id} className="text-xs text-gray-400">
                                <span className="text-[9px] uppercase tracking-wide text-gray-500 mr-1.5">dependiente</span>
                                <span className="text-gray-200">{g.nombre || '—'}</span>
                                {(g.email || g.celular) ? (
                                  <span className="text-gray-500"> · {[g.email, g.celular].filter(Boolean).join(' · ')}</span>
                                ) : (
                                  <span className="text-gray-600"> · sin datos de contacto</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!cancelled && (
                      used ? (
                        <span className="text-xs text-green-300 inline-flex items-center gap-1"><CheckCircle2 className="h-4 w-4" />Ingresó {fmtDate(r.checked_in_at)}</span>
                      ) : (
                        <Button variant="secondary" onClick={() => checkIn(r)} disabled={busyId === r.id}>
                          <QrCode className="h-4 w-4 mr-1" />Marcar ingreso
                        </Button>
                      )
                    )}
                    {!cancelled && editId !== r.id && (
                      <Button variant="ghost" onClick={() => resend(r)} disabled={busyId === r.id} title="Reenviar correo">
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
