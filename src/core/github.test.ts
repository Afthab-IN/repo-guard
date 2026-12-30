import { describe, expect, it } from 'vitest';
import { AbortedError, GitHubClient, NetworkError, RateLimitError, nextLink, parseRateLimit } from './github';
import type { FetchLike, RequestInitLike } from './github';
import { headersOf, makeResponse, type FixtureResponse } from '../testing/fixture-fetch';

/** A fetch that plays back a script of responses and records what was asked. */
function scripted(responses: FixtureResponse[]) {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    return makeResponse(next);
  };
  return { fetch, calls };
}

const NOW = Date.UTC(2026, 11, 28, 14, 0, 0);
const sleeps: number[] = [];
const fakeSleep = async (ms: number) => {
  sleeps.push(ms);
};

describe('nextLink', () => {
  it('finds rel="next" among several relations', () => {
    const link =
      '<https://api.github.com/orgs/x/repos?page=2>; rel="next", <https://api.github.com/orgs/x/repos?page=5>; rel="last"';
    expect(nextLink(link)).toBe('https://api.github.com/orgs/x/repos?page=2');
  });
  it('returns null on the last page or with no header', () => {
    expect(
      nextLink(
        '<https://api.github.com/x?page=1>; rel="prev", <https://api.github.com/x?page=1>; rel="first"',
      ),
    ).toBeNull();
    expect(nextLink(null)).toBeNull();
  });
});

describe('parseRateLimit', () => {
  it('reads the x-ratelimit headers', () => {
    const h = headersOf({
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '12',
      'x-ratelimit-used': '48',
      'x-ratelimit-reset': '1798468860',
      'x-ratelimit-resource': 'core',
    });
    expect(parseRateLimit(h)).toEqual({
      limit: 60,
      remaining: 12,
      used: 48,
      reset: 1798468860,
      resource: 'core',
    });
  });
  it('returns null when GitHub sent no quota headers', () => {
    expect(parseRateLimit(headersOf({}))).toBeNull();
  });
});

