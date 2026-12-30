/**
 * Shared types for the audit engine. Pure data: no DOM, no Node APIs.
 * The same shapes are written by the CLI (`--format json`) and read by the web app.
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

/**
 * pass         the control is in place
 * fail         the control is missing or weak
 * needs-token  the API only answers this with authentication; run again with a token
 * no-access    a token was used but it cannot read this setting (scope or role too low)
 * n/a          the check does not apply to this repository (for example a private repo and LICENSE)
 * error        the API returned something unexpected; the message says what
 */
export type CheckStatus = 'pass' | 'fail' | 'needs-token' | 'no-access' | 'n/a' | 'error';

export type CheckScope = 'repo' | 'workflow' | 'org';

export interface FrameworkRef {
  framework: 'SOC 2' | 'ISO 27001:2022' | 'NIST SSDF';
  control: string;
}

export interface CheckDefinition {
  /** Stable id used in SARIF rule ids and CLI filters, e.g. RG001. */
  id: string;
  /** Kebab-case name, e.g. default-branch-protection. */
  slug: string;
  title: string;
  severity: Severity;
  scope: CheckScope;
  /** True when the check can never be answered without a token. */
  needsToken: boolean;
  /** Only meaningful for organisation owners. */
  orgOnly?: boolean;
  rationale: string;
  fix: string[];
  docs: string;
  frameworks: FrameworkRef[];
}

export interface Evidence {
  /** Repository-relative file path, for workflow findings. */
  path?: string;
  line?: number;
  /** Short quoted snippet, never secrets. */
  snippet?: string;
}

export interface CheckResult {
  checkId: string;
  status: CheckStatus;
  /** Effective severity for this result. Some checks escalate (a critical Dependabot alert). */
  severity: Severity;
  summary: string;
  details?: string[];
  evidence?: Evidence[];
}

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface RepoReport {
  name: string;
  fullName: string;
  url: string;
  visibility: 'public' | 'private' | 'internal';
  defaultBranch: string;
  archived: boolean;
  fork: boolean;
  pushedAt: string | null;
  language: string | null;
  description: string | null;
  score: number;
  grade: Grade;
  /** Share of applicable checks that could be answered (0 to 1). */
  coverage: number;
  results: CheckResult[];
}

export interface SkippedRepo {
  name: string;
  reason: 'fork' | 'archived' | 'filter' | 'limit' | 'not-reached';
}

export interface RateLimitSnapshot {
  limit: number;
  remaining: number;
  used: number;
  /** Epoch seconds. */
  reset: number;
  resource: string;
}

export interface StatusCounts {
  pass: number;
  fail: number;
  'needs-token': number;
  'no-access': number;
  'n/a': number;
  error: number;
}

export interface AuditSummary {
  score: number;
  grade: Grade;
  repos: number;
  counts: StatusCounts;
  failsBySeverity: Record<Severity, number>;
  /** Number of check results that could be answered, divided by applicable results. */
  coverage: number;
}

export interface OrgSettings {
  membersCanForkPrivateRepos: boolean | null;
  twoFactorRequired: boolean | null;
  defaultRepoPermission: string | null;
}

export interface AuditReport {
  schemaVersion: 1;
  tool: { name: 'repo-guard'; version: string };
  owner: { login: string; type: 'User' | 'Organization'; url: string; name: string | null };
  generatedAt: string;
  authenticated: boolean;
  /** Login of the token's user, when a token was used. */
  viewer: string | null;
  options: { includeForks: boolean; includeArchived: boolean; limit: number | null; repos: string[] };
  org: OrgSettings | null;
  rateLimit: RateLimitSnapshot | null;
  requests: number;
  incomplete: { reason: 'rate-limit' | 'aborted' | 'error'; message: string } | null;
  repos: RepoReport[];
  skipped: SkippedRepo[];
  summary: AuditSummary;
}
