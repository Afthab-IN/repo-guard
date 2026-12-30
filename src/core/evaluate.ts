/**
 * Turns collected facts into check results. Every function here is pure: facts in, result out.
 */
import { CHECKS, getCheck } from './catalog';
import type { Probe, RepoFacts } from './facts';
import type { CheckResult, CheckStatus, Evidence, Severity } from './types';
import { jobsWithoutPermissions, writeAllGrants, type WorkflowAnalysis } from './workflows';

type Outcome = {
  status: CheckStatus;
  summary: string;
  severity?: Severity;
  details?: string[];
  evidence?: Evidence[];
};

const STALE_DAYS = 365;
const DAY_MS = 86_400_000;

function blocked(p: Probe<unknown>, what: string): Outcome | null {
  switch (p.state) {
    case 'needs-token':
      return { status: 'needs-token', summary: `Reading ${what} needs a token.` };
    case 'no-access':
      return { status: 'no-access', summary: `The token cannot read ${what}.`, details: [p.message] };
    case 'error':
      return { status: 'error', summary: `Could not read ${what}.`, details: [p.message] };
    default:
      return null;
  }
}

function rulesOf(f: RepoFacts) {
  return f.rules.state === 'ok' ? f.rules.value : [];
}

function hasFile(f: RepoFacts, pattern: RegExp): string | null {
  if (f.files.state !== 'ok') return null;
  return f.files.value.paths.find((p) => pattern.test(p)) ?? null;
}

const isPublic = (f: RepoFacts) => f.repo.visibility === 'public';

// RG001
function branchProtection(f: RepoFacts): Outcome {
  const b = blocked(f.branch, 'the default branch');
  if (b) return b;
  const rules = rulesOf(f);
  if (rules.length > 0) {
    const types = [...new Set(rules.map((r) => r.type))];
    return {
      status: 'pass',
      summary: `\`${f.repo.defaultBranch}\` is covered by a ruleset (${types.length} rule types).`,
      details: [`Active rules: ${types.join(', ')}`],
    };
  }
  if (f.branch.state === 'ok' && f.branch.value.protected) {
    return { status: 'pass', summary: `\`${f.repo.defaultBranch}\` has a branch protection rule.` };
  }
  const r = blocked(f.rules, 'rulesets');
  if (r) return r;
  return {
    status: 'fail',
    summary: `\`${f.repo.defaultBranch}\` has no branch protection rule and no ruleset. Anyone with write access can push to it directly.`,
  };
}

// RG002
function requiredReviews(f: RepoFacts): Outcome {
  const b = blocked(f.branch, 'the default branch');
  if (b) return b;
  const prRules = rulesOf(f).filter((r) => r.type === 'pull_request');
  const fromRules = Math.max(-1, ...prRules.map((r) => r.parameters?.required_approving_review_count ?? 0));
  if (fromRules >= 1) {
    return {
      status: 'pass',
      summary: `A ruleset requires ${fromRules} approving review${fromRules > 1 ? 's' : ''}.`,
    };
  }
  const p = f.protection;
  if (p.state === 'ok') {
    const n = p.value.requiredReviews;
    if (n !== null && n >= 1) {
      return {
        status: 'pass',
        summary: `Branch protection requires ${n} approving review${n > 1 ? 's' : ''}.`,
      };
    }
    return {
      status: 'fail',
      summary:
        n === null
          ? 'Branch protection is on but does not require a pull request review.'
          : 'Pull requests are required but with 0 approvals, so authors can merge their own changes.',
    };
  }
  if (p.state === 'absent') {
    return {
      status: 'fail',
      summary:
        prRules.length > 0
          ? 'A ruleset requires pull requests but with 0 approvals, so authors can merge their own changes.'
          : 'Nothing requires a review before changes reach the default branch.',
    };
  }
  return blocked(p, 'branch protection settings') as Outcome;
}

