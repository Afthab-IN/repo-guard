/**
 * The check catalogue: what each check looks at, why it matters, how to fix it and which control
 * it evidences. The evaluation logic lives in evaluate.ts; this file is pure reference data and is
 * shared by the CLI, the SARIF rules table and the web app's Checks page.
 */
import type { CheckDefinition } from './types';

const DOCS = 'https://docs.github.com/en';

export const CHECKS: readonly CheckDefinition[] = [
  {
    id: 'RG001',
    slug: 'default-branch-protection',
    title: 'Default branch is protected',
    severity: 'high',
    scope: 'repo',
    needsToken: false,
    rationale:
      'Without a branch protection rule or ruleset, anyone with write access can push straight to the default branch, skipping review and CI. That is the branch that ships.',
    fix: [
      'Settings > Rules > Rulesets > New branch ruleset, target the default branch.',
      'Enable "Restrict deletions", "Block force pushes" and "Require a pull request before merging".',
      'Set enforcement to Active. Rulesets can also be created once at organisation level for every repository.',
    ],
    docs: `${DOCS}/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC8.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.32' },
      { framework: 'ISO 27001:2022', control: 'A.8.4' },
      { framework: 'NIST SSDF', control: 'PS.1' },
    ],
  },
  {
    id: 'RG002',
    slug: 'required-reviews',
    title: 'Pull requests need an approving review',
    severity: 'high',
    scope: 'repo',
    needsToken: false,
    rationale:
      'A second person reading every change is the cheapest control against mistakes, malicious commits and a stolen developer token. Auditors ask for it as evidence of change approval.',
    fix: [
      'In the default branch ruleset, enable "Require a pull request before merging".',
      'Set "Required approvals" to at least 1, and enable "Dismiss stale pull request approvals when new commits are pushed".',
      'Pair it with "Require review from Code Owners" once a CODEOWNERS file exists.',
    ],
    docs: `${DOCS}/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#require-a-pull-request-before-merging`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC8.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.32' },
      { framework: 'NIST SSDF', control: 'PW.7' },
    ],
  },
  {
    id: 'RG003',
    slug: 'force-push-deletion',
    title: 'Force pushes and branch deletion are blocked',
    severity: 'high',
    scope: 'repo',
    needsToken: false,
    rationale:
      'A force push can silently rewrite history on the default branch and erase the audit trail of what was reviewed. Deleting the branch is the same problem at larger scale.',
    fix: [
      'In the default branch ruleset, enable "Block force pushes" and "Restrict deletions".',
      'With classic branch protection, leave "Allow force pushes" and "Allow deletions" unticked.',
    ],
    docs: `${DOCS}/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#block-force-pushes`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC8.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.32' },
      { framework: 'NIST SSDF', control: 'PS.2' },
    ],
  },
  {
    id: 'RG004',
    slug: 'secret-scanning',
    title: 'Secret scanning is on',
    severity: 'high',
    scope: 'repo',
    needsToken: true,
    rationale:
      'Leaked API keys and cloud credentials in source are one of the most common ways in. Secret scanning finds them across the full history and alerts the repository admins.',
    fix: [
      'Settings > Code security > Secret Protection: enable it (free for public repositories).',
      'For an organisation, apply a code security configuration to every repository instead of one at a time.',
      'Revoke and rotate anything it finds first. Removing the commit does not un-leak a key.',
    ],
    docs: `${DOCS}/code-security/secret-scanning/introduction/about-secret-scanning`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.1' },
      { framework: 'SOC 2', control: 'CC7.1' },
      { framework: 'ISO 27001:2022', control: 'A.5.17' },
      { framework: 'NIST SSDF', control: 'PS.1' },
    ],
  },
  {
    id: 'RG005',
    slug: 'push-protection',
    title: 'Push protection blocks secrets before they land',
    severity: 'medium',
    scope: 'repo',
    needsToken: true,
    rationale:
      'Scanning finds a secret after it is already in history. Push protection rejects the push, so the key never reaches the remote and never needs rotating.',
    fix: [
      'Settings > Code security > Secret Protection > Push protection: Enable.',
      'Decide who may bypass it, and review bypass requests in the security overview.',
    ],
    docs: `${DOCS}/code-security/secret-scanning/introduction/about-push-protection`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.1' },
      { framework: 'ISO 27001:2022', control: 'A.5.17' },
      { framework: 'NIST SSDF', control: 'PS.1' },
    ],
  },
  {
    id: 'RG006',
    slug: 'dependabot-alerts',
    title: 'Dependabot alerts are on',
    severity: 'high',
    scope: 'repo',
    needsToken: true,
    rationale:
      'Most code in a modern application is third-party. Dependabot alerts match the dependency graph against the GitHub Advisory Database so known vulnerable packages are noticed.',
    fix: [
      'Settings > Code security > Dependabot alerts: Enable.',
      'Or by API: PUT /repos/{owner}/{repo}/vulnerability-alerts.',
    ],
    docs: `${DOCS}/code-security/dependabot/dependabot-alerts/about-dependabot-alerts`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC7.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.8' },
      { framework: 'NIST SSDF', control: 'RV.1' },
    ],
  },
  {
    id: 'RG007',
    slug: 'dependabot-security-updates',
    title: 'Dependabot security updates are on',
    severity: 'medium',
    scope: 'repo',
    needsToken: true,
    rationale:
      'An alert still needs someone to write the fix. Security updates open the upgrade pull request automatically, which shortens the time a known vulnerability stays deployed.',
    fix: [
      'Settings > Code security > Dependabot security updates: Enable.',
      'Or by API: PUT /repos/{owner}/{repo}/automated-security-fixes.',
    ],
    docs: `${DOCS}/code-security/dependabot/dependabot-security-updates/about-dependabot-security-updates`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC7.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.8' },
      { framework: 'NIST SSDF', control: 'RV.2' },
    ],
  },
  {
    id: 'RG008',
    slug: 'open-dependabot-alerts',
    title: 'No open critical or high Dependabot alerts',
    severity: 'high',
    scope: 'repo',
    needsToken: true,
    rationale:
      'An open alert is a known, published vulnerability in something the repository depends on. Critical and high alerts are the ones attackers automate.',
    fix: [
      'Security > Dependabot: sort by severity and merge the security update pull requests.',
      'Where no fix exists, dismiss with a reason ("vulnerable code not used") so the decision is recorded.',
      'Set a remediation target, for example 15 days for critical and 30 for high.',
    ],
    docs: `${DOCS}/code-security/dependabot/dependabot-alerts/viewing-and-updating-dependabot-alerts`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC7.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.8' },
      { framework: 'NIST SSDF', control: 'RV.2' },
    ],
  },
  {
    id: 'RG009',
    slug: 'actions-token-permissions',
    title: 'Default GITHUB_TOKEN is read-only',
    severity: 'high',
    scope: 'repo',
    needsToken: true,
    rationale:
      'When the default is read and write, every workflow job gets a token that can push code, create releases and edit issues, even if it only runs tests. One compromised step can then write to the repository.',
    fix: [
      'Settings > Actions > General > Workflow permissions: choose "Read repository contents and packages permissions".',
      'Untick "Allow GitHub Actions to create and approve pull requests" unless a workflow needs it.',
      'Grant write scopes per job with a `permissions:` block where they are really needed.',
    ],
    docs: `${DOCS}/actions/security-for-github-actions/security-guides/automatic-token-authentication#modifying-the-permissions-for-the-github_token`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.1' },
      { framework: 'SOC 2', control: 'CC6.3' },
      { framework: 'ISO 27001:2022', control: 'A.8.2' },
      { framework: 'NIST SSDF', control: 'PO.5' },
    ],
  },
  {
    id: 'RG010',
    slug: 'pull-request-target',
    title: 'No risky pull_request_target workflows',
    severity: 'high',
    scope: 'workflow',
    needsToken: false,
    rationale:
      'pull_request_target runs with the base repository secrets and a write token, even for pull requests from forks. If the job also checks out the pull request code, a stranger can run their code with your secrets.',
    fix: [
      'Use the `pull_request` trigger unless the workflow truly needs secrets for fork PRs.',
      'If you must keep it, never check out `github.event.pull_request.head.sha` or `head.ref` in that job.',
      'Split the work: an unprivileged `pull_request` job builds, a `workflow_run` job with secrets only reads its artifacts.',
    ],
    docs: `${DOCS}/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#pull_request_target`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC8.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.25' },
      { framework: 'NIST SSDF', control: 'PO.5' },
    ],
  },
  {
    id: 'RG011',
    slug: 'unpinned-actions',
    title: 'Third-party actions are pinned to a commit SHA',
    severity: 'medium',
    scope: 'workflow',
    needsToken: false,
    rationale:
      'A tag like @v4 can be moved by whoever controls the action. Pinning to a full 40-character commit SHA means the code you reviewed is the code that runs. This is how the tj-actions/changed-files compromise in March 2025 spread.',
    fix: [
      'Replace `owner/action@v1` with `owner/action@<40-char-sha> # v1.2.3`.',
      'Let Dependabot keep the pins current: add `package-ecosystem: github-actions` to .github/dependabot.yml.',
      'Organisation owners can enforce this under Settings > Actions > General > "Require actions to be pinned to a full-length commit SHA".',
    ],
    docs: `${DOCS}/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions#using-third-party-actions`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC9.2' },
      { framework: 'ISO 27001:2022', control: 'A.5.21' },
      { framework: 'NIST SSDF', control: 'PW.4' },
    ],
  },
  {
    id: 'RG012',
    slug: 'workflow-permissions',
    title: 'Workflows declare their token permissions',
    severity: 'medium',
    scope: 'workflow',
    needsToken: false,
    rationale:
      'A workflow without a `permissions:` block inherits the repository default, which may be write. Declaring it makes least privilege explicit and survives a change to the default.',
    fix: [
      'Add `permissions: contents: read` at the top of each workflow.',
      'Raise individual scopes per job only where needed, for example `pull-requests: write`.',
      'Never use `permissions: write-all`.',
    ],
    docs: `${DOCS}/actions/writing-workflows/workflow-syntax-for-github-actions#permissions`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.2' },
      { framework: 'NIST SSDF', control: 'PO.5' },
    ],
  },
  {
    id: 'RG013',
    slug: 'license',
    title: 'Public repository has a LICENSE',
    severity: 'low',
    scope: 'repo',
    needsToken: false,
    rationale:
      'Public code without a licence is "all rights reserved" by default, so nobody can safely reuse it, and the organisation has no stated terms if they do.',
    fix: [
      'Add a LICENSE file at the repository root (Add file > Create new file > name it LICENSE > Choose a license template).',
      'Ask legal which licence the organisation uses for published code.',
    ],
    docs: `${DOCS}/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository`,
    frameworks: [{ framework: 'ISO 27001:2022', control: 'A.5.32' }],
  },
  {
    id: 'RG014',
    slug: 'security-policy',
    title: 'Public repository has a security policy',
    severity: 'low',
    scope: 'repo',
    needsToken: false,
    rationale:
      'SECURITY.md tells a researcher how to report a vulnerability privately. Without it, reports arrive as public issues or not at all.',
    fix: [
      'Add SECURITY.md in the root, docs/ or .github/ with a contact and expected response time.',
      'For an organisation, put one SECURITY.md in the public `.github` repository and every repository inherits it.',
      'Turn on private vulnerability reporting under Settings > Code security.',
    ],
    docs: `${DOCS}/code-security/getting-started/adding-a-security-policy-to-your-repository`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC2.3' },
      { framework: 'ISO 27001:2022', control: 'A.6.8' },
      { framework: 'NIST SSDF', control: 'RV.1' },
    ],
  },
  {
    id: 'RG015',
    slug: 'codeowners',
    title: 'CODEOWNERS names who reviews what',
    severity: 'low',
    scope: 'repo',
    needsToken: false,
    rationale:
      'CODEOWNERS routes each change to the people accountable for that code and, combined with a ruleset, makes their review mandatory for sensitive paths such as workflows and infrastructure.',
    fix: [
      'Create .github/CODEOWNERS, for example `* @org/platform-team` and `/.github/ @org/security`.',
      'Enable "Require review from Code Owners" in the default branch ruleset.',
    ],
    docs: `${DOCS}/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC8.1' },
      { framework: 'ISO 27001:2022', control: 'A.5.2' },
    ],
  },
  {
    id: 'RG016',
    slug: 'stale-repository',
    title: 'Repository is active or archived',
    severity: 'low',
    scope: 'repo',
    needsToken: false,
    rationale:
      'A repository with no push in 12 months still runs workflows, holds secrets and accepts pushes, but nobody is watching its alerts. Archiving makes it read-only and states that it is retired.',
    fix: [
      'Confirm with the owning team that it is unused.',
      'Settings > General > Danger Zone > Archive this repository.',
      'Remove its Actions secrets and deploy keys first.',
    ],
    docs: `${DOCS}/repositories/archiving-a-github-repository/archiving-repositories`,
    frameworks: [
      { framework: 'ISO 27001:2022', control: 'A.5.9' },
      { framework: 'SOC 2', control: 'CC6.1' },
    ],
  },
  {
    id: 'RG017',
    slug: 'outside-collaborator-admin',
    title: 'No outside collaborator has admin',
    severity: 'high',
    scope: 'repo',
    needsToken: true,
    orgOnly: true,
    rationale:
      'Outside collaborators are not organisation members, so they skip SSO, team reviews and offboarding. With admin they can change protection, add people and read every secret name.',
    fix: [
      'Settings > Collaborators and teams: lower the outside collaborator to Write or Read.',
      'If they need admin, make them an organisation member so SSO, 2FA policy and offboarding apply.',
      'Review outside collaborators every quarter as part of the access review.',
    ],
    docs: `${DOCS}/organizations/managing-user-access-to-your-organizations-repositories/managing-outside-collaborators/adding-outside-collaborators-to-repositories-in-your-organization`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.2' },
      { framework: 'SOC 2', control: 'CC6.3' },
      { framework: 'ISO 27001:2022', control: 'A.5.18' },
      { framework: 'ISO 27001:2022', control: 'A.8.2' },
    ],
  },
  {
    id: 'RG018',
    slug: 'private-fork-allowed',
    title: 'Private repository cannot be forked',
    severity: 'medium',
    scope: 'repo',
    needsToken: true,
    orgOnly: true,
    rationale:
      'A fork of a private repository is a full copy of the code that lives under someone else and survives their offboarding in some setups. Healthcare and finance code should stay in one place.',
    fix: [
      'Organisation settings > Member privileges > Repository forking: untick "Allow forking of private repositories".',
      'Or per repository: Settings > General > untick "Allow forking".',
    ],
    docs: `${DOCS}/organizations/managing-organization-settings/managing-the-forking-policy-for-your-organization`,
    frameworks: [
      { framework: 'SOC 2', control: 'CC6.1' },
      { framework: 'ISO 27001:2022', control: 'A.8.12' },
    ],
  },
  {
    id: 'RG019',
    slug: 'unused-wiki',
    title: 'Wiki is off when nobody uses it',
    severity: 'low',
    scope: 'repo',
    needsToken: false,
    rationale:
      'An empty wiki is unreviewed attack surface: wiki edits skip pull requests and, on public repositories, can be opened to every GitHub user. It is also a place for internal notes to leak.',
    fix: [
      'Settings > General > Features: untick Wikis.',
      'If the wiki is in use, restrict editing to collaborators only.',
    ],
    docs: `${DOCS}/communities/documenting-your-project-with-wikis/changing-access-permissions-for-wikis`,
    frameworks: [{ framework: 'ISO 27001:2022', control: 'A.8.9' }],
  },
];

export const CHECK_BY_ID: ReadonlyMap<string, CheckDefinition> = new Map(CHECKS.map((c) => [c.id, c]));

export function getCheck(id: string): CheckDefinition {
  const c = CHECK_BY_ID.get(id);
  if (!c) throw new Error(`Unknown check ${id}`);
  return c;
}
