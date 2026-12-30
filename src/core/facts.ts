/**
 * What the collector learned about one repository, before any judgement. Every API-backed fact is a
 * Probe, so "the API said no", "we were not allowed to ask" and "we did not have a token" stay
 * distinct all the way to the report.
 */
import type { WorkflowAnalysis } from './workflows';

export type Probe<T> =
  | { state: 'ok'; value: T }
  /** The API confirmed the thing does not exist (branch not protected, no workflows folder, alerts off). */
  | { state: 'absent'; message?: string }
  | { state: 'needs-token' }
  | { state: 'no-access'; message: string }
  | { state: 'error'; message: string };

export const ok = <T>(value: T): Probe<T> => ({ state: 'ok', value });
export const absent = (message?: string): Probe<never> =>
  message === undefined ? { state: 'absent' } : { state: 'absent', message };
export const needsToken: Probe<never> = { state: 'needs-token' };
export const noAccess = (message: string): Probe<never> => ({ state: 'no-access', message });
export const probeError = (message: string): Probe<never> => ({ state: 'error', message });

export type FeatureStatus = 'enabled' | 'disabled' | null;

export interface SecurityAndAnalysis {
  secretScanning: FeatureStatus;
  pushProtection: FeatureStatus;
  dependabotSecurityUpdates: FeatureStatus;
}

export interface RepoInfo {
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
  hasWiki: boolean;
  allowForking: boolean | null;
  /** SPDX id from GitHub's licence detection, or null. NOASSERTION means a file exists but is unrecognised. */
  license: string | null;
  /** The caller's permissions; null without a token. */
  permissions: { admin: boolean; push: boolean } | null;
  securityAndAnalysis: SecurityAndAnalysis | null;
}

export interface BranchRule {
  type: string;
  parameters?: { required_approving_review_count?: number; require_code_owner_review?: boolean };
}

export interface ClassicProtection {
  /** Required approving reviews, or null when pull request reviews are not required at all. */
  requiredReviews: number | null;
  requireCodeOwnerReviews: boolean;
  allowForcePushes: boolean;
  allowDeletions: boolean;
  enforceAdmins: boolean;
}

export interface AlertCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
}

export interface ActionsPermissions {
  defaultWorkflowPermissions: 'read' | 'write';
  canApprovePullRequestReviews: boolean;
}

export interface RepoFacts {
  repo: RepoInfo;
  ownerLogin: string;
  ownerType: 'User' | 'Organization';
  authenticated: boolean;
  now: Date;
  /** True when the default branch does not exist yet (a freshly created, empty repository). */
  empty: boolean;
  branch: Probe<{ protected: boolean }>;
  rules: Probe<BranchRule[]>;
  protection: Probe<ClassicProtection>;
  security: Probe<SecurityAndAnalysis>;
  vulnerabilityAlerts: Probe<boolean>;
  dependabotAlerts: Probe<AlertCounts>;
  actionsPermissions: Probe<ActionsPermissions>;
  files: Probe<{ paths: string[]; truncated: boolean }>;
  workflows: Probe<WorkflowAnalysis[]>;
  outsideAdmins: Probe<string[]>;
  /** true: wiki has pages, false: wiki is empty, null: could not tell. */
  wikiHasPages: boolean | null;
  /** Path of an inherited SECURITY.md in the owner's `.github` repository, if any. */
  inheritedSecurityPolicy: string | null;
}
