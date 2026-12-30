import { FORMATS, type OutputFormat, type Severity } from '../core';

export type FailOn = Severity | 'none';

export interface CliArgs {
  owner: string | null;
  token: string | null;
  tokenFromFlag: boolean;
  format: OutputFormat;
  failOn: FailOn;
  output: string | null;
  summaryMd: string | null;
  repos: string[];
  limit: number | null;
  includeForks: boolean;
  includeArchived: boolean;
  concurrency: number;
  color: boolean | null;
  quiet: boolean;
  wikiProbe: boolean;
  help: boolean;
  version: boolean;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

const FAIL_ON: readonly FailOn[] = ['critical', 'high', 'medium', 'low', 'none'];

export const HELP = `repo-guard: audit a GitHub user's or organisation's repositories for security hygiene.

Usage
  npx github:Afthab-IN/repo-guard <owner> [options]

Options
  --token <token>         GitHub token. Prefer the GITHUB_TOKEN or GH_TOKEN environment variable,
                          so the token does not end up in your shell history.
  -f, --format <format>   table (default), json, sarif or md
  -o, --output <file>     Write the report to a file instead of standard output
  --summary-md <file>     Also append a Markdown report to this file (use "$GITHUB_STEP_SUMMARY")
  --fail-on <severity>    Exit 1 if any finding is at or above: critical, high, medium, low or none
                          (default none)
  --repo <name>           Only audit this repository. Repeat it, or separate names with commas.
  --limit <n>             Audit at most n repositories (useful without a token: 60 requests an hour)
  --include-forks         Also audit forks (skipped by default)
  --include-archived      Also audit archived repositories (skipped by default)
  --concurrency <n>       Repositories audited in parallel, 1 to 8 (default 4)
  --no-wiki-probe         Do not check github.com to see whether an enabled wiki has pages
  --no-color              Plain output (also honours NO_COLOR)
  -q, --quiet             No progress on standard error
  -h, --help              Show this help
  -v, --version           Show the version

Exit codes
  0  audit finished and nothing reached --fail-on
  1  audit finished and at least one finding reached --fail-on
  2  bad arguments
  3  the audit could not finish (owner not found, bad token, network error or rate limit)

Examples
  npx github:Afthab-IN/repo-guard my-org
  GITHUB_TOKEN=$(gh auth token) npx github:Afthab-IN/repo-guard my-org --format md > report.md
  npx github:Afthab-IN/repo-guard my-org --format sarif --output repo-guard.sarif --fail-on high
`;

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    owner: null,
    token: null,
    tokenFromFlag: false,
    format: 'table',
    failOn: 'none',
    output: null,
    summaryMd: null,
    repos: [],
    limit: null,
    includeForks: false,
    includeArchived: false,
    concurrency: 4,
    color: null,
    quiet: false,
    wikiProbe: true,
    help: false,
    version: false,
  };
  const rest = [...argv];
  const take = (flag: string, inline: string | undefined): string => {
    if (inline !== undefined) return inline;
    const v = rest.shift();
    if (v === undefined || (v.startsWith('-') && v.length > 1))
      throw new UsageError(`${flag} needs a value.`);
    return v;
  };
  while (rest.length > 0) {
    const raw = rest.shift() as string;
    if (raw === '--') {
      for (const r of rest.splice(0)) {
        if (args.owner)
          throw new UsageError(`Unexpected argument "${r}". Only one owner can be audited at a time.`);
        args.owner = r;
      }
      break;
    }
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    switch (flag) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '-v':
      case '--version':
        args.version = true;
        break;
      case '--token':
        args.token = take(flag, inline);
        args.tokenFromFlag = true;
        break;
      case '-f':
      case '--format': {
        const v = take(flag, inline) as OutputFormat;
        if (!FORMATS.includes(v)) throw new UsageError(`--format must be one of ${FORMATS.join(', ')}.`);
        args.format = v;
        break;
      }
      case '--fail-on': {
        const v = take(flag, inline) as FailOn;
        if (!FAIL_ON.includes(v)) throw new UsageError(`--fail-on must be one of ${FAIL_ON.join(', ')}.`);
        args.failOn = v;
        break;
      }
      case '-o':
      case '--output':
        args.output = take(flag, inline);
        break;
      case '--summary-md':
        args.summaryMd = take(flag, inline);
        break;
      case '--repo':
        args.repos.push(
          ...take(flag, inline)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        );
        break;
      case '--limit': {
        const n = Number(take(flag, inline));
        if (!Number.isInteger(n) || n < 1) throw new UsageError('--limit must be a whole number above 0.');
        args.limit = n;
        break;
      }
      case '--concurrency': {
        const n = Number(take(flag, inline));
        if (!Number.isInteger(n) || n < 1 || n > 8)
          throw new UsageError('--concurrency must be between 1 and 8.');
        args.concurrency = n;
        break;
      }
      case '--include-forks':
        args.includeForks = true;
        break;
      case '--include-archived':
        args.includeArchived = true;
        break;
      case '--no-wiki-probe':
        args.wikiProbe = false;
        break;
      case '--no-color':
        args.color = false;
        break;
      case '--color':
        args.color = true;
        break;
      case '-q':
      case '--quiet':
        args.quiet = true;
        break;
      default:
        if (raw.startsWith('-'))
          throw new UsageError(`Unknown option ${flag}. Run with --help for the list.`);
        if (args.owner)
          throw new UsageError(`Unexpected argument "${raw}". Only one owner can be audited at a time.`);
        args.owner = raw;
    }
  }
  return args;
}
