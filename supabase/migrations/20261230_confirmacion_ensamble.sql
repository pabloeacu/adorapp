-- ============================================================================
-- Confirmación REAL del ensamble (nuevo ítem de medición de "Salud de los ensambles")
-- ----------------------------------------------------------------------------
-- PROBLEMA (reportado por Paul, 2026-12-30): el reporte contaba "concretado" =
-- "tenía fecha de ensamble Y no fue suspendido en la app". Nunca verificaba que el
-- ensamble ocurriera de verdad: si el líder resolvía por WhatsApp que no se ensayaba
-- (no llegó un músico, no se abrió la iglesia…) y no lo suspendía/reprogramaba en la
-- app, ese ensamble se contaba como concretado → inflaba el número.
--
-- SOLUCIÓN: 15 min después del horario del ensamble, un recordatorio (push + mail +
-- banner) le pide al LÍDER (o a los pastores si la banda no tiene líder) reconfirmar:
-- "¿ensamblaron? Sí / No se concretó (+ motivo)". ESA confirmación pasa a ser el ítem
-- de medición. Decisiones de Paul: sin confirmar = NO concretado (con insistencia +
-- confirmación retroactiva); separar "sin ensamble programado" de "no concretado";
-- pedir motivo opcional; bandas sin líder → pastores.
--
-- 100% ADITIVO E INERTE hasta el 2027-01-01 (el cron se auto-gatea con v_launch; nada
-- se envía antes de esa fecha). Las columnas son server-owned, congeladas por el trigger
-- enforce_order_rehearsal_rules y escritas SOLO por las RPCs/cron (landmine #64).
-- ============================================================================

-- 1) Columnas de confirmación (aditivas, nullable, server-owned) --------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rehearsal_confirmed boolean,                  -- true=concretado, false=no se hizo, NULL=pendiente
  ADD COLUMN IF NOT EXISTS rehearsal_confirmed_at timestamptz,           -- cuándo se respondió
  ADD COLUMN IF NOT EXISTS rehearsal_confirmed_by uuid,                  -- quién respondió (member id)
  ADD COLUMN IF NOT EXISTS rehearsal_not_done_reason text,               -- motivo cuando no se concretó
  ADD COLUMN IF NOT EXISTS rehearsal_confirm_requested_at timestamptz,   -- dedup: primer recordatorio enviado
  ADD COLUMN IF NOT EXISTS rehearsal_confirm_nudged_at timestamptz;      -- dedup: re-recordatorio (1 solo) enviado

COMMENT ON COLUMN public.orders.rehearsal_confirmed IS 'Confirmación del líder: true=ensamble concretado, false=no se concretó, NULL=pendiente. Server-owned (RPC confirm_order_rehearsal); NO va en convertOrderToDB.';

