import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

interface VercelHeaders {
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

// The preview server sends the same security headers as production (minus HSTS and the https
// upgrade, which would break plain http on localhost), so e2e tests run under the real CSP.
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as VercelHeaders;
const previewHeaders = Object.fromEntries(
  (vercel.headers[0]?.headers ?? [])
    .filter((h) => h.key !== 'Strict-Transport-Security')
    .map((h) => [h.key, h.value.replace('; upgrade-insecure-requests', '')]),
);

export default defineConfig({
  plugins: [react()],
  server: { port: 5403, strictPort: true },
  preview: { port: 5403, strictPort: true, headers: previewHeaders },
  build: {
    target: 'es2022',
    // Inline assets would need data: URIs in the CSP. Keep everything as files.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          if (id.includes('node_modules/yaml')) return 'yaml';
          return undefined;
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
