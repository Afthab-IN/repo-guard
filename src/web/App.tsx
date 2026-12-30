import { lazy, Suspense, useEffect } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Logo } from './components/marks';
import { useReport } from './state';
import { Overview } from './pages/Overview';

const RepoPage = lazy(() => import('./pages/RepoPage'));
const Findings = lazy(() => import('./pages/Findings'));
const Checks = lazy(() => import('./pages/Checks'));
const Scan = lazy(() => import('./pages/Scan'));
const CiPage = lazy(() => import('./pages/CiPage'));
const NotFound = lazy(() => import('./pages/NotFound'));

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/findings', label: 'Findings' },
  { to: '/checks', label: 'Checks' },
  { to: '/ci', label: 'CLI and CI' },
];

function ModeChip() {
  const { report, source, scan } = useReport();
  if (scan.running) {
    return (
      <Link to="/scan" className="mode mode--running">
        Scanning {scan.owner}
      </Link>
    );
  }
  if (!report) return null;
  return (
    <span className={`mode mode--${source}`} data-testid="mode">
      {source === 'demo' ? 'Demo data' : 'Live scan'}
      <strong>{report.owner.login}</strong>
    </span>
  );
}

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="top__inner">
          <Link to="/" className="brand" aria-label="Repo Guard home">
            <Logo />
            <span>Repo Guard</span>
          </Link>
          <nav aria-label="Primary" className="nav">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end ?? false}
                className={({ isActive }) => (isActive ? 'nav__a is-active' : 'nav__a')}
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="top__right">
            <ModeChip />
            <Link to="/scan" className="btn btn--signal">
              Scan an owner
            </Link>
          </div>
        </div>
      </header>
      <main id="main" className="main" tabIndex={-1}>
        <Suspense fallback={<div className="loading" aria-busy="true" />}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/repo/:name" element={<RepoPage />} />
            <Route path="/findings" element={<Findings />} />
            <Route path="/checks" element={<Checks />} />
            <Route path="/scan" element={<Scan />} />
            <Route path="/ci" element={<CiPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <footer className="foot">
        <p>
          Repo Guard reads the GitHub REST API from your browser. Tokens stay in memory and are gone when the
          tab closes. The demo organisation, Cedarline Health, is fictional.
        </p>
        <p>
          Built by <a href="https://afthab-in.github.io/">Syed Afthab</a>. Source and CLI on{' '}
          <a href="https://github.com/Afthab-IN/repo-guard">GitHub</a>.
        </p>
      </footer>
    </div>
  );
}
