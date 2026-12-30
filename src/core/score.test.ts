import { describe, expect, it } from 'vitest';
import { atOrAbove, gradeFor, scoreResults, summarize } from './score';
import type { CheckResult, CheckStatus, RepoReport, Severity } from './types';

const r = (status: CheckStatus, severity: Severity, id = 'RG001'): CheckResult => ({
  checkId: id,
  status,
  severity,
  summary: '',
});

describe('scoreResults', () => {
  it('is the severity-weighted share of passing answered checks', () => {
    // high 6 + medium 3 pass, low 1 fails: 9 / 10
    expect(scoreResults([r('pass', 'high'), r('pass', 'medium'), r('fail', 'low')]).score).toBe(90);
    // high fails: 4 / 10
    expect(scoreResults([r('fail', 'high'), r('pass', 'medium'), r('pass', 'low')]).score).toBe(40);
  });

  it('leaves unanswered results out of the score and reports them as coverage', () => {
    const { score, coverage } = scoreResults([
      r('pass', 'high'),
      r('needs-token', 'high'),
      r('no-access', 'medium'),
      r('error', 'low'),
      r('n/a', 'high'),
    ]);
    expect(score).toBe(100);
    expect(coverage).toBe(0.25);
  });

  it('caps the score at 59 when anything critical fails', () => {
    const results = [r('fail', 'critical'), ...Array.from({ length: 30 }, () => r('pass', 'high'))];
    const { score } = scoreResults(results);
    expect(score).toBe(59);
    expect(gradeFor(score)).toBe('F');
  });

  it('scores 100 with full coverage when nothing applies', () => {
    expect(scoreResults([r('n/a', 'high')])).toEqual({ score: 100, coverage: 1 });
  });
});

describe('gradeFor', () => {
  it('uses 90/80/70/60 boundaries', () => {
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(gradeFor)).toEqual([
      'A',
      'A',
      'B',
      'B',
      'C',
      'C',
      'D',
      'D',
      'F',
      'F',
    ]);
  });
});

describe('atOrAbove', () => {
  it('orders critical > high > medium > low', () => {
    expect(atOrAbove('critical', 'high')).toBe(true);
    expect(atOrAbove('high', 'high')).toBe(true);
    expect(atOrAbove('medium', 'high')).toBe(false);
    expect(atOrAbove('low', 'low')).toBe(true);
  });
});

describe('summarize', () => {
  const repo = (score: number, results: CheckResult[]): RepoReport => ({
    name: String(score),
    fullName: `o/${score}`,
    url: '',
    visibility: 'public',
    defaultBranch: 'main',
    archived: false,
    fork: false,
    pushedAt: null,
    language: null,
    description: null,
    score,
    grade: gradeFor(score),
    coverage: 1,
    results,
  });

  it('averages repository scores and counts statuses and failing severities', () => {
    const s = summarize([
      repo(100, [r('pass', 'high'), r('n/a', 'low')]),
      repo(41, [r('fail', 'high'), r('fail', 'critical'), r('needs-token', 'medium')]),
    ]);
    expect(s.score).toBe(71);
    expect(s.grade).toBe('C');
    expect(s.counts).toEqual({ pass: 1, fail: 2, 'needs-token': 1, 'no-access': 0, 'n/a': 1, error: 0 });
    expect(s.failsBySeverity).toEqual({ critical: 1, high: 1, medium: 0, low: 0 });
    expect(s.coverage).toBe(0.75);
  });

  it('handles an owner with no repositories', () => {
    expect(summarize([])).toMatchObject({ score: 0, repos: 0, coverage: 0 });
  });
});
