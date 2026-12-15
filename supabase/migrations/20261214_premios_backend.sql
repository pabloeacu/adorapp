-- ============================================================================
-- PREMIOS #AdoraMultinido — backend AISLADO (prefijo premios_*). MODELO POR ÁREA.
-- ============================================================================
-- Subsistema TEMPORAL para el encuentro de fin de año de las 3 áreas de AdorApp
-- (Adoración, Multimedia, Sonido) — viernes 18/12/2026, 21:00. Premios estilo
-- "People's Choice": QR por consigna → voto público anónimo → proyección con
-- barras en vivo POR ÁREA y reveal de 1 ganador por área (3 por consigna).
--
-- Principio innegociable (igual que LEGADO / The Chosen): NADA de lo que ya funciona
-- en AdorApp entra en riesgo. Todo con prefijo premios_*. No toca members, orders,
-- songs, bands, login, arranque ni service worker. Se desarticula con una sola
-- migración de bajada (docs/premios/TEARDOWN.sql). Helpers propios _premios_*.
--
-- REGLA DE VOTO (definida por Paul):
--   * En cada consigna el votante tiene 3 CASILLEROS, uno por área (Adoración /
--     Multimedia / Sonido). En cada casillero elige HASTA UNA persona de esa área.
--     Puede llenar 1, 2 o los 3 — nunca 2 en la misma área.
--   * El CASILLERO define el área del voto (no se deriva del nominado): una persona
--     que está en 2 áreas (ej. Multimedia+Sonido) aparece en los 2 casilleros y puede
--     sumar en cualquiera de los dos según dónde la elijan.
--   * Cálculo POR ÁREA: ganador del área X en la consigna C = el más votado en el
--     casillero X. Así la mayoría de Adoración no arrasa (cada área compite consigo).
--   * Nominados = SOLO integrantes de la lista (roster). Sin "otro"/write-in
--     (decisión de Paul: evita fragmentar/inflar un premio real).
--
-- Seguridad (molde legado_*):
--   * RLS FORZADA. El cliente NUNCA escribe directo.
--   * Escritura pública SOLO por premios_submit (SECURITY DEFINER: valida fase+estado+
--     área+nominado real, 1 voto por (consigna,dispositivo,área), rate-limit acorde a ~40).
--   * Proyección pública por premios_projection_feed(slug secreto): a prueba de fugas.
--   * nominees_feed expone SOLO nombre/área/foto (NUNCA email/phone/birthdate, #73),
--     y solo con fase='live'.
--   * Control del evento: RPCs authenticated con gate COALESCE(public.is_pastor(), false).
--   * Ganador CONGELADO al revelar (premios_categories.winners jsonb) → estable ante
--     resets/reaperturas y sirve de registro.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) TABLAS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.premios_categories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE,
  name          text NOT NULL,
  subtitle      text,
  sort_order    int  NOT NULL DEFAULT 0,
  state         text NOT NULL DEFAULT 'pending',
  revealed_at   timestamptz,
  winners       jsonb,                       -- snapshot CONGELADO de los 3 ganadores al revelar
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid,
  CONSTRAINT premios_cat_name_len  CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT premios_cat_sub_len   CHECK (subtitle IS NULL OR char_length(subtitle) <= 140),
  CONSTRAINT premios_cat_state_chk CHECK (state IN ('pending','open','closed','revealed'))
);
-- Para una base que ya tenía la v1 sin esta columna (idempotente):
ALTER TABLE public.premios_categories ADD COLUMN IF NOT EXISTS winners jsonb;

