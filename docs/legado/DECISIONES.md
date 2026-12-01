# LEGADO 2026 · Decisiones arquitectónicas

Subsistema **temporal** para el congreso de jóvenes LEGADO 2026 (sáb 05/12/2026).
Objetivo rector (en este orden, §48 del brief): **(1) no romper nada de AdorApp**,
(2) seguridad y aislamiento, (3) confiabilidad en vivo, (4) calidad audiovisual,
(5) simplicidad de participar, (6) de moderar, (7) de operar, (8) desarme posterior,
(9) simplicidad arquitectónica.

## Lectura de compatibilidad (por qué así y no como el brief genérico)

El brief llegó genérico; se perfiló contra la plataforma real reusando el molde ya
probado en producción del evento **The Chosen** (`event_*`):

1. **Islas públicas por early-return en `App.jsx`** (mismo mecanismo que `/thechosen`
   y `/tutorial`): `/legado` (participar) y `/legado/proyeccion/:slug` (pantalla) se
   montan ANTES del arranque (auth/stores/realtime/boot). No bootean la app ni la PWA.
2. **El panel de moderación NO puede vivir bajo `/legado`** (quedaría islado, sin
   login). Vive **dentro de la app**, en `/eventos` (ya es solo-pastor), como una
   pestaña. Decisión de Paul confirmada.
3. **Escritura pública por RPC `SECURITY DEFINER`** (`legado_submit`), nunca escritura
   directa de tabla (igual que `event_register`). La tabla no tiene grant de escritura
   para nadie.
4. **La proyección lee por SONDEO** de un feed aprobado-solo (`legado_projection_feed`),
   **no** suscribe la tabla. Así es imposible que una pantalla pública reciba un
   pendiente/rechazado, y aguanta cortes de red. Realtime queda SOLO para el panel del
   pastor (RLS lo gatea a pastor).
5. **Motor Canvas 2D** (no WebGL/Three): cero dependencias nuevas, no toca el CSP
   (del que se quitó `unsafe-eval`), y rinde 60fps con 1000 luces en Chrome con GPU.
6. **Independencia total:** helper propio `_legado_clean` (no reusa `_event_clean`), así
   LEGADO se desarma solo sin afectar The Chosen ni nada más. Todo con prefijo `legado_`.

## Modelo de datos (2 tablas aisladas)

- `legado_settings` (1 fila singleton): `phase` (disabled/open/closed/finished) + el
  `projection_slug` secreto + título. El slug NUNCA se expone a anon por lectura.
- `legado_expressions`: una fila por mensaje. `status` (pending/approved/rejected),
  `featured`, `flagged` + `flag_reason` (pre-marca automática), `submitter_fp`
  (fingerprint **hasheado**, no-PII), timestamps y moderador. CHECK de longitud 90/24.

## Seguridad

- RLS FORZADA; SELECT solo pastor; `authenticated` solo SELECT; `anon` sin ningún
  grant de tabla (mínimo privilegio, más estricto que The Chosen).
- RPCs públicas (anon): `legado_submit`, `legado_public_state`, `legado_projection_feed`.
- RPCs de moderación/ciclo de vida (authenticated, gate `COALESCE(is_pastor(),false)`):
  `legado_moderate`, `legado_bulk_moderate`, `legado_set_phase`, `legado_rotate_slug`.
- `legado_submit`: valida fase=open, sanea, CHECK de largo, **idempotencia** (mismo
  fingerprint+mensaje devuelve el existente), **rate-limit** (120/min global, 6/dispositivo,
  backstop 20k), y **pre-marca** sospechosas (contacto/link/grosería/grito) SIN
  auto-aprobar (decisión de Paul: la aprobación es 100% humana).
- Los mensajes se renderizan como **texto** (React escapa): sin `dangerouslySetInnerHTML`.

## Modo ensayo (§40)

100% **client-side sintético** (`legadoRehearsal.js`): 10/30/50/100/300/500/1000
mensajes ficticios, con/sin firma, algunos destacados. **Nunca** toca la base. Se abre
con `?ensayo=N` en el enlace de proyección, con un cartel rojo bien visible.

## Sonido (reconciliación con §46)

Paul pidió efectos premium (formación de la cruz, revelación, composición). El §46
prohíbe música automática/obligatoria. Se reconcilia: **efectos cinematográficos**
(Web Audio, sintetizados, sin archivos → no tocan el CSP) ligados a los momentos, con
**control del operador** (tecla M para silenciar), para que Multimedia corra su propia
música si quiere. El AudioContext nace del primer gesto (política de autoplay).

## Rendimiento (§39)

Canvas 2D con **sprites de brillo pre-renderizados** + composición aditiva (`lighter`).
**Halo adaptativo a la densidad** (más luces → halo más chico = cruz nítida). **Escalado
de calidad automático** que baja SOLO partículas decorativas y el DPR si el frame se
alarga — **nunca** reduce las luces de expresiones reales. Verificado: **60 fps con
1000 luces, DPR 2, en Chrome sobre Apple M4**.

## Ciclo de vida y desarme (§41, §42)

- Estados operados desde `/eventos`. Arranca **deshabilitado** (nada público hasta que
  un pastor abra).
- **Desarme con un prompt**: `docs/legado/TEARDOWN.sql` (drop de tablas/RPCs `legado_*`)
  + quitar ~4 líneas de `App.jsx` + la pestaña de `Eventos.jsx` + borrar
  `src/pages/legado/` y `src/components/legado/`. Nada más lo toca.
- **Recuerdo** (Excel + PDF) se exporta desde `/eventos` ANTES del desarme.
- Honestidad de borrado: no se afirma "eliminación absoluta" mientras existan backups
  automáticos de Supabase con expiración pendiente.

## Archivos

- Backend: `supabase/migrations/20261201_legado_backend.sql` (+ `docs/legado/TEARDOWN.sql`).
- Islas: `src/pages/legado/` (LegadoApp, LegadoParticipar, LegadoProyeccion, legadoEngine,
  legadoSound, legadoRehearsal, legadoClient, legado.css).
- Panel: `src/components/legado/LegadoPanel.jsx` (pestaña en `src/pages/Eventos.jsx`).
- Wiring: early-return en `src/App.jsx`.
