import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CHECKS } from '../../core/catalog';
import { checkTotals } from '../../core/findings';
import { WEIGHTS } from '../../core/score';
import { FixSteps } from '../components/ResultCard';
import { SeverityTag } from '../components/marks';
import { useReport } from '../state';

const SCOPE = { repo: 'Repository setting', workflow: 'Workflow files', org: 'Organisation' } as const;

export default function Checks() {
  const { report } = useReport();
  const { hash } = useLocation();
  const totals = report ? checkTotals(report) : new Map();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  return (
    <div className="page">
      <h1>The 19 checks</h1>
      <p className="lede">
        What Repo Guard looks at, why each one matters to an auditor, and the control it evidences. Checks
        marked "token" can only be answered with a GitHub token, because GitHub only shows those settings to
        people allowed to change them.
      </p>
      <section className="scoring" aria-labelledby="scoring-h">
        <h2 id="scoring-h">How the score works</h2>
        <p>
          Each repository scores the severity-weighted share of its answered checks that pass. Weights:
          critical {WEIGHTS.critical}, high {WEIGHTS.high}, medium {WEIGHTS.medium}, low {WEIGHTS.low}. Checks
          that need a token, or that the token cannot read, are left out of the score and shown as coverage
          instead, so a scan without a token is neither punished nor flattered. Any critical failure caps the
          repository at 59 (grade F). The overall score is the average across repositories. Grades: A 90+, B
          80+, C 70+, D 60+, F below 60.
        </p>
      </section>
      <div className="checks" data-testid="checks">
        {CHECKS.map((c) => {
          const t = totals.get(c.id);
          return (
            <article key={c.id} id={c.id} className="check">
              <header className="check__head">
                <span className="result__id">{c.id}</span>
                <h2>{c.title}</h2>
                <SeverityTag severity={c.severity} />
              </header>
              <p className="check__meta">
                <span>{SCOPE[c.scope]}</span>
                <span>{c.needsToken ? 'Token' : 'Works without a token'}</span>
                {c.orgOnly && <span>Organisations only</span>}
                {t && report && (
                  <Link to={`/findings?check=${c.id}`}>
                    {report.owner.login}: {t.fail} failing, {t.pass} passing
                    {t.unknown ? `, ${t.unknown} unanswered` : ''}
                  </Link>
                )}
              </p>
              <FixSteps check={c} />
            </article>
          );
        })}
      </div>
    </div>
  );
}
