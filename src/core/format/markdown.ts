/**
 * Markdown report: suitable for $GITHUB_STEP_SUMMARY, an issue, or a pull request comment.
 */
import { CHECKS, getCheck } from '../catalog';
import { checkTotals, failingFindings } from '../findings';
import type { AuditReport } from '../types';

/** Escapes characters that would break a Markdown table cell or start formatting. */
export function mdCell(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/</g, '&lt;');
}

const SEVERITY_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' } as const;

export function formatMarkdown(report: AuditReport): string {
  const s = report.summary;
  const out: string[] = [];
  out.push(`# Repo Guard report: ${report.owner.login}`);
  out.push('');
  out.push(
    `**Score ${s.score} (grade ${s.grade})** across ${s.repos} repositor${s.repos === 1 ? 'y' : 'ies'}. ` +
      `Scanned ${report.generatedAt.slice(0, 16).replace('T', ' ')} UTC ${report.authenticated ? 'with a token' : 'without a token'}. ` +
      `Coverage ${Math.round(s.coverage * 100)}%.`,
  );
  out.push('');
  if (report.incomplete) {
    out.push(`> [!WARNING]`);
    out.push(`> Incomplete: ${mdCell(report.incomplete.message)}`);
    out.push('');
  }
  out.push('| Critical | High | Medium | Low | Passing | Needs token | No access |');
  out.push('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  out.push(
    `| ${s.failsBySeverity.critical} | ${s.failsBySeverity.high} | ${s.failsBySeverity.medium} | ${s.failsBySeverity.low} | ${s.counts.pass} | ${s.counts['needs-token']} | ${s.counts['no-access']} |`,
  );
  out.push('');

  out.push('## Repositories');
  out.push('');
  if (report.repos.length === 0) {
    out.push('No repositories were audited.');
  } else {
    out.push('| Repository | Visibility | Grade | Score | Failing checks | Coverage |');
    out.push('| --- | --- | :---: | ---: | --- | ---: |');
    for (const r of [...report.repos].sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))) {
      const failing = r.results.filter((x) => x.status === 'fail').map((x) => x.checkId);
      out.push(
        `| [${mdCell(r.name)}](${r.url}) | ${r.visibility} | ${r.grade} | ${r.score} | ${failing.join(', ') || 'none'} | ${Math.round(r.coverage * 100)}% |`,
      );
    }
  }
  out.push('');

  const findings = failingFindings(report);
  out.push(`## Findings (${findings.length})`);
  out.push('');
  if (findings.length === 0) out.push('No failing checks.');
  for (const sev of ['critical', 'high', 'medium', 'low'] as const) {
    const group = findings.filter((f) => f.result.severity === sev);
    if (group.length === 0) continue;
    out.push(`### ${SEVERITY_LABEL[sev]} (${group.length})`);
    out.push('');
    for (const f of group) {
      out.push(
        `- **${mdCell(f.repo.name)}**: ${f.check.id} ${mdCell(f.check.title)}. ${mdCell(f.result.summary)}`,
      );
      for (const e of f.result.evidence ?? []) {
        if (e.path) {
          const link = `${f.repo.url}/blob/${encodeURIComponent(f.repo.defaultBranch)}/${e.path}${e.line ? `#L${e.line}` : ''}`;
          out.push(
            `  - [\`${e.path}${e.line ? `:${e.line}` : ''}\`](${link})${e.snippet ? ` \`${e.snippet.replace(/`/g, "'")}\`` : ''}`,
          );
        }
      }
    }
    out.push('');
  }

  const failingChecks = CHECKS.filter((c) => (checkTotals(report).get(c.id)?.fail ?? 0) > 0);
  if (failingChecks.length) {
    out.push('## How to fix');
    out.push('');
    for (const c of failingChecks) {
      out.push(`<details><summary>${c.id} ${mdCell(c.title)}</summary>`);
      out.push('');
      out.push(mdCell(c.rationale));
      out.push('');
      c.fix.forEach((step, i) => out.push(`${i + 1}. ${step}`));
      out.push('');
      out.push(`Docs: ${c.docs}`);
      out.push('');
      out.push('</details>');
      out.push('');
    }
  }

  const unknown = s.counts['needs-token'] + s.counts['no-access'];
  if (unknown > 0) {
    const byCheck = new Map<string, number>();
    for (const r of report.repos) {
      for (const x of r.results) {
        if (x.status === 'needs-token' || x.status === 'no-access')
          byCheck.set(x.checkId, (byCheck.get(x.checkId) ?? 0) + 1);
      }
    }
    out.push('## Not checked');
    out.push('');
    out.push(
      report.authenticated
        ? `${unknown} results could not be read with this token. Admin access on the repositories, or more token scopes, would answer them:`
        : `${unknown} results need a token. Run again with \`GITHUB_TOKEN\` set to answer:`,
    );
    out.push('');
    for (const [id, n] of [...byCheck].sort()) out.push(`- ${id} ${getCheck(id).title} (${n})`);
    out.push('');
  }
  if (report.skipped.length) {
    out.push(
      `Skipped ${report.skipped.length}: ${report.skipped.map((x) => `${mdCell(x.name)} (${x.reason})`).join(', ')}.`,
    );
    out.push('');
  }
  out.push(`Report from [Repo Guard](https://github.com/Afthab-IN/repo-guard) ${report.tool.version}.`);
  return out.join('\n') + '\n';
}
