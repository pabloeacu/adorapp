import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { withChunkRecovery } from '../../lib/chunkRecovery';
import { useEventoShell } from './useEventoShell';
import './fonts.css';
import './evento.css';

// Motor de eventos reutilizable — sitio PÚBLICO genérico, por SLUG. Isla 100% aislada:
// se monta por un early-return en App.jsx cuando la ruta empieza con /evento, ANTES de
// todo el arranque de la app (auth, stores, realtime, boot). No toca nada de AdorApp.
// Cada página lee SU evento por slug (event_public / event_ticket) y renderiza el branding
// desde la config del evento. Reemplaza a la isla legacy /thechosen (que queda dormida).
const EventoLanding = lazy(withChunkRecovery(() => import('./EventoLanding').then((m) => ({ default: m.EventoLanding }))));
const EventoTicket = lazy(withChunkRecovery(() => import('./EventoTicket').then((m) => ({ default: m.EventoTicket }))));
const EventoValidate = lazy(withChunkRecovery(() => import('./EventoValidate').then((m) => ({ default: m.EventoValidate }))));
const EventoControl = lazy(withChunkRecovery(() => import('./EventoControl').then((m) => ({ default: m.EventoControl }))));

const Blank = () => <div style={{ minHeight: '100vh', background: '#0a0806' }} />;

export function EventoApp() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Blank />}>
        <Routes>
          <Route path="/evento/:slug" element={<EventoLanding />} />
          <Route path="/evento/:slug/entrada/:token" element={<EventoTicket />} />
          <Route path="/evento/:slug/validar/:token" element={<EventoValidate />} />
          <Route path="/evento/:slug/control" element={<EventoControl />} />
          <Route path="/evento/:slug/*" element={<SlugRedirect />} />
          <Route path="*" element={<EventoNotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

// Redirige cualquier subruta desconocida a la landing del mismo slug.
function SlugRedirect() {
  const slug = window.location.pathname.split('/')[2] || '';
  return <Navigate to={`/evento/${slug}`} replace />;
}

function EventoNotFound() {
  useEventoShell('Evento');
  return (
    <div className="evt">
      <div className="evt-center">
        <h2>No encontramos este evento</h2>
        <p>El enlace puede estar incompleto o el evento ya no está disponible.</p>
      </div>
    </div>
  );
}
