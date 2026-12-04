import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fortawesome/fontawesome-free/css/fontawesome.min.css';
import '@fortawesome/fontawesome-free/css/solid.min.css';
import './styles/fonts.css';
import App from './app/App';
import { AppErrorBoundary } from './app/AppErrorBoundary';
import { bootstrapDesktopPersistence } from './platform/desktopBridge';
import './styles/index.css';

async function mountApplication(): Promise<void> {
  await bootstrapDesktopPersistence();
  const rootElement = document.getElementById('root');
  if (!rootElement) return;

  createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}

void mountApplication();