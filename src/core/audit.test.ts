import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { auditFixture, FIXTURE_TOKEN, type CedarlineFixture } from '../testing/cedarline';
import { createFixtureFetch, makeResponse } from '../testing/fixture-fetch';
import { BadTokenError, OwnerNotFoundError, runAudit, type AuditProgress } from './audit';
import type { FetchLike } from './github';
import type { AuditReport } from './types';

const fixture = JSON.parse(readFileSync('fixtures/cedarline-health.json', 'utf8')) as CedarlineFixture;
const demo = JSON.parse(readFileSync('src/web/demo/cedarline-health.json', 'utf8')) as AuditReport;

const statusOf = (report: AuditReport, repo: string, id: string) =>
  report.repos.find((r) => r.name === repo)?.results.find((x) => x.checkId === id);

describe('audit against recorded cedarline-health responses (token)', async () => {
  const { report, fetch } = await auditFixture(fixture);

  it('asks only for endpoints that were recorded', () => {
    expect(fetch.misses).toEqual([]);
  });

  it('audits 14 repositories and skips the fork and the archived one', () => {
    expect(report.repos).toHaveLength(14);
    expect(report.skipped).toEqual([
      { name: 'hl7-parser', reason: 'fork' },
      { name: 'legacy-fax-gateway', reason: 'archived' },
    ]);
    expect(report.owner).toMatchObject({ login: 'cedarline-health', type: 'Organization' });
    expect(report.viewer).toBe('mkoroma-cedarline');
    expect(report.org).toEqual({
      membersCanForkPrivateRepos: true,
      twoFactorRequired: true,
      defaultRepoPermission: 'read',
    });
    expect(report.incomplete).toBeNull();
  });

  it('finds the critical pull_request_target workflow with its file and line', () => {
    const r = statusOf(report, 'patient-portal-web', 'RG010');
    expect(r).toMatchObject({ status: 'fail', severity: 'critical' });
    expect(r?.evidence).toEqual([
      { path: '.github/workflows/preview.yml', line: 13, snippet: 'checks out the pull request head' },
    ]);
  });

  it('follows cursor pagination of Dependabot alerts (6 alerts over 2 pages)', () => {
    expect(fetch.calls.some((c) => c.includes('dependabot/alerts?state=open&per_page=100&after='))).toBe(
      true,
    );
    expect(statusOf(report, 'patient-portal-web', 'RG008')?.details).toEqual([
      'Open alerts: 2 critical, 3 high, 1 medium, 0 low.',
    ]);
  });

  it('reads every kind of setting with an admin token', () => {
    expect(statusOf(report, 'infra-terraform', 'RG017')?.summary).toBe(
      '1 outside collaborator has admin: rk-northgate-ops.',
    );
    expect(statusOf(report, 'claims-export', 'RG009')?.details).toEqual([
      'Workflows may approve pull requests, which lets a workflow satisfy a required review.',
    ]);
    expect(statusOf(report, 'claims-export', 'RG008')?.status).toBe('n/a');
    expect(statusOf(report, 'mdm-scripts', 'RG019')?.summary).toBe('Wiki is on but has no pages.');
    expect(statusOf(report, 'fhir-sample-data', 'RG019')?.status).toBe('pass');
    expect(statusOf(report, 'cedarline-design-system', 'RG014')?.summary).toContain(
      'cedarline-health/.github/SECURITY.md',
    );
    expect(statusOf(report, 'it-onboarding-docs', 'RG001')?.status).toBe('n/a');
    expect(report.summary.counts['needs-token']).toBe(0);
    expect(report.summary.coverage).toBe(1);
  });

  it('ranks repositories as an auditor would expect', () => {
    const grade = (n: string) => report.repos.find((r) => r.name === n)?.grade;
    expect(grade('scheduling-api')).toBe('A');
    expect(grade('patient-portal-web')).toBe('F');
    expect(report.repos.find((r) => r.name === 'patient-portal-web')?.score).toBeLessThanOrEqual(59);
  });

  it('matches the bundled demo report exactly (the demo is real engine output)', () => {
    expect(report).toEqual(demo);
  });

  it('never writes the token into the report', () => {
    expect(JSON.stringify(report)).not.toContain(FIXTURE_TOKEN);
    expect(fetch.authHeaders.every((h) => h === `Bearer ${FIXTURE_TOKEN}`)).toBe(true);
  });
});

