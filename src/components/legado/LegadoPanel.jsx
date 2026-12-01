import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Sparkles, Check, X, Star, RotateCcw, Link2, Copy, ExternalLink, MonitorPlay,
  Flag, Download, RefreshCw, Power, PlayCircle, PauseCircle, Flame, Trash2, QrCode,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { matchesSearch } from '../../lib/searchText';
import { isChunkLoadError, recoverFromStaleChunk } from '../../lib/chunkRecovery';
import '../../pages/legado/legado.css'; // reusa el checkbox dorado .lg-check (accent-color no anda por el reset global)

const TZ = 'America/Argentina/Buenos_Aires';
const fmt = (iso) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: TZ }); }
  catch { return '—'; }
};

const PHASES = [
  { key: 'disabled', label: 'Deshabilitada', icon: Power, tone: 'text-gray-400' },
  { key: 'open', label: 'Recepción abierta', icon: PlayCircle, tone: 'text-green-400' },
  { key: 'closed', label: 'Recepción cerrada', icon: PauseCircle, tone: 'text-amber-400' },
  { key: 'finished', label: 'Finalizada', icon: Flame, tone: 'text-rose-400' },
];
const REHEARSAL_SIZES = [10, 30, 50, 100, 300, 500, 1000];

export function LegadoPanel() {
  const [settings, setSettings] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('pending'); // pending|flagged|approved|rejected|all
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [exporting, setExporting] = useState(null);
  const [qr, setQr] = useState('');
  const [showQr, setShowQr] = useState(false);
  const reloadTimer = useRef(0);

  const flash = (m) => { setToast(m); setTimeout(() => setToast(''), 3200); };

  const load = useCallback(async () => {
    const [{ data: s }, { data: r }] = await Promise.all([
      supabase.from('legado_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('legado_expressions').select('*').order('created_at', { ascending: false }),
    ]);
    setSettings(s || null);
    setRows(r || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    // Realtime (RLS → solo pastor) + fallback por sondeo.
    const scheduleReload = () => { clearTimeout(reloadTimer.current); reloadTimer.current = setTimeout(load, 400); };
    const ch = supabase.channel('legado-panel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'legado_expressions' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'legado_settings' }, scheduleReload)
      .subscribe();
    const iv = setInterval(load, 7000);
    return () => { clearTimeout(reloadTimer.current); clearInterval(iv); supabase.removeChannel(ch); };
  }, [load]);

  const counts = useMemo(() => ({
    pending: rows.filter((r) => r.status === 'pending').length,
    approved: rows.filter((r) => r.status === 'approved').length,
    rejected: rows.filter((r) => r.status === 'rejected').length,
    flagged: rows.filter((r) => r.flagged && r.status === 'pending').length,
    featured: rows.filter((r) => r.featured && r.status === 'approved').length,
  }), [rows]);

  const filtered = useMemo(() => {
    let list = rows;
    if (filter === 'pending') list = rows.filter((r) => r.status === 'pending');
    else if (filter === 'flagged') list = rows.filter((r) => r.flagged && r.status === 'pending');
    else if (filter === 'approved') list = rows.filter((r) => r.status === 'approved');
    else if (filter === 'rejected') list = rows.filter((r) => r.status === 'rejected');
    if (q.trim()) list = list.filter((r) => matchesSearch(q, r.message, r.signature));
    // Pendientes: las marcadas (sospechosas) primero.
    if (filter === 'pending' || filter === 'flagged') {
      list = [...list].sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0) || new Date(a.created_at) - new Date(b.created_at));
    }
    return list;
  }, [rows, filter, q]);

  const projectionLink = settings?.projection_slug ? `${window.location.origin}/legado/proyeccion/${settings.projection_slug}` : '';
  const publicLink = `${window.location.origin}/legado`;

  const setPhase = async (p) => {
    setBusy(true);
    const { data, error } = await supabase.rpc('legado_set_phase', { p_phase: p });
    setBusy(false);
    if (error || !data?.ok) { flash('No se pudo cambiar el estado.'); return; }
    setSettings((s) => ({ ...s, phase: p }));
    flash(`Estado: ${PHASES.find((x) => x.key === p)?.label}.`);
  };

  const moderate = async (row, action) => {
    // Optimista
    setRows((rs) => rs.map((r) => r.id === row.id ? {
      ...r,
      status: action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : action === 'revoke' ? 'pending' : r.status,
      featured: action === 'feature' ? true : action === 'unfeature' || action === 'reject' ? false : r.featured,
    } : r));
    const { data, error } = await supabase.rpc('legado_moderate', { p_id: row.id, p_action: action });
    if (error || !data?.ok) { flash('No se pudo aplicar. Recargando…'); load(); }
  };

  const bulk = async (action) => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('legado_bulk_moderate', { p_ids: ids, p_action: action });
    setBusy(false);
    setSelected(new Set());
    if (error || !data?.ok) { flash('No se pudo aplicar en lote.'); load(); return; }
    flash(`${data.n} ${data.n === 1 ? 'mensaje' : 'mensajes'} · ${action === 'approve' ? 'aprobados' : action === 'reject' ? 'rechazados' : 'actualizados'}.`);
    load();
  };

  const rotateSlug = async () => {
    if (!window.confirm('¿Regenerar el enlace de proyección? El anterior dejará de funcionar y tendrás que reabrir la pantalla con el nuevo.')) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('legado_rotate_slug');
    setBusy(false);
    if (error || !data?.ok) { flash('No se pudo regenerar.'); return; }
    setSettings((s) => ({ ...s, projection_slug: data.slug }));
    flash('Enlace de proyección regenerado.');
  };

  const copy = async (text, label) => {
    try { await navigator.clipboard.writeText(text); flash(`${label} copiado.`); }
    catch { flash('No se pudo copiar; seleccioná y copiá a mano.'); }
  };

  const purgeRejected = async () => {
    if (!window.confirm('¿Borrar definitivamente todas las rechazadas? (libera espacio ante un flood). Las aprobadas y las pendientes no se tocan.')) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('legado_purge_rejected');
    setBusy(false);
    if (error || !data?.ok) { flash('No se pudo vaciar.'); return; }
    flash(`${data.n} rechazada${data.n === 1 ? '' : 's'} borrada${data.n === 1 ? '' : 's'}.`);
    load();
  };

  const toggleQr = async () => {
    if (!showQr && !qr) {
      try {
        const { qrSvg } = await import('../../lib/qr');
        setQr(qrSvg(publicLink, { fg: '#0a0806', bg: '#ffffff', margin: 4 }));
      } catch (err) {
        if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
        flash('No se pudo generar el QR.'); return;
      }
    }
    setShowQr((v) => !v);
  };
  const downloadQrPng = () => {
    if (!qr) return;
    const img = new Image();
    img.onload = () => {
      const S = 1024; const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, S, S);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, S, S);
      cv.toBlob((blob) => { if (blob) downloadBlob(blob, 'LEGADO-2026-QR.png'); }, 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr);
  };

  const toggleSel = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectAllVisible = () => setSelected((s) => {
    const allSel = filtered.every((r) => s.has(r.id)) && filtered.length > 0;
    if (allSel) return new Set();
    return new Set(filtered.map((r) => r.id));
  });

  const downloadBlob = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // Export "recuerdo": planilla con TODO + PDF con los legados aprobados.
  const exportXlsx = async () => {
    if (exporting) return; setExporting('xlsx');
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Legados');
      ws.columns = [
        { header: '#', key: 'n', width: 6 },
        { header: 'Mensaje', key: 'm', width: 60 },
        { header: 'Firma', key: 's', width: 20 },
        { header: 'Estado', key: 'st', width: 12 },
        { header: 'Marcada', key: 'fl', width: 10 },
        { header: 'Motivo', key: 'fr', width: 24 },
        { header: 'Enviada (ART)', key: 'c', width: 18 },
        { header: 'Moderada (ART)', key: 'md', width: 18 },
      ];
      const ordered = [...rows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      ordered.forEach((r, i) => ws.addRow({
        n: i + 1, m: r.message, s: r.signature || '', st: r.status,
        fl: r.flagged ? 'sí' : '', fr: r.flag_reason || '', c: fmt(r.created_at), md: fmt(r.moderated_at),
      }));
      ws.getRow(1).font = { bold: true };
      const buf = await wb.xlsx.writeBuffer();
      downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'LEGADO-2026-legados.xlsx');
    } catch (err) {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
      flash('No se pudo generar la planilla.');
    } finally { setExporting(null); }
  };

  const exportPdf = async () => {
    if (exporting) return; setExporting('pdf');
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      const W = doc.internal.pageSize.getWidth();
      const H = doc.internal.pageSize.getHeight();
      doc.setFillColor(10, 8, 6); doc.rect(0, 0, W, H, 'F');
      doc.setTextColor(255, 196, 90); doc.setFont('helvetica', 'bold'); doc.setFontSize(34);
      doc.text('LEGADO 2026', W / 2, 120, { align: 'center' });
      doc.setFontSize(13); doc.setTextColor(200, 180, 140);
      doc.text('Los legados de nuestros jóvenes · Avivamiento Jóvenes · CAF', W / 2, 146, { align: 'center' });
      const approved = rows.filter((r) => r.status === 'approved').sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      doc.setTextColor(180, 165, 140); doc.setFontSize(11);
      doc.text(`${approved.length} legados proyectados`, W / 2, 168, { align: 'center' });
      let y = 210; const mx = 54;
      doc.setFontSize(12);
      approved.forEach((r) => {
        const lines = doc.splitTextToSize(r.message + (r.signature ? `  — ${r.signature}` : ''), W - mx * 2);
        const blockH = lines.length * 16 + 10;
        if (y + blockH > H - 50) { doc.addPage(); doc.setFillColor(10, 8, 6); doc.rect(0, 0, W, H, 'F'); y = 60; }
        doc.setTextColor(243, 236, 220); doc.setFont('helvetica', 'normal');
        doc.text(lines, mx, y);
        doc.setDrawColor(60, 48, 24); doc.line(mx, y + blockH - 8, W - mx, y + blockH - 8);
        y += blockH;
      });
      doc.save('LEGADO-2026-recuerdo.pdf');
    } catch (err) {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
      flash('No se pudo generar el PDF.');
    } finally { setExporting(null); }
  };

  if (loading) return <div className="text-gray-400 text-sm py-10 text-center">Cargando LEGADO…</div>;

  const phase = settings?.phase || 'disabled';
  const allVisibleSelected = filtered.length > 0 && filtered.every((r) => selected.has(r.id));

  return (
    <div className="space-y-4">
      {toast && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-gray-100 text-sm px-4 py-2 rounded-xl ring-1 ring-gold-500/30 shadow-xl">{toast}</div>}

      {/* Encabezado + ciclo de vida */}
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-neutral-800 ring-1 ring-gold-500/25">
          <Sparkles className="h-5 w-5 text-gold-300" />
        </span>
        <div>
          <h1 className="text-xl font-bold text-gray-100">LEGADO 2026 · La Cápsula del Futuro</h1>
          <p className="text-sm text-gray-400">Moderación de mensajes para la proyección del cierre</p>
        </div>
      </div>

      <Card padding="md">
        <div className="text-xs uppercase tracking-wide text-gray-500 mb-2">Estado de la experiencia</div>
        <div className="flex flex-wrap gap-2">
          {PHASES.map((p) => {
            const Icon = p.icon; const active = phase === p.key;
            return (
              <button key={p.key} type="button" disabled={busy} onClick={() => setPhase(p.key)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold transition ${active ? 'bg-gold-500/20 text-gold-200 ring-1 ring-gold-500/50' : 'bg-neutral-800/60 text-gray-400 hover:text-gray-200'}`}>
                <Icon className={`h-4 w-4 ${active ? 'text-gold-300' : p.tone}`} /> {p.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-gray-500 mt-3">
          <b className="text-gray-300">Deshabilitada</b>: nada público funciona. · <b className="text-gray-300">Abierta</b>: los jóvenes envían. · <b className="text-gray-300">Cerrada</b>: no se reciben más, pero la proyección sigue. · <b className="text-gray-300">Finalizada</b>: se cierran las páginas públicas.
        </p>
      </Card>

      {/* Enlaces */}
      <Card padding="md">
        <div className="text-xs uppercase tracking-wide text-gray-500 mb-2">Enlaces</div>
        <div className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Link2 className="h-4 w-4 text-gold-300 shrink-0" />
            <span className="text-sm text-gray-300">Participación (QR):</span>
            <code className="text-xs text-gray-400 break-all">{publicLink}</code>
            <button type="button" onClick={() => copy(publicLink, 'Enlace de participación')} className="text-gray-400 hover:text-gold-300"><Copy className="h-4 w-4" /></button>
            <button type="button" onClick={toggleQr} className="text-gray-400 hover:text-gold-300 text-xs flex items-center gap-1"><QrCode className="h-4 w-4" />{showQr ? 'ocultar QR' : 'ver QR'}</button>
          </div>
          {showQr && qr && (
            <div className="flex flex-col items-center gap-2 py-2">
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} alt="QR de participación" className="w-44 h-44 rounded-lg bg-white p-2" />
              <button type="button" onClick={downloadQrPng} className="text-xs text-gold-300 hover:text-gold-200 flex items-center gap-1"><Download className="h-3.5 w-3.5" />Descargar QR (PNG)</button>
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <MonitorPlay className="h-4 w-4 text-gold-300 shrink-0" />
            <span className="text-sm text-gray-300">Proyección:</span>
            <code className="text-xs text-gray-400 break-all">{projectionLink}</code>
            <button type="button" onClick={() => copy(projectionLink, 'Enlace de proyección')} className="text-gray-400 hover:text-gold-300"><Copy className="h-4 w-4" /></button>
            <a href={projectionLink} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-gold-300"><ExternalLink className="h-4 w-4" /></a>
            <button type="button" onClick={rotateSlug} disabled={busy} className="text-gray-500 hover:text-rose-300 text-xs flex items-center gap-1"><RefreshCw className="h-3.5 w-3.5" /> regenerar</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <span className="text-xs text-gray-500">Ensayo (sintético, no toca datos reales):</span>
            {REHEARSAL_SIZES.map((n) => (
              <a key={n} href={`${projectionLink}?ensayo=${n}`} target="_blank" rel="noreferrer"
                className="text-xs px-2 py-1 rounded-lg bg-neutral-800/60 text-gray-300 hover:text-gold-200 hover:bg-neutral-700/60">{n}</a>
            ))}
          </div>
        </div>
      </Card>

      {/* Conteos */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { k: 'pending', label: 'por revisar', v: counts.pending, tone: 'text-amber-300' },
          { k: 'flagged', label: 'marcadas', v: counts.flagged, tone: 'text-rose-300' },
          { k: 'approved', label: 'aprobadas', v: counts.approved, tone: 'text-green-300' },
          { k: 'rejected', label: 'rechazadas', v: counts.rejected, tone: 'text-gray-400' },
          { k: 'featured', label: 'destacadas', v: counts.featured, tone: 'text-gold-300' },
        ].map((c) => (
          <Card key={c.k} padding="sm" className="text-center">
            <div className={`text-2xl font-bold ${c.tone}`}>{c.v}</div>
            <div className="text-xs text-gray-500">{c.label}</div>
          </Card>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        {['pending', 'flagged', 'approved', 'rejected', 'all'].map((f) => (
          <button key={f} type="button" onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${filter === f ? 'bg-gold-500/20 text-gold-200 ring-1 ring-gold-500/40' : 'bg-neutral-800/60 text-gray-400 hover:text-gray-200'}`}>
            {({ pending: 'Por revisar', flagged: 'Marcadas', approved: 'Aprobadas', rejected: 'Rechazadas', all: 'Todas' })[f]}
          </button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…"
          className="ml-auto bg-neutral-800/60 text-sm text-gray-200 rounded-lg px-3 py-1.5 border border-neutral-700 focus:border-gold-500/50 outline-none" />
        <Button variant="secondary" onClick={exportXlsx} disabled={!!exporting}><Download className="h-4 w-4 mr-1" />{exporting === 'xlsx' ? '…' : 'Excel'}</Button>
        <Button variant="secondary" onClick={exportPdf} disabled={!!exporting}><Download className="h-4 w-4 mr-1" />{exporting === 'pdf' ? '…' : 'PDF'}</Button>
        {counts.rejected > 0 && (
          <Button variant="secondary" onClick={purgeRejected} disabled={busy}><Trash2 className="h-4 w-4 mr-1" />Vaciar rechazadas ({counts.rejected})</Button>
        )}
      </div>

      {/* Acciones masivas */}
      {(filter === 'pending' || filter === 'flagged') && filtered.length > 0 && (
        <div className="flex items-center gap-2 text-sm">
          <label className="flex items-center gap-2 text-gray-400 cursor-pointer">
            <input type="checkbox" checked={allVisibleSelected} onChange={selectAllVisible} className="lg-check" />
            Seleccionar {filtered.length}
          </label>
          {selected.size > 0 && (
            <>
              <span className="text-gray-500">· {selected.size} seleccionadas</span>
              <button type="button" onClick={() => bulk('approve')} disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border transition-all duration-200 active:scale-95 disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/50 text-green-300 border-green-500/40 bg-green-500/10 hover:bg-green-500/20 hover:border-green-500/60">
                <Check className="h-4 w-4" />Aprobar
              </button>
              <button type="button" onClick={() => bulk('reject')} disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border transition-all duration-200 active:scale-95 disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/50 text-rose-300 border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 hover:border-rose-500/60">
                <X className="h-4 w-4" />Rechazar
              </button>
            </>
          )}
        </div>
      )}

      {/* Lista */}
      <div className="space-y-2">
        {filtered.length === 0 && <div className="text-center text-gray-500 text-sm py-8">No hay mensajes en este filtro.</div>}
        {filtered.map((r) => (
          <Card key={r.id} padding="md" className={r.flagged && r.status === 'pending' ? 'ring-1 ring-rose-500/30' : ''}>
            <div className="flex items-start gap-3">
              {(filter === 'pending' || filter === 'flagged') && (
                <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSel(r.id)} className="lg-check mt-1" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-gray-100 text-[15px] leading-snug break-words">{r.message}</p>
                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
                  {r.signature && <span className="text-gold-300">— {r.signature}</span>}
                  <span className="text-gray-500">{fmt(r.created_at)}</span>
                  {r.featured && <span className="flex items-center gap-1 text-gold-300"><Star className="h-3 w-3 fill-gold-300" />destacada</span>}
                  {r.flagged && <span className="flex items-center gap-1 text-rose-300"><Flag className="h-3 w-3" />{r.flag_reason || 'revisar'}</span>}
                  <span className={`px-1.5 py-0.5 rounded ${r.status === 'approved' ? 'bg-green-500/15 text-green-300' : r.status === 'rejected' ? 'bg-neutral-700 text-gray-400' : 'bg-amber-500/15 text-amber-300'}`}>
                    {r.status === 'approved' ? 'aprobada' : r.status === 'rejected' ? 'rechazada' : 'por revisar'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {r.status !== 'approved' && (
                  <button type="button" title="Aprobar" onClick={() => moderate(r, 'approve')} className="p-2 rounded-lg text-green-400 hover:bg-green-500/15"><Check className="h-4 w-4" /></button>
                )}
                {r.status === 'approved' && (
                  <button type="button" title={r.featured ? 'Quitar destacada' : 'Destacar'} onClick={() => moderate(r, r.featured ? 'unfeature' : 'feature')} className={`p-2 rounded-lg hover:bg-gold-500/15 ${r.featured ? 'text-gold-300' : 'text-gray-400'}`}><Star className={`h-4 w-4 ${r.featured ? 'fill-gold-300' : ''}`} /></button>
                )}
                {r.status !== 'rejected' && (
                  <button type="button" title="Rechazar" onClick={() => moderate(r, 'reject')} className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/15"><X className="h-4 w-4" /></button>
                )}
                {r.status !== 'pending' && (
                  <button type="button" title="Volver a por revisar" onClick={() => moderate(r, 'revoke')} className="p-2 rounded-lg text-gray-400 hover:bg-neutral-700"><RotateCcw className="h-4 w-4" /></button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
