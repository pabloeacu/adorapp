-- ============================================================================
-- Pulso del líder — endurecimiento (defensa en profundidad). 2027-01-02
--
-- NO cambia el comportamiento: la seguridad ya está garantizada por
--   (a) RLS FORCE + sólo política de SELECT para pastor en band_report_leader
--       (escrituras denegadas por default-deny), y
--   (b) la guarda private.is_server_call() dentro de cada función SECURITY DEFINER
--       (42501 para cualquier cliente — verificado).
--
-- Esto saca además los GRANT por defecto de Supabase (anon/authenticated) y el
-- EXECUTE público de las 3 funciones cron-only, para dejarlas idénticas a los
-- otros report-senders (send_pulso_mensual, send_ensamble_health_report) y limpiar
-- los advisors 0028/0029.
--
-- IMPORTANTE (operativa): el MCP de Supabase pide confirmación interactiva ante
-- REVOKE, y esa tarjeta sólo llega a Paul en la sesión WEB de Claude Code
-- (claude.ai/code), no en la app de escritorio. Aplicar este archivo desde ahí.
-- ============================================================================

-- Tabla de designación: sólo lectura (por la policy de pastor); sin escritura del cliente.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.band_report_leader FROM authenticated, anon;

-- Funciones cron-only: nadie las llama desde el cliente (la guarda igual las corta).
REVOKE EXECUTE ON FUNCTION public.send_pulso_lider(timestamptz, boolean, text)            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._pulso_lider_bloques(text, uuid, date, date, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._pulso_lider_band_block(uuid, date, date, timestamptz)     FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.send_pulso_lider(timestamptz, boolean, text)            TO service_role;
GRANT EXECUTE ON FUNCTION public._pulso_lider_bloques(text, uuid, date, date, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public._pulso_lider_band_block(uuid, date, date, timestamptz)     TO service_role;
