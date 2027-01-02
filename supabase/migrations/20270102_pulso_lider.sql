-- ============================================================================
-- Pulso del líder — informe mensual por banda / por líder (reemplaza "Salud de ensambles")
-- 2027-01-02
--
-- Un mail mensual (día 3, 09:00 ART) a CADA líder designado con SÓLO su(s) banda(s).
-- Los pastores reciben una COPIA del mail de cada líder + una copia detallada de las
-- bandas sin líder (hoy Jóvenes). El asunto lleva {{titulo}} para diferenciarlas en la
-- bandeja ("Tu Pulso de líder" / "Copia · <Líder>" / "Bandas sin líder"). El mail
-- INTEGRAL ministerio-completo (incluye Multimedia/Sonido) es el `pulso-mensual` (día 1),
-- que NO se toca. Mismo diseño champagne-gold
-- que el "Pulso de AdorAPP". Secciones por banda: órdenes/ensambles/ministración/
-- devoluciones + gestión del líder (órdenes armadas, canciones nuevas, repetidas,
-- feedback) + los órdenes (ediciones, formación de último momento) + ensambles
-- concretados + Ensayómetro nombre por nombre (0% rojo / bajo amarillo / alto verde,
-- con explicación) + enganche (con nombres de sin-instalar y sin-notificaciones) +
-- actividad (nombres de +15 días sin entrar).
--
-- Frases 100% motivacionales (nunca castigo). Cada mensaje tiene 3 variantes A/B/C
-- que ROTAN por mes: enero→A, febrero→B, marzo→C, abril→A… (ancla enero 2027 = A).
--
-- El vínculo líder→banda es una DESIGNACIÓN explícita (tabla band_report_leader),
-- NO se deriva de bands.members (un líder puede ser músico en otra banda sin liderarla).
--
-- Seguridad: todas las funciones que leen datos del ministerio son SECURITY DEFINER
-- con la guarda private.is_server_call() adentro → 42501 para cualquier cliente.
-- El REVOKE EXECUTE defensa-en-profundidad va en el archivo _hardening (requiere
-- aprobación en la web de Claude Code, como el resto de los REVOKE del proyecto).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tabla de designación líder -> banda (una fila por banda; PK band_id).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.band_report_leader (
  band_id          uuid PRIMARY KEY REFERENCES public.bands(id)   ON DELETE CASCADE,
  leader_member_id uuid NOT NULL    REFERENCES public.members(id) ON DELETE CASCADE,
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  assigned_by      uuid             REFERENCES public.members(id) ON DELETE SET NULL
);

ALTER TABLE public.band_report_leader ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.band_report_leader FORCE ROW LEVEL SECURITY;

GRANT SELECT ON public.band_report_leader TO authenticated;

-- Sólo el pastor puede LEER el mapeo; NO hay política de escritura (default-deny):
-- la tabla la gestiona el backend / seed. (REVOKE de los GRANT por defecto: _hardening.)
DROP POLICY IF EXISTS brl_select_pastor ON public.band_report_leader;
CREATE POLICY brl_select_pastor ON public.band_report_leader
  FOR SELECT USING ((SELECT public.is_pastor()));

-- Semilla (estado 2027-01-02). Jóvenes NO tiene líder designado (Leandro se fue) → pastores.
INSERT INTO public.band_report_leader (band_id, leader_member_id) VALUES
  ('d23faa14-698a-4948-9459-a0a46a011cc5','4ebed25d-f5b9-4d64-ae31-228536c2fa83'), -- Banda Martes  -> Daniel Córdoba
  ('728c2e0b-fd3a-462b-819b-8fac409a17f0','be92927d-4693-4ec9-898e-90c47b598d6f'), -- Banda Domingo -> Olga Romero Nuñez
  ('abb676ff-16ea-4220-8cb3-bf4d56a0e47c','be92927d-4693-4ec9-898e-90c47b598d6f'), -- Banda Av.Mujer-> Olga Romero Nuñez
  ('19c3508f-55d8-41e1-a413-cc149566a829','3e07643b-17c0-46a7-a087-6f29e975b475')  -- Banda Sábado  -> Melanie Tomaselli
