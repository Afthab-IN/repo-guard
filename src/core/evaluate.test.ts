import { describe, expect, it } from 'vitest';
import { CHECKS } from './catalog';
import { evaluateCheck, evaluateRepo } from './evaluate';
import { absent, needsToken, noAccess, ok, probeError, type RepoFacts } from './facts';
import { analyzeWorkflow } from './workflows';

const SHA = 'b4ffde65f46336ab88eb53be808477a3936bae11';
const GOOD_WORKFLOW = `on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: tj-actions/changed-files@${SHA}
`;

/** A well-run private org repository, audited with an admin token. Tests override one fact at a time. */
function facts(over: Partial<RepoFacts> = {}, repoOver: Partial<RepoFacts['repo']> = {}): RepoFacts {
  return {
    repo: {
      name: 'svc',
      fullName: 'acme/svc',
      url: 'https://github.com/acme/svc',
      visibility: 'private',
      defaultBranch: 'main',
      archived: false,
      fork: false,
      pushedAt: '2026-12-01T00:00:00Z',
      language: 'Go',
      description: null,
      hasWiki: false,
      allowForking: false,
      license: null,
      permissions: { admin: true, push: true },
      securityAndAnalysis: null,
      ...repoOver,
    },
    ownerLogin: 'acme',
    ownerType: 'Organization',
    authenticated: true,
    now: new Date('2026-12-28T00:00:00Z'),
    empty: false,
    branch: ok({ protected: true }),
    rules: ok([]),
    protection: ok({
      requiredReviews: 1,
      requireCodeOwnerReviews: false,
      allowForcePushes: false,
      allowDeletions: false,
      enforceAdmins: true,
    }),
    security: ok({
      secretScanning: 'enabled',
      pushProtection: 'enabled',
      dependabotSecurityUpdates: 'enabled',
    }),
    vulnerabilityAlerts: ok(true),
    dependabotAlerts: ok({ critical: 0, high: 0, medium: 0, low: 0 }),
    actionsPermissions: ok({ defaultWorkflowPermissions: 'read', canApprovePullRequestReviews: false }),
    files: ok({
      paths: ['.github/CODEOWNERS', 'LICENSE', 'SECURITY.md', '.github/workflows/ci.yml'],
      truncated: false,
    }),
    workflows: ok([analyzeWorkflow('.github/workflows/ci.yml', GOOD_WORKFLOW, 'acme')]),
    outsideAdmins: ok([]),
    wikiHasPages: null,
    inheritedSecurityPolicy: null,
    ...over,
  };
}

const status = (id: string, f: RepoFacts) => evaluateCheck(id, f).status;

describe('baseline', () => {
  it('a well-run repository passes every applicable check', () => {
    const results = evaluateRepo(facts());
    expect(results).toHaveLength(CHECKS.length);
    for (const r of results)
      expect([r.checkId, r.status]).toEqual([r.checkId, expect.stringMatching(/^(pass|n\/a)$/)]);
  });

  it('archived repositories are n/a except staleness, which passes', () => {
    const results = evaluateRepo(facts({}, { archived: true }));
    expect(results.filter((r) => r.status !== 'n/a').map((r) => [r.checkId, r.status])).toEqual([
      ['RG016', 'pass'],
    ]);
  });

  it('empty repositories skip branch and file checks but keep settings checks', () => {
    const f = facts({ empty: true, branch: absent(), files: absent(), workflows: absent() });
    expect(status('RG001', f)).toBe('n/a');
    expect(status('RG015', f)).toBe('n/a');
    expect(status('RG004', f)).toBe('pass');
  });
});

describe('RG001 default branch protection', () => {
  it('passes with classic protection or with a ruleset', () => {
    expect(status('RG001', facts())).toBe('pass');
    expect(
      status('RG001', facts({ branch: ok({ protected: false }), rules: ok([{ type: 'deletion' }]) })),
    ).toBe('pass');
  });
  it('fails with neither', () => {
    const r = evaluateCheck('RG001', facts({ branch: ok({ protected: false }), protection: absent() }));
    expect(r.status).toBe('fail');
    expect(r.severity).toBe('high');
  });
  it('reports an unreadable branch instead of guessing', () => {
    expect(status('RG001', facts({ branch: probeError('HTTP 500') }))).toBe('error');
    expect(status('RG001', facts({ branch: noAccess('HTTP 404') }))).toBe('no-access');
  });
});

