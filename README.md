# Repo Guard

Audits every repository a GitHub user or organisation owns for the settings that keep code and builds safe, grades each one, and says exactly how to fix what it finds. One engine, two front ends: a web page and a command-line tool for CI.

**Live demo:** https://afthab-repo-guard.vercel.app

![Overview of the Cedarline Health demo audit: a C grade medallion, severity counts, repositories worst first and the checks that fail most](docs/screenshots/overview.png)

## The problem

A company's GitHub organisation quietly grows to dozens of repositories. Each one has its own branch rules, security features, workflow files and collaborator list, and nobody looks at all of them together. The gaps that matter are rarely exotic: a default branch anyone can force-push to, secret scanning never switched on, a workflow that runs code from a stranger's pull request with the repository's secrets, a contractor who still has admin. Auditors ask for evidence of these controls (SOC 2 change management, ISO 27001 secure development) and the usual answer is a screenshot of one repository.

Repo Guard reads the whole owner through the GitHub REST API and answers 19 questions for every repository, with a link to the exact setting or line of YAML behind each answer.

## What it does

- **19 checks** across branch protection and rulesets, required reviews, force-push and deletion, secret scanning and push protection, Dependabot alerts, security updates and open critical alerts, the default `GITHUB_TOKEN` permission, `pull_request_target` workflows that check out pull request code, third-party actions not pinned to a commit SHA, workflows without a `permissions:` block, LICENSE, SECURITY.md, CODEOWNERS, stale repositories, outside collaborators with admin, private forks and unused wikis.
- **Honest without a token.** Public data answers 11 checks. Settings that GitHub only shows to admins are marked "needs token" and left out of the score instead of being failed or guessed.
- **Scores and grades** per repository and for the owner, weighted by severity, with coverage shown next to the score.
- **Findings with the fix.** Every failing result explains why it matters, gives numbered fix steps, links GitHub's documentation and maps to SOC 2, ISO 27001:2022 and NIST SSDF controls.
- **Exports:** SARIF 2.1.0 for GitHub code scanning, Markdown for a pull request or job summary, JSON, and a print layout.
- **Web app:** demo audit of a fictional clinic group by default, or scan any owner live from the browser. The token stays in page memory.
- **CLI:** `npx github:Afthab-IN/repo-guard <owner>` with table, JSON, SARIF and Markdown output, `--fail-on` exit codes and a GitHub Action example.

![The patient-portal-web repository: grade F, with the critical pull_request_target finding linked to line 13 of preview.yml](docs/screenshots/repository.png)

![Every check against every repository, as a matrix of pass, fail, needs token and not applicable marks](docs/screenshots/matrix.png)

## The demo data

The default view is a recorded audit of **Cedarline Health** (`cedarline-health`), a fictional group of nine outpatient clinics. Its 16 repositories were designed so that every check has a pass, a fail and an edge case somewhere: a `pull_request_target` workflow that checks out the pull request head, Dependabot alerts across two pages of results, an outside collaborator from a billing vendor with admin, an empty repository, an archived one, a fork, a stale kiosk app and wikis with no pages. All names, people, advisories and commit SHAs are invented.

## How it works

```mermaid
flowchart LR
  subgraph Front ends
    W[Web app<br/>React, browser fetch]
    C[CLI<br/>Node 20, global fetch]
  end
  subgraph "src/core (pure TypeScript)"
    G[GitHubClient<br/>pagination, rate limits, retries]
    F[collect<br/>facts per repository]
    E[evaluate<br/>19 checks]
    S[score]
    O[format<br/>table, Markdown, SARIF]
  end
  W --> G
  C --> G
  G -->|api.github.com| F --> E --> S --> O
```

- **One engine.** `src/core` has no DOM and no Node APIs; the fetch function is injected. A separate TypeScript project (`tsconfig.core.json`, ES lib only) and an ESLint rule that bans `window`, `document`, `process` and `fetch` in that folder keep it that way.
- **Facts, then verdicts.** Collection turns each API answer into a fact that is one of: known, absent, needs a token, no access, or error. Evaluation only reads facts, so "the token cannot see this" is never confused with "this is off".
- **Workflows are parsed, not grepped.** Each `.github/workflows/*.yml` is read with a YAML 1.2 parser (so `on:` stays a key) and line numbers come from the parse tree. Evidence links point at the exact line.
- **Rate limits.** Every response updates the remaining quota, shown in the UI and CLI. When the quota runs out the client waits for the reset if it is close (up to a minute) or stops and returns a partial report marked incomplete, with the reset time. Secondary limits honour `Retry-After`; bare 429s back off exponentially; 5xx answers retry twice. Pagination follows `Link: rel="next"` and refuses links to any other host.
- **404 versus no permission.** GitHub answers 404 both for "not configured" and "you cannot see this". Repo Guard only asks admin-only endpoints when the repository reports admin permission, and reads each endpoint's 404 in context (for example "Branch not protected" from the protection endpoint is a fail, not an error).

### Scoring

