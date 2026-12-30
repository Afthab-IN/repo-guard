/**
 * Writes fixtures/cedarline-health.json: GitHub REST API responses for the fictional organisation
 * Cedarline Health, in the exact shapes GitHub returns. The unit tests and the bundled demo report
 * both run the real audit engine against these responses.
 *
 * Run with: pnpm fixtures
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import type { FixtureRoute, FixtureSet } from '../src/testing/fixture-fetch';

const ORG = 'cedarline-health';
const VIEWER = 'mkoroma-cedarline';
const routes: Record<string, FixtureRoute> = {};
const add = (path: string, r: FixtureRoute) => {
  routes[`GET ${path}`] = r;
};

/** Deterministic 40-character hex string standing in for a commit SHA in fixture workflows. */
function sha(seed: string): string {
  let out = '';
  let h = 2166136261;
  while (out.length < 40) {
    for (const ch of seed + out.length) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, 40);
}

/** Advisory ids in GitHub's GHSA format, invented for the fixtures: these are not real advisories. */
function fakeGhsa(seed: string): string {
  const alphabet = '23456789cfghjmpqrvwx';
  const hex = sha(seed);
  const chars = [...hex].map((c) => alphabet[parseInt(c, 16) % alphabet.length]).join('');
  return `GHSA-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

interface RepoSpec {
  name: string;
  visibility: 'public' | 'private';
  language: string | null;
  description: string;
  pushedAt: string;
  createdAt: string;
  license?: string | null;
  hasWiki?: boolean;
  wikiPages?: boolean;
  allowForking?: boolean;
  archived?: boolean;
  fork?: boolean;
  size?: number;
  security?: { secret: string | null; push: string | null; updates: string | null };
  /** branch.protected (classic protection) */
  classic?: {
    reviews: number | null;
    codeOwners?: boolean;
    forcePush?: boolean;
    deletions?: boolean;
  };
  rules?: { type: string; parameters?: Record<string, unknown> }[];
  vulnAlerts?: boolean;
  alerts?: 'disabled' | { severity: string; pkg: string; ecosystem: string }[];
  actions?: { perm: 'read' | 'write'; approve: boolean };
  outsideCollaborators?: { login: string; role: string }[];
  files?: Record<string, string>;
  empty?: boolean;
}

const RULESET_FULL = [
  { type: 'deletion' },
  { type: 'non_fast_forward' },
  {
    type: 'pull_request',
    parameters: {
      required_approving_review_count: 2,
      dismiss_stale_reviews_on_push: true,
      require_code_owner_review: true,
      require_last_push_approval: true,
      required_review_thread_resolution: true,
    },
  },
  {
    type: 'required_status_checks',
    parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'ci' }] },
  },
];

const CHECKOUT = `actions/checkout@${sha('checkout-v4.2.2')} # v4.2.2`;
const SETUP_NODE = `actions/setup-node@${sha('setup-node-v4.4.0')} # v4.4.0`;

const WF = {
  bridgeCi: `name: ci
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: actions/setup-python@${sha('setup-python-v5.6.0')} # v5.6.0
        with:
          python-version: '3.12'
      - run: pip install -r requirements-dev.txt
      - run: pytest -q
      - uses: astral-sh/ruff-action@${sha('ruff-action-v3.2.2')} # v3.2.2
`,
  portalPreview: `name: preview-comment
# Posts a preview link on every pull request, including ones from forks.
on:
  pull_request_target:
    types: [opened, synchronize]

jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci && npm run build:preview
        env:
          PREVIEW_DEPLOY_KEY: \${{ secrets.PREVIEW_DEPLOY_KEY }}
      - uses: tj-actions/changed-files@v44
        id: changed
      - uses: peter-evans/create-or-update-comment@v4
        with:
          issue-number: \${{ github.event.pull_request.number }}
          body: Preview is ready for \${{ steps.changed.outputs.all_changed_files_count }} changed files.
`,
  portalCi: `name: ci
on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm test
  e2e:
    runs-on: ubuntu-latest
    needs: test
    steps:
      - uses: actions/checkout@v4
      - uses: cypress-io/github-action@v6
        with:
          build: npm run build
          start: npm start
`,
  schedulingCi: `name: ci
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: actions/setup-go@${sha('setup-go-v5.5.0')} # v5.5.0
        with:
          go-version-file: go.mod
      - run: go test ./...
      - uses: golangci/golangci-lint-action@${sha('golangci-lint-action-v8.0.0')} # v8.0.0
  release:
    if: github.ref == 'refs/heads/main'
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: write
      id-token: write
    steps:
      - uses: ${CHECKOUT}
      - uses: goreleaser/goreleaser-action@${sha('goreleaser-action-v6.3.0')} # v6.3.0
        with:
          args: release --clean
`,
  claimsNightly: `name: nightly-claims-export
on:
  schedule:
    - cron: '15 6 * * 1-5'
  workflow_dispatch:

jobs:
  export:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '21'
      - run: ./gradlew exportClaims
        env:
          NORTHGATE_SFTP_KEY: \${{ secrets.NORTHGATE_SFTP_KEY }}
      - uses: appleboy/scp-action@v0.1.7
        with:
          host: sftp.northgate-billing.example
          username: cedarline
          key: \${{ secrets.NORTHGATE_SFTP_KEY }}
          source: build/claims/*.x12
          target: /inbound
`,
  infraPlan: `name: terraform-plan
on:
  pull_request:
    paths: ['envs/**', 'modules/**']

permissions:
  contents: read
  pull-requests: write
  id-token: write

jobs:
  plan:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: hashicorp/setup-terraform@${sha('setup-terraform-v3.1.2')} # v3.1.2
      - run: terraform -chdir=envs/prod init -input=false
      - run: terraform -chdir=envs/prod plan -no-color -input=false
`,
  intakeCi: `name: ci
on:
  pull_request:
  push:
    branches: [main]

jobs:
  lint:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: ${CHECKOUT}
      - uses: ${SETUP_NODE}
      - run: npm ci && npm run lint
  deploy:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: ${SETUP_NODE}
      - run: npm ci && npm run deploy
        env:
          FORMS_DEPLOY_TOKEN: \${{ secrets.FORMS_DEPLOY_TOKEN }}
`,
  designRelease: `name: release
on:
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write
  id-token: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: ${SETUP_NODE}
        with:
          node-version: 22
          registry-url: https://registry.npmjs.org
      - run: npm ci
      - uses: changesets/action@v1
        with:
          publish: npm run release
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          NPM_TOKEN: \${{ secrets.NPM_TOKEN }}
`,
  designCi: `name: ci
on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
      - uses: ${SETUP_NODE}
      - run: npm ci && npm test
      - uses: chromaui/action@${sha('chromaui-action-v13')} # v13.1.0
        with:
          projectToken: \${{ secrets.CHROMATIC_PROJECT_TOKEN }}
`,
  statusPages: `name: deploy-status-page
on:
  push:
    branches: [main]

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: github-pages
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: public
      - uses: actions/deploy-pages@v4
`,
  fhirValidate: `name: validate
on: [pull_request]
permissions: write-all
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npx --yes fhir-validator-cli bundles/*.json
`,
};

const REPOS: RepoSpec[] = [
  {
    name: '.github',
    visibility: 'public',
    language: null,
    description: 'Organisation profile, default community health files and the shared security policy.',
    pushedAt: '2026-10-02T15:12:44Z',
    createdAt: '2023-03-14T13:02:11Z',
    license: 'MIT',
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    rules: RULESET_FULL,
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: {
      LICENSE: '',
      'SECURITY.md': '',
      'profile/README.md': '',
      CODEOWNERS: '',
      'CONTRIBUTING.md': '',
    },
  },
  {
    name: 'chartwell-bridge',
    visibility: 'private',
    language: 'Python',
    description: 'HL7 v2 and FHIR interface engine between ChartWell EHR and the billing clearinghouse.',
    pushedAt: '2026-12-22T18:40:02Z',
    createdAt: '2022-06-01T10:20:00Z',
    allowForking: false,
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    rules: RULESET_FULL,
    vulnAlerts: true,
    alerts: [{ severity: 'high', pkg: 'cryptography', ecosystem: 'pip' }],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: {
      '.github/CODEOWNERS': '',
      '.github/workflows/ci.yml': WF.bridgeCi,
      '.github/dependabot.yml': '',
      'README.md': '',
      'bridge/__init__.py': '',
      'requirements.txt': '',
    },
  },
  {
    name: 'claims-export',
    visibility: 'private',
    language: 'Kotlin',
    description: 'Nightly X12 837 claims export to Northgate Billing Services over SFTP.',
    pushedAt: '2026-11-19T07:02:51Z',
    createdAt: '2021-09-30T16:45:00Z',
    allowForking: true,
    security: { secret: null, push: null, updates: 'disabled' },
    classic: { reviews: 1, forcePush: false, deletions: false },
    vulnAlerts: false,
    alerts: 'disabled',
    actions: { perm: 'write', approve: true },
    outsideCollaborators: [],
    files: {
      '.github/workflows/nightly.yml': WF.claimsNightly,
      'build.gradle.kts': '',
      'README.md': '',
    },
  },
  {
    name: 'fhir-sample-data',
    visibility: 'public',
    language: null,
    description: 'Synthetic FHIR R4 bundles for interface testing. No real patient data.',
    pushedAt: '2025-08-11T12:00:00Z',
    createdAt: '2023-05-02T09:00:00Z',
    license: null,
    hasWiki: true,
    wikiPages: true,
    security: { secret: 'enabled', push: 'disabled', updates: 'enabled' },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [{ login: 'jtran-pinecrest', role: 'write' }],
    files: {
      '.github/workflows/validate.yml': WF.fhirValidate,
      'README.md': '',
      'bundles/outpatient-visit-001.json': '',
      'bundles/lab-result-002.json': '',
    },
  },
  {
    name: 'infra-terraform',
    visibility: 'private',
    language: 'HCL',
    description: 'Terraform for the clinic network edge, identity provider and cloud accounts.',
    pushedAt: '2026-12-18T21:14:09Z',
    createdAt: '2022-01-11T08:30:00Z',
    allowForking: false,
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    classic: { reviews: 2, codeOwners: true, forcePush: false, deletions: false },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [
      { login: 'rk-northgate-ops', role: 'admin' },
      { login: 'jtran-pinecrest', role: 'read' },
    ],
    files: {
      '.github/CODEOWNERS': '',
      '.github/workflows/plan.yml': WF.infraPlan,
      'envs/prod/main.tf': '',
      'modules/vpn/main.tf': '',
    },
  },
  {
    name: 'intake-forms',
    visibility: 'private',
    language: 'TypeScript',
    description: 'Patient intake and consent forms served on the clinic check-in tablets.',
    pushedAt: '2026-12-09T13:33:20Z',
    createdAt: '2024-02-19T11:00:00Z',
    allowForking: false,
    security: { secret: 'enabled', push: 'disabled', updates: 'enabled' },
    rules: [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }],
    vulnAlerts: true,
    alerts: [
      { severity: 'medium', pkg: 'postcss', ecosystem: 'npm' },
      { severity: 'low', pkg: 'cookie', ecosystem: 'npm' },
    ],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: {
      CODEOWNERS: '',
      '.github/workflows/ci.yml': WF.intakeCi,
      'package.json': '',
      'src/index.ts': '',
    },
  },
  {
    name: 'it-onboarding-docs',
    visibility: 'private',
    language: null,
    description: 'New starter runbooks (repository created, not yet populated).',
    pushedAt: '2026-12-01T09:12:00Z',
    createdAt: '2026-12-01T09:12:00Z',
    allowForking: false,
    size: 0,
    empty: true,
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
  },
  {
    name: 'kiosk-checkin',
    visibility: 'private',
    language: 'Swift',
    description: 'iPad self check-in app from the 2024 pilot at the Boone clinic.',
    pushedAt: '2025-09-03T16:20:00Z',
    createdAt: '2024-04-08T10:00:00Z',
    allowForking: true,
    security: { secret: 'disabled', push: 'disabled', updates: 'disabled' },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'write', approve: false },
    outsideCollaborators: [],
    files: { 'README.md': '', 'KioskCheckin/App.swift': '' },
  },
  {
    name: 'mdm-scripts',
    visibility: 'private',
    language: 'PowerShell',
    description: 'Device enrolment, BitLocker escrow and Wi-Fi profile scripts pushed by the MDM.',
    pushedAt: '2026-12-26T10:01:00Z',
    createdAt: '2022-08-15T14:00:00Z',
    hasWiki: true,
    wikiPages: false,
    allowForking: true,
    security: { secret: 'disabled', push: 'disabled', updates: 'enabled' },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: { 'README.md': '', 'windows/Enroll-Device.ps1': '', 'macos/escrow-filevault.sh': '' },
  },
  {
    name: 'patient-portal-web',
    visibility: 'private',
    language: 'TypeScript',
    description: 'Patient portal: appointments, secure messages and bill pay.',
    pushedAt: '2026-12-27T22:48:31Z',
    createdAt: '2021-03-22T12:00:00Z',
    allowForking: true,
    security: { secret: 'enabled', push: 'disabled', updates: 'enabled' },
    classic: { reviews: 1, forcePush: true, deletions: false },
    vulnAlerts: true,
    alerts: [
      { severity: 'critical', pkg: 'next', ecosystem: 'npm' },
      { severity: 'critical', pkg: 'jsonwebtoken', ecosystem: 'npm' },
      { severity: 'high', pkg: 'axios', ecosystem: 'npm' },
      { severity: 'high', pkg: 'path-to-regexp', ecosystem: 'npm' },
      { severity: 'high', pkg: 'cross-spawn', ecosystem: 'npm' },
      { severity: 'medium', pkg: 'nanoid', ecosystem: 'npm' },
    ],
    actions: { perm: 'write', approve: false },
    outsideCollaborators: [{ login: 'devon-lakeshore-qa', role: 'write' }],
    files: {
      '.github/workflows/ci.yml': WF.portalCi,
      '.github/workflows/preview.yml': WF.portalPreview,
      'package.json': '',
      'src/app/page.tsx': '',
    },
  },
  {
    name: 'scheduling-api',
    visibility: 'private',
    language: 'Go',
    description: 'Appointment scheduling service used by the portal, the call centre and the kiosks.',
    pushedAt: '2026-12-23T16:05:12Z',
    createdAt: '2022-11-07T09:30:00Z',
    allowForking: false,
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    rules: RULESET_FULL,
    vulnAlerts: true,
    alerts: [{ severity: 'low', pkg: 'golang.org/x/net', ecosystem: 'go' }],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: {
      '.github/CODEOWNERS': '',
      '.github/workflows/ci.yml': WF.schedulingCi,
      'go.mod': '',
      'cmd/scheduler/main.go': '',
    },
  },
  {
    name: 'cedarline-design-system',
    visibility: 'public',
    language: 'TypeScript',
    description: 'Accessible React components and tokens used by the portal and intake forms.',
    pushedAt: '2026-12-15T11:27:40Z',
    createdAt: '2023-07-21T15:00:00Z',
    license: 'MIT',
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    rules: RULESET_FULL.slice(0, 3),
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: {
      LICENSE: '',
      '.github/CODEOWNERS': '',
      '.github/workflows/ci.yml': WF.designCi,
      '.github/workflows/release.yml': WF.designRelease,
      'package.json': '',
    },
  },
  {
    name: 'status-page',
    visibility: 'public',
    language: 'HTML',
    description: 'Public service status page for the patient portal and phone lines.',
    pushedAt: '2026-11-28T08:44:00Z',
    createdAt: '2024-01-09T12:00:00Z',
    license: 'Apache-2.0',
    hasWiki: true,
    wikiPages: false,
    security: { secret: 'enabled', push: 'enabled', updates: 'enabled' },
    vulnAlerts: true,
    alerts: [],
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: { LICENSE: '', '.github/workflows/pages.yml': WF.statusPages, 'public/index.html': '' },
  },
  {
    name: 'brand-assets',
    visibility: 'public',
    language: null,
    description: 'Logos, colour palette and email signature templates.',
    pushedAt: '2026-06-30T10:00:00Z',
    createdAt: '2023-02-01T10:00:00Z',
    license: null,
    security: { secret: 'enabled', push: 'enabled', updates: 'disabled' },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    vulnAlerts: false,
    alerts: 'disabled',
    actions: { perm: 'read', approve: false },
    outsideCollaborators: [],
    files: { 'README.md': '', 'logo/cedarline-mark.svg': '', 'palette.json': '' },
  },
  {
    name: 'legacy-fax-gateway',
    visibility: 'private',
    language: 'C#',
    description: 'Retired e-fax to EHR document gateway.',
    pushedAt: '2023-05-04T10:00:00Z',
    createdAt: '2019-10-10T10:00:00Z',
    archived: true,
  },
  {
    name: 'hl7-parser',
    visibility: 'public',
    language: 'Python',
    description: 'Fork of an open source HL7 v2 parser with a Cedarline patch for Z-segments.',
    pushedAt: '2026-04-12T10:00:00Z',
    createdAt: '2025-01-12T10:00:00Z',
    license: 'Apache-2.0',
    fork: true,
  },
];

