import React, { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { useAppStore } from '../../stores/appStore';

// Motivos rápidos cuando el ensamble NO se concretó (más "Otro motivo" con texto libre).
// El backend guarda texto libre saneado; no hay un espejo estricto JS↔SQL.
export const NOT_DONE_REASONS = ['No llegó un músico', 'No se abrió la iglesia', 'Otro motivo'];

const fmtEns = (order) => {
  if (!order?.rehearsalDate) return 'este ensamble';
  let d = '';
  try {
    d = new Date(`${String(order.rehearsalDate).slice(0, 10)}T00:00:00`).toLocaleDateString('es-AR', {
      weekday: 'long', day: 'numeric', month: 'long',
    });
  } catch { d = ''; }
  return `el ${d}${order.rehearsalTime ? ` a las ${order.rehearsalTime}` : ''}`;
};

// Confirmar si el ensamble se concretó: "Sí, ensamblamos" (un toque) o "No se concretó" +
// motivo opcional. Escribe por la RPC confirm_order_rehearsal (store). `preselect='no'`
// arranca directo en el paso de motivo (lo usa el botón "No" del banner del Inicio).
export const RehearsalConfirmModal = ({ order, bandName, isOpen, onClose, onDone, preselect = null }) => {
  const confirmRehearsal = useAppStore((s) => s.confirmRehearsal);
  const [step, setStep] = useState('ask');   // 'ask' | 'reason'
  const [reasonSel, setReasonSel] = useState('');
  const [reasonText, setReasonText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setStep(preselect === 'no' ? 'reason' : 'ask');
    setReasonSel('');
    setReasonText('');
    setBusy(false);
    setError('');
  }, [isOpen, order?.id, preselect]);

  if (!order) return null;

  const submit = async (happened, reason) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await confirmRehearsal(order.id, happened, reason);
    setBusy(false);
    if (res?.ok) {
      onDone?.({ happened, reason: (reason || '').trim() || null });
      onClose();
    } else {
      setError('No se pudo guardar. Probá de nuevo.');
    }
  };

  const saveNo = () => {
    const isOtro = reasonSel === 'Otro motivo';
    const reason = isOtro ? reasonText : reasonSel;
    submit(false, reason || null);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="¿Ensamblaron?"
      size="md"
      footer={step === 'reason' ? (
        <>
          <Button variant="secondary" onClick={() => (preselect === 'no' ? onClose() : setStep('ask'))} disabled={busy}>
            {preselect === 'no' ? 'Cancelar' : 'Volver'}
          </Button>
          <Button variant="danger" onClick={saveNo} disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar «no se concretó»'}
          </Button>
        </>
      ) : (
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cerrar</Button>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-gray-300">
          ¿La banda{bandName ? ` ${bandName}` : ''} <strong>ensambló</strong> {fmtEns(order)}?
        </p>

        {step === 'ask' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => submit(true, null)}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 transition-colors disabled:opacity-60"
            >
              <Check size={20} /> Sí, ensamblamos
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setStep('reason')}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/40 hover:bg-rose-500/25 transition-colors disabled:opacity-60"
            >
              <X size={20} /> No se concretó
            </button>
          </div>
        )}

        {step === 'reason' && (
          <div className="space-y-3">
            <p className="text-xs text-gray-400 font-medium uppercase">¿Por qué no se concretó? (opcional)</p>
            <div className="flex flex-wrap gap-2">
              {NOT_DONE_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={reasonSel === r}
                  onClick={() => setReasonSel(r)}
                  className={`px-3.5 py-2 rounded-full text-sm border transition-colors ${
                    reasonSel === r
                      ? 'bg-gold-500/20 border-gold-400 text-gold-100'
                      : 'bg-neutral-800 border-neutral-700 text-gray-300 hover:border-gold-500/40'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            {reasonSel === 'Otro motivo' && (
              <textarea
                className="w-full h-20 bg-neutral-800 border border-neutral-700 rounded-xl px-4 py-3 resize-none focus:outline-none focus:ring-2 focus:ring-gold-500/40"
                placeholder="Contanos brevemente qué pasó…"
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                maxLength={200}
              />
            )}
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-sm">{error}</div>
        )}
      </div>
    </Modal>
  );
};
