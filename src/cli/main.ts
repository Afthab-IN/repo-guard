/**
 * Node entry point. Uses only Node built-ins (global fetch from Node 20+, fs/promises), so the
 * installed CLI has zero runtime dependencies.
 */
import { appendFile, writeFile } from 'node:fs/promises';
import type { FetchLike } from '../core';
import { runCli } from './run';

const major = Number(process.versions.node.split('.')[0]);
if (major < 20) {
  process.stderr.write(`repo-guard needs Node.js 20 or newer (found ${process.versions.node}).\n`);
  process.exit(3);
}

/**
 * The REST API cannot say whether a wiki has pages. github.com can: an empty wiki redirects
 * anonymous visitors back to the repository. One HEAD request, no API quota used.
 */
async function probeWiki(owner: string, repo: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://github.com/${owner}/${repo}/wiki`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'repo-guard' },
    });
    if (res.status === 200) return true;
    if (res.status === 301 || res.status === 302) return false;
    return null;
  } catch {
    return null;
  }
}

const code = await runCli(process.argv.slice(2), {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  fetch: globalThis.fetch as unknown as FetchLike,
  env: process.env,
  isTTY: Boolean(process.stderr.isTTY),
  writeFile: (path, data) => writeFile(path, data, 'utf8'),
  appendFile: (path, data) => appendFile(path, data, 'utf8'),
  probeWiki,
});
process.exitCode = code;
