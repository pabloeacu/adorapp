-- Correo: fusión de avisos repetidos + alerta "atascado" que distingue lento de caído.
--
-- Qué pasó (26-dic-2026 16:15 ART): llegó a los pastores la alerta "13 correo(s)
-- atascados sin enviarse (>1 h). El envío de correo podría estar caído". NO había
-- caída: un mismo orden se editó 4 veces en 20 minutos (14:48, 15:00, 15:01 y 15:08;
-- el freno del trigger es de 90 s) y cada edición encoló un 'orden-editado' para ~25
-- personas → 99 correos. El worker (EF send-emails) sacaba UNO por minuto, así que
-- la ráfaga tardó ~100 min en vaciarse; a la hora, los últimos todavía esperaban y
-- el monitor los contó como "atascados". Misma causa en las alertas del 13/10,
-- 20/10, 30/10 y 31/10. Y de paso: cada persona recibió 4 correos casi iguales.
--
-- Fix en tres capas (esta migración cubre las dos de la base; la del worker va en
-- supabase/functions/send-emails/index.ts + coalesce.ts, desplegado aparte):
--   1. Worker por LOTE: hasta 6 correos por latido a destinatarios distintos (antes 1).
--   2. FUSIÓN: el worker funde los 'orden-editado' pendientes del mismo destinatario y
--      el mismo orden en UN correo que enumera todos los cambios. Para eso el trigger
--      necesita dejar la clave del orden en las variables → (A) abajo.
--   3. MONITOR: "atascado" = hay pendientes de >1 h Y el motor no envió NADA en los
--      últimos 20 minutos. Si el correo sigue saliendo, no es una caída → (B) y (C).
--
-- (A) notify_on_order_update: agrega 'order_id' a las variables de 'orden-editado'.
--     Se parchea la definición VIVA con replace() sobre un ancla única (la función
--     tiene ~150 líneas y el repo no guarda su última versión completa; reescribirla a
--     mano era más riesgoso que un parche verificable). El bloque es idempotente:
--     si ya está parcheada no hace nada; si no encuentra el ancla, FALLA (no deja la
--     función a medias). La plantilla ignora variables que no usa.
DO $patch$
DECLARE
  v_src    text;
  v_anchor text := $a$'ensamble', v_ensamble, 'area_nota', v_area_nota,$a$;
  v_patch  text := $a$'ensamble', v_ensamble, 'area_nota', v_area_nota, 'order_id', NEW.id::text,$a$;
BEGIN
  v_src := pg_get_functiondef('public.notify_on_order_update()'::regprocedure);
  IF position($a$'order_id', NEW.id::text$a$ IN v_src) > 0 THEN
    RAISE NOTICE 'notify_on_order_update: ya incluye order_id, sin cambios';
    RETURN;
  END IF;
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'notify_on_order_update: ancla no encontrada; no se parchea';
  END IF;
  v_src := replace(v_src, v_anchor, v_patch);
  EXECUTE v_src;
  -- Verificación: la definición nueva tiene que tener la clave exactamente una vez.
  v_src := pg_get_functiondef('public.notify_on_order_update()'::regprocedure);
  IF (length(v_src) - length(replace(v_src, $a$'order_id', NEW.id::text$a$, ''))) / length($a$'order_id', NEW.id::text$a$) <> 1 THEN
    RAISE EXCEPTION 'notify_on_order_update: el parche no quedó como se esperaba';
  END IF;
END $patch$;

-- (B) Monitor: señal 2 ("correo atascado") solo si el motor está realmente parado.
--     Todo lo demás (señales 1/3/4, cupos diarios por tipo, fan-out a pastores,
--     BEGIN/EXCEPTION) queda IDÉNTICO a 20260916_monitor_alertas_por_tipo.sql.
CREATE OR REPLACE FUNCTION public.check_system_health(p_now timestamptz DEFAULT NULL)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz; v_fecha text; v_fecha_date text;
  v_problems text := ''; v_summary text := '';
  v_count int; v_new int := 0; v_c int; v_pastor record;
  v_last_sent timestamptz;
  v_t_failed boolean := false; v_t_stuck boolean := false;
  v_t_cron boolean := false; v_t_errors boolean := false;