ON CONFLICT (band_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Color por nivel de % (barra y número del Ensayómetro): 0 rojo / <50 amarillo / >=50 verde.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._pulso_pct_color(p integer)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public','pg_temp'
AS $fn$
  SELECT CASE
    WHEN p IS NULL THEN '#9b9280'
    WHEN p = 0     THEN '#c0392b'
    WHEN p < 50    THEN '#a16207'
    ELSE                '#15803d'
  END;
$fn$;

-- Barra email-safe (tabla + relleno al ancho del %), con el color de _pulso_pct_color.
CREATE OR REPLACE FUNCTION public._pulso_bar_html(p_pct integer)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public','pg_temp'
AS $fn$
  SELECT CASE
    WHEN p_pct IS NULL THEN ''
    ELSE
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ece3cf;border-radius:7px;"><tr>'
      || '<td width="' || greatest(least(p_pct,100),0) || '%" style="padding:0;">'
      || CASE WHEN greatest(p_pct,0) > 0 THEN
           '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="'
           || public._pulso_pct_color(p_pct)
           || '" style="background:' || public._pulso_pct_color(p_pct)
           || ';height:10px;border-radius:7px;font-size:0;line-height:0;">&nbsp;</td></tr></table>'
         ELSE '&nbsp;' END
      || '</td></tr></table>'
  END;
$fn$;

-- ---------------------------------------------------------------------------
-- Frases por métrica. Devuelve {c: color, t: [A,B,C]}. El bloque elige el índice por mes.
-- TODAS motivacionales; ni las rojas castigan (invitan a aprovechar mejor el recurso).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._pulso_phrase(p_metric text, p_a integer, p_b integer DEFAULT 0)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public','pg_temp'
AS $fn$
  SELECT CASE p_metric

    WHEN 'ens' THEN CASE
      WHEN p_a IS NULL THEN jsonb_build_object('c','#6f6552','t',jsonb_build_array(
        'Todavía no hay datos de práctica este mes; una linda oportunidad para invitar al equipo a usar el Ensayómetro.',
        'Este mes aún no hay registros de práctica. Es un buen momento para invitar al equipo a estrenar el Ensayómetro.',
        'Sin datos de práctica por ahora. Una invitación del líder suele ser el empujón que el equipo necesita para empezar a usarlo.'))
      WHEN p_a = 0 THEN jsonb_build_object('c','#b45309','t',jsonb_build_array(
        'Nadie registró práctica este mes. El Ensayómetro no es un control: es la forma de que cada ensamble se enriquezca con la preparación. ¡Gran momento para animarlos a empezar!',
        'Este mes el Ensayómetro quedó en cero. Cuando cada músico llega habiendo repasado, el ensamble rinde el doble. ¿Los animás a estrenarlo?',
        'Todavía nadie usó el Ensayómetro este mes. Es una herramienta para llegar más sueltos al encuentro; una palabra tuya puede encender al equipo a probarla.'))
      WHEN p_a < 50 THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Ya arrancaron con la práctica; hay mucho lugar para crecer juntos. Tu aliento mueve la aguja.',
        'La práctica ya está en marcha, y eso se celebra. Queda camino para crecer: tu ánimo es el mejor combustible.',
        'Buen primer paso con la práctica. De a poco se construye; acompañalos y la aguja va a seguir subiendo.'))
      WHEN p_a < 80 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'Buen ritmo de preparación, se nota el compromiso del equipo.',
        'Se siente el compromiso: el equipo viene preparándose con constancia. ¡Muy bien!',
        'Buena preparación general; el equipo está poniendo el hombro. Seguí acompañando ese ritmo.'))
      WHEN p_a < 100 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        '¡Excelente preparación! La banda llega afilada al ensamble.',
        '¡Preparación de primera! La banda está llegando muy afilada a los encuentros.',
        'Gran nivel de preparación: se nota que el equipo ensaya en casa. ¡Felicitaciones!'))
      ELSE jsonb_build_object('c','#15803d','t',jsonb_build_array(
        '¡Banda impecable, preparación del 100%! Felicitaciones enormes. 🎉',
        '¡100% de preparación! Una banda entera lista y enfocada. Felicitaciones enormes. 🎉',
        '¡Preparación perfecta, 100%! Todos llegaron afilados. Qué orgullo de equipo. 🎉'))
    END

    WHEN 'nuevas' THEN CASE
      WHEN p_a = 0 THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Este mes no entró repertorio nuevo. Los líderes y editores son los únicos que pueden ensanchar el repertorio de la app: ¡animate a sumar alguna canción nueva!',
        'Este mes no sumaste canciones nuevas. Sos de los pocos que pueden agrandar el repertorio del ministerio: una canción nueva es un regalo para todos. ¡Te espera la app!',
        'No hubo repertorio nuevo este mes. Cuando subís una canción, todo el ministerio se nutre; buscá esa que venís tarareando y sumala.'))
      WHEN p_a <= 2 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'Sumaste repertorio nuevo este mes: muy valioso. Se puede más, pero ya es un aporte loable para todo el ministerio. ¡Gracias por nutrir la app!',
        'Incorporaste repertorio nuevo este mes: un aporte valioso para todo el ministerio. Vas bien; cada canción suma. ¡Gracias!',
        'Trajiste canciones nuevas al repertorio: loable. Siempre se puede una más, pero ya estás nutriendo a toda la comunidad. ¡Gracias!'))
      ELSE jsonb_build_object('c','#15803d','t',jsonb_build_array(
        '¡Incorporaste varias canciones nuevas! Sos un motor del repertorio del ministerio. ¡Felicitaciones enormes! 🎉',
        '¡Varias canciones nuevas este mes! Estás impulsando el repertorio de todo el ministerio. ¡Felicitaciones enormes! 🎉',
        '¡Qué mes para el repertorio: varias canciones nuevas! Sos un verdadero motor para la comunidad. ¡Felicitaciones! 🎉'))
    END

    WHEN 'feedback' THEN CASE
      WHEN p_a = 0 AND COALESCE(p_b,0) = 0 THEN jsonb_build_object('c','#6f6552','t',jsonb_build_array(
        'No hubo servicios para dar devolución este mes.',
        'Este mes no hubo servicios, así que no había devolución para dejar.',
        'Sin servicios este mes; la devolución queda para la próxima ocasión.'))
      WHEN p_a = 0 THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'No usaste la devolución «¿Cómo estuvimos?» este mes. Es un recurso valiosísimo para comunicarte con tu banda y dejar registro de lo vivido: la próxima, contanos cómo estuvo.',
        'Esta vez no dejaste una devolución del servicio. Es una joya para hablarle a tu banda y guardar memoria de lo vivido; probala en el próximo.',
        'Quedó pendiente la devolución «¿Cómo estuvimos?». Es un puente hermoso con el equipo: unas líneas alcanzan para que todos se sientan parte.'))
      ELSE jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'Usaste la devolución del servicio: ¡excelente! Esa comunicación con la banda vale oro. Seguí aprovechándola.',
        'Dejaste devolución del servicio: ¡excelente! Ese puente con la banda vale oro. Seguí usándolo.',
        'Aprovechaste la devolución «¿Cómo estuvimos?»: genial. Esa comunicación fortalece al equipo. ¡Seguí así!'))
    END

    WHEN 'ediciones' THEN CASE
      WHEN p_a = 0 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'Los órdenes del mes quedaron firmes, sin cambios: buena planificación anticipada.',
        'Ningún cambio en los órdenes este mes: se nota la planificación con tiempo. ¡Muy bien!',
        'Órdenes firmes de punta a punta, sin retoques: excelente anticipación.'))
      WHEN p_a <= 4 THEN jsonb_build_object('c','#6f6552','t',jsonb_build_array(
        'Hubo algunas ediciones en los órdenes: es parte natural de ir ajustando el servicio.',
        'Un par de ajustes en los órdenes este mes: totalmente normal al afinar el servicio.',
        'Algunas ediciones en los órdenes, nada fuera de lo común: así se va puliendo cada servicio.'))
      ELSE jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Hubo bastantes ediciones en los órdenes. A veces eso refleja cambios de canciones sobre la marcha; si viene por falta de práctica, reforzar el ensayo ayuda a llegar más firmes.',
        'Los órdenes tuvieron varios retoques este mes. Es normal ajustar, pero si los cambios vienen por falta de ensayo, afianzar la práctica ayuda a llegar más firmes.',
        'Se editaron bastante los órdenes. Cuando los cambios son de último momento, suele aliviar definir el repertorio con tiempo y reforzar el ensayo previo.'))
    END

    WHEN 'formacion' THEN CASE
      WHEN p_a = 0 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'No hubo cambios de formación de último momento: la banda llegó completa. 🙌',
        'Cero cambios de formación sobre la hora: la banda llegó completa y firme. 🙌',
        'Ningún cambio de último momento en la formación: todos presentes y a tiempo. 🙌'))
      WHEN p_a <= 2 THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Hubo algún cambio de formación cerca del servicio. Puede pasar, pero conviene conversarlo para cuidar el compromiso del equipo.',
        'Se dio algún cambio de formación sobre la fecha. Pasa, y está bien; una charla a tiempo ayuda a que cada uno sostenga su lugar.',
        'Hubo un cambio de última hora en la formación. Nada grave; vale recordarle al equipo lo valioso de confirmar con tiempo.'))
      ELSE jsonb_build_object('c','#b45309','t',jsonb_build_array(
        'Hubo varios cambios de formación de último momento. Vale la pena hablar con la banda sobre confirmar la presencia con tiempo: el compromiso de cada uno sostiene al resto.',
        'Se repitieron los cambios de formación sobre la hora. Una conversación cálida sobre confirmar a tiempo fortalece a todos: cada presencia sostiene al resto.',
        'Varios ajustes de formación de último momento. No para señalar a nadie: es una oportunidad para reforzar, con cariño, el compromiso de avisar con anticipación.'))
    END

    WHEN 'actividad' THEN CASE
      WHEN p_a = 0 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'Toda la banda entró a la app en los últimos 15 días. 💛',
        'Todo el equipo abrió la app en las últimas dos semanas. 💛',
        'Ningún integrante quedó desconectado: todos entraron en los últimos 15 días. 💛'))
      ELSE jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Hace más de 15 días que no entran a la app. Un mensajito puede reconectarlos: la app también lleva los devocionales y la palabra diaria, no es solo lo técnico.',
        'Hay integrantes que hace +15 días no abren la app. Un saludo tuyo los reconecta: ahí llegan también los devocionales y la palabra diaria.',
        'Algunos del equipo llevan +15 días sin entrar. Más allá de lo técnico, la app les acerca el devocional diario; un mensaje tuyo puede volver a acercarlos.'))
    END

    WHEN 'repetidas' THEN CASE
      WHEN p_a = 0 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        'No repetiste ninguna canción este mes: mucha variedad. 🎶',
        'Cero repeticiones este mes: le diste mucha variedad al repertorio. 🎶',
        'Ninguna canción repetida: un mes bien variado para la adoración. 🎶'))
      WHEN p_a <= 3 THEN jsonb_build_object('c','#6f6552','t',jsonb_build_array(
        'Repetiste algunas canciones este mes, algo esperable para afianzarlas.',
        'Algunas repeticiones este mes: sano para que la banda y la gente las afiancen.',
        'Repetiste un puñado de canciones, algo natural para asentarlas en el equipo.'))
      ELSE jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Repetiste varias canciones este mes. Probá explorar el repertorio sin usar para refrescar los encuentros: hay canciones esperando su momento.',
        'Hubo varias repeticiones este mes. El buscador de canciones sin usar puede traer aire fresco: hay temas esperando su turno.',
        'Se repitieron bastante las canciones. Animate a rescatar alguna del repertorio dormido; la variedad renueva la adoración.'))
    END

    WHEN 'ensambles' THEN CASE
      WHEN COALESCE(p_b,0) = 0 THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'No se programaron ensambles este mes. Agendarlos ayuda a toda la banda a llegar preparada; se espera alrededor de 4 por mes.',
        'Este mes no quedaron ensambles agendados. Programarlos (unos 4 al mes) ayuda a que todos lleguen listos y distendidos.',
        'No hubo ensambles en agenda. Agendar los encuentros —cerca de 4 por mes— es el primer paso para que la banda llegue preparada.'))
      WHEN p_a >= p_b AND p_b >= 4 THEN jsonb_build_object('c','#15803d','t',jsonb_build_array(
        '¡Todos los ensambles se concretaron! Esa constancia se nota en el servicio. Felicitaciones.',
        '¡Pleno de ensambles este mes! Esa constancia se siente en el servicio. Felicitaciones.',
        '¡No se cayó ningún ensamble! La regularidad del equipo se nota arriba del escenario. Felicitaciones.'))
      WHEN p_a * 2 >= p_b THEN jsonb_build_object('c','#a16207','t',jsonb_build_array(
        'Se concretó buena parte de los ensambles. Cada ensamble hecho es una reunión más relajada; buscá la vuelta para sostenerlos todos.',
        'Saliste adelante con buena parte de los ensambles. Cada uno que se concreta relaja el servicio; vas por buen camino para sostenerlos todos.',
        'Se hicieron varios ensambles este mes, ¡bien ahí! Apuntá a sostener los que faltan: cada encuentro suma tranquilidad al equipo.'))
      ELSE jsonb_build_object('c','#b45309','t',jsonb_build_array(
        'Se concretaron pocos ensambles. La cancelación de ensambles afecta el desempeño de la banda; vale la pena encontrar la vuelta para cuidarlos: un ensamble más es disfrutar más a Cristo juntos.',
        'Este mes se concretaron pocos ensambles. No es un reproche: es cuidar a la banda, porque cada ensamble hecho vuelve al servicio más relajado y nos deja disfrutar más a Cristo juntos.',
        'Quedaron varios ensambles sin concretar. Vale buscarle la vuelta con cariño: cada encuentro que se sostiene aliviana el servicio y nos acerca a disfrutar juntos de Su presencia.'))
    END

    ELSE jsonb_build_object('c','#6f6552','t',jsonb_build_array('','',''))
  END;
