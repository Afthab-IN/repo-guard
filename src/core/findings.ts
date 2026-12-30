import { getCheck } from './catalog';
import { severityRank } from './score';
import type { AuditReport, CheckDefinition, CheckResult, RepoReport, Severity } from './types';

export interface Finding {
  repo: RepoReport;
  result: CheckResult;
  check: CheckDefinition;
}

/** Every failing result, most severe first, then by repository and check id. */
export function failingFindings(report: AuditReport): Finding[] {
  const out: Finding[] = [];
  for (const repo of report.repos) {
    for (const result of repo.results) {
      if (result.status === 'fail') out.push({ repo, result, check: getCheck(result.checkId) });
    }
  }
  return out.sort(
    (a, b) =>
      severityRank(a.result.severity) - severityRank(b.result.severity) ||
      a.repo.name.localeCompare(b.repo.name) ||
      a.check.id.localeCompare(b.check.id),
  );
}

export function countAtOrAbove(report: AuditReport, threshold: Severity): number {
  return failingFindings(report).filter((f) => severityRank(f.result.severity) <= severityRank(threshold))
    .length;
}

/** Per check: how many repositories pass, fail or could not be answered. */
export function checkTotals(report: AuditReport) {
  const totals = new Map<string, { pass: number; fail: number; unknown: number; na: number }>();
  for (const repo of report.repos) {
    for (const r of repo.results) {
      const t = totals.get(r.checkId) ?? { pass: 0, fail: 0, unknown: 0, na: 0 };
      if (r.status === 'pass') t.pass += 1;
      else if (r.status === 'fail') t.fail += 1;
      else if (r.status === 'n/a') t.na += 1;
      else t.unknown += 1;
      totals.set(r.checkId, t);
    }
  }
  return totals;
}
