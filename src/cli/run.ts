/**
 * The CLI as a function: arguments, environment and I/O in, exit code out. main.ts wires it to the
 * real process; tests call it with a recorded-fixture fetch.
 */
import {
  BadTokenError,
  OwnerNotFoundError,
  VERSION,
  atOrAbove,
  failingFindings,
  formatReport,
  isValidOwner,
  runAudit,
  type AuditProgress,
  type FetchLike,
} from '../core';
import { HELP, UsageError, parseArgs } from './args';

export const EXIT = { ok: 0, findings: 1, usage: 2, incomplete: 3 } as const;

export interface CliIO {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  fetch: FetchLike;
  env: Record<string, string | undefined>;
  /** True when standard error is an interactive terminal (progress line and colour). */
  isTTY: boolean;
  writeFile?: (path: string, data: string) => Promise<void>;
  appendFile?: (path: string, data: string) => Promise<void>;
  probeWiki?: (owner: string, repo: string) => Promise<boolean | null>;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
}

function progressLine(p: AuditProgress): string {
  const quota = p.rateLimit ? `  quota ${p.rateLimit.remaining}/${p.rateLimit.limit}` : '';
  if (p.waiting) {
    return `waiting ${p.waiting.seconds}s for the GitHub rate limit (${p.waiting.reason})${quota}`;
  }
  if (p.phase === 'owner') return 'looking up owner...';
  if (p.phase === 'listing') return `listing repositories...${quota}`;
  if (p.phase === 'repos') return `[${p.done}/${p.total}] ${p.current ?? ''}${quota}`;
  return '';
}

export async function runCli(argv: string[], io: CliIO): Promise<number> {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`repo-guard: ${err.message}\n`);
      return EXIT.usage;
    }
    throw err;
  }
  if (args.help) {
    io.stdout(HELP);
    return EXIT.ok;
  }
  if (args.version) {
    io.stdout(`${VERSION}\n`);
    return EXIT.ok;
  }
  if (!args.owner) {
    io.stderr('repo-guard: give a GitHub user or organisation to audit, for example: repo-guard my-org\n');
    io.stderr('Run with --help for all options.\n');
    return EXIT.usage;
  }
  if (!isValidOwner(args.owner)) {
    io.stderr(`repo-guard: "${args.owner}" is not a valid GitHub user or organisation name.\n`);
    return EXIT.usage;
  }

  const token = args.token ?? io.env.GITHUB_TOKEN ?? io.env.GH_TOKEN ?? null;
  const showProgress = io.isTTY && !args.quiet;
  const color = args.color ?? (io.isTTY && !io.env.NO_COLOR && args.output === null);
  if (!args.quiet) {
    if (args.tokenFromFlag) {
      io.stderr('note: --token is visible in shell history and process lists. GITHUB_TOKEN is safer.\n');
    } else if (!token) {
      io.stderr(
        'note: no token. Public data only, 60 API requests an hour; settings checks will show "needs token".\n',
      );
    }
  }

  let lastLen = 0;
  const onProgress = (p: AuditProgress) => {
    const line = progressLine(p);
    if (showProgress) {
      io.stderr('\r' + line.padEnd(lastLen));
      lastLen = line.length;
    } else if (p.waiting && !args.quiet) {
      io.stderr(line + '\n');
    }
  };

  let report;
  try {
    report = await runAudit({
      owner: args.owner,
      token: token ?? undefined,
      fetch: io.fetch,
      includeForks: args.includeForks,
      includeArchived: args.includeArchived,
      limit: args.limit,
      repos: args.repos,
      concurrency: token ? args.concurrency : Math.min(args.concurrency, 2),
      onProgress,
      userAgent: `repo-guard/${VERSION}`,
      ...(args.wikiProbe && io.probeWiki ? { probeWiki: io.probeWiki } : {}),
      ...(io.sleep ? { sleep: io.sleep } : {}),
      ...(io.now ? { now: io.now } : {}),
    });
  } catch (err) {
    if (showProgress) io.stderr('\r' + ''.padEnd(lastLen) + '\r');
    const known = err instanceof OwnerNotFoundError || err instanceof BadTokenError;
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`repo-guard: ${known ? '' : 'audit failed: '}${message}\n`);
    return EXIT.incomplete;
  }
  if (showProgress) io.stderr('\r' + ''.padEnd(lastLen) + '\r');

  const text = formatReport(report, args.format, color);
  if (args.output) {
    if (!io.writeFile) throw new Error('No file writer available.');
    await io.writeFile(args.output, text);
    if (!args.quiet) io.stderr(`Wrote ${args.format} report to ${args.output}\n`);
  } else {
    io.stdout(text);
  }

  if (args.summaryMd) {
    if (!io.appendFile) throw new Error('No file writer available.');
    await io.appendFile(args.summaryMd, formatReport(report, 'md'));
  }

  if (report.incomplete) {
    io.stderr(`repo-guard: incomplete audit. ${report.incomplete.message}\n`);
    return EXIT.incomplete;
  }
  if (args.failOn !== 'none') {
    const threshold = args.failOn;
    const hits = failingFindings(report).filter((f) => atOrAbove(f.result.severity, threshold));
    if (hits.length > 0) {
      if (!args.quiet)
        io.stderr(
          `repo-guard: ${hits.length} finding${hits.length > 1 ? 's' : ''} at or above ${threshold}.\n`,
        );
      return EXIT.findings;
    }
  }
  return EXIT.ok;
}
