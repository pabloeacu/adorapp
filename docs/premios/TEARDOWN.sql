-- ============================================================================
-- PREMIOS #AdoraMultinido — MIGRACIÓN DE BAJADA (desarme total). NO aplicar salvo
-- desarme, con confirmación EXPLÍCITA de un pastor y DESPUÉS del encuentro.
-- ============================================================================
-- Subsistema TEMPORAL y 100% aislado (prefijo premios_*). Nada de esto toca
-- members/orders/songs/bands/auth ni ninguna tabla/función de AdorApp.
--
-- PASOS PREVIOS (en el front, antes de correr este SQL):
--   1. Poner la fase en 'finished' (cierra las páginas públicas de voto).
--   2. Desplegar el front SIN la isla: en src/App.jsx quitar las ~5 líneas del
--      early-return /premios + el import de PremiosApp; quitar la pestaña "Premios"
--      de src/pages/Eventos.jsx (import PremiosPanel + el botón + el bloque
--      `if (tab === 'premios')`); borrar las carpetas src/pages/premios/ y
--      src/components/premios/; borrar public/premios-sfx-*.mp3. Así /premios y
--      /premios/proyeccion dejan de existir.
--
-- PASOS EN LA BASE (este archivo):
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.premios_nominees_feed() CASCADE;
DROP FUNCTION IF EXISTS public.premios_public_state(text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_submit(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.premios_my_votes(text, text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_projection_feed(text, text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_projection_feed(text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_set_phase(text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_upsert_category(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.premios_delete_category(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.premios_set_category_state(uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public.premios_set_active_category(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.premios_reset_category_votes(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.premios_rotate_slug() CASCADE;
DROP FUNCTION IF EXISTS public._premios_nominees() CASCADE;
DROP FUNCTION IF EXISTS public._premios_bucket(uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public._premios_clean(text, int) CASCADE;
DROP FUNCTION IF EXISTS public._premios_slugify(text) CASCADE;

-- Tablas (votos + consignas + config). El DROP CASCADE saca también la publicación
-- de realtime y los votos (que son anónimos: solo fingerprint hasheado, sin PII).
DROP TABLE IF EXISTS public.premios_votes      CASCADE;
DROP TABLE IF EXISTS public.premios_categories CASCADE;
DROP TABLE IF EXISTS public.premios_settings   CASCADE;

-- ----------------------------------------------------------------------------
-- VERIFICACIÓN (debe devolver 0 objetos premios_*):
--   SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
--     WHERE n.nspname='public' AND (p.proname LIKE 'premios%' OR p.proname LIKE '\_premios%');
--   SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'premios%';
--
-- RETENCIÓN RESIDUAL: las copias en backups automáticos de Supabase (PITR /
-- snapshots) expiran según el plan (Pro). Los votos son anónimos (sin datos
-- personales), así que no hay PII que retener. No afirmar "eliminación absoluta"
-- hasta que expiren esos backups.
-- ============================================================================
