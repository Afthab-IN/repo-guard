import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AuditProgress } from '../core/audit';
import type { FetchLike } from '../core/github';
import type { AuditReport } from '../core/types';

export type ReportSource = 'demo' | 'live';

export interface ScanRequest {
  owner: string;
  /** Held only in memory for the life of the scan. Never stored, logged or put in a URL. */
  token: string;
  includeForks: boolean;
  includeArchived: boolean;
  limit: number | null;
}

export interface ScanState {
  running: boolean;
  owner: string | null;
  progress: AuditProgress | null;
  error: string | null;
}

interface Ctx {
  report: AuditReport | null;
  source: ReportSource;
  loadError: string | null;
  scan: ScanState;
  startScan: (req: ScanRequest) => Promise<boolean>;
  cancelScan: () => void;
  showDemo: () => void;
}

const ReportContext = createContext<Ctx | null>(null);

let demoCache: AuditReport | null = null;
async function loadDemo(): Promise<AuditReport> {
  if (demoCache) return demoCache;
  const mod = await import('./demo/cedarline-health.json');
  demoCache = mod.default as unknown as AuditReport;
  return demoCache;
}

export function ReportProvider({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<AuditReport | null>(null);
  const [source, setSource] = useState<ReportSource>('demo');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanState>({ running: false, owner: null, progress: null, error: null });
  const abortRef = useRef<{ aborted: boolean } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    loadDemo()
      .then((r) => {
        if (alive) setReport((cur) => cur ?? r);
      })
      .catch(() => alive && setLoadError('The demo report could not be loaded.'));
    return () => {
      alive = false;
    };
  }, []);

  const showDemo = useCallback(() => {
    void loadDemo().then((r) => {
      setReport(r);
      setSource('demo');
    });
  }, []);

  const cancelScan = useCallback(() => {
    if (abortRef.current) abortRef.current.aborted = true;
    controllerRef.current?.abort();
  }, []);

  const startScan = useCallback(async (req: ScanRequest): Promise<boolean> => {
    const signal = { aborted: false };
    const controller = new AbortController();
    abortRef.current = signal;
    controllerRef.current = controller;
    setScan({ running: true, owner: req.owner, progress: null, error: null });
    try {
      // Loaded on demand so the first paint (demo mode) does not pay for the YAML parser.
      const { runAudit } = await import('../core/audit');
      const fetchFn: FetchLike = (url, init) =>
        window.fetch(url, {
          method: init.method,
          headers: init.headers,
          signal: controller.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        });
      const result = await runAudit({
        owner: req.owner,
        token: req.token || undefined,
        fetch: fetchFn,
        includeForks: req.includeForks,
        includeArchived: req.includeArchived,
        limit: req.limit,
        concurrency: req.token ? 4 : 2,
        signal,
        maxWaitSeconds: 90,
        onProgress: (p) => setScan((s) => ({ ...s, progress: p })),
      });
      setReport(result);
      setSource('live');
      setScan({ running: false, owner: req.owner, progress: null, error: null });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setScan({ running: false, owner: req.owner, progress: null, error: message });
      return false;
    } finally {
      abortRef.current = null;
      controllerRef.current = null;
    }
  }, []);

  const value = useMemo(
    () => ({ report, source, loadError, scan, startScan, cancelScan, showDemo }),
    [report, source, loadError, scan, startScan, cancelScan, showDemo],
  );
  return <ReportContext.Provider value={value}>{children}</ReportContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useReport(): Ctx {
  const ctx = useContext(ReportContext);
  if (!ctx) throw new Error('useReport outside ReportProvider');
  return ctx;
}