// RG003
function forcePushDeletion(f: RepoFacts): Outcome {
  const b = blocked(f.branch, 'the default branch');
  if (b) return b;
  const types = new Set(rulesOf(f).map((r) => r.type));
  const p = f.protection;
  const forceBlocked = types.has('non_fast_forward') || (p.state === 'ok' && !p.value.allowForcePushes);
  const deleteBlocked = types.has('deletion') || (p.state === 'ok' && !p.value.allowDeletions);
  if (forceBlocked && deleteBlocked) {
    return { status: 'pass', summary: 'Force pushes and deletion of the default branch are blocked.' };
  }
  if (p.state === 'ok' || p.state === 'absent') {
    const allowed = [!forceBlocked && 'force pushes', !deleteBlocked && 'branch deletion'].filter(Boolean);
    return {
      status: 'fail',
      summary: `The default branch allows ${allowed.join(' and ')}.`,
    };
  }
  return blocked(p, 'branch protection settings') as Outcome;
}

function securityFeature(
  f: RepoFacts,
  key: 'secretScanning' | 'pushProtection' | 'dependabotSecurityUpdates',
  label: string,
): Outcome {
  const b = blocked(f.security, 'code security settings');
  if (b) return b;
  if (f.security.state !== 'ok') return { status: 'error', summary: 'No code security settings returned.' };
  const v = f.security.value[key];
  if (v === 'enabled') return { status: 'pass', summary: `${label} is enabled.` };
  if (v === 'disabled') return { status: 'fail', summary: `${label} is disabled.` };
  return {
    status: 'fail',
    summary: `${label} is not available on this repository.`,
    details: [
      isPublic(f)
        ? 'GitHub did not report the setting. Check Settings > Code security.'
        : 'Private repositories need GitHub Secret Protection or Code Security to turn this on.',
    ],
  };
}

// RG006
function dependabotAlerts(f: RepoFacts): Outcome {
  const v = f.vulnerabilityAlerts;
  if (v.state === 'ok') {
    return v.value
      ? { status: 'pass', summary: 'Dependabot alerts are enabled.' }
      : { status: 'fail', summary: 'Dependabot alerts are disabled.' };
  }
  if (v.state === 'absent') return { status: 'fail', summary: 'Dependabot alerts are disabled.' };
  return blocked(v, 'the Dependabot alert setting') as Outcome;
}

// RG008
function openAlerts(f: RepoFacts): Outcome {
  const a = f.dependabotAlerts;
  if (a.state === 'absent') {
    return { status: 'n/a', summary: 'Dependabot alerts are off, so there is nothing to count (see RG006).' };
  }
  if (a.state !== 'ok') return blocked(a, 'Dependabot alerts') as Outcome;
  const { critical, high, medium, low } = a.value;
  const total = critical + high + medium + low;
  const breakdown = `Open alerts: ${critical} critical, ${high} high, ${medium} medium, ${low} low.`;
  if (critical > 0 || high > 0) {
    return {
      status: 'fail',
      severity: critical > 0 ? 'critical' : 'high',
      summary: `${critical + high} open critical or high Dependabot alert${critical + high > 1 ? 's' : ''}.`,
      details: [breakdown],
    };
  }
  return {
    status: 'pass',
    summary: total === 0 ? 'No open Dependabot alerts.' : `No critical or high alerts (${total} lower open).`,
    details: total ? [breakdown] : [],
  };
}

// RG009
function actionsToken(f: RepoFacts): Outcome {
  const a = f.actionsPermissions;
  if (a.state === 'absent')
    return { status: 'n/a', summary: 'GitHub Actions is disabled for this repository.' };
  if (a.state !== 'ok') return blocked(a, 'Actions settings') as Outcome;
  const problems: string[] = [];
  if (a.value.defaultWorkflowPermissions === 'write') problems.push('The default GITHUB_TOKEN can write.');
  if (a.value.canApprovePullRequestReviews) {
    problems.push('Workflows may approve pull requests, which lets a workflow satisfy a required review.');
  }
  if (problems.length === 0) {
    return {
      status: 'pass',
      summary: 'The default GITHUB_TOKEN is read-only and cannot approve pull requests.',
    };
  }
  return {
    status: 'fail',
    summary: problems[0] ?? '',
    details: problems.slice(1),
    severity: a.value.defaultWorkflowPermissions === 'write' ? 'high' : 'medium',
  };
}

