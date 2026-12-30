/**
 * Runs the real audit engine against the recorded cedarline-health fixtures. Shared by the unit
 * tests and the script that writes the bundled demo report, so the demo can never drift from what
 * the engine actually produces.
 */
import { runAudit, type AuditOptions } from '../core/audit';
import type { AuditReport } from '../core/types';
import { createFixtureFetch, type FixtureFetch, type FixtureSet } from './fixture-fetch';

export interface CedarlineFixture extends FixtureSet {
  recordedAt: string;
  viewer: string;
  wikiPages: Record<string, boolean>;
}

/** A dummy token: the fixtures never check it, it only switches the client into authenticated mode. */
export const FIXTURE_TOKEN = 'github_pat_fixture_not_a_real_token';

export async function auditFixture(
  fixture: CedarlineFixture,
  opts: { token?: boolean; extra?: Partial<AuditOptions> } = {},
): Promise<{ report: AuditReport; fetch: FixtureFetch }> {
  const fetch = createFixtureFetch(fixture);
  const report = await runAudit({
    owner: 'cedarline-health',
    token: opts.token === false ? undefined : FIXTURE_TOKEN,
    fetch,
    now: new Date(fixture.recordedAt),
    concurrency: 1,
    probeWiki: async (_owner, repo) => fixture.wikiPages[repo] ?? null,
    ...opts.extra,
  });
  return { report, fetch };
}
