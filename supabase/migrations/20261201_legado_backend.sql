-- ============================================================================
-- LEGADO 2026 — "La Cápsula del Futuro" — backend AISLADO (prefijo legado_*).
-- ============================================================================
-- Subsistema TEMPORAL para el congreso de jóvenes LEGADO 2026 (sáb 05/12/2026).
-- Principio innegociable (igual que The Chosen): NADA de lo que ya funciona en
-- AdorApp entra en riesgo. Todo vive en tablas/funciones NUEVAS con prefijo
-- legado_*. No toca members, orders, songs, bands, el login, el arranque ni el
-- service worker. Se desarticula con una sola migración de bajada
-- (docs/legado/TEARDOWN.sql). NO reusa funciones de event_* (helper propio
-- _legado_clean) para ser 100% independiente: se puede borrar solo.
--
-- Interfaces:
--   /legado                    -> participación pública (anónima; isla, sin auth)
--   /legado/proyeccion/<slug>  -> proyección pública interactiva (isla; slug secreto)
--   /eventos (pestaña LEGADO)  -> moderación (SOLO pastor; dentro de la app)
--
-- Modelo:
--   legado_settings     -> 1 fila singleton: fase del ciclo de vida + slug secreto.
--   legado_expressions  -> una fila por expresión (pending/approved/rejected).
--
-- Seguridad (molde event_*):
--   * RLS FORZADA. El cliente NUNCA escribe directo.
--   * Escritura pública SOLO por legado_submit (SECURITY DEFINER: saneo, rate-limit,
--     idempotencia, fuerza status='pending', PRE-MARCA sospechosas SIN auto-aprobar).
--   * Proyección pública por legado_projection_feed(slug): devuelve SOLO aprobadas,
--     a prueba de fugas (nunca pending/rejected; valida el slug).
--   * El slug NUNCA se expone a anon por lectura de tabla (anon no lee legado_*).
--     La página pública conoce solo la FASE vía legado_public_state().
--   * Moderación: RPCs authenticated con gate COALESCE(public.is_pastor(), false).
--   * Modo ensayo: 100% client-side; NO toca estas tablas (§40).
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) TABLAS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.legado_settings (
  id               smallint PRIMARY KEY DEFAULT 1,
  phase            text NOT NULL DEFAULT 'disabled',
  projection_slug  text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  title            text NOT NULL DEFAULT 'LEGADO 2026',
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid,
  CONSTRAINT legado_settings_singleton CHECK (id = 1),
  CONSTRAINT legado_settings_phase_chk CHECK (phase IN ('disabled','open','closed','finished'))
);

CREATE TABLE IF NOT EXISTS public.legado_expressions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message       text NOT NULL,
  signature     text,
  status        text NOT NULL DEFAULT 'pending',
  featured      boolean NOT NULL DEFAULT false,
  flagged       boolean NOT NULL DEFAULT false,   -- pre-marca automática (sospechosa)
  flag_reason   text,
  submitter_fp  text,                             -- fingerprint HASHEADO (no-PII): dedup/rate-limit
  created_at    timestamptz NOT NULL DEFAULT now(),
  moderated_at  timestamptz,
  moderated_by  uuid,
  CONSTRAINT legado_expr_status_chk CHECK (status IN ('pending','approved','rejected')),
  CONSTRAINT legado_expr_msg_len   CHECK (char_length(message) BETWEEN 1 AND 90),
  CONSTRAINT legado_expr_sig_len   CHECK (signature IS NULL OR char_length(signature) <= 24)
);

