/**
 * A small GitHub REST client built on an injected fetch, so it runs in Node 20+, in the browser
 * and in tests (with a recorded-fixture fetch). It understands three GitHub behaviours that a naive
 * client gets wrong:
 *
 * 1. Pagination through the `Link: <...>; rel="next"` header.
 * 2. Primary rate limits (403 or 429 with `x-ratelimit-remaining: 0`, wait until `x-ratelimit-reset`)
 *    and secondary rate limits (403 or 429 with `retry-after`, wait that many seconds). Short waits are
 *    slept through; long ones raise a RateLimitError with the reset time so the caller can stop cleanly.
 * 3. A 403 that is NOT a rate limit is a permission answer, and is returned to the caller unchanged.
 */
import type { RateLimitSnapshot } from './types';

export interface HeadersLike {
  get(name: string): string | null;
}

export interface ResponseLike {
  status: number;
  headers: HeadersLike;
  text(): Promise<string>;
}

export interface RequestInitLike {
  method: string;
  headers: Record<string, string>;
  signal?: unknown;
}

export type FetchLike = (url: string, init: RequestInitLike) => Promise<ResponseLike>;

export interface AbortSignalLike {
  readonly aborted: boolean;
}

export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => {
    const g = globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => unknown };
    g.setTimeout(resolve, ms);
  });

export class RateLimitError extends Error {
  readonly resetAt: Date | null;
  constructor(message: string, resetAt: Date | null) {
    super(message);
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
  }
}

export class AbortedError extends Error {
  constructor() {
    super('The audit was cancelled.');
    this.name = 'AbortedError';
  }
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

export interface ApiResponse {
  status: number;
  /** Parsed JSON body, or null when the body is empty or not JSON. */
  data: unknown;
  /** Raw body text (used for raw file contents). */
  text: string;
  headers: HeadersLike;
  /** GitHub's `message` field on error responses. */
  message: string;
}

export interface WaitEvent {
  seconds: number;
  reason: 'primary-rate-limit' | 'secondary-rate-limit' | 'server-error';
  resetAt: Date | null;
}

export interface GitHubClientOptions {
  fetch: FetchLike;
  token?: string | undefined;
  baseUrl?: string;
  sleep?: Sleep;
  /** Longest single wait the client will sleep through before giving up. Default 60 seconds. */
  maxWaitSeconds?: number;
  /** Clock in milliseconds; injectable for tests. */
  now?: () => number;
  signal?: AbortSignalLike | undefined;
  onRateLimit?: (snapshot: RateLimitSnapshot) => void;
  onWait?: (event: WaitEvent) => void;
  /** Sent as User-Agent where the runtime allows it (browsers ignore it). */
  userAgent?: string;
  /** Upper bound on pages followed for a single paginated call. */
  maxPages?: number;
}

const MAX_RETRIES = 3;

export function parseRateLimit(headers: HeadersLike): RateLimitSnapshot | null {
  const limit = headers.get('x-ratelimit-limit');
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  if (limit === null || remaining === null || reset === null) return null;
  return {
    limit: Number(limit),
    remaining: Number(remaining),
    used: Number(headers.get('x-ratelimit-used') ?? Number(limit) - Number(remaining)),
    reset: Number(reset),
    resource: headers.get('x-ratelimit-resource') ?? 'core',
  };
}

/** Extracts the rel="next" URL from a GitHub Link header. */
export function nextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (m && m[2] === 'next') return m[1] ?? null;
  }
  return null;
}

function parseBody(text: string): { data: unknown; message: string } {
  if (!text) return { data: null, message: '' };
  try {
    const data: unknown = JSON.parse(text);
    const message =
      data && typeof data === 'object' && 'message' in data && typeof data.message === 'string'
        ? data.message
        : '';
    return { data, message };
  } catch {
    return { data: null, message: '' };
  }
}

export class GitHubClient {
  readonly authenticated: boolean;
  requests = 0;
  rateLimit: RateLimitSnapshot | null = null;

  private readonly opts: GitHubClientOptions;
  private readonly baseUrl: string;
  private readonly sleep: Sleep;
  private readonly maxWait: number;
  private readonly now: () => number;

  constructor(opts: GitHubClientOptions) {
    this.opts = opts;
    this.authenticated = Boolean(opts.token);
    this.baseUrl = (opts.baseUrl ?? 'https://api.github.com').replace(/\/$/, '');
    this.sleep = opts.sleep ?? defaultSleep;
    this.maxWait = opts.maxWaitSeconds ?? 60;
    this.now = opts.now ?? (() => Date.now());
  }

