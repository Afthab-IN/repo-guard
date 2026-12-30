/**
 * Orchestrates a full audit: resolve the owner, list repositories, collect facts per repository with
 * a small concurrency pool, evaluate, score and summarise. Stops cleanly (with a partial report marked
 * incomplete) when the rate limit runs out or the caller cancels.
 */
import { collectRepoFacts, type ApiRepo } from './collect';
import { evaluateRepo } from './evaluate';
import {
  AbortedError,
  GitHubClient,
  NetworkError,
  RateLimitError,
  type AbortSignalLike,
  type FetchLike,
  type Sleep,
  type WaitEvent,
} from './github';
import { gradeFor, scoreResults, summarize } from './score';
import type { AuditReport, OrgSettings, RateLimitSnapshot, RepoReport, SkippedRepo } from './types';

export const VERSION = '1.0.0';

export class OwnerNotFoundError extends Error {
  constructor(owner: string) {
    super(`No GitHub user or organisation called "${owner}".`);
    this.name = 'OwnerNotFoundError';
  }
}

export class BadTokenError extends Error {
  constructor() {
    super('GitHub rejected the token (401). Check that it is current and copied in full.');
    this.name = 'BadTokenError';
  }
}

export interface AuditProgress {
  phase: 'owner' | 'listing' | 'repos' | 'done';
  total: number;
  done: number;
  current: string | null;
  requests: number;
  rateLimit: RateLimitSnapshot | null;
  waiting: WaitEvent | null;
}