describe('RG002 required reviews', () => {
  it('passes from a ruleset without needing a token', () => {
    const f = facts({
      authenticated: false,
      protection: needsToken,
      rules: ok([{ type: 'pull_request', parameters: { required_approving_review_count: 2 } }]),
    });
    expect(evaluateCheck('RG002', f).summary).toContain('2 approving reviews');
  });
  it('fails when protection exists without reviews, or with 0 approvals', () => {
    const base = {
      requireCodeOwnerReviews: false,
      allowForcePushes: false,
      allowDeletions: false,
      enforceAdmins: false,
    };
    expect(status('RG002', facts({ protection: ok({ ...base, requiredReviews: null }) }))).toBe('fail');
    expect(
      evaluateCheck('RG002', facts({ protection: ok({ ...base, requiredReviews: 0 }) })).summary,
    ).toMatch(/0 approvals/);
    expect(status('RG002', facts({ branch: ok({ protected: false }), protection: absent() }))).toBe('fail');
  });
  it('needs a token when classic protection is on but unreadable', () => {
    expect(status('RG002', facts({ authenticated: false, protection: needsToken }))).toBe('needs-token');
    expect(status('RG002', facts({ protection: noAccess('Needs admin on the repository.') }))).toBe(
      'no-access',
    );
  });
});

describe('RG003 force push and deletion', () => {
  it('passes with ruleset rules for both', () => {
    const f = facts({
      protection: absent(),
      branch: ok({ protected: false }),
      rules: ok([{ type: 'deletion' }, { type: 'non_fast_forward' }]),
    });
    expect(status('RG003', f)).toBe('pass');
  });
  it('fails and names what is allowed', () => {
    const p = {
      requiredReviews: 1,
      requireCodeOwnerReviews: false,
      allowForcePushes: true,
      allowDeletions: false,
      enforceAdmins: false,
    };
    expect(evaluateCheck('RG003', facts({ protection: ok(p) })).summary).toBe(
      'The default branch allows force pushes.',
    );
    const none = evaluateCheck('RG003', facts({ branch: ok({ protected: false }), protection: absent() }));
    expect(none.summary).toBe('The default branch allows force pushes and branch deletion.');
  });
  it('needs a token when only classic protection could answer', () => {
    expect(status('RG003', facts({ authenticated: false, protection: needsToken }))).toBe('needs-token');
  });
});

describe('RG004, RG005, RG007 code security settings', () => {
  it('pass when enabled, fail when disabled or unavailable', () => {
    const sec = (secretScanning: 'enabled' | 'disabled' | null) =>
      facts({
        security: ok({ secretScanning, pushProtection: 'disabled', dependabotSecurityUpdates: null }),
      });
    expect(status('RG004', sec('enabled'))).toBe('pass');
    expect(status('RG004', sec('disabled'))).toBe('fail');
    expect(evaluateCheck('RG004', sec(null)).details?.[0]).toMatch(
      /Private repositories need GitHub Secret Protection/,
    );
    expect(status('RG005', sec('enabled'))).toBe('fail');
    expect(status('RG007', sec('enabled'))).toBe('fail');
  });
  it('need a token without one, and admin with one', () => {
    for (const id of ['RG004', 'RG005', 'RG007']) {
      expect(status(id, facts({ security: needsToken }))).toBe('needs-token');
      expect(status(id, facts({ security: noAccess('Needs admin on the repository.') }))).toBe('no-access');
    }
  });
});

describe('RG006 Dependabot alerts', () => {
  it('pass, fail, needs-token', () => {
    expect(status('RG006', facts())).toBe('pass');
    expect(status('RG006', facts({ vulnerabilityAlerts: ok(false) }))).toBe('fail');
    expect(status('RG006', facts({ vulnerabilityAlerts: needsToken }))).toBe('needs-token');
  });
});

describe('RG008 open Dependabot alerts', () => {
  it('escalates to critical when a critical alert is open', () => {
    const r = evaluateCheck(
      'RG008',
      facts({ dependabotAlerts: ok({ critical: 1, high: 2, medium: 0, low: 0 }) }),
    );
    expect(r).toMatchObject({
      status: 'fail',
      severity: 'critical',
      summary: '3 open critical or high Dependabot alerts.',
    });
  });
  it('fails high for high alerts only, passes with only medium and low', () => {
    expect(
      evaluateCheck('RG008', facts({ dependabotAlerts: ok({ critical: 0, high: 1, medium: 0, low: 0 }) }))
        .severity,
    ).toBe('high');
    const low = evaluateCheck(
      'RG008',
      facts({ dependabotAlerts: ok({ critical: 0, high: 0, medium: 2, low: 1 }) }),
    );
    expect(low.status).toBe('pass');
    expect(low.summary).toContain('3 lower open');
  });
  it('is n/a when alerts are off, and needs a token otherwise', () => {
    expect(status('RG008', facts({ dependabotAlerts: absent('disabled') }))).toBe('n/a');
    expect(status('RG008', facts({ dependabotAlerts: needsToken }))).toBe('needs-token');
  });
});

