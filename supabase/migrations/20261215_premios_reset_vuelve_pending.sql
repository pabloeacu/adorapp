-- Premios #AdoraMultiNido — "Reiniciar votos" vuelve la consigna a FOJA CERO.
-- Antes: premios_reset_category_votes SOLO borraba los votos; la consigna quedaba en su
-- estado ('closed'/'revealed') y en la UI no reaparecía "Abrir votación". Ahora, además
-- de borrar los votos, vuelve la consigna a 'pending' (por abrir), limpia los ganadores
-- congelados (winners/revealed_at) y la saca de la pantalla si estaba en pantalla —
-- "como si nunca se hubiera abierto" (pedido de Paul, 2026-12-15).
-- El guard se mantiene: NO se puede reiniciar una consigna que está EN PANTALLA y 'open'
-- (borraría las barras en vivo) → hay que cerrarla primero. 100% backend, sin tocar datos
-- del ministerio (solo la mecánica del subsistema temporal Premios).

CREATE OR REPLACE FUNCTION public.premios_reset_category_votes(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_n int; v_active uuid; v_state text;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  SELECT active_category_id INTO v_active FROM public.premios_settings WHERE id = 1;
  SELECT state INTO v_state FROM public.premios_categories WHERE id = p_id;
  IF v_state IS NULL THEN RAISE EXCEPTION 'no_existe' USING ERRCODE='22023'; END IF;
  IF v_active = p_id AND v_state = 'open' THEN RAISE EXCEPTION 'categoria_en_pantalla' USING ERRCODE='22023'; END IF;

  DELETE FROM public.premios_votes WHERE category_id = p_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  -- Foja cero: vuelve a 'por abrir' y limpia cualquier ganador congelado.
  UPDATE public.premios_categories
     SET state = 'pending', winners = NULL, revealed_at = NULL
   WHERE id = p_id;

  -- Y fuera de la pantalla si estaba en pantalla (como si nunca se hubiera abierto).
  IF v_active = p_id THEN
    UPDATE public.premios_settings
       SET active_category_id = NULL, updated_at = now(), updated_by = public.my_member_id()
     WHERE id = 1;
  END IF;

  RETURN jsonb_build_object('ok', true, 'n', v_n, 'state', 'pending');
END;
$fn$;

-- Re-asertar la ACL (CREATE OR REPLACE puede resetear grants — landmine #39):
-- control del evento = authenticated (el gate interno exige is_pastor) + service_role; nunca anon.
REVOKE ALL ON FUNCTION public.premios_reset_category_votes(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_reset_category_votes(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.premios_reset_category_votes(uuid) FROM anon;
