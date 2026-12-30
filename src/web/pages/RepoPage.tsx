import { ArrowLeft, ArrowSquareOut } from '@phosphor-icons/react';
import { useEffect } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { getCheck } from '../../core/catalog';
import { severityRank } from '../../core/score';
import type { CheckResult } from '../../core/types';
import { Chevrons, Medallion } from '../components/marks';
import { ResultCard } from '../components/ResultCard';
import { formatDate, pct } from '../lib/util';
import { useReport } from '../state';

export default function RepoPage() {
  const { name = '' } = useParams();
  const { hash } = useLocation();
  const { report, source } = useReport();
  const repo = report?.repos.find((r) => r.name === name);

  useEffect(() => {
    if (!hash || !repo) return;
    const el = document.getElementById(hash.slice(1));
    if (el) {
      el.scrollIntoView({ block: 'start' });
      el.classList.add('is-target');
      const t = setTimeout(() => el.classList.remove('is-target'), 1600);
      const details = el.querySelector('details');
      if (details) details.open = true;
      return () => clearTimeout(t);
    }
  }, [hash, repo]);

  if (!report) return <div className="loading" aria-busy="true" />;
  if (!repo) {
    return (
      <div className="page">
        <h1>No repository called {name}</h1>
        <p className="empty">
          It is not in the current report ({report.owner.login}). It may be a fork or archived, which are
          skipped by default. <Link to="/">Back to the overview</Link>.
        </p>
      </div>
    );
  }

  const bySev = (a: CheckResult, b: CheckResult) =>
    severityRank(a.severity) - severityRank(b.severity) || a.checkId.localeCompare(b.checkId);
  const failing = repo.results.filter((r) => r.status === 'fail').sort(bySev);
  const unknown = repo.results.filter(
    (r) => r.status === 'needs-token' || r.status === 'no-access' || r.status === 'error',
  );
  const passing = repo.results.filter((r) => r.status === 'pass');
  const na = repo.results.filter((r) => r.status === 'n/a');

  return (
    <div className="page">
      <Link to="/" className="back">
        <ArrowLeft size={15} aria-hidden="true" /> All repositories
      </Link>
      <section className="band band--repo" aria-labelledby="repo-h">
        <div className="band__medal">
          <Medallion score={repo.score} grade={repo.grade} size={128} />
        </div>
        <div className="band__body">
          <p className="band__kicker">{report.owner.login}</p>
          <h1 id="repo-h" className="band__title">
            {repo.name}
            {source === 'live' && (
              <span className="band__login">
                <a href={repo.url} rel="noreferrer" target="_blank">
                  Open on GitHub <ArrowSquareOut size={13} aria-hidden="true" />
                </a>
              </span>
            )}
          </h1>
          {repo.description && <p className="band__desc">{repo.description}</p>}
          <dl className="facts">
            <div>
              <dt>Visibility</dt>
              <dd className="facts__small">{repo.visibility}</dd>
            </div>
            <div>
              <dt>Default branch</dt>
              <dd className="facts__small mono">{repo.defaultBranch}</dd>
            </div>
            <div>
              <dt>Last push</dt>
              <dd className="facts__small">{formatDate(repo.pushedAt)}</dd>
            </div>
            <div>
              <dt>Failing</dt>
              <dd>{failing.length}</dd>
            </div>
            <div>
              <dt>Answered</dt>
              <dd>{pct(repo.coverage)}</dd>
            </div>
          </dl>
        </div>
        <div className="band__sev" aria-label="Failing results by severity">
          {(['critical', 'high', 'medium', 'low'] as const).map((sev) => (
            <a key={sev} href="#fail-h" className={`sevcount sevcount--${sev}`}>
              <Chevrons severity={sev} size={18} />
              <span className="sevcount__n">{failing.filter((f) => f.severity === sev).length}</span>
              <span className="sevcount__l">{sev}</span>
            </a>
          ))}
        </div>
      </section>

      <section aria-labelledby="fail-h" className="stack">
        <h2 id="fail-h">
          Failing <span className="count">{failing.length}</span>
        </h2>
        {failing.length === 0 ? (
          <p className="empty">Nothing failing on this repository.</p>
        ) : (
          failing.map((r) => (
            <ResultCard key={r.checkId} repo={repo} result={r} check={getCheck(r.checkId)} />
          ))
        )}
      </section>

      {unknown.length > 0 && (
        <section aria-labelledby="unk-h" className="stack">
          <h2 id="unk-h">
            Not answered <span className="count">{unknown.length}</span>
          </h2>
          {unknown.map((r) => (
            <ResultCard key={r.checkId} repo={repo} result={r} check={getCheck(r.checkId)} />
          ))}
        </section>
      )}

      <section aria-labelledby="pass-h" className="stack">
        <h2 id="pass-h">
          Passing <span className="count">{passing.length}</span>
        </h2>
        <ul className="passlist">
          {passing.map((r) => (
            <li key={r.checkId} id={r.checkId}>
              <span className="result__id">{r.checkId}</span>
              <span className="passlist__title">{getCheck(r.checkId).title}</span>
              <span className="passlist__sum">{r.summary.replace(/`/g, '')}</span>
            </li>
          ))}
        </ul>
      </section>

      {na.length > 0 && (
        <section aria-labelledby="na-h" className="stack">
          <h2 id="na-h">
            Not applicable <span className="count">{na.length}</span>
          </h2>
          <ul className="passlist passlist--na">
            {na.map((r) => (
              <li key={r.checkId} id={r.checkId}>
                <span className="result__id">{r.checkId}</span>
                <span className="passlist__title">{getCheck(r.checkId).title}</span>
                <span className="passlist__sum">{r.summary}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
