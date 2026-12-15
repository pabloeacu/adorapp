import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Trophy, Plus, PlayCircle, PauseCircle, Sparkles, RotateCcw, Trash2, Power, Flame,
  Link2, Copy, ExternalLink, MonitorPlay, QrCode, Download, RefreshCw, Monitor, Check,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { isChunkLoadError, recoverFromStaleChunk } from '../../lib/chunkRecovery';

const PHASES = [
  { key: 'disabled', label: 'Deshabilitado', icon: Power, tone: 'text-gray-400' },
  { key: 'live', label: 'En vivo', icon: PlayCircle, tone: 'text-green-400' },
  { key: 'finished', label: 'Finalizado', icon: Flame, tone: 'text-rose-400' },
];
const REHEARSAL_SEEDS = [1, 2, 3, 4, 5];
const AREA_LABEL = { adoracion: 'Adoración', multimedia: 'Multimedia', sonido: 'Sonido' };
const STATE_BADGE = {
  pending: 'bg-neutral-700 text-gray-300',
  open: 'bg-green-500/15 text-green-300',
  closed: 'bg-amber-500/15 text-amber-300',
  revealed: 'bg-gold-500/20 text-gold-200',
};
const STATE_LABEL = { pending: 'por abrir', open: 'votando', closed: 'cerrada', revealed: 'revelando' };

