# Premios #AdoraMultinido — decisiones de diseño (registro)

Subsistema TEMPORAL y aislado para el encuentro de fin de año de las 3 áreas
(Adoración · Multimedia · Sonido). Reciclaje de la tecnología de LEGADO (que se
desarmó en el mismo cambio). Removible con un prompt (`docs/premios/TEARDOWN.sql`).

## Decisiones de Paul

- **3 ganadores por consigna, uno por área.** El conteo es por área para que la mayoría
  de Adoración (29 de 36) no arrase. Un solo QR/página por consigna (no 3).
- **Hasta 1 voto por área (3 casilleros), uno por área.** El votante puede llenar 1, 2
  o los 3; nunca 2 personas de la misma área. Motivo: hay gente en 2 áreas (ej. Gustavo:
  Adoración + Sonido), y su voto tiene que poder contar en cada una.
- **Solo lista, sin "otro" (write-in).** Decidido por Paul tras la auditoría de diseño:
  en un premio real el write-in fragmenta/infla el conteo; los 36 ya están en la lista.
- **Reveal: Multimedia → Sonido → Adoración.** La mayoría cierra (clímax y aplauso más
  fuerte). El operador avanza una por vez con la barra espaciadora.
- **Efectos de sonido de ElevenLabs** (gala/suspenso/fanfarria+aplauso/transición), con
  respaldo sintetizado por si un mp3 no carga.

## Decisiones técnicas (de la auditoría de diseño)

- **El casillero define el área del voto** (`premios_votes.area`), NO se deriva del
  nominado. Así un multi-área compite donde lo eligen, sin ambigüedad. Clave única
  `(category_id, submitter_fp, area)`.
- **3 buckets por área** en el feed; ganador = top de su bucket. Barras normalizadas por
  columna (Adoración no aplasta). Columnas de ancho fijo.
- **Ganador CONGELADO al revelar** (`premios_categories.winners jsonb`): estable ante
  resets/reaperturas; la pantalla no muestra un ganador stale.
- **Pastores fuera del roster** (filtro `areas && {3}`, sin `OR role`).
- **Área desierta y empate** manejados con dignidad en la pantalla ("Quedó desierta",
  "Empate — lo define el pastor"); nunca NULL ni crash.
- **Candados**: no se puede borrar/resetear la consigna que está en pantalla (open).
- **Anti-trampa** acorde a ~40 personas (300/min global, 150/min por consigna; 1 voto por
  área por dispositivo). El fp es rotable → el pastor revisa los punteros antes de revelar.
- **Aislamiento total**: prefijo `premios_*`, isla por early-return en `App.jsx` (sin
  boot/auth/stores), CSS scopeado `.pr-*`, snapshot sin FK a members (solo LEFT JOIN
  read-only en funciones SECURITY DEFINER). Removible con `TEARDOWN.sql`.

## Áreas (al 2026-12-14)

Roster = 36 activos con al menos una de las 3 áreas. Adoración 29, Multimedia 5,
Sonido 8. Duales: Gustavo, Daniel, Brian, Olga (Adoración+Sonido), Rodrigo, Bautista
(Multimedia+Sonido). Pastores (Paul, Ana) con `areas={}` → fuera del roster.