-- 2) Trigger de reglas del ensamble: congelar las columnas de confirmación para
--    el cliente, y limpiarlas al reprogramar (ensamble nuevo = confirmación nueva).
--    SECURITY INVOKER (usa current_user para eximir al backend rolbypassrls, landmine #64).
CREATE OR REPLACE FUNCTION public.enforce_order_rehearsal_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_backend boolean;
BEGIN
  SELECT rolbypassrls INTO v_backend FROM pg_roles WHERE rolname = current_user;
  IF COALESCE(v_backend, false) THEN RETURN NEW; END IF;
  IF (NEW.rehearsal_date IS DISTINCT FROM OLD.rehearsal_date)
     OR (NEW.rehearsal_time IS DISTINCT FROM OLD.rehearsal_time) THEN
    IF OLD.rehearsal_suspended_at IS NOT NULL THEN
      RAISE EXCEPTION 'El ensamble está suspendido: reprogramalo o reactivalo desde su botón.' USING ERRCODE = '42501';
    END IF;
    -- reprogramar desde el editor: ensamble nuevo → se limpia suspensión Y confirmación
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
    -- cualquier otro UPDATE del cliente: las columnas de ensamble server-owned se fuerzan a OLD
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

-- 3) reschedule_order_rehearsal (RPC backend): al reprogramar, limpiar también la
--    confirmación (ensamble nuevo = confirmación nueva). Resto idéntico al original.
CREATE OR REPLACE FUNCTION public.reschedule_order_rehearsal(p_order_id uuid, p_date date, p_time text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n int; v_reason text; v_band text; v_when text; v_sufijo text; v_sufijo_html text; v_ens text; v_motivo_html text; v_today_art date;
BEGIN
  IF NOT COALESCE(public._can_manage_order_rehearsal(p_order_id), false) THEN
    RAISE EXCEPTION 'no autorizado para reprogramar este ensamble' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL OR nullif(btrim(p_time), '') IS NULL THEN
    RAISE EXCEPTION 'reprogramar requiere fecha y hora del ensamble' USING ERRCODE = '22004';
  END IF;
  IF p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'hora inválida (formato HH:MM)' USING ERRCODE = '22007';
  END IF;
  v_today_art := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  IF p_date < v_today_art THEN
    RAISE EXCEPTION 'la nueva fecha del ensamble no puede ser pasada' USING ERRCODE = '22008';
  END IF;
  v_reason := nullif(btrim(p_reason), '');
  UPDATE public.orders
     SET rehearsal_date = p_date, rehearsal_time = p_time, rehearsal_reminder_sent = false,
         rehearsal_suspended_at = NULL, rehearsal_suspended_by = NULL, rehearsal_suspended_reason = NULL,
         rehearsal_confirmed = NULL, rehearsal_confirmed_at = NULL, rehearsal_confirmed_by = NULL,
         rehearsal_not_done_reason = NULL, rehearsal_confirm_requested_at = NULL, rehearsal_confirm_nudged_at = NULL
   WHERE id = p_order_id AND status = 'scheduled'
     AND (rehearsal_date IS DISTINCT FROM p_date OR rehearsal_time IS DISTINCT FROM p_time
          OR rehearsal_suspended_at IS NOT NULL);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'sin_cambios_o_no_programado'); END IF;
  SELECT b.name, to_char(o.date,'DD/MM') INTO v_band, v_when
    FROM public.orders o LEFT JOIN public.bands b ON b.id = o.band_id WHERE o.id = p_order_id;
  v_sufijo := CASE WHEN v_band IS NOT NULL THEN ' · ' || v_band ELSE '' END;
  v_sufijo_html := CASE WHEN v_band IS NOT NULL THEN ' · ' || public._html_escape(v_band) ELSE '' END;
  v_ens := public._ensamble_label(p_date, p_time);
  v_motivo_html := CASE WHEN v_reason IS NOT NULL
    THEN '<div style="margin:6px 0 14px;padding:10px 14px;border:1px solid #e8d9a8;border-left:4px solid #b8860b;border-radius:8px;background:#fbf7ea;color:#5b4a1e;font-size:14px;line-height:1.5;"><strong>Nota:</strong> '
         || public._html_escape(v_reason) || '</div>'
    ELSE '' END;
  PERFORM public._fanout_rehearsal_event(
    p_order_id, 'ensamble-reprogramado', 'Ensamble reprogramado',
    'El ensamble' || v_sufijo || ' se reprogramó para el ' || v_ens,
    jsonb_build_object('fecha', v_when, 'banda_sufijo', v_sufijo_html, 'ensamble_txt', v_ens,
                       'motivo', v_motivo_html, 'url', 'https://adorapp.net.ar/ordenes'));
  RETURN jsonb_build_object('ok', true);
END;
$function$;

