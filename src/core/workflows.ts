/**
 * Static analysis of GitHub Actions workflow files. Parses YAML properly (flow lists, maps, quoted
 * keys) and keeps line numbers so findings can point at the exact line in SARIF and in the UI.
 */
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Node, type YAMLMap } from 'yaml';

export interface ActionUse {
  /** The full `uses:` value, e.g. tj-actions/changed-files@v44. */
  raw: string;
  line: number;
  kind: 'action' | 'reusable-workflow' | 'docker' | 'local';
  owner: string | null;
  ref: string | null;
  pinned: boolean;
  /** Not owned by GitHub (actions/*, github/*) and not owned by the audited account. */
  thirdParty: boolean;
}

export interface WorkflowAnalysis {
  path: string;
  parseError: string | null;
  triggers: string[];
  pullRequestTarget: { line: number; checksOutHead: boolean; headLine: number | null } | null;
  topLevelPermissions: { line: number; value: string } | null;
  jobs: { id: string; line: number; permissions: string | null }[];
  uses: ActionUse[];
}

const FIRST_PARTY = new Set(['actions', 'github']);
const SHA = /^[0-9a-f]{40}$/;
/** Expressions that point a checkout at untrusted pull request code. */
const HEAD_REF = /github\.event\.pull_request\.head\.(sha|ref)|github\.head_ref|refs\/pull\//;

function lineOf(node: Node | null | undefined, lc: LineCounter): number {
  const offset = node?.range?.[0];
  return offset === undefined ? 1 : lc.linePos(offset).line;
}

function pair(map: YAMLMap, key: string) {
  return map.items.find((p) => isScalar(p.key) && String(p.key.value) === key) ?? null;
}

function scalarText(node: unknown): string | null {
  if (isScalar(node)) return node.value === null ? '' : String(node.value);
  return null;
}

function describePermissions(node: unknown): string {
  if (isScalar(node)) return String(node.value);
  if (isMap(node)) {
    const parts = node.items.map(
      (p) => `${String(isScalar(p.key) ? p.key.value : '?')}: ${scalarText(p.value)}`,
    );
    return parts.length ? `{ ${parts.join(', ')} }` : '{}';
  }
  return 'set';
}

export function parseUses(raw: string, line: number, auditedOwner: string): ActionUse {
  const value = raw.trim();
  if (value.startsWith('./') || value.startsWith('../')) {
    return { raw: value, line, kind: 'local', owner: null, ref: null, pinned: true, thirdParty: false };
  }
  if (value.startsWith('docker://')) {
    const pinned = /@sha256:[0-9a-f]{64}$/.test(value);
    return { raw: value, line, kind: 'docker', owner: null, ref: null, pinned, thirdParty: true };
  }
  const at = value.lastIndexOf('@');
  const target = at === -1 ? value : value.slice(0, at);
  const ref = at === -1 ? null : value.slice(at + 1);
  const owner = target.split('/')[0] ?? null;
  const kind = /\.ya?ml$/.test(target) ? 'reusable-workflow' : 'action';
  const thirdParty =
    owner !== null &&
    !FIRST_PARTY.has(owner.toLowerCase()) &&
    owner.toLowerCase() !== auditedOwner.toLowerCase();
  return { raw: value, line, kind, owner, ref, pinned: ref !== null && SHA.test(ref), thirdParty };
}

function triggersOf(node: unknown): string[] {
  if (isScalar(node)) return [String(node.value)];
  if (isSeq(node)) return node.items.map((i) => scalarText(i)).filter((s): s is string => s !== null);
  if (isMap(node)) return node.items.map((p) => (isScalar(p.key) ? String(p.key.value) : '')).filter(Boolean);
  return [];
}