let repoId = 512_000_100;
const listItem = (r: RepoSpec, authed: boolean) => {
  repoId += 1;
  const item: Record<string, unknown> = {
    id: repoId,
    name: r.name,
    full_name: `${ORG}/${r.name}`,
    private: r.visibility === 'private',
    owner: { login: ORG, type: 'Organization' },
    html_url: `https://github.com/${ORG}/${r.name}`,
    description: r.description,
    fork: Boolean(r.fork),
    created_at: r.createdAt,
    updated_at: r.pushedAt,
    pushed_at: r.pushedAt,
    size: r.size ?? 2048,
    language: r.language,
    has_issues: true,
    has_wiki: Boolean(r.hasWiki),
    archived: Boolean(r.archived),
    disabled: false,
    visibility: r.visibility,
    default_branch: 'main',
    license: r.license ? { key: r.license.toLowerCase(), spdx_id: r.license, name: r.license } : null,
  };
  if (authed) {
    item.allow_forking = r.visibility === 'public' ? true : Boolean(r.allowForking);
    item.permissions = { admin: true, maintain: true, push: true, triage: true, pull: true };
    if (r.security) {
      const sa: Record<string, { status: string }> = {};
      if (r.security.secret) sa.secret_scanning = { status: r.security.secret };
      if (r.security.push) sa.secret_scanning_push_protection = { status: r.security.push };
      if (r.security.updates) sa.dependabot_security_updates = { status: r.security.updates };
      item.security_and_analysis = sa;
    }
  }
  return item;
};

