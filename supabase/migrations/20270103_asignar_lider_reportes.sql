-- Asignar/Cambiar/Quitar el LÍDER que recibe el Pulso mensual de cada banda, desde el
-- front (solo pastor). Depende de la tabla public.band_report_leader creada en
-- 20270102_pulso_lider.sql (por eso la fecha posterior: esta migración debe correr DESPUÉS).
--
-- El cliente NUNCA escribe band_report_leader directo (RLS: SELECT solo-pastor, sin policy
-- de escritura). Toda alta/cambio/baja pasa por estas dos funciones SECURITY DEFINER con el
-- candado `is_pastor()` adentro (COALESCE a false: is_pastor() devuelve NULL para un identity
-- sin ficha activa — landmine #71/#106). La UI vive en src/pages/Bandas.jsx (solo pastor).

-- Asignar/cambiar: valida banda activa + miembro activo con rol 'leader'. Upsert por band_id.
CREATE OR REPLACE FUNCTION public.set_band_report_leader(p_band_id uuid, p_member_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_name text;
BEGIN
  IF NOT COALESCE(public.is_pastor(), false) THEN
    RAISE EXCEPTION 'No autorizado.' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bands b WHERE b.id = p_band_id AND b.active) THEN
    RAISE EXCEPTION 'banda_invalida' USING ERRCODE='P0001';
  END IF;
  SELECT m.name INTO v_name FROM public.members m
   WHERE m.id = p_member_id AND m.active AND m.role = 'leader';
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'lider_invalido' USING ERRCODE='P0001';
  END IF;
  INSERT INTO public.band_report_leader (band_id, leader_member_id, assigned_at, assigned_by)
  VALUES (p_band_id, p_member_id, now(), public.my_member_id())
  ON CONFLICT (band_id) DO UPDATE
    SET leader_member_id = EXCLUDED.leader_member_id, assigned_at = now(), assigned_by = public.my_member_id();
  RETURN jsonb_build_object('ok', true, 'band_id', p_band_id, 'member_id', p_member_id, 'name', v_name);
END;
$fn$;

-- Quitar: la banda vuelve a "sin líder" → el Pulso de esa banda les llega a los pastores.
CREATE OR REPLACE FUNCTION public.clear_band_report_leader(p_band_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $fn$
BEGIN
  IF NOT COALESCE(public.is_pastor(), false) THEN
    RAISE EXCEPTION 'No autorizado.' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.band_report_leader WHERE band_id = p_band_id;
  RETURN jsonb_build_object('ok', true, 'band_id', p_band_id);
END;
$fn$;
