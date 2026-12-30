/**
 * Data marks: the score medallion, severity chevrons and the status glyphs used in the matrix.
 * These encode values, so they are drawn here rather than taken from an icon set.
 */
import type { CheckStatus, Grade, Severity } from '../../core/types';

export function Medallion({
  score,
  grade,
  size = 120,
  label,
}: {
  score: number;
  grade: Grade;
  size?: number;
  label?: string;
}) {
  // Small medallions get fewer, chunkier segments so the rim still reads as a gauge.
  const SEGMENTS = size < 80 ? 12 : 24;
  const gap = size < 80 ? 0.09 : 0.05;
  const lit = Math.round((score / 100) * SEGMENTS);
  const strong = grade === 'A' || grade === 'B';
  const segs = Array.from({ length: SEGMENTS }, (_, i) => {
    const a0 = (i / SEGMENTS) * Math.PI * 2 - Math.PI / 2 + gap;
    const a1 = ((i + 1) / SEGMENTS) * Math.PI * 2 - Math.PI / 2 - gap;
    const r0 = size < 80 ? 45 : 47;
    const r1 = 56;
    const p = (r: number, a: number) =>
      `${(60 + r * Math.cos(a)).toFixed(2)} ${(60 + r * Math.sin(a)).toFixed(2)}`;
    return (
      <path
        key={i}
        d={`M ${p(r0, a0)} L ${p(r1, a0)} A ${r1} ${r1} 0 0 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 0 0 ${p(r0, a0)} Z`}
        className={i < lit ? 'med__seg med__seg--on' : 'med__seg'}
      />
    );
  });
  return (
    <svg
      className={`med ${strong ? 'med--strong' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label={label ?? `Score ${score} out of 100, grade ${grade}`}
    >
      {segs}
      <circle cx="60" cy="60" r="42" className="med__plate" />
      <circle cx="60" cy="60" r="37.5" className="med__ring" />
      <text x="60" y="63" textAnchor="middle" dominantBaseline="middle" className="med__grade">
        {grade}
      </text>
      <text x="60" y="88" textAnchor="middle" className="med__score">
        {score}
      </text>
    </svg>
  );
}

const CHEVRONS: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Rank insignia: four chevrons for critical down to one for low. */
export function Chevrons({ severity, size = 14 }: { severity: Severity; size?: number }) {
  const n = CHEVRONS[severity];
  return (
    <svg
      className={`chev chev--${severity}`}
      width={size}
      height={size}
      viewBox="0 0 14 14"
      aria-hidden="true"
    >
      {Array.from({ length: 4 }, (_, i) => (
        <path
          key={i}
          d={`M2 ${11.5 - i * 3} L7 ${8.5 - i * 3} L12 ${11.5 - i * 3}`}
          className={i < n ? 'chev__on' : 'chev__off'}
        />
      ))}
    </svg>
  );
}

export function SeverityTag({ severity }: { severity: Severity }) {
  return (
    <span className={`sev sev--${severity}`}>
      <Chevrons severity={severity} />
      {severity}
    </span>
  );
}

/** One cell of the matrix. Shape carries the meaning, colour only reinforces it. */
export function StatusGlyph({ status, severity }: { status: CheckStatus; severity?: Severity | undefined }) {
  switch (status) {
    case 'pass':
      return (
        <svg className="glyph glyph--pass" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
          <path d="M4.6 8.2 7 10.5l4.4-5" />
        </svg>
      );
    case 'fail':
      return (
        <svg
          className={`glyph glyph--fail glyph--${severity ?? 'high'}`}
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
          <path d="M5 5l6 6M11 5l-6 6" />
        </svg>
      );
    case 'needs-token':
      return (
        <svg className="glyph glyph--token" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
          <circle cx="6" cy="8" r="2" />
          <path d="M8 8h4.5M11 8v2" />
        </svg>
      );
    case 'no-access':
      return (
        <svg className="glyph glyph--noaccess" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
          <path d="M5 8h6" />
        </svg>
      );
    case 'error':
      return (
        <svg className="glyph glyph--error" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2" />
          <path d="M8 4.5v4.5M8 11v.5" />
        </svg>
      );
    default:
      return (
        <svg className="glyph glyph--na" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="1.4" />
        </svg>
      );
  }
}

export function Logo() {
  return (
    <svg className="logo" width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M16 2 4 6.5v8.2c0 7.4 5 12.9 12 15.3 7-2.4 12-7.9 12-15.3V6.5z"
        className="logo__plate"
        strokeLinejoin="round"
      />
      <path d="m10.5 15.5 4 4 7-8" className="logo__tick" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
