import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { applyTheme } from './ui/theme';

applyTheme();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Service worker: permite abrir la app sin Internet.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { scope: import.meta.env.BASE_URL }).catch(e => console.error('SW', e));
  });
}
// Pide al navegador conservar los datos (no borrarlos por falta de espacio).
navigator.storage?.persist?.().catch(() => {});