| Severity | Weight |
| -------- | ------ |
| Critical | 10     |
| High     | 6      |
| Medium   | 3      |
| Low      | 1      |

A repository's score is the weighted share of its answered checks that pass. Checks that need a token, or that the token cannot read, are left out and shown as coverage instead. Any critical failure caps the repository at 59 (grade F). Grades: A 90+, B 80+, C 70+, D 60+, F below 60. The owner's score is the average of its repositories.

Two checks escalate to critical: open critical Dependabot alerts (RG008) and a `pull_request_target` workflow that checks out the pull request head (RG010).

## Checks and framework mapping

| ID    | Check                                           | Severity | Token | Controls                                             |
| ----- | ----------------------------------------------- | -------- | ----- | ---------------------------------------------------- |
| RG001 | Default branch is protected                     | high     | no    | SOC 2 CC8.1; ISO 27001 A.8.32, A.8.4; NIST SSDF PS.1 |
| RG002 | Pull requests need an approving review          | high     | no    | SOC 2 CC8.1; ISO 27001 A.8.32; NIST SSDF PW.7        |
| RG003 | Force pushes and branch deletion are blocked    | high     | no    | SOC 2 CC8.1; ISO 27001 A.8.32; NIST SSDF PS.2        |
| RG004 | Secret scanning is on                           | high     | yes   | SOC 2 CC6.1, CC7.1; ISO 27001 A.5.17; NIST SSDF PS.1 |
| RG005 | Push protection blocks secrets before they land | medium   | yes   | SOC 2 CC6.1; ISO 27001 A.5.17; NIST SSDF PS.1        |
| RG006 | Dependabot alerts are on                        | high     | yes   | SOC 2 CC7.1; ISO 27001 A.8.8; NIST SSDF RV.1         |
| RG007 | Dependabot security updates are on              | medium   | yes   | SOC 2 CC7.1; ISO 27001 A.8.8; NIST SSDF RV.2         |
| RG008 | No open critical or high Dependabot alerts      | high     | yes   | SOC 2 CC7.1; ISO 27001 A.8.8; NIST SSDF RV.2         |
| RG009 | Default GITHUB_TOKEN is read-only               | high     | yes   | SOC 2 CC6.1, CC6.3; ISO 27001 A.8.2; NIST SSDF PO.5  |
| RG010 | No risky pull_request_target workflows          | high     | no    | SOC 2 CC8.1; ISO 27001 A.8.25; NIST SSDF PO.5        |
| RG011 | Third-party actions are pinned to a commit SHA  | medium   | no    | SOC 2 CC9.2; ISO 27001 A.5.21; NIST SSDF PW.4        |
| RG012 | Workflows declare their token permissions       | medium   | no    | SOC 2 CC6.1; ISO 27001 A.8.2; NIST SSDF PO.5         |
| RG013 | Public repository has a LICENSE                 | low      | no    | ISO 27001 A.5.32                                     |
| RG014 | Public repository has a security policy         | low      | no    | SOC 2 CC2.3; ISO 27001 A.6.8; NIST SSDF RV.1         |
| RG015 | CODEOWNERS names who reviews what               | low      | no    | SOC 2 CC8.1; ISO 27001 A.5.2                         |
| RG016 | Repository is active or archived                | low      | no    | SOC 2 CC6.1; ISO 27001 A.5.9                         |
| RG017 | No outside collaborator has admin               | high     | yes   | SOC 2 CC6.2, CC6.3; ISO 27001 A.5.18, A.8.2          |
| RG018 | Private repository cannot be forked             | medium   | yes   | SOC 2 CC6.1; ISO 27001 A.8.12                        |
| RG019 | Wiki is off when nobody uses it                 | low      | no    | ISO 27001 A.8.9                                      |

The mapping shows which control a check produces evidence for. It is a starting point for an auditor conversation, not a certification. RG017 and RG018 apply to organisations only. RG019 needs the CLI to tell an empty wiki from a used one; the browser cannot see that and says so.

## Command line

Needs Node.js 20 or newer. No install step and no runtime dependencies:

```sh
# Public data only
npx github:Afthab-IN/repo-guard my-org

# With a token from the GitHub CLI, as Markdown
GITHUB_TOKEN=$(gh auth token) npx github:Afthab-IN/repo-guard my-org --format md > report.md

# SARIF for code scanning, exit 1 on any high or critical finding
npx github:Afthab-IN/repo-guard my-org --format sarif --output repo-guard.sarif --fail-on high
```

