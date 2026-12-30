// Bundles the CLI (src/cli + src/core + the yaml parser) into one ESM file with no runtime
// dependencies. Runs on `prepare`, so `npx github:Afthab-IN/repo-guard` builds it on install.
import { build } from 'esbuild';
import { chmod } from 'node:fs/promises';

const outfile = 'dist-cli/repo-guard.js';
await build({
  entryPoints: ['src/cli/main.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: false,
  legalComments: 'none',
  // The yaml package's Node build is CommonJS and calls require('process'); give the ESM bundle a require.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __rgCreateRequire } from 'node:module';\nconst require = __rgCreateRequire(import.meta.url);",
  },
  logLevel: 'warning',
});
await chmod(outfile, 0o755);
console.log(`built ${outfile}`);
