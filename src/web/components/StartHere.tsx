import { X } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

const KEY = 'repo-guard.start-here.dismissed';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** First-visit explainer. Only the dismissal is remembered; nothing about scans or tokens is stored. */
export function StartHere() {
  const [hidden, setHidden] = useState(readDismissed);
  if (hidden) return null;
  return (
    <section className="start" aria-labelledby="start-h">
      <div>
        <h2 id="start-h">Start here</h2>
        <p>
          GitHub is where a company keeps its code and the robots that ship it. Repo Guard checks every
          repository an organisation owns for the settings that stop a leaked password, an unreviewed change
          or a hijacked build from reaching production, then grades each one and says exactly how to fix it.
        </p>
        <p>
          You are looking at a sample audit of <strong>Cedarline Health</strong>, a fictional clinic group.
          Open the red-flag repository <Link to="/repo/patient-portal-web">patient-portal-web</Link>, or{' '}
          <Link to="/scan">scan a real account</Link>. The same engine runs as a command-line tool in CI.
        </p>
      </div>
      <button
        type="button"
        className="iconbtn"
        aria-label="Hide the Start here panel"
        onClick={() => {
          setHidden(true);
          try {
            localStorage.setItem(KEY, '1');
          } catch {
            /* private mode: the panel simply comes back next visit */
          }
        }}
      >
        <X size={18} />
      </button>
    </section>
  );
}
