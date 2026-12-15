import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { withChunkRecovery } from '../../lib/chunkRecovery';

// Isla PÚBLICA de PREMIOS #AdoraMultiNido. Se monta por un early-return en src/App.jsx
// cuando la ruta empieza con /premios, ANTES de todo el arranque (auth, stores,
// realtime, boot). No toca nada de AdorApp. Router propio (como The Chosen / LEGADO).
const PremiosVote = lazy(withChunkRecovery(() => import('./PremiosVote').then((m) => ({ default: m.PremiosVote }))));
const PremiosProyeccion = lazy(withChunkRecovery(() => import('./PremiosProyeccion').then((m) => ({ default: m.PremiosProyeccion }))));

const Blank = () => <div style={{ minHeight: '100vh', background: '#09070c' }} />;

export function PremiosApp() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => { try { document.head.removeChild(meta); } catch { /* noop */ } };
  }, []);

  return (
    <BrowserRouter>
      <Suspense fallback={<Blank />}>
        <Routes>
          <Route path="/premios/c/:slug" element={<PremiosVote />} />
          <Route path="/premios/proyeccion/:slug" element={<PremiosProyeccion />} />
          <Route path="/premios/proyeccion/:slug/:cat" element={<PremiosProyeccion />} />
          <Route path="/premios/*" element={<Navigate to="/premios/c/_" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