BEGIN
  v_now := COALESCE(p_now, now());
  v_fecha := to_char((v_now AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'DD/MM/YYYY HH24:MI');
  v_fecha_date := to_char((v_now AT TIME ZONE 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD');

  SELECT count(*) INTO v_count FROM public.email_queue
    WHERE status='failed' AND created_at > v_now - interval '24 hours';
  IF v_count > 0 THEN
    v_t_failed := true;
    v_problems := v_problems || '• <strong>'||v_count||'</strong> correo(s) fallaron en las últimas 24 h.<br>';
    v_summary := v_summary || v_count || ' correo(s) fallidos. ';
  END IF;

  -- Señal 2: ATASCADO = pendientes de más de 1 h Y ningún envío en los últimos 20 min.
  -- Una ráfaga grande que sigue saliendo (el motor envía cada minuto) NO es una caída:
  -- antes se avisaba igual ("podría estar caído") y era una falsa alarma (26-dic-2026).
  SELECT count(*) INTO v_count FROM public.email_queue
    WHERE status='pending' AND created_at < v_now - interval '1 hour';
  IF v_count > 0 THEN
    SELECT max(created_at) INTO v_last_sent FROM public.sent_emails WHERE created_at <= v_now;
    IF v_last_sent IS NULL OR v_last_sent < v_now - interval '20 minutes' THEN
      v_t_stuck := true;
      v_problems := v_problems || '• <strong>'||v_count||'</strong> correo(s) esperan hace más de 1 h y el motor no envió nada en los últimos 20 min. El envío de correo parece caído.<br>';
      v_summary := v_summary || v_count || ' correo(s) atascados. ';
    END IF;
  END IF;

  SELECT count(*) INTO v_count FROM cron.job_run_details
    WHERE status='failed' AND start_time > v_now - interval '24 hours';
  IF v_count > 0 THEN
    v_t_cron := true;
    v_problems := v_problems || '• <strong>'||v_count||'</strong> corrida(s) de tareas automáticas fallaron en 24 h.<br>';
    v_summary := v_summary || v_count || ' cron(s) fallidos. ';
  END IF;

  SELECT count(*) INTO v_count FROM public.error_log
    WHERE severity IN ('error','fatal') AND occurred_at > v_now - interval '24 hours'
      AND COALESCE(resolved,false)=false AND COALESCE(context->>'kind','')<>'stale-chunk'
      AND message NOT ILIKE '%Importing a module script failed%' AND message NOT ILIKE '%Script error%';
  IF v_count > 0 THEN
    v_t_errors := true;
    v_problems := v_problems || '• <strong>'||v_count||'</strong> error(es) nuevos serios en 24 h (revisá <em>error_log</em>).<br>';
    v_summary := v_summary || v_count || ' error(es) serios. ';
  END IF;

  IF v_problems = '' THEN RETURN; END IF;

  IF v_t_failed THEN
    INSERT INTO public.email_throttle (key, last_sent_at)
    VALUES ('system_health:mail_failed:'||v_fecha_date, now()) ON CONFLICT (key) DO NOTHING;
    GET DIAGNOSTICS v_c = ROW_COUNT; v_new := v_new + v_c;
  END IF;
  IF v_t_stuck THEN
    INSERT INTO public.email_throttle (key, last_sent_at)
    VALUES ('system_health:mail_stuck:'||v_fecha_date, now()) ON CONFLICT (key) DO NOTHING;
    GET DIAGNOSTICS v_c = ROW_COUNT; v_new := v_new + v_c;
  END IF;
  IF v_t_cron THEN
    INSERT INTO public.email_throttle (key, last_sent_at)
    VALUES ('system_health:cron_failed:'||v_fecha_date, now()) ON CONFLICT (key) DO NOTHING;
    GET DIAGNOSTICS v_c = ROW_COUNT; v_new := v_new + v_c;
  END IF;
  IF v_t_errors THEN
    INSERT INTO public.email_throttle (key, last_sent_at)
    VALUES ('system_health:errors:'||v_fecha_date, now()) ON CONFLICT (key) DO NOTHING;
    GET DIAGNOSTICS v_c = ROW_COUNT; v_new := v_new + v_c;
  END IF;

  IF v_new = 0 THEN RETURN; END IF;

  FOR v_pastor IN
    SELECT user_id, email, name FROM public.members
    WHERE role='pastor' AND active=true AND user_id IS NOT NULL AND email IS NOT NULL AND email <> ''
  LOOP
    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, is_global)
      VALUES (v_pastor.user_id, '⚠️ Alerta del sistema AdorAPP',
              'Necesita atención: '||trim(v_summary)||' Mirá el correo o la base para el detalle.', 'alert', false);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.error_log (message, severity, context)
      VALUES ('check_system_health: fallo push a un pastor', 'warning',
              jsonb_build_object('user_id', v_pastor.user_id, 'error', SQLERRM));
    END;
    BEGIN
      PERFORM public.encolar_email('sistema-alerta', v_pastor.email, v_pastor.name,
        jsonb_build_object('nombre', public._html_escape(COALESCE(v_pastor.name,'')),
          'fecha', v_fecha, 'problemas', v_problems), 1::smallint);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.error_log (message, severity, context)
      VALUES ('check_system_health: fallo mail a un pastor', 'warning',
              jsonb_build_object('email', v_pastor.email, 'error', SQLERRM));
    END;
  END LOOP;

EXCEPTION WHEN OTHERS THEN
  BEGIN
    INSERT INTO public.error_log (message, severity, context)
    VALUES ('check_system_health: fallo general', 'error', jsonb_build_object('error', SQLERRM));
  EXCEPTION WHEN OTHERS THEN NULL; END;
END;
$function$;

-- (C) Panel "Salud del sistema": espeja la señal nueva. `stuck_1h` pasa a contar solo
--     los atascados de verdad (mismo criterio que el monitor, así panel y alerta nunca
--     se contradicen) y se agrega `delayed_1h` (esperan >1 h pero el correo sigue
--     saliendo: informativo, no 'warn'). Gate is_pastor() con COALESCE (landmine #71).
CREATE OR REPLACE FUNCTION public.system_health_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_mail_failed int; v_mail_old int; v_mail_stuck int; v_mail_delayed int; v_mail_pending int; v_last_sent timestamptz;
  v_worker_last timestamptz; v_cron_failed int; v_cron_active int; v_site record;
  v_err_serious int; v_err_latest record;
  v_mail_status text; v_cron_status text; v_site_status text; v_err_status text; v_overall text;
BEGIN
  IF NOT COALESCE(public.is_pastor(), false) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT count(*) INTO v_mail_failed FROM public.email_queue WHERE status='failed' AND created_at > v_now - interval '24 hours';
  SELECT count(*) INTO v_mail_old FROM public.email_queue WHERE status='pending' AND created_at < v_now - interval '1 hour';
  SELECT count(*) INTO v_mail_pending FROM public.email_queue WHERE status='pending';
  SELECT max(created_at) INTO v_last_sent FROM public.sent_emails;
  -- Mismo criterio que check_system_health: atascado = viejos pendientes Y motor sin enviar 20 min.
  IF v_mail_old > 0 AND (v_last_sent IS NULL OR v_last_sent < v_now - interval '20 minutes') THEN
    v_mail_stuck := v_mail_old; v_mail_delayed := 0;
  ELSE
    v_mail_stuck := 0; v_mail_delayed := v_mail_old;
  END IF;
  SELECT max(d.start_time) INTO v_worker_last FROM cron.job_run_details d JOIN cron.job j ON j.jobid=d.jobid WHERE j.jobname='send-emails-worker' AND d.status='succeeded';
  SELECT count(*) INTO v_cron_failed FROM cron.job_run_details WHERE status='failed' AND start_time > v_now - interval '24 hours';
  SELECT count(*) INTO v_cron_active FROM cron.job WHERE active;
  SELECT ok, checked_at, status_code, response_time_ms INTO v_site FROM public.health_checks ORDER BY checked_at DESC LIMIT 1;
  SELECT count(*) INTO v_err_serious FROM public.error_log
    WHERE severity IN ('error','fatal') AND occurred_at > v_now - interval '24 hours'
      AND COALESCE(resolved,false)=false AND COALESCE(context->>'kind','')<>'stale-chunk'
      AND message NOT ILIKE '%Importing a module script failed%' AND message NOT ILIKE '%Script error%';
  SELECT left(message,140) AS message, occurred_at, severity INTO v_err_latest FROM public.error_log
    WHERE severity IN ('error','fatal') AND occurred_at > v_now - interval '24 hours'
      AND COALESCE(resolved,false)=false AND COALESCE(context->>'kind','')<>'stale-chunk'
      AND message NOT ILIKE '%Importing a module script failed%' AND message NOT ILIKE '%Script error%'
    ORDER BY occurred_at DESC LIMIT 1;
  v_mail_status := CASE WHEN v_mail_failed>0 OR v_mail_stuck>0 THEN 'warn' ELSE 'ok' END;
  v_cron_status := CASE WHEN v_cron_failed>0 THEN 'warn' ELSE 'ok' END;
  v_site_status := CASE WHEN v_site.checked_at IS NULL THEN 'unknown'
                        WHEN v_site.checked_at < v_now - interval '12 hours' THEN 'unknown'
                        WHEN v_site.ok THEN 'ok' ELSE 'warn' END;
  v_err_status  := CASE WHEN v_err_serious>0 THEN 'warn' ELSE 'ok' END;
  v_overall     := CASE WHEN 'warn' IN (v_mail_status,v_cron_status,v_site_status,v_err_status) THEN 'warn' ELSE 'ok' END;
  RETURN jsonb_build_object(
    'generated_at', v_now, 'overall', v_overall,
    'mail', jsonb_build_object('failed_24h',v_mail_failed,'stuck_1h',v_mail_stuck,'delayed_1h',v_mail_delayed,'pending_now',v_mail_pending,'last_sent_at',v_last_sent,'worker_last_run',v_worker_last,'status',v_mail_status),
    'crons', jsonb_build_object('active',v_cron_active,'failed_24h',v_cron_failed,'status',v_cron_status),
    'site', jsonb_build_object('ok',v_site.ok,'checked_at',v_site.checked_at,'status_code',v_site.status_code,'response_time_ms',v_site.response_time_ms,'status',v_site_status),
    'errors', jsonb_build_object('serious_24h',v_err_serious,'latest',CASE WHEN v_err_latest.occurred_at IS NULL THEN NULL ELSE jsonb_build_object('message',v_err_latest.message,'occurred_at',v_err_latest.occurred_at,'severity',v_err_latest.severity) END,'status',v_err_status)
  );
END;
$function$;

-- Nota: CREATE OR REPLACE conserva dueño y permisos de las dos funciones (el monitor
-- sigue sin EXECUTE para anon/authenticated y el panel sigue solo para authenticated
-- con el gate adentro). Se verifica la ACL después de aplicar.
