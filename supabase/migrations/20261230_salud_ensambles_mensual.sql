-- ============================================================================
-- "Salud de los ensambles" → MENSUAL + nuevo ítem de medición (confirmación real)
-- ----------------------------------------------------------------------------
-- Cambios (pedido de Paul, 2026-12-30):
--  (a) Cadencia TRIMESTRAL → MENSUAL: del 1 al último día de cada mes, llega el día 3 del
--      mes siguiente (cubre el mes anterior completo). Día 3 (no 1): da 2 días de gracia para
--      que lleguen las confirmaciones de los ensambles de fin de mes (ver auditoría F2, el
--      nudge del día 1 a las 09:00 no alcanzaba el reporte del día 1) — decisión de Paul.
--  (b) Nuevo numerador: "concretado" = el LÍDER lo CONFIRMÓ (rehearsal_confirmed IS TRUE),
--      no "no fue suspendido". Separa "ensambles concretados / programados" de "servicios
--      sin ensamble programado" (decisión de Paul), y lista los MOTIVOS de los no concretados.
--  Primer reporte: 3/2/2027 (cubre enero 2027), el primer mes con confirmaciones.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.send_ensamble_health_report(p_now timestamp with time zone DEFAULT now(), p_force boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today date; v_first_month date := DATE '2027-01-01';  -- primer mes medido (con confirmaciones)
  v_month_start date; v_period_end date; v_n int;
  v_stats jsonb; v_periodo text; v_member record; v_items text; v_bandrec record; v_relevant jsonb;
  v_prog int; v_conc int; v_noconc int; v_sinens int; v_susp int; v_sinconf int;
  v_brk text; v_rsn jsonb; v_pct text;
BEGIN
  v_today := (p_now AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_period_end := date_trunc('month', v_today)::date;                 -- 1º del mes actual
  v_month_start := (date_trunc('month', v_today) - interval '1 month')::date;  -- 1º del mes anterior

  IF NOT p_force THEN
    -- el día 3 de cada mes (2 días de gracia para las confirmaciones de fin de mes), y solo
    -- desde el primer mes con confirmaciones. El período sigue siendo el mes anterior completo
    -- (v_month_start..v_period_end), porque date_trunc('month', día 3) = el 1º del mes actual.
    IF EXTRACT(day FROM v_today)::int <> 3 THEN RETURN; END IF;
    IF v_month_start < v_first_month THEN RETURN; END IF;
  END IF;

  INSERT INTO public.email_throttle (key, last_sent_at) VALUES ('ensamble_health:' || v_month_start::text, now())
    ON CONFLICT (key) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN; END IF;

  v_periodo := to_char(v_month_start, 'DD/MM/YYYY') || ' al ' || to_char(v_period_end - 1, 'DD/MM/YYYY');

  SELECT jsonb_agg(jsonb_build_object(
           'band_id', s.band_id, 'name', s.name,
           'programados', s.programados, 'concretados', s.concretados, 'sin_ensamble', s.sin_ensamble,
           'suspendidos', s.suspendidos, 'sin_confirmar', s.sin_confirmar, 'confirmados_no', s.confirmados_no,
           'pct', s.pct, 'reasons', s.reasons) ORDER BY s.name)
    INTO v_stats
    FROM (
      SELECT b.id AS band_id, b.name,
             count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL) AS programados,
             count(*) FILTER (WHERE o.rehearsal_confirmed IS TRUE) AS concretados,
             count(*) FILTER (WHERE o.rehearsal_date IS NULL) AS sin_ensamble,
             count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL AND o.rehearsal_suspended_at IS NOT NULL) AS suspendidos,
             count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL AND o.rehearsal_suspended_at IS NULL AND o.rehearsal_confirmed IS NULL) AS sin_confirmar,
             count(*) FILTER (WHERE o.rehearsal_confirmed IS FALSE) AS confirmados_no,
             CASE WHEN count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL) > 0
               THEN round(100.0 * count(*) FILTER (WHERE o.rehearsal_confirmed IS TRUE)
                          / count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL))::int
               ELSE NULL END AS pct,
             (SELECT jsonb_agg(jsonb_build_object('reason', rr.reason, 'n', rr.n) ORDER BY rr.n DESC, rr.reason)
                FROM (SELECT COALESCE(NULLIF(btrim(o3.rehearsal_not_done_reason), ''), '(sin motivo)') AS reason, count(*) n
                        FROM public.orders o3
                       WHERE o3.band_id = b.id AND o3.date >= v_month_start AND o3.date < v_period_end
                         AND o3.status IS DISTINCT FROM 'cancelled' AND o3.rehearsal_confirmed IS FALSE
                       GROUP BY 1) rr) AS reasons
        FROM public.orders o JOIN public.bands b ON b.id = o.band_id
       WHERE o.date >= v_month_start AND o.date < v_period_end AND o.status IS DISTINCT FROM 'cancelled'
       GROUP BY b.id, b.name
    ) s;
  IF v_stats IS NULL THEN RETURN; END IF;

  FOR v_member IN
    SELECT m.id, m.name, m.email, m.role FROM public.members m
    WHERE m.active AND m.role IN ('pastor','leader') AND m.email IS NOT NULL AND m.email <> ''
  LOOP
    IF v_member.role = 'pastor' THEN
      v_relevant := v_stats;
    ELSE
      SELECT jsonb_agg(e) INTO v_relevant
        FROM jsonb_array_elements(v_stats) e
       WHERE EXISTS (SELECT 1 FROM public.bands b
                     WHERE b.id = (e->>'band_id')::uuid AND v_member.id = ANY(b.members));
    END IF;
    IF v_relevant IS NULL OR jsonb_array_length(v_relevant) = 0 THEN CONTINUE; END IF;

    v_items := '';
    FOR v_bandrec IN SELECT value FROM jsonb_array_elements(v_relevant) LOOP
      v_prog    := (v_bandrec.value->>'programados')::int;
      v_conc    := (v_bandrec.value->>'concretados')::int;
      v_sinens  := (v_bandrec.value->>'sin_ensamble')::int;
      v_susp    := (v_bandrec.value->>'suspendidos')::int;
      v_sinconf := (v_bandrec.value->>'sin_confirmar')::int;
      v_noconc  := v_prog - v_conc;
      v_pct     := v_bandrec.value->>'pct';
      v_rsn     := v_bandrec.value->'reasons';

      v_items := v_items
        || '<div style="margin:0 0 14px;padding:12px 14px;border:1px solid #e8d9a8;border-left:4px solid #b8860b;border-radius:8px;background:#fbf7ea;color:#374151;font-size:14px;line-height:1.55;">'
        || '<strong style="color:#8a6508;">' || public._html_escape(v_bandrec.value->>'name') || '</strong> — ';

      IF v_prog > 0 THEN
        v_items := v_items
          || '<strong>' || v_pct || '%</strong> de ensambles concretados ('
          || v_conc || ' de ' || v_prog || CASE WHEN v_prog = 1 THEN ' ensamble programado' ELSE ' ensambles programados' END || ').<br>'
          || public._ensamble_health_phrase(v_pct::int);

        IF v_noconc > 0 THEN
          -- desglose de los no concretados: motivos (confirmados NO) + suspendidos + sin confirmar
          v_brk := '';
          IF v_rsn IS NOT NULL THEN
            SELECT string_agg(public._html_escape(x->>'reason') || ' (×' || (x->>'n') || ')', '; ')
              INTO v_brk FROM jsonb_array_elements(v_rsn) x;
          END IF;
          IF v_susp > 0 THEN v_brk := COALESCE(NULLIF(v_brk,'') || '; ', '') || 'suspendidos (×' || v_susp || ')'; END IF;
          IF v_sinconf > 0 THEN v_brk := COALESCE(NULLIF(v_brk,'') || '; ', '') || 'sin confirmar (×' || v_sinconf || ')'; END IF;
          v_items := v_items
            || '<br><span style="font-size:13px;color:#8a5a2b;">No concretados (' || v_noconc || ')'
            || CASE WHEN NULLIF(v_brk,'') IS NOT NULL THEN ': ' || v_brk ELSE '' END || '.</span>';
        END IF;

        IF v_sinens > 0 THEN
          v_items := v_items
            || '<br><span style="font-size:13px;color:#6b7280;">Además, ' || v_sinens
            || CASE WHEN v_sinens = 1 THEN ' servicio sin ensamble programado' ELSE ' servicios sin ensamble programado' END || '.</span>';
        END IF;
      ELSE
        v_items := v_items
          || 'este mes <strong>no se programaron ensambles</strong> ('
          || v_sinens || CASE WHEN v_sinens = 1 THEN ' servicio' ELSE ' servicios' END || ').<br>'
          || '<em style="color:#8a6508;">Agendar el ensamble ayuda a toda la banda a llegar preparada. «La mano de los diligentes señoreará» (Proverbios 12:24).</em>';
      END IF;

      v_items := v_items || '</div>';
    END LOOP;

    BEGIN
      PERFORM public.encolar_email('salud-ensambles', v_member.email, v_member.name,
        jsonb_build_object('nombre', public._html_escape(COALESCE(v_member.name, '')), 'periodo', v_periodo,
                           'items', v_items, 'url', 'https://adorapp.net.ar/ordenes'), 5::smallint);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'send_ensamble_health_report: fallo para %: %', v_member.email, SQLERRM;
    END;
  END LOOP;