export function PremiosPanel() {
  const [settings, setSettings] = useState(null);
  const [cats, setCats] = useState([]);
  const [feed, setFeed] = useState(null); // premios_projection_feed (para revisar los buckets activos)
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [newName, setNewName] = useState('');
  const [newSub, setNewSub] = useState('');
  const [qrFor, setQrFor] = useState(null); // slug con QR abierto
  const [qrSvgStr, setQrSvgStr] = useState('');
  const reloadTimer = useRef(0);

  const flash = (m) => { setToast(m); setTimeout(() => setToast(''), 3400); };

  const load = useCallback(async () => {
    const [{ data: s }, { data: c }] = await Promise.all([
      supabase.from('premios_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('premios_categories').select('*').order('sort_order', { ascending: true }),
    ]);
    setSettings(s || null);
    setCats(c || []);
    if (s?.projection_slug) {
      const { data: f } = await supabase.rpc('premios_projection_feed', { p_slug: s.projection_slug });
      setFeed(f && f.ok ? f : null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const sched = () => { clearTimeout(reloadTimer.current); reloadTimer.current = setTimeout(load, 400); };
    const ch = supabase.channel('premios-panel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premios_votes' }, sched)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premios_categories' }, sched)
      .subscribe();
    const iv = setInterval(load, 7000);
    return () => { clearTimeout(reloadTimer.current); clearInterval(iv); supabase.removeChannel(ch); };
  }, [load]);

  const phase = settings?.phase || 'disabled';
  const projectionLink = settings?.projection_slug ? `${window.location.origin}/premios/proyeccion/${settings.projection_slug}` : '';
  const voteLink = (slug) => `${window.location.origin}/premios/c/${slug}`;
  // Pantalla pública FIJA en una consigna (una por premio).
  const catProjectionLink = (slug) => (settings?.projection_slug ? `${window.location.origin}/premios/proyeccion/${settings.projection_slug}/${slug}` : '');
  const activeId = settings?.active_category_id || null;

  const rpc = async (fn, args, okMsg, errMsg) => {
    setBusy(true);
    const { data, error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error || !data?.ok) {
      const raw = (error && error.message) || '';
      if (raw.includes('categoria_en_pantalla')) { flash('No se puede: esa consigna está en la pantalla. Mostrá otra o cerrala primero.'); return null; }
      flash(errMsg || 'No se pudo completar.'); load(); return null;
    }
    if (okMsg) flash(okMsg);
    load();
    return data;
  };

  const setPhase = (p) => rpc('premios_set_phase', { p_phase: p }, `Estado: ${PHASES.find((x) => x.key === p)?.label}.`);
  const addCategory = async () => {
    if (!newName.trim()) return;
    const d = await rpc('premios_upsert_category', { p_payload: { name: newName.trim(), subtitle: newSub.trim() || null } }, 'Consigna creada.');
    if (d) { setNewName(''); setNewSub(''); }
  };
  const setState = (id, state) => rpc('premios_set_category_state', { p_id: id, p_state: state },
    state === 'open' ? 'Votación abierta.' : state === 'closed' ? 'Votación cerrada.' : state === 'revealed' ? '¡A revelar! Usá la pantalla.' : 'Actualizado.');
  const showOnScreen = (id) => rpc('premios_set_active_category', { p_id: id }, 'Puesta en la pantalla.');
  const resetVotes = async (id) => {
    if (!window.confirm('¿Reiniciar esta consigna? Se borran todos sus votos y vuelve a “por abrir”, como si no se hubiera abierto. No se puede deshacer.')) return;
    rpc('premios_reset_category_votes', { p_id: id }, 'Consigna reiniciada: volvió a “por abrir”.');
  };
  const delCategory = async (id) => {
    if (!window.confirm('¿Eliminar esta consigna y sus votos?')) return;
    rpc('premios_delete_category', { p_id: id }, 'Consigna eliminada.');
  };
  const rotateSlug = async () => {
    if (!window.confirm('¿Regenerar el enlace de proyección? El anterior dejará de funcionar.')) return;
    rpc('premios_rotate_slug', {}, 'Enlace de proyección regenerado.');
  };

  const copy = async (text, label) => {
    try { await navigator.clipboard.writeText(text); flash(`${label} copiado.`); }
    catch { flash('No se pudo copiar; seleccioná y copiá a mano.'); }
  };
  const toggleQr = async (slug) => {
    if (qrFor === slug) { setQrFor(null); return; }
    try {
      const { qrSvg } = await import('../../lib/qr');
      setQrSvgStr(qrSvg(voteLink(slug), { fg: '#09070c', bg: '#ffffff', margin: 4 }));
      setQrFor(slug);
    } catch (err) {
      if (isChunkLoadError(err) && recoverFromStaleChunk()) return;
      flash('No se pudo generar el QR.');
    }
  };
  const downloadBlob = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const downloadQrPng = (slug) => {
    if (!qrSvgStr) return;
    const img = new Image();
    img.onload = () => {
      const S = 1024; const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, S, S);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, S, S);
      cv.toBlob((blob) => { if (blob) downloadBlob(blob, `Premios-QR-${slug}.png`); }, 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvgStr);
  };

  // Revisión de los buckets de la consigna EN PANTALLA (checkpoint antes de revelar).
  const review = useMemo(() => {
    const a = feed?.active;
    if (!a || a.id !== activeId) return null;
    const src = (a.winners && (a.winners.adoracion || a.winners.multimedia || a.winners.sonido)) ? a.winners : a.buckets;
    const areas = ['adoracion', 'multimedia', 'sonido'].map((slug) => {
      const list = (src && src[slug]) || [];
      const tie = list.length > 1 && list[1].votes === list[0].votes;
      return { slug, winner: list[0] || null, tie, total: list.reduce((x, n) => x + (n.votes || 0), 0) };
    });
    return { name: a.name, state: a.state, voters: a.voters || 0, areas };
  }, [feed, activeId]);

  if (loading) return <div className="text-gray-400 text-sm py-10 text-center">Cargando Premios…</div>;

  return (
    <div className="space-y-4">
      {toast && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-gray-100 text-sm px-4 py-2 rounded-xl ring-1 ring-gold-500/30 shadow-xl">{toast}</div>}

      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-neutral-800 ring-1 ring-gold-500/25"><Trophy className="h-5 w-5 text-gold-300" /></span>
        <div>
          <h1 className="text-xl font-bold text-gray-100">Premios · #AdoraMultiNido</h1>
          <p className="text-sm text-gray-400">Entrega de premios por área (Adoración · Multimedia · Sonido)</p>
        </div>
      </div>

      {/* Estado general */}
      <Card padding="md">
        <div className="text-xs uppercase tracking-wide text-gray-500 mb-2">Estado de los premios</div>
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
        <p className="text-xs text-gray-500 mt-3"><b className="text-gray-300">Deshabilitado</b>: nada público. · <b className="text-gray-300">En vivo</b>: la gente puede votar las consignas que abras. · <b className="text-gray-300">Finalizado</b>: se cierran las páginas de voto.</p>
      </Card>

      {/* Enlace de proyección + ensayo */}
      <Card padding="md">
        <div className="text-xs uppercase tracking-wide text-gray-500 mb-2">Pantalla gigante</div>
        <div className="flex items-center gap-2 flex-wrap">
          <MonitorPlay className="h-4 w-4 text-gold-300 shrink-0" />
          <code className="text-xs text-gray-400 break-all">{projectionLink}</code>
          <button type="button" onClick={() => copy(projectionLink, 'Enlace de proyección')} className="text-gray-400 hover:text-gold-300"><Copy className="h-4 w-4" /></button>
          <a href={projectionLink} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-gold-300"><ExternalLink className="h-4 w-4" /></a>
          <button type="button" onClick={rotateSlug} disabled={busy} className="text-gray-500 hover:text-rose-300 text-xs flex items-center gap-1"><RefreshCw className="h-3.5 w-3.5" /> regenerar</button>
        </div>
        <div className="flex items-center gap-2 flex-wrap pt-2">
          <span className="text-xs text-gray-500">Ensayo (no toca datos):</span>
          {REHEARSAL_SEEDS.map((n) => (
            <a key={n} href={`${projectionLink}?ensayo=${n}`} target="_blank" rel="noreferrer" className="text-xs px-2 py-1 rounded-lg bg-neutral-800/60 text-gray-300 hover:text-gold-200 hover:bg-neutral-700/60">#{n}</a>
          ))}
        </div>
      </Card>

      {/* Revisión de la consigna en pantalla (antes de revelar) */}
      {review && (
        <Card padding="md">
          <div className="flex items-center gap-2 mb-2">
            <Monitor className="h-4 w-4 text-gold-300" />
            <h2 className="text-sm font-semibold text-gray-100">En pantalla: {review.name}</h2>
            <span className={`text-xs px-1.5 py-0.5 rounded ${STATE_BADGE[review.state]}`}>{STATE_LABEL[review.state]}</span>
            <span className="text-xs text-gray-500 ml-auto">{review.voters} {review.voters === 1 ? 'votante' : 'votantes'}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {review.areas.map((a) => (
              <div key={a.slug} className="rounded-lg bg-neutral-800/50 px-3 py-2">
                <div className="text-xs text-gray-500">{AREA_LABEL[a.slug]} · {a.total} {a.total === 1 ? 'voto' : 'votos'}</div>
                {a.winner ? (
                  <div className="text-sm text-gray-100 font-semibold flex items-center gap-1.5 flex-wrap">
                    {a.winner.name} <span className="text-gold-300 text-xs">({a.winner.votes})</span>
                    {a.tie && <span className="text-rose-300 text-[11px] font-normal">· empate, definí vos</span>}
                  </div>
                ) : <div className="text-sm text-gray-500">sin votos</div>}
              </div>
            ))}
          </div>
          <p className="text-xs text-gray-500 mt-2">Revisá los punteros antes de tocar “Revelar”. Al revelar, los 3 ganadores quedan congelados y en la pantalla gigante salen uno por área (el operador avanza con la barra espaciadora).</p>
        </Card>
      )}

      {/* Nueva consigna */}
      <Card padding="md">
        <div className="text-xs uppercase tracking-wide text-gray-500 mb-2">Nueva consigna</div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej.: Mejor compañero/a"
            className="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:border-gold-500/50 outline-none" />
          <input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Subtítulo (opcional)"
            className="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-3 py-2 text-sm text-gray-100 focus:border-gold-500/50 outline-none" />
          <Button onClick={addCategory} disabled={busy || !newName.trim()}><Plus className="h-4 w-4 mr-1" />Agregar</Button>
        </div>
      </Card>

      {/* Consignas */}
      <div className="space-y-2">
        {cats.length === 0 && <div className="text-center text-gray-500 text-sm py-8">Todavía no hay consignas. Creá la primera arriba.</div>}
        {cats.map((c) => {
          const onScreen = activeId === c.id;
          return (
            <Card key={c.id} padding="md" className={onScreen ? 'ring-1 ring-gold-500/40' : ''}>
              <div className="flex items-start gap-3 flex-wrap">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-gray-100">{c.name}</span>
                    <span className={`text-xs px-1.5 py-0.5 rounded ${STATE_BADGE[c.state]}`}>{STATE_LABEL[c.state]}</span>
                    {onScreen && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-gold-500/10 text-gold-300 ring-1 ring-gold-500/20">en pantalla</span>}
                  </div>
                  {c.subtitle && <div className="text-sm text-gray-400 mt-0.5">{c.subtitle}</div>}
                  <div className="mt-2 flex items-center gap-2 flex-wrap text-xs">
                    <Link2 className="h-3.5 w-3.5 text-gold-300" />
                    <code className="text-gray-400 break-all">{voteLink(c.slug)}</code>
                    <button type="button" onClick={() => copy(voteLink(c.slug), 'Enlace de voto')} className="text-gray-400 hover:text-gold-300"><Copy className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => toggleQr(c.slug)} className="text-gray-400 hover:text-gold-300 flex items-center gap-1"><QrCode className="h-3.5 w-3.5" />{qrFor === c.slug ? 'ocultar QR' : 'QR'}</button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 flex-wrap text-xs">
                    <MonitorPlay className="h-3.5 w-3.5 text-gold-300" />
                    <span className="text-gray-500">Pantalla:</span>
                    <code className="text-gray-400 break-all">{catProjectionLink(c.slug)}</code>
                    <button type="button" onClick={() => copy(catProjectionLink(c.slug), 'Pantalla de la consigna')} className="text-gray-400 hover:text-gold-300"><Copy className="h-3.5 w-3.5" /></button>
                    <a href={catProjectionLink(c.slug)} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-gold-300"><ExternalLink className="h-3.5 w-3.5" /></a>
                  </div>
                  {qrFor === c.slug && qrSvgStr && (
                    <div className="flex flex-col items-center gap-2 py-3">
                      <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgStr)}`} alt="QR de la consigna" className="w-48 h-48 rounded-lg bg-white p-2" />
                      <button type="button" onClick={() => downloadQrPng(c.slug)} className="text-xs text-gold-300 hover:text-gold-200 flex items-center gap-1"><Download className="h-3.5 w-3.5" />Descargar QR (PNG)</button>
                    </div>
                  )}
                </div>
              </div>

              {/* Acciones de ciclo de vida */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {c.state === 'pending' && <Button variant="secondary" onClick={() => setState(c.id, 'open')} disabled={busy}><PlayCircle className="h-4 w-4 mr-1" />Abrir votación</Button>}
                {c.state === 'open' && <Button variant="secondary" onClick={() => setState(c.id, 'closed')} disabled={busy}><PauseCircle className="h-4 w-4 mr-1" />Cerrar votación</Button>}
                {c.state === 'closed' && <Button onClick={() => setState(c.id, 'revealed')} disabled={busy}><Sparkles className="h-4 w-4 mr-1" />Revelar ganadores</Button>}
                {(c.state === 'closed' || c.state === 'revealed') && <Button variant="secondary" onClick={() => setState(c.id, 'open')} disabled={busy}><RotateCcw className="h-4 w-4 mr-1" />Reabrir</Button>}
                {!onScreen && <Button variant="ghost" onClick={() => showOnScreen(c.id)} disabled={busy} title="Mostrar en la pantalla"><Monitor className="h-4 w-4" /></Button>}
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" onClick={() => resetVotes(c.id)} disabled={busy} title="Reiniciar (vuelve a “por abrir”)" className="p-2 rounded-lg text-gray-400 hover:bg-neutral-700"><RotateCcw className="h-4 w-4" /></button>
                  <button type="button" onClick={() => delCategory(c.id)} disabled={busy} title="Eliminar" className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/15"><Trash2 className="h-4 w-4" /></button>
                </span>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