CREATE TABLE IF NOT EXISTS public.premios_settings (
  id                  smallint PRIMARY KEY DEFAULT 1,
  phase               text NOT NULL DEFAULT 'disabled',
  projection_slug     text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  title               text NOT NULL DEFAULT 'Premios #AdoraMultinido',
  active_category_id  uuid REFERENCES public.premios_categories(id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid,
  CONSTRAINT premios_settings_singleton CHECK (id = 1),
  CONSTRAINT premios_settings_phase_chk CHECK (phase IN ('disabled','live','finished'))
);

-- premios_votes: un voto por (consigna, dispositivo, ÁREA). area = casillero (slug
-- canónico). Siempre apunta a un integrante real (roster-only). nominee_name es un
-- snapshot de respaldo (el display usa el join fresco a members).
CREATE TABLE IF NOT EXISTS public.premios_votes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id        uuid NOT NULL REFERENCES public.premios_categories(id) ON DELETE CASCADE,
  area               text NOT NULL,            -- 'adoracion' | 'multimedia' | 'sonido' (el CASILLERO)
  nominee_member_id  uuid NOT NULL,            -- SNAPSHOT (sin FK a members: aislamiento)
  nominee_name       text NOT NULL,            -- snapshot de respaldo
  submitter_fp       text NOT NULL,            -- fingerprint HASHEADO (no-PII)
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT premios_vote_area_chk  CHECK (area IN ('adoracion','multimedia','sonido')),
  CONSTRAINT premios_vote_name_len  CHECK (char_length(nominee_name) BETWEEN 1 AND 80),
  CONSTRAINT premios_vote_unique_per_device_area UNIQUE (category_id, submitter_fp, area)
);

CREATE INDEX IF NOT EXISTS idx_premios_cat_sort        ON public.premios_categories (sort_order, created_at);
CREATE INDEX IF NOT EXISTS idx_premios_votes_cat_area  ON public.premios_votes (category_id, area);
CREATE INDEX IF NOT EXISTS idx_premios_votes_member    ON public.premios_votes (category_id, area, nominee_member_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) RLS + GRANTS (regla #7: GRANT explícito; escritura solo por RPC)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.premios_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premios_categories FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.premios_settings   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premios_settings   FORCE  ROW LEVEL SECURITY;
ALTER TABLE public.premios_votes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premios_votes      FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS premios_cat_select_pastor      ON public.premios_categories;
CREATE POLICY premios_cat_select_pastor      ON public.premios_categories FOR SELECT
  TO authenticated USING ((SELECT public.is_pastor()));
DROP POLICY IF EXISTS premios_settings_select_pastor ON public.premios_settings;
CREATE POLICY premios_settings_select_pastor ON public.premios_settings FOR SELECT
  TO authenticated USING ((SELECT public.is_pastor()));
DROP POLICY IF EXISTS premios_votes_select_pastor    ON public.premios_votes;
CREATE POLICY premios_votes_select_pastor    ON public.premios_votes FOR SELECT
  TO authenticated USING ((SELECT public.is_pastor()));

REVOKE ALL ON public.premios_categories FROM anon, authenticated;
REVOKE ALL ON public.premios_settings   FROM anon, authenticated;
REVOKE ALL ON public.premios_votes      FROM anon, authenticated;
GRANT SELECT ON public.premios_categories TO authenticated;
GRANT SELECT ON public.premios_settings   TO authenticated;
GRANT SELECT ON public.premios_votes      TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) HELPERS. Propios de premios (independencia total).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._premios_clean(p_text text, p_max int DEFAULT 200)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE WHEN p_text IS NULL THEN NULL
    ELSE left(btrim(regexp_replace(left(p_text, p_max + 16), '[\x00-\x1F\x7F]+', ' ', 'g')), p_max) END;
$$;

CREATE OR REPLACE FUNCTION public._premios_slugify(p_name text)
RETURNS text LANGUAGE sql VOLATILE SET search_path TO '' AS $$
  SELECT left(
           nullif(regexp_replace(
             regexp_replace(
               lower(translate(coalesce(p_name,''), 'áéíóúüñÁÉÍÓÚÜÑ ', 'aeiouunaeiouun-')),
               '[^a-z0-9-]', '', 'g'),
             '-+', '-', 'g'),
           ''),
           28)
         || '-' || substr(md5(gen_random_uuid()::text), 1, 4);
