// Runs a TypeScript script by bundling it with esbuild first (the source uses extensionless
// imports, which Node's own type stripping does not resolve). Usage: node scripts/run-ts.mjs <file.ts>
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { basename, resolve } from 'node:path';

const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/run-ts.mjs <file.ts>');
  process.exit(2);
}
await mkdir('node_modules/.cache/run-ts', { recursive: true });
const outfile = resolve('node_modules/.cache/run-ts', basename(entry).replace(/\.ts$/, '.mjs'));
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  logLevel: 'warning',
});
await import(pathToFileURL(outfile).href);
