import { AmError } from '@am/sdk';

export interface ControlNode {
  id: string;
  name?: string;
  address?: string;
  status?: string;
  [key: string]: unknown;
}

export interface BrowserState {
  url: string;
  title: string;
  ready?: boolean;
  [key: string]: unknown;
}

export interface BrowserActionResult {
  success?: boolean;
  url?: string;
  title?: string;
  [key: string]: unknown;
}

export interface BrowserElement {
  selector?: string;
  index?: number;
  tagName?: string;
  id?: string;
  name?: string;
  type?: string;
  tag?: string;
  text?: string;
  value?: string;
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  visible?: boolean;
  enabled?: boolean;
  attributes?: Record<string, string>;
  [key: string]: unknown;
}

export interface BrowserElementQuery {
  selector?: string;
  text?: string;
  index?: number;
  limit?: number;
  [key: string]: unknown;
}

export interface BrowserClickRequest {
  selector?: string;
  text?: string;
  index?: number;
  timeoutMs?: number;
  [key: string]: unknown;
}

export interface BrowserPageFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  credentials?: string;
  [key: string]: unknown;
}

function nodePayload(node?: ControlNode): { node?: ControlNode } {
  return node ? { node } : {};
}

// --- Browser wrappers ---

export function browserOpenURL(url: string, node?: ControlNode): BrowserActionResult {
  return am.browser.openURL({ ...nodePayload(node), url }) as BrowserActionResult;
}

export function browserOpenURLNoWait(url: string, node?: ControlNode): BrowserActionResult {
  return am.browser.openURLNoWait({ ...nodePayload(node), url }) as BrowserActionResult;
}

export function browserGoBack(node?: ControlNode): unknown {
  return am.browser.goBack(nodePayload(node));
}

export function browserClick(request: BrowserClickRequest | string, node?: ControlNode): BrowserActionResult {
  const reqObj = typeof request === 'string' ? { selector: request } : request;
  return am.browser.click({ ...nodePayload(node), request: reqObj }) as BrowserActionResult;
}

export function browserFill(selector: string, value: string, node?: ControlNode): BrowserActionResult {
  return am.browser.fill({ ...nodePayload(node), selector, value }) as BrowserActionResult;
}

export function browserAppend(selector: string, value: string, node?: ControlNode): BrowserActionResult {
  return am.browser.append({ ...nodePayload(node), selector, value }) as BrowserActionResult;
}

export function browserFillFirst(
  selectors: string[],
  value: string,
  node?: ControlNode,
): BrowserActionResult {
  return am.browser.fillFirst({ ...nodePayload(node), selectors, value }) as BrowserActionResult;
}

export function browserGetElement(selector: string, node?: ControlNode): BrowserElement | null {
  return (am.browser.getElement({ ...nodePayload(node), selector }) as BrowserElement | null) ?? null;
}

export function browserQueryElements(
  query: BrowserElementQuery | string,
  node?: ControlNode,
): BrowserElement[] {
  const queryObj = typeof query === 'string' ? { selector: query } : query;
  const raw = am.browser.queryElements({ ...nodePayload(node), query: queryObj }) as
    | BrowserElement[]
    | { elements?: BrowserElement[] }
    | null
    | undefined;
  if (Array.isArray(raw)) {
    return raw;
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.elements)) {
    return raw.elements;
  }
  return [];
}

export function browserFillCode(code: string, node?: ControlNode): unknown {
  return am.browser.fillCode({ ...nodePayload(node), code });
}

export function browserSelectOption(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.selectOption({ ...nodePayload(node), request });
}

export function browserSubmitForm(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.submitForm({ ...nodePayload(node), request });
}

export function browserGetState(node?: ControlNode): BrowserState {
  return am.browser.getState(nodePayload(node)) as BrowserState;
}

export function browserGetNetworkState(idleMs = 0, node?: ControlNode): Record<string, unknown> {
  return am.browser.getNetworkState({ ...nodePayload(node), idleMs }) as Record<string, unknown>;
}

