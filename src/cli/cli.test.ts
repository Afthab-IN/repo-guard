import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CedarlineFixture } from '../testing/cedarline';
import { createFixtureFetch, makeResponse } from '../testing/fixture-fetch';
import type { FetchLike } from '../core/github';
import { parseArgs, UsageError } from './args';
import { EXIT, runCli, type CliIO } from './run';

const fixture = JSON.parse(readFileSync('fixtures/cedarline-health.json', 'utf8')) as CedarlineFixture;
const NOW = new Date(fixture.recordedAt);

function io(over: Partial<CliIO> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const files = new Map<string, string>();
  const fetch = createFixtureFetch(fixture);
  const base: CliIO = {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    fetch,
    env: {},
    isTTY: false,
    writeFile: async (p, d) => {
      files.set(p, d);
    },
    appendFile: async (p, d) => {
      files.set(p, (files.get(p) ?? '') + d);
    },
    probeWiki: async (_o, repo) => fixture.wikiPages[repo] ?? null,
    sleep: async () => undefined,
    now: NOW,
    ...over,
  };
  return { io: base, out, err, files, fetch };
}

describe('parseArgs', () => {
  it('reads the owner and every option, in both --flag value and --flag=value forms', () => {
    const a = parseArgs([
      'cedarline-health',
      '--format=sarif',
      '--fail-on',
      'high',
      '--repo',
      'a,b',
      '--repo=c',
      '--limit',
      '5',
      '--include-forks',
      '--include-archived',
      '-o',
      'out.sarif',
      '--no-color',
      '-q',
      '--no-wiki-probe',
      '--concurrency=2',
    ]);
    expect(a).toMatchObject({
      owner: 'cedarline-health',
      format: 'sarif',
      failOn: 'high',
      repos: ['a', 'b', 'c'],
      limit: 5,
      includeForks: true,
      includeArchived: true,
      output: 'out.sarif',
      color: false,
      quiet: true,
      wikiProbe: false,
      concurrency: 2,
    });
  });

  it('rejects bad values and unknown flags', () => {
    expect(() => parseArgs(['x', '--format', 'xml'])).toThrow(UsageError);
    expect(() => parseArgs(['x', '--fail-on', 'severe'])).toThrow(UsageError);
    expect(() => parseArgs(['x', '--limit', '0'])).toThrow(UsageError);
    expect(() => parseArgs(['x', '--concurrency', '20'])).toThrow(UsageError);
    expect(() => parseArgs(['x', '--frmat', 'json'])).toThrow(/Unknown option --frmat/);
    expect(() => parseArgs(['x', 'y'])).toThrow(/Only one owner/);
    expect(() => parseArgs(['x', '--token'])).toThrow(/needs a value/);
    expect(() => parseArgs(['x', '--token', '--format'])).toThrow(/needs a value/);
  });
});

describe('runCli exit codes', () => {
  it('0 for --help and --version', async () => {
    const h = io();
    expect(await runCli(['--help'], h.io)).toBe(EXIT.ok);
    expect(h.out.join('')).toContain('Exit codes');
    const v = io();
    expect(await runCli(['--version'], v.io)).toBe(0);
    expect(v.out.join('')).toBe('1.0.0\n');
  });

  it('2 for usage errors, without touching the network', async () => {
    for (const argv of [[], ['--format', 'xml', 'x'], ['bad/owner'], ['-x']]) {
      const t = io();
      expect(await runCli(argv, t.io)).toBe(EXIT.usage);
      expect(t.fetch.calls).toEqual([]);
      expect(t.err.join('')).toMatch(/^repo-guard: /);
    }
  });

  it('0 when nothing reaches --fail-on (default none)', async () => {
    const t = io({ env: { GITHUB_TOKEN: 'ghp_fixture' } });
    expect(await runCli(['cedarline-health'], t.io)).toBe(EXIT.ok);
    expect(t.out.join('')).toContain('FINDINGS (60)');
  });

  it('1 when a finding reaches --fail-on, 0 when the threshold is above every finding', async () => {
    const high = io({ env: { GITHUB_TOKEN: 'ghp_fixture' } });
    expect(await runCli(['cedarline-health', '--fail-on', 'high', '-f', 'json'], high.io)).toBe(
      EXIT.findings,
    );
    expect(high.err.join('')).toContain('27 findings at or above high.');
    const only = io({ env: { GITHUB_TOKEN: 'ghp_fixture' } });
    expect(await runCli(['cedarline-health', '--repo', 'scheduling-api', '--fail-on', 'low'], only.io)).toBe(
      EXIT.ok,
    );
  });

  it('3 when the owner does not exist', async () => {
    const t = io();
    expect(await runCli(['no-such-owner'], t.io)).toBe(EXIT.incomplete);
    expect(t.err.join('')).toContain('No GitHub user or organisation called "no-such-owner".');
  });

  it('3 when the rate limit runs out mid-audit, and the partial report is still printed', async () => {
    const inner = createFixtureFetch(fixture);
    let n = 0;
    const fetch: FetchLike = async (url, init) =>
      ++n > 8
        ? makeResponse({
            status: 403,
            body: { message: 'API rate limit exceeded' },
            headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798468860' },
          })
        : inner(url, init);
    const t = io({ fetch });
    expect(await runCli(['cedarline-health', '--fail-on', 'none'], t.io)).toBe(EXIT.incomplete);
    expect(t.out.join('')).toContain('INCOMPLETE:');
    expect(t.err.join('')).toContain('incomplete audit');
  });
});

