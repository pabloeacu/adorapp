-- Motor de eventos reutilizable — RPCs de administración (crear/editar/borrar un evento).
-- El cliente NO tiene GRANT de INSERT/UPDATE/DELETE sobre event_events (solo SELECT), así que
-- la escritura va por estos RPCs SECURITY DEFINER gateados a pastor (patrón landmine #106:
-- COALESCE(is_pastor(), false) — is_pastor() devuelve NULL para identities sin ficha activa).

-- Crear o actualizar un evento (upsert por slug). Devuelve el slug saneado.
CREATE OR REPLACE FUNCTION public.event_save_config(
  p_slug text,
  p_titulo text,
  p_fecha text,
  p_lugar text,
  p_config jsonb,
  p_registration_open boolean DEFAULT true,
  p_closes_at timestamptz DEFAULT NULL,
  p_capacity integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_slug text;
  v_ev   public.event_events%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.is_pastor(), false) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501';
  END IF;

  v_slug := lower(regexp_replace(coalesce(p_slug, ''), '[^a-z0-9-]', '', 'gi'));
  v_slug := regexp_replace(v_slug, '-+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  IF length(v_slug) < 3 OR length(v_slug) > 60 THEN
    RAISE EXCEPTION 'slug_invalido' USING ERRCODE='22023';
  END IF;

  IF p_titulo IS NULL OR length(trim(p_titulo)) < 2 THEN
    RAISE EXCEPTION 'titulo_invalido' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(coalesce(p_config, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'config_invalida' USING ERRCODE='22023';
  END IF;

  -- fecha_texto / lugar_texto son NOT NULL: se guardan como '' si vienen vacíos (nunca NULL).
  INSERT INTO public.event_events (slug, titulo, fecha_texto, lugar_texto, config, registration_open, closes_at, capacity)
  VALUES (v_slug, trim(p_titulo),
          trim(coalesce(p_fecha, '')),
          trim(coalesce(p_lugar, '')),
          coalesce(p_config, '{}'::jsonb),
          coalesce(p_registration_open, true),
          p_closes_at, p_capacity)
  ON CONFLICT (slug) DO UPDATE SET
    titulo = EXCLUDED.titulo,
    fecha_texto = EXCLUDED.fecha_texto,
    lugar_texto = EXCLUDED.lugar_texto,
    config = EXCLUDED.config,
    registration_open = EXCLUDED.registration_open,
    closes_at = EXCLUDED.closes_at,
    capacity = EXCLUDED.capacity,
    updated_at = now()
  RETURNING * INTO v_ev;

  RETURN jsonb_build_object('ok', true, 'slug', v_ev.slug, 'created', (v_ev.created_at = v_ev.updated_at));
END;
$function$;

REVOKE ALL ON FUNCTION public.event_save_config(text, text, text, text, jsonb, boolean, timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.event_save_config(text, text, text, text, jsonb, boolean, timestamptz, integer) TO authenticated, service_role;

-- Borrar un evento completo (inscriptos + acompañantes + llave de staff). Pastor-only.
-- event_registrations.event_slug -> event_events(slug) NO tiene CASCADE: se borran primero las
-- inscripciones (que cascadean sus acompañantes); la llave de staff sí cascadea con el evento.
CREATE OR REPLACE FUNCTION public.event_delete(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF NOT COALESCE(public.is_pastor(), false) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.event_registrations WHERE event_slug = p_slug;
  DELETE FROM public.event_events WHERE slug = p_slug;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'deleted', v_n);
END;
$function$;

REVOKE ALL ON FUNCTION public.event_delete(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.event_delete(text) TO authenticated, service_role;
