import { formatMarkdown } from '../../core/format/markdown';
import { formatSarif } from '../../core/format/sarif';
import type { AuditReport } from '../../core/types';

export function download(filename: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ExportKind = 'json' | 'sarif' | 'md';

export function exportReport(report: AuditReport, kind: ExportKind) {
  const stamp = report.generatedAt.slice(0, 10);
  const base = `repo-guard-${report.owner.login}-${stamp}`;
  if (kind === 'json') download(`${base}.json`, JSON.stringify(report, null, 2) + '\n', 'application/json');
  if (kind === 'sarif') download(`${base}.sarif`, formatSarif(report), 'application/sarif+json');
  if (kind === 'md') download(`${base}.md`, formatMarkdown(report), 'text/markdown');
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return (
    d.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

export function formatDate(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** Renders `code` spans from check summaries. */
export function splitCode(s: string): { code: boolean; text: string }[] {
  return s
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('`') && part.endsWith('`')
        ? { code: true, text: part.slice(1, -1) }
        : { code: false, text: part },
    );
}
