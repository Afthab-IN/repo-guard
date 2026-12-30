/**
 * SARIF 2.1.0 output for GitHub code scanning (github/codeql-action/upload-sarif) and any other
 * SARIF viewer. Every check is a rule; every failing result is a SARIF result.
 *
 * Locations: workflow findings point at the workflow file and line. File-presence findings point at
 * the file that should exist. Settings findings have no file, so they point at the absolute URL of
 * the repository settings page that fixes them, and carry the repository as a logical location.
 */
import { CHECKS } from '../catalog';
import { failingFindings } from '../findings';
import type { AuditReport, CheckDefinition, Severity } from '../types';

export const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json';

export type SarifLevel = 'error' | 'warning' | 'note';

export const LEVEL: Record<Severity, SarifLevel> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
};

/** GitHub maps security-severity >= 9.0 to critical, 7.0 to 8.9 high, 4.0 to 6.9 medium, below 4 low. */
export const SECURITY_SEVERITY: Record<Severity, string> = {
  critical: '9.5',
  high: '7.5',
  medium: '5.0',
  low: '2.0',
};

const SETTINGS_PAGE: Record<string, string> = {
  RG001: 'settings/rules',
  RG002: 'settings/rules',
  RG003: 'settings/rules',
  RG004: 'settings/security_analysis',
  RG005: 'settings/security_analysis',
  RG006: 'settings/security_analysis',
  RG007: 'settings/security_analysis',
  RG008: 'security/dependabot',
  RG009: 'settings/actions',
  RG016: 'settings',
  RG017: 'settings/access',
  RG018: 'settings',
  RG019: 'settings',
};

const EXPECTED_FILE: Record<string, string> = {
  RG013: 'LICENSE',
  RG014: 'SECURITY.md',
  RG015: '.github/CODEOWNERS',
};

/** FNV-1a 32-bit, hex. Stable fingerprints so code scanning can match a finding across runs. */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function rule(c: CheckDefinition) {
  const fixMd = c.fix.map((f, i) => `${i + 1}. ${f}`).join('\n');
  return {
    id: c.id,
    name: c.slug
      .split('-')
      .map((w) => (w[0] ?? '').toUpperCase() + w.slice(1))
      .join(''),
    shortDescription: { text: c.title },
    fullDescription: { text: c.rationale },
    help: {
      text: `${c.rationale}\n\nHow to fix:\n${c.fix.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n\n${c.docs}`,
      markdown: `${c.rationale}\n\n**How to fix**\n\n${fixMd}\n\n[GitHub documentation](${c.docs})`,
    },
    helpUri: c.docs,
    defaultConfiguration: { level: LEVEL[c.severity] },
    properties: {
      tags: ['security', 'repo-guard', c.scope, ...c.frameworks.map((f) => `${f.framework} ${f.control}`)],
      precision: 'very-high',
      problem: {
        severity: c.severity === 'low' ? 'recommendation' : c.severity === 'medium' ? 'warning' : 'error',
      },
      'security-severity': SECURITY_SEVERITY[c.severity],
    },
  };
}

export function buildSarif(report: AuditReport) {
  const ruleIndex = new Map(CHECKS.map((c, i) => [c.id, i]));
  const results = [];
  for (const f of failingFindings(report)) {
    const evidence = f.result.evidence?.filter((e) => e.path) ?? [];
    const repoLogical = { fullyQualifiedName: f.repo.fullName, kind: 'module' };
    const targets =
      evidence.length > 0
        ? evidence.map((e) => ({ uri: e.path as string, line: e.line ?? 1, absolute: false }))
        : EXPECTED_FILE[f.check.id]
          ? [{ uri: EXPECTED_FILE[f.check.id] as string, line: 0, absolute: false }]
          : [{ uri: `${f.repo.url}/${SETTINGS_PAGE[f.check.id] ?? 'settings'}`, line: 0, absolute: true }];
    for (const t of targets) {
      const physicalLocation: Record<string, unknown> = {
        artifactLocation: t.absolute ? { uri: t.uri } : { uri: t.uri, uriBaseId: '%SRCROOT%' },
      };
      if (t.line > 0) physicalLocation.region = { startLine: t.line };
      results.push({
        ruleId: f.check.id,
        ruleIndex: ruleIndex.get(f.check.id) ?? 0,
        level: LEVEL[f.result.severity],
        message: { text: `${f.repo.fullName}: ${f.result.summary.replace(/`/g, "'")}` },
        locations: [{ physicalLocation, logicalLocations: [repoLogical] }],
        partialFingerprints: {
          'repoGuard/v1': fingerprint(`${f.repo.fullName}|${f.check.id}|${t.uri}|${t.line}`),
        },
        properties: {
          repository: f.repo.fullName,
          severity: f.result.severity,
          'security-severity': SECURITY_SEVERITY[f.result.severity],
        },
      });
    }
  }
  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0' as const,
    runs: [
      {
        tool: {
          driver: {
            name: 'Repo Guard',
            version: report.tool.version,
            semanticVersion: report.tool.version,
            informationUri: 'https://github.com/Afthab-IN/repo-guard',
            rules: CHECKS.map(rule),
          },
        },
        automationDetails: { id: `repo-guard/${report.owner.login}/` },
        invocations: [
          {
            executionSuccessful: report.incomplete === null,
            endTimeUtc: report.generatedAt,
            ...(report.incomplete
              ? {
                  toolExecutionNotifications: [
                    { level: 'warning', message: { text: report.incomplete.message } },
                  ],
                }
              : {}),
          },
        ],
        originalUriBaseIds: { '%SRCROOT%': { description: { text: 'Root of each audited repository' } } },
        columnKind: 'utf16CodeUnits',
        results,
      },
    ],
  };
}

export function formatSarif(report: AuditReport): string {
  return JSON.stringify(buildSarif(report), null, 2) + '\n';
}