function workflowsOf(f: RepoFacts): { list: WorkflowAnalysis[] } | Outcome {
  if (f.workflows.state === 'absent') return { status: 'n/a', summary: 'No GitHub Actions workflows.' };
  if (f.workflows.state !== 'ok') return blocked(f.workflows, 'workflow files') as Outcome;
  const list = f.workflows.value.filter((w) => w.parseError === null);
  if (f.workflows.value.length === 0) return { status: 'n/a', summary: 'No GitHub Actions workflows.' };
  if (list.length === 0) {
    return {
      status: 'error',
      summary: 'No workflow file could be parsed.',
      details: f.workflows.value.map((w) => `${w.path}: ${w.parseError}`),
    };
  }
  return { list };
}

function parseNotes(f: RepoFacts): string[] {
  if (f.workflows.state !== 'ok') return [];
  return f.workflows.value.filter((w) => w.parseError).map((w) => `Skipped ${w.path}: ${w.parseError}`);
}

// RG010
function pullRequestTarget(f: RepoFacts): Outcome {
  const w = workflowsOf(f);
  if ('status' in w) return w;
  const hits = w.list.filter((x) => x.pullRequestTarget);
  if (hits.length === 0) {
    return {
      status: 'pass',
      summary: `None of ${w.list.length} workflow${w.list.length > 1 ? 's' : ''} use pull_request_target.`,
      details: parseNotes(f),
    };
  }
  const dangerous = hits.filter((x) => x.pullRequestTarget?.checksOutHead);
  const evidence: Evidence[] = hits.map((x) => ({
    path: x.path,
    line: x.pullRequestTarget?.checksOutHead
      ? (x.pullRequestTarget.headLine ?? x.pullRequestTarget.line)
      : (x.pullRequestTarget?.line ?? 1),
    snippet: x.pullRequestTarget?.checksOutHead
      ? 'checks out the pull request head'
      : 'on: pull_request_target',
  }));
  if (dangerous.length > 0) {
    return {
      status: 'fail',
      severity: 'critical',
      summary: `${dangerous.map((d) => d.path).join(', ')} run${dangerous.length === 1 ? 's' : ''} pull request code with repository secrets.`,
      details: [
        'The workflow is triggered by pull_request_target and checks out the pull request head. Code from a fork runs with a write token and secrets.',
        ...parseNotes(f),
      ],
      evidence,
    };
  }
  return {
    status: 'fail',
    severity: 'medium',
    summary: `${hits.length} workflow${hits.length > 1 ? 's' : ''} use pull_request_target. No head checkout found, but review them.`,
    details: [
      'Any later change that checks out the pull request head would expose secrets.',
      ...parseNotes(f),
    ],
    evidence,
  };
}

// RG011
function unpinnedActions(f: RepoFacts): Outcome {
  const w = workflowsOf(f);
  if ('status' in w) return w;
  const evidence: Evidence[] = [];
  let firstPartyTags = 0;
  for (const wf of w.list) {
    for (const u of wf.uses) {
      if (u.kind === 'local' || u.pinned) continue;
      if (u.thirdParty) evidence.push({ path: wf.path, line: u.line, snippet: u.raw });
      else firstPartyTags += 1;
    }
  }
  const note = firstPartyTags
    ? [
        `${firstPartyTags} first-party action reference${firstPartyTags > 1 ? 's' : ''} (actions/*, github/* or your own) use tags. Pinning them too is better practice.`,
      ]
    : [];
  if (evidence.length === 0) {
    return {
      status: 'pass',
      summary: 'Every third-party action is pinned to a full commit SHA.',
      details: [...note, ...parseNotes(f)],
    };
  }
  const unique = [...new Set(evidence.map((e) => e.snippet))];
  return {
    status: 'fail',
    summary: `${evidence.length} third-party action reference${evidence.length > 1 ? 's' : ''} not pinned to a commit SHA.`,
    details: [`Unpinned: ${unique.join(', ')}`, ...note, ...parseNotes(f)],
    evidence,
  };
}

