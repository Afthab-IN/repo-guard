import { LockKey, Prohibit } from '@phosphor-icons/react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CHECKS } from '../../core/catalog';
import { useReport } from '../state';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{Math.max(0, Math.ceil((until - now) / 1000))}s</>;
}

export default function Scan() {
  const { scan, startScan, cancelScan } = useReport();
  const navigate = useNavigate();
  const [owner, setOwner] = useState('');
  // The token exists only in this component's state and in the request headers of a running scan.
  const [token, setToken] = useState('');
  const [includeForks, setIncludeForks] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [limit, setLimit] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);

  const p = scan.progress;
  useEffect(() => {
    if (p?.waiting) setWaitUntil(Date.now() + p.waiting.seconds * 1000);
    else if (p && !p.waiting) setWaitUntil(null);
  }, [p]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const o = owner
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\/.*$/, '');
    if (!OWNER_RE.test(o)) {
      setFormError(
        'Enter a GitHub user or organisation name, for example "octo-org". Letters, numbers and single hyphens only.',
      );
      return;
    }
    const n = limit.trim() ? Number(limit) : null;
    if (n !== null && (!Number.isInteger(n) || n < 1)) {
      setFormError('Repository limit must be a whole number above 0, or empty for no limit.');
      return;
    }
    setFormError(null);
    const ok = await startScan({ owner: o, token: token.trim(), includeForks, includeArchived, limit: n });
    if (ok) navigate('/');
  }

  const pctDone = p && p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;

  return (
    <div className="page scanpage">
      <div className="scanpage__main">
        <h1>Scan an owner</h1>
        <p className="lede">
          Audit any GitHub user or organisation. Your browser talks to api.github.com directly; there is no
          Repo Guard server in between.
        </p>

        <form className="form" onSubmit={submit} noValidate aria-describedby="token-note">
          <div className="field">
            <label htmlFor="owner">User or organisation</label>
            <input
              id="owner"
              name="owner"
              autoComplete="off"
              spellCheck={false}
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              disabled={scan.running}
              aria-invalid={formError ? true : undefined}
              aria-describedby={formError ? 'form-error' : 'owner-help'}
              required
            />
            <p id="owner-help" className="help">
              The name in the URL: github.com/<strong>name</strong>.
            </p>
          </div>

          <div className="field">
            <label htmlFor="token">GitHub token (optional)</label>
            <input
              id="token"
              name="token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              disabled={scan.running}
              aria-describedby="token-note"
            />
            <div id="token-note" className="note">
              <LockKey size={18} aria-hidden="true" />
              <p>
                The token is kept in this page's memory only. It is never saved to storage, never put in a
                URL, never logged, and is sent only to api.github.com. Closing or reloading the tab forgets
                it. Use a fine-grained, read-only token: the scopes are listed under{' '}
                <Link to="/ci#token">CLI and CI</Link>.
              </p>
            </div>
            {token && !scan.running && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setToken('')}>
                Forget token
              </button>
            )}
          </div>

          <fieldset className="field field--group" disabled={scan.running}>
            <legend>Options</legend>
            <label className="check-input">
              <input
                type="checkbox"
                checked={includeForks}
                onChange={(e) => setIncludeForks(e.target.checked)}
              />{' '}
              Include forks
            </label>
            <label className="check-input">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
              />{' '}
              Include archived repositories
            </label>
            <label className="field field--inline">
              <span>At most</span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                className="input--short"
                aria-describedby="limit-help"
              />
              <span>repositories</span>
            </label>
            <p id="limit-help" className="help">
              {token
                ? 'With a token you have 5,000 requests an hour, plenty for most organisations.'
                : 'Without a token GitHub allows 60 requests an hour, about 3 per repository plus one per workflow file. Set a limit of 10 or so.'}
            </p>
          </fieldset>

          {formError && (
            <p id="form-error" className="error" role="alert">
              {formError}
            </p>
          )}

          <div className="form__actions">
            <button type="submit" className="btn btn--signal" disabled={scan.running}>
              {scan.running ? 'Scanning' : 'Run the audit'}
            </button>
            {scan.running && (
              <button type="button" className="btn btn--ghost" onClick={cancelScan}>
                <Prohibit size={16} aria-hidden="true" /> Cancel
              </button>
            )}
          </div>
        </form>

        {scan.running && (
          <section className="progress" aria-live="polite" data-testid="progress">
            <h2>Scanning {scan.owner}</h2>
            <p>
              {!p || p.phase === 'owner'
                ? 'Looking up the owner'
                : p.phase === 'listing'
                  ? 'Listing repositories'
                  : `${p.done} of ${p.total} repositories${p.current ? `, now ${p.current}` : ''}`}
            </p>
            <div
              className="meter"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pctDone}
              aria-label="Progress"
            >
              <span style={{ width: `${pctDone}%` }} />
            </div>
            <p className="help">
              {p?.requests ?? 0} API requests
              {p?.rateLimit
                ? `, ${p.rateLimit.remaining.toLocaleString('en-US')} of ${p.rateLimit.limit.toLocaleString('en-US')} left this hour`
                : ''}
            </p>
            {waitUntil && (
              <p className="banner banner--warn">
                GitHub asked us to slow down. Waiting <Countdown until={waitUntil} /> before the next request.
              </p>
            )}
          </section>
        )}

        {scan.error && !scan.running && (
          <section className="banner banner--warn" role="alert" data-testid="scan-error">
            <p>
              <strong>The scan of {scan.owner} did not finish.</strong> {scan.error}
            </p>
          </section>
        )}
      </div>
      <aside className="scanpage__aside" aria-labelledby="what-h">
        <h2 id="what-h">What a token adds</h2>
        <p className="help">
          Public data answers {CHECKS.filter((c) => !c.needsToken).length} checks. A read-only token answers
          all {CHECKS.length}.
        </p>
        <h3>Without a token</h3>
        <ul className="checklist">
          {CHECKS.filter((c) => !c.needsToken).map((c) => (
            <li key={c.id}>
              <span className="result__id">{c.id}</span> {c.title}
            </li>
          ))}
        </ul>
        <h3>Needs a token</h3>
        <ul className="checklist checklist--token">
          {CHECKS.filter((c) => c.needsToken).map((c) => (
            <li key={c.id}>
              <span className="result__id">{c.id}</span> {c.title}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