$$;

REVOKE ALL ON FUNCTION public._premios_clean(text, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._premios_slugify(text)   FROM PUBLIC, anon, authenticated;

-- ROSTER de nominados: integrantes activos con AL MENOS una de las 3 áreas. Devuelve
-- el ARRAY de áreas (slugs canónicos ∩ {3}) para que el cliente arme los 3 casilleros
-- y la persona multi-área aparezca en los que corresponda. Los pastores SIN área quedan
-- afuera (no tienen bucket). Nombre/área/foto NO son datos personales (#73).
CREATE OR REPLACE FUNCTION public._premios_nominees()
RETURNS TABLE(member_id uuid, name text, areas text[], avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $$
  SELECT m.id, m.name,
         ARRAY(SELECT a FROM unnest(m.areas) a WHERE a IN ('adoracion','multimedia','sonido') ORDER BY a) AS areas,
         m.avatar_url
  FROM public.members m
  WHERE m.active = true
    AND m.areas && ARRAY['adoracion','multimedia','sonido']::text[]
  ORDER BY m.name;
$$;
REVOKE ALL ON FUNCTION public._premios_nominees() FROM PUBLIC, anon, authenticated;

-- Ranking de UN bucket (consigna + área): nominados con su recuento, orden
-- votos DESC, 1er-voto ASC (desempate determinista), nombre ASC. Nombre/foto FRESCOS
-- re-uniendo members (snapshot como respaldo si el miembro ya no está).
CREATE OR REPLACE FUNCTION public._premios_bucket(p_category uuid, p_area text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $$
  SELECT coalesce(jsonb_agg(
           jsonb_build_object('memberId', s."memberId", 'name', s.name, 'avatar', s.avatar, 'votes', s.votes)
           ORDER BY s.votes DESC, s.first_at ASC, s.name ASC), '[]'::jsonb)
  FROM (
    SELECT v.nominee_member_id                           AS "memberId",
           coalesce(max(m.name), max(v.nominee_name))    AS name,
           max(m.avatar_url)                             AS avatar,
           count(*)::int                                 AS votes,
           min(v.created_at)                             AS first_at
    FROM public.premios_votes v
    LEFT JOIN public.members m ON m.id = v.nominee_member_id
    WHERE v.category_id = p_category AND v.area = p_area
    GROUP BY v.nominee_member_id
  ) s;
$$;
REVOKE ALL ON FUNCTION public._premios_bucket(uuid, text) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) RPC premios_nominees_feed() — roster para los 3 casilleros del voto público.
--    anon. Solo con fase='live'. Devuelve nombre/áreas(array)/foto.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.premios_nominees_feed()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_phase text; v_list jsonb;
BEGIN
  SELECT phase INTO v_phase FROM public.premios_settings WHERE id = 1;
  IF v_phase IS DISTINCT FROM 'live' THEN
    RETURN jsonb_build_object('ok', false, 'nominees', '[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'memberId', n.member_id, 'name', n.name, 'areas', n.areas, 'avatar', n.avatar_url
         ) ORDER BY n.name), '[]'::jsonb)
    INTO v_list FROM public._premios_nominees() n;
  RETURN jsonb_build_object('ok', true, 'nominees', v_list);
END;
$fn$;
REVOKE ALL ON FUNCTION public.premios_nominees_feed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_nominees_feed() TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) RPC premios_public_state(slug) — estado de UNA consigna para la página de voto.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.premios_public_state(p_slug text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_set public.premios_settings%ROWTYPE; v_cat public.premios_categories%ROWTYPE;
BEGIN
  SELECT * INTO v_set FROM public.premios_settings WHERE id = 1;
  IF p_slug IS NOT NULL THEN
    SELECT * INTO v_cat FROM public.premios_categories WHERE slug = p_slug;
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'phase', coalesce(v_set.phase, 'disabled'),
    'title', coalesce(v_set.title, 'Premios #AdoraMultinido'),
    'category', CASE WHEN v_cat.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_cat.id, 'name', v_cat.name, 'subtitle', v_cat.subtitle, 'state', v_cat.state) END
  );