export interface AuditOptions {
  owner: string;
  token?: string | undefined;
  fetch: FetchLike;
  includeForks?: boolean;
  includeArchived?: boolean;
  limit?: number | null;
  /** Only audit these repository names (case-insensitive). */
  repos?: string[];
  concurrency?: number;
  now?: Date;
  signal?: AbortSignalLike | undefined;
  sleep?: Sleep;
  maxWaitSeconds?: number;
  onProgress?: (p: AuditProgress) => void;
  probeWiki?: (owner: string, repo: string) => Promise<boolean | null>;
  userAgent?: string;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export function isValidOwner(owner: string): boolean {
  return OWNER_RE.test(owner);
}

export async function runAudit(opts: AuditOptions): Promise<AuditReport> {
  const owner = opts.owner.trim();
  if (!isValidOwner(owner)) throw new Error(`"${owner}" is not a valid GitHub user or organisation name.`);
  const now = opts.now ?? new Date();
  let waiting: WaitEvent | null = null;
  const progress: AuditProgress = {
    phase: 'owner',
    total: 0,
    done: 0,
    current: null,
    requests: 0,
    rateLimit: null,
    waiting: null,
  };
  const client = new GitHubClient({
    fetch: opts.fetch,
    token: opts.token,
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    ...(opts.maxWaitSeconds !== undefined ? { maxWaitSeconds: opts.maxWaitSeconds } : {}),
    ...(opts.userAgent ? { userAgent: opts.userAgent } : {}),
    signal: opts.signal,
    now: () => now.getTime() + (Date.now() - startedAt),
    onWait: (e) => {
      waiting = e;
      emit();
      waiting = null;
    },
    onRateLimit: () => emit(),
  });
  const startedAt = Date.now();
  function emit() {
    progress.requests = client.requests;
    progress.rateLimit = client.rateLimit;
    progress.waiting = waiting;
    opts.onProgress?.({ ...progress });
  }

  // 1. Owner
  emit();
  const user = await client.get(`/users/${encodeURIComponent(owner)}`);
  if (user.status === 404) throw new OwnerNotFoundError(owner);
  if (user.status === 401) throw new BadTokenError();
  if (user.status !== 200)
    throw new NetworkError(`GitHub answered HTTP ${user.status} for /users/${owner}: ${user.message}`);
  const u = user.data as { login: string; type: string; html_url: string; name?: string | null };
  const ownerType: 'User' | 'Organization' = u.type === 'Organization' ? 'Organization' : 'User';

  let viewer: string | null = null;
  if (opts.token) {
    const me = await client.get('/user');
    if (me.status === 401) throw new BadTokenError();
    if (me.status === 200) viewer = (me.data as { login: string }).login;
  }

  let org: OrgSettings | null = null;
  if (ownerType === 'Organization') {
    org = { membersCanForkPrivateRepos: null, twoFactorRequired: null, defaultRepoPermission: null };
    if (opts.token) {
      const o = await client.get(`/orgs/${encodeURIComponent(u.login)}`);
      if (o.status === 200) {
        const d = o.data as {
          members_can_fork_private_repositories?: boolean;
          two_factor_requirement_enabled?: boolean;
          default_repository_permission?: string;
        };
        org = {
          membersCanForkPrivateRepos: d.members_can_fork_private_repositories ?? null,
          twoFactorRequired: d.two_factor_requirement_enabled ?? null,
          defaultRepoPermission: d.default_repository_permission ?? null,
        };
      }
    }
  }

  // 2. Repositories
  progress.phase = 'listing';
  emit();
  const listPath =
    ownerType === 'Organization'
      ? `/orgs/${encodeURIComponent(u.login)}/repos?type=all&per_page=100&sort=full_name`
      : viewer && viewer.toLowerCase() === u.login.toLowerCase()
        ? '/user/repos?affiliation=owner&visibility=all&per_page=100&sort=full_name'
        : `/users/${encodeURIComponent(u.login)}/repos?type=owner&per_page=100&sort=full_name`;
  const listed = await client.paginate<ApiRepo>(listPath);
  if (listed.status !== 200) {
    throw new NetworkError(
      `Could not list repositories (HTTP ${listed.status}${listed.message ? `: ${listed.message}` : ''}).`,
    );
  }
  const all = [...listed.items].sort((a, b) => a.name.localeCompare(b.name));

  const skipped: SkippedRepo[] = [];
  const wanted = new Set((opts.repos ?? []).map((r) => r.toLowerCase()));
  let selected: ApiRepo[] = [];
  for (const r of all) {
    if (wanted.size > 0 && !wanted.has(r.name.toLowerCase())) {
      skipped.push({ name: r.name, reason: 'filter' });
    } else if (r.fork && !opts.includeForks) {
      skipped.push({ name: r.name, reason: 'fork' });
    } else if (r.archived && !opts.includeArchived) {
      skipped.push({ name: r.name, reason: 'archived' });
    } else {
      selected.push(r);
    }
  }
  if (opts.limit && selected.length > opts.limit) {
    for (const r of selected.slice(opts.limit)) skipped.push({ name: r.name, reason: 'limit' });
    selected = selected.slice(0, opts.limit);
  }

  let incomplete: AuditReport['incomplete'] = null;
  const handleStop = (err: unknown): boolean => {
    if (err instanceof RateLimitError) {
      const at = err.resetAt ? ` The quota resets at ${err.resetAt.toISOString()}.` : '';
      incomplete = { reason: 'rate-limit', message: `${err.message}${at}` };
      return true;
    }
    if (err instanceof AbortedError) {
      incomplete = { reason: 'aborted', message: err.message };
      return true;
    }
    if (err instanceof NetworkError) {
      incomplete = { reason: 'error', message: err.message };
      return true;
    }
    return false;
  };

  // Organisation-wide SECURITY.md lives in the public `.github` repository.
  let inheritedSecurityPolicy: string | null = null;
  const dotGithub = all.find((r) => r.name === '.github' && !r.private);
  if (dotGithub) {
    try {
      const t = await client.get(
        `/repos/${encodeURIComponent(u.login)}/.github/git/trees/${encodeURIComponent(dotGithub.default_branch ?? 'main')}?recursive=1`,
      );
      if (t.status === 200) {
        const paths = ((t.data as { tree?: { path: string }[] }).tree ?? []).map((x) => x.path);
        const hit = paths.find((p) => /^(\.github\/|docs\/)?security\.md$/i.test(p));
        if (hit) inheritedSecurityPolicy = `${u.login}/.github/${hit}`;
      }
    } catch (err) {
      if (!handleStop(err)) throw err;
    }
  }

  // 3. Per-repository collection
  progress.phase = 'repos';
  progress.total = selected.length;
  emit();
  const reports: (RepoReport | null)[] = new Array<RepoReport | null>(selected.length).fill(null);
  let cursor = 0;
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 8));

  async function worker() {
    while (!incomplete && cursor < selected.length) {
      const index = cursor++;
      const raw = selected[index] as ApiRepo;
      progress.current = raw.name;
      emit();
      try {
        const facts = await collectRepoFacts(
          { client, ownerLogin: u.login, ownerType, now, inheritedSecurityPolicy, probeWiki: opts.probeWiki },
          raw,
        );
        const results = evaluateRepo(facts);
        const { score, coverage } = scoreResults(results);
        const r = facts.repo;
        reports[index] = {
          name: r.name,
          fullName: r.fullName,
          url: r.url,
          visibility: r.visibility,
          defaultBranch: r.defaultBranch,
          archived: r.archived,
          fork: r.fork,
          pushedAt: r.pushedAt,
          language: r.language,
          description: r.description,
          score,
          grade: gradeFor(score),
          coverage: Math.round(coverage * 1000) / 1000,
          results,
        };
        progress.done += 1;
        emit();
      } catch (err) {
        if (!handleStop(err)) throw err;
      }
    }
  }
  if (!incomplete) await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, worker));

  const repos = reports.filter((r): r is RepoReport => r !== null);
  selected.forEach((r, i) => {
    if (reports[i] === null) skipped.push({ name: r.name, reason: 'not-reached' });
  });

  progress.phase = 'done';
  progress.current = null;
  emit();

  return {
    schemaVersion: 1,
    tool: { name: 'repo-guard', version: VERSION },
    owner: { login: u.login, type: ownerType, url: u.html_url, name: u.name ?? null },
    generatedAt: now.toISOString(),
    authenticated: Boolean(opts.token),
    viewer,
    options: {
      includeForks: Boolean(opts.includeForks),
      includeArchived: Boolean(opts.includeArchived),
      limit: opts.limit ?? null,
      repos: opts.repos ?? [],
    },
    org,
    rateLimit: client.rateLimit,
    requests: client.requests,
    incomplete,
    repos,
    skipped,
    summary: summarize(repos),
  };
}
