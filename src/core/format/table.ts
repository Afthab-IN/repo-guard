/** Plain-text terminal report. Colour is optional and off unless the caller turns it on. */
import { failingFindings } from '../findings';
import type { AuditReport, Severity } from '../types';

export interface TableOptions {
  color?: boolean;
  /** Cap on findings printed; the rest are counted. */
  maxFindings?: number;
}

const ESC = '\u001b[';

function painter(enabled: boolean) {
  const wrap = (code: string) => (s: string) => (enabled ? `${ESC}${code}m${s}${ESC}0m` : s);
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
  };
}

function pad(s: string, n: number, right = false): string {
  if (s.length >= n) return s.length > n ? s.slice(0, n - 1) + '~' : s;
  return right ? s.padStart(n) : s.padEnd(n);
}

export function formatTable(report: AuditReport, options: TableOptions = {}): string {
  const p = painter(Boolean(options.color));
  const sevColor: Record<Severity, (s: string) => string> = {
    critical: (s) => p.bold(p.red(s)),
    high: p.red,
    medium: p.yellow,
    low: p.dim,
  };
  const lines: string[] = [];
  const s = report.summary;
  const auth = report.authenticated ? `token (${report.viewer ?? 'unknown user'})` : 'no token';
  lines.push(
    p.bold(`Repo Guard ${report.tool.version}`) + `  ${report.owner.login} (${report.owner.type}), ${auth}`,
  );
  const quota = report.rateLimit
    ? `, quota ${report.rateLimit.remaining.toLocaleString('en-US')}/${report.rateLimit.limit.toLocaleString('en-US')} left`
    : '';
  lines.push(
    `Score ${p.bold(String(s.score))} grade ${p.bold(s.grade)}  ${s.repos} repositor${s.repos === 1 ? 'y' : 'ies'}  coverage ${Math.round(s.coverage * 100)}%  ${report.requests} API requests${quota}`,
  );
  if (report.incomplete) lines.push(p.yellow(`INCOMPLETE: ${report.incomplete.message}`));
  lines.push('');

  if (report.repos.length === 0) {
    lines.push('No repositories were audited.');
  } else {
    const w = Math.min(40, Math.max(10, ...report.repos.map((r) => r.name.length)) + 2);
    lines.push(
      p.dim(
        pad('REPOSITORY', w) +
          pad('GRADE', 7) +
          pad('SCORE', 7, true) +
          pad('CRIT', 6, true) +
          pad('HIGH', 6, true) +
          pad('MED', 5, true) +
          pad('LOW', 5, true) +
          pad('NEEDS TOKEN', 13, true) +
          pad('COVERAGE', 10, true),
      ),
    );
    const sorted = [...report.repos].sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
    for (const r of sorted) {
      const fails = (sev: Severity) =>
        r.results.filter((x) => x.status === 'fail' && x.severity === sev).length;
      const unknown = r.results.filter((x) => x.status === 'needs-token' || x.status === 'no-access').length;
      const gradeText = pad(r.grade, 7);
      lines.push(
        pad(r.name, w) +
          (r.grade === 'A' ? p.green(gradeText) : r.grade === 'F' ? p.red(gradeText) : gradeText) +
          pad(String(r.score), 7, true) +
          pad(String(fails('critical')), 6, true) +
          pad(String(fails('high')), 6, true) +
          pad(String(fails('medium')), 5, true) +
          pad(String(fails('low')), 5, true) +
          pad(String(unknown), 13, true) +
          pad(`${Math.round(r.coverage * 100)}%`, 10, true),
      );
    }
  }

  const findings = failingFindings(report);
  lines.push('');
  lines.push(p.bold(`FINDINGS (${findings.length})`));
  if (findings.length === 0) lines.push(p.green('No failing checks.'));
  const max = options.maxFindings ?? 200;
  const nameW = Math.min(32, Math.max(10, ...findings.map((f) => f.repo.name.length)) + 2);
  for (const f of findings.slice(0, max)) {
    lines.push(
      sevColor[f.result.severity](pad(f.result.severity.toUpperCase(), 10)) +
        pad(f.repo.name, nameW) +
        p.cyan(pad(f.check.id, 7)) +
        f.result.summary.replace(/`/g, ''),
    );
  }
  if (findings.length > max)
    lines.push(p.dim(`... and ${findings.length - max} more. Use --format md or json for all.`));

  const notes: string[] = [];
  if (s.counts['needs-token'] > 0) {
    notes.push(
      `${s.counts['needs-token']} results need a token. Set GITHUB_TOKEN (or pass --token) to answer them.`,
    );
  }
  if (s.counts['no-access'] > 0) {
    notes.push(
      `${s.counts['no-access']} results could not be read with this token (admin or extra scopes needed).`,
    );
  }
  const by = (reason: string) => report.skipped.filter((x) => x.reason === reason).length;
  const skippedParts = [
    by('fork') && `${by('fork')} fork${by('fork') > 1 ? 's' : ''} (--include-forks)`,
    by('archived') && `${by('archived')} archived (--include-archived)`,
    by('limit') && `${by('limit')} over --limit`,
    by('not-reached') && `${by('not-reached')} not reached`,
  ].filter(Boolean);
  if (skippedParts.length) notes.push(`Skipped: ${skippedParts.join(', ')}.`);
  if (notes.length) {
    lines.push('');
    for (const n of notes) lines.push(p.dim(n));
  }
  return lines.join('\n') + '\n';
}