-- 4) RPC confirm_order_rehearsal — el líder/pastor confirma si el ensamble se concretó.
--    Gate: _can_manage_order_rehearsal (pastor O líder de la banda; cubre bandas sin
--    líder vía is_pastor()). Permite re-confirmar (corregir un toque). El motivo solo
--    se guarda cuando NO se concretó, saneado y acotado (landmine #70).
CREATE OR REPLACE FUNCTION public.confirm_order_rehearsal(p_order_id uuid, p_happened boolean, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int; v_reason text; v_rd date; v_rt text; rehearsal_ts timestamptz;
BEGIN
  IF NOT COALESCE(public._can_manage_order_rehearsal(p_order_id), false) THEN
    RAISE EXCEPTION 'no autorizado para confirmar este ensamble' USING ERRCODE = '42501';
  END IF;
  IF p_happened IS NULL THEN
    RAISE EXCEPTION 'falta la respuesta (sí/no)' USING ERRCODE = '22004';
  END IF;
  v_reason := CASE WHEN p_happened THEN NULL
    ELSE nullif(btrim(regexp_replace(left(COALESCE(p_reason, ''), 200), '[[:cntrl:]]', ' ', 'g')), '') END;
  SELECT rehearsal_date, rehearsal_time INTO v_rd, v_rt FROM public.orders WHERE id = p_order_id;
  IF v_rd IS NULL THEN
    RAISE EXCEPTION 'este servicio no tiene ensamble programado' USING ERRCODE = '22023';
  END IF;
  BEGIN
    rehearsal_ts := (v_rd::text || ' ' || COALESCE(nullif(btrim(v_rt), ''), '00:00'))::timestamp
                      AT TIME ZONE 'America/Argentina/Buenos_Aires';
  EXCEPTION WHEN OTHERS THEN rehearsal_ts := NULL; END;
  IF rehearsal_ts IS NOT NULL AND now() < rehearsal_ts THEN
    RAISE EXCEPTION 'todavía no pasó la hora del ensamble' USING ERRCODE = '22023';
  END IF;
  -- status IN ('scheduled','completed'): el cron auto_complete_past_orders pasa los
  -- servicios pasados a 'completed' a las 03:00 ART; la confirmación DEBE seguir disponible
  -- después (ventana de 10 días). 'cancelled' nunca se confirma.
  UPDATE public.orders
     SET rehearsal_confirmed = p_happened,
         rehearsal_confirmed_at = now(),
         rehearsal_confirmed_by = public.my_member_id(),
         rehearsal_not_done_reason = v_reason
   WHERE id = p_order_id AND status IN ('scheduled', 'completed')
     AND rehearsal_date IS NOT NULL AND rehearsal_suspended_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_aplicable_o_suspendido'); END IF;
  RETURN jsonb_build_object('ok', true, 'happened', p_happened);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.confirm_order_rehearsal(uuid, boolean, text) TO authenticated, service_role;

-- 5) Fan-out del recordatorio de confirmación: SOLO a los líderes permanentes de la
--    banda; si la banda no tiene líder activo → a los pastores (decisión de Paul).
--    Gate interno server-only (rolbypassrls) → seguro con el grant por defecto, sin REVOKE.
CREATE OR REPLACE FUNCTION public._fanout_rehearsal_confirm(p_order_id uuid, p_push_title text, p_push_msg text, p_vars jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_member record; v_has_leader boolean;
BEGIN
  IF NOT COALESCE((SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user), false) THEN
    RAISE EXCEPTION 'solo backend' USING ERRCODE = '42501';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.orders o JOIN public.bands b ON b.id = o.band_id
    JOIN public.members m ON m.id = ANY (b.members)
    WHERE o.id = p_order_id AND m.active AND m.role = 'leader'
  ) INTO v_has_leader;
  FOR v_member IN
    SELECT DISTINCT m.id, m.name, m.email, m.user_id
    FROM public.orders o JOIN public.bands b ON b.id = o.band_id
    JOIN public.members m ON (
      (v_has_leader AND m.role = 'leader' AND m.id = ANY (b.members))
      OR (NOT v_has_leader AND m.role = 'pastor')
    )
    WHERE o.id = p_order_id AND m.active
  LOOP
    BEGIN
      IF v_member.user_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, title, message, type, is_global, created_at, expires_at)
        VALUES (v_member.user_id, p_push_title, p_push_msg, 'reminder', false, now(), now() + interval '10 days');
      END IF;
      IF v_member.email IS NOT NULL AND v_member.email <> '' THEN
        PERFORM public.encolar_email('confirmar-ensamble', v_member.email, v_member.name,
          p_vars || jsonb_build_object('nombre', public._html_escape(COALESCE(v_member.name, ''))), 5::smallint);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '_fanout_rehearsal_confirm: fallo aviso a %: %', v_member.email, SQLERRM;
    END;
  END LOOP;
END;
$function$;

