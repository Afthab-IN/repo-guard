import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dumpStorage, expectNoErrors, mockGitHub, watchConsole } from './helpers';

const TOKEN = 'github_pat_e2e_dummy_value_123';

test('demo report renders on every page under the production CSP', async ({ page }) => {
  const errors = watchConsole(page);
  const foreign: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:5403')) foreign.push(r.url());
  });
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};
  const csp = headers['content-security-policy'] ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("connect-src 'self' https://api.github.com");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('unsafe-inline');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');

  await expect(page.getByRole('heading', { name: 'Start here' })).toBeVisible();
  await expect(page.getByTestId('mode')).toContainText('cedarline-health');
  await expect(page.getByTestId('kpi-repos')).toHaveText('14');
  await expect(page.getByTestId('sev-critical')).toContainText('2');
  await expect(page.getByTestId('matrix').locator('tbody tr')).toHaveCount(14);

  const nav = page.getByRole('navigation', { name: 'Primary' });
  for (const [link, heading] of [
    ['Findings', 'Findings'],
    ['Checks', 'The 19 checks'],
    ['CLI and CI', 'CLI and CI'],
    ['Overview', 'Cedarline Health'],
  ] as const) {
    await nav.getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Scan an owner' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scan an owner' })).toBeVisible();
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1, name: 'Nothing at this address' })).toBeVisible();

  expect(foreign, 'demo mode must not call any other host').toEqual([]);
  expectNoErrors(errors);
});

test('a repository page explains the critical workflow finding and names the exact line', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('repo-list').getByRole('link', { name: 'patient-portal-web' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /patient-portal-web/ })).toBeVisible();
  const card = page.locator('article#RG010');
  await expect(card).toContainText(/critical/i);
  // The demo org is fictional, so its paths are shown as text and never link to github.com.
  await expect(card.getByText('.github/workflows/preview.yml:13')).toBeVisible();
  await expect(card.getByRole('link', { name: /preview\.yml:13/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open on GitHub/ })).toHaveCount(0);
  await card.getByText('Why it matters and how to fix it').click();
  await expect(card.getByRole('heading', { name: 'How to fix' })).toBeVisible();
});

test('matrix cells open the matching result, findings filter by severity and check', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /infra-terraform, RG017/ }).click();
  await expect(page).toHaveURL(/\/repo\/infra-terraform#RG017$/);
  await expect(page.locator('article#RG017')).toContainText('rk-northgate-ops');

  await page.goto('/findings');
  await expect(page.getByTestId('finding-count')).toHaveText('60 of 60 findings');
  await page.getByRole('button', { name: /critical/i }).click();
  await expect(page.getByTestId('finding-count')).toHaveText('2 of 60 findings');
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(page.getByTestId('finding-count')).toHaveText('60 of 60 findings');
  await page.getByRole('combobox', { name: 'Check' }).selectOption('RG011');
  await expect(page.getByTestId('finding-count')).toHaveText('3 of 60 findings');
  await expect(page).toHaveURL(/check=RG011/);
});

test('exports SARIF, Markdown and JSON from the browser', async ({ page }) => {
  await page.goto('/');
  const [sarif] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'SARIF' }).click(),
  ]);
  expect(sarif.suggestedFilename()).toBe('repo-guard-cedarline-health-2026-12-28.sarif');
  const doc = JSON.parse(await readFile((await sarif.path()) as string, 'utf8'));
  expect(doc.version).toBe('2.1.0');
  expect(doc.runs[0].tool.driver.rules).toHaveLength(19);

  const [md] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Markdown' }).click(),
  ]);
  expect(await readFile((await md.path()) as string, 'utf8')).toMatch(
    /^# Repo Guard report: cedarline-health/,
  );

  const [json] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'JSON' }).click(),
  ]);
  expect(JSON.parse(await readFile((await json.path()) as string, 'utf8')).summary.repos).toBe(14);
});

test('live scan with a token: talks only to api.github.com and keeps the token out of storage and URLs', async ({
  page,
}) => {
  const errors = watchConsole(page);
  const log = await mockGitHub(page);
  const hosts = new Set<string>();
  page.on('request', (r) => hosts.add(new URL(r.url()).origin));

  await page.goto('/scan');
  await page.getByLabel('User or organisation').fill('cedarline-health');
  await page.getByLabel('GitHub token (optional)').fill(TOKEN);
  await page.getByRole('button', { name: 'Run the audit' }).click();

  await expect(page.getByTestId('mode')).toContainText('Live scan');
  await expect(page.getByTestId('kpi-repos')).toHaveText('14');
  await expect(page.getByText(/Live scan of/)).toBeVisible();

  expect(log.urls.length).toBeGreaterThan(100);
  expect(log.auth.every((a) => a === `Bearer ${TOKEN}`)).toBe(true);
  expect(log.urls.some((u) => u.includes(TOKEN))).toBe(false);
  expect([...hosts].sort()).toEqual(['http://localhost:5403', 'https://api.github.com']);
  expect(page.url()).not.toContain(TOKEN);
  expect(await dumpStorage(page)).not.toContain(TOKEN);

  // Back to the demo, and a reload forgets the live report.
  await page.getByRole('button', { name: 'Back to demo' }).click();
  await expect(page.getByTestId('mode')).toContainText('Demo data');
  expectNoErrors(errors);
});

test('live scan without a token marks settings checks as needing one', async ({ page }) => {
  const log = await mockGitHub(page);
  await page.goto('/scan');
  await page.getByLabel('User or organisation').fill('https://github.com/cedarline-health');
  await page.getByRole('button', { name: 'Run the audit' }).click();
  await expect(page.getByTestId('needs-token-banner')).toContainText('35 results need one');
  await expect(page.getByTestId('kpi-repos')).toHaveText('5');
  expect(log.auth.every((a) => a === null)).toBe(true);
});

test('scan errors: unknown owner, exhausted rate limit, invalid input', async ({ page }) => {
  await mockGitHub(page, (path) =>
    path.startsWith('/users/rate-limited')
      ? {
          status: 403,
          body: { message: 'API rate limit exceeded' },
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800),
          },
        }
      : null,
  );
  await page.goto('/scan');
  const owner = page.getByLabel('User or organisation');
  const run = page.getByRole('button', { name: 'Run the audit' });

  await owner.fill('no-such-owner');
  await run.click();
  await expect(page.getByTestId('scan-error')).toContainText(
    'No GitHub user or organisation called "no-such-owner"',
  );

  await owner.fill('rate-limited');
  await run.click();
  await expect(page.getByTestId('scan-error')).toContainText('60 requests an hour');

  await owner.fill('bad owner!');
  await run.click();
  await expect(page.locator('#form-error')).toContainText('Enter a GitHub user or organisation name');
});

test('fits a 375px phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', '/repo/patient-portal-web', '/findings', '/checks', '/scan', '/ci']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
  }
});