END;
$function$;

-- Plantilla: subtítulo mensual + nota de cálculo actualizada al modelo de confirmación.
-- Upsert (INSERT ... ON CONFLICT) para actualizar la fila existente sin un UPDATE suelto.
INSERT INTO public.email_templates (slug, asunto, descripcion, cuerpo_html)
VALUES (
  'salud-ensambles',
  'Salud de los ensambles — reporte mensual',
  'Reporte mensual de salud de los ensambles (pastores + líderes), por confirmación del líder',
  'Hola {{nombre}}, este es el reporte de <strong>salud de los ensambles</strong> del mes <strong>{{periodo}}</strong>.<br><br>'
  || '{{items}}'
  || '<em style="color:#6b7280;font-size:13px;">Cómo se calcula: cada servicio supone un ensamble. '
  || 'Un ensamble cuenta como <strong>concretado</strong> solo si el líder lo <strong>confirmó</strong> '
  || '(15 min después se le pide confirmar: ¿ensamblaron? sí / no). Un ensamble <strong>reprogramado</strong> '
  || 'se vuelve a pedir confirmación en la fecha nueva; uno <strong>suspendido</strong> o <strong>sin confirmar</strong> '
  || 'no cuenta. Los servicios <strong>sin ensamble programado</strong> se informan aparte.</em><br><br>'
  || 'Sigamos buscando la excelencia para que brille el Rey.'
)
ON CONFLICT (slug) DO UPDATE SET
  asunto = EXCLUDED.asunto, descripcion = EXCLUDED.descripcion,
  cuerpo_html = EXCLUDED.cuerpo_html, updated_at = now();

-- Timing: el reporte corría 08:00 ART (0 11 * * *), ANTES del re-aviso de confirmación de las
-- 09:00 ART → subcontaba los ensambles de fin de mes cuyo nudge sale ese mismo día. Corre a las
-- 11:00 ART (0 14 * * *). La función se auto-gatea al día 3 (EXTRACT(day)=3), con 2 días de
-- gracia para esas confirmaciones; el cron corre a diario. Upsert por nombre (preserva command y jobname).
SELECT cron.schedule('ensamble-health-report', '0 14 * * *', 'SELECT public.send_ensamble_health_report()');
