import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { App } from './App';
import { perfMark } from './lib/perf';
import { loadManifest } from './lib/useManifest';
import { isExploreHash, preloadViewer } from './lib/viewerLoader';
// Fonts are bundled with the site (SIL Open Font License; see public/licenses/fonts-OFL.txt). No external requests.
import '@fontsource/fraunces/latin-400.css';
import '@fontsource/fraunces/latin-400-italic.css';
import '@fontsource/fraunces/latin-600.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import './styles.css';

perfMark('app:render');
void loadManifest(); // the scan list (a few KB) is requested while the interface is still being built
if (isExploreHash(window.location.hash)) void preloadViewer().catch(() => undefined); // the viewer library downloads in parallel
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