// RG012
function workflowPermissions(f: RepoFacts): Outcome {
  const w = workflowsOf(f);
  if ('status' in w) return w;
  const evidence: Evidence[] = [];
  const details: string[] = [];
  for (const wf of w.list) {
    const missing = jobsWithoutPermissions(wf);
    if (missing.length > 0) {
      details.push(
        `${wf.path}: no top-level permissions block; job${missing.length > 1 ? 's' : ''} ${missing.map((m) => m.id).join(', ')} inherit the default.`,
      );
      evidence.push({ path: wf.path, line: missing[0]?.line ?? 1, snippet: 'no permissions: block' });
    }
    for (const g of writeAllGrants(wf)) {
      details.push(`${wf.path}: ${g.where} grants write-all.`);
      evidence.push({ path: wf.path, line: g.line, snippet: 'permissions: write-all' });
    }
  }
  if (evidence.length === 0) {
    return {
      status: 'pass',
      summary: 'Every workflow declares narrow token permissions.',
      details: parseNotes(f),
    };
  }
  const files = new Set(evidence.map((e) => e.path)).size;
  return {
    status: 'fail',
    summary: `${files} of ${w.list.length} workflow${w.list.length > 1 ? 's' : ''} run with inherited or write-all token permissions.`,
    details: [...details, ...parseNotes(f)],
    evidence,
  };
}

// RG013
function license(f: RepoFacts): Outcome {
  if (!isPublic(f)) return { status: 'n/a', summary: 'Private repository: a licence file is optional.' };
  if (f.repo.license && f.repo.license !== 'NOASSERTION') {
    return { status: 'pass', summary: `Licensed under ${f.repo.license}.` };
  }
  const file = hasFile(f, /^(licen[cs]e|copying)(\.[a-z]+)?$/i);
  if (file) return { status: 'pass', summary: `Has ${file} (not a licence GitHub recognises).` };
  if (f.files.state !== 'ok' && f.files.state !== 'absent')
    return blocked(f.files, 'the file list') as Outcome;
  return { status: 'fail', summary: 'Public repository with no LICENSE file.' };
}

// RG014
function securityPolicy(f: RepoFacts): Outcome {
  if (!isPublic(f))
    return { status: 'n/a', summary: 'Private repository: reporting goes through internal channels.' };
  const file = hasFile(f, /^(\.github\/|docs\/)?security\.(md|markdown|txt|rst)$/i);
  if (file) return { status: 'pass', summary: `Has ${file}.` };
  if (f.inheritedSecurityPolicy) {
    return {
      status: 'pass',
      summary: `Inherits ${f.inheritedSecurityPolicy} from the owner's .github repository.`,
    };
  }
  if (f.files.state !== 'ok' && f.files.state !== 'absent')
    return blocked(f.files, 'the file list') as Outcome;
  return { status: 'fail', summary: 'Public repository with no SECURITY.md, and none is inherited.' };
}

// RG015
function codeowners(f: RepoFacts): Outcome {
  const file = hasFile(f, /^(\.github\/|docs\/)?CODEOWNERS$/);
  if (file) return { status: 'pass', summary: `Has ${file}.` };
  if (f.files.state !== 'ok' && f.files.state !== 'absent')
    return blocked(f.files, 'the file list') as Outcome;
  return { status: 'fail', summary: 'No CODEOWNERS file in the root, .github/ or docs/.' };
}

// RG016
function stale(f: RepoFacts): Outcome {
  if (!f.repo.pushedAt) return { status: 'n/a', summary: 'No push recorded.' };
  const days = Math.floor((f.now.getTime() - new Date(f.repo.pushedAt).getTime()) / DAY_MS);
  if (days > STALE_DAYS) {
    const months = Math.floor(days / 30.4);
    return {
      status: 'fail',
      summary: `No push in ${months} months, and not archived.`,
      details: [`Last push ${f.repo.pushedAt.slice(0, 10)}.`],
    };
  }
  return { status: 'pass', summary: `Last push ${days} day${days === 1 ? '' : 's'} ago.` };
}

