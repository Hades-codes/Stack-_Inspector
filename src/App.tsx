import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  TrendingDown,
} from 'lucide-react';
import {
  ApiError,
  clear as apiClear,
  getState,
  min as apiMin,
  peek as apiPeek,
  pop as apiPop,
  push as apiPush,
  type StackState,
} from './api';
import { ContractTester } from './components/ContractTester';
import { StackCanvas } from './components/StackCanvas';
import {
  INT64_MAX_STR,
  INT64_MIN_STR,
  MAX_INPUT_LENGTH,
  validateInt64Input,
} from './validation';

const EMPTY_STACK: StackState = {
  items: [],
  size: 0,
  top: null,
  min: null,
};

const POLL_INTERVAL_MS = 3_000;
const MAX_RECENT_ACTIONS = 10;

type ViewTab = 'inspector' | 'contract';

interface BannerMessage {
  kind: 'success' | 'error' | 'info';
  text: string;
  showRetry?: boolean;
}

interface ActionEntry {
  id: number;
  label: string;
  timestamp: string;
  ok: boolean;
}

const SAMPLE_VALUES = [
  { label: 'INT64_MIN', value: INT64_MIN_STR },
  { label: 'INT64_MAX', value: INT64_MAX_STR },
  { label: '0', value: '0' },
  { label: '-42', value: '-42' },
];

