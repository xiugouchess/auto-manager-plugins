import {
  browserGetState,
  runtimeNow,
  runtimeSleep,
  type BrowserState,
  type ControlNode,
} from '@am/compat';

export const BROWSER_TRANSITION_INITIAL_TIMEOUT_MS = 15_000;
export const BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS = 15_000;
export const BROWSER_TRANSITION_POLL_INTERVAL_MS = 500;
export const BROWSER_TRANSITION_RETRY_INTERVAL_MS = 8_000;
export const BROWSER_TRANSITION_SAME_URL_SETTLE_DELAY_MS = 1_000;

export const BROWSER_TRANSITION_PENDING = 'pending';
export const BROWSER_TRANSITION_REACHED = 'reached';
export const BROWSER_TRANSITION_RETRY = 'retry';

export type BrowserTransitionDecision = 'pending' | 'reached' | 'retry';

export interface BrowserTransitionOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
  retryIntervalMs?: number;
}

export interface BrowserTransitionResult<T> {
  matched: boolean;
  observation: T;
  elapsedMs: number;
  refreshed?: boolean;
}

export interface BrowserTransitionRefreshOptions<T> {
  pollIntervalMs?: number;
  initialTimeoutMs?: number;
  retryTimeoutMs?: number;
  sameURLSettleDelayMs?: number;
  disableSameURLSettle?: boolean;
  fallbackURL?: string;
  getState?: () => BrowserState;
  shouldRefresh?: (state: BrowserState, obs: T) => boolean;
  reload?: (targetURL: string) => void;
  isSamePage?: (obs: T) => boolean;
  onReplayAction?: (obs: T) => void;
  replayAction?: (obs: T) => void;
}

export function runBrowserTransition<T>(
  options: BrowserTransitionOptions | null | undefined,
  observeFn: () => T,
  decideFn: (obs: T) => BrowserTransitionDecision,
): BrowserTransitionResult<T>;
export function runBrowserTransition<T>(
  options: BrowserTransitionOptions | null | undefined,
  retryFn: ((obs: T) => void) | null | undefined,
  observeFn: () => T,
  decideFn: (obs: T) => BrowserTransitionDecision,
): BrowserTransitionResult<T>;
export function runBrowserTransition<T>(
  options: BrowserTransitionOptions | null | undefined,
  retryOrObserveFn: ((obs: T) => void) | (() => T) | null | undefined,
  observeOrDecideFn: (() => T) | ((obs: T) => BrowserTransitionDecision),
  maybeDecideFn?: (obs: T) => BrowserTransitionDecision,
): BrowserTransitionResult<T> {
  const opts = options ?? {};
  const retryFn = maybeDecideFn ? (retryOrObserveFn as ((obs: T) => void) | null | undefined) : null;
  const observeFn = maybeDecideFn ? (observeOrDecideFn as () => T) : (retryOrObserveFn as () => T);
  const decideFn = maybeDecideFn
    ? maybeDecideFn
    : (observeOrDecideFn as (obs: T) => BrowserTransitionDecision);
  const timeoutMs = Math.max(0, opts.timeoutMs ?? BROWSER_TRANSITION_INITIAL_TIMEOUT_MS);
  const pollMs = Math.max(20, opts.pollIntervalMs ?? BROWSER_TRANSITION_POLL_INTERVAL_MS);
  const retryMs = opts.retryIntervalMs ?? BROWSER_TRANSITION_RETRY_INTERVAL_MS;
  const startMs = runtimeNow().unixMs;
  const deadline = startMs + timeoutMs;
  let lastRetryAt = startMs;
  let lastObs!: T;

  while (true) {
    lastObs = observeFn();
    const decision = decideFn(lastObs);
    const nowMs = runtimeNow().unixMs;
    if (decision === BROWSER_TRANSITION_REACHED) {
      return { matched: true, observation: lastObs, elapsedMs: nowMs - startMs };
    }
    if (decision === BROWSER_TRANSITION_RETRY && retryFn && retryMs > 0 && nowMs - lastRetryAt >= retryMs) {
      retryFn(lastObs);
      lastRetryAt = runtimeNow().unixMs;
    }
    if (nowMs >= deadline) {
      return { matched: false, observation: lastObs, elapsedMs: nowMs - startMs };
    }
    const remaining = deadline - nowMs;
    runtimeSleep(Math.min(pollMs, remaining));
  }
}