$fn$;

-- ---------------------------------------------------------------------------
-- Bloque HTML de UNA banda. Calcula la rotación A/B/C desde el mes (p_start):
--   idx = (((anio-2027)*12 + (mes-1)) % 3 + 3) % 3   -> enero 2027 = 0 (A).
-- SECURITY DEFINER + guarda is_server_call() (lee members/orders/activity con RLS).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._pulso_lider_band_block(p_band_id uuid, p_start date, p_end date, p_now timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_name text; v_day text; v_leader_id uuid; v_leader_name text;
  v_ts_start timestamptz := (p_start::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires');
  v_ts_end   timestamptz := (p_end::timestamp   AT TIME ZONE 'America/Argentina/Buenos_Aires');
  v_roster uuid[];
  v_n_serv int; v_n_min int; v_n_prog int; v_n_conc int; v_n_fb int; v_n_rep int;
  v_n_edic int; v_n_form int; v_n_ord int; v_n_nuevas int;
  v_ens_avg int; v_ens_rows text;
  v_eng_inst int; v_eng_notif int; v_eng_compl int;
  v_eng_inst_names text; v_eng_notif_names text;
  v_inact15 int; v_inact_names text;
  v_rot int;
  v_o text; v_ph jsonb;
BEGIN
  IF NOT private.is_server_call() THEN RAISE EXCEPTION 'No autorizado.' USING ERRCODE = '42501'; END IF;
  v_rot := (((EXTRACT(YEAR FROM p_start)::int - 2027) * 12 + (EXTRACT(MONTH FROM p_start)::int - 1)) % 3 + 3) % 3;
  SELECT b.name, b.meeting_day INTO v_name, v_day FROM public.bands b WHERE b.id = p_band_id;
  IF v_name IS NULL THEN RETURN ''; END IF;
  SELECT brl.leader_member_id, m.name INTO v_leader_id, v_leader_name
    FROM public.band_report_leader brl JOIN public.members m ON m.id = brl.leader_member_id
    WHERE brl.band_id = p_band_id;

  WITH perm AS (SELECT unnest(b.members) AS mid FROM public.bands b WHERE b.id = p_band_id),
       tw AS (
         SELECT btm.member_id AS mid
         FROM public.band_temporary_members btm
         CROSS JOIN LATERAL generate_series(greatest(btm.starts_at::date, p_start),
                              least(btm.expires_at::date, p_end - 1), interval '1 day') d
         WHERE btm.band_id = p_band_id AND btm.starts_at::date < p_end AND btm.expires_at::date >= p_start
         GROUP BY btm.member_id HAVING count(DISTINCT date_trunc('week', d)::date) >= 3
       )
  SELECT COALESCE(array_agg(DISTINCT m.id), ARRAY[]::uuid[]) INTO v_roster
    FROM public.members m
    WHERE m.active AND m.user_id IS NOT NULL AND m.guest_until IS NULL
      AND (m.id IN (SELECT mid FROM perm) OR m.id IN (SELECT mid FROM tw));

  SELECT count(*),
         COALESCE(SUM((SELECT count(*) FROM jsonb_array_elements(o.songs) s WHERE (s->>'ministracion')='true')),0),
         count(*) FILTER (WHERE o.rehearsal_date IS NOT NULL),
         count(*) FILTER (WHERE o.rehearsal_confirmed IS TRUE)
    INTO v_n_serv, v_n_min, v_n_prog, v_n_conc
    FROM public.orders o
    WHERE o.band_id = p_band_id AND o.date >= p_start AND o.date < p_end AND o.status IS DISTINCT FROM 'cancelled';

  SELECT count(*) INTO v_n_fb
    FROM public.service_feedback sf JOIN public.orders o ON o.id = sf.order_id
    WHERE o.band_id = p_band_id AND o.date >= p_start AND o.date < p_end AND o.status IS DISTINCT FROM 'cancelled';

  SELECT count(*) INTO v_n_rep FROM (
    SELECT s->>'songId' AS sid
    FROM public.orders o CROSS JOIN LATERAL jsonb_array_elements(o.songs) s
    WHERE o.band_id = p_band_id AND o.date >= p_start AND o.date < p_end AND o.status IS DISTINCT FROM 'cancelled'
      AND (s->>'songId') IS NOT NULL
    GROUP BY s->>'songId' HAVING count(DISTINCT o.id) > 1
  ) r;

  SELECT count(*) INTO v_n_edic
    FROM public.audit_events ae
    WHERE ae.table_name='orders' AND ae.action='update'
      AND ae.occurred_at >= v_ts_start AND ae.occurred_at < v_ts_end
      AND (ae.after->>'band_id')::uuid = p_band_id
      AND (ae.changes ?| array['songs','lineup','date','time','meeting_type']);

  SELECT count(*) INTO v_n_form
    FROM public.audit_events ae
    WHERE ae.table_name='orders' AND ae.action='update'
      AND ae.occurred_at >= v_ts_start AND ae.occurred_at < v_ts_end
      AND (ae.after->>'band_id')::uuid = p_band_id
      AND (ae.changes ? 'lineup')
      AND NULLIF(ae.after->>'date','') IS NOT NULL
      AND ae.occurred_at >= (((ae.after->>'date')||' '||COALESCE(NULLIF(ae.after->>'time',''),'20:00'))::timestamp
                             AT TIME ZONE 'America/Argentina/Buenos_Aires') - interval '48 hours'
      AND ae.occurred_at <  (((ae.after->>'date')||' '||COALESCE(NULLIF(ae.after->>'time',''),'20:00'))::timestamp
                             AT TIME ZONE 'America/Argentina/Buenos_Aires') + interval '6 hours';

  IF v_leader_id IS NOT NULL THEN
    SELECT count(*) INTO v_n_ord FROM public.audit_events ae
      WHERE ae.table_name='orders' AND ae.action='insert' AND ae.actor_member_id=v_leader_id
        AND (ae.after->>'band_id')::uuid=p_band_id AND ae.occurred_at>=v_ts_start AND ae.occurred_at<v_ts_end;
    SELECT count(*) INTO v_n_nuevas FROM public.audit_events ae
      WHERE ae.table_name='songs' AND ae.action='insert' AND ae.actor_member_id=v_leader_id
        AND ae.occurred_at>=v_ts_start AND ae.occurred_at<v_ts_end;
  ELSE
    SELECT count(*) INTO v_n_ord FROM public.audit_events ae
      WHERE ae.table_name='orders' AND ae.action='insert'
        AND (ae.after->>'band_id')::uuid=p_band_id AND ae.occurred_at>=v_ts_start AND ae.occurred_at<v_ts_end;
    v_n_nuevas := NULL;
  END IF;

  WITH ado AS (
    SELECT m.id, m.name, m.user_id FROM public.members m
    WHERE m.id = ANY(v_roster) AND m.areas @> ARRAY['adoracion']
  ),
  mo AS (
    SELECT o.id AS oid, o.lineup, o.songs, public.order_participant_ids(o.id) AS parts
    FROM public.orders o
    WHERE o.band_id=p_band_id AND o.date>=p_start AND o.date<p_end AND o.status IS DISTINCT FROM 'cancelled'
  ),
  mem_order AS (
    SELECT a.id AS mid, a.user_id, mo.oid, mo.songs,
           public._singer_only(public._lineup_member_instruments(mo.lineup, a.id)) AS singer
    FROM ado a JOIN mo ON a.id = ANY(mo.parts)
  ),
  per_song AS (
    SELECT mo.mid, mo.oid, mo.singer,
           (CASE WHEN COALESCE(pl.times_practiced,0)>0 THEN 1 ELSE 0 END
          + CASE WHEN COALESCE(pl.knows_lyrics,false) THEN 1 ELSE 0 END
          + CASE WHEN COALESCE(pl.knows_structure,false) THEN 1 ELSE 0 END
          + CASE WHEN NOT mo.singer AND COALESCE(pl.knows_arrangements,false) THEN 1 ELSE 0 END) AS hitos
    FROM mem_order mo
    CROSS JOIN LATERAL jsonb_array_elements(mo.songs) s
    LEFT JOIN public.practice_logs pl ON pl.user_id=mo.user_id AND pl.order_id=mo.oid AND pl.song_id=(s->>'songId')::uuid
    WHERE NULLIF(s->>'songId','') IS NOT NULL
  ),
  per_order AS (
    SELECT mid, oid,
      CASE WHEN count(*)>0 THEN round(100.0*sum(hitos)/(count(*)*(CASE WHEN bool_or(singer) THEN 3 ELSE 4 END))) ELSE NULL END AS pct
    FROM per_song GROUP BY mid, oid
  ),
  per_member AS (
    SELECT a.id, a.name, (SELECT round(avg(po.pct)) FROM per_order po WHERE po.mid=a.id)::int AS pct
    FROM ado a
  )
  SELECT
    COALESCE(string_agg(
      '<tr><td style="font-size:13px;color:#3a342b;padding:4px 8px 4px 0;vertical-align:middle;width:44%;">'||public._html_escape(pm.name)||'</td>'
      ||'<td style="vertical-align:middle;">'||COALESCE(public._pulso_bar_html(pm.pct),'')||'</td>'
      ||'<td style="font-size:13px;color:'||public._pulso_pct_color(pm.pct)||';font-weight:700;padding-left:8px;text-align:right;vertical-align:middle;width:44px;">'
      ||CASE WHEN pm.pct IS NULL THEN '—' ELSE pm.pct::text||'%' END||'</td></tr>', ''
      ORDER BY pm.pct DESC NULLS LAST, pm.name), ''),
    round(avg(pm.pct) FILTER (WHERE pm.pct IS NOT NULL))::int
  INTO v_ens_rows, v_ens_avg FROM per_member pm;

  SELECT count(*) FILTER (WHERE NOT inst), count(*) FILTER (WHERE inst AND NOT noti), count(*) FILTER (WHERE inst AND noti),
         COALESCE(string_agg(public._html_escape(nm), ', ' ORDER BY nm) FILTER (WHERE NOT inst), ''),
         COALESCE(string_agg(public._html_escape(nm), ', ' ORDER BY nm) FILTER (WHERE inst AND NOT noti), '')
    INTO v_eng_inst, v_eng_notif, v_eng_compl, v_eng_inst_names, v_eng_notif_names
  FROM (SELECT m.name AS nm,
               EXISTS(SELECT 1 FROM public.member_activity a WHERE a.member_id=m.id AND a.app_installed_at IS NOT NULL) AS inst,
               EXISTS(SELECT 1 FROM public.push_subscriptions p WHERE p.member_id=m.id) AS noti
        FROM public.members m WHERE m.id=ANY(v_roster)) x;

  SELECT count(*) FILTER (WHERE la IS NULL OR la < p_now - interval '15 days'),
         COALESCE(string_agg(public._html_escape(nm), ' · ' ORDER BY nm) FILTER (WHERE la IS NULL OR la < p_now - interval '15 days'), '')
    INTO v_inact15, v_inact_names
  FROM (SELECT m.name AS nm, (SELECT a.last_seen_at FROM public.member_activity a WHERE a.member_id=m.id) AS la
        FROM public.members m WHERE m.id=ANY(v_roster)) y;

  v_o := '<tr><td style="padding:22px 30px 2px;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,Helvetica,Arial,sans-serif;">'
      || '<div style="font-size:19px;font-weight:800;color:#17130c;border-bottom:2px solid #d8b23f;padding-bottom:7px;">'||public._html_escape(v_name)||'</div>'
      || '<div style="font-size:12.5px;color:#6f6552;margin-top:4px;">'||public._html_escape(COALESCE(v_day,''))
      || ' · '||v_n_serv||CASE WHEN v_n_serv=1 THEN ' servicio este mes' ELSE ' servicios este mes' END
      || CASE WHEN v_leader_id IS NULL THEN ' · <span style="color:#b45309;">sin líder designado</span>' ELSE '' END||'</div>';

  IF v_n_serv = 0 THEN
    v_o := v_o || '<p style="margin:12px 0 2px;font-size:14px;color:#6f6552;">Esta banda no tuvo servicios este mes. Igual te dejamos el estado de la app y la actividad del equipo.</p>';
  ELSE
    v_o := v_o || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 2px;"><tr>'
      || '<td style="padding:6px;text-align:center;"><div style="font-size:23px;font-weight:800;color:#1d1813;">'||v_n_serv||'</div><div style="font-size:11.5px;color:#6f6552;">órdenes</div></td>'
      || '<td style="padding:6px;text-align:center;"><div style="font-size:23px;font-weight:800;color:'||(CASE WHEN v_n_prog=0 THEN '#6f6552' WHEN v_n_conc*2>=v_n_prog THEN '#15803d' ELSE '#b45309' END)||';">'||v_n_conc||'/'||v_n_prog||'</div><div style="font-size:11.5px;color:#6f6552;">ensambles</div></td>'
      || '<td style="padding:6px;text-align:center;"><div style="font-size:23px;font-weight:800;color:#1d1813;">'||v_n_min||'</div><div style="font-size:11.5px;color:#6f6552;">ministración</div></td>'
      || '<td style="padding:6px;text-align:center;"><div style="font-size:23px;font-weight:800;color:'||(CASE WHEN v_n_fb>0 THEN '#15803d' ELSE '#a16207' END)||';">'||v_n_fb||'</div><div style="font-size:11.5px;color:#6f6552;">devoluciones</div></td>'
      || '</tr></table>';
    v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:14px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">🎼 Tu gestión como líder</div></div>';
    v_o := v_o || '<p style="margin:7px 0 0;font-size:13.5px;color:#4a4335;">Armaste <b style="color:#1d1813;">'||v_n_ord||'</b>'||CASE WHEN v_n_ord=1 THEN ' orden' ELSE ' órdenes' END||' este mes.</p>';
    IF v_n_nuevas IS NOT NULL THEN
      v_ph := public._pulso_phrase('nuevas', v_n_nuevas);
      v_o := v_o || '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Canciones nuevas al repertorio: <b style="color:#1d1813;">'||v_n_nuevas||'</b>. '||(v_ph->'t'->>v_rot)||'</p>';
    END IF;
    v_ph := public._pulso_phrase('repetidas', v_n_rep);
    v_o := v_o || '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Canciones repetidas: <b style="color:#1d1813;">'||v_n_rep||'</b>. '||(v_ph->'t'->>v_rot)||'</p>';
    v_ph := public._pulso_phrase('feedback', v_n_fb, v_n_serv);
    v_o := v_o || '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Devoluciones «¿Cómo estuvimos?»: <b style="color:#1d1813;">'||v_n_fb||'</b> de '||v_n_serv||'. '||(v_ph->'t'->>v_rot)||'</p>';
    v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:14px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">📝 Los órdenes</div></div>';
    v_ph := public._pulso_phrase('ediciones', v_n_edic);
    v_o := v_o || '<p style="margin:7px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Ediciones de los órdenes: <b style="color:#1d1813;">'||v_n_edic||'</b>. '||(v_ph->'t'->>v_rot)||'</p>';
    v_ph := public._pulso_phrase('formacion', v_n_form);
    v_o := v_o || '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Cambios de formación de último momento: <b style="color:#1d1813;">'||v_n_form||'</b>. '||(v_ph->'t'->>v_rot)||'</p>';
    v_ph := public._pulso_phrase('ensambles', v_n_conc, v_n_prog);
    v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:14px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">🤝 Ensambles</div></div>';
    v_o := v_o || '<p style="margin:7px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> <b style="color:#1d1813;">'||v_n_conc||'</b> de <b style="color:#1d1813;">'||v_n_prog||'</b> ensambles concretados. '||(v_ph->'t'->>v_rot)||'</p>';
    v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:16px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">🎸 Ensayómetro de tu banda</div></div>';
    IF COALESCE(v_ens_rows,'')='' THEN
      v_o := v_o || '<p style="margin:7px 0 0;font-size:13.5px;color:#6f6552;">No hay músicos de Adoración con servicio este mes.</p>';
    ELSE
      v_ph := public._pulso_phrase('ens', v_ens_avg);
      v_o := v_o || '<p style="margin:7px 0 2px;font-size:12px;color:#6f6552;line-height:1.5;">El % mide la preparación de cada integrante sobre las canciones de los servicios del mes: repasos registrados, más el dominio de letra, estructura y —si toca un instrumento— arreglos. 0% = sin práctica registrada; 100% = todo repasado y dominado.</p>'
        || '<p style="margin:5px 0 4px;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> Promedio de la banda: <b style="color:'||public._pulso_pct_color(v_ens_avg)||';">'||COALESCE(v_ens_avg::text,'—')||'%</b>. '||(v_ph->'t'->>v_rot)||'</p>'
        || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 2px;">'||v_ens_rows||'</table>';
    END IF;
  END IF;

  v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:16px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">📲 Enganche con la app</div></div>'
    || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 2px;"><tr>'
    || '<td style="padding:6px;text-align:center;"><div style="font-size:22px;font-weight:800;color:'||(CASE WHEN v_eng_inst>0 THEN '#b45309' ELSE '#15803d' END)||';">'||v_eng_inst||'</div><div style="font-size:11.5px;color:#6f6552;">sin instalar</div></td>'
    || '<td style="padding:6px;text-align:center;"><div style="font-size:22px;font-weight:800;color:'||(CASE WHEN v_eng_notif>0 THEN '#a16207' ELSE '#15803d' END)||';">'||v_eng_notif||'</div><div style="font-size:11.5px;color:#6f6552;">sin notificaciones</div></td>'
    || '<td style="padding:6px;text-align:center;"><div style="font-size:22px;font-weight:800;color:#15803d;">'||v_eng_compl||'</div><div style="font-size:11.5px;color:#6f6552;">completos</div></td>'
    || '</tr></table>'
    || CASE WHEN v_eng_inst>0 THEN '<p style="margin:6px 0 0;font-size:13px;line-height:1.5;color:#4a4335;"><b style="color:#1d1813;">Sin instalar ('||v_eng_inst||'):</b> '||v_eng_inst_names||'</p>' ELSE '' END
    || CASE WHEN v_eng_notif>0 THEN '<p style="margin:3px 0 0;font-size:13px;line-height:1.5;color:#4a4335;"><b style="color:#1d1813;">Con app, sin notificaciones ('||v_eng_notif||'):</b> '||v_eng_notif_names||'</p>' ELSE '' END
    || '<p style="margin:6px 0 0;font-size:12.5px;color:#6f6552;line-height:1.5;">Instalar la app y activar las notificaciones no es solo lo técnico: también llegan los devocionales y la palabra diaria. Animá a tu equipo a dejarla lista.</p>';

  v_ph := public._pulso_phrase('actividad', v_inact15);
  v_o := v_o || '<div style="border-left:3px solid #d8b23f;padding-left:12px;margin-top:16px;"><div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#9a3412;font-weight:700;">📈 Actividad del equipo</div></div>'
    || '<p style="margin:7px 0 0;font-size:13.5px;line-height:1.5;color:#4a4335;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'||(v_ph->>'c')||';"></span> '||(v_ph->'t'->>v_rot)||'</p>'
    || CASE WHEN v_inact15>0 THEN '<p style="margin:5px 0 0;font-size:13px;color:#4a4335;"><b style="color:#1d1813;">Hace +15 días ('||v_inact15||'):</b> '||v_inact_names||'</p>' ELSE '' END;

  v_o := v_o || '</td></tr>';
  RETURN v_o;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- Une los bloques: pastor = TODAS las bandas activas; líder = sólo las designadas suyas.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._pulso_lider_bloques(p_mode text, p_member_id uuid, p_start date, p_end date, p_now timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_out text := ''; r record;
BEGIN
  IF NOT private.is_server_call() THEN RAISE EXCEPTION 'No autorizado.' USING ERRCODE = '42501'; END IF;
  IF p_mode = 'pastor' THEN
    FOR r IN SELECT b.id FROM public.bands b WHERE b.active ORDER BY b.name LOOP
      v_out := v_out || public._pulso_lider_band_block(r.id, p_start, p_end, p_now);
    END LOOP;
  ELSIF p_mode = 'sinlider' THEN
    FOR r IN SELECT b.id FROM public.bands b
             WHERE b.active AND NOT EXISTS (SELECT 1 FROM public.band_report_leader brl WHERE brl.band_id = b.id)
             ORDER BY b.name LOOP
      v_out := v_out || public._pulso_lider_band_block(r.id, p_start, p_end, p_now);
    END LOOP;
  ELSE
    FOR r IN SELECT b.id FROM public.bands b JOIN public.band_report_leader brl ON brl.band_id=b.id
             WHERE b.active AND brl.leader_member_id = p_member_id ORDER BY b.name LOOP
      v_out := v_out || public._pulso_lider_band_block(r.id, p_start, p_end, p_now);
    END LOOP;
  END IF;
  RETURN v_out;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- Envío mensual. Ventana = mes anterior completo (ART). Dedup mensual.
--   p_preview_to: un solo correo (vista de pastor) a esa dirección, sin dedup.
-- SECURITY DEFINER + guarda is_server_call() (no llamable por el cliente).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_pulso_lider(p_now timestamp with time zone DEFAULT now(), p_force boolean DEFAULT false, p_preview_to text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_bsas timestamp; v_m_end date; v_m_start date; v_mes text; v_month_key text; v_n int;
  v_meses text[] := ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  v_intro_lider text; v_intro_pastor text; v_bloques text; v_payload jsonb; v_lead record; v_pas record;
BEGIN
  IF NOT private.is_server_call() THEN RAISE EXCEPTION 'No autorizado.' USING ERRCODE = '42501'; END IF;
  v_bsas := p_now AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_m_end := date_trunc('month', v_bsas)::date;
  v_m_start := (v_m_end - interval '1 month')::date;
  v_mes := v_meses[EXTRACT(month FROM v_m_start)::int] || ' ' || EXTRACT(year FROM v_m_start)::text;
  v_month_key := to_char(v_m_start, 'YYYY-MM');
  v_intro_lider := 'Este es el pulso de tu liderazgo del mes pasado, banda por banda: cómo venís con los órdenes, los ensambles, el Ensayómetro de tu equipo, el enganche con la app y la actividad. Es para acompañarte, no para controlarte.';
  v_intro_pastor := 'Este es el pulso de liderazgo de todo el ministerio del mes pasado, banda por banda (vista de pastor). Cada líder recibe únicamente su banda.';

  -- PREVIEW: un solo correo a esa dirección (vista de pastor, todas las bandas), sin dedup.
  IF p_preview_to IS NOT NULL THEN
    v_bloques := public._pulso_lider_bloques('pastor', NULL, v_m_start, v_m_end, p_now);
    v_payload := jsonb_build_object('titulo','Vista de pastor (todas las bandas)','mes', v_mes, 'nombre', public._html_escape('Paul'),
                                    'intro', v_intro_pastor, 'bloques', v_bloques);
    PERFORM public.encolar_email('pulso-lider', p_preview_to, 'Paul', v_payload, 1::smallint);
    RETURN;
  END IF;

  -- DEDUP mensual (key propia).
  INSERT INTO public.email_throttle (key, last_sent_at) VALUES ('pulso_lider:'||v_month_key, now()) ON CONFLICT (key) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 AND NOT p_force THEN RETURN; END IF;

  -- LÍDERES designados: su propio mail + COPIA de ese mail a cada pastor.
  FOR v_lead IN
    SELECT DISTINCT m.id, m.name, m.email
      FROM public.band_report_leader brl
      JOIN public.members m ON m.id = brl.leader_member_id
      JOIN public.bands b ON b.id = brl.band_id AND b.active
     WHERE m.active AND m.email IS NOT NULL AND m.email <> ''
  LOOP
    BEGIN
      v_bloques := public._pulso_lider_bloques('leader', v_lead.id, v_m_start, v_m_end, p_now);
      IF COALESCE(v_bloques,'') <> '' THEN
        v_payload := jsonb_build_object('titulo','Tu Pulso de líder','mes', v_mes, 'nombre', public._html_escape(COALESCE(v_lead.name,'')),
                                        'intro', v_intro_lider, 'bloques', v_bloques);
        PERFORM public.encolar_email('pulso-lider', v_lead.email, v_lead.name, v_payload, 5::smallint);
        FOR v_pas IN SELECT m.name, m.email FROM public.members m
                     WHERE m.active AND m.role='pastor' AND m.email IS NOT NULL AND m.email <> '' LOOP
          v_payload := jsonb_build_object('titulo','Copia · '||COALESCE(v_lead.name,''),'mes', v_mes,
            'nombre', public._html_escape(COALESCE(v_pas.name,'')),
            'intro', 'Esta es la copia del Pulso que recibió <b>'||public._html_escape(COALESCE(v_lead.name,''))||'</b> este mes, con su(s) banda(s).',
            'bloques', v_bloques);
          PERFORM public.encolar_email('pulso-lider', v_pas.email, v_pas.name, v_payload, 5::smallint);
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'send_pulso_lider lider %: %', v_lead.email, SQLERRM; END;
  END LOOP;

  -- BANDAS SIN LÍDER (hoy Jóvenes): una copia detallada a cada pastor.
  BEGIN
    v_bloques := public._pulso_lider_bloques('sinlider', NULL, v_m_start, v_m_end, p_now);
    IF COALESCE(v_bloques,'') <> '' THEN
      FOR v_pas IN SELECT m.name, m.email FROM public.members m
                   WHERE m.active AND m.role='pastor' AND m.email IS NOT NULL AND m.email <> '' LOOP
        v_payload := jsonb_build_object('titulo','Bandas sin líder','mes', v_mes,
          'nombre', public._html_escape(COALESCE(v_pas.name,'')),
          'intro', 'Pulso de las bandas que todavía no tienen líder designado.',
          'bloques', v_bloques);
        PERFORM public.encolar_email('pulso-lider', v_pas.email, v_pas.name, v_payload, 5::smallint);
      END LOOP;
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'send_pulso_lider sinlider: %', SQLERRM; END;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- Plantilla del correo (shell champagne-gold; vars {{mes}} {{nombre}} {{intro}} {{bloques}}).
-- Los pastores pueden editarla en vivo (editor de plantillas, PR #63) -> DO NOTHING.
-- ---------------------------------------------------------------------------
INSERT INTO public.email_templates (slug, asunto, body_html, activo)
VALUES (
  'pulso-lider',
  '{{titulo}} — {{mes}}',
  $pulsohtml$<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0e8d8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0e8d8;">
<tr><td align="center" style="padding:22px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fbf8f1;border-radius:16px;overflow:hidden;border:1px solid #e6dcc3;">
  <tr><td style="background:#17130c;padding:26px 30px;">
    <div style="font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:3px;text-transform:uppercase;color:#d8b23f;">AdorAPP · Pulso del líder</div>
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:26px;font-weight:800;color:#fbf8f1;margin-top:6px;">{{mes}}</div>
  </td></tr>
  <tr><td style="padding:26px 30px 2px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#3a342b;">
    <p style="margin:0 0 6px;font-size:16px;">Hola <b style="color:#1d1813;">{{nombre}}</b>,</p>
    <p style="margin:0 0 4px;font-size:15px;line-height:1.6;color:#4a4335;">{{intro}}</p>
  </td></tr>
  {{bloques}}
  <tr><td style="padding:22px 30px 26px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <p style="margin:0;padding-top:16px;border-top:1px solid #ece3cf;font-size:13px;color:#6f6552;line-height:1.65;">Este pulso no es una auditoría ni un monitoreo de «gran hermano»: es la entrega de un trabajo estadístico para que, como líder, veas de un vistazo cómo reforzar el aprovechamiento de los recursos del área, potenciar la excelencia y aumentar la comunión. Cada ensamble concretado es una reunión más relajada, y una reunión más relajada nos permite disfrutar más a Cristo juntos.<br><b style="color:#5a5140;">Pastores de Adoración CAF</b></p>
  </td></tr>
</table>
<p style="margin:14px 0 0;font-family:Arial,sans-serif;font-size:11px;color:#a79e8b;">AdorAPP · Ministerio de Adoración — Adoración CAF · adorapp.net.ar</p>
</td></tr></table></body></html>$pulsohtml$,
  true
)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Cron: retira "Salud de ensambles" (su función send_ensamble_health_report queda
-- por si hay que volver atrás) y programa el Pulso del líder el día 3, 09:00 ART.
-- Primer envío real: 2027-02-03, cubre enero 2027 ("Pulso Enero", variante A).
-- ---------------------------------------------------------------------------
DO $cron$
BEGIN
  PERFORM cron.unschedule('ensamble-health-report');
EXCEPTION WHEN OTHERS THEN NULL; -- no existía (ya retirado)
END $cron$;

SELECT cron.schedule('pulso-lider-report', '0 12 3 * *', $$SELECT public.send_pulso_lider();$$);
