-- ============================================================================
-- Endurecer el freeze de las columnas server-owned del ensamble: también en INSERT.
-- ----------------------------------------------------------------------------
-- Auditoría adversarial 2026-12-30 (hallazgo de integridad): enforce_order_rehearsal_rules
-- estaba cableado BEFORE UPDATE únicamente. Como `authenticated` tiene GRANT INSERT a nivel
-- TABLA sobre orders (regla #7/#64 — el grant de tabla cubre las columnas nuevas), un líder o
-- pastor podía POST-ear una fila cruda con rehearsal_confirmed=true (y/o suspensión/recordatorio)
-- y fabricar un "concretado" que infla el reporte "Salud de los ensambles", esquivando la RPC,
-- el cron y el gate temporal. Un REVOKE INSERT(col) NO sirve mientras el GRANT de tabla exista
-- (landmine #64), así que el blindaje tiene que ser el trigger.
--
-- Fix: el trigger corre ahora BEFORE INSERT OR UPDATE. En INSERT, para actores NO-backend
-- (rolbypassrls=false), fuerza las 10 columnas server-owned del ensamble a su valor inicial
-- (NULL / false). La creación normal de un orden no las toca (convertOrderToDB las omite), así
-- que es un no-op para el flujo legítimo; solo neutraliza un POST crudo que intente sembrarlas.
-- La rama UPDATE queda EXACTAMENTE igual que antes (freeze / reprograma). El backend
-- (RPCs/cron, rolbypassrls=true) sigue exento.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_order_rehearsal_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_backend boolean;
BEGIN
  SELECT rolbypassrls INTO v_backend FROM pg_roles WHERE rolname = current_user;
  IF COALESCE(v_backend, false) THEN RETURN NEW; END IF;

  -- INSERT: el cliente nunca puede sembrar las columnas server-owned del ensamble.
  IF TG_OP = 'INSERT' THEN
    NEW.rehearsal_suspended_at := NULL;
    NEW.rehearsal_suspended_reason := NULL;
    NEW.rehearsal_suspended_by := NULL;
    NEW.rehearsal_reminder_sent := false;
    NEW.rehearsal_confirmed := NULL;
    NEW.rehearsal_confirmed_at := NULL;
    NEW.rehearsal_confirmed_by := NULL;
    NEW.rehearsal_not_done_reason := NULL;
    NEW.rehearsal_confirm_requested_at := NULL;
    NEW.rehearsal_confirm_nudged_at := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE: idéntico al comportamiento previo (reprograma al cambiar fecha/hora; si no, congela).
  IF (NEW.rehearsal_date IS DISTINCT FROM OLD.rehearsal_date)
     OR (NEW.rehearsal_time IS DISTINCT FROM OLD.rehearsal_time) THEN
    IF OLD.rehearsal_suspended_at IS NOT NULL THEN
      RAISE EXCEPTION 'El ensamble está suspendido: reprogramalo o reactivalo desde su botón.' USING ERRCODE = '42501';
    END IF;
    NEW.rehearsal_suspended_at := NULL;
    NEW.rehearsal_suspended_reason := NULL;
    NEW.rehearsal_suspended_by := NULL;
    NEW.rehearsal_reminder_sent := false;
    NEW.rehearsal_confirmed := NULL;
    NEW.rehearsal_confirmed_at := NULL;
    NEW.rehearsal_confirmed_by := NULL;
    NEW.rehearsal_not_done_reason := NULL;
    NEW.rehearsal_confirm_requested_at := NULL;
    NEW.rehearsal_confirm_nudged_at := NULL;
  ELSE
    NEW.rehearsal_suspended_at := OLD.rehearsal_suspended_at;
    NEW.rehearsal_suspended_reason := OLD.rehearsal_suspended_reason;
    NEW.rehearsal_suspended_by := OLD.rehearsal_suspended_by;
    NEW.rehearsal_reminder_sent := OLD.rehearsal_reminder_sent;
    NEW.rehearsal_confirmed := OLD.rehearsal_confirmed;
    NEW.rehearsal_confirmed_at := OLD.rehearsal_confirmed_at;
    NEW.rehearsal_confirmed_by := OLD.rehearsal_confirmed_by;
    NEW.rehearsal_not_done_reason := OLD.rehearsal_not_done_reason;
    NEW.rehearsal_confirm_requested_at := OLD.rehearsal_confirm_requested_at;
    NEW.rehearsal_confirm_nudged_at := OLD.rehearsal_confirm_nudged_at;
  END IF;
  RETURN NEW;
END;
$function$;

-- Re-bind: estaba BEFORE UPDATE; ahora BEFORE INSERT OR UPDATE (sin DROP, para no gatear la
-- confirmación interactiva del MCP).
CREATE OR REPLACE TRIGGER enforce_order_rehearsal_rules
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_order_rehearsal_rules();