CREATE INDEX IF NOT EXISTS idx_legado_expr_status_created ON public.legado_expressions (status, created_at);
CREATE INDEX IF NOT EXISTS idx_legado_expr_created        ON public.legado_expressions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_legado_expr_fp             ON public.legado_expressions (submitter_fp);
CREATE INDEX IF NOT EXISTS idx_legado_expr_featured       ON public.legado_expressions (featured) WHERE featured;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) RLS + GRANTS (regla #7: GRANT explícito; escritura solo por RPC)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.legado_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legado_settings    FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.legado_expressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legado_expressions FORCE  ROW LEVEL SECURITY;

-- Lectura SOLO pastor (el panel de /eventos). anon no lee NADA (slug secreto).
DROP POLICY IF EXISTS legado_settings_select_pastor ON public.legado_settings;
CREATE POLICY legado_settings_select_pastor ON public.legado_settings FOR SELECT
  TO authenticated USING (public.is_pastor());
DROP POLICY IF EXISTS legado_expr_select_pastor ON public.legado_expressions;
CREATE POLICY legado_expr_select_pastor ON public.legado_expressions FOR SELECT
  TO authenticated USING (public.is_pastor());

-- Mínimo privilegio: revocamos TODO de anon y authenticated (incluye el default-ACL
-- de Supabase: TRUNCATE/REFERENCES/TRIGGER) y re-concedemos SOLO SELECT a
-- authenticated (la RLS lo acota a pastor). anon no toca estas tablas ni para leer:
-- escribe/lee SOLO por RPC SECURITY DEFINER.
REVOKE ALL ON public.legado_settings    FROM anon, authenticated;
REVOKE ALL ON public.legado_expressions FROM anon, authenticated;
GRANT SELECT ON public.legado_settings    TO authenticated;
GRANT SELECT ON public.legado_expressions TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) HELPERS (saneo + pre-marca). Propios de legado (independencia total).
-- ─────────────────────────────────────────────────────────────────────────────
-- Saneo: strip control chars + trim + cap (idéntico al _event_clean probado).
CREATE OR REPLACE FUNCTION public._legado_clean(p_text text, p_max int DEFAULT 200)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  -- Recortamos ANTES del regex/btrim: así no gastamos CPU saneando un payload gigante
  -- que igual se descarta (anti-amplificación). Margen p_max+16 por si colapsan chars
  -- de control, y recorte final a p_max.
  SELECT CASE WHEN p_text IS NULL THEN NULL
    ELSE left(btrim(regexp_replace(left(p_text, p_max + 16), '[\x00-\x1F\x7F]+', ' ', 'g')), p_max) END;
$$;

