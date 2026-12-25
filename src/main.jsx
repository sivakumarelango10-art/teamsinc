import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/common/ErrorBoundary';
import './index.css';
import { StatusPage } from './pages/common/StatusPage';
import { watchAnalytics } from './utils/analytics';
import { watchPageErrors } from './utils/errorReporter';
import { forgetReloads, reloadForNewVersion } from './utils/lazyWithRetry';

window.addEventListener('vite:preloadError', reloadForNewVersion);
setTimeout(forgetReloads, 30_000); // a page that has run this long may load itself again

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
