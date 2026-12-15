// Cliente RPC de la isla PREMIOS #AdoraMultiNido. Usa el cliente público de Supabase
// (anon): las páginas públicas NO bootean la app ni requieren sesión. Toda lectura/
// escritura pública pasa por RPC SECURITY DEFINER (premios_nominees_feed /
// premios_public_state / premios_submit / premios_projection_feed).
// Ver supabase/migrations/20261214_premios_backend.sql.
import { supabase } from '../../lib/supabase';

// Fingerprint por-dispositivo (anónimo, SIN datos personales): id aleatorio en
// localStorage; el server lo HASHEA (md5). Sirve para 1 voto por área por dispositivo
// e idempotencia. Si localStorage falla (modo privado), cae a un id efímero.
export function premiosFingerprint() {
  try {
    let id = localStorage.getItem('premios_fp');
    if (!id) {
      id = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID()
           : 'fp-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      localStorage.setItem('premios_fp', id);
    }
    return id;
  } catch {
    return 'fp-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
}

const SUBMIT_ERRORS = {
  deshabilitado:         'Los premios todavía no están disponibles.',
  evento_cerrado:        'La votación no está abierta en este momento.',
  categoria_invalida:    'Esta consigna no existe o cambió. Volvé a escanear el QR.',
  votacion_cerrada:      'La votación de esta consigna está cerrada.',
  area_invalida:         'Hubo un problema con tu voto. Probá de nuevo.',
  voto_invalido:         'Esa persona no está disponible para esa área.',
  payload_invalido:      'Hubo un problema con tu voto. Probá de nuevo.',
  demasiadas_solicitudes:'Hay muchísima gente votando ahora. Probá de nuevo en un momento.',
};
function mapSubmitError(err) {
  const raw = (err && (err.message || '')) || '';
  const key = Object.keys(SUBMIT_ERRORS).find((k) => raw.includes(k));
  if (key) return SUBMIT_ERRORS[key];
  if (err && err.code === 'PT429') return SUBMIT_ERRORS.demasiadas_solicitudes;
  return 'No se pudo enviar tu voto. Probá de nuevo en un momento.';
}

export async function premiosPublicState(slug) {
  const { data, error } = await supabase.rpc('premios_public_state', { p_slug: slug });
  // error del cliente = red caída/timeout/5xx: TRANSITORIO (no disfrazar como
  // 'disabled', que es un estado real). La página muestra "Reintentar".
  if (error) return { ok: false, transient: true };
  return data; // { ok, phase, title, category }
}

export async function premiosNomineesFeed() {
  const { data, error } = await supabase.rpc('premios_nominees_feed');
  // OJO: {ok:false, nominees:[]} tambien es el estado NORMAL cuando phase!='live'
  // (no es un error). Solo un error del cliente es transitorio → marcarlo aparte.
  if (error) return { ok: false, transient: true, nominees: [] };
  return data; // { ok, nominees:[{memberId,name,areas:[slug],avatar}] }
}

// Voto del dispositivo en ESTA consigna, para pre-cargar los 3 casilleros al reabrir
// (evita que cambiar una sola área borre las otras — el envío manda siempre las 3).
// SIN datos personales. Error del cliente = transitorio.
export async function premiosMyVotes(slug, fp) {
  const { data, error } = await supabase.rpc('premios_my_votes', { p_slug: slug, p_fp: fp });
  if (error) return { ok: false, transient: true, picks: null };
  return data; // { ok:true, picks:{adoracion|null, multimedia|null, sonido|null} }
}

// votes: [{ area:'adoracion'|'multimedia'|'sonido', memberId }] (memberId '' = retractar ese área)
export async function premiosSubmit({ slug, fp, votes }) {
  const { data, error } = await supabase.rpc('premios_submit', { p_payload: { slug, fp, votes } });
  if (error) return { ok: false, error: mapSubmitError(error) };
  return data; // { ok:true, set:N }
}

// cat (opcional) = slug de consigna: fija la pantalla en ESA consigna (una proyección
// por premio). Sin cat, sigue la consigna activa del panel (pantalla maestra).
export async function premiosProjectionFeed(slug, cat) {
  const args = { p_slug: slug };
  if (cat) args.p_cat_slug = cat;
  const { data, error } = await supabase.rpc('premios_projection_feed', args);
  // Error del cliente = red caída/timeout/5xx (NO "slug inválido"): transitorio →
  // la proyección mantiene lo último y reintenta. El slug inválido llega como
  // { ok:false } EN LOS DATOS (sin error).
  if (error) return { ok: false, transient: true };
  return data; // { ok, phase, title, categories, active:{...buckets, winners}, pinned }
}
