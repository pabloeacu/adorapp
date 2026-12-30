-- Endurecimiento de grants (defensa en profundidad; el gate interno rolbypassrls ya protege).
-- Crons/fanout: solo backend (service_role). confirm RPC: authenticated (clientes) pero no anon.
-- Aplicado junto con 20261230_confirmacion_ensamble.sql.
REVOKE EXECUTE ON FUNCTION public.send_rehearsal_confirmation_requests(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.send_rehearsal_confirmation_requests(timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public._fanout_rehearsal_confirm(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public._fanout_rehearsal_confirm(uuid, text, text, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.confirm_order_rehearsal(uuid, boolean, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.confirm_order_rehearsal(uuid, boolean, text) TO authenticated, service_role;