END;
$fn$;
REVOKE ALL ON FUNCTION public.premios_public_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_public_state(text) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) RPC premios_submit(payload) — emitir/cambiar el voto en una consigna.
--    anon. Hasta 3 votos (uno por área). payload: { slug, fp, votes:[{area, memberId}] }
--    memberId vacío en un item = RETRACTAR ese casillero.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.premios_submit(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE
  v_set   public.premios_settings%ROWTYPE;
  v_cat   public.premios_categories%ROWTYPE;
  v_fp    text := md5('premios_fp:' || coalesce(nullif(public._premios_clean(p_payload->>'fp', 80), ''), 'anon'));
  v_items jsonb := coalesce(p_payload->'votes', '[]'::jsonb);
  v_item  jsonb;
  v_area  text;
  v_mid   uuid;
  v_name  text;
  v_cnt   int;
  v_set_n int := 0;
BEGIN
  SELECT * INTO v_set FROM public.premios_settings WHERE id = 1;
  IF NOT FOUND OR v_set.phase = 'disabled' THEN RAISE EXCEPTION 'deshabilitado'   USING ERRCODE='22023'; END IF;
  IF v_set.phase <> 'live'                 THEN RAISE EXCEPTION 'evento_cerrado'  USING ERRCODE='22023'; END IF;

  SELECT * INTO v_cat FROM public.premios_categories WHERE slug = public._premios_clean(p_payload->>'slug', 80);
  IF NOT FOUND              THEN RAISE EXCEPTION 'categoria_invalida' USING ERRCODE='22023'; END IF;
  IF v_cat.state <> 'open'  THEN RAISE EXCEPTION 'votacion_cerrada'   USING ERRCODE='22023'; END IF;

  IF jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) > 6 THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE='22023';
  END IF;

  -- Serializar por (consigna, dispositivo) — anti doble-tap / carrera.
  PERFORM pg_advisory_xact_lock(hashtext('premios:' || v_cat.id::text || ':' || v_fp));

  -- Anti-flood acorde a ~40 personas (×3 votos ≈ 120 totales en varios minutos).
  SELECT count(*) INTO v_cnt FROM public.premios_votes WHERE created_at > now() - interval '1 minute';
  IF v_cnt >= 300 THEN RAISE EXCEPTION 'demasiadas_solicitudes' USING ERRCODE='PT429'; END IF;
  SELECT count(*) INTO v_cnt FROM public.premios_votes WHERE category_id = v_cat.id AND created_at > now() - interval '1 minute';
  IF v_cnt >= 150 THEN RAISE EXCEPTION 'demasiadas_solicitudes' USING ERRCODE='PT429'; END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    v_area := public._premios_clean(v_item->>'area', 20);
    IF v_area IS NULL OR v_area NOT IN ('adoracion','multimedia','sonido') THEN
      RAISE EXCEPTION 'area_invalida' USING ERRCODE='22023';
    END IF;
    v_mid := nullif(v_item->>'memberId','')::uuid;

    IF v_mid IS NULL THEN
      -- Retractar este casillero.
      DELETE FROM public.premios_votes WHERE category_id = v_cat.id AND submitter_fp = v_fp AND area = v_area;
    ELSE
      -- Validar SERVER-SIDE que el nominado es elegible EN ESA ÁREA y tomar el nombre fresco.
      SELECT n.name INTO v_name FROM public._premios_nominees() n
        WHERE n.member_id = v_mid AND v_area = ANY(n.areas);
      IF v_name IS NULL THEN RAISE EXCEPTION 'voto_invalido' USING ERRCODE='22023'; END IF;
      INSERT INTO public.premios_votes (category_id, area, nominee_member_id, nominee_name, submitter_fp)
      VALUES (v_cat.id, v_area, v_mid, v_name, v_fp)
      ON CONFLICT (category_id, submitter_fp, area) DO UPDATE
        SET nominee_member_id = EXCLUDED.nominee_member_id,
            nominee_name      = EXCLUDED.nominee_name,
            created_at        = now();
      v_set_n := v_set_n + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'set', v_set_n);