describe('GitHubClient', () => {
  it('sends the token only as a Bearer Authorization header, and the API version', async () => {
    const { fetch, calls } = scripted([{ status: 200, body: {} }]);
    const c = new GitHubClient({ fetch, token: 'tkn_123' });
    await c.get('/user');
    expect(calls[0]?.url).toBe('https://api.github.com/user');
    expect(calls[0]?.init.headers.Authorization).toBe('Bearer tkn_123');
    expect(calls[0]?.init.headers['X-GitHub-Api-Version']).toBe('2022-11-28');
    expect(calls[0]?.url).not.toContain('tkn_123');
  });

  it('sends no Authorization header without a token', async () => {
    const { fetch, calls } = scripted([{ status: 200, body: {} }]);
    await new GitHubClient({ fetch }).get('/users/x');
    expect(calls[0]?.init.headers.Authorization).toBeUndefined();
  });

  it('follows Link pagination across pages and concatenates items', async () => {
    const { fetch, calls } = scripted([
      {
        status: 200,
        body: [{ n: 1 }, { n: 2 }],
        headers: { link: '<https://api.github.com/orgs/x/repos?page=2>; rel="next"' },
      },
      {
        status: 200,
        body: [{ n: 3 }],
        headers: { link: '<https://api.github.com/orgs/x/repos?page=3>; rel="next"' },
      },
      { status: 200, body: [{ n: 4 }] },
    ]);
    const c = new GitHubClient({ fetch });
    const res = await c.paginate<{ n: number }>('/orgs/x/repos?per_page=2');
    expect(res.status).toBe(200);
    expect(res.items.map((i) => i.n)).toEqual([1, 2, 3, 4]);
    expect(calls.map((x) => x.url)).toEqual([
      'https://api.github.com/orgs/x/repos?per_page=2',
      'https://api.github.com/orgs/x/repos?page=2',
      'https://api.github.com/orgs/x/repos?page=3',
    ]);
    expect(c.requests).toBe(3);
  });

  it('returns a permission failure from page one instead of throwing', async () => {
    const { fetch } = scripted([
      { status: 403, body: { message: 'Resource not accessible by personal access token' } },
    ]);
    const res = await new GitHubClient({ fetch, token: 't' }).paginate('/repos/a/b/collaborators');
    expect(res).toEqual({
      status: 403,
      message: 'Resource not accessible by personal access token',
      items: [],
    });
  });

  it('refuses to follow a pagination link to another host', async () => {
    const { fetch } = scripted([
      { status: 200, body: [1], headers: { link: '<https://evil.example/steal?page=2>; rel="next"' } },
    ]);
    await expect(new GitHubClient({ fetch, token: 't' }).paginate('/x')).rejects.toThrow(NetworkError);
  });

  it('stops after maxPages', async () => {
    const page = {
      status: 200,
      body: [1],
      headers: { link: '<https://api.github.com/x?page=2>; rel="next"' },
    };
    const { fetch } = scripted([page, page, page]);
    const res = await new GitHubClient({ fetch, maxPages: 2 }).paginate('/x');
    expect(res.items).toHaveLength(2);
  });

  it('treats a 403 that is not a rate limit as an answer', async () => {
    const { fetch } = scripted([
      {
        status: 403,
        body: { message: 'Must have admin rights to Repository.' },
        headers: { 'x-ratelimit-remaining': '4000' },
      },
    ]);
    const res = await new GitHubClient({ fetch, token: 't' }).get('/repos/a/b/vulnerability-alerts');
    expect(res.status).toBe(403);
    expect(res.message).toBe('Must have admin rights to Repository.');
  });

  it('waits for a short primary rate-limit reset, then retries', async () => {
    sleeps.length = 0;
    const reset = String(NOW / 1000 + 20);
    const { fetch, calls } = scripted([
      {
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '60', 'x-ratelimit-reset': reset },
      },
      { status: 200, body: { ok: true } },
    ]);
    const waits: string[] = [];
    const c = new GitHubClient({
      fetch,
      sleep: fakeSleep,
      now: () => NOW,
      onWait: (e) => waits.push(e.reason),
    });
    const res = await c.get('/users/x');
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([21_000]);
    expect(waits).toEqual(['primary-rate-limit']);
    expect(c.rateLimit?.remaining).toBe(0);
  });

  it('gives up with the reset time when the primary limit resets too far away', async () => {
    const reset = NOW / 1000 + 1800;
    const { fetch } = scripted([
      {
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': String(reset),
        },
      },
    ]);
    const err = await new GitHubClient({ fetch, sleep: fakeSleep, now: () => NOW })
      .get('/x')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).resetAt?.getTime()).toBe(reset * 1000);
    expect((err as RateLimitError).message).toContain('60 requests an hour');
  });

  it('handles a 429 primary limit the same way', async () => {
    const { fetch } = scripted([
      {
        status: 429,
        body: {},
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 3600) },
      },
    ]);
    await expect(
      new GitHubClient({ fetch, token: 't', sleep: fakeSleep, now: () => NOW }).get('/x'),
    ).rejects.toThrow('The token has used its GitHub API quota.');
  });

  it('honours retry-after on a secondary rate limit', async () => {
    sleeps.length = 0;
    const { fetch } = scripted([
      {
        status: 403,
        body: { message: 'You have exceeded a secondary rate limit' },
        headers: { 'retry-after': '5' },
      },
      { status: 200, body: {} },
    ]);
    const res = await new GitHubClient({ fetch, sleep: fakeSleep, now: () => NOW }).get('/x');
    expect(res.status).toBe(200);
    expect(sleeps).toEqual([5000]);
  });

  it('gives up on a long retry-after', async () => {
    const { fetch } = scripted([{ status: 429, body: {}, headers: { 'retry-after': '600' } }]);
    await expect(
      new GitHubClient({ fetch, sleep: fakeSleep, now: () => NOW }).get('/x'),
    ).rejects.toBeInstanceOf(RateLimitError);
  });

  it('backs off exponentially on a bare 429 and stops after three tries', async () => {
    sleeps.length = 0;
    const r = { status: 429, body: {} };
    const { fetch, calls } = scripted([r, r, r, r]);
    await expect(new GitHubClient({ fetch, sleep: fakeSleep }).get('/x')).rejects.toBeInstanceOf(
      RateLimitError,
    );
    expect(sleeps).toEqual([2000, 4000, 8000]);
    expect(calls).toHaveLength(4);
  });

  it('retries a 502 twice before returning it', async () => {
    const { fetch, calls } = scripted([{ status: 502 }, { status: 502 }, { status: 502 }]);
    const res = await new GitHubClient({ fetch, sleep: fakeSleep }).get('/x');
    expect(res.status).toBe(502);
    expect(calls).toHaveLength(3);
  });

  it('wraps network failures', async () => {
    const fetch: FetchLike = async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    };
    await expect(new GitHubClient({ fetch }).get('/x')).rejects.toThrow(/Could not reach the GitHub API/);
  });

  it('stops when the signal is aborted', async () => {
    const { fetch, calls } = scripted([{ status: 200, body: {} }]);
    const signal = { aborted: true };
    await expect(new GitHubClient({ fetch, signal }).get('/x')).rejects.toBeInstanceOf(AbortedError);
    expect(calls).toHaveLength(0);
  });

  it('returns raw text for the raw media type', async () => {
    const { fetch, calls } = scripted([{ status: 200, body: 'name: ci\non: push\n' }]);
    const res = await new GitHubClient({ fetch }).get(
      '/repos/a/b/contents/x.yml',
      'application/vnd.github.raw+json',
    );
    expect(res.text).toBe('name: ci\non: push\n');
    expect(res.data).toBeNull();
    expect(calls[0]?.init.headers.Accept).toBe('application/vnd.github.raw+json');
  });
});
