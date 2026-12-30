/**
 * Collects facts about one repository from the GitHub REST API. Admin-only endpoints are only called
 * when the token's own permissions say they can answer, which keeps the request count down and turns
 * "you are not an admin" into a clear no-access result instead of an ambiguous 404.
 */
import {
  absent,
  needsToken,
  noAccess,
  ok,
  probeError,
  type ActionsPermissions,
  type AlertCounts,
  type BranchRule,
  type ClassicProtection,
  type FeatureStatus,
  type Probe,
  type RepoFacts,
  type RepoInfo,
  type SecurityAndAnalysis,
} from './facts';
import type { ApiResponse, GitHubClient } from './github';
import { analyzeWorkflow, type WorkflowAnalysis } from './workflows';

/** The subset of GitHub's repository object that the audit reads. */
export interface ApiRepo {
  name: string;
  full_name: string;
  html_url: string;
  private: boolean;
  visibility?: string;
  default_branch?: string;
  archived?: boolean;
  disabled?: boolean;
  fork?: boolean;
  pushed_at?: string | null;
  language?: string | null;
  description?: string | null;
  has_wiki?: boolean;
  allow_forking?: boolean;
  size?: number;
  license?: { spdx_id?: string | null } | null;
  permissions?: { admin?: boolean; push?: boolean };
  security_and_analysis?: Record<string, { status?: string } | undefined> | null;
}

export interface CollectContext {
  client: GitHubClient;
  ownerLogin: string;
  ownerType: 'User' | 'Organization';
  now: Date;
  inheritedSecurityPolicy: string | null;
  probeWiki?: ((owner: string, repo: string) => Promise<boolean | null>) | undefined;
}

const enc = encodeURIComponent;
const encPath = (p: string) => p.split('/').map(enc).join('/');

function feature(v: { status?: string } | undefined): FeatureStatus {
  if (!v?.status) return null;
  return v.status === 'enabled' ? 'enabled' : 'disabled';
}

export function parseSecurity(s: ApiRepo['security_and_analysis']): SecurityAndAnalysis | null {
  if (!s) return null;
  return {
    secretScanning: feature(s.secret_scanning),
    pushProtection: feature(s.secret_scanning_push_protection),
    dependabotSecurityUpdates: feature(s.dependabot_security_updates),
  };
}

export function normalizeRepo(r: ApiRepo): RepoInfo {
  const visibility = r.visibility === 'internal' ? 'internal' : r.private ? 'private' : 'public';
  return {
    name: r.name,
    fullName: r.full_name,
    url: r.html_url,
    visibility,
    defaultBranch: r.default_branch ?? 'main',
    archived: Boolean(r.archived),
    fork: Boolean(r.fork),
    pushedAt: r.pushed_at ?? null,
    language: r.language ?? null,
    description: r.description ?? null,
    hasWiki: Boolean(r.has_wiki),
    allowForking: typeof r.allow_forking === 'boolean' ? r.allow_forking : null,
    license: r.license?.spdx_id ?? null,
    permissions: r.permissions
      ? { admin: Boolean(r.permissions.admin), push: Boolean(r.permissions.push) }
      : null,
    securityAndAnalysis: parseSecurity(r.security_and_analysis),
  };
}

/** Classifies a non-success response. 401 means the API wanted a token; 403 and 404 mean no access. */
function denied(res: ApiResponse, what: string): Probe<never> {
  if (res.status === 401) return needsToken;
  if (res.status === 403 || res.status === 404) {
    return noAccess(`${what}: HTTP ${res.status}${res.message ? ` (${res.message})` : ''}`);
  }
  return probeError(`${what}: HTTP ${res.status}${res.message ? ` (${res.message})` : ''}`);
}

