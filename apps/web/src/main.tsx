/// <reference types="vite/client" />
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  buildServiceWorkerUrl,
  configureDataCdnBase,
  normalizeDataCdnBase,
} from '@webpob/data';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installVitePreloadErrorHandler } from './utils/lazyWithRetry';
import { installDraftAutosaveLifecycle, useWebPobStore } from './store/useWebPobStore';
import { bootCalcWorkerEarly } from './workers/calcWorkerClient';

if (import.meta.env.VITE_DATA_CDN_BASE && import.meta.env.MODE !== 'test') {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
}

installVitePreloadErrorHandler();
installDraftAutosaveLifecycle();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Defer Worker bundle download until after first animation frame so FCP/LCP CSS+JS never contend on slow links
if (typeof requestAnimationFrame === 'function') {
  requestAnimationFrame(() => {
    setTimeout(bootCalcWorkerEarly, 0);
  });
} else {
  bootCalcWorkerEarly();
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const configuredCdnOrigin = normalizeDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE)?.origin ?? null;
  const swUrl = buildServiceWorkerUrl(import.meta.env.VITE_DATA_CDN_BASE);
  const registerAndWarmSw = () => {
    void navigator.serviceWorker
      .register(swUrl)
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const postWarmUrls = () => {
          const worker = reg.active ?? navigator.serviceWorker.controller;
          if (!worker || typeof performance === 'undefined' || !performance.getEntriesByType) return;
          const urls = performance
            .getEntriesByType('resource')
            .map((entry) => entry.name)
            .filter((u) => {
              if (u.startsWith(window.location.origin)) {
                return u.includes('/assets/') || (u.includes('/data/') && u.includes('?v='));
              }
              if (configuredCdnOrigin && u.startsWith(configuredCdnOrigin)) {
                return u.includes('/data/') && u.includes('?v=') && !u.includes('/data/manifest.json');
              }
              return false;
            });
          if (urls.length > 0) {
            worker.postMessage({ type: 'WARM_CACHE_URLS', urls: [...new Set(urls)] });
          }
        };
        const schedulePostWarm = () => {
          const ric = (
            window as unknown as {
              requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
            }
          ).requestIdleCallback;
          if (ric) {
            ric(postWarmUrls, { timeout: 2500 });
          } else {
            setTimeout(postWarmUrls, 800);
          }
        };
        if (useWebPobStore.getState().calcReady) {
          schedulePostWarm();
        } else {
          const unsub = useWebPobStore.subscribe((state) => {
            if (state.calcReady) {
              unsub();
              schedulePostWarm();
            }
          });
        }
      })
      .catch(() => {
        // ignore SW registration failure in restricted environments
      });
  };
  if (document.readyState === 'complete') {
    registerAndWarmSw();
  } else {
    window.addEventListener('load', registerAndWarmSw, { once: true });
  }
}
