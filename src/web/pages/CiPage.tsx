import { Check, Copy } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import workflow from '../../../examples/repo-guard.yml?raw';
import { formatTable } from '../../core/format/table';
import { useReport } from '../state';

function CopyBlock({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code">
      <button
        type="button"
        className="btn btn--ghost btn--sm code__copy"
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          });
        }}
        aria-label={`Copy ${label}`}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre tabIndex={0} aria-label={label}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

const CLI = `# No install step: npm fetches, builds and runs it.
npx github:Afthab-IN/repo-guard my-org

# With a token from the GitHub CLI, as Markdown
GITHUB_TOKEN=$(gh auth token) npx github:Afthab-IN/repo-guard my-org --format md > report.md

# In CI: SARIF for code scanning, fail the job on high or critical findings
npx github:Afthab-IN/repo-guard my-org --format sarif --output repo-guard.sarif --fail-on high`;

export default function CiPage() {
  const { hash } = useLocation();
  const { report } = useReport();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);
  return (
    <div className="page page--narrow">
      <h1>CLI and CI</h1>
      <p className="lede">
        The web page and the command-line tool share one audit engine. The CLI needs Node.js 20 or newer and
        has no runtime dependencies.
      </p>

      <section className="stack" aria-labelledby="cli-h">
        <h2 id="cli-h">Run it from a terminal</h2>
        <CopyBlock code={CLI} label="CLI examples" />
        <p>
          Output formats: <code>table</code> (default), <code>json</code> (the same report this page reads),{' '}
          <code>sarif</code> (GitHub code scanning and other SARIF viewers) and <code>md</code>. The token is
          read from <code>--token</code>, <code>GITHUB_TOKEN</code> or <code>GH_TOKEN</code>; prefer the
          environment variables so it stays out of shell history.
        </p>
        {report && (
          <>
            <h3>The current report as the CLI prints it</h3>
            <CopyBlock
              code={formatTable(report, { maxFindings: 8 })}
              label="Terminal output for the current report"
            />
          </>
        )}
      </section>

      <section className="stack" aria-labelledby="exit-h">
        <h2 id="exit-h">Exit codes</h2>
        <table className="kv">
          <tbody>
            <tr>
              <th scope="row">0</th>
              <td>
                Audit finished and nothing reached <code>--fail-on</code> (default: none).
              </td>
            </tr>
            <tr>
              <th scope="row">1</th>
              <td>
                Audit finished and at least one finding is at or above the <code>--fail-on</code> severity.
              </td>
            </tr>
            <tr>
              <th scope="row">2</th>
              <td>Bad arguments.</td>
            </tr>
            <tr>
              <th scope="row">3</th>
              <td>
                The audit could not finish: owner not found, token rejected, network error or rate limit.
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="stack" aria-labelledby="action-h">
        <h2 id="action-h">Weekly GitHub Action</h2>
        <p>
          Save as <code>.github/workflows/repo-guard.yml</code>. It audits the whole organisation every
          Monday, writes the Markdown report to the job summary, uploads SARIF to the Security tab and fails
          on high findings. Its own actions are pinned to commit SHAs, as RG011 asks.
        </p>
        <CopyBlock code={workflow} label="GitHub Actions workflow" />
      </section>

      <section className="stack" aria-labelledby="token">
        <h2 id="token">Which token</h2>
        <p>
          Public data needs no token: branch protection, rulesets, workflow files, LICENSE, SECURITY.md,
          CODEOWNERS, staleness and wikis. Settings that only admins can see need one. Use a{' '}
          <strong>fine-grained, read-only</strong> token:
        </p>
        <table className="kv">
          <tbody>
            <tr>
              <th scope="row">Repository access</th>
              <td>All repositories of the organisation (or the ones to audit)</td>
            </tr>
            <tr>
              <th scope="row">Repository permissions</th>
              <td>Administration, Contents, Dependabot alerts, Metadata: Read-only</td>
            </tr>
            <tr>
              <th scope="row">Organisation permissions</th>
              <td>Administration: Read-only (for the private fork policy)</td>
            </tr>
          </tbody>
        </table>
        <p>
          Repo Guard only sends GET requests. A classic token also works (<code>repo</code> and{' '}
          <code>read:org</code>) but grants write access, so it is not recommended.
        </p>
      </section>
    </div>
  );
}