function parseProtection(d: unknown): ClassicProtection {
  const p = (d ?? {}) as {
    required_pull_request_reviews?: {
      required_approving_review_count?: number;
      require_code_owner_reviews?: boolean;
    };
    allow_force_pushes?: { enabled?: boolean };
    allow_deletions?: { enabled?: boolean };
    enforce_admins?: { enabled?: boolean };
  };
  const reviews = p.required_pull_request_reviews;
  return {
    requiredReviews: reviews ? (reviews.required_approving_review_count ?? 0) : null,
    requireCodeOwnerReviews: Boolean(reviews?.require_code_owner_reviews),
    allowForcePushes: Boolean(p.allow_force_pushes?.enabled),
    allowDeletions: Boolean(p.allow_deletions?.enabled),
    enforceAdmins: Boolean(p.enforce_admins?.enabled),
  };
}

export function countAlerts(alerts: unknown[]): AlertCounts {
  const counts: AlertCounts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const a of alerts) {
    const alert = a as {
      security_advisory?: { severity?: string };
      security_vulnerability?: { severity?: string };
    };
    const sev = (
      alert.security_vulnerability?.severity ??
      alert.security_advisory?.severity ??
      'low'
    ).toLowerCase();
    if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') counts[sev] += 1;
    else counts.low += 1;
  }
  return counts;
}

const WORKFLOW_PATH = /^\.github\/workflows\/[^/]+\.ya?ml$/;

