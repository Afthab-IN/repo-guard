import { expect, test, type Page } from '@playwright/test';

// Writes the README screenshots. Run with: pnpm screenshots (builds and serves on port 5403).
const shots: { name: string; path: string; prepare?: (page: Page) => Promise<void>; element?: string }[] = [
  {
    name: 'overview',
    path: '/',
    prepare: async (page) => {
      await expect(page.getByTestId('repo-list')).toBeVisible();
    },
  },
  {
    name: 'repository',
    path: '/repo/patient-portal-web',
    prepare: async (page) => {
      await expect(page.locator('article#RG010')).toBeVisible();
    },
  },
  {
    name: 'matrix',
    path: '/',
    element: 'matrix-panel',
    prepare: async (page) => {
      await expect(page.getByTestId('matrix')).toBeVisible();
    },
  },
  {
    name: 'cli-and-ci',
    path: '/ci',
    prepare: async (page) => {
      await expect(
        page.getByRole('heading', { name: 'The current report as the CLI prints it' }),
      ).toBeVisible();
    },
  },
];

for (const shot of shots) {
  test(shot.name, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('repo-guard.start-here.dismissed', '1'));
    await page.goto(shot.path);
    await page.waitForLoadState('networkidle');
    if (shot.prepare) await shot.prepare(page);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    if (shot.element) {
      await page.getByTestId(shot.element).screenshot({ path: `docs/screenshots/${shot.name}.png` });
    } else {
      await page.screenshot({ path: `docs/screenshots/${shot.name}.png` });
    }
  });
}