describe('audit without a token', async () => {
  const { report, fetch } = await auditFixture(fixture, { token: false });

  it('sees only public repositories and never calls authenticated endpoints', () => {
    expect(report.repos.map((r) => r.name)).toEqual([
      '.github',
      'brand-assets',
      'cedarline-design-system',
      'fhir-sample-data',
      'status-page',
    ]);
    expect(fetch.sawAuth()).toBe(false);
    expect(
      fetch.calls.filter((c) =>
        /vulnerability-alerts|dependabot|collaborators|actions\/permissions|\/protection$|^GET \/user$/.test(
          c,
        ),
      ),
    ).toEqual([]);
    expect(fetch.misses).toEqual([]);
  });

  it('marks settings checks as needs-token rather than failing them', () => {
    for (const id of ['RG004', 'RG005', 'RG006', 'RG007', 'RG008', 'RG009', 'RG017']) {
      expect(statusOf(report, 'status-page', id)?.status).toBe('needs-token');
    }
    expect(statusOf(report, 'status-page', 'RG001')?.status).toBe('fail');
    expect(statusOf(report, 'cedarline-design-system', 'RG011')?.status).toBe('fail');
    expect(report.summary.counts['needs-token']).toBe(35);
    expect(report.authenticated).toBe(false);
    expect(report.rateLimit?.limit).toBe(60);
  });

  it('stays well inside the 60 requests an hour budget', () => {
    expect(report.requests).toBeLessThan(30);
  });
});

describe('audit options and failures', () => {
  it('filters by repository name and limit', async () => {
    const { report } = await auditFixture(fixture, { extra: { repos: ['Scheduling-API', 'mdm-scripts'] } });
    expect(report.repos.map((r) => r.name)).toEqual(['mdm-scripts', 'scheduling-api']);
    const limited = await auditFixture(fixture, { extra: { limit: 3 } });
    expect(limited.report.repos).toHaveLength(3);
    expect(limited.report.skipped.filter((s) => s.reason === 'limit')).toHaveLength(11);
  });

  it('includes archived repositories when asked, without extra API calls for them', async () => {
    const { report, fetch } = await auditFixture(fixture, { extra: { includeArchived: true } });
    const archived = report.repos.find((r) => r.name === 'legacy-fax-gateway');
    expect(archived?.results.filter((r) => r.status !== 'n/a').map((r) => r.checkId)).toEqual(['RG016']);
    expect(fetch.calls.some((c) => c.includes('legacy-fax-gateway'))).toBe(false);
  });

  it('throws OwnerNotFoundError for an unknown owner', async () => {
    await expect(
      runAudit({ owner: 'no-such-org-here', fetch: createFixtureFetch(fixture) }),
    ).rejects.toBeInstanceOf(OwnerNotFoundError);
  });

  it('rejects names that cannot be GitHub owners before any request', async () => {
    const fetch = createFixtureFetch(fixture);
    await expect(runAudit({ owner: '../etc', fetch })).rejects.toThrow(/not a valid/);
    expect(fetch.calls).toEqual([]);
  });

  it('throws BadTokenError when GitHub rejects the token', async () => {
    const fetch = createFixtureFetch({
      description: 'bad token',
      routes: { ...fixture.routes, 'GET /user': { status: 401, body: { message: 'Bad credentials' } } },
    });
    await expect(runAudit({ owner: 'cedarline-health', fetch, token: 'expired' })).rejects.toBeInstanceOf(
      BadTokenError,
    );
  });

  it('returns a partial report marked incomplete when the rate limit runs out', async () => {
    const inner = createFixtureFetch(fixture);
    let n = 0;
    const fetch: FetchLike = async (url, init) => {
      n += 1;
      if (n > 12) {
        return makeResponse({
          status: 403,
          body: { message: 'API rate limit exceeded for 203.0.113.7.' },
          headers: {
            'x-ratelimit-limit': '60',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1798468860',
          },
        });
      }
      return inner(url, init);
    };
    const report = await runAudit({
      owner: 'cedarline-health',
      fetch,
      now: new Date('2026-12-28T14:00:00Z'),
      concurrency: 1,
      sleep: async () => undefined,
    });
    expect(report.incomplete?.reason).toBe('rate-limit');
    expect(report.incomplete?.message).toContain('2026-12-28T14:41:00.000Z');
    expect(report.repos.length).toBeGreaterThan(0);
    expect(report.repos.length).toBeLessThan(5);
    expect(report.skipped.some((s) => s.reason === 'not-reached')).toBe(true);
  });

  it('stops cleanly when cancelled', async () => {
    const signal = { aborted: false };
    const fetch = createFixtureFetch(fixture);
    const report = await runAudit({
      owner: 'cedarline-health',
      fetch,
      token: FIXTURE_TOKEN,
      signal,
      concurrency: 1,
      onProgress: (p) => {
        if (p.done === 2) signal.aborted = true;
      },
    });
    expect(report.incomplete?.reason).toBe('aborted');
    expect(report.repos).toHaveLength(2);
  });

  it('reports progress through every phase with quota', async () => {
    const seen: AuditProgress[] = [];
    await auditFixture(fixture, { extra: { onProgress: (p) => seen.push(p) } });
    expect([...new Set(seen.map((p) => p.phase))]).toEqual(['owner', 'listing', 'repos', 'done']);
    const last = seen.at(-1);
    expect(last?.done).toBe(14);
    expect(last?.rateLimit?.remaining).toBeLessThan(5000);
  });
});
