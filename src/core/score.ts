/**
 * Scoring. A repository's score is the severity-weighted share of answered checks that pass:
 *
 *   score = 100 * sum(weight of passing results) / sum(weight of passing + failing results)
 *
 * Unanswered results (needs-token, no-access, error) and n/a results are left out of the score and
 * reported as coverage instead, so a scan without a token is not punished for what it could not see,
 * and is not rewarded for it either: coverage shows how much was actually checked.
 *
 * A critical failure caps the score at 59 (grade F): one exploitable workflow outweighs tidy hygiene.
 */
import type { AuditSummary, CheckResult, Grade, RepoReport, Severity, StatusCounts } from './types';

export const WEIGHTS: Record<Severity, number> = { critical: 10, high: 6, medium: 3, low: 1 };
export const CRITICAL_CAP = 59;

export function gradeFor(score: number): Grade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

const answered = (r: CheckResult) => r.status === 'pass' || r.status === 'fail';

export function scoreResults(results: CheckResult[]): { score: number; coverage: number } {
  let earned = 0;
  let possible = 0;
  let applicable = 0;
  let criticalFail = false;
  for (const r of results) {
    if (r.status === 'n/a') continue;
    applicable += 1;
    if (!answered(r)) continue;
    const w = WEIGHTS[r.severity];
    possible += w;
    if (r.status === 'pass') earned += w;
    else if (r.severity === 'critical') criticalFail = true;
  }
  let score = possible === 0 ? 100 : Math.round((100 * earned) / possible);
  if (criticalFail) score = Math.min(score, CRITICAL_CAP);
  const answeredCount = results.filter(answered).length;
  return { score, coverage: applicable === 0 ? 1 : answeredCount / applicable };
}

export function emptyCounts(): StatusCounts {
  return { pass: 0, fail: 0, 'needs-token': 0, 'no-access': 0, 'n/a': 0, error: 0 };
}

export function summarize(repos: RepoReport[]): AuditSummary {
  const counts = emptyCounts();
  const failsBySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  let applicable = 0;
  let answeredCount = 0;
  for (const repo of repos) {
    for (const r of repo.results) {
      counts[r.status] += 1;
      if (r.status === 'fail') failsBySeverity[r.severity] += 1;
      if (r.status !== 'n/a') applicable += 1;
      if (answered(r)) answeredCount += 1;
    }
  }
  const score =
    repos.length === 0 ? 0 : Math.round(repos.reduce((sum, r) => sum + r.score, 0) / repos.length);
  return {
    score,
    grade: gradeFor(score),
    repos: repos.length,
    counts,
    failsBySeverity,
    coverage: applicable === 0 ? 0 : answeredCount / applicable,
  };
}

const ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function severityRank(s: Severity): number {
  return ORDER[s];
}

/** True when a severity is at or above a threshold (critical > high > medium > low). */
export function atOrAbove(s: Severity, threshold: Severity): boolean {
  return ORDER[s] <= ORDER[threshold];
}