export function analyzeWorkflow(path: string, text: string, auditedOwner: string): WorkflowAnalysis {
  const result: WorkflowAnalysis = {
    path,
    parseError: null,
    triggers: [],
    pullRequestTarget: null,
    topLevelPermissions: null,
    jobs: [],
    uses: [],
  };
  const lc = new LineCounter();
  // YAML 1.2 core schema: `on` stays the string "on" (YAML 1.1 would read it as boolean true).
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  if (doc.errors.length > 0) {
    result.parseError = doc.errors[0]?.message.split('\n')[0] ?? 'invalid YAML';
    return result;
  }
  const root = doc.contents;
  if (!isMap(root)) {
    result.parseError = 'The workflow is not a YAML mapping.';
    return result;
  }

  const on = pair(root, 'on') ?? pair(root, 'true');
  if (on) {
    result.triggers = triggersOf(on.value);
    if (result.triggers.includes('pull_request_target')) {
      let line = lineOf(on.key as Node, lc);
      if (isMap(on.value)) {
        const p = pair(on.value, 'pull_request_target');
        if (p) line = lineOf(p.key as Node, lc);
      } else if (isSeq(on.value)) {
        const item = on.value.items.find((i) => scalarText(i) === 'pull_request_target');
        line = lineOf(item as Node, lc);
      }
      result.pullRequestTarget = { line, checksOutHead: false, headLine: null };
    }
  }

  const perms = pair(root, 'permissions');
  if (perms) {
    result.topLevelPermissions = {
      line: lineOf(perms.key as Node, lc),
      value: describePermissions(perms.value),
    };
  }

  const jobs = pair(root, 'jobs');
  if (jobs && isMap(jobs.value)) {
    for (const jobPair of jobs.value.items) {
      const id = isScalar(jobPair.key) ? String(jobPair.key.value) : '?';
      const job = jobPair.value;
      const jobLine = lineOf(jobPair.key as Node, lc);
      if (!isMap(job)) {
        result.jobs.push({ id, line: jobLine, permissions: null });
        continue;
      }
      const jp = pair(job, 'permissions');
      result.jobs.push({ id, line: jobLine, permissions: jp ? describePermissions(jp.value) : null });

      const jobUses = pair(job, 'uses');
      const jobUsesText = jobUses ? scalarText(jobUses.value) : null;
      if (jobUses && jobUsesText) {
        result.uses.push(parseUses(jobUsesText, lineOf(jobUses.value as Node, lc), auditedOwner));
      }

      const steps = pair(job, 'steps');
      if (!steps || !isSeq(steps.value)) continue;
      for (const step of steps.value.items) {
        if (!isMap(step)) continue;
        const u = pair(step, 'uses');
        const usesText = u ? scalarText(u.value) : null;
        if (u && usesText) {
          result.uses.push(parseUses(usesText, lineOf(u.value as Node, lc), auditedOwner));
        }
        if (!result.pullRequestTarget) continue;
        // Does this step put the pull request's own code on the runner?
        const withPair = pair(step, 'with');
        const refPair = withPair && isMap(withPair.value) ? pair(withPair.value, 'ref') : null;
        const refText = refPair ? scalarText(refPair.value) : null;
        const isCheckout = usesText !== null && /^actions\/checkout@/i.test(usesText);
        const run = pair(step, 'run');
        const runText = run ? scalarText(run.value) : null;
        const hit =
          (isCheckout && refText !== null && HEAD_REF.test(refText)) ||
          (runText !== null &&
            /(git\s+(fetch|checkout)|gh\s+pr\s+checkout)/.test(runText) &&
            HEAD_REF.test(runText)) ||
          (runText !== null && /gh\s+pr\s+checkout/.test(runText));
        if (hit && !result.pullRequestTarget.checksOutHead) {
          result.pullRequestTarget.checksOutHead = true;
          result.pullRequestTarget.headLine = lineOf((refPair?.value ?? run?.value) as Node, lc);
        }
      }
    }
  }
  return result;
}

/** Jobs that run with the repository default token permissions because nothing narrows them. */
export function jobsWithoutPermissions(w: WorkflowAnalysis): { id: string; line: number }[] {
  if (w.topLevelPermissions) return [];
  return w.jobs.filter((j) => j.permissions === null).map(({ id, line }) => ({ id, line }));
}

/** `permissions: write-all` anywhere is as bad as having no block at all. */
export function writeAllGrants(w: WorkflowAnalysis): { where: string; line: number }[] {
  const out: { where: string; line: number }[] = [];
  if (w.topLevelPermissions?.value === 'write-all')
    out.push({ where: 'workflow', line: w.topLevelPermissions.line });
  for (const j of w.jobs) if (j.permissions === 'write-all') out.push({ where: `job ${j.id}`, line: j.line });
  return out;
}
