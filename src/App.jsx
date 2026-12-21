import React, { useEffect, useState, useCallback, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import { Layout } from './components/layout/Layout';
import { PageLoader } from './components/ui/PageLoader';
import { useAuthStore } from './stores/authStore';
import { useAppStore } from './stores/appStore';
import { useCurrentRole } from './hooks/useCurrentMember';
import { getUpdateState, subscribeUpdate, markUpdateStep, finishUpdate, isPreReloadStep, UPDATE_STEPS, pctOf } from './lib/updateProgress';
import { runBoot } from './lib/boot';
import { shouldRefresh, markRefreshed } from './lib/refreshThrottle';
import { withChunkRecovery } from './lib/chunkRecovery';

// Lazy-loaded route components. Each compiles into its own chunk, so a user
// who only ever opens Login / Dashboard does not download the Repertorio
// editor, the PDF generator, or the photo cropper at first paint.
//
// `.then(m => ({ default: m.Foo }))` is needed because the page modules use
// named exports rather than default ones.
//
// `withChunkRecovery`: si el chunk no existe más porque se publicó una versión nueva
// (hashes distintos), recarga la página UNA vez en lugar de mostrar "Algo salió mal"
// (ver src/lib/chunkRecovery.js).
const lazyPage = (importer, name) =>
  lazy(withChunkRecovery(() => importer().then(m => ({ default: m[name] }))));

// Sitio público del evento (The Chosen). Isla aislada: se monta por el
// early-return de App() cuando la ruta es /thechosen/*, SIN pasar por el
// arranque (auth/stores/realtime/boot). No afecta a la app ni a la PWA.
const EventApp = lazyPage(() => import('./pages/thechosen/EventApp'), 'EventApp');

// Isla pública de PREMIOS #AdoraMultinido (encuentro de fin de año de las 3 áreas).
// MISMO mecanismo aislado que The Chosen: se monta por el early-return de App()
// cuando la ruta es /premios/*, SIN pasar por el arranque (auth/stores/realtime/boot).
// Subsistema TEMPORAL y removible (ver docs/premios/TEARDOWN.sql).
const PremiosApp = lazyPage(() => import('./pages/premios/PremiosApp'), 'PremiosApp');

// MOTOR DE EVENTOS reutilizable (genérico, por slug). MISMO mecanismo aislado: se monta por
// el early-return de App() cuando la ruta es /evento/*, SIN pasar por el arranque
// (auth/stores/realtime/boot). Cada evento se configura desde el panel y vive en /evento/<slug>.
const EventoApp = lazyPage(() => import('./pages/evento/EventoApp'), 'EventoApp');

const Login = lazyPage(() => import('./pages/Login'), 'Login');
const RecuperarContrasena = lazyPage(() => import('./pages/RecuperarContrasena'), 'RecuperarContrasena');
const RestablecerContrasena = lazyPage(() => import('./pages/RestablecerContrasena'), 'RestablecerContrasena');
const Dashboard = lazyPage(() => import('./pages/Dashboard'), 'Dashboard');
const Ordenes = lazyPage(() => import('./pages/Ordenes'), 'Ordenes');
const Repertorio = lazyPage(() => import('./pages/Repertorio'), 'Repertorio');
const Bandas = lazyPage(() => import('./pages/Bandas'), 'Bandas');
const Miembros = lazyPage(() => import('./pages/Miembros'), 'Miembros');
const Solicitudes = lazyPage(() => import('./pages/Solicitudes'), 'Solicitudes');
const Comunicaciones = lazyPage(() => import('./pages/Comunicaciones'), 'Comunicaciones');
const Practica = lazyPage(() => import('./pages/Practica'), 'Practica');
const IniciarServicio = lazyPage(() => import('./pages/IniciarServicio'), 'IniciarServicio');
const SaludSistema = lazyPage(() => import('./pages/SaludSistema'), 'SaludSistema');
const Eventos = lazyPage(() => import('./pages/Eventos'), 'Eventos');

// Mini-página pública del video institucional (isla aislada, como The Chosen):
// destino del botón del correo + link del login. No bootea la app autenticada.
const Tutorial = lazyPage(() => import('./pages/Tutorial'), 'Tutorial');

const RouteFallback = () => <PageLoader />;

// Guards a route so plain members get redirected. Pastors and leaders pass through.
// Used for /miembros: members shouldn't even land on it via URL — bandas/orders
// still show member names via their own components, that's where they discover
// who's who.
const MembersOnlyRoles = ({ children }) => {
  const role = useCurrentRole();
  if (role === 'member') return <Navigate to="/" replace />;
  return children;
};

// Guards a route so only pastors pass through (redirect everyone else home).
// Used for /salud (system health): defense-in-depth alongside the server-side
// is_pastor() gate on the RPC — a non-pastor typing the URL lands on Inicio.
const PastorOnly = ({ children }) => {
  const role = useCurrentRole();
  if (role !== 'pastor') return <Navigate to="/" replace />;
  return children;
};

// Auto-sync strategy:
//   - On route change: re-fetch, but throttled — if the realtime layer ran <15s
//     ago, skip; the data is already fresh and re-spamming the DB on every tap
//     causes flickering on slow networks.
//   - On window focus / tab visibility change: same throttle. Realtime sync
//     handles in-session changes, so the focus refresh is just a safety net
//     for the case where the WS was dropped while the app was suspended.
//   - Live data updates flow through src/lib/realtimeSync.js (postgres_changes
//     on members/bands/songs/orders, mounted from Layout).
// El freno (throttle + "¿de qué usuario son los datos que tengo?") vive en
// src/lib/refreshThrottle.js. El arranque (App.init) ya trae ficha + tablas y
// lo marca, para que el primer montaje de RouteSync no vuelva a pedir todo.
const RouteSync = ({ children }) => {
  const location = useLocation();
  const initializeApp = useAppStore((state) => state.initialize);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const user = useAuthStore((state) => state.user);
  const userId = user?.id ?? null;

  const refreshIfStale = useCallback(() => {
    if (!shouldRefresh(userId)) return;
    markRefreshed(userId);
    initializeApp();
    refreshProfile();
  }, [initializeApp, refreshProfile, userId]);

  useEffect(() => {
    if (!user) return;
    refreshIfStale();
  }, [location.pathname, user, refreshIfStale]);

  useEffect(() => {
    if (!user) return;
    const onFocus = () => {
      if (document.visibilityState === 'visible') refreshIfStale();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [user, refreshIfStale]);

  return children;
};

// Estado de "Actualizando a la nueva versión" (ver lib/updateProgress.js).
const useUpdateProgress = () => {
  const [state, setState] = useState(getUpdateState);
  useEffect(() => subscribeUpdate(setState), []);
  return state;
};

function AppMain() {
  const [initialized, setInitialized] = useState(false);
  const restoreSession = useAuthStore((state) => state.restoreSession);
  const bootProfile = useAuthStore((state) => state.bootProfile);
  const initializeApp = useAppStore((state) => state.initialize);
  const authLoading = useAuthStore((state) => state.loading);
  const update = useUpdateProgress();

  useEffect(() => {
    const init = async () => {
      // Sesión (local) → ficha y tablas EN PARALELO → espera a las dos.
      // Ver src/lib/boot.js. El Inicio se pinta recién con todo fresco.
      const bootUser = await runBoot({
        restoreSession,
        bootProfile,
        initializeApp,
        onSession: () => { if (getUpdateState().active) markUpdateStep('session'); },
      });
      markRefreshed(bootUser?.id ?? null);
      if (getUpdateState().active) {
        // Segunda carga de una actualización: cerramos la barra con "Listo" un
        // instante antes de entrar, y limpiamos la marca.
        markUpdateStep('data');
        await new Promise((r) => setTimeout(r, 350));
        markUpdateStep('done');
        await new Promise((r) => setTimeout(r, 650));
        finishUpdate();
      }
      setInitialized(true);
    };
    init();
  }, [restoreSession, bootProfile, initializeApp]);

  const updateStep = update.active && UPDATE_STEPS[update.step]
    ? { pct: pctOf(update.step, update.mode), caption: UPDATE_STEPS[update.step].caption }
    : null;

  if (!initialized || authLoading) {
    return updateStep
      ? <PageLoader fullscreen progress={updateStep.pct} caption={updateStep.caption} />
      : <PageLoader fullscreen label="Cargando AdorAPP..." />;
  }

  // La versión nueva se detectó con la app ya en pantalla: cubrimos la vista
  // con la misma pantalla de progreso hasta que el SW recargue.
  const updateOverlay = updateStep && isPreReloadStep(update.step)
    ? <PageLoader overlay progress={updateStep.pct} caption={updateStep.caption} />
    : null;

  return (
    <BrowserRouter>
      {updateOverlay}
      <RouteSync>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            {/* Recuperación de contraseña (autoservicio), SIN sesión y fuera del Layout:
                /recuperar pide el enlace, /restablecer?th=… fija la contraseña nueva. */}
            <Route path="/recuperar" element={<RecuperarContrasena />} />
            <Route path="/restablecer" element={<RestablecerContrasena />} />
            {/* Presentador "Iniciar servicio": pantalla completa, FUERA del Layout
                (sin barra lateral/header). Trae su propia guarda de sesión. */}
            <Route path="/servicio/:orderId" element={<IniciarServicio />} />
            <Route path="/" element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="ordenes" element={<Ordenes />} />
              <Route path="practica/:orderId" element={<Practica />} />
              <Route path="repertorio" element={<Repertorio />} />
              <Route path="bandas" element={<Bandas />} />
              <Route path="miembros" element={<MembersOnlyRoles><Miembros /></MembersOnlyRoles>} />
              <Route path="solicitudes" element={<Solicitudes />} />
              <Route path="comunicaciones" element={<Comunicaciones />} />
              <Route path="salud" element={<PastorOnly><SaludSistema /></PastorOnly>} />
              <Route path="eventos" element={<PastorOnly><Eventos /></PastorOnly>} />
            </Route>
          </Routes>
        </Suspense>
      </RouteSync>
    </BrowserRouter>
  );
}

// Decide ANTES de cualquier hook de arranque: el sitio del evento es una isla
// aparte; el resto es la app de siempre (AppMain, intacta). App() no usa hooks,
// así que el return condicional no viola las reglas de hooks.
function App() {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/thechosen')) {
    return (
      <Suspense fallback={<div style={{ minHeight: '100vh', background: '#0a0806' }} />}>
        <EventApp />
      </Suspense>
    );
  }
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/tutorial')) {
    return (
      <Suspense fallback={<div style={{ minHeight: '100vh', background: '#000000' }} />}>
        <Tutorial />
      </Suspense>
    );
  }
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/premios')) {
    return (
      <Suspense fallback={<div style={{ minHeight: '100vh', background: '#09070c' }} />}>
        <PremiosApp />
      </Suspense>
    );
  }
  if (typeof window !== 'undefined'
      && (window.location.pathname === '/evento' || window.location.pathname.startsWith('/evento/'))) {
    return (
      <Suspense fallback={<div style={{ minHeight: '100vh', background: '#0a0806' }} />}>
        <EventoApp />
      </Suspense>
    );
  }
  return <AppMain />;
}

export default App;