| Option                                  | What it does                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--token <t>`                           | GitHub token. Prefer `GITHUB_TOKEN` or `GH_TOKEN` in the environment so it stays out of shell history |
| `-f, --format <f>`                      | `table` (default), `json`, `sarif` or `md`                                                            |
| `-o, --output <file>`                   | Write the report to a file instead of stdout                                                          |
| `--summary-md <file>`                   | Also append a Markdown summary, for example `$GITHUB_STEP_SUMMARY`                                    |
| `--fail-on <severity>`                  | Exit 1 if any finding is at or above `critical`, `high`, `medium` or `low`                            |
| `--repo <name>`                         | Only these repositories (repeat, or comma separated)                                                  |
| `--limit <n>`                           | At most n repositories                                                                                |
| `--include-forks`, `--include-archived` | Skipped by default                                                                                    |
| `--concurrency <n>`                     | Parallel repositories, 1 to 8 (default 4)                                                             |
| `--no-wiki-probe`                       | Do not check whether wikis have pages                                                                 |
| `--no-color`, `-q`                      | Plain output, no progress line                                                                        |

Exit codes: `0` finished and nothing at or above `--fail-on`; `1` findings at or above `--fail-on`; `2` usage error, unknown owner or bad token; `3` the audit stopped early (rate limit, network) and the report is partial.

### GitHub Action

[`examples/repo-guard.yml`](examples/repo-guard.yml) runs weekly, uploads SARIF to code scanning, writes a job summary and fails on high findings. Its own actions are pinned to commit SHAs and its permissions are read-only plus `security-events: write`. The core of it:

```yaml
name: Repo Guard
on:
  schedule:
    - cron: '17 6 * * 1'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  audit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    env:
      OWNER: ${{ github.repository_owner }}
    steps:
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
        with:
          node-version: 22
      - name: Audit
        env:
          GITHUB_TOKEN: ${{ secrets.REPO_GUARD_TOKEN }}
        run: >
          npx --yes github:Afthab-IN/repo-guard "$OWNER"
          --format sarif --output repo-guard.sarif
          --summary-md "$GITHUB_STEP_SUMMARY" --fail-on high
      - uses: github/codeql-action/upload-sarif@51f77329afa6477de8c49fc9c7046c15b9a4e79d # v3.29.5
        if: ${{ !cancelled() && hashFiles('repo-guard.sarif') != '' }}
        with:
          sarif_file: repo-guard.sarif
          category: repo-guard
```

### Token

Use a fine-grained personal access token, read-only, for the owner you audit:

- Repository permissions: **Administration** read, **Contents** read, **Dependabot alerts** read, **Metadata** read.
- Organization permissions: **Administration** read (for the organisation settings and outside collaborators).

The workflow's own `GITHUB_TOKEN` cannot see other repositories' settings, so the Action reads `REPO_GUARD_TOKEN` from the repository secrets.

![The CLI and CI page: commands, the current report as the terminal prints it, exit codes and the workflow](docs/screenshots/cli-and-ci.png)

## Run it locally

```sh
pnpm install
pnpm dev            # http://localhost:5403
pnpm build          # web app to dist/, CLI to dist-cli/
node dist-cli/repo-guard.js --help
```

Other scripts: `pnpm preview`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm screenshots`, `pnpm fixtures` (rebuilds the recorded API answers) and `pnpm demo` (rebuilds the demo report from them).

## Tests

- **Unit (Vitest, 142 tests)** run against recorded GitHub API answers for Cedarline Health with a mocked fetch, never the network. They cover every check's pass, fail and needs-token paths, scoring and the critical cap, workflow parsing, SARIF structure (schema, rule ids, levels, security-severity, locations, fingerprints), Markdown output, the table, CLI arguments and exit codes, token precedence and that the token never appears in any output, pagination (Link and cursor), primary and secondary rate limits, retries, abort and partial reports. One test checks that the bundled demo report equals a fresh run over the fixtures.
- **End to end (Playwright, 8 tests)** run against the production build with the production headers: every page under the CSP with no console errors and no requests to other hosts in demo mode, repository and matrix navigation, findings filters, SARIF, Markdown and JSON downloads, a live scan with and without a token served from the same fixtures, unknown owner and rate-limit errors, the token absent from storage and URLs, and no sideways scrolling at 375px.

## Security notes

- **The token lives only in React state.** It is never written to localStorage, sessionStorage, cookies or IndexedDB, never put in a URL, never logged, and is gone when the tab closes or reloads. The scan page says so next to the field, and the end-to-end test checks storage and URLs after a live scan.
- **The browser talks to GitHub directly.** There is no Repo Guard server. The Content Security Policy only allows `connect-src 'self' https://api.github.com`, and requests go out with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`.
- **Strict headers** in `vercel.json`: no inline scripts or styles, `frame-ancestors 'none'`, `object-src 'none'`, HSTS, `nosniff`, `no-referrer`, a locked-down Permissions-Policy, COOP and CORP. Fonts are self-hosted.
- **Read-only.** Repo Guard only sends GET and HEAD requests. It never changes a setting.
- **CLI tokens:** `--token` works but the CLI warns that it lands in shell history; `GITHUB_TOKEN` or `GH_TOKEN` is preferred. The token is sent only to `api.github.com`; pagination links to other hosts are refused.
- **This repository follows its own checks:** CI actions pinned to commit SHAs, `permissions: contents: read`, no `pull_request_target`.

## Built by

Built by [Syed Afthab](https://afthab-in.github.io/). MIT licensed.
