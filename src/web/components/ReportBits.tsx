import { DownloadSimple, Printer, Warning, Key } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import type { AuditReport } from '../../core/types';
import { exportReport } from '../lib/util';
import { useReport } from '../state';

export function Banners({ report }: { report: AuditReport }) {
  const { source, showDemo } = useReport();
  const needToken = report.summary.counts['needs-token'];
  const noAccess = report.summary.counts['no-access'];
  return (
    <>
      {source === 'live' && (
        <div className="banner banner--info" role="status">
          <span>
            Live scan of <strong>{report.owner.login}</strong>. It lives in this tab only; reload and it is
            gone.
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={showDemo}>
            Back to demo
          </button>
        </div>
      )}
      {report.incomplete && (
        <div className="banner banner--warn" role="alert" data-testid="incomplete">
          <Warning size={18} weight="bold" aria-hidden="true" />
          <span>
            <strong>Incomplete.</strong> {report.incomplete.message} The repositories below were finished; the
            rest are listed as not reached.
          </span>
        </div>
      )}
      {!report.authenticated && needToken > 0 && (
        <div className="banner banner--token" data-testid="needs-token-banner">
          <Key size={18} weight="bold" aria-hidden="true" />
          <span>
            Scanned without a token: {needToken} results need one (secret scanning, Dependabot, Actions
            settings, collaborators). <Link to="/scan">Add a read-only token</Link> to answer them.
          </span>
        </div>
      )}
      {report.authenticated && noAccess > 0 && (
        <div className="banner banner--token">
          <Key size={18} weight="bold" aria-hidden="true" />
          <span>
            {noAccess} results could not be read with this token. Admin on those repositories, or the scopes
            listed under <Link to="/ci#token">CLI and CI</Link>, would answer them.
          </span>
        </div>
      )}
    </>
  );
}

export function ExportBar({ report }: { report: AuditReport }) {
  return (
    <div className="exports" role="group" aria-label="Export this report">
      <span className="exports__label">Export</span>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => exportReport(report, 'sarif')}>
        <DownloadSimple size={15} aria-hidden="true" /> SARIF
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => exportReport(report, 'md')}>
        <DownloadSimple size={15} aria-hidden="true" /> Markdown
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => exportReport(report, 'json')}>
        <DownloadSimple size={15} aria-hidden="true" /> JSON
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => window.print()}>
        <Printer size={15} aria-hidden="true" /> Print
      </button>
    </div>
  );
}
