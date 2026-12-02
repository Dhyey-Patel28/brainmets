import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { BrainMark } from './components/BrainMark';
import { pageMeta, SITE } from './content/site';
import { About } from './pages/About';
import { Explore } from './pages/Explore';
import { Results } from './pages/Results';

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return <div className="explore-empty" role="alert"><h1>Something went wrong</h1><p>{this.state.error.message}</p></div>;
    return this.props.children;
  }
}

/**
 * Development-only tools (the earlier dashboard pages, built on synthetic fixtures). They are not linked from the
 * interface and the dynamic imports are removed from production builds, so no synthetic data ships.
 */
const DevRoutes = import.meta.env.DEV ? lazy(() => import('./legacy/DevRoutes')) : null;

export function App() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]); // a new page starts at the top
  useEffect(() => { // title and canonical address follow the page
    const { title, canonical } = pageMeta(pathname);
    document.title = title;
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', canonical);
    document.querySelector('meta[property="og:url"]')?.setAttribute('content', canonical);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', title);
    document.querySelector('meta[name="twitter:title"]')?.setAttribute('content', title);
  }, [pathname]);
  const paper = pathname.startsWith('/results') || pathname.startsWith('/about');
  return (
    <div className={`app ${paper ? 'theme-paper' : 'theme-dark'} ${pathname === '/' ? 'is-explore' : ''}`}>
      <header className="topbar">
        <div className="topbar-inner">
          <p className="tagline">{SITE.tagline}</p>
          <NavLink to="/" className="brand" aria-label="BrainMets, home"><BrainMark size={30} />BrainMets</NavLink>
          <nav aria-label="Primary">
            <NavLink to="/" end>Explore</NavLink>
            <NavLink to="/results">Results</NavLink>
            <NavLink to="/about">About</NavLink>
          </nav>
        </div>
      </header>
      <main id="main">
        <Boundary key={pathname}>
          <Routes>
            <Route path="/" element={<Explore />} />
            <Route path="/results" element={<Results />} />
            <Route path="/about" element={<About />} />
            {DevRoutes && <Route path="/dev/*" element={<Suspense fallback={null}><DevRoutes /></Suspense>} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Boundary>
      </main>
    </div>
  );
}