END;
$fn$;
REVOKE ALL ON FUNCTION public.premios_submit(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_submit(jsonb) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6-bis) RPC premios_my_votes(slug, fp) — LECTURA del voto del propio dispositivo.
--    anon. Pre-carga los 3 casilleros al reabrir la página (evita que cambiar UNA
--    área borre las otras dos: el envío manda siempre las 3, vacío = retractar).
--    Hashea el fp IGUAL que premios_submit. Gateada a fase='live' + consigna 'open'
--    (único momento con picker). SIN datos personales (solo nombre/foto, #73).
--    [Aplicada a prod como migración 'premios_my_votes'.]
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.premios_my_votes(p_slug text, p_fp text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE
  v_set   public.premios_settings%ROWTYPE;
  v_cat   public.premios_categories%ROWTYPE;
  v_fp    text := md5('premios_fp:' || coalesce(nullif(public._premios_clean(p_fp, 80), ''), 'anon'));
  v_picks jsonb := jsonb_build_object('adoracion', NULL, 'multimedia', NULL, 'sonido', NULL);
  v_area  text;
  v_obj   jsonb;
BEGIN
  SELECT * INTO v_set FROM public.premios_settings WHERE id = 1;
  IF NOT FOUND OR v_set.phase IS DISTINCT FROM 'live' THEN
    RETURN jsonb_build_object('ok', true, 'picks', v_picks);
  END IF;
  SELECT * INTO v_cat FROM public.premios_categories WHERE slug = public._premios_clean(p_slug, 80);
  IF NOT FOUND OR v_cat.state <> 'open' THEN
    RETURN jsonb_build_object('ok', true, 'picks', v_picks);
  END IF;

  FOREACH v_area IN ARRAY ARRAY['adoracion','multimedia','sonido'] LOOP
    v_obj := NULL;
    SELECT jsonb_build_object(
             'memberId', v.nominee_member_id,
             'name',     coalesce(m.name, v.nominee_name),
             'avatar',   m.avatar_url)
      INTO v_obj
      FROM public.premios_votes v
      LEFT JOIN public.members m ON m.id = v.nominee_member_id
      WHERE v.category_id = v_cat.id AND v.submitter_fp = v_fp AND v.area = v_area;
    IF v_obj IS NOT NULL THEN
      v_picks := jsonb_set(v_picks, ARRAY[v_area], v_obj);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'picks', v_picks);
END;
$fn$;
REVOKE ALL ON FUNCTION public.premios_my_votes(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_my_votes(text, text) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) RPC premios_projection_feed(slug, cat_slug?) — pantalla gigante. 3 buckets por
--    área. anon. Valida el slug SECRETO. En 'revealed' devuelve el snapshot CONGELADO.
--    p_cat_slug opcional: si viene, la pantalla queda FIJA en ESA consigna (una URL
--    de proyección por premio); sin él, sigue la consigna "activa" del panel (maestra).
--    [Actualizada a prod como migración 'premios_projection_feed_per_consigna'.]
-- ─────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.premios_projection_feed(text);
CREATE OR REPLACE FUNCTION public.premios_projection_feed(p_slug text, p_cat_slug text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE
  v_set    public.premios_settings%ROWTYPE;
  v_cat    public.premios_categories%ROWTYPE;
  v_cats   jsonb;
  v_active jsonb := NULL;
  v_voters int := 0;
  v_pin    text := nullif(public._premios_clean(p_cat_slug, 80), '');
BEGIN
  SELECT * INTO v_set FROM public.premios_settings WHERE id = 1;
  IF NOT FOUND OR v_set.projection_slug IS DISTINCT FROM p_slug THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'name', c.name, 'subtitle', c.subtitle, 'state', c.state, 'sortOrder', c.sort_order, 'slug', c.slug
         ) ORDER BY c.sort_order, c.created_at), '[]'::jsonb)
    INTO v_cats FROM public.premios_categories c;

  IF v_pin IS NOT NULL THEN
    SELECT * INTO v_cat FROM public.premios_categories WHERE slug = v_pin;       -- pantalla POR consigna (fija)
  ELSIF v_set.active_category_id IS NOT NULL THEN
    SELECT * INTO v_cat FROM public.premios_categories WHERE id = v_set.active_category_id;  -- pantalla maestra (sigue la activa)
  END IF;

  IF v_cat.id IS NOT NULL THEN
    SELECT count(DISTINCT submitter_fp) INTO v_voters FROM public.premios_votes WHERE category_id = v_cat.id;
    v_active := jsonb_build_object(
      'id', v_cat.id, 'name', v_cat.name, 'subtitle', v_cat.subtitle, 'state', v_cat.state,
      'revealedAt', v_cat.revealed_at, 'voters', v_voters,
      'buckets', jsonb_build_object(
        'adoracion',  public._premios_bucket(v_cat.id, 'adoracion'),
        'multimedia', public._premios_bucket(v_cat.id, 'multimedia'),
        'sonido',     public._premios_bucket(v_cat.id, 'sonido')),
      'winners', v_cat.winners   -- no-null solo cuando state='revealed' (congelado)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'phase', v_set.phase, 'title', v_set.title,
                            'categories', v_cats, 'active', v_active, 'pinned', (v_pin IS NOT NULL));
