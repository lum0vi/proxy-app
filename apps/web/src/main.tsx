import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './lib/auth';
import { PreferencesProvider } from './lib/preferences';
import './styles.css';
import './storefront.css';
import './components/api-gateway.css';
import './purchase-guides.css';
import './components/key-list.css';
import './motion.css';
import './experience.css';

const app = (
  <StrictMode>
    <BrowserRouter>
      <PreferencesProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </PreferencesProvider>
    </BrowserRouter>
  </StrictMode>
);

const root = document.getElementById('root')!;
// Only hydrate the matching public page. Private routes retain the app shell;
// 404 HTML can be served for any unknown URL and is rendered afresh.
if (root.dataset.prerendered === window.location.pathname) hydrateRoot(root, app);
else createRoot(root).render(app);
