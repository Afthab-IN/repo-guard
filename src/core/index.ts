export * from './types';
export { CHECKS, CHECK_BY_ID, getCheck } from './catalog';
export { runAudit, isValidOwner, OwnerNotFoundError, BadTokenError, VERSION } from './audit';
export type { AuditOptions, AuditProgress } from './audit';
export { GitHubClient, RateLimitError, AbortedError, NetworkError, nextLink, parseRateLimit } from './github';
export type { FetchLike, ResponseLike, WaitEvent } from './github';
export { evaluateRepo, evaluateCheck } from './evaluate';
export { scoreResults, summarize, gradeFor, atOrAbove, severityRank, WEIGHTS } from './score';
export { failingFindings, countAtOrAbove, checkTotals } from './findings';
export type { Finding } from './findings';
export { formatTable } from './format/table';
export { formatMarkdown } from './format/markdown';
export { formatSarif, buildSarif } from './format/sarif';

import type { AuditReport } from './types';
import { formatMarkdown } from './format/markdown';
import { formatSarif } from './format/sarif';
import { formatTable } from './format/table';

export type OutputFormat = 'table' | 'json' | 'sarif' | 'md';
export const FORMATS: readonly OutputFormat[] = ['table', 'json', 'sarif', 'md'];

export function formatReport(report: AuditReport, format: OutputFormat, color = false): string {
  switch (format) {
    case 'json':
      return JSON.stringify(report, null, 2) + '\n';
    case 'sarif':
      return formatSarif(report);
    case 'md':
      return formatMarkdown(report);
    default:
      return formatTable(report, { color });
  }
}
