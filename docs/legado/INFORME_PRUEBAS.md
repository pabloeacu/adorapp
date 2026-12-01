# LEGADO 2026 · Informe de pruebas y de ausencia de regresiones

## 1. Backend (QA transaccional en prod, con `RAISE`/`ROLLBACK` — cero residuo)

- **Circuito funcional + adversarial 13/13:** fase 'disabled' bloquea el envío; el
  pastor abre; un no-pastor NO puede cambiar fase (42501); envío anónimo → `pending`;
  pre-marca de contacto → `flagged`; idempotencia (mismo fp+mensaje → 1 fila); el feed
  NO muestra pendientes; al aprobar aparece; slug inválido → `ok:false`; tope por
  dispositivo → PT429; moderar inexistente → `no_existe`; aprobación en lote.
- **Mínimo privilegio:** `anon` sin ningún grant de tabla; `authenticated` solo SELECT;
  anon puede ejecutar submit/feed/state; NO puede moderar/cambiar fase/bulk/purge.
- **Endurecimiento post-auditoría 4/4:** `_legado_clean` capea input de 5000→90; purge
  solo-pastor (no-pastor 42501); backstop excluye rechazadas; purge borra solo rechazadas.
- **Advisors de seguridad:** 0 clases nuevas (las funciones `legado_*` caen en el mismo
  patrón intencional de SECURITY DEFINER que todas las `event_*` y RPC de la app).

## 2. Circuito público end-to-end (en vivo, Chrome real)

Enviar desde `/legado` → fila `pending` en prod → feed a prueba de fugas (no la muestra)
→ aprobar → la proyección real (sondeo) muestra "Luces 1" → revelar muestra el mensaje y
la firma. **Prod quedó prístino** (0 filas, deshabilitado).

## 3. Proyección (motor)

- **Rendimiento:** 60 fps con **1000 luces, DPR 2, en Chrome sobre Apple M4** (avg 16.7 ms,
  p95 17.6 ms). El escalado de calidad adaptativo baja solo lo decorativo/DPR si el
  hardware es modesto (verificado: en el pane sin aceleración bajó a tier 0 y siguió).
- **Interacciones:** formación de la cruz, revelación cinematográfica (texto que se ajusta
  por longitud), composición final, pantalla negra, modo ensayo (10→1000), teclado.
- **Robustez verificada:** la revelación sigue a la expresión por **id** — tras reordenar
  el feed + insertar una luz nueva, sigue la MISMA expresión; al quitar la revelada, cierra
  limpio (sin texto colgado ni cruz negra).

## 4. Auditoría adversarial (red-team, 29 agentes, verificación independiente)

- **0 fugas** de mensajes no aprobados a la proyección (verificado empírico).
- **0 escalada** de privilegios en moderación (gate correcto, verificado en prod).
- **0 XSS** (todo se renderiza como texto; sin `dangerouslySetInnerHTML`; export seguro).
- **6 hallazgos corregidos:** revelación por id, feed resiliente a cortes de red, backstop
  recuperable (+ "vaciar rechazadas"), anti-amplificación del saneo, fuga de wake-lock,
  `noindex`.

## 5. Ausencia de regresiones (aislamiento verificado)

- **0 riesgos de regresión** sobre AdorApp (verificado por la dimensión de aislamiento del
  red-team): el early-return `startsWith('/legado')` NO captura ninguna ruta real de la app
  (`/login`, `/recuperar`, `/restablecer`, `/servicio/:orderId`, `/` y sus hijos); la
  pestaña nueva en `/eventos` deja el comportamiento por defecto en 'thechosen'; el
  `TEARDOWN.sql` solo borra objetos `legado_*`; ninguna función/tabla `legado_*` referencia
  ni modifica members/orders/songs/bands/auth; el canal realtime 'legado-panel' no colisiona.
- **lint** 0 errores · **build** OK · **CI** (Lint+Build) en el PR.

## 6. Pendiente (para la revisión del circuito con Paul)

- Recorrido del **panel de moderación** logueado como pastor (requiere la sesión de Paul;
  su lógica/RPCs están verificadas, falta el paseo visual).
- Ensayo audiovisual con varios celulares reales + Multimedia (§45) el día previo al evento.