export function browserGetNetworkRequests(
  idleMs = 0,
  limit = 100,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.getNetworkRequests({ ...nodePayload(node), idleMs, limit }) as Record<string, unknown>;
}

export function browserGetHTML(maxLength = 0, node?: ControlNode): string {
  const res = am.browser.getHTML({ ...nodePayload(node), maxLength });
  if (typeof res === 'string') return res;
  if (res && typeof res === 'object' && typeof (res as { html?: unknown }).html === 'string') {
    return (res as { html: string }).html;
  }
  return String(res ?? '');
}

export function browserScreenshot(node?: ControlNode): {
  format?: string;
  data?: string;
  imageBase64?: string;
  [key: string]: unknown;
} {
  return am.browser.screenshot(nodePayload(node)) as {
    format?: string;
    data?: string;
    imageBase64?: string;
    [key: string]: unknown;
  };
}

export function browserPageFetch(
  request: BrowserPageFetchRequest,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.pageFetch({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserFetchJSON(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.fetchJSON({ ...nodePayload(node), request });
}

export function browserSetCookie(
  name: string,
  value: string,
  maxAge = 0,
  node?: ControlNode,
): unknown {
  return am.browser.setCookie({ ...nodePayload(node), name, value, maxAge });
}

export function browserClearCookies(url: string, node?: ControlNode): void {
  am.browser.clearCookies({ ...nodePayload(node), url });
}

export function browserRemoveLocalStorage(origin: string, key: string, node?: ControlNode): void {
  am.browser.removeLocalStorage({ ...nodePayload(node), origin, key });
}

export function browserExportWebSession(node?: ControlNode): Record<string, unknown> {
  return am.browser.exportWebSession(nodePayload(node)) as Record<string, unknown>;
}

export function browserImportWebSession(snapshot: Record<string, unknown>, node?: ControlNode): void {
  am.browser.importWebSession({ ...nodePayload(node), snapshot });
}

export function browserSetProxy(proxy: Record<string, unknown>, node?: ControlNode): void {
  am.browser.setProxy({ ...nodePayload(node), proxy });
}

export function browserClearProxy(node?: ControlNode): void {
  am.browser.clearProxy(nodePayload(node));
}

export function browserExecuteAction(
  commandType: string,
  params?: Record<string, unknown>,
  waitMs?: number,
  node?: ControlNode,
): unknown {
  return am.browser.executeAction({ ...nodePayload(node), commandType, params, waitMs });
}

export function browserClickPoint(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.clickPoint({ ...nodePayload(node), request });
}

export function browserHoverPoint(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.hoverPoint({ ...nodePayload(node), request });
}

export function browserWheel(
  request: Record<string, unknown>,
  node?: ControlNode,
): unknown {
  return am.browser.wheel({ ...nodePayload(node), request });
}

export function browserLocateElement(
  query: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.locateElement({ ...nodePayload(node), query }) as Record<string, unknown>;
}

export function browserSolveTurnstile(
  request: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.solveTurnstile({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserSolveRecaptchaV2(
  request: Record<string, unknown>,
  profile?: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.solveRecaptchaV2({ ...nodePayload(node), request, profile }) as Record<string, unknown>;
}

export function browserSolveHcaptcha(
  request: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.solveHcaptcha({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserInspectHcaptcha(
  request: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.inspectHcaptcha({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserFramesInspect(
  request: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.frames.inspect({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserFramesClick(
  request: Record<string, unknown>,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.frames.click({ ...nodePayload(node), request }) as Record<string, unknown>;
}

export function browserAddonsList(
  types?: string[],
  includeBuiltins?: boolean,
  node?: ControlNode,
): unknown[] {
  return (
    (am.browser.addons.call({
      ...nodePayload(node),
      action: 'list',
      types,
      includeBuiltins,
    }) as unknown[]) ?? []
  );
}

export function browserAddonsSetEnabled(
  addonId: string,
  enabled: boolean,
  node?: ControlNode,
): Record<string, unknown> {
  return am.browser.addons.call({
    ...nodePayload(node),
    action: 'setEnabled',
    addonId,
    enabled,
  }) as Record<string, unknown>;
}

// --- ControlNodes wrappers ---

export function controlNodesAcquire(request: Record<string, unknown>): ControlNode {
  return am.controlNodes.acquire({ request }) as ControlNode;
}

export function controlNodesRelease(node: ControlNode): void {
  am.controlNodes.release({ node });
}

export function controlNodesReleaseScope(scopeId: string): { released: number } {
  return am.controlNodes.releaseScope({ scopeId }) as { released: number };
}

export function controlNodesInitBrowser(
  request: Record<string, unknown> = {},
): { node: ControlNode; session?: Record<string, unknown> } {
  return am.controlNodes.initBrowser({ request }) as {
    node: ControlNode;
    session?: Record<string, unknown>;
  };
}

export function controlNodesInitBrowserProtocol(
  request: Record<string, unknown> = {},
): {
  node: ControlNode;
  session?: Record<string, unknown>;
  webSessionKey?: string;
  persistenceMode?: string;
  snapshot?: Record<string, unknown>;
} {
  return am.controlNodes.initBrowserProtocol({ request }) as {
    node: ControlNode;
    session?: Record<string, unknown>;
    webSessionKey?: string;
    persistenceMode?: string;
    snapshot?: Record<string, unknown>;
  };
}

export function controlNodesInitProtocol(
  request: Record<string, unknown> = {},
): {
  webSessionKey?: string;
  persistenceMode?: string;
  hadSavedState?: boolean;
  snapshot?: Record<string, unknown>;
} {
  return am.controlNodes.initProtocol({ request }) as {
    webSessionKey?: string;
    persistenceMode?: string;
    hadSavedState?: boolean;
    snapshot?: Record<string, unknown>;
  };
}

export function controlNodesBorrowBrowserForProtocol(): ControlNode {
  return am.controlNodes.borrowBrowserForProtocol({}) as ControlNode;
}

export function controlNodesFinalizeProtocol(): void {
  am.controlNodes.finalizeProtocol({});
}

export function controlNodesReleaseBrowser(node?: ControlNode): { released: boolean } {
  return am.controlNodes.releaseBrowser(nodePayload(node)) as { released: boolean };
}

export function controlNodesRecaptchaReady(profile: Record<string, unknown> = {}): boolean {
  const res = am.controlNodes.recaptchaReady({ profile }) as { ready?: boolean } | null;
  return Boolean(res?.ready);
}

export function controlNodesRecognizeRecaptchaGrid(
  request: Record<string, unknown>,
  profile: Record<string, unknown> = {},
): Record<string, unknown> {
  return am.controlNodes.recognizeRecaptchaGrid({ profile, request }) as Record<string, unknown>;
}

export function controlNodesRecognizeRecaptchaGridBatch(
  requests: Record<string, unknown>[],
  profile?: Record<string, unknown>,
): {
  durationMs: number;
  results: Array<{ index: number; result?: Record<string, unknown>; error?: string }>;
} {
  return am.controlNodes.recognizeRecaptchaGridBatch({ profile, requests });
}

/**
 * Poll `fn()` until it returns a truthy value (not `null`, `undefined`, or `false`)
 * or `timeoutMs` elapses, sleeping `intervalMs` via `am.runtime.sleep` between checks.
 */
export function waitUntil<T>(
  timeoutMs: number,
  intervalMs: number,
  fn: () => T | null | undefined | false,
  options?: { errorMessage?: string },
): T {
  const startMs = am.runtime.now().unixMs;
  const deadline = startMs + Math.max(0, timeoutMs);
  const sleepStep = Math.max(10, intervalMs);

  while (true) {
    const value = fn();
    if (value !== null && value !== undefined && value !== false) {
      return value;
    }
    const nowMs = am.runtime.now().unixMs;
    if (nowMs >= deadline) {
      throw new AmError(
        'TIMEOUT',
        options?.errorMessage ?? `waitUntil timed out after ${timeoutMs}ms`,
      );
    }
    const remaining = deadline - nowMs;
    am.runtime.sleep({ ms: Math.min(sleepStep, remaining) });
  }
}