describe('RG009 Actions token', () => {
  it('fails on write (high) and on PR approval (medium)', () => {
    const write = evaluateCheck(
      'RG009',
      facts({
        actionsPermissions: ok({ defaultWorkflowPermissions: 'write', canApprovePullRequestReviews: false }),
      }),
    );
    expect(write).toMatchObject({ status: 'fail', severity: 'high' });
    const approve = evaluateCheck(
      'RG009',
      facts({
        actionsPermissions: ok({ defaultWorkflowPermissions: 'read', canApprovePullRequestReviews: true }),
      }),
    );
    expect(approve).toMatchObject({ status: 'fail', severity: 'medium' });
  });
  it('passes on read, needs a token otherwise', () => {
    expect(status('RG009', facts())).toBe('pass');
    expect(status('RG009', facts({ actionsPermissions: needsToken }))).toBe('needs-token');
  });
});

const wf = (yml: string, path = '.github/workflows/x.yml') => ok([analyzeWorkflow(path, yml, 'acme')]);

describe('RG010 pull_request_target', () => {
  it('is critical when the PR head is checked out, with file and line evidence', () => {
    const r = evaluateCheck(
      'RG010',
      facts({
        workflows: wf(`on: pull_request_target
jobs:
  a:
    runs-on: x
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.ref }}
`),
      }),
    );
    expect(r.status).toBe('fail');
    expect(r.severity).toBe('critical');
    expect(r.evidence).toEqual([
      { path: '.github/workflows/x.yml', line: 8, snippet: 'checks out the pull request head' },
    ]);
  });
  it('is a medium review item without a head checkout', () => {
    const r = evaluateCheck(
      'RG010',
      facts({ workflows: wf('on: pull_request_target\npermissions: {}\njobs: {}\n') }),
    );
    expect(r).toMatchObject({ status: 'fail', severity: 'medium' });
  });
  it('passes without the trigger, and is n/a with no workflows', () => {
    expect(status('RG010', facts())).toBe('pass');
    expect(status('RG010', facts({ workflows: absent('No workflows') }))).toBe('n/a');
  });
  it('works without a token (public workflow files)', () => {
    expect(status('RG010', facts({ authenticated: false }))).toBe('pass');
  });
  it('errors when no workflow could be parsed', () => {
    expect(status('RG010', facts({ workflows: wf('on: [push\n') }))).toBe('error');
  });
});

describe('RG011 unpinned actions', () => {
  it('fails on a third-party tag and lists it', () => {
    const r = evaluateCheck(
      'RG011',
      facts({
        workflows: wf(
          'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: tj-actions/changed-files@v44\n',
        ),
      }),
    );
    expect(r.status).toBe('fail');
    expect(r.evidence).toEqual([
      { path: '.github/workflows/x.yml', line: 6, snippet: 'tj-actions/changed-files@v44' },
    ]);
  });
  it('passes when only first-party actions use tags, and says so', () => {
    const r = evaluateCheck('RG011', facts());
    expect(r.status).toBe('pass');
    expect(r.details?.[0]).toMatch(/1 first-party action reference/);
  });
});

describe('RG012 workflow permissions', () => {
  it('fails on missing permissions and on write-all', () => {
    expect(status('RG012', facts({ workflows: wf('on: push\njobs:\n  a:\n    runs-on: x\n') }))).toBe('fail');
    const r = evaluateCheck(
      'RG012',
      facts({ workflows: wf('on: push\npermissions: write-all\njobs: {}\n') }),
    );
    expect(r.details?.[0]).toContain('write-all');
  });
  it('passes with a top-level block', () => {
    expect(status('RG012', facts())).toBe('pass');
  });
});

describe('RG013 LICENSE', () => {
  const pub = (license: string | null, paths: string[]) =>
    facts({ files: ok({ paths, truncated: false }) }, { visibility: 'public', license });
  it('passes on a detected licence or a licence file GitHub did not recognise', () => {
    expect(status('RG013', pub('MIT', []))).toBe('pass');
    expect(status('RG013', pub('NOASSERTION', ['LICENSE.txt']))).toBe('pass');
    expect(status('RG013', pub(null, ['COPYING']))).toBe('pass');
  });
  it('fails without one, and is n/a on private repositories', () => {
    expect(status('RG013', pub(null, ['README.md', 'docs/LICENSE-notes.md']))).toBe('fail');
    expect(status('RG013', facts())).toBe('n/a');
  });
});

