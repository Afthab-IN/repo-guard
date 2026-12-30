import { expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Fails the test on any console error, including Content Security Policy violations. */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // GitHub answers "not set up" with 404 (no branch protection, no SECURITY.md). Chrome logs every
    // non-2xx fetch as a console error; those are expected answers, not app errors.
    if (
      m.text().startsWith('Failed to load resource') &&
      m.location().url.startsWith('https://api.github.com/')
    )
      return;
    errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

export function expectNoErrors(errors: string[]) {
  expect(errors, errors.join('\n')).toEqual([]);
}

interface Fixture {
  routes: Record<
    string,
    {
      status: number;
      headers?: Record<string, string>;
      body?: unknown;
      anon?: { status: number; headers?: Record<string, string>; body?: unknown };
    }
  >;
}

const fixture = JSON.parse(readFileSync('fixtures/cedarline-health.json', 'utf8')) as Fixture;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers':
    'ETag, Link, Location, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset',
};

export interface ApiLog {
  urls: string[];
  auth: (string | null)[];
}

/**
 * Serves api.github.com from the recorded fixtures, exactly like the unit tests do, so the browser
 * runs a real live scan with no network. `override` lets a test change single answers.
 */
export async function mockGitHub(
  page: Page,
  override?: (path: string) => { status: number; headers?: Record<string, string>; body?: unknown } | null,
): Promise<ApiLog> {
  const log: ApiLog = { urls: [], auth: [] };
  let used = 0;
  await page.route('https://api.github.com/**', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          ...CORS,
          'access-control-allow-headers': 'Authorization, X-GitHub-Api-Version, Accept',
          'access-control-allow-methods': 'GET',
        },
      });
      return;
    }
    const url = new URL(req.url());
    const path = url.pathname + url.search;
    const auth = (await req.allHeaders()).authorization ?? null;
    log.urls.push(req.url());
    log.auth.push(auth);
    used += 1;
    const limit = auth ? 5000 : 60;
    const rl = {
      'x-ratelimit-limit': String(limit),
      'x-ratelimit-remaining': String(limit - used),
      'x-ratelimit-used': String(used),
      'x-ratelimit-reset': '1798468860',
      'x-ratelimit-resource': 'core',
    };
    const forced = override?.(path) ?? null;
    const recorded = fixture.routes[`GET ${path}`];
    const answer =
      forced ??
      (recorded
        ? !auth && recorded.anon
          ? recorded.anon
          : recorded
        : { status: 404, body: { message: 'Not Found' } });
    await route.fulfill({
      status: answer.status,
      headers: {
        ...CORS,
        ...rl,
        'content-type': 'application/json; charset=utf-8',
        ...(answer.headers ?? {}),
      },
      body:
        answer.body === undefined
          ? ''
          : typeof answer.body === 'string'
            ? answer.body
            : JSON.stringify(answer.body),
    });
  });
  return log;
}

/** Every string the app stored: local and session storage plus IndexedDB names. */
export async function dumpStorage(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const dbs = (await indexedDB.databases()).map((d) => d.name);
    return JSON.stringify([localStorage, sessionStorage, dbs, document.cookie]);
  });
}
