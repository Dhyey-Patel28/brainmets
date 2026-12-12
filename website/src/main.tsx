import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { cleanUrlFromHash } from './lib/legacyUrl';
import { perfMark } from './lib/perf';
import { pageTheme } from './lib/theme';
import { loadManifest } from './lib/useManifest';
import { isExplorePath, preloadViewer } from './lib/viewerLoader';
// Fonts are bundled with the site (SIL Open Font License; see public/licenses/fonts-OFL.txt). No external requests.
import '@fontsource/fraunces/latin-400.css';
import '@fontsource/fraunces/latin-400-italic.css';
import '@fontsource/fraunces/latin-600.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import './styles.css';

// an old link whose route follows a # becomes the clean address before the router reads it (replace: Back does not return to it)
const clean = cleanUrlFromHash(window.location);
if (clean) window.history.replaceState(null, '', clean);

pageTheme(); // keeps <html data-theme> in step with the visitor's choice and, on Auto, with the system setting
perfMark('app:render');
void loadManifest(); // the scan list (a few KB) is requested while the interface is still being built
if (isExplorePath(window.location.pathname)) void preloadViewer().catch(() => undefined); // the viewer library downloads in parallel
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
