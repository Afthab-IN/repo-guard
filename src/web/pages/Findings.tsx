import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CHECKS } from '../../core/catalog';
import { failingFindings } from '../../core/findings';
import type { Severity } from '../../core/types';
import { ResultCard } from '../components/ResultCard';
import { Chevrons } from '../components/marks';
import { useReport } from '../state';

const SEVS: Severity[] = ['critical', 'high', 'medium', 'low'];

export default function Findings() {
  const { report } = useReport();
  const [params, setParams] = useSearchParams();
  const severity = params.get('severity') as Severity | null;
  const check = params.get('check');
  const repo = params.get('repo');

  const all = useMemo(() => (report ? failingFindings(report) : []), [report]);
  const shown = all.filter(
    (f) =>
      (!severity || f.result.severity === severity) &&
      (!check || f.check.id === check) &&
      (!repo || f.repo.name === repo),
  );

  // Functional update: two quick changes in a row must not overwrite each other.
  const set = (key: string, value: string | null) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };

  if (!report) return <div className="loading" aria-busy="true" />;
  return (
    <div className="page">
      <h1>Findings</h1>
      <p className="lede">
        Every failing check across {report.owner.login}, most severe first. Each one says why it matters and
        how to fix it.
      </p>
      <div className="filters" role="group" aria-label="Filter findings">
        <div className="seg seg--sev" role="group" aria-label="Severity">
          <button type="button" aria-pressed={!severity} onClick={() => set('severity', null)}>
            All <span className="count">{all.length}</span>
          </button>
          {SEVS.map((s) => (
            <button key={s} type="button" aria-pressed={severity === s} onClick={() => set('severity', s)}>
              <Chevrons severity={s} size={12} /> {s}{' '}
              <span className="count">{all.filter((f) => f.result.severity === s).length}</span>
            </button>
          ))}
        </div>
        <label className="field field--inline">
          <span>Check</span>
          <select value={check ?? ''} onChange={(e) => set('check', e.target.value || null)}>
            <option value="">All checks</option>
            {CHECKS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} {c.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--inline">
          <span>Repository</span>
          <select value={repo ?? ''} onChange={(e) => set('repo', e.target.value || null)}>
            <option value="">All repositories</option>
            {report.repos.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="resultcount" aria-live="polite" data-testid="finding-count">
        {shown.length} of {all.length} findings
      </p>
      <div className="stack" data-testid="findings">
        {shown.length === 0 ? (
          <p className="empty">
            {all.length === 0 ? 'Nothing is failing in this report.' : 'No findings match these filters.'}
          </p>
        ) : (
          shown.map((f) => (
            <ResultCard
              key={`${f.repo.name}-${f.check.id}`}
              repo={f.repo}
              result={f.result}
              check={f.check}
              showRepo
            />
          ))
        )}
      </div>
    </div>
  );
}
