/**
 * Writes the bundled demo report (src/web/demo/cedarline-health.json) by running the real engine
 * against the recorded fixtures. Run with: pnpm demo
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { auditFixture, type CedarlineFixture } from '../src/testing/cedarline';

const fixture = JSON.parse(readFileSync('fixtures/cedarline-health.json', 'utf8')) as CedarlineFixture;
const { report, fetch } = await auditFixture(fixture);
if (fetch.misses.length) {
  console.error('Requests with no recorded fixture:\n' + fetch.misses.join('\n'));
  process.exit(1);
}
mkdirSync('src/web/demo', { recursive: true });
writeFileSync('src/web/demo/cedarline-health.json', JSON.stringify(report, null, 1) + '\n');
console.log(
  `wrote demo report: ${report.repos.length} repos, score ${report.summary.score} (${report.summary.grade}), ` +
    `${report.summary.counts.fail} failing results, ${report.requests} requests`,
);
