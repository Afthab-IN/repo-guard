import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHECKS } from '../catalog';
import { failingFindings } from '../findings';
import type { AuditReport } from '../types';
import { formatMarkdown, mdCell } from './markdown';
import { buildSarif, fingerprint, LEVEL, SARIF_SCHEMA } from './sarif';
import { formatTable } from './table';

const demo = JSON.parse(readFileSync('src/web/demo/cedarline-health.json', 'utf8')) as AuditReport;
const empty: AuditReport = {
  ...demo,
  repos: [],
  skipped: [],
  summary: {
    ...demo.summary,
    repos: 0,
    score: 0,
    grade: 'F',
    counts: { pass: 0, fail: 0, 'needs-token': 0, 'no-access': 0, 'n/a': 0, error: 0 },
    failsBySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
  },
};

describe('SARIF', () => {
  const sarif = buildSarif(demo);
  const run = sarif.runs[0];
  if (!run) throw new Error('no run');

  it('has the 2.1.0 envelope GitHub code scanning expects', () => {
    expect(sarif.$schema).toBe(SARIF_SCHEMA);
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs).toHaveLength(1);
    expect(run.tool.driver.name).toBe('Repo Guard');
    expect(run.tool.driver.semanticVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(run.tool.driver.informationUri).toMatch(/^https:\/\//);
    expect(run.automationDetails.id).toBe('repo-guard/cedarline-health/');
    expect(run.columnKind).toBe('utf16CodeUnits');
    expect(run.invocations[0]?.executionSuccessful).toBe(true);
  });

  it('declares one rule per check with help text and a numeric security-severity', () => {
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(CHECKS.map((c) => c.id));
    for (const rule of run.tool.driver.rules) {
      expect(rule.shortDescription.text.length).toBeGreaterThan(5);
      expect(rule.fullDescription.text.length).toBeGreaterThan(20);
      expect(rule.help.markdown).toContain('**How to fix**');
      expect(['error', 'warning', 'note']).toContain(rule.defaultConfiguration.level);
      const sev = Number(rule.properties['security-severity']);
      expect(sev).toBeGreaterThan(0);
      expect(sev).toBeLessThanOrEqual(10);
      expect(rule.name).toMatch(/^[A-Z][A-Za-z]+$/);
    }
  });

  it('emits one result per failing finding location, with consistent rule ids and indexes', () => {
    const fails = failingFindings(demo);
    const expected = fails.reduce(
      (n, f) => n + Math.max(1, f.result.evidence?.filter((e) => e.path).length ?? 0),
      0,
    );
    expect(run.results).toHaveLength(expected);
    for (const res of run.results) {
      const rule = run.tool.driver.rules[res.ruleIndex];
      expect(rule?.id).toBe(res.ruleId);
      expect(['error', 'warning', 'note']).toContain(res.level);
      expect(res.message.text).toMatch(/^cedarline-health\/[\w.-]+: /);
      expect(res.locations).toHaveLength(1);
      expect(res.locations[0]?.logicalLocations[0]?.kind).toBe('module');
      expect(Object.values(res.partialFingerprints)[0]).toMatch(/^[0-9a-f]{8}$/);
    }
  });

  it('maps severities to levels: critical and high are errors, medium a warning, low a note', () => {
    expect(LEVEL).toEqual({ critical: 'error', high: 'error', medium: 'warning', low: 'note' });
    const crit = run.results.find((r) => r.ruleId === 'RG010');
    expect(crit?.level).toBe('error');
    expect(crit?.properties['security-severity']).toBe('9.5');
  });

  it('points workflow findings at the file and line, settings findings at the settings page', () => {
    const wf = run.results.find((r) => r.ruleId === 'RG010');
    expect(wf?.locations[0]?.physicalLocation).toEqual({
      artifactLocation: { uri: '.github/workflows/preview.yml', uriBaseId: '%SRCROOT%' },
      region: { startLine: 13 },
    });
    const settings = run.results.find((r) => r.ruleId === 'RG009');
    expect(settings?.locations[0]?.physicalLocation).toEqual({
      artifactLocation: {
        uri: expect.stringMatching(/^https:\/\/github\.com\/cedarline-health\/[\w-]+\/settings\/actions$/),
      },
    });
    const file = run.results.find((r) => r.ruleId === 'RG015');
    expect(file?.locations[0]?.physicalLocation).toEqual({
      artifactLocation: { uri: '.github/CODEOWNERS', uriBaseId: '%SRCROOT%' },
    });
  });

  it('gives every result a unique, stable fingerprint', () => {
    const prints = run.results.map((r) => r.partialFingerprints['repoGuard/v1']);
    expect(new Set(prints).size).toBe(prints.length);
    expect(buildSarif(demo).runs[0]?.results.map((r) => r.partialFingerprints['repoGuard/v1'])).toEqual(
      prints,
    );
    expect(fingerprint('a')).not.toBe(fingerprint('b'));
  });

  it('round-trips through JSON and stays valid with no findings', () => {
    const s = JSON.parse(JSON.stringify(buildSarif(empty))) as typeof sarif;
    expect(s.runs[0]?.results).toEqual([]);
    expect(s.runs[0]?.tool.driver.rules).toHaveLength(19);
  });

  it('records an incomplete run as unsuccessful with a notification', () => {
    const s = buildSarif({ ...demo, incomplete: { reason: 'rate-limit', message: 'quota used up' } });
    const inv = s.runs[0]?.invocations[0] as {
      executionSuccessful: boolean;
      toolExecutionNotifications?: unknown[];
    };
    expect(inv.executionSuccessful).toBe(false);
    expect(inv.toolExecutionNotifications).toHaveLength(1);
  });
});

describe('Markdown', () => {
  const md = formatMarkdown(demo);

  it('leads with the score and a severity table', () => {
    expect(md.split('\n')[0]).toBe('# Repo Guard report: cedarline-health');
    expect(md).toContain('**Score 74 (grade C)** across 14 repositories.');
    expect(md).toContain('| 2 | 25 | 20 | 13 | 161 | 0 | 0 |');
  });

  it('lists repositories worst first, with links', () => {
    const rows = md
      .split('\n')
      .filter((l) => l.startsWith('| ['))
      .map((l) => /\[([^\]]+)\]/.exec(l)?.[1]);
    expect(rows[0]).toBe('kiosk-checkin');
    expect(rows).toHaveLength(14);
    expect(md).toContain('[patient-portal-web](https://github.com/cedarline-health/patient-portal-web)');
  });

  it('groups findings by severity and links workflow evidence to the line', () => {
    expect(md).toContain('### Critical (2)');
    expect(md).toContain(
      '[`.github/workflows/preview.yml:13`](https://github.com/cedarline-health/patient-portal-web/blob/main/.github/workflows/preview.yml#L13)',
    );
    expect(md.indexOf('### Critical')).toBeLessThan(md.indexOf('### High'));
  });

  it('includes fix steps only for checks that failed somewhere', () => {
    expect(md).toContain('<details><summary>RG010 No risky pull_request_target workflows</summary>');
    // In the demo every check fails somewhere except RG014 (all public repositories inherit SECURITY.md).
    expect((md.match(/<details>/g) ?? []).length).toBe(18);
    expect(md).not.toContain('<summary>RG014');
  });

  it('explains what needs a token on an unauthenticated run', () => {
    const anon: AuditReport = {
      ...demo,
      authenticated: false,
      summary: { ...demo.summary, counts: { ...demo.summary.counts, 'needs-token': 1 } },
      repos: [
        {
          ...demo.repos[0]!,
          results: [{ checkId: 'RG004', status: 'needs-token', severity: 'high', summary: '' }],
        },
      ],
    };
    expect(formatMarkdown(anon)).toContain('- RG004 Secret scanning is on (1)');
  });

  it('escapes table-breaking characters', () => {
    expect(mdCell('a|b\nc<d')).toBe('a\\|b c&lt;d');
  });

  it('handles an owner with no repositories', () => {
    expect(formatMarkdown(empty)).toContain('No repositories were audited.');
  });
});

describe('table', () => {
  it('prints a header, one row per repository and the findings, without colour codes by default', () => {
    const t = formatTable(demo);
    expect(t).toContain('Repo Guard 1.0.0  cedarline-health (Organization), token (mkoroma-cedarline)');
    expect(t).toContain('FINDINGS (60)');
    expect(t).not.toContain('\u001b[');
    const critical = t.split('\n').filter((l) => l.startsWith('CRITICAL'));
    expect(critical).toHaveLength(2);
  });
  it('adds ANSI colour only when asked', () => {
    expect(formatTable(demo, { color: true })).toContain('\u001b[');
  });
  it('caps findings and says how many more', () => {
    expect(formatTable(demo, { maxFindings: 5 })).toContain('... and 55 more.');
  });
});
