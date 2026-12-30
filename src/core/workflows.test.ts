import { describe, expect, it } from 'vitest';
import { analyzeWorkflow, jobsWithoutPermissions, parseUses, writeAllGrants } from './workflows';

const SHA = 'b4ffde65f46336ab88eb53be808477a3936bae11';

describe('parseUses', () => {
  it('treats a full 40-character SHA as pinned', () => {
    expect(parseUses(`tj-actions/changed-files@${SHA}`, 3, 'acme')).toMatchObject({
      pinned: true,
      thirdParty: true,
      owner: 'tj-actions',
    });
  });
  it('treats tags, branches and short SHAs as unpinned', () => {
    expect(parseUses('tj-actions/changed-files@v44', 1, 'acme').pinned).toBe(false);
    expect(parseUses('some/action@main', 1, 'acme').pinned).toBe(false);
    expect(parseUses('some/action@b4ffde6', 1, 'acme').pinned).toBe(false);
    expect(parseUses('some/action', 1, 'acme').pinned).toBe(false);
  });
  it('does not count GitHub-owned or own-org actions as third-party', () => {
    expect(parseUses('actions/checkout@v4', 1, 'acme').thirdParty).toBe(false);
    expect(parseUses('github/codeql-action/upload-sarif@v3', 1, 'acme').thirdParty).toBe(false);
    expect(parseUses('Acme/shared-actions/deploy@v1', 1, 'acme').thirdParty).toBe(false);
  });
  it('recognises local actions, reusable workflows and docker images', () => {
    expect(parseUses('./.github/actions/setup', 1, 'acme')).toMatchObject({ kind: 'local', pinned: true });
    expect(parseUses('octo/workflows/.github/workflows/build.yml@v2', 1, 'acme')).toMatchObject({
      kind: 'reusable-workflow',
      pinned: false,
    });
    expect(parseUses('docker://alpine:3.20', 1, 'acme')).toMatchObject({ kind: 'docker', pinned: false });
    expect(parseUses(`docker://alpine@sha256:${'a'.repeat(64)}`, 1, 'acme').pinned).toBe(true);
  });
});

describe('analyzeWorkflow', () => {
  it('finds pull_request_target in map form, with the right line, and the head checkout', () => {
    const yml = `name: preview
on:
  pull_request_target:
    types: [opened]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - run: npm ci
`;
    const w = analyzeWorkflow('.github/workflows/p.yml', yml, 'acme');
    expect(w.parseError).toBeNull();
    expect(w.triggers).toEqual(['pull_request_target']);
    expect(w.pullRequestTarget).toEqual({ line: 3, checksOutHead: true, headLine: 11 });
  });

  it('finds pull_request_target in list and string forms', () => {
    const list = analyzeWorkflow('a.yml', 'on: [push, pull_request_target]\njobs: {}\n', 'acme');
    expect(list.pullRequestTarget?.checksOutHead).toBe(false);
    expect(list.triggers).toEqual(['push', 'pull_request_target']);
    const str = analyzeWorkflow('b.yml', 'on: pull_request_target\njobs: {}\n', 'acme');
    expect(str.pullRequestTarget?.line).toBe(1);
  });

  it('flags gh pr checkout and git fetch of the head ref in a run step', () => {
    const yml = `on: pull_request_target
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: |
          git fetch origin \${{ github.event.pull_request.head.ref }}
          git checkout FETCH_HEAD
`;
    expect(analyzeWorkflow('x.yml', yml, 'acme').pullRequestTarget?.checksOutHead).toBe(true);
  });

  it('does not flag a pull_request_target workflow that only labels', () => {
    const yml = `on: pull_request_target
permissions:
  pull-requests: write
jobs:
  label:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/labeler@v5
`;
    const w = analyzeWorkflow('l.yml', yml, 'acme');
    expect(w.pullRequestTarget?.checksOutHead).toBe(false);
  });

  it('ignores pull_request_target mentioned only in a comment', () => {
    const yml = `# do not switch this to pull_request_target
on: pull_request
jobs: {}
`;
    expect(analyzeWorkflow('c.yml', yml, 'acme').pullRequestTarget).toBeNull();
  });

  it('collects uses with line numbers from steps and job-level reusable workflows', () => {
    const yml = `on: push
jobs:
  call:
    uses: octo/ci/.github/workflows/build.yml@v1
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@${SHA}
      - name: changed
        uses: "tj-actions/changed-files@v44"
`;
    const w = analyzeWorkflow('u.yml', yml, 'acme');
    expect(w.uses.map((u) => [u.raw, u.line, u.pinned, u.thirdParty])).toEqual([
      ['octo/ci/.github/workflows/build.yml@v1', 4, false, true],
      [`actions/checkout@${SHA}`, 8, true, false],
      ['tj-actions/changed-files@v44', 10, false, true],
    ]);
  });

  it('reports jobs without permissions only when there is no top-level block', () => {
    const none = analyzeWorkflow(
      'n.yml',
      'on: push\njobs:\n  a:\n    runs-on: x\n  b:\n    runs-on: x\n    permissions:\n      contents: read\n',
      'acme',
    );
    expect(jobsWithoutPermissions(none)).toEqual([{ id: 'a', line: 3 }]);
    const top = analyzeWorkflow('t.yml', 'on: push\npermissions: {}\njobs:\n  a:\n    runs-on: x\n', 'acme');
    expect(jobsWithoutPermissions(top)).toEqual([]);
    expect(top.topLevelPermissions).toEqual({ line: 2, value: '{}' });
  });

  it('flags write-all at workflow and job level', () => {
    const w = analyzeWorkflow(
      'w.yml',
      'on: push\npermissions: write-all\njobs:\n  a:\n    runs-on: x\n    permissions: write-all\n',
      'acme',
    );
    expect(writeAllGrants(w)).toEqual([
      { where: 'workflow', line: 2 },
      { where: 'job a', line: 4 },
    ]);
  });

  it('keeps `on` as a string key (YAML 1.2), not boolean true', () => {
    const w = analyzeWorkflow('o.yml', 'on:\n  push:\n    branches: [main]\njobs: {}\n', 'acme');
    expect(w.triggers).toEqual(['push']);
  });

  it('reports invalid YAML without throwing', () => {
    const w = analyzeWorkflow('bad.yml', 'on: [push\njobs:\n  - :\n', 'acme');
    expect(w.parseError).toBeTruthy();
    expect(w.uses).toEqual([]);
  });

  it('rejects a document that is not a mapping', () => {
    expect(analyzeWorkflow('list.yml', '- a\n- b\n', 'acme').parseError).toMatch(/not a YAML mapping/);
  });
});