-- Pre-marca de expresiones SOSPECHOSAS (datos de contacto, enlaces, grosería,
-- grito, caracteres repetidos). SOLO sugiere al moderador; NUNCA rechaza ni
-- auto-aprueba (decisión de Paul: la aprobación es 100% humana).
CREATE OR REPLACE FUNCTION public._legado_flag(p_msg text, p_sig text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $fn$
DECLARE
  v_all     text := lower(coalesce(p_msg,'') || ' ' || coalesce(p_sig,''));
  v_reasons text[] := '{}';
  v_letters int;
  v_upper   int;
BEGIN
  IF v_all ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'  THEN v_reasons := v_reasons || 'posible correo'::text; END IF;
  IF v_all ~ '(https?://|www\.)'                      THEN v_reasons := v_reasons || 'posible enlace'::text; END IF;
  IF regexp_replace(coalesce(p_msg,''), '\D', '', 'g') ~ '\d{7,}' THEN v_reasons := v_reasons || 'posible teléfono'::text; END IF;
  IF p_msg ~ '(.)\1{5,}'                              THEN v_reasons := v_reasons || 'caracteres repetidos'::text; END IF;
  -- Lista conservadora (es). Solo pre-marca para que el moderador mire primero.
  IF v_all ~ '(put[ao]|mierda|carajo|concha|boludo|pelotud[ao]|verga|coger|idiota|estupid[ao]|imbecil|wtf|fuck|shit|puto)' THEN
    v_reasons := v_reasons || 'lenguaje a revisar'::text;
  END IF;
  v_letters := length(regexp_replace(coalesce(p_msg,''), '[^a-zA-ZáéíóúñÁÉÍÓÚÑ]', '', 'g'));
  v_upper   := length(regexp_replace(coalesce(p_msg,''), '[^A-ZÁÉÍÓÚÑ]', '', 'g'));
  IF v_letters >= 12 AND v_upper::numeric / nullif(v_letters,0) > 0.7 THEN
    v_reasons := v_reasons || 'todo en mayúsculas'::text;
  END IF;
  RETURN jsonb_build_object(
    'flagged', array_length(v_reasons,1) IS NOT NULL,
    'reason',  array_to_string(v_reasons, ', '));
END;
$fn$;

REVOKE ALL ON FUNCTION public._legado_clean(text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._legado_flag(text, text) FROM PUBLIC;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) RPC legado_submit(payload) — envío público anónimo de una expresión.
--    anon/authenticated. Fase=open + saneo + idempotencia + rate-limit + pre-marca.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legado_submit(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE
  v_set  public.legado_settings%ROWTYPE;
  v_msg  text := public._legado_clean(p_payload->>'message', 90);
  v_sig  text := nullif(public._legado_clean(p_payload->>'signature', 24), '');
  v_fp   text := md5('legado_fp:' || coalesce(nullif(public._legado_clean(p_payload->>'fp', 80), ''), 'anon'));
  v_cnt  int;
  v_flag jsonb;
  v_row  public.legado_expressions%ROWTYPE;
BEGIN
  SELECT * INTO v_set FROM public.legado_settings WHERE id = 1;
  IF NOT FOUND OR v_set.phase = 'disabled' THEN RAISE EXCEPTION 'deshabilitado'     USING ERRCODE='22023'; END IF;
  IF v_set.phase <> 'open'                 THEN RAISE EXCEPTION 'recepcion_cerrada' USING ERRCODE='22023'; END IF;

  IF v_msg IS NULL OR length(v_msg) < 2 THEN RAISE EXCEPTION 'mensaje_invalido' USING ERRCODE='22023'; END IF;

  -- Serializar por fingerprint (anti doble-tap / carrera).
  PERFORM pg_advisory_xact_lock(hashtext('legado:' || v_fp));

  -- Idempotencia suave: mismo fp + mismo mensaje -> devolver el existente.
  SELECT * INTO v_row FROM public.legado_expressions
    WHERE submitter_fp = v_fp AND message = v_msg
    ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'status', v_row.status, 'already', true);
  END IF;

  -- Anti-flood global (ráfaga por minuto). CROWD-SAFE: un congreso de ~1000 jóvenes
  -- puede enviar todos juntos cuando el host los invita (hasta ~1000/min legítimos),
  -- así que el backstop global es alto (solo frena un loop patológico). El freno real
  -- por persona es el tope por dispositivo de abajo; y NADA se proyecta sin aprobación
  -- humana, así que una ráfaga solo ensucia la cola (los pastores pueden rechazar en
  -- lote o cerrar la recepción como kill-switch).
  SELECT count(*) INTO v_cnt FROM public.legado_expressions WHERE created_at > now() - interval '1 minute';
  IF v_cnt >= 3000 THEN RAISE EXCEPTION 'demasiadas_solicitudes' USING ERRCODE='PT429'; END IF;

  -- Tope por dispositivo (toda la vida del evento): el freno real anti-spam por persona.
  SELECT count(*) INTO v_cnt FROM public.legado_expressions WHERE submitter_fp = v_fp;
  IF v_cnt >= 6 THEN RAISE EXCEPTION 'limite_por_dispositivo' USING ERRCODE='PT429'; END IF;

  -- Backstop total anti-flood. Cuenta SOLO las NO-rechazadas: así un flood (fingerprint
  -- rotado) se RECUPERA rechazándolo en lote o con "vaciar rechazadas" desde el panel,
  -- sin tocar la consola — nunca "ladrillo permanente". Más la fase 'closed' como
  -- kill-switch y la moderación 100% humana (nada se proyecta sin aprobar). Headroom
  -- amplio para un congreso real (~1-2k legados).
  SELECT count(*) INTO v_cnt FROM public.legado_expressions WHERE status <> 'rejected';
  IF v_cnt >= 20000 THEN RAISE EXCEPTION 'demasiadas_solicitudes' USING ERRCODE='PT429'; END IF;

  v_flag := public._legado_flag(v_msg, v_sig);

  INSERT INTO public.legado_expressions (message, signature, submitter_fp, flagged, flag_reason)
  VALUES (v_msg, v_sig, v_fp, (v_flag->>'flagged')::boolean, nullif(v_flag->>'reason',''))
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'status', v_row.status);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_submit(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_submit(jsonb) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) RPC legado_public_state() — SOLO la fase + título (NUNCA el slug).
--    La página pública /legado decide qué pantalla mostrar (§41).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legado_public_state()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $$
  SELECT jsonb_build_object('ok', true, 'phase', s.phase, 'title', s.title)
  FROM public.legado_settings s WHERE s.id = 1;
$$;