export function isPageLoadingOrBlank(state: BrowserState): boolean {
  const rawUrl = String(state.url ?? '').trim();
  const pendingUrl = String(state.pendingUrl ?? '').trim();
  if (pendingUrl !== '') return true;
  if (!rawUrl || rawUrl.toLowerCase() === 'about:blank') return true;
  const ready = String(state.readyState ?? '').trim().toLowerCase();
  const text = String(state.text ?? '').trim();
  if (ready === 'loading' && text === '') return true;
  return false;
}

export function normalizeReloadableURL(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'about:blank') return '';
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.toLowerCase();
    if (scheme !== 'http:' && scheme !== 'https:') return '';
    if (!parsed.host.trim()) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function runBrowserTransitionWithRefreshRetry<T>(
  observeFn: () => T,
  matchedFn: (obs: T) => boolean,
  opts: BrowserTransitionRefreshOptions<T>,
): BrowserTransitionResult<T> {
  const pollMs = Math.max(20, opts.pollIntervalMs ?? BROWSER_TRANSITION_POLL_INTERVAL_MS);
  const initialTimeoutMs = opts.initialTimeoutMs ?? BROWSER_TRANSITION_INITIAL_TIMEOUT_MS;
  const retryTimeoutMs = opts.retryTimeoutMs ?? BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS;
  const startMs = runtimeNow().unixMs;

  const first = runBrowserTransition(
    { timeoutMs: initialTimeoutMs, pollIntervalMs: pollMs },
    null,
    observeFn,
    (obs) => (matchedFn(obs) ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (first.matched) {
    return { ...first, refreshed: false };
  }

  let state: BrowserState = { url: '', title: '' };
  if (opts.getState) {
    try {
      state = opts.getState();
    } catch {
      // keep empty state fallback
    }
  }
  const canRefresh = opts.shouldRefresh ? opts.shouldRefresh(state, first.observation) : true;
  if (!canRefresh || !opts.reload) {
    return { ...first, refreshed: false };
  }

  const targetURL =
    normalizeReloadableURL(String(state.pendingUrl ?? '')) ||
    normalizeReloadableURL(String(state.url ?? '')) ||
    normalizeReloadableURL(String(opts.fallbackURL ?? ''));
  if (!targetURL) {
    return { ...first, refreshed: false };
  }

  opts.reload(targetURL);

  if (!opts.disableSameURLSettle && (opts.sameURLSettleDelayMs ?? BROWSER_TRANSITION_SAME_URL_SETTLE_DELAY_MS) > 0) {
    runtimeSleep(opts.sameURLSettleDelayMs ?? BROWSER_TRANSITION_SAME_URL_SETTLE_DELAY_MS);
  }

  if (opts.replayAction && opts.isSamePage) {
    const postReloadObs = observeFn();
    if (matchedFn(postReloadObs)) {
      return {
        matched: true,
        observation: postReloadObs,
        elapsedMs: runtimeNow().unixMs - startMs,
        refreshed: true,
      };
    }
    if (opts.isSamePage(postReloadObs)) {
      opts.onReplayAction?.(postReloadObs);
      opts.replayAction(postReloadObs);
    }
  }

  const second = runBrowserTransition(
    { timeoutMs: retryTimeoutMs, pollIntervalMs: pollMs },
    null,
    observeFn,
    (obs) => (matchedFn(obs) ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  return {
    matched: second.matched,
    observation: second.observation,
    elapsedMs: runtimeNow().unixMs - startMs,
    refreshed: true,
  };
}

export function getBrowserStateSafe(node: ControlNode): BrowserState {
  return browserGetState(node);
}