describe('RG014 SECURITY.md', () => {
  const pub = (paths: string[], inherited: string | null = null) =>
    facts(
      { files: ok({ paths, truncated: false }), inheritedSecurityPolicy: inherited },
      { visibility: 'public' },
    );
  it('accepts root, .github/ and docs/ locations, case-insensitively', () => {
    expect(status('RG014', pub(['SECURITY.md']))).toBe('pass');
    expect(status('RG014', pub(['.github/security.md']))).toBe('pass');
    expect(status('RG014', pub(['docs/SECURITY.md']))).toBe('pass');
  });
  it('passes when inherited from the org .github repository', () => {
    expect(evaluateCheck('RG014', pub([], 'acme/.github/SECURITY.md')).summary).toContain('Inherits');
  });
  it('fails without one; a nested file does not count', () => {
    expect(status('RG014', pub(['src/SECURITY.md']))).toBe('fail');
  });
});

describe('RG015 CODEOWNERS', () => {
  it('finds it in the three supported places only', () => {
    const at = (p: string) => facts({ files: ok({ paths: [p], truncated: false }) });
    expect(status('RG015', at('CODEOWNERS'))).toBe('pass');
    expect(status('RG015', at('docs/CODEOWNERS'))).toBe('pass');
    expect(status('RG015', at('src/CODEOWNERS'))).toBe('fail');
    expect(status('RG015', facts({ files: noAccess('HTTP 404') }))).toBe('no-access');
  });
});

describe('RG016 stale repository', () => {
  it('fails after 12 months without a push', () => {
    const r = evaluateCheck('RG016', facts({}, { pushedAt: '2025-08-11T12:00:00Z' }));
    expect(r.status).toBe('fail');
    expect(r.summary).toBe('No push in 16 months, and not archived.');
  });
  it('passes at 364 days', () => {
    expect(status('RG016', facts({}, { pushedAt: '2025-12-29T00:00:00Z' }))).toBe('pass');
  });
});

describe('RG017 outside collaborator admin', () => {
  it('fails and names them', () => {
    const r = evaluateCheck('RG017', facts({ outsideAdmins: ok(['contractor-1']) }));
    expect(r.summary).toBe('1 outside collaborator has admin: contractor-1.');
  });
  it('is n/a for personal accounts, needs-token without one', () => {
    expect(status('RG017', facts({ ownerType: 'User' }))).toBe('n/a');
    expect(status('RG017', facts({ outsideAdmins: needsToken }))).toBe('needs-token');
    expect(status('RG017', facts({ outsideAdmins: noAccess('HTTP 403') }))).toBe('no-access');
  });
});

describe('RG018 private forking', () => {
  it('fails when a private org repository allows forking', () => {
    expect(status('RG018', facts({}, { allowForking: true }))).toBe('fail');
    expect(status('RG018', facts())).toBe('pass');
  });
  it('is n/a for public repositories and personal accounts, needs-token without one', () => {
    expect(status('RG018', facts({}, { visibility: 'public' }))).toBe('n/a');
    expect(status('RG018', facts({ ownerType: 'User' }))).toBe('n/a');
    expect(status('RG018', facts({ authenticated: false }))).toBe('needs-token');
    expect(status('RG018', facts({}, { allowForking: null }))).toBe('no-access');
  });
});

describe('RG019 unused wiki', () => {
  it('passes when off or in use, fails when empty', () => {
    expect(status('RG019', facts())).toBe('pass');
    expect(status('RG019', facts({ wikiHasPages: true }, { hasWiki: true }))).toBe('pass');
    expect(evaluateCheck('RG019', facts({ wikiHasPages: false }, { hasWiki: true })).summary).toBe(
      'Wiki is on but has no pages.',
    );
  });
  it('fails with a caveat when usage cannot be probed (browser)', () => {
    const r = evaluateCheck('RG019', facts({ wikiHasPages: null }, { hasWiki: true }));
    expect(r.status).toBe('fail');
    expect(r.details?.[0]).toMatch(/CLI checks this/);
  });
});

describe('catalogue', () => {
  it('has 19 unique ids with rationale, fix steps, docs and a framework mapping', () => {
    expect(CHECKS).toHaveLength(19);
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(19);
    expect(new Set(CHECKS.map((c) => c.slug)).size).toBe(19);
    for (const c of CHECKS) {
      expect(c.id).toMatch(/^RG\d{3}$/);
      expect(c.rationale.length).toBeGreaterThan(40);
      expect(c.fix.length).toBeGreaterThan(0);
      expect(c.docs).toMatch(/^https:\/\/docs\.github\.com\//);
      expect(c.frameworks.length).toBeGreaterThan(0);
    }
  });
  it('contains no em dashes or double hyphens in user-facing copy', () => {
    const text = JSON.stringify(CHECKS);
    expect(text).not.toMatch(/\u2014|\u2013| -- /);
  });
});
