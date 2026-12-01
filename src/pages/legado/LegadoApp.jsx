import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { withChunkRecovery } from '../../lib/chunkRecovery';

// Isla PÚBLICA de LEGADO 2026. Se monta por un early-return en src/App.jsx cuando
// la ruta empieza con /legado, ANTES de todo el arranque de la app (auth, stores,
// realtime, boot). No toca nada de AdorApp. Router propio (como The Chosen).
const LegadoParticipar = lazy(withChunkRecovery(() => import('./LegadoParticipar').then((m) => ({ default: m.LegadoParticipar }))));
const LegadoProyeccion = lazy(withChunkRecovery(() => import('./LegadoProyeccion').then((m) => ({ default: m.LegadoProyeccion }))));

const Blank = () => <div style={{ minHeight: '100vh', background: '#0a0806' }} />;

export function LegadoApp() {
  // La isla es TEMPORAL y pública: pedimos a los buscadores que NO la indexen.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => { try { document.head.removeChild(meta); } catch { /* noop */ } };
  }, []);

  return (
    <BrowserRouter>
      <Suspense fallback={<Blank />}>
        <Routes>
          <Route path="/legado" element={<LegadoParticipar />} />
          <Route path="/legado/proyeccion/:slug" element={<LegadoProyeccion />} />
          <Route path="/legado/*" element={<Navigate to="/legado" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