REVOKE ALL ON FUNCTION public.legado_public_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_public_state() TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) RPC legado_projection_feed(slug) — feed APROBADO-SOLO para la pantalla gigante.
--    A prueba de fugas: valida el slug y NUNCA devuelve pending/rejected.
--    La proyección pública consume esto por SONDEO (no suscribe la tabla).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legado_projection_feed(p_slug text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_set public.legado_settings%ROWTYPE; v_list jsonb;
BEGIN
  SELECT * INTO v_set FROM public.legado_settings WHERE id = 1;
  IF NOT FOUND OR v_set.projection_slug IS DISTINCT FROM p_slug THEN
    RETURN jsonb_build_object('ok', false);   -- slug inválido: nada que filtrar
  END IF;
  IF v_set.phase = 'disabled' THEN
    RETURN jsonb_build_object('ok', true, 'phase', v_set.phase, 'title', v_set.title, 'expressions', '[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'message', e.message, 'signature', e.signature, 'featured', e.featured
         ) ORDER BY e.created_at), '[]'::jsonb)
    INTO v_list
    FROM public.legado_expressions e
   WHERE e.status = 'approved';
  RETURN jsonb_build_object('ok', true, 'phase', v_set.phase, 'title', v_set.title, 'expressions', v_list);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_projection_feed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_projection_feed(text) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) MODERACIÓN (SOLO pastor). gate COALESCE(is_pastor(), false) (landmine #71/#106).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legado_moderate(p_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_row public.legado_expressions%ROWTYPE; v_me uuid;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_action NOT IN ('approve','reject','revoke','feature','unfeature') THEN RAISE EXCEPTION 'accion_invalida' USING ERRCODE='22023'; END IF;
  v_me := public.my_member_id();
  UPDATE public.legado_expressions SET
    status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'revoke' THEN 'pending' ELSE status END,
    featured = CASE p_action WHEN 'feature' THEN true WHEN 'unfeature' THEN false WHEN 'reject' THEN false ELSE featured END,
    moderated_at = now(), moderated_by = v_me
  WHERE id = p_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_existe' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'status', v_row.status, 'featured', v_row.featured);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_moderate(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_moderate(uuid, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.legado_moderate(uuid, text) FROM anon;

-- Aprobaciones/acciones MASIVAS (pedido de Paul: filtros + lote).
CREATE OR REPLACE FUNCTION public.legado_bulk_moderate(p_ids uuid[], p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_n int; v_me uuid;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_action NOT IN ('approve','reject','revoke','feature','unfeature') THEN RAISE EXCEPTION 'accion_invalida' USING ERRCODE='22023'; END IF;
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN RETURN jsonb_build_object('ok', true, 'n', 0); END IF;
  IF array_length(p_ids, 1) > 2000 THEN RAISE EXCEPTION 'demasiados_ids' USING ERRCODE='22023'; END IF;
  v_me := public.my_member_id();
  UPDATE public.legado_expressions SET
    status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'revoke' THEN 'pending' ELSE status END,
    featured = CASE p_action WHEN 'feature' THEN true WHEN 'unfeature' THEN false WHEN 'reject' THEN false ELSE featured END,
    moderated_at = now(), moderated_by = v_me
  WHERE id = ANY(p_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'n', v_n);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_bulk_moderate(uuid[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_bulk_moderate(uuid[], text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.legado_bulk_moderate(uuid[], text) FROM anon;

-- Vaciar las rechazadas (SOLO pastor): recupera el backstop y limpia la tabla ante un
-- flood. Devuelve cuántas borró. Es la red de recuperación in-app (sin consola).
CREATE OR REPLACE FUNCTION public.legado_purge_rejected()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_n int;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  DELETE FROM public.legado_expressions WHERE status = 'rejected';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'n', v_n);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_purge_rejected() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_purge_rejected() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.legado_purge_rejected() FROM anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8) CICLO DE VIDA (SOLO pastor): fase + rotar slug de proyección.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legado_set_phase(p_phase text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_phase NOT IN ('disabled','open','closed','finished') THEN RAISE EXCEPTION 'fase_invalida' USING ERRCODE='22023'; END IF;
  UPDATE public.legado_settings SET phase = p_phase, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'phase', p_phase);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_set_phase(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_set_phase(text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.legado_set_phase(text) FROM anon;

CREATE OR REPLACE FUNCTION public.legado_rotate_slug()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_slug text;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  v_slug := replace(gen_random_uuid()::text, '-', '');
  UPDATE public.legado_settings SET projection_slug = v_slug, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'slug', v_slug);
END;
$fn$;

REVOKE ALL ON FUNCTION public.legado_rotate_slug() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legado_rotate_slug() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.legado_rotate_slug() FROM anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9) SEED del singleton (arranca DESHABILITADO: nada público funciona hasta que
--    un pastor lo abra desde /eventos). El slug se genera por DEFAULT (secreto).
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public.legado_settings (id, phase, title)
VALUES (1, 'disabled', 'LEGADO 2026')
ON CONFLICT (id) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10) REALTIME para el panel de moderación (multi-moderador en vivo). La RLS
--     sigue gateando: SOLO un pastor recibe los cambios (walrus respeta la policy).
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='legado_expressions'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.legado_expressions';
  END IF;
END $$;
