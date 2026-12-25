import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/common/ErrorBoundary';
import './index.css';
import { StatusPage } from './pages/common/StatusPage';
import { watchAnalytics } from './utils/analytics';
import { watchPageErrors } from './utils/errorReporter';
import { forgetReloads } from './utils/lazyWithRetry';

// Automated Vite Chunk / Module Preload Error Recovery
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    console.warn('[TeamSync] Vite module preload error detected:', event);
    if (navigator.onLine === false) return; // loading again would show the error page of the browser
    const key = 'teamsync_preload_reload';
    try {
      const lastReload = parseInt(sessionStorage.getItem(key) || '0', 10);
      const now = Date.now();
      // Bounded retry: only auto-reload once per 20 seconds to prevent infinite loops
      if (!lastReload || now - lastReload > 20000) {
        sessionStorage.setItem(key, now.toString());
        event.preventDefault();
        window.location.reload();
      }
    } catch {
      // Storage is blocked, so there are no markers.
    }
  });

  // Clean stale reload markers after 30 seconds of stable session
  setTimeout(forgetReloads, 30000);
}

document.getElementById('fonts').media = 'all'; // see index.html

watchPageErrors();

watchAnalytics();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      {import.meta.env.VITE_MAINTENANCE === '1' ? <StatusPage kind="maintenance" /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);