// Owner, viewer, organisation
add(`/users/${ORG}`, {
  status: 200,
  body: {
    login: ORG,
    id: 98_001_234,
    type: 'Organization',
    html_url: `https://github.com/${ORG}`,
    name: 'Cedarline Health',
    public_repos: 6,
  },
});
add('/user', {
  status: 200,
  body: { login: VIEWER, id: 77_123_456, type: 'User', name: 'Mariama Koroma' },
  anon: { status: 401, body: { message: 'Requires authentication' } },
});
add(`/orgs/${ORG}`, {
  status: 200,
  body: {
    login: ORG,
    name: 'Cedarline Health',
    members_can_fork_private_repositories: true,
    two_factor_requirement_enabled: true,
    default_repository_permission: 'read',
  },
});
const sorted = [...REPOS].sort((a, b) => a.name.localeCompare(b.name));
add(`/orgs/${ORG}/repos?type=all&per_page=100&sort=full_name`, {
  status: 200,
  body: sorted.map((r) => listItem(r, true)),
  anon: { status: 200, body: sorted.filter((r) => r.visibility === 'public').map((r) => listItem(r, false)) },
});

for (const r of REPOS) {
  if (r.archived || r.fork) continue;
  const base = `/repos/${ORG}/${r.name}`;
  const isPublic = r.visibility === 'public';
  const hidden = isPublic ? undefined : { status: 404, body: { message: 'Not Found' } };
  const withAnon = (resp: FixtureRoute): FixtureRoute => (hidden ? { ...resp, anon: hidden } : resp);
  const protectedBranch = Boolean(r.classic);

  if (r.empty) {
    add(`${base}/branches/main`, withAnon({ status: 404, body: { message: 'Branch not found' } }));
  } else {
    add(
      `${base}/branches/main`,
      withAnon({
        status: 200,
        body: {
          name: 'main',
          commit: { sha: sha(`${r.name}-head`) },
          protected: protectedBranch,
          protection: {
            enabled: protectedBranch,
            required_status_checks: { enforcement_level: 'off', contexts: [] },
          },
        },
      }),
    );
    add(
      `${base}/rules/branches/main?per_page=100`,
      withAnon({
        status: 200,
        body: (r.rules ?? []).map((rule, i) => ({
          ...rule,
          ruleset_source_type: 'Organization',
          ruleset_source: ORG,
          ruleset_id: 401_000 + i,
        })),
      }),
    );
    if (r.classic) {
      add(`${base}/branches/main/protection`, {
        status: 200,
        body: {
          url: `https://api.github.com${base}/branches/main/protection`,
          required_pull_request_reviews:
            r.classic.reviews === null
              ? undefined
              : {
                  dismiss_stale_reviews: true,
                  require_code_owner_reviews: Boolean(r.classic.codeOwners),
                  required_approving_review_count: r.classic.reviews,
                },
          enforce_admins: { enabled: false },
          allow_force_pushes: { enabled: Boolean(r.classic.forcePush) },
          allow_deletions: { enabled: Boolean(r.classic.deletions) },
          required_linear_history: { enabled: false },
        },
        anon: { status: 401, body: { message: 'Requires authentication' } },
      });
    }
    const paths = Object.keys(r.files ?? {}).sort();
    const dirs = new Set<string>();
    for (const p of paths) {
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    add(
      `${base}/git/trees/main?recursive=1`,
      withAnon({
        status: 200,
        body: {
          sha: sha(`${r.name}-tree`),
          truncated: false,
          tree: [
            ...[...dirs]
              .sort()
              .map((d) => ({ path: d, mode: '040000', type: 'tree', sha: sha(`${r.name}/${d}`) })),
            ...paths.map((p) => ({
              path: p,
              mode: '100644',
              type: 'blob',
              sha: sha(`${r.name}/${p}`),
              size: (r.files?.[p] ?? '').length,
            })),
          ],
        },
      }),
    );
    for (const p of paths.filter((x) => x.startsWith('.github/workflows/'))) {
      add(
        `${base}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=main`,
        withAnon({ status: 200, body: r.files?.[p] ?? '' }),
      );
    }
  }

  // Authenticated-only endpoints
  const needAuth = { status: 401, body: { message: 'Requires authentication' } };
  add(`${base}/vulnerability-alerts`, {
    status: r.vulnAlerts ? 204 : 404,
    body: r.vulnAlerts ? undefined : { message: 'Vulnerability alerts are disabled.' },
    anon: needAuth,
  });
  add(`${base}/actions/permissions/workflow`, {
    status: 200,
    body: {
      default_workflow_permissions: r.actions?.perm ?? 'read',
      can_approve_pull_request_reviews: r.actions?.approve ?? false,
    },
    anon: needAuth,
  });
  const alertsPath = `${base}/dependabot/alerts?state=open&per_page=100`;
  if (r.alerts === 'disabled') {
    add(alertsPath, {
      status: 403,
      body: { message: 'Dependabot alerts are disabled for this repository.' },
      anon: needAuth,
    });
  } else {
    const alerts = (r.alerts ?? []).map((a, i) => ({
      number: 40 + i,
      state: 'open',
      dependency: { package: { ecosystem: a.ecosystem, name: a.pkg }, scope: 'runtime' },
      security_advisory: {
        ghsa_id: fakeGhsa(`${r.name}/${a.pkg}`),
        severity: a.severity,
        summary: `Advisory for ${a.pkg}`,
      },
      security_vulnerability: { package: { ecosystem: a.ecosystem, name: a.pkg }, severity: a.severity },
      html_url: `https://github.com/${ORG}/${r.name}/security/dependabot/${40 + i}`,
      created_at: '2026-11-02T10:00:00Z',
    }));
    if (alerts.length > 4) {
      // GitHub paginates Dependabot alerts with cursors; record two pages to exercise Link handling.
      const next = `https://api.github.com${base}/dependabot/alerts?state=open&per_page=100&after=Y3Vyc29yOnYyOpLPAAABkx`;
      add(alertsPath, {
        status: 200,
        body: alerts.slice(0, 4),
        headers: { link: `<${next}>; rel="next"` },
        anon: needAuth,
      });
      add(`${base}/dependabot/alerts?state=open&per_page=100&after=Y3Vyc29yOnYyOpLPAAABkx`, {
        status: 200,
        body: alerts.slice(4),
        anon: needAuth,
      });
    } else {
      add(alertsPath, { status: 200, body: alerts, anon: needAuth });
    }
  }
  add(`${base}/collaborators?affiliation=outside&per_page=100`, {
    status: 200,
    body: (r.outsideCollaborators ?? []).map((c, i) => ({
      login: c.login,
      id: 60_100_000 + i,
      type: 'User',
      role_name: c.role,
      permissions: {
        admin: c.role === 'admin',
        maintain: c.role === 'admin',
        push: c.role !== 'read',
        triage: c.role !== 'read',
        pull: true,
      },
    })),
    anon: needAuth,
  });
}

export const WIKI_PAGES: Record<string, boolean> = Object.fromEntries(
  REPOS.filter((r) => r.hasWiki).map((r) => [r.name, Boolean(r.wikiPages)]),
);

const set: FixtureSet & { wikiPages: Record<string, boolean>; recordedAt: string; viewer: string } = {
  description:
    'GitHub REST API responses for the fictional organisation cedarline-health, recorded as an org owner with a fine-grained token. Fictional data.',
  recordedAt: '2026-12-28T14:00:00.000Z',
  viewer: VIEWER,
  wikiPages: WIKI_PAGES,
  routes,
};
mkdirSync('fixtures', { recursive: true });
writeFileSync('fixtures/cedarline-health.json', JSON.stringify(set, null, 1) + '\n');
console.log(`wrote fixtures/cedarline-health.json with ${Object.keys(routes).length} routes`);
