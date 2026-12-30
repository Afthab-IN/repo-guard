import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'screenshots.spec.ts',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5403',
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://localhost:5403',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
