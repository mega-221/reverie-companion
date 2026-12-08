import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { ThemeProvider } from '../theme/ThemeContext';
import { CompendiumProvider } from '../CompendiumContext';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { installVitePreloadRecovery } from '../utils/chunkRecovery';
import ObrExtensionApp from './ObrExtensionApp';

installVitePreloadRecovery();

createRoot(document.getElementById('obr-root')!).render(
  <StrictMode>
    <ThemeProvider>
      <ErrorBoundary>
        <CompendiumProvider>
          <ObrExtensionApp />
        </CompendiumProvider>
      </ErrorBoundary>
    </ThemeProvider>
  </StrictMode>
);
