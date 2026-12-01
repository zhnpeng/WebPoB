/// <reference types="vite/client" />
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installVitePreloadErrorHandler } from './utils/lazyWithRetry';
import { bootCalcWorkerEarly } from './workers/calcWorkerClient';

installVitePreloadErrorHandler();
bootCalcWorkerEarly();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    // ignore SW registration failure in restricted environments
  });
}
