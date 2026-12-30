import React, { useMemo, useState } from 'react';
import { CalendarCheck, Check, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { resolveRehearsalConfirm, rehearsalConfirmWindow } from '../../lib/bannerLifetime';
import { useLifetimeTick } from '../../hooks/useLifetimeTick';
import { RehearsalConfirmModal } from '../orders/RehearsalConfirmModal';

const fmtDate = (d) => {
  try {
    return new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('es-AR', {
      weekday: 'long', day: 'numeric', month: 'long',
    });
  } catch {
    return '';
  }
};

// "¿Ensamblaron?" — para el LÍDER de la banda (o pastores si la banda no tiene líder), cuando
// un ensamble ya pasó (+15 min) y sigue sin confirmar. "Sí, ensamblamos" (un toque) o
// "No se concretó" (abre el motivo). Esa confirmación es el ítem de medición del reporte
// mensual. Vive 10 días (bannerLifetime.js) y se va solo al confirmar o al vencer.
export const RehearsalConfirmBanner = ({ member, role }) => {
  const orders = useAppStore((s) => s.orders);
  const members = useAppStore((s) => s.members);
  const bands = useAppStore((s) => s.bands);
  const getBandById = useAppStore((s) => s.getBandById);
  const confirmRehearsal = useAppStore((s) => s.confirmRehearsal);
  const [busyId, setBusyId] = useState(null);
  const [errId, setErrId] = useState(null);
  const [modal, setModal] = useState({ isOpen: false, order: null, bandName: '' });

  const windows = useMemo(
    () => orders
      .filter((o) => (o?.status === 'scheduled' || o?.status === 'completed')
        && o.rehearsalDate && o.rehearsalTime && !o.rehearsalSuspended)
      .map(rehearsalConfirmWindow),
    [orders]
  );
  const nowMs = useLifetimeTick(windows);

  const pending = useMemo(
    () => resolveRehearsalConfirm(orders, member, role, { getBandById, members }, nowMs).slice(0, 2),
    [orders, members, bands, member, role, getBandById, nowMs]
  );
  if (!pending.length) return null;

  const sayYes = async (o) => {
    if (busyId) return;
    setBusyId(o.id);
    setErrId(null);
    const res = await confirmRehearsal(o.id, true, null);
    setBusyId(null);
    // Si falla (p. ej. el orden se suspendió/cambió entre la carga y el toque), avisamos
    // en vez de dejar el banner sin explicación — simétrico con el camino "No se concretó".
    if (!res?.ok) setErrId(o.id);
  };

  return (
    <div className="space-y-3">
      {pending.map((o) => {
        const band = getBandById(o.bandId);
        const busy = busyId === o.id;
        return (
          <div
            key={o.id}
            data-testid="rehearsal-confirm-banner"
            data-order={o.id}
            className="rounded-2xl p-4 sm:p-5 border border-gold-500/25 bg-gradient-to-br from-gold-600/[0.28] via-neutral-900 to-gold-300/[0.10]"
          >
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold-500/15 ring-1 ring-gold-500/25 text-gold-300">
                <CalendarCheck size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gold-100">¿Ensamblaron?</p>
                <p className="text-xs text-neutral-300 mt-0.5 first-letter:uppercase">
                  {fmtDate(o.rehearsalDate)}{o.rehearsalTime ? ` · ${o.rehearsalTime}` : ''}{band?.name ? ` · ${band.name}` : ''}
                </p>
                <p className="text-xs text-neutral-400 mt-1">Confirmá si la banda ensambló. Un toque y listo.</p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => sayYes(o)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 transition-colors disabled:opacity-60"
                  >
                    {busy ? 'Guardando…' : (<><Check size={14} /> Sí, ensamblamos</>)}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setModal({ isOpen: true, order: o, bandName: band?.name || '' })}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/40 hover:bg-rose-500/25 transition-colors disabled:opacity-60"
                  >
                    <X size={14} /> No se concretó
                  </button>
                </div>
                {errId === o.id && (
                  <p className="mt-2 text-xs text-rose-300" data-testid="rehearsal-confirm-error">
                    No se pudo guardar. Probá de nuevo o abrí el orden.
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      })}

      <RehearsalConfirmModal
        order={modal.order}
        bandName={modal.bandName}
        isOpen={modal.isOpen}
        preselect="no"
        onClose={() => setModal({ isOpen: false, order: null, bandName: '' })}
        onDone={() => setModal({ isOpen: false, order: null, bandName: '' })}
      />
    </div>
  );
};
