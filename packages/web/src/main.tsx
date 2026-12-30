import '@fontsource/playfair-display/cyrillic-700.css';
import '@fontsource/playfair-display/latin-700.css';
import '@fontsource/playfair-display/cyrillic-400-italic.css';
import '@fontsource/playfair-display/latin-400-italic.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './pwa';

const PRELOAD_RELOAD_KEY = 'mafia.preloadReloadAt';
const PRELOAD_RELOAD_COOLDOWN_MS = 15_000;

window.addEventListener('vite:preloadError', (event) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) ?? '0');
    const now = Date.now();
    if (!Number.isFinite(last) || now - last > PRELOAD_RELOAD_COOLDOWN_MS) {
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // без sessionStorage оставляем показ ErrorBoundary
  }
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

registerServiceWorker();