-- 6) Cron: pide confirmar el ensamble 15 min después de su horario. Un primer aviso y,
--    si sigue sin responder al día siguiente (>=09:00 ART), UN re-aviso. Gate interno
--    server-only. Auto-gateado: solo ensambles desde v_launch (nada antes del 1/1/2027).
CREATE OR REPLACE FUNCTION public.send_rehearsal_confirmation_requests(p_now timestamptz DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_launch timestamptz := TIMESTAMPTZ '2027-01-01 00:00:00-03';
  v_today_art date;
  ord record; rehearsal_ts timestamptz; v_claimed int;
  v_do_first boolean; v_do_nudge boolean;
  v_ens text; v_when text; v_sufijo_html text; v_push_msg text;
BEGIN
  IF NOT COALESCE((SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user), false) THEN
    RAISE EXCEPTION 'solo backend' USING ERRCODE = '42501';
  END IF;
  v_today_art := (p_now AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  FOR ord IN
    SELECT o.id, o.rehearsal_date, o.rehearsal_time,
           o.rehearsal_confirm_requested_at, o.rehearsal_confirm_nudged_at, b.name AS band_name
    FROM public.orders o JOIN public.bands b ON b.id = o.band_id
    WHERE o.status IN ('scheduled', 'completed')       -- incluye los auto-completados (03:00 ART)
      AND o.rehearsal_date IS NOT NULL AND o.rehearsal_time IS NOT NULL
      AND o.rehearsal_suspended_at IS NULL
      AND o.rehearsal_confirmed IS NULL                 -- pendiente
      AND o.rehearsal_date >= v_launch::date
  LOOP
    BEGIN
      rehearsal_ts := (ord.rehearsal_date::text || ' ' || ord.rehearsal_time)::timestamp
                        AT TIME ZONE 'America/Argentina/Buenos_Aires';
    EXCEPTION WHEN OTHERS THEN CONTINUE; END;
    IF rehearsal_ts < v_launch THEN CONTINUE; END IF;
    IF p_now < rehearsal_ts + INTERVAL '15 minutes' THEN CONTINUE; END IF;  -- aún no pasaron 15 min

    -- primer aviso: nunca pedido, y el ensamble es reciente (ventana de 3 días)
    v_do_first := ord.rehearsal_confirm_requested_at IS NULL
                  AND p_now < rehearsal_ts + INTERVAL '3 days';
    -- re-aviso (1 solo): ya pedido un día anterior, no re-avisado, y ya es de mañana (>=09:00 ART)
    v_do_nudge := ord.rehearsal_confirm_requested_at IS NOT NULL
                  AND ord.rehearsal_confirm_nudged_at IS NULL
                  AND (ord.rehearsal_confirm_requested_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date < v_today_art
                  AND EXTRACT(hour FROM (p_now AT TIME ZONE 'America/Argentina/Buenos_Aires')) >= 9;
    IF NOT (v_do_first OR v_do_nudge) THEN CONTINUE; END IF;

    -- re-chequeo in-loop (pudo cambiar durante la iteración); 'cancelled' corta
    IF EXISTS (SELECT 1 FROM public.orders o2 WHERE o2.id = ord.id
               AND (o2.rehearsal_suspended_at IS NOT NULL OR o2.status = 'cancelled'
                    OR o2.rehearsal_confirmed IS NOT NULL)) THEN CONTINUE; END IF;

    -- CAS: reclamar el flag de dedup ANTES de avisar (UPDATE condicional). Si otra corrida
    -- del cron ya lo reclamó (0 filas), se saltea → nunca doble push/mail. Espeja el patrón
    -- CAS del resto del subsistema (reschedule/suspend).
    IF v_do_first THEN
      UPDATE public.orders SET rehearsal_confirm_requested_at = p_now
       WHERE id = ord.id AND rehearsal_confirm_requested_at IS NULL;
    ELSE
      UPDATE public.orders SET rehearsal_confirm_nudged_at = p_now
       WHERE id = ord.id AND rehearsal_confirm_nudged_at IS NULL;
    END IF;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    IF v_claimed = 0 THEN CONTINUE; END IF;

    v_ens := public._ensamble_label(ord.rehearsal_date, ord.rehearsal_time);
    v_when := to_char(ord.rehearsal_date, 'DD/MM');
    v_sufijo_html := CASE WHEN ord.band_name IS NOT NULL THEN ' · ' || public._html_escape(ord.band_name) ELSE '' END;
    v_push_msg := 'Confirmá si ' || COALESCE(ord.band_name, 'la banda') || ' ensambló para el servicio del ' || v_when || '. Un toque y listo.';

    PERFORM public._fanout_rehearsal_confirm(
      ord.id, '🎼 ¿Ensamblaron?', v_push_msg,
      jsonb_build_object('banda_sufijo', v_sufijo_html, 'ensamble_txt', v_ens, 'fecha', v_when,
                         'banda', COALESCE(public._html_escape(ord.band_name), ''),
                         'url', 'https://adorapp.net.ar/ordenes?order=' || ord.id));
  END LOOP;
END;
$function$;

-- 7) Plantilla de correo del recordatorio de confirmación (dorado, patrón de la casa)
INSERT INTO public.email_templates
  (slug, descripcion, asunto, from_label, kicker, titulo, cuerpo_html, cta_text, cta_url,
   color_acento, mostrar_logo, firma, activo)
VALUES (
  'confirmar-ensamble',
  'Recordatorio al líder (o pastores) 15 min después del ensamble para confirmar si se concretó',
  '¿Ensamblaron hoy?',
  'adorapp', 'ADORACIÓN CAF', '¿Ensamblaron hoy?',
  'Hola {{nombre}}, ¿la banda{{banda_sufijo}} <strong>ensambló</strong> para el ensamble de {{ensamble_txt}}?<br><br>'
  || 'Con un solo toque confirmás si <strong>se concretó</strong> o <strong>no</strong> (y por qué). '
  || 'Esto nos permite acompañar mejor a cada banda y que el reporte refleje la realidad.<br><br>'
  || '¡Gracias por tu servicio!',
  'Confirmar el ensamble', '{{url}}',
  '#b8860b', true, 'Pastores de Adoración CAF', true
)
ON CONFLICT (slug) DO UPDATE SET
  descripcion = EXCLUDED.descripcion, asunto = EXCLUDED.asunto, from_label = EXCLUDED.from_label,
  kicker = EXCLUDED.kicker, titulo = EXCLUDED.titulo, cuerpo_html = EXCLUDED.cuerpo_html,
  cta_text = EXCLUDED.cta_text, cta_url = EXCLUDED.cta_url, color_acento = EXCLUDED.color_acento,
  mostrar_logo = EXCLUDED.mostrar_logo, firma = EXCLUDED.firma, activo = EXCLUDED.activo,
  updated_at = now();

-- 8) Digest de actividad: excluir las columnas de confirmación (automáticas/server-owned)
--    para que confirmar un ensamble NO se reporte como "editó el orden" (landmine #51).
CREATE OR REPLACE FUNCTION public.activity_digest_items(p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(actor_name text, prio integer, stem text, item text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  e record; real_keys text[];
  v_title text; v_when text; v_n int; bname text; t text; sid text; v_lu text;
  before_songs jsonb; after_songs jsonb; s jsonb; b jsonb;
  added text[]; removed text[]; keych text[]; dirch text[]; parts text[]; fields text[];
  bm uuid[]; am uuid[]; addm text[]; remm text[]; own_new boolean;
BEGIN
  FOR e IN
    SELECT ae.*, m.editor AS actor_editor
    FROM public.audit_events ae
    LEFT JOIN public.members m ON m.id = ae.actor_member_id
    WHERE ae.table_name IN ('songs', 'orders', 'bands')
      AND ae.action IN ('insert', 'update', 'delete')
      AND ae.actor_member_id IS NOT NULL
      AND ae.actor_role IS DISTINCT FROM 'pastor'
      AND (ae.actor_role = 'leader' OR COALESCE(m.editor, false) = true)
      AND ae.occurred_at >= p_start AND ae.occurred_at < p_end
    ORDER BY ae.occurred_at
  LOOP
    actor_name := COALESCE(e.actor_name, 'Alguien');
    SELECT COALESCE(array_agg(k), '{}'::text[]) INTO real_keys
    FROM jsonb_object_keys(COALESCE(e.changes, '{}'::jsonb)) k
    WHERE k NOT IN ('updated_at', 'last_used', 'rehearsal_reminder_sent', 'content_changed_at', 'content_changed_by',
                    'rehearsal_confirmed', 'rehearsal_confirmed_at', 'rehearsal_confirmed_by',
                    'rehearsal_not_done_reason', 'rehearsal_confirm_requested_at', 'rehearsal_confirm_nudged_at');

    IF e.table_name = 'songs' THEN
      v_title := COALESCE((SELECT sg.title FROM public.songs sg WHERE sg.id = e.record_id), e.after->>'title', e.before->>'title', 'una canción');
      IF e.action = 'insert' THEN
        prio := 30; stem := 'cargó canciones nuevas al repertorio'; item := v_title; RETURN NEXT;
      ELSIF e.action = 'delete' THEN
        prio := 50; stem := 'eliminó canciones del repertorio'; item := v_title; RETURN NEXT;
      ELSIF e.action = 'update' THEN
        IF array_length(real_keys, 1) IS NULL THEN CONTINUE; END IF;
        IF real_keys && ARRAY['key', 'original_key'] THEN
          prio := 0; stem := '⚠️ cambió la TONALIDAD de canciones del repertorio';
          item := v_title || ' (' || COALESCE(e.before->>'original_key', e.before->>'key', '?') || ' → ' || COALESCE(e.after->>'original_key', e.after->>'key', '?') || ')';
          RETURN NEXT;
        END IF;
        IF real_keys && ARRAY['structure'] THEN
          own_new := EXISTS (SELECT 1 FROM public.audit_events c WHERE c.table_name = 'songs' AND c.action = 'insert'
                             AND c.record_id = e.record_id AND c.actor_member_id = e.actor_member_id AND c.occurred_at >= p_start - interval '7 days');
          IF own_new THEN prio := 20; stem := 'completó acordes/contenido de canciones nuevas que cargó';
          ELSE prio := 10; stem := '⚠️ editó acordes o contenido de canciones que ya existían'; END IF;
          item := v_title; RETURN NEXT;
        END IF;
        SELECT array_agg(DISTINCT lbl) INTO fields FROM (
          SELECT CASE k WHEN 'title' THEN 'título' WHEN 'artist' THEN 'artista' WHEN 'youtube_url' THEN 'link de YouTube'
            WHEN 'categories' THEN 'categorías' WHEN 'category' THEN 'categorías' WHEN 'bpm' THEN 'BPM' WHEN 'compass' THEN 'compás' END AS lbl
          FROM unnest(real_keys) k) x WHERE lbl IS NOT NULL;
        IF array_length(fields, 1) IS NOT NULL THEN
          prio := 40; stem := 'corrigió datos de la ficha de canciones'; item := v_title || ' (' || array_to_string(fields, ', ') || ')'; RETURN NEXT;
        END IF;
      END IF;

    ELSIF e.table_name = 'orders' THEN
      v_when := to_char(COALESCE((e.after->>'date')::date, (e.before->>'date')::date), 'DD/MM');
      IF e.action = 'insert' THEN
        v_n := COALESCE(jsonb_array_length(e.after->'songs'), 0);
        v_lu := CASE WHEN e.after->'lineup'->>'mode' = 'custom' THEN ', formación de ' || jsonb_array_length(e.after->'lineup'->'members')
                          || CASE WHEN jsonb_array_length(e.after->'lineup'->'members') = 1 THEN ' integrante' ELSE ' integrantes' END
                     WHEN e.after->'lineup'->>'mode' = 'all' THEN ', participan todos' ELSE '' END;
        prio := 60; stem := 'armó órdenes';
        item := 'del ' || v_when || ' (' || v_n || CASE WHEN v_n = 1 THEN ' canción' ELSE ' canciones' END || v_lu || ')';
        RETURN NEXT;
      ELSIF e.action = 'delete' THEN
        prio := 100; stem := 'eliminó órdenes'; item := 'del ' || v_when; RETURN NEXT;
      ELSIF e.action = 'update' THEN
        IF array_length(real_keys, 1) IS NULL THEN CONTINUE; END IF;
        IF real_keys && ARRAY['songs'] THEN
          before_songs := COALESCE(e.before->'songs', '[]'::jsonb); after_songs := COALESCE(e.after->'songs', '[]'::jsonb);
          added := '{}'; removed := '{}'; keych := '{}'; dirch := '{}';
          FOR s IN SELECT value FROM jsonb_array_elements(after_songs) LOOP
            sid := s->>'songId';
            t := COALESCE((SELECT sg.title FROM public.songs sg WHERE sg.id::text = sid), 'una canción');
            SELECT value INTO b FROM jsonb_array_elements(before_songs) WHERE value->>'songId' = sid LIMIT 1;
            IF b IS NULL THEN added := added || t;
            ELSE
              IF (b->>'key') IS DISTINCT FROM (s->>'key') THEN keych := keych || (t || ' (' || COALESCE(b->>'key', '?') || ' → ' || COALESCE(s->>'key', '?') || ')'); END IF;
              IF (b->>'directorId') IS DISTINCT FROM (s->>'directorId') OR (b->>'directorId2') IS DISTINCT FROM (s->>'directorId2') THEN
                dirch := dirch || (t || ' → ' || COALESCE(NULLIF(concat_ws(' y ', (SELECT mm.name FROM public.members mm WHERE mm.id::text = s->>'directorId'), (SELECT mm.name FROM public.members mm WHERE mm.id::text = s->>'directorId2')), ''), 'sin director'));
              END IF;
            END IF;
          END LOOP;
          FOR b IN SELECT value FROM jsonb_array_elements(before_songs) LOOP
            sid := b->>'songId';
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(after_songs) WHERE value->>'songId' = sid) THEN
              removed := removed || COALESCE((SELECT sg.title FROM public.songs sg WHERE sg.id::text = sid), 'una canción');
            END IF;
          END LOOP;
          parts := '{}';
          IF array_length(added, 1)   IS NOT NULL THEN parts := parts || ('agregó ' || public._join_names(added[1:9], array_length(added, 1))); END IF;
          IF array_length(removed, 1) IS NOT NULL THEN parts := parts || ('quitó ' || public._join_names(removed[1:9], array_length(removed, 1))); END IF;
          IF array_length(keych, 1)   IS NOT NULL THEN parts := parts || ('cambió el tono en el orden de ' || public._join_names(keych[1:9], array_length(keych, 1))); END IF;
          IF array_length(dirch, 1)   IS NOT NULL THEN parts := parts || ('cambió el director de ' || public._join_names(dirch[1:9], array_length(dirch, 1))); END IF;
          prio := 70; stem := 'cambió las canciones de órdenes';
          item := 'del ' || v_when || CASE WHEN array_length(parts, 1) IS NULL THEN ' (reordenó)' ELSE ' — ' || array_to_string(parts, '; ') END;
          RETURN NEXT;
        END IF;
        IF real_keys && ARRAY['lineup'] THEN
          prio := 65; stem := 'definió la formación de órdenes';
          item := 'del ' || v_when || ' (' || CASE WHEN e.after->'lineup'->>'mode' = 'custom' THEN jsonb_array_length(e.after->'lineup'->'members')
                                                        || CASE WHEN jsonb_array_length(e.after->'lineup'->'members') = 1 THEN ' integrante' ELSE ' integrantes' END
                                                   WHEN e.after->'lineup'->>'mode' = 'all' THEN 'participan todos' ELSE 'sin formación' END || ')';
          RETURN NEXT;
        END IF;
        IF real_keys && ARRAY['status'] THEN
          prio := 80; stem := 'cambió el estado de órdenes';
          item := 'del ' || v_when || ' → ' || CASE e.after->>'status' WHEN 'completed' THEN 'completado' WHEN 'cancelled' THEN 'cancelado'
                    WHEN 'scheduled' THEN 'reabierto (programado)' ELSE COALESCE(e.after->>'status', '?') END;
          RETURN NEXT;
        END IF;
        SELECT array_agg(DISTINCT lbl) INTO fields FROM (
          SELECT CASE k WHEN 'date' THEN 'fecha' WHEN 'time' THEN 'hora' WHEN 'band_id' THEN 'banda' WHEN 'meeting_type' THEN 'tipo de reunión'
            WHEN 'rehearsal_date' THEN 'ensamble' WHEN 'rehearsal_time' THEN 'ensamble' WHEN 'feedback' THEN 'comentario' END AS lbl
          FROM unnest(real_keys) k) x WHERE lbl IS NOT NULL;
        IF array_length(fields, 1) IS NOT NULL THEN
          prio := 90; stem := 'editó datos de órdenes'; item := 'del ' || v_when || ' (' || array_to_string(fields, ', ') || ')'; RETURN NEXT;
        END IF;
      END IF;

    ELSIF e.table_name = 'bands' THEN
      bname := COALESCE((SELECT bd.name FROM public.bands bd WHERE bd.id = e.record_id), e.after->>'name', e.before->>'name', 'una banda');
      IF e.action = 'insert' THEN prio := 110; stem := 'creó bandas'; item := bname; RETURN NEXT;
      ELSIF e.action = 'delete' THEN prio := 140; stem := 'eliminó bandas'; item := bname; RETURN NEXT;
      ELSIF e.action = 'update' THEN
        IF array_length(real_keys, 1) IS NULL THEN CONTINUE; END IF;
        IF real_keys && ARRAY['members'] THEN
          SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO bm FROM jsonb_array_elements_text(COALESCE(e.before->'members', '[]'::jsonb)) x;
          SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO am FROM jsonb_array_elements_text(COALESCE(e.after->'members',  '[]'::jsonb)) x;
          SELECT COALESCE(array_agg(mm.name), '{}'::text[]) INTO addm FROM public.members mm WHERE mm.id = ANY(am) AND NOT (mm.id = ANY(bm));
          SELECT COALESCE(array_agg(mm.name), '{}'::text[]) INTO remm FROM public.members mm WHERE mm.id = ANY(bm) AND NOT (mm.id = ANY(am));
          IF array_length(addm, 1) IS NOT NULL THEN prio := 120; stem := 'sumó integrantes a bandas'; item := public._join_names(addm[1:9], array_length(addm, 1)) || ' a ' || bname; RETURN NEXT; END IF;
          IF array_length(remm, 1) IS NOT NULL THEN prio := 121; stem := 'quitó integrantes de bandas'; item := public._join_names(remm[1:9], array_length(remm, 1)) || ' de ' || bname; RETURN NEXT; END IF;
        END IF;
        IF real_keys && ARRAY['name', 'meeting_type', 'meeting_day', 'meeting_time', 'active'] THEN
          prio := 130; stem := 'editó datos de bandas'; item := bname; RETURN NEXT;
        END IF;
      END IF;
    END IF;
  END LOOP;

  FOR e IN
    SELECT t.band_id, t.member_id, t.expires_at, t.created_at, a.name AS who_name, a.role AS who_role, a.editor AS who_editor
    FROM public.band_temporary_members t JOIN public.members a ON a.id = t.added_by
    WHERE t.created_at >= p_start AND t.created_at < p_end AND a.role IS DISTINCT FROM 'pastor'
      AND (a.role = 'leader' OR COALESCE(a.editor, false) = true)
    ORDER BY t.created_at
  LOOP
    actor_name := COALESCE(e.who_name, 'Alguien');
    prio := 122; stem := 'sumó integrantes temporales a bandas';
    item := COALESCE((SELECT mm.name FROM public.members mm WHERE mm.id = e.member_id), 'alguien')
         || ' a ' || COALESCE((SELECT bd.name FROM public.bands bd WHERE bd.id = e.band_id), 'una banda')
         || ' (hasta el ' || to_char(e.expires_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'DD/MM') || ')';
    RETURN NEXT;
  END LOOP;
END;
$function$;

-- 9) Cron cada 15 min. La función se auto-gatea (v_launch 1/1/2027) → inerte hasta entonces.
DO $do$
BEGIN
  PERFORM cron.unschedule('rehearsal-confirm-reminders');
EXCEPTION WHEN OTHERS THEN NULL;
END
$do$;
SELECT cron.schedule('rehearsal-confirm-reminders', '*/15 * * * *',
  $$SELECT public.send_rehearsal_confirmation_requests();$$);
