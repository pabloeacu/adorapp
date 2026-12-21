-- Limpieza de datos históricos de eventos ya pasados — decisión de Paul (2026-12-21).
-- The Chosen T6 (31/10) y Premios #AdoraMultiNido (18/12) YA ocurrieron; las inscripciones y
-- los diplomas se entregaron y Paul ya descargó/entregó los archivos, así que NO se conserva
-- respaldo. Se vacían SOLO los datos de ambos eventos; la infraestructura (tablas, RPCs, correo,
-- lector de QR, motor de votación) queda INTACTA para reutilizarse en eventos futuros.
-- 100% aditivo/aislado: NO toca members/orders/songs/bands/el login ni el pipeline de correo
-- compartido. Idempotente (en una base sin estos datos, no borra nada).

DO $$
DECLARE v_reg int; v_gue int; v_cat int; v_vot int;
BEGIN
  SELECT count(*) INTO v_reg FROM public.event_registrations WHERE event_slug = 'thechosen';
  SELECT count(*) INTO v_gue FROM public.event_guests g
    JOIN public.event_registrations r ON r.id = g.registration_id
    WHERE r.event_slug = 'thechosen';
  SELECT count(*) INTO v_cat FROM public.premios_categories;
  SELECT count(*) INTO v_vot FROM public.premios_votes;

  -- The Chosen — limpieza COMPLETA: inscriptos (→ cascada acompañantes por FK ON DELETE CASCADE)
  -- y la definición del evento (→ cascada la llave de puerta event_staff_access). event_staff_hits
  -- ya está en 0. Orden importa: primero las inscripciones (su FK a event_events NO cascadea).
  DELETE FROM public.event_registrations WHERE event_slug = 'thechosen';
  DELETE FROM public.event_events        WHERE slug = 'thechosen';

  -- Premios — limpieza COMPLETA: saca de pantalla, deja el evento 'deshabilitado' y borra las
  -- consignas (→ cascada los votos por FK ON DELETE CASCADE). El singleton premios_settings
  -- (id=1) se conserva vacío, listo para la próxima votación.
  UPDATE public.premios_settings SET active_category_id = NULL, phase = 'disabled' WHERE id = 1;
  DELETE FROM public.premios_categories;

  RAISE NOTICE 'Limpieza eventos pasados — The Chosen: % inscriptos + % acompañantes; Premios: % consignas + % votos.',
    v_reg, v_gue, v_cat, v_vot;
END $$;
