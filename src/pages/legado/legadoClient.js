// Cliente RPC de la isla LEGADO 2026. Usa el cliente público de Supabase (anon):
// las páginas públicas NO bootean la app ni requieren sesión. Toda escritura/lectura
// pública pasa por RPC SECURITY DEFINER (legado_submit / legado_projection_feed /
// legado_public_state). Ver supabase/migrations/20261201_legado_backend.sql.
import { supabase } from '../../lib/supabase';

// Fingerprint por-dispositivo (anónimo, SIN datos personales): un id aleatorio en
// localStorage. El server lo HASHEA (md5) antes de guardarlo. Sirve para dedup e
// idempotencia y para el tope por dispositivo. Si localStorage falla (modo privado),
// cae a un id efímero (igual funciona; solo no persiste entre recargas).
export function legadoFingerprint() {
  try {
    let id = localStorage.getItem('legado_fp');
    if (!id) {
      id = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID()
           : 'fp-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      localStorage.setItem('legado_fp', id);
    }
    return id;
  } catch {
    return 'fp-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
}

// Mensajes amables por código de error del server (los RAISE de legado_submit).
const SUBMIT_ERRORS = {
  deshabilitado:       'La experiencia todavía no está disponible.',
  recepcion_cerrada:   'La recepción de mensajes está cerrada por ahora.',
  mensaje_invalido:    'Escribí un mensaje un poco más largo.',
  limite_por_dispositivo: 'Ya enviaste varios mensajes desde este dispositivo. ¡Gracias!',
  demasiadas_solicitudes: 'Hay muchísima gente enviando ahora. Probá de nuevo en un momento.',
};
function mapSubmitError(err) {
  const raw = (err && (err.message || '')) || '';
  // PostgREST mete el mensaje del RAISE dentro de err.message; buscamos la clave.
  const key = Object.keys(SUBMIT_ERRORS).find((k) => raw.includes(k));
  if (key) return SUBMIT_ERRORS[key];
  if (err && err.code === 'PT429') return SUBMIT_ERRORS.demasiadas_solicitudes;
  return 'No se pudo enviar. Probá de nuevo en un momento.';
}

export async function legadoPublicState() {
  const { data, error } = await supabase.rpc('legado_public_state');
  if (error) return { ok: false, phase: 'disabled', title: 'LEGADO 2026' };
  return data;
}

export async function legadoSubmit({ message, signature, fp }) {
  const { data, error } = await supabase.rpc('legado_submit', {
    p_payload: { message, signature: signature || null, fp },
  });
  if (error) return { ok: false, error: mapSubmitError(error) };
  return data; // { ok:true, id, status, already? }
}

export async function legadoProjectionFeed(slug) {
  const { data, error } = await supabase.rpc('legado_projection_feed', { p_slug: slug });
  // Un error del cliente = red caída/timeout/5xx (NO es "slug inválido"): lo marcamos
  // transitorio para que la proyección siga mostrando lo último y reintente. El slug
  // realmente inválido llega como { ok:false } EN LOS DATOS (sin error), no acá.
  if (error) return { ok: false, transient: true };
  return data; // { ok, phase, title, expressions:[{id,message,signature,featured}] }
}
