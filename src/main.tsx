import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { Boundary } from './ui/boundary';
import '@fontsource/montserrat/latin-400.css';
import '@fontsource/montserrat/latin-500.css';
import '@fontsource/montserrat/latin-600.css';
import '@fontsource/montserrat/latin-700.css';
import '@fontsource/montserrat/latin-800.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/oswald/latin-700.css';
import './styles.css';
import './registro.css';
import './viajes.css';
import './chofer.css';
import './voz.css';
import { applyTheme } from './ui/theme';
import { escucharInstalacion } from './logic/instalar';

applyTheme();
escucharInstalacion();
import('./logic/sync').then(m => m.startSync());

createRoot(document.getElementById('root')!).render(<StrictMode><Boundary><App /></Boundary></StrictMode>);

// Service worker: permite abrir la app sin Internet.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const had = !!navigator.serviceWorker.controller;
    let reloaded = false;
    // cuando se publica una versión nueva, recarga una sola vez para mostrarla
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { scope: import.meta.env.BASE_URL })
      .then(reg => { reg.update().catch(() => {}); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); }); })
      .catch(e => console.error('SW', e));
  });
}
// Pide al navegador conservar los datos (no borrarlos por falta de espacio).
navigator.storage?.persist?.().catch(() => {});
