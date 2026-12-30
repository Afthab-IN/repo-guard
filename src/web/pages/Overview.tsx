import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CHECKS } from '../../core/catalog';
import type { AuditReport, RepoReport, Severity } from '../../core/types';
import { Chevrons, Medallion, StatusGlyph } from '../components/marks';
import { STATUS_LABEL } from '../lib/labels';
import { Banners, ExportBar } from '../components/ReportBits';
import { StartHere } from '../components/StartHere';
import { formatDateTime, pct, plural } from '../lib/util';
import { useReport } from '../state';

const SEVS: Severity[] = ['critical', 'high', 'medium', 'low'];

function fails(r: RepoReport, sev: Severity) {
  return r.results.filter((x) => x.status === 'fail' && x.severity === sev).length;
}

function SummaryBand({ report }: { report: AuditReport }) {
  const { source } = useReport();
  const s = report.summary;
  const quota = report.rateLimit;
  return (
    <section className="band" aria-labelledby="sum-h">
      <div className="band__medal">
        <Medallion
          score={s.score}
          grade={s.grade}
          size={148}
          label={`Overall score ${s.score}, grade ${s.grade}`}
        />
      </div>
      <div className="band__body">
        <p className="band__kicker">{report.owner.type === 'Organization' ? 'Organisation' : 'User'}</p>
        <h1 id="sum-h" className="band__title">
          {report.owner.name ?? report.owner.login}
          <span className="band__login">
            {source === 'demo' ? (
              <span title="Fictional organisation, not a real GitHub account">
                github.com/{report.owner.login} (fictional)
              </span>
            ) : (
              <a href={report.owner.url} rel="noreferrer">
                github.com/{report.owner.login}
              </a>
            )}
          </span>
        </h1>
        <dl className="facts">
          <div>
            <dt>Repositories</dt>
            <dd data-testid="kpi-repos">{s.repos}</dd>
          </div>
          <div>
            <dt>Checks answered</dt>
            <dd>{pct(s.coverage)}</dd>
          </div>
          <div>
            <dt>Passing results</dt>
            <dd>{s.counts.pass}</dd>
          </div>
          <div>
            <dt>Scanned</dt>
            <dd className="facts__small">{formatDateTime(report.generatedAt)}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd className="facts__small">
              {report.authenticated ? `Token (${report.viewer ?? 'unknown'})` : 'No token, public data'}
            </dd>
          </div>
          {quota && (
            <div>
              <dt>API quota left</dt>
              <dd className="facts__small">
                {quota.remaining.toLocaleString('en-US')} / {quota.limit.toLocaleString('en-US')}
              </dd>
            </div>
          )}
        </dl>
      </div>
      <div className="band__sev" aria-label="Failing results by severity">
        {SEVS.map((sev) => (
          <Link
            key={sev}
            to={`/findings?severity=${sev}`}
            className={`sevcount sevcount--${sev}`}
            data-testid={`sev-${sev}`}
          >
            <Chevrons severity={sev} size={18} />
            <span className="sevcount__n">{s.failsBySeverity[sev]}</span>
            <span className="sevcount__l">{sev}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function RepoTable({ report }: { report: AuditReport }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'score' | 'name'>('score');
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = report.repos.filter(
      (r) =>
        !needle || r.name.toLowerCase().includes(needle) || (r.language ?? '').toLowerCase().includes(needle),
    );
    return list.sort((a, b) =>
      sort === 'score' ? a.score - b.score || a.name.localeCompare(b.name) : a.name.localeCompare(b.name),
    );
  }, [report, q, sort]);

  return (
    <section className="panel" aria-labelledby="repos-h">
      <div className="panel__head">
        <h2 id="repos-h">Repositories</h2>
        <div className="panel__tools">
          <label className="field field--inline">
            <span className="sr-only">Filter repositories</span>
            <input
              type="search"
              placeholder="Filter by name or language"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <div className="seg" role="group" aria-label="Sort repositories">
            <button type="button" aria-pressed={sort === 'score'} onClick={() => setSort('score')}>
              Worst first
            </button>
            <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>
              A to Z
            </button>
          </div>
        </div>
      </div>
      {report.repos.length === 0 ? (
        <p className="empty">
          No repositories were audited. The owner may have none, or every one was a fork or archived.
        </p>
      ) : rows.length === 0 ? (
        <p className="empty">No repository matches "{q}".</p>
      ) : (
        <ul className="repos" data-testid="repo-list">
          {rows.map((r) => {
            const unknown = r.results.filter(
              (x) => x.status === 'needs-token' || x.status === 'no-access',
            ).length;
            return (
              <li key={r.name} className="repo">
                <Medallion score={r.score} grade={r.grade} size={56} />
                <div className="repo__main">
                  <Link to={`/repo/${encodeURIComponent(r.name)}`} className="repo__name">
                    {r.name}
                  </Link>
                  <p className="repo__meta">
                    <span className="repo__score">{r.score}/100</span>
                    <span className={`vis vis--${r.visibility}`}>{r.visibility}</span>
                    {r.language && <span>{r.language}</span>}
                    {unknown > 0 && <span>{plural(unknown, 'check')} unanswered</span>}
                  </p>
                </div>
                <div
                  className="repo__fails"
                  aria-label={`Failing: ${SEVS.map((s) => `${fails(r, s)} ${s}`).join(', ')}`}
                >
                  {SEVS.map((s) => (
                    <span
                      key={s}
                      className={`pip pip--${s} ${fails(r, s) === 0 ? 'pip--zero' : ''}`}
                      title={`${fails(r, s)} ${s}`}
                    >
                      <Chevrons severity={s} size={12} />
                      {fails(r, s)}
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Matrix({ report }: { report: AuditReport }) {
  const navigate = useNavigate();
  const repos = [...report.repos].sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  if (repos.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="matrix-h" data-testid="matrix-panel">
      <div className="panel__head">
        <h2 id="matrix-h">Every check, every repository</h2>
        <ul className="legend" aria-label="Legend">
          {(['pass', 'fail', 'needs-token', 'no-access', 'n/a'] as const).map((s) => (
            <li key={s}>
              <StatusGlyph status={s} severity="high" />
              {STATUS_LABEL[s]}
            </li>
          ))}
        </ul>
      </div>
      <div className="matrix__scroll" tabIndex={0} aria-label="Check matrix, scrolls sideways">
        <table className="matrix" data-testid="matrix">
          <thead>
            <tr>
              <th scope="col" className="matrix__corner">
                Repository
              </th>
              {CHECKS.map((c) => (
                <th key={c.id} scope="col" title={c.title}>
                  <Link to={`/checks#${c.id}`} tabIndex={-1} className="matrix__col">
                    {c.id.slice(2)}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {repos.map((r) => (
              <tr key={r.name}>
                <th scope="row">
                  <Link to={`/repo/${encodeURIComponent(r.name)}`}>{r.name}</Link>
                </th>
                {r.results.map((x) => {
                  const check = CHECKS.find((c) => c.id === x.checkId);
                  const label = `${r.name}, ${x.checkId} ${check?.title ?? ''}: ${STATUS_LABEL[x.status]}${x.status === 'fail' ? ` (${x.severity})` : ''}`;
                  return (
                    <td key={x.checkId} className={`cell cell--${x.status.replace('/', '')}`} title={label}>
                      <button
                        type="button"
                        className="cell__btn"
                        tabIndex={-1}
                        aria-label={label}
                        onClick={() => navigate(`/repo/${encodeURIComponent(r.name)}#${x.checkId}`)}
                      >
                        <StatusGlyph status={x.status} severity={x.severity} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Column numbers are check ids (RG001 to RG019). Select a cell to open that result.
      </p>
    </section>
  );
}

export function Overview() {
  const { report, loadError } = useReport();
  if (loadError) return <p className="empty">{loadError}</p>;
  if (!report) return <div className="loading" aria-busy="true" />;
  return (
    <div className="page page--overview">
      <StartHere />
      <Banners report={report} />
      <SummaryBand report={report} />
      <ExportBar report={report} />
      <div className="grid-2">
        <RepoTable report={report} />
        <div className="col">
          <TopRisks report={report} />
          <Scope report={report} />
        </div>
      </div>
      <Matrix report={report} />
    </div>
  );
}

function TopRisks({ report }: { report: AuditReport }) {
  // The checks failing on the most repositories, weighted by severity: what to fix org-wide first.
  const rows = CHECKS.map((c) => {
    const failing = report.repos.filter((r) =>
      r.results.some((x) => x.checkId === c.id && x.status === 'fail'),
    );
    return { c, failing };
  })
    .filter((x) => x.failing.length > 0)
    .sort((a, b) => b.failing.length * weight(b.c.severity) - a.failing.length * weight(a.c.severity))
    .slice(0, 6);
  return (
    <section className="panel" aria-labelledby="top-h">
      <div className="panel__head">
        <h2 id="top-h">Fix these first</h2>
      </div>
      {rows.length === 0 ? (
        <p className="empty">Nothing is failing. Keep the rules in place and re-run monthly.</p>
      ) : (
        <ol className="risks" data-testid="top-risks">
          {rows.map(({ c, failing }) => (
            <li key={c.id}>
              <Link to={`/findings?check=${c.id}`} className="risk__a">
                <span className="risk__id">{c.id}</span>
                <span className="risk__title">{c.title}</span>
                <span className="risk__n">
                  {failing.length} of {report.repos.length}
                </span>
              </Link>
              <span className="risk__bar" aria-hidden="true">
                <span style={{ width: `${(failing.length / Math.max(1, report.repos.length)) * 100}%` }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Scope({ report }: { report: AuditReport }) {
  const by = (reason: string) => report.skipped.filter((s) => s.reason === reason);
  const org = report.org;
  const yesNo = (v: boolean | null, good: boolean) =>
    v === null ? (
      <span className="muted">needs an owner token</span>
    ) : (
      <span className={v === good ? 'ok' : 'bad'}>{v ? 'Yes' : 'No'}</span>
    );
  return (
    <section className="panel" aria-labelledby="scope-h">
      <div className="panel__head">
        <h2 id="scope-h">Scope</h2>
      </div>
      <table className="kv kv--tight">
        <tbody>
          <tr>
            <th scope="row">Audited</th>
            <td>{plural(report.repos.length, 'repository', 'repositories')}</td>
          </tr>
          {(['fork', 'archived', 'limit', 'filter', 'not-reached'] as const).map((reason) =>
            by(reason).length > 0 ? (
              <tr key={reason}>
                <th scope="row">
                  Skipped: {reason === 'not-reached' ? 'not reached' : reason === 'fork' ? 'forks' : reason}
                </th>
                <td className="mono">
                  {by(reason)
                    .map((s) => s.name)
                    .join(', ')}
                </td>
              </tr>
            ) : null,
          )}
          {org && (
            <>
              <tr>
                <th scope="row">Org requires 2FA</th>
                <td>{yesNo(org.twoFactorRequired, true)}</td>
              </tr>
              <tr>
                <th scope="row">Members may fork private repos</th>
                <td>{yesNo(org.membersCanForkPrivateRepos, false)}</td>
              </tr>
              <tr>
                <th scope="row">Base member permission</th>
                <td>{org.defaultRepoPermission ?? <span className="muted">needs an owner token</span>}</td>
              </tr>
            </>
          )}
          <tr>
            <th scope="row">API requests</th>
            <td className="mono">{report.requests}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function weight(s: Severity) {
  return { critical: 10, high: 6, medium: 3, low: 1 }[s];
}
