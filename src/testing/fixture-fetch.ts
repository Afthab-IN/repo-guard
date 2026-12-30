/**
 * A fetch that answers from recorded GitHub API responses instead of the network. Used by the unit
 * tests, the demo-report builder and the browser end-to-end tests. Pure TypeScript, no Node APIs.
 */
import type { FetchLike, RequestInitLike, ResponseLike } from '../core/github';

export interface FixtureResponse {
  status: number;
  headers?: Record<string, string>;
  /** JSON body (serialised on the way out) or a raw string (file contents). */
  body?: unknown;
}

export interface FixtureRoute extends FixtureResponse {
  /** Optional different answer for requests made without a token. */
  anon?: FixtureResponse;
}

export interface FixtureSet {
  description: string;
  /** Keyed by "GET /path?query" exactly as the client requests it, relative to the API root. */
  routes: Record<string, FixtureRoute>;
}

export interface FixtureFetchOptions {
  baseUrl?: string;
  /** Starting quota; defaults to 5000 with a token, 60 without. */
  quota?: number;
  /** Epoch seconds for x-ratelimit-reset. */
  reset?: number;
}

export interface FixtureFetch extends FetchLike {
  calls: string[];
  misses: string[];
  /** True if any request carried an Authorization header. */
  sawAuth: () => boolean;
  /** Every Authorization header value seen (tests assert the token goes nowhere else). */
  authHeaders: string[];
}

export function headersOf(map: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower[name.toLowerCase()] ?? null };
}

export function makeResponse(r: FixtureResponse, extraHeaders: Record<string, string> = {}): ResponseLike {
  const body = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
  return {
    status: r.status,
    headers: headersOf({ ...extraHeaders, ...(r.headers ?? {}) }),
    text: async () => body,
  };
}

export function createFixtureFetch(set: FixtureSet, opts: FixtureFetchOptions = {}): FixtureFetch {
  const base = (opts.baseUrl ?? 'https://api.github.com').replace(/\/$/, '');
  const calls: string[] = [];
  const misses: string[] = [];
  const authHeaders: string[] = [];
  let used = 0;
  let auth = false;
  const fn = (async (url: string, init: RequestInitLike) => {
    const authed = Boolean(init.headers.Authorization);
    if (authed) {
      auth = true;
      authHeaders.push(init.headers.Authorization as string);
    }
    const path = url.startsWith(base) ? url.slice(base.length) : url;
    const key = `${init.method} ${path}`;
    calls.push(key);
    used += 1;
    const limit = opts.quota ?? (authed ? 5000 : 60);
    const rl = {
      'x-ratelimit-limit': String(authed ? 5000 : 60),
      'x-ratelimit-remaining': String(Math.max(0, limit - used)),
      'x-ratelimit-used': String(used),
      'x-ratelimit-reset': String(opts.reset ?? 1798468860),
      'x-ratelimit-resource': 'core',
    };
    const route = set.routes[key];
    if (!route) {
      misses.push(key);
      return makeResponse({ status: 404, body: { message: 'Not Found' } }, rl);
    }
    const answer = !authed && route.anon ? route.anon : route;
    return makeResponse(answer, rl);
  }) as FixtureFetch;
  fn.calls = calls;
  fn.misses = misses;
  fn.authHeaders = authHeaders;
  fn.sawAuth = () => auth;
  return fn;
}