END;
$fn$;
REVOKE ALL ON FUNCTION public.premios_projection_feed(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.premios_projection_feed(text, text) TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8) CONTROL DEL EVENTO (SOLO pastor). gate COALESCE(is_pastor(), false) (#71/#106).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.premios_set_phase(p_phase text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_phase NOT IN ('disabled','live','finished') THEN RAISE EXCEPTION 'fase_invalida' USING ERRCODE='22023'; END IF;
  UPDATE public.premios_settings SET phase = p_phase, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'phase', p_phase);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.premios_upsert_category(p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE
  v_id   uuid := nullif(p_payload->>'id','')::uuid;
  v_name text := public._premios_clean(p_payload->>'name', 80);
  v_sub  text := nullif(public._premios_clean(p_payload->>'subtitle', 140), '');
  v_row  public.premios_categories%ROWTYPE;
  v_next int;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF v_name IS NULL OR char_length(v_name) < 2 THEN RAISE EXCEPTION 'nombre_invalido' USING ERRCODE='22023'; END IF;
  IF v_id IS NULL THEN
    SELECT coalesce(max(sort_order), 0) + 1 INTO v_next FROM public.premios_categories;
    INSERT INTO public.premios_categories (slug, name, subtitle, sort_order, created_by)
    VALUES (public._premios_slugify(v_name), v_name, v_sub, v_next, public.my_member_id())
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.premios_categories SET
      name = v_name, subtitle = v_sub,
      sort_order = coalesce((p_payload->>'sortOrder')::int, sort_order)
    WHERE id = v_id RETURNING * INTO v_row;
    IF NOT FOUND THEN RAISE EXCEPTION 'no_existe' USING ERRCODE='22023'; END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'slug', v_row.slug);
END;
$fn$;