export async function collectRepoFacts(ctx: CollectContext, raw: ApiRepo): Promise<RepoFacts> {
  const { client } = ctx;
  const auth = client.authenticated;
  let repo = normalizeRepo(raw);
  const base = `/repos/${encPath(repo.fullName)}`;
  const branchPath = enc(repo.defaultBranch);
  const admin = repo.permissions?.admin ?? false;

  const facts: RepoFacts = {
    repo,
    ownerLogin: ctx.ownerLogin,
    ownerType: ctx.ownerType,
    authenticated: auth,
    now: ctx.now,
    empty: false,
    branch: absent(),
    rules: ok([]),
    protection: absent(),
    security: needsToken,
    vulnerabilityAlerts: needsToken,
    dependabotAlerts: needsToken,
    actionsPermissions: needsToken,
    files: absent(),
    workflows: absent(),
    outsideAdmins: needsToken,
    wikiHasPages: null,
    inheritedSecurityPolicy: ctx.inheritedSecurityPolicy,
  };
  if (repo.archived) return facts;

  // Default branch: tells us if it exists and whether classic protection is on. Public, no token needed.
  const branch = await client.get(`${base}/branches/${branchPath}`);
  if (branch.status === 200) {
    facts.branch = ok({ protected: Boolean((branch.data as { protected?: boolean }).protected) });
  } else if (branch.status === 404 && (raw.size === 0 || /branch not found/i.test(branch.message))) {
    facts.empty = true;
  } else {
    facts.branch = denied(branch, 'default branch');
  }

  // Security and analysis settings are only shown to admins.
  if (auth) {
    if (!admin) {
      const msg = 'Needs admin on the repository.';
      facts.security = noAccess(msg);
      facts.vulnerabilityAlerts = noAccess(msg);
      facts.actionsPermissions = noAccess(msg);
    } else {
      if (repo.securityAndAnalysis === null) {
        const full = await client.get(base);
        if (full.status === 200) {
          repo = {
            ...repo,
            securityAndAnalysis: parseSecurity((full.data as ApiRepo).security_and_analysis),
          };
          facts.repo = repo;
        }
      }
      facts.security = repo.securityAndAnalysis
        ? ok(repo.securityAndAnalysis)
        : ok({ secretScanning: null, pushProtection: null, dependabotSecurityUpdates: null });

      const va = await client.get(`${base}/vulnerability-alerts`);
      if (va.status === 204) facts.vulnerabilityAlerts = ok(true);
      else if (va.status === 404) facts.vulnerabilityAlerts = ok(false);
      else facts.vulnerabilityAlerts = denied(va, 'vulnerability alerts');

      const ap = await client.get(`${base}/actions/permissions/workflow`);
      if (ap.status === 200) {
        const d = ap.data as {
          default_workflow_permissions?: string;
          can_approve_pull_request_reviews?: boolean;
        };
        const value: ActionsPermissions = {
          defaultWorkflowPermissions: d.default_workflow_permissions === 'write' ? 'write' : 'read',
          canApprovePullRequestReviews: Boolean(d.can_approve_pull_request_reviews),
        };
        facts.actionsPermissions = ok(value);
      } else if (ap.status === 409) {
        facts.actionsPermissions = absent('Actions disabled');
      } else {
        facts.actionsPermissions = denied(ap, 'Actions workflow permissions');
      }
    }

    const alerts = await client.paginate<unknown>(`${base}/dependabot/alerts?state=open&per_page=100`);
    if (alerts.status === 200) facts.dependabotAlerts = ok(countAlerts(alerts.items));
    else if (alerts.status === 403 && /disabled/i.test(alerts.message))
      facts.dependabotAlerts = absent(alerts.message);
    else
      facts.dependabotAlerts = denied(
        { status: alerts.status, message: alerts.message } as ApiResponse,
        'Dependabot alerts',
      );

    if (ctx.ownerType === 'Organization') {
      const collabs = await client.paginate<{
        login: string;
        role_name?: string;
        permissions?: { admin?: boolean };
      }>(`${base}/collaborators?affiliation=outside&per_page=100`);
      if (collabs.status === 200) {
        facts.outsideAdmins = ok(
          collabs.items.filter((c) => c.role_name === 'admin' || c.permissions?.admin).map((c) => c.login),
        );
      } else {
        facts.outsideAdmins = denied(
          { status: collabs.status, message: collabs.message } as ApiResponse,
          'collaborators',
        );
      }
    }
  }

  if (ctx.probeWiki && repo.hasWiki) {
    facts.wikiHasPages = await ctx.probeWiki(ctx.ownerLogin, repo.name);
  }

  if (facts.empty) return facts;

  // Rulesets that apply to the default branch (readable without a token on public repositories).
  const rules = await client.paginate<BranchRule>(`${base}/rules/branches/${branchPath}?per_page=100`);
  if (rules.status === 200)
    facts.rules = ok(
      rules.items.map((r) => ({ type: r.type, ...(r.parameters ? { parameters: r.parameters } : {}) })),
    );
  else facts.rules = denied({ status: rules.status, message: rules.message } as ApiResponse, 'rulesets');

  // Classic branch protection detail: admin only, and only worth asking when the branch says it is protected.
  if (facts.branch.state === 'ok' && facts.branch.value.protected) {
    if (!auth) facts.protection = needsToken;
    else if (!admin) facts.protection = noAccess('Needs admin on the repository.');
    else {
      const p = await client.get(`${base}/branches/${branchPath}/protection`);
      if (p.status === 200) facts.protection = ok(parseProtection(p.data));
      else if (p.status === 404 && /not protected/i.test(p.message)) facts.protection = absent(p.message);
      else facts.protection = denied(p, 'branch protection');
    }
  }

  // One recursive tree call answers LICENSE, SECURITY.md, CODEOWNERS and the workflow list.
  const tree = await client.get(`${base}/git/trees/${branchPath}?recursive=1`);
  if (tree.status === 200) {
    const d = tree.data as { tree?: { path: string; type: string }[]; truncated?: boolean };
    const paths = (d.tree ?? []).filter((t) => t.type === 'blob').map((t) => t.path);
    facts.files = ok({ paths, truncated: Boolean(d.truncated) });
    const workflowPaths = paths.filter((p) => WORKFLOW_PATH.test(p)).sort();
    if (workflowPaths.length === 0) {
      facts.workflows = absent('No workflows');
    } else {
      const analyses: WorkflowAnalysis[] = [];
      for (const path of workflowPaths) {
        const file = await client.get(
          `${base}/contents/${encPath(path)}?ref=${branchPath}`,
          'application/vnd.github.raw+json',
        );
        if (file.status === 200) analyses.push(analyzeWorkflow(path, file.text, ctx.ownerLogin));
        else
          analyses.push({ ...analyzeWorkflow(path, '', ctx.ownerLogin), parseError: `HTTP ${file.status}` });
      }
      facts.workflows = ok(analyses);
    }
  } else if (tree.status === 409) {
    facts.empty = true;
  } else {
    facts.files = denied(tree, 'file tree');
    facts.workflows = denied(tree, 'file tree');
  }

  return facts;
}