// RG017
function outsideAdmins(f: RepoFacts): Outcome {
  if (f.ownerType !== 'Organization') {
    return { status: 'n/a', summary: 'Personal account: outside collaborators are an organisation concept.' };
  }
  const o = f.outsideAdmins;
  if (o.state !== 'ok')
    return blocked(o, 'collaborators') ?? { status: 'n/a', summary: 'No collaborators listed.' };
  if (o.value.length === 0) return { status: 'pass', summary: 'No outside collaborator has admin.' };
  return {
    status: 'fail',
    summary: `${o.value.length} outside collaborator${o.value.length > 1 ? 's have' : ' has'} admin: ${o.value.join(', ')}.`,
  };
}

// RG018
function privateFork(f: RepoFacts): Outcome {
  if (f.ownerType !== 'Organization') return { status: 'n/a', summary: 'Personal account.' };
  if (f.repo.visibility === 'public')
    return { status: 'n/a', summary: 'Public repository: forking is expected.' };
  if (!f.authenticated)
    return { status: 'needs-token', summary: 'Reading private repository settings needs a token.' };
  if (f.repo.allowForking === null)
    return { status: 'no-access', summary: 'The API did not report the forking setting.' };
  return f.repo.allowForking
    ? { status: 'fail', summary: 'Forking is allowed on this private repository.' }
    : { status: 'pass', summary: 'Forking is disabled.' };
}

// RG019
function wiki(f: RepoFacts): Outcome {
  if (!f.repo.hasWiki) return { status: 'pass', summary: 'Wiki is turned off.' };
  if (f.wikiHasPages === true) return { status: 'pass', summary: 'Wiki is on and has pages.' };
  if (f.wikiHasPages === false) return { status: 'fail', summary: 'Wiki is on but has no pages.' };
  return {
    status: 'fail',
    summary: 'Wiki is on. Usage could not be confirmed.',
    details: [
      'The REST API does not say whether a wiki has pages; the CLI checks this, the browser cannot. If the wiki is empty, turn it off.',
    ],
  };
}

const EVALUATORS: Record<string, (f: RepoFacts) => Outcome> = {
  RG001: branchProtection,
  RG002: requiredReviews,
  RG003: forcePushDeletion,
  RG004: (f) => securityFeature(f, 'secretScanning', 'Secret scanning'),
  RG005: (f) => securityFeature(f, 'pushProtection', 'Push protection'),
  RG006: dependabotAlerts,
  RG007: (f) => securityFeature(f, 'dependabotSecurityUpdates', 'Dependabot security updates'),
  RG008: openAlerts,
  RG009: actionsToken,
  RG010: pullRequestTarget,
  RG011: unpinnedActions,
  RG012: workflowPermissions,
  RG013: license,
  RG014: securityPolicy,
  RG015: codeowners,
  RG016: stale,
  RG017: outsideAdmins,
  RG018: privateFork,
  RG019: wiki,
};

/** Checks that still mean something on an empty repository (no commits yet). */
const EMPTY_OK = new Set(['RG004', 'RG005', 'RG006', 'RG007', 'RG009', 'RG016', 'RG017', 'RG018', 'RG019']);

export function evaluateCheck(id: string, f: RepoFacts): CheckResult {
  const def = getCheck(id);
  const evaluator = EVALUATORS[id];
  if (!evaluator) throw new Error(`No evaluator for ${id}`);
  let out: Outcome;
  if (f.repo.archived) {
    out =
      id === 'RG016'
        ? { status: 'pass', summary: 'Archived: read-only.' }
        : { status: 'n/a', summary: 'Archived repositories are read-only.' };
  } else if (f.empty && !EMPTY_OK.has(id)) {
    out = { status: 'n/a', summary: 'Empty repository: no default branch yet.' };
  } else {
    out = evaluator(f);
  }
  const result: CheckResult = {
    checkId: id,
    status: out.status,
    severity: out.status === 'fail' ? (out.severity ?? def.severity) : def.severity,
    summary: out.summary,
  };
  if (out.details && out.details.length > 0) result.details = out.details;
  if (out.evidence && out.evidence.length > 0) result.evidence = out.evidence;
  return result;
}

export function evaluateRepo(f: RepoFacts): CheckResult[] {
  return CHECKS.map((c) => evaluateCheck(c.id, f));
}