  private headers(accept: string): Record<string, string> {
    const h: Record<string, string> = {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (this.opts.userAgent) h['User-Agent'] = this.opts.userAgent;
    if (this.opts.token) h.Authorization = `Bearer ${this.opts.token}`;
    return h;
  }

  private url(pathOrUrl: string): string {
    if (/^https?:\/\//.test(pathOrUrl)) {
      // Only ever follow links that stay on the configured API host.
      if (!pathOrUrl.startsWith(this.baseUrl + '/')) {
        const host = /^https?:\/\/([^/]+)/.exec(pathOrUrl)?.[1] ?? 'unknown';
        throw new NetworkError(`Refusing to follow a link off the API host: ${host}`);
      }
      return pathOrUrl;
    }
    return this.baseUrl + (pathOrUrl.startsWith('/') ? pathOrUrl : '/' + pathOrUrl);
  }

  private checkAbort() {
    if (this.opts.signal?.aborted) throw new AbortedError();
  }

  private async wait(event: WaitEvent) {
    this.opts.onWait?.(event);
    await this.sleep(Math.max(0, event.seconds) * 1000);
    this.checkAbort();
  }

  /** GET a path. Returns every non-rate-limit response, including 403 and 404, for the caller to classify. */
  async get(path: string, accept = 'application/vnd.github+json'): Promise<ApiResponse> {
    const url = this.url(path);
    let attempt = 0;
    for (;;) {
      this.checkAbort();
      let res: ResponseLike;
      try {
        this.requests += 1;
        res = await this.opts.fetch(url, {
          method: 'GET',
          headers: this.headers(accept),
          signal: this.opts.signal,
        });
      } catch (err) {
        this.checkAbort();
        throw new NetworkError(
          `Could not reach the GitHub API (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
      const snapshot = parseRateLimit(res.headers);
      if (snapshot) {
        this.rateLimit = snapshot;
        this.opts.onRateLimit?.(snapshot);
      }
      const text = await res.text();
      const { data, message } = parseBody(text);

      if (res.status === 403 || res.status === 429) {
        const retryAfter = res.headers.get('retry-after');
        const remaining = res.headers.get('x-ratelimit-remaining');
        if (retryAfter !== null) {
          const seconds = Number(retryAfter) || 60;
          const resetAt = new Date(this.now() + seconds * 1000);
          if (seconds > this.maxWait || attempt >= MAX_RETRIES) {
            throw new RateLimitError(
              `GitHub's secondary rate limit asked us to wait ${seconds} seconds.`,
              resetAt,
            );
          }
          attempt += 1;
          await this.wait({ seconds, reason: 'secondary-rate-limit', resetAt });
          continue;
        }
        if (remaining === '0') {
          const reset = Number(res.headers.get('x-ratelimit-reset') ?? 0);
          const resetAt = reset ? new Date(reset * 1000) : null;
          const seconds = reset ? Math.ceil(reset - this.now() / 1000) + 1 : this.maxWait + 1;
          if (seconds > this.maxWait || attempt >= MAX_RETRIES) {
            throw new RateLimitError(
              this.authenticated
                ? 'The token has used its GitHub API quota.'
                : 'The unauthenticated GitHub API quota (60 requests an hour) is used up. Add a token for 5,000 an hour.',
              resetAt,
            );
          }
          attempt += 1;
          await this.wait({ seconds, reason: 'primary-rate-limit', resetAt });
          continue;
        }
        if (res.status === 429) {
          if (attempt >= MAX_RETRIES) throw new RateLimitError('GitHub kept answering 429.', null);
          attempt += 1;
          await this.wait({ seconds: 2 ** attempt, reason: 'secondary-rate-limit', resetAt: null });
          continue;
        }
      }
      if (res.status >= 500 && attempt < 2) {
        attempt += 1;
        await this.wait({ seconds: 2 ** attempt, reason: 'server-error', resetAt: null });
        continue;
      }
      return { status: res.status, data, text, headers: res.headers, message };
    }
  }

  /**
   * GET every page of a list endpoint. Stops at the first non-200 page and returns its status, so a
   * permission error on page one is reported rather than thrown.
   */
  async paginate<T>(path: string): Promise<{ status: number; message: string; items: T[] }> {
    const items: T[] = [];
    let next: string | null = path;
    let pages = 0;
    const maxPages = this.opts.maxPages ?? 50;
    while (next) {
      const res = await this.get(next);
      if (res.status !== 200) return { status: res.status, message: res.message, items };
      if (Array.isArray(res.data)) items.push(...(res.data as T[]));
      pages += 1;
      if (pages >= maxPages) break;
      next = nextLink(res.headers.get('link'));
    }
    return { status: 200, message: '', items };
  }
}
