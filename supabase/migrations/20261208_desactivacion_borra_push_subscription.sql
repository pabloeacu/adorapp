-- 2026-12-08 — Desactivación de miembro: borrado silencioso de la suscripción push.
--
-- Contexto: un líder desactivado (Leandro) y un pastor inactivo (Claudio Tomaselli)
-- conservaban una suscripción push vieja. NUNCA recibían nada (el fan-out de la Edge
-- Function `send-push` ya filtra a los miembros inactivos antes de enviar, incluso en
-- los avisos globales como el devocional), pero el registro "zombi" dejaba la defensa
-- dependiendo de un único filtro.
--
-- Esta migración es la LIMPIEZA de una sola vez (idempotente). La corrección FORWARD —
-- que al desactivar a un miembro se borre su suscripción automáticamente — vive en la
-- Edge Function `admin-update-member` (v6, bloque de desactivación), que es el único
-- camino por el que se desactiva a un miembro (landmine #69).
--
-- Es 100% silencioso: borrar una fila de push_subscriptions solo dispara el trigger
-- `sync_member_notifications_flag`, que recalcula el flag interno
-- `member_activity.notifications_on`. No manda push ni correo.
--
-- Barrera primaria = send-push (filtro de inactivos). Esto es defensa en profundidad.

DELETE FROM public.push_subscriptions ps
USING public.members m
WHERE ps.member_id = m.id
  AND m.active = false;
