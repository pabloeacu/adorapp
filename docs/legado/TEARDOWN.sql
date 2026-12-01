-- ============================================================================
-- LEGADO 2026 — MIGRACIÓN DE BAJADA (desarme total). NO APLICAR salvo desarme.
-- ============================================================================
-- Procedimiento documentado y reversible (§42 del brief). Este archivo NO vive
-- en el flujo de migraciones automáticas: se aplica a MANO (MCP Supabase) con
-- confirmación EXPLÍCITA de un pastor, una vez concluido el congreso y DESPUÉS
-- de exportar el "recuerdo" (Excel/PDF) desde /eventos.
--
-- Acciones destructivas → requieren confirmación explícita. No hay borrados
-- automáticos. Nada de esto toca members/orders/songs/bands/auth ni ninguna
-- tabla/función de AdorApp: todo lo de LEGADO tiene prefijo legado_*.
--
-- PASOS PREVIOS (en la app, antes de correr este SQL):
--   1. Exportar el recuerdo (Excel + PDF) desde /eventos → pestaña LEGADO.
--   2. Poner la fase en 'finished' (cierra participación y proyección públicas).
--   3. Desplegar el front SIN la isla (quitar de src/App.jsx las ~4 líneas del
--      early-return /legado + el import de LegadoApp; quitar la pestaña LEGADO de
--      src/pages/Eventos.jsx; borrar la carpeta src/pages/legado/ y
--      src/components/legado/). Así /legado y /legado/proyeccion dejan de existir.
--
-- PASOS EN LA BASE (este archivo) — equivalen a §42 incisos 5-13:
-- ----------------------------------------------------------------------------

-- Funciones (RPCs + helpers) exclusivas de LEGADO.
DROP FUNCTION IF EXISTS public.legado_submit(jsonb);
DROP FUNCTION IF EXISTS public.legado_public_state();
DROP FUNCTION IF EXISTS public.legado_projection_feed(text);
DROP FUNCTION IF EXISTS public.legado_moderate(uuid, text);
DROP FUNCTION IF EXISTS public.legado_bulk_moderate(uuid[], text);
DROP FUNCTION IF EXISTS public.legado_set_phase(text);
DROP FUNCTION IF EXISTS public.legado_rotate_slug();
DROP FUNCTION IF EXISTS public._legado_flag(text, text);
DROP FUNCTION IF EXISTS public._legado_clean(text, int);

-- Tablas (expresiones + firmas + registros de moderación + config temporal).
-- El DROP elimina DE VERDAD las expresiones y firmas (§42 incisos 5-9).
DROP TABLE IF EXISTS public.legado_expressions CASCADE;
DROP TABLE IF EXISTS public.legado_settings    CASCADE;

-- ----------------------------------------------------------------------------
-- VERIFICACIÓN (§42 incisos 14-15): que no quede NADA de legado y que lo de
-- AdorApp siga intacto. Debe devolver 0 objetos legado_*.
--   SELECT count(*) FROM pg_proc  p JOIN pg_namespace n ON n.oid=p.pronamespace
--     WHERE n.nspname='public' AND p.proname LIKE 'legado%' OR p.proname LIKE '\_legado%';
--   SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'legado%';
--
-- RETENCIÓN RESIDUAL (§42): las copias en backups automáticos de Supabase
-- (PITR / snapshots diarios) expiran según el plan (Pro). NO afirmar "eliminación
-- absoluta" hasta que esos backups expiren. Documentar la fecha de expiración al
-- desarmar. El objetivo: cumplido el plazo técnico, no quedan residuos de datos
-- de participantes.
-- ============================================================================
