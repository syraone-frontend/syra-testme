import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import ErrorBoundary from './components/ErrorBoundary/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider } from './hooks/useLanguage';
import AppRoutes, { preloadRouteChunk } from './routes/AppRoutes';
import { clearChunkRecoveryQueryParam, isDynamicImportFailure, recoverFromChunkFailure } from './utils/chunkRecovery';
import { installDevErrorOverlay } from './utils/devErrorOverlay';

// Design system foundations (DESIGN.md §3 tokens + §5 base + §6 mesh).
// Loaded BEFORE styles.scss so legacy SCSS still wins for now, but any new
// component can read these tokens.
import './styles/tokens.css';
import './styles/base.css';

import './styles.scss';

if (import.meta.env.DEV) {
  installDevErrorOverlay();
}

clearChunkRecoveryQueryParam();

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  recoverFromChunkFailure();
});

window.addEventListener('unhandledrejection', (event) => {
  if (!isDynamicImportFailure(event.reason)) {
    return;
  }
  event.preventDefault();
  recoverFromChunkFailure();
});

window.addEventListener('error', (event) => {
  const errorLike = event.error || event.message;
  if (!isDynamicImportFailure(errorLike)) {
    return;
  }
  recoverFromChunkFailure();
});

// Start the current page's lazy chunk now so it loads in parallel with auth.
preloadRouteChunk(window.location.pathname);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <ThemeProvider>
            <MotionConfig reducedMotion="user">
              <AppRoutes />
            </MotionConfig>
          </ThemeProvider>
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