function formatRelativeTime(updatedAt: number | null, now: number): string {
  if (updatedAt === null) return 'Not yet synced';
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 5) return 'Updated just now';
  if (seconds < 60) return `Updated ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return `Updated ${minutes}m ago`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ViewTab>('inspector');
  const [stack, setStack] = useState<StackState>(EMPTY_STACK);
  const [input, setInput] = useState('');
  const [touched, setTouched] = useState(false);
  const [serverInputError, setServerInputError] = useState<string | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [outOfSync, setOutOfSync] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [lastPopped, setLastPopped] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [recentActions, setRecentActions] = useState<ActionEntry[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  // Ref guard prevents rapid double-clicks / double Enter before React re-renders `busy`.
  const inFlightRef = useRef(false);
  // Monotonic sequence counter ensures slow older responses never overwrite newer state.
  const requestCounterRef = useRef(0);
  const actionIdRef = useRef(0);

  const validation = validateInt64Input(input);
  const inlineError = serverInputError ?? (touched && !validation.valid ? validation.message : null);
  const isEmpty = stack.size === 0;
  const mutationsDisabled = busy || outOfSync || initialLoading || initialError !== null;

  const recordAction = useCallback((label: string, ok: boolean) => {
    const id = ++actionIdRef.current;
    const timestamp = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setRecentActions((prev) => [{ id, label, timestamp, ok }, ...prev].slice(0, MAX_RECENT_ACTIONS));
  }, []);

  const commitState = useCallback((reqId: number, next: StackState) => {
    if (reqId === requestCounterRef.current) {
      setStack(next);
      setLastUpdatedAt(Date.now());
      setOutOfSync(false);
      setInitialError(null);
    }
  }, []);

  const resyncAfterError = useCallback(
    async (reqId: number) => {
      try {
        const fresh = await getState();
        commitState(reqId, fresh);
      } catch {
        // Resync itself failed — lock mutating actions until user retries and succeeds.
        if (reqId === requestCounterRef.current) {
          setOutOfSync(true);
        }
      }
    },
    [commitState],
  );

  const fetchStateQuietly = useCallback(async () => {
    if (inFlightRef.current) return;
    const reqId = ++requestCounterRef.current;
    try {
      const next = await getState();
      commitState(reqId, next);
    } catch {
      // Do not interrupt active UI with background poll noise; only flag if already out of sync.
    }
  }, [commitState]);

  const loadInitialState = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const reqId = ++requestCounterRef.current;
    setInitialLoading(true);
    setInitialError(null);
    try {
      const next = await getState();
      if (reqId === requestCounterRef.current) {
        setStack(next);
        setLastUpdatedAt(Date.now());
        setOutOfSync(false);
        setBanner(null);
      }
    } catch (err) {
      if (reqId === requestCounterRef.current) {
        const message =
          err instanceof ApiError
            ? err.message
            : 'Cannot reach the server. Is the API running on port 8080?';
        setInitialError(message);
      }
    } finally {
      inFlightRef.current = false;
      if (reqId === requestCounterRef.current) {
        setInitialLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  // Keep relative "Updated just now" label fresh without extra network traffic.
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  // Poll every 3s while tab is visible and idle, plus refetch on focus / visibilitychange.
  useEffect(() => {
    const pollId = window.setInterval(() => {
      if (!document.hidden && !inFlightRef.current) {
        void fetchStateQuietly();
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityOrFocus = () => {
      if (!document.hidden && !inFlightRef.current) {
        void fetchStateQuietly();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [fetchStateQuietly]);

  const refocusInput = useCallback(() => {
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const mapApiError = useCallback((err: unknown): BannerMessage => {
    if (err instanceof ApiError) {
      if (err.code === 'INVALID_VALUE') {
        setServerInputError(err.message);
        return { kind: 'error', text: err.message };
      }
      if (err.code === 'STACK_EMPTY') {
        return { kind: 'error', text: 'The stack is empty' };
      }
      const needsRetry =
        err.code === 'INTERNAL_ERROR' ||
        err.code === 'NETWORK_ERROR' ||
        err.code === 'TIMEOUT' ||
        err.code === 'INVALID_RESPONSE';
      return { kind: 'error', text: err.message, showRetry: needsRetry };
    }
    return {
      kind: 'error',
      text: 'Cannot reach the server. Is the API running on port 8080?',
      showRetry: true,
    };
  }, []);

  const runOperation = useCallback(
    async (actionName: string, fn: (reqId: number) => Promise<void>) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      const reqId = ++requestCounterRef.current;
      setBusy(true);
      setActiveAction(actionName);
      setServerInputError(null);
      try {
        await fn(reqId);
      } catch (err) {
        const mapped = mapApiError(err);
        setBanner(mapped);
        recordAction(`${actionName} failed: ${mapped.text}`, false);
        await resyncAfterError(reqId);
      } finally {
        inFlightRef.current = false;
        setBusy(false);
        setActiveAction(null);
        refocusInput();
      }
    },
    [mapApiError, recordAction, refocusInput, resyncAfterError],
  );

  const handleRefresh = useCallback(() => {
    void runOperation('refresh', async (reqId) => {
      const next = await getState();
      commitState(reqId, next);
      setBanner({ kind: 'info', text: 'Synced with server state.' });
      recordAction('Refreshed state', true);
    });
  }, [commitState, recordAction, runOperation]);

  const handlePush = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (outOfSync || initialError !== null) return;
      setTouched(true);
      setServerInputError(null);
      const check = validateInt64Input(input);
      if (!check.valid) {
        setBanner({ kind: 'error', text: check.message });
        refocusInput();
        return;
      }

      void runOperation('push', async (reqId) => {
        const next = await apiPush(check.value);
        commitState(reqId, next);
        setInput('');
        setTouched(false);
        setBanner({ kind: 'success', text: `Pushed ${check.value}` });
        recordAction(`Pushed ${check.value}`, true);
      });
    },
    [commitState, initialError, input, outOfSync, recordAction, refocusInput, runOperation],
  );

  const handlePaste = useCallback((e: ClipboardEvent<HTMLInputElement>) => {
    const raw = e.clipboardData.getData('text');
    const trimmed = raw.trim();
    // Strip surrounding whitespace only — never alter or drop internal characters.
    if (trimmed !== raw) {
      e.preventDefault();
      setInput(trimmed.slice(0, MAX_INPUT_LENGTH));
      setTouched(true);
      setServerInputError(null);
    }
  }, []);

  const handlePop = useCallback(() => {
    void runOperation('pop', async (reqId) => {
      const result = await apiPop();
      commitState(reqId, result.state);
      setLastPopped(result.popped);
      setBanner({ kind: 'success', text: `Popped ${result.popped}` });
      recordAction(`Popped ${result.popped}`, true);
    });
  }, [commitState, recordAction, runOperation]);

  const handlePeek = useCallback(() => {
    void runOperation('peek', async () => {
      const result = await apiPeek();
      setBanner({ kind: 'info', text: `Top value is ${result.value}` });
      recordAction(`Peeked ${result.value}`, true);
    });
  }, [recordAction, runOperation]);

  const handleMin = useCallback(() => {
    void runOperation('min', async () => {
      const result = await apiMin();
      setBanner({ kind: 'info', text: `Current minimum is ${result.value}` });
      recordAction(`Read min ${result.value}`, true);
    });
  }, [recordAction, runOperation]);

  const handleClear = useCallback(() => {
    void runOperation('clear', async (reqId) => {
      const next = await apiClear();
      commitState(reqId, next);
      setLastPopped(null);
      setBanner({ kind: 'success', text: 'Stack cleared' });
      recordAction('Cleared stack', true);
    });
  }, [commitState, recordAction, runOperation]);

  const handleSilentSync = useCallback(async () => {
    const reqId = ++requestCounterRef.current;
    try {
      const next = await getState();
      commitState(reqId, next);
    } catch {
      if (reqId === requestCounterRef.current) {
        setOutOfSync(true);
      }
    }
  }, [commitState]);

  const bannerClasses =
    banner?.kind === 'error'
      ? 'border-rose-200 bg-rose-50 text-rose-900'
      : banner?.kind === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
        : 'border-indigo-200 bg-indigo-50 text-indigo-900';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-8 px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('inspector');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Stack Inspector
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('inspector')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-5 transition-colors ${
                activeTab === 'inspector'
                  ? 'border-indigo-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Visualizer
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('contract')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-5 transition-colors ${
                activeTab === 'contract'
                  ? 'border-indigo-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              API Contract
            </button>
          </nav>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={busy || initialLoading}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <RefreshCw className={`h-4 w-4 ${activeAction === 'refresh' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[28px]">
              Signed 64-bit integer stack
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Exact decimal string round-tripping across{' '}
              <span className="font-mono text-slate-800">{INT64_MIN_STR}</span> to{' '}
              <span className="font-mono text-slate-800">{INT64_MAX_STR}</span> with O(1) minimum tracking.
            </p>
          </div>
          <span className="text-xs text-slate-500" aria-live="off">
            {formatRelativeTime(lastUpdatedAt, nowTick)}
          </span>
        </div>

        {/* Persistent out-of-sync banner locks mutating buttons until a fetch succeeds */}
        {outOfSync && !initialError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
              <span className="font-medium">
                Out of sync, retry. Controls are paused until the latest stack state loads.
              </span>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={busy}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-700 px-3 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {/* Accessible live region for operation feedback and errors */}
        <div aria-live="polite" aria-atomic="true" className="mb-6 min-h-[44px]">
          {initialError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>Failed to load stack: {initialError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadInitialState()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          ) : banner ? (
            <div
              role={banner.kind === 'error' ? 'alert' : 'status'}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${bannerClasses}`}
            >
              <div className="flex items-center gap-2">
                {banner.kind === 'error' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                ) : (
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      banner.kind === 'success' ? 'text-emerald-600' : 'text-indigo-600'
                    }`}
                  />
                )}
                <span className="break-all font-medium">{banner.text}</span>
              </div>
              {banner.showRetry && (
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              )}
            </div>
          ) : (
            <div className="flex h-[44px] items-center rounded-lg border border-transparent px-1 text-sm text-slate-500">
              {busy ? (
                <span className="inline-flex items-center gap-2 text-indigo-700">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Working...
                </span>
              ) : (
                <span>Ready. Press Enter inside the value field to push.</span>
              )}
            </div>
          )}
        </div>

        {/* Full-width summary strip */}
        <section
          aria-label="Stack summary"
          className="mb-8 grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0"
        >
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Size</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {stack.size}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Top</p>
            <p className="mt-1 break-all font-mono text-lg font-semibold tabular-nums text-indigo-700">
              {stack.top ?? '—'}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500">Minimum</p>
            <p className="mt-1 break-all font-mono text-lg font-semibold tabular-nums text-amber-800">
              {stack.min ?? '—'}
            </p>
          </div>
        </section>

        {activeTab === 'inspector' ? (
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
            {/* Controls + Recent Actions */}
            <div className="space-y-6 lg:col-span-5">
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="text-base font-semibold text-slate-900">Operations</h2>

                <form onSubmit={handlePush} className="mt-4 space-y-3" noValidate>
                  <div>
                    <label
                      htmlFor="stack-value-input"
                      className="mb-1.5 block text-sm font-medium text-slate-700"
                    >
                      Integer value
                    </label>
                    <input
                      ref={inputRef}
                      id="stack-value-input"
                      type="text"
                      inputMode="text"
                      maxLength={MAX_INPUT_LENGTH}
                      autoComplete="off"
                      autoFocus
                      spellCheck={false}
                      placeholder="e.g. 42 or -9223372036854775808"
                      value={input}
                      onChange={(e) => {
                        setInput(e.target.value);
                        if (!touched) setTouched(true);
                        if (serverInputError) setServerInputError(null);
                      }}
                      onPaste={handlePaste}
                      onBlur={() => {
                        if (input.length > 0) setTouched(true);
                      }}
                      aria-invalid={inlineError ? 'true' : 'false'}
                      aria-describedby={inlineError ? 'stack-value-error' : undefined}
                      className={`h-11 w-full rounded-lg border bg-white px-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        inlineError
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                          : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-200'
                      }`}
                    />
                    {inlineError && (
                      <p id="stack-value-error" className="mt-1.5 text-xs font-medium text-rose-700">
                        {inlineError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span>Quick fill:</span>
                    {SAMPLE_VALUES.map((sample) => (
                      <button
                        key={sample.label}
                        type="button"
                        onClick={() => {
                          setInput(sample.value);
                          setTouched(true);
                          setServerInputError(null);
                          refocusInput();
                        }}
                        className="font-mono font-medium text-indigo-600 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        {sample.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={mutationsDisabled || !validation.valid}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    {activeAction === 'push' ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Working...
                      </>
                    ) : (
                      <>
                        <ArrowDownToLine className="h-4 w-4" />
                        Push
                      </>
                    )}
                  </button>
                </form>

                <div className="my-5 border-t border-slate-200" />

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handlePop}
                    disabled={mutationsDisabled || isEmpty}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    <ArrowUpFromLine className="h-4 w-4" />
                    {activeAction === 'pop' ? 'Working...' : 'Pop'}
                  </button>

                  <button
                    type="button"
                    onClick={handlePeek}
                    disabled={mutationsDisabled || isEmpty}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    <Eye className="h-4 w-4" />
                    {activeAction === 'peek' ? 'Working...' : 'Peek'}
                  </button>

                  <button
                    type="button"
                    onClick={handleMin}
                    disabled={mutationsDisabled || isEmpty}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    <TrendingDown className="h-4 w-4" />
                    {activeAction === 'min' ? 'Working...' : 'Min'}
                  </button>

                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={mutationsDisabled || isEmpty}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                    {activeAction === 'clear' ? 'Working...' : 'Clear'}
                  </button>
                </div>

                {lastPopped !== null && (
                  <div className="mt-5 border-t border-slate-200 pt-4 text-sm">
                    <span className="text-slate-500">Last popped: </span>
                    <span className="break-all font-mono font-semibold tabular-nums text-slate-900">
                      {lastPopped}
                    </span>
                  </div>
                )}
              </section>

              {/* Recent actions log (client-side, in-memory, last 10) */}
              <section className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">Recent actions</h2>
                  {recentActions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRecentActions([])}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {recentActions.length === 0 ? (
                  <p className="text-xs text-slate-500">No operations recorded in this session yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {recentActions.map((entry) => (
                      <li key={entry.id} className="flex items-baseline justify-between gap-3 py-1.5">
                        <span
                          className={`break-all font-mono ${
                            entry.ok ? 'text-slate-800' : 'text-rose-700'
                          }`}
                        >
                          {entry.label}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-slate-400">
                          {entry.timestamp}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Vertical stack view */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="mb-4 flex items-center justify-between gap-4">
                <h2 className="text-base font-semibold text-slate-900">Stack memory</h2>
                <span className="text-xs text-slate-500">
                  {stack.size} {stack.size === 1 ? 'item' : 'items'} · Top first
                </span>
              </div>

              <StackCanvas stack={stack} loading={initialLoading} />
            </section>
          </div>
        ) : (
          <section className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Live API contract tester</h2>
              <p className="mt-1 text-sm text-slate-600">
                Execute raw requests directly against <span className="font-mono text-slate-800">/api/stack</span> to verify
                string-only JSON enforcement, Unicode/hex rejection, oversize limits, 404/405 JSON errors, and boundary values.
              </p>
            </div>
            <ContractTester onMutated={handleSilentSync} />
          </section>
        )}
      </main>
    </div>
  );
}