-- Borrar categoría: NO si es la que está en pantalla (active) — evita papelón en vivo.
CREATE OR REPLACE FUNCTION public.premios_delete_category(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_active uuid;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  SELECT active_category_id INTO v_active FROM public.premios_settings WHERE id = 1;
  IF v_active = p_id THEN RAISE EXCEPTION 'categoria_en_pantalla' USING ERRCODE='22023'; END IF;
  DELETE FROM public.premios_categories WHERE id = p_id;  -- CASCADE borra sus votos
  RETURN jsonb_build_object('ok', true);
END;
$fn$;

-- Cambiar estado. Al pasar a 'revealed' CONGELA los 3 ganadores en winners jsonb.
-- Abrir/mostrar/revelar pone la categoría como activa en pantalla.
CREATE OR REPLACE FUNCTION public.premios_set_category_state(p_id uuid, p_state text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_row public.premios_categories%ROWTYPE; v_winners jsonb;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_state NOT IN ('pending','open','closed','revealed') THEN RAISE EXCEPTION 'estado_invalido' USING ERRCODE='22023'; END IF;

  IF p_state = 'revealed' THEN
    v_winners := jsonb_build_object(
      'frozenAt', now(),
      'adoracion',  public._premios_bucket(p_id, 'adoracion'),
      'multimedia', public._premios_bucket(p_id, 'multimedia'),
      'sonido',     public._premios_bucket(p_id, 'sonido'));
  END IF;

  UPDATE public.premios_categories SET
    state = p_state,
    revealed_at = CASE WHEN p_state = 'revealed' THEN now() ELSE revealed_at END,
    winners     = CASE WHEN p_state = 'revealed' THEN v_winners
                       WHEN p_state = 'open'     THEN NULL   -- reabrir limpia el congelado
                       ELSE winners END
  WHERE id = p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_existe' USING ERRCODE='22023'; END IF;

  IF p_state IN ('open','closed','revealed') THEN
    UPDATE public.premios_settings SET active_category_id = p_id, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_row.id, 'state', v_row.state);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.premios_set_active_category(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.premios_categories WHERE id = p_id) THEN
    RAISE EXCEPTION 'no_existe' USING ERRCODE='22023';
  END IF;
  UPDATE public.premios_settings SET active_category_id = p_id, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'activeCategoryId', p_id);
END;
$fn$;

-- Reset de votos: NO si es la categoría en pantalla y está 'open' (borraría las barras
-- en vivo). 'revealed' está protegido por el snapshot congelado, así que se permite.
CREATE OR REPLACE FUNCTION public.premios_reset_category_votes(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_n int; v_active uuid; v_state text;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  SELECT active_category_id INTO v_active FROM public.premios_settings WHERE id = 1;
  SELECT state INTO v_state FROM public.premios_categories WHERE id = p_id;
  IF v_active = p_id AND v_state = 'open' THEN RAISE EXCEPTION 'categoria_en_pantalla' USING ERRCODE='22023'; END IF;
  DELETE FROM public.premios_votes WHERE category_id = p_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'n', v_n);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.premios_rotate_slug()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
DECLARE v_slug text;
BEGIN
  IF coalesce(public.is_pastor(), false) IS NOT TRUE THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE='42501'; END IF;
  v_slug := replace(gen_random_uuid()::text, '-', '');
  UPDATE public.premios_settings SET projection_slug = v_slug, updated_at = now(), updated_by = public.my_member_id() WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'slug', v_slug);
END;
$fn$;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.premios_set_phase(text)',
    'public.premios_upsert_category(jsonb)',
    'public.premios_delete_category(uuid)',
    'public.premios_set_category_state(uuid, text)',
    'public.premios_set_active_category(uuid)',
    'public.premios_reset_category_votes(uuid)',
    'public.premios_rotate_slug()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon', fn);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9) SEED del singleton (arranca DESHABILITADO).
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public.premios_settings (id, phase, title)
VALUES (1, 'disabled', 'Premios #AdoraMultinido')
ON CONFLICT (id) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10) REALTIME para el panel (conteo + estados en vivo). RLS gatea: solo pastor.
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='premios_votes') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.premios_votes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='premios_categories') THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.premios_categories';
  END IF;
END $$;