describe('runCli tokens', () => {
  it('prefers --token, then GITHUB_TOKEN, then GH_TOKEN', async () => {
    const a = io({ env: { GITHUB_TOKEN: 'from-env', GH_TOKEN: 'from-gh' } });
    await runCli(['cedarline-health', '--token', 'from-flag', '-q', '--repo', 'mdm-scripts'], a.io);
    expect(new Set(a.fetch.authHeaders)).toEqual(new Set(['Bearer from-flag']));
    const b = io({ env: { GITHUB_TOKEN: 'from-env', GH_TOKEN: 'from-gh' } });
    await runCli(['cedarline-health', '-q', '--repo', 'mdm-scripts'], b.io);
    expect(new Set(b.fetch.authHeaders)).toEqual(new Set(['Bearer from-env']));
    const c = io({ env: { GH_TOKEN: 'from-gh' } });
    await runCli(['cedarline-health', '-q', '--repo', 'mdm-scripts'], c.io);
    expect(new Set(c.fetch.authHeaders)).toEqual(new Set(['Bearer from-gh']));
  });

  it('never prints the token, and warns when it came from a flag', async () => {
    const t = io();
    await runCli(['cedarline-health', '--token', 'ghp_SECRETVALUE123', '-f', 'json'], t.io);
    const all = t.out.join('') + t.err.join('');
    expect(all).not.toContain('ghp_SECRETVALUE123');
    expect(t.err.join('')).toContain('--token is visible in shell history');
  });

  it('tells an unauthenticated user what they are missing', async () => {
    const t = io();
    expect(await runCli(['cedarline-health'], t.io)).toBe(0);
    expect(t.err.join('')).toContain('no token');
    expect(t.out.join('')).toContain('results need a token');
  });
});

describe('runCli output', () => {
  it('writes each format', async () => {
    const json = io({ env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '-f', 'json'], json.io);
    expect(JSON.parse(json.out.join('')).summary.repos).toBe(14);

    const sarif = io({ env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '-f', 'sarif'], sarif.io);
    expect(JSON.parse(sarif.out.join('')).version).toBe('2.1.0');

    const md = io({ env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '-f', 'md'], md.io);
    expect(md.out.join('')).toMatch(/^# Repo Guard report: cedarline-health/);
  });

  it('writes to --output and keeps stdout empty', async () => {
    const t = io({ env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '-f', 'sarif', '-o', 'repo-guard.sarif'], t.io);
    expect(t.out).toEqual([]);
    expect(JSON.parse(t.files.get('repo-guard.sarif') ?? '{}').runs).toHaveLength(1);
    expect(t.err.join('')).toContain('Wrote sarif report to repo-guard.sarif');
  });

  it('appends a Markdown summary alongside the main format (for $GITHUB_STEP_SUMMARY)', async () => {
    const t = io({ env: { GITHUB_TOKEN: 't' } });
    t.files.set('summary.md', '## Earlier step\n');
    const code = await runCli(
      [
        'cedarline-health',
        '-f',
        'sarif',
        '-o',
        'out.sarif',
        '--summary-md',
        'summary.md',
        '--fail-on',
        'critical',
      ],
      t.io,
    );
    expect(code).toBe(EXIT.findings);
    expect(t.files.get('summary.md')).toMatch(/^## Earlier step\n# Repo Guard report: cedarline-health/);
    expect(t.files.has('out.sarif')).toBe(true);
  });

  it('uses colour only on a terminal without NO_COLOR', async () => {
    const tty = io({ isTTY: true, env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '--repo', 'mdm-scripts'], tty.io);
    expect(tty.out.join('')).toContain('\u001b[');
    const noColor = io({ isTTY: true, env: { GITHUB_TOKEN: 't', NO_COLOR: '1' } });
    await runCli(['cedarline-health', '--repo', 'mdm-scripts'], noColor.io);
    expect(noColor.out.join('')).not.toContain('\u001b[');
  });

  it('shows a progress line on a terminal only', async () => {
    const tty = io({ isTTY: true, env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '--repo', 'mdm-scripts'], tty.io);
    expect(tty.err.join('')).toContain('[0/1] mdm-scripts');
    const pipe = io({ env: { GITHUB_TOKEN: 't' } });
    await runCli(['cedarline-health', '--repo', 'mdm-scripts'], pipe.io);
    expect(pipe.err.join('')).not.toContain('[0/1]');
  });
});
