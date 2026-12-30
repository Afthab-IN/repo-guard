import { ArrowSquareOut } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import type { CheckDefinition, CheckResult, RepoReport } from '../../core/types';
import { splitCode } from '../lib/util';
import { SeverityTag, StatusGlyph } from './marks';
import { STATUS_LABEL } from '../lib/labels';
import { useReport } from '../state';

export function Summary({ text }: { text: string }) {
  return (
    <>
      {splitCode(text).map((p, i) =>
        p.code ? <code key={i}>{p.text}</code> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

export function FixSteps({ check }: { check: CheckDefinition }) {
  return (
    <div className="fix">
      <p className="fix__why">{check.rationale}</p>
      <h4>How to fix</h4>
      <ol>
        {check.fix.map((f, i) => (
          <li key={i}>
            <Summary text={f} />
          </li>
        ))}
      </ol>
      <p className="fix__meta">
        <a href={check.docs} rel="noreferrer" target="_blank">
          GitHub documentation <ArrowSquareOut size={13} aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <span className="tags">
          {check.frameworks.map((f) => (
            <span key={f.framework + f.control} className="tag">
              {f.framework} {f.control}
            </span>
          ))}
        </span>
      </p>
    </div>
  );
}

export function ResultCard({
  repo,
  result,
  check,
  showRepo = false,
  open = false,
}: {
  repo: RepoReport;
  result: CheckResult;
  check: CheckDefinition;
  showRepo?: boolean;
  open?: boolean;
}) {
  const { source } = useReport();
  return (
    <article
      className={`result result--${result.status.replace('/', '')}`}
      id={showRepo ? undefined : check.id}
    >
      <header className="result__head">
        <StatusGlyph status={result.status} severity={result.severity} />
        <div className="result__titles">
          <h3>
            <span className="result__id">{check.id}</span> {check.title}
          </h3>
          {showRepo && (
            <Link className="result__repo" to={`/repo/${encodeURIComponent(repo.name)}#${check.id}`}>
              {repo.name}
            </Link>
          )}
        </div>
        <div className="result__badges">
          {result.status === 'fail' ? (
            <SeverityTag severity={result.severity} />
          ) : (
            <span className="statustag">{STATUS_LABEL[result.status]}</span>
          )}
        </div>
      </header>
      <p className="result__summary">
        <Summary text={result.summary} />
      </p>
      {result.details && result.details.length > 0 && (
        <ul className="result__details">
          {result.details.map((d, i) => (
            <li key={i}>
              <Summary text={d} />
            </li>
          ))}
        </ul>
      )}
      {result.evidence && result.evidence.some((e) => e.path) && (
        <ul className="evidence" aria-label="Where">
          {result.evidence
            .filter((e) => e.path)
            .map((e, i) => (
              <li key={i}>
                {source === 'live' ? (
                  <a
                    href={`${repo.url}/blob/${encodeURIComponent(repo.defaultBranch)}/${e.path}${e.line ? `#L${e.line}` : ''}`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {e.path}
                    {e.line ? `:${e.line}` : ''}
                    <span className="sr-only"> (opens on GitHub in a new tab)</span>
                  </a>
                ) : (
                  <span className="evidence__path">
                    {e.path}
                    {e.line ? `:${e.line}` : ''}
                  </span>
                )}
                {e.snippet && <code>{e.snippet}</code>}
              </li>
            ))}
        </ul>
      )}
      {(result.status === 'fail' || result.status === 'needs-token' || result.status === 'no-access') && (
        <details className="result__fix" open={open}>
          <summary>
            {result.status === 'fail' ? 'Why it matters and how to fix it' : 'What this check looks at'}
          </summary>
          <FixSteps check={check} />
        </details>
      )}
    </article>
  );
}
