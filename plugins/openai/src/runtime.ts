import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type AccountRecord,
  type TaskConfig,
  accountWebSessionKey,
  buildProxyRequest,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  proxyResolveBrowser,
  runtimeAddSummaryCounter,
  runtimeLog,
  runtimeLogEvent,
  runtimeReportIssue,
  runtimeSetLastProxy,
  runtimeSetPhoneVerification,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeStateGet,
  runtimeStateSet,
  snapshotHasCookies,
  taskWebSessionKey,
  webSessionPrepare,
  webSessionSave,
} from '@am/compat';
import { deleteAccount, listAccounts, updateAccount, type AuthPlatformClientConfig, type PlatformAccount } from './platform_client.ts';
import type { ProxyBinding } from './linkproxy.ts';
export type { AuthPlatformClientConfig };

export type Account = AccountRecord;
export type NodeExecutionRequest = NodeRequest;
export type { ProxyBinding };

export function outcomeComplete(signal?: string, resultMessage?: string): NodeOutcome {
  return {
    status: 'complete',
    ...(signal ? { signal } : {}),
    ...(resultMessage ? { resultMessage } : {}),
  };
}

export function outcomeFailed(resultMessage: string): NodeOutcome {
  return {
    status: 'failed',
    resultMessage,
  };
}
import {
  ACCOUNT_AUTHORIZATION_AUTHORIZED,
  ACCOUNT_AUTHORIZATION_FAILED,
  ACCOUNT_FIELD_AT,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_WORKSPACES,
  ACCOUNT_FIELD_BOUND_PHONE,
  ACCOUNT_FIELD_JOINED_WORKSPACES,
  ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID,
  ACCOUNT_FIELD_PHONE_BINDING_STATUS,
  ACCOUNT_FIELD_REGISTRATION_COUNTRY,
  ACCOUNT_FIELD_REGISTRATION_IP,
  ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_PHONE_BINDING_TEMPORARY,
  ACCOUNT_PHONE_BINDING_UNBOUND,
  ACCOUNT_PHONE_BINDING_UNKNOWN,
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_INVALID,
  ACCOUNT_REGISTRATION_RATE_LIMITED,
  ACCOUNT_REGISTRATION_REGISTERED,
  MODULE_OPENAI,
  OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM,
  OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM,
  OPENAI_AT_LINK_PROXY_MODE_FIXED,
  OPENAI_AT_LINK_PROXY_MODE_ROTATE,
  OPENAI_AT_LINK_SETTING_ATTEMPTS,
  OPENAI_AT_LINK_SETTING_COUNTRY,
  OPENAI_AT_LINK_SETTING_PROXY_MODE,
  OPENAI_AT_LINK_STATE_ACTIVE_PROXY,
  OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION,
  OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
  OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK,
  OPENAI_EXECUTION_RANGE_SHORT_LINK,
  OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS,
  openAIPayPalPaymentEnabled,
  OPENAI_FILTER_MODE_EXCLUDE,
  OPENAI_FILTER_MODE_INCLUDE,
  OPENAI_LOGIN_MODE_EMAIL,
  OPENAI_LOGIN_MODE_SSO,
  OPENAI_PAYPAL_STATE_AUTHORIZE,
  OPENAI_PAYPAL_STATE_BOOTSTRAP,
  OPENAI_PAYPAL_STATE_PAYPAL_URL,
  OPENAI_PAYPAL_STATE_PROFILE,
  OPENAI_PAYPAL_STATE_SIGNUP,
  OPENAI_PAYPAL_STATE_STRIPE_LINK,
  OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL,
  OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY,
  OPENAI_SIGNAL_ACCOUNT_REGISTERED,
  OPENAI_SIGNAL_AT_READY,
  OPENAI_SIGNAL_OAUTH_SESSION_INVALID,
  OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
  OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
  OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
  OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID,
  OPENAI_SSO_LOGIN_AUTH_CODE,
  OPENAI_SSO_LOGIN_PASSWORD,
  OPENAI_STATE_PERSONAL_ACCESS_TOKEN,
  RUN_SUMMARY_COUNTER_BANNED,
  RUN_SUMMARY_COUNTER_RATE_LIMITED,
  TASK_TYPE_OPENAI,
  WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
  openAIExecutionRangeIsPayPal,
  openAIExecutionRangeSpecFor,
  openAIExecutionRangeUsesCheckoutLink,
  parseOpenAIWorkspaceMap,
} from './contract.ts';
import {
  OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED,
  errorIndicatesOpenAIForbidden,
  errorIndicatesProxyNetworkFailure,
  openAIErrorHasCode,
  openAIErrorNeedsOAuthRefresh,
  openAIRegistrationStatusFromError,
  registrationFailureMessage,
  registrationStatusLabel,
} from './errors.ts';
import { base64UrlDecode, bytesToUtf8 } from '@am/compat';
import { lookupCheckoutRegion } from './checkout.ts';
import type { LinkProxyStateAccessor } from './linkproxy.ts';
import { OpenAIProtocolClient, protocolOrigin } from './protocol_client.ts';
import type { ClientInfo } from './sentinel.ts';

export const STATE_CHATGPT_SESSION = 'openai.chatgpt.session';
export const STATE_TARGET_WORKSPACE_SESSION = 'openai.target_workspace.session';
export const STATE_TEAM_CODEX_TOKEN = 'openai.team.codex_token';
export const STATE_CHATGPT_LOGGED_IN = 'openai.chatgpt.logged_in';
export const STATE_REGISTRATION_CONTEXT = 'openai.registration.context';
export const STATE_OAUTH_CONTEXT = 'openai.oauth.context';
export const STATE_SELECTED_OAUTH_WORKSPACE = 'openai.oauth.selected_workspace';
export const STATE_PERSONAL_WORKSPACE = 'openai.personal_workspace';
export const STATE_PLATFORM_ACCOUNT_ID = 'openai.platform.account_id';
export const STATE_ACCOUNT_CANDIDATES = 'openai.account.candidates';
export const STATE_WEB_SESSION_RESTORED = 'openai.web_session.restored';
export const STATE_PROXY_UNHEALTHY = 'openai.proxy.unhealthy';
export const STATE_SUMMARY_COUNTED = 'openai.summary.counted';
export const STATE_ACCOUNT_BINDING = 'openai.runtime.account_binding';
export const STATE_PROXY_BINDING = 'openai.runtime.proxy_binding';
export const STATE_BROWSER_NODE = 'openai.runtime.browser_node';
export const STATE_LOGIN_OWNER = 'openai.runtime.login_owner';
export const STATE_OAUTH_WORKSPACE_TOTAL = 'openai.oauth.workspace_total';
export const STATE_OAUTH_WORKSPACE_DONE = 'openai.oauth.workspace_done';
export const STATE_OAUTH_CALLBACK_RETRY_COUNT = 'openai.oauth.callback_retry_count';
export const STATE_REGISTRATION_RETRY_COUNT = 'openai.registration.retry_count';
export const STATE_AT_RELOGIN_ATTEMPTED = 'openai.at.relogin_attempted';
export const STATE_AT_RELOGIN_PENDING = 'openai.at.relogin_pending';

export const PROTOCOL_MAX_AUTH_STEPS = 12;
export const PROTOCOL_DEFAULT_BIRTHDATE = '2000-01-01';

export interface AccountPoolBinding {
  pool: string;
  total: number;
  account: Account;
}

export interface BrowserControlNode {
  id?: string;
  nodeId?: string;
  sessionId?: string;
  [key: string]: unknown;
}

export interface AccountCandidate {
  email: string;
  source: string;
  ref?: { pool: string; id: string };
  platformAccountId?: number;
}

export interface RegistrationRuntimeContext {
  emailCodeRequestedAtUnixMs?: number;
  callbackUrl?: string;
  finalStatus?: string;
  finalReason?: string;
  chatGPTClientBuildNumber?: string;
  chatGPTClientVersion?: string;
  chatGPTSessionId?: string;
}

export interface OAuthRuntimeContext {
  authUrl?: string;
  sessionId?: string;
  state?: string;
  callbackUrl?: string;
}

export interface SelectedOAuthWorkspace {
  id: string;
  name: string;
  personal: boolean;
}

export interface ActionResult {
  status: 'complete' | 'failed';
  signal?: string;
  message?: string;
  err?: unknown;
  suppressOAuthRefresh?: boolean;
  data?: Record<string, unknown>;
}

export function actionComplete(signal = '', message = '', data?: Record<string, unknown>): ActionResult {
  return {
    status: 'complete',
    ...(signal ? { signal } : {}),
    ...(message ? { message } : {}),
    ...(data ? { data } : {}),
  };
}

export function actionError(err: unknown, suppressOAuthRefresh = false): ActionResult {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return {
    status: 'failed',
    message,
    err,
    suppressOAuthRefresh,
  };
}

export class OpenAIRuntimeSession implements LinkProxyStateAccessor {
  readonly req: NodeExecutionRequest;
  readonly task: TaskConfig;
  readonly nodeId: string;
  private readonly clients = new Map<string, OpenAIProtocolClient>();

  constructor(req: NodeExecutionRequest) {
    this.req = req;
    this.task = (req.task ?? {}) as TaskConfig;
    this.nodeId = String(req.nodeId ?? '').trim();
  }

  taskLeaseId(): string {
    return String(this.task.leaseId ?? this.task.executionId ?? this.task.id ?? '').trim();
  }

  taskWorkerId(): string {
    return String(this.task.workerId ?? this.task.executionId ?? this.task.id ?? '').trim();
  }

  parentTaskId(): string {
    return String(this.task.parentTaskId ?? this.task.id ?? '').trim();
  }

  runIndex(): number {
    return Number(this.task.runIndex ?? 1) || 1;
  }

  appendLog(level: 'info' | 'warn' | 'error' | 'debug', message: string): void {
    runtimeLog(level === 'debug' ? 'info' : level, message);
  }

  appendProgressLog(slot: string, level: 'info' | 'warn' | 'error' | 'debug', message: string): void {
    runtimeLogEvent({ slot, level: level === 'debug' ? 'info' : level, message });
  }

  reportIssue(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err ?? '');
    if (message) runtimeReportIssue({ message });
  }

  getStateValue(key: string): string {
    const res = runtimeStateGet(key);
    return res.exists ? res.value : '';
  }

  setStateValue(key: string, value: string): void {
    runtimeStateSet(key, value);
  }

  getStateJson<T>(key: string): T | undefined {
    const res = runtimeStateGet(key);
    if (!res.exists || !res.value) return undefined;
    try {
      return JSON.parse(res.value) as T;
    } catch {
      return undefined;
    }
  }

  setStateJson(key: string, value: unknown): void {
    if (value === undefined || value === null) {
      runtimeStateSet(key, '');
      return;
    }
    runtimeStateSet(key, JSON.stringify(value));
  }

  getStateInt(key: string): number {
    const raw = this.getStateValue(key);
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  setStateInt(key: string, value: number): void {
    this.setStateValue(key, String(Math.trunc(value)));
  }

  accountBinding(): AccountPoolBinding | undefined {
    return this.getStateJson<AccountPoolBinding>(STATE_ACCOUNT_BINDING);
  }

  setAccountBinding(binding: AccountPoolBinding | undefined): void {
    this.setStateJson(STATE_ACCOUNT_BINDING, binding);
  }

  proxyBinding(): ProxyBinding | undefined {
    return this.getStateJson<ProxyBinding>(STATE_PROXY_BINDING);
  }

  setProxy(binding: ProxyBinding): void {
    this.setStateJson(STATE_PROXY_BINDING, binding);
  }

  clearProxy(): void {
    this.setStateJson(STATE_PROXY_BINDING, undefined);
  }

  getActiveProxyBinding(): ProxyBinding | undefined {
    const linkRaw = this.getStateValue(OPENAI_AT_LINK_STATE_ACTIVE_PROXY);
    if (linkRaw) {
      try {
        const parsed = JSON.parse(linkRaw) as ProxyBinding;
        if (parsed && parsed.enabled) return parsed;
      } catch {
        // fallback to primary
      }
    }
    return this.proxyBinding();
  }

  browserNode(): BrowserControlNode | undefined {
    return this.getStateJson<BrowserControlNode>(STATE_BROWSER_NODE);
  }

  setBrowserNode(node: BrowserControlNode | undefined): void {
    this.setStateJson(STATE_BROWSER_NODE, node);
  }

  getProtocolClient(role = 'default'): OpenAIProtocolClient | undefined {
    const norm = normalizeClientRole(role);
    const existing = this.clients.get(norm);
    if (existing) return existing;
    const saved = runtimeStateGet(`openai.protocol.${norm}`);
    if ((!saved.exists || !saved.value) && norm !== 'paypal') return undefined;
    const proxy = norm === 'paypal' ? this.getActiveProxyBinding() : this.proxyBinding();
    const client = new OpenAIProtocolClient({ role: norm, proxy });
    this.clients.set(norm, client);
    return client;
  }

  requireProtocolClient(role = 'default'): OpenAIProtocolClient {
    const norm = normalizeClientRole(role);
    let client = this.clients.get(norm);
    if (!client) {
      const proxy = norm === 'paypal' ? this.getActiveProxyBinding() : this.proxyBinding();
      client = new OpenAIProtocolClient({ role: norm, proxy });
      this.clients.set(norm, client);
    }
    return client;
  }

  setProtocolClient(client: OpenAIProtocolClient, role = 'default'): void {
    const norm = normalizeClientRole(role);
    this.clients.set(norm, client);
    client.persistState();
  }

  clearProtocolClient(role = 'default'): void {
    const norm = normalizeClientRole(role);
    const client = this.clients.get(norm);
    if (client) {
      client.syncAndClose();
      this.clients.delete(norm);
    }
    runtimeStateSet(`openai.protocol.${norm}`, '');
  }

  close(): void {
    for (const client of this.clients.values()) {
      try {
        client.syncAndClose();
      } catch {
        // ignore cleanup error
      }
    }
    this.clients.clear();
  }

  clearResourcesPreservingCandidates(keepBrowser: boolean): void {
    const candidates = this.getStateValue(STATE_ACCOUNT_CANDIDATES);
    const browserNode = keepBrowser ? this.browserNode() : undefined;
    const reloginAttempted = this.getStateValue(STATE_AT_RELOGIN_ATTEMPTED);
    const reloginPending = this.getStateValue(STATE_AT_RELOGIN_PENDING);

    for (const role of Array.from(this.clients.keys())) {
      this.clearProtocolClient(role);
    }
    for (const key of [
      STATE_CHATGPT_SESSION,
      STATE_TARGET_WORKSPACE_SESSION,
      STATE_TEAM_CODEX_TOKEN,
      STATE_CHATGPT_LOGGED_IN,
      STATE_REGISTRATION_CONTEXT,
      STATE_OAUTH_CONTEXT,
      STATE_SELECTED_OAUTH_WORKSPACE,
      STATE_PERSONAL_WORKSPACE,
      STATE_PLATFORM_ACCOUNT_ID,
      STATE_WEB_SESSION_RESTORED,
      STATE_PROXY_UNHEALTHY,
      STATE_SUMMARY_COUNTED,
      STATE_ACCOUNT_BINDING,
      STATE_PROXY_BINDING,
      STATE_LOGIN_OWNER,
      STATE_OAUTH_WORKSPACE_TOTAL,
      STATE_OAUTH_WORKSPACE_DONE,
      STATE_OAUTH_CALLBACK_RETRY_COUNT,
      STATE_REGISTRATION_RETRY_COUNT,
      OPENAI_STATE_PERSONAL_ACCESS_TOKEN,
      OPENAI_PAYPAL_STATE_STRIPE_LINK,
      OPENAI_PAYPAL_STATE_PAYPAL_URL,
      OPENAI_PAYPAL_STATE_BOOTSTRAP,
      OPENAI_PAYPAL_STATE_PROFILE,
      OPENAI_PAYPAL_STATE_SIGNUP,
      OPENAI_PAYPAL_STATE_AUTHORIZE,
      'openai.link.attempt',
      'openai.link.proxy_pool',
      'openai.link.active_proxy',
    ]) {
      this.setStateValue(key, '');
    }
    if (!keepBrowser) {
      this.setBrowserNode(undefined);
    } else if (browserNode) {
      this.setBrowserNode(browserNode);
    }
    if (candidates) this.setStateValue(STATE_ACCOUNT_CANDIDATES, candidates);
    if (reloginAttempted) this.setStateValue(STATE_AT_RELOGIN_ATTEMPTED, reloginAttempted);
    if (reloginPending) this.setStateValue(STATE_AT_RELOGIN_PENDING, reloginPending);
  }
}

function normalizeClientRole(role: string): string {
  const r = role.trim().toLowerCase();
  if (!r || r === 'auth' || r === 'chatgpt' || r === 'default') return 'default';
  return r;
}

// --- State Accessors ---

export function getChatGPTSession(rt: OpenAIRuntimeSession): Record<string, unknown> | undefined {
  const sess = rt.getStateJson<Record<string, unknown>>(STATE_CHATGPT_SESSION);
  return sess && Object.keys(sess).length > 0 ? sess : undefined;
}

export function setChatGPTSession(rt: OpenAIRuntimeSession, session: Record<string, unknown> | undefined): void {
  if (!session || Object.keys(session).length === 0) {
    clearChatGPTSession(rt);
    return;
  }
  rt.setStateJson(STATE_CHATGPT_SESSION, session);
}

export function clearChatGPTSession(rt: OpenAIRuntimeSession): void {
  rt.setStateJson(STATE_CHATGPT_SESSION, undefined);
  setChatGPTLoggedIn(rt, false);
}

export function getPersonalAccessTokenState(rt: OpenAIRuntimeSession): string {
  return rt.getStateValue(OPENAI_STATE_PERSONAL_ACCESS_TOKEN).trim();
}

export function setPersonalAccessTokenState(rt: OpenAIRuntimeSession, token: string): void {
  rt.setStateValue(OPENAI_STATE_PERSONAL_ACCESS_TOKEN, token.trim());
}

export function getTargetWorkspaceSession(rt: OpenAIRuntimeSession): Record<string, unknown> | undefined {
  const s = rt.getStateJson<Record<string, unknown>>(STATE_TARGET_WORKSPACE_SESSION);
  return s && Object.keys(s).length > 0 ? s : undefined;
}

export function setTargetWorkspaceSession(rt: OpenAIRuntimeSession, session: Record<string, unknown>): void {
  rt.setStateJson(STATE_TARGET_WORKSPACE_SESSION, session);
}

export function getTeamCodexToken(rt: OpenAIRuntimeSession): string {
  return rt.getStateValue(STATE_TEAM_CODEX_TOKEN).trim();
}

export function setTeamCodexToken(rt: OpenAIRuntimeSession, token: string): void {
  rt.setStateValue(STATE_TEAM_CODEX_TOKEN, token.trim());
}

export function getChatGPTLoggedIn(rt: OpenAIRuntimeSession): boolean {
  return rt.getStateValue(STATE_CHATGPT_LOGGED_IN).trim().toLowerCase() === 'true';
}

export function setChatGPTLoggedIn(rt: OpenAIRuntimeSession, loggedIn: boolean): void {
  rt.setStateValue(STATE_CHATGPT_LOGGED_IN, loggedIn ? 'true' : '');
}

export function getWebSessionRestored(rt: OpenAIRuntimeSession): boolean {
  return rt.getStateValue(STATE_WEB_SESSION_RESTORED).trim().toLowerCase() === 'true';
}

export function setWebSessionRestored(rt: OpenAIRuntimeSession, restored: boolean): void {
  rt.setStateValue(STATE_WEB_SESSION_RESTORED, restored ? 'true' : '');
}

export function getRegistrationContext(rt: OpenAIRuntimeSession): RegistrationRuntimeContext {
  return rt.getStateJson<RegistrationRuntimeContext>(STATE_REGISTRATION_CONTEXT) ?? {};
}

export function setRegistrationContext(rt: OpenAIRuntimeSession, ctx: RegistrationRuntimeContext): void {
  rt.setStateJson(STATE_REGISTRATION_CONTEXT, ctx);
}

export function setEmailCodeRequestedAtMs(rt: OpenAIRuntimeSession, unixMs: number): void {
  if (!unixMs || unixMs <= 0) return;
  const ctx = getRegistrationContext(rt);
  ctx.emailCodeRequestedAtUnixMs = unixMs;
  setRegistrationContext(rt, ctx);
}

export function getEmailCodeRequestedAtMs(rt: OpenAIRuntimeSession): number {
  return getRegistrationContext(rt).emailCodeRequestedAtUnixMs ?? 0;
}

export function setRegistrationCallbackUrl(rt: OpenAIRuntimeSession, url: string): void {
  const clean = url.trim();
  if (!clean) return;
  const ctx = getRegistrationContext(rt);
  ctx.callbackUrl = clean;
  setRegistrationContext(rt, ctx);
}

export function getRegistrationCallbackUrl(rt: OpenAIRuntimeSession): string {
  return String(getRegistrationContext(rt).callbackUrl ?? '').trim();
}

export function clearRegistrationCallbackUrl(rt: OpenAIRuntimeSession): void {
  const ctx = getRegistrationContext(rt);
  ctx.callbackUrl = '';
  setRegistrationContext(rt, ctx);
}

export function setFinalRegistrationStatus(rt: OpenAIRuntimeSession, status: string, reason = ''): void {
  const ctx = getRegistrationContext(rt);
  if (status.trim()) ctx.finalStatus = status.trim();
  if (reason.trim()) ctx.finalReason = reason.trim();
  setRegistrationContext(rt, ctx);
}

export function getFinalRegistrationStatus(rt: OpenAIRuntimeSession): { status: string; reason: string } {
  const ctx = getRegistrationContext(rt);
  return {
    status: String(ctx.finalStatus ?? '').trim(),
    reason: String(ctx.finalReason ?? '').trim(),
  };
}

export function setProtocolV2ClientBootstrap(rt: OpenAIRuntimeSession, info: ClientInfo, sessionId: string): void {
  const ctx = getRegistrationContext(rt);
  ctx.chatGPTClientBuildNumber = info.buildNumber;
  ctx.chatGPTClientVersion = info.version;
  ctx.chatGPTSessionId = sessionId.trim();
  setRegistrationContext(rt, ctx);
}

export function getProtocolV2ClientBootstrap(rt: OpenAIRuntimeSession): {
  info: ClientInfo;
  sessionId: string;
  ok: boolean;
} {
  const ctx = getRegistrationContext(rt);
  const info: ClientInfo = {
    buildNumber: String(ctx.chatGPTClientBuildNumber ?? '').trim(),
    version: String(ctx.chatGPTClientVersion ?? '').trim(),
  };
  const sessionId = String(ctx.chatGPTSessionId ?? '').trim();
  return { info, sessionId, ok: Boolean(info.buildNumber && info.version && sessionId) };
}

export function getOAuthContext(rt: OpenAIRuntimeSession): OAuthRuntimeContext {
  return rt.getStateJson<OAuthRuntimeContext>(STATE_OAUTH_CONTEXT) ?? {};
}

export function setOAuthAuthorizationContext(
  rt: OpenAIRuntimeSession,
  authUrl: string,
  sessionId: string,
  state: string,
): void {
  rt.setStateJson(STATE_OAUTH_CONTEXT, {
    authUrl: authUrl.trim(),
    sessionId: sessionId.trim(),
    state: state.trim(),
  });
  rt.setStateJson(STATE_SELECTED_OAUTH_WORKSPACE, undefined);
}

export function clearOAuthContext(rt: OpenAIRuntimeSession): void {
  rt.setStateJson(STATE_OAUTH_CONTEXT, undefined);
  rt.setStateJson(STATE_SELECTED_OAUTH_WORKSPACE, undefined);
}

export function getOAuthState(rt: OpenAIRuntimeSession): string {
  return String(getOAuthContext(rt).state ?? '').trim();
}

export function getOAuthSessionId(rt: OpenAIRuntimeSession): string {
  return String(getOAuthContext(rt).sessionId ?? '').trim();
}

export function getOAuthCallbackUrlState(rt: OpenAIRuntimeSession): string {
  return String(getOAuthContext(rt).callbackUrl ?? '').trim();
}

export function setOAuthCallbackUrlState(rt: OpenAIRuntimeSession, callbackUrl: string): void {
  const ctx = getOAuthContext(rt);
  ctx.callbackUrl = callbackUrl.trim();
  rt.setStateJson(STATE_OAUTH_CONTEXT, ctx);
}

export function setSelectedOAuthWorkspace(
  rt: OpenAIRuntimeSession,
  id: string,
  name: string,
  personal: boolean,
): void {
  const cleanId = id.trim();
  if (!cleanId) {
    rt.setStateJson(STATE_SELECTED_OAUTH_WORKSPACE, undefined);
    return;
  }
  rt.setStateJson(STATE_SELECTED_OAUTH_WORKSPACE, { id: cleanId, name: name.trim(), personal });
  if (personal) setPersonalWorkspaceId(rt, cleanId);
}

export function getSelectedOAuthWorkspace(rt: OpenAIRuntimeSession): SelectedOAuthWorkspace | undefined {
  return rt.getStateJson<SelectedOAuthWorkspace>(STATE_SELECTED_OAUTH_WORKSPACE);
}

export function setPersonalWorkspaceId(rt: OpenAIRuntimeSession, id: string): void {
  const clean = id.trim();
  if (clean) rt.setStateValue(STATE_PERSONAL_WORKSPACE, clean);
}

export function getPersonalWorkspaceId(rt: OpenAIRuntimeSession): string {
  const fromState = rt.getStateValue(STATE_PERSONAL_WORKSPACE).trim();
  if (fromState) return fromState;
  const binding = rt.accountBinding();
  return binding ? accountPersonalWorkspaceId(binding.account) : '';
}

export function getPlatformAccountId(rt: OpenAIRuntimeSession): number {
  return rt.getStateInt(STATE_PLATFORM_ACCOUNT_ID);
}

export function setPlatformAccountId(rt: OpenAIRuntimeSession, id: number): void {
  rt.setStateInt(STATE_PLATFORM_ACCOUNT_ID, id > 0 ? id : 0);
}

export function setOAuthWorkspaceTotal(rt: OpenAIRuntimeSession, total: number): void {
  if (total <= 0) return;
  rt.setStateInt(STATE_OAUTH_WORKSPACE_TOTAL, total);
  if (!rt.getStateValue(STATE_OAUTH_WORKSPACE_DONE)) {
    rt.setStateInt(STATE_OAUTH_WORKSPACE_DONE, 0);
  }
}

export function oauthWorkspaceCycleRequired(rt: OpenAIRuntimeSession, task: TaskConfig): boolean {
  if (workspaceModeForTask(task) !== 'all') return false;
  const total = rt.getStateInt(STATE_OAUTH_WORKSPACE_TOTAL);
  if (total <= 1) return false;
  const done = rt.getStateInt(STATE_OAUTH_WORKSPACE_DONE) + 1;
  rt.setStateInt(STATE_OAUTH_WORKSPACE_DONE, done);
  if (done >= total) return false;
  clearOAuthContext(rt);
  return true;
}

export function oauthCallbackRetryRequired(rt: OpenAIRuntimeSession): boolean {
  if (rt.getStateInt(STATE_OAUTH_CALLBACK_RETRY_COUNT) > 0) return false;
  rt.setStateInt(STATE_OAUTH_CALLBACK_RETRY_COUNT, 1);
  clearOAuthContext(rt);
  return true;
}

export function clearOAuthCallbackRetry(rt: OpenAIRuntimeSession): void {
  rt.setStateInt(STATE_OAUTH_CALLBACK_RETRY_COUNT, 0);
}

export function registrationRetryRequired(rt: OpenAIRuntimeSession): boolean {
  if (rt.getStateInt(STATE_REGISTRATION_RETRY_COUNT) > 0) return false;
  rt.setStateInt(STATE_REGISTRATION_RETRY_COUNT, 1);
  return true;
}

export function markATReloginRequired(rt: OpenAIRuntimeSession): boolean {
  if (rt.getStateInt(STATE_AT_RELOGIN_ATTEMPTED) > 0) return false;
  rt.setStateInt(STATE_AT_RELOGIN_ATTEMPTED, 1);
  rt.setStateInt(STATE_AT_RELOGIN_PENDING, 1);
  return true;
}

export function isProxyHealthy(rt: OpenAIRuntimeSession): boolean {
  return !rt.getStateValue(STATE_PROXY_UNHEALTHY).trim();
}

export function markProxyUnhealthy(rt: OpenAIRuntimeSession, reason: string): void {
  rt.setStateValue(STATE_PROXY_UNHEALTHY, reason.trim() || 'proxy unhealthy');
}

// --- JWT / Account Helpers ---

export function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.trim().split('.');
  if (parts.length < 2 || !parts[1]) return {};
  try {
    const raw = bytesToUtf8(base64UrlDecode(parts[1]));
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function pathValue(root: unknown, ...path: string[]): unknown {
  let cur: unknown = root;
  for (const part of path) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function stringPath(root: unknown, ...path: string[]): string {
  const v = pathValue(root, ...path);
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

export function mapPath(root: unknown, ...path: string[]): Record<string, unknown> {
  const v = pathValue(root, ...path);
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function accessTokenChatGPTAccountId(token: string): string {
  const claims = decodeJwtPayload(token);
  const auth = mapPath(claims, 'https://api.openai.com/auth');
  return stringPath(auth, 'chatgpt_account_id') || stringPath(claims, 'chatgpt_account_id');
}

export function accessTokenMatchesWorkspace(token: string, workspaceId: string): boolean {
  const ws = workspaceId.trim().toLowerCase();
  if (!ws) return false;
  return accessTokenChatGPTAccountId(token).toLowerCase() === ws;
}

export function sessionAccessToken(session: Record<string, unknown> | undefined): string {
  if (!session) return '';
  return (
    stringPath(session, 'accessToken') ||
    stringPath(session, 'access_token') ||
    stringPath(session, 'tokens', 'accessToken') ||
    stringPath(session, 'tokens', 'access_token') ||
    stringPath(session, 'token', 'accessToken') ||
    stringPath(session, 'token', 'access_token') ||
    stringPath(session, 'credentials', 'accessToken') ||
    stringPath(session, 'credentials', 'access_token')
  );
}

export function sessionPersonalWorkspaceId(session: Record<string, unknown> | undefined): string {
  if (!session) return '';
  const structure = (
    stringPath(session, 'account', 'structure') || stringPath(session, 'account', 'kind')
  ).toLowerCase();
  if (structure !== 'personal') return '';
  return stringPath(session, 'account', 'id');
}

export function sessionChatGPTAccountId(
  session: Record<string, unknown> | undefined,
  accessToken: string,
): string {
  if (session) {
    const id =
      stringPath(session, 'account', 'id') ||
      stringPath(session, 'account_id') ||
      stringPath(session, 'chatgptAccountId') ||
      stringPath(session, 'chatgpt_account_id') ||
      stringPath(session, 'meta', 'chatgptAccountId') ||
      stringPath(session, 'meta', 'chatgpt_account_id') ||
      stringPath(session, 'tokens', 'chatgptAccountId') ||
      stringPath(session, 'tokens', 'chatgpt_account_id') ||
      stringPath(session, 'providerSpecificData', 'chatgptAccountId') ||
      stringPath(session, 'providerSpecificData', 'chatgpt_account_id') ||
      stringPath(session, 'credentials', 'chatgpt_account_id');
    if (id) return id;
  }
  return accessTokenChatGPTAccountId(accessToken);
}

export function sessionWorkspaceId(session: Record<string, unknown> | undefined): string {
  if (!session) return '';
  const at = sessionAccessToken(session);
  const idToken =
    stringPath(session, 'idToken') ||
    stringPath(session, 'id_token') ||
    stringPath(session, 'tokens', 'idToken') ||
    stringPath(session, 'tokens', 'id_token') ||
    stringPath(session, 'credentials', 'id_token');
  const accessPayload = decodeJwtPayload(at);
  const idPayload = decodeJwtPayload(idToken);
  return (
    stringPath(session, 'account', 'workspaceId') ||
    stringPath(session, 'account', 'workspace_id') ||
    stringPath(session, 'workspaceId') ||
    stringPath(session, 'workspace_id') ||
    stringPath(session, 'meta', 'workspaceId') ||
    stringPath(session, 'meta', 'workspace_id') ||
    stringPath(session, 'providerSpecificData', 'workspaceId') ||
    stringPath(session, 'providerSpecificData', 'workspace_id') ||
    stringPath(session, 'credentials', 'workspace_id') ||
    stringPath(accessPayload, 'workspace_id') ||
    stringPath(idPayload, 'workspace_id')
  );
}

export function accountPluginVal(account: Account, key: string): string {
  return String(account.pluginData?.[TASK_TYPE_OPENAI]?.[key] ?? '').trim();
}

export function accountPersonalWorkspaceId(account: Account): string {
  return accountPluginVal(account, ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID);
}

export function accountPersonalAccessToken(account: Account): string {
  const token = accountPluginVal(account, ACCOUNT_FIELD_AT);
  const ws = accountPersonalWorkspaceId(account);
  if (!token || !ws || !accessTokenMatchesWorkspace(token, ws)) return '';
  return token;
}

export function accountRegistrationProxyCountry(rt: OpenAIRuntimeSession): string {
  const binding = rt.accountBinding();
  if (binding) {
    const fromAccount = accountPluginVal(binding.account, ACCOUNT_FIELD_REGISTRATION_COUNTRY);
    if (fromAccount) return fromAccount;
  }
  const proxy = rt.proxyBinding();
  if (proxy?.enabled) {
    const fromProxy = String(proxy.countryCode ?? '').trim();
    if (fromProxy) return fromProxy;
  }
  return '';
}

export function runtimeAccount(rt: OpenAIRuntimeSession): Account {
  const binding = rt.accountBinding();
  if (binding?.account?.email?.trim()) {
    return {
      ...binding.account,
      email: binding.account.email.trim().toLowerCase(),
    };
  }
  const email = String(rt.task.runAccountEmail ?? '').trim().toLowerCase();
  if (email) {
    const id = String(rt.task.runAccountId ?? '').trim();
    const pool = String(rt.task.runAccountPool ?? '').trim();
    if (!id || !pool) throw new Error('运行账号引用必填');
    return { id, pool, email } as Account;
  }
  throw new Error('账号邮箱必填');
}

export function runtimeAccountEmail(rt: OpenAIRuntimeSession): string {
  return runtimeAccount(rt).email.trim().toLowerCase();
}

export function setAccountPluginData(rt: OpenAIRuntimeSession, values: Record<string, string>): void {
  const binding = rt.accountBinding();
  if (!binding) throw new Error('账号绑定必填');
  const ref = { pool: binding.account.pool, id: binding.account.id };
  if (!ref.id.trim()) throw new Error('账号 ID 必填');
  am.accountPool.setPluginData({
    account: ref,
    pluginId: TASK_TYPE_OPENAI,
    values,
  });
  const nextPluginData = { ...(binding.account.pluginData ?? {}) };
  nextPluginData[TASK_TYPE_OPENAI] = {
    ...(nextPluginData[TASK_TYPE_OPENAI] ?? {}),
    ...values,
  };
  rt.setAccountBinding({
    ...binding,
    account: { ...binding.account, pluginData: nextPluginData },
  });
}

export function setAccountPersonalAccessToken(rt: OpenAIRuntimeSession, token: string): void {
  const clean = token.trim();
  const binding = rt.accountBinding();
  if (!binding) throw new Error('账号绑定必填');
  if (!clean) {
    if (!accountPluginVal(binding.account, ACCOUNT_FIELD_AT)) return;
    setAccountPluginData(rt, { [ACCOUNT_FIELD_AT]: '' });
    return;
  }
  const personalWs = getPersonalWorkspaceId(rt);
  if (!personalWs) throw new Error('个人空间ID为空');
  if (!accessTokenMatchesWorkspace(clean, personalWs)) {
    throw new Error('Access Token 不属于个人空间');
  }
  const updates: Record<string, string> = {};
  if (clean !== accountPluginVal(binding.account, ACCOUNT_FIELD_AT)) {
    updates[ACCOUNT_FIELD_AT] = clean;
  }
  if (personalWs !== accountPersonalWorkspaceId(binding.account)) {
    updates[ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID] = personalWs;
  }
  if (Object.keys(updates).length > 0) {
    setAccountPluginData(rt, updates);
  }
}

export function requirePersonalAccessToken(rt: OpenAIRuntimeSession): string {
  const token = getPersonalAccessTokenState(rt);
  if (!token) throw new Error('运行数据缺少个人空间 Access Token');
  const ws = getPersonalWorkspaceId(rt);
  if (!ws) throw new Error('运行数据缺少个人空间 ID');
  const actualWs = accessTokenChatGPTAccountId(token);
  if (!actualWs) throw new Error('Access Token 缺少 ChatGPT account id');
  if (actualWs.toLowerCase() !== ws.toLowerCase()) {
    throw new Error('Access Token 不属于账号个人空间');
  }
  return token;
}

export function formatRegistrationTime(unixMs: number): string {
  const d = new Date(unixMs > 0 ? unixMs : Date.now());
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function markRegistrationRegistered(rt: OpenAIRuntimeSession): boolean {
  const binding = rt.accountBinding();
  if (!binding) throw new Error('账号绑定必填');
  if (accountPluginVal(binding.account, ACCOUNT_FIELD_REGISTRATION_STATUS).toLowerCase() === ACCOUNT_REGISTRATION_REGISTERED) {
    return false;
  }
  const proxy = rt.proxyBinding();
  const ip = proxy?.enabled ? proxyAddress(proxy) : '';
  const country = proxy?.enabled ? String(proxy.countryCode ?? '').trim() : '';
  const source = proxy?.enabled ? String(proxy.source ?? '').trim().toLowerCase() : '';
  setAccountPluginData(rt, {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_REGISTRATION_IP]: ip,
    [ACCOUNT_FIELD_REGISTRATION_COUNTRY]: country,
    [ACCOUNT_FIELD_REGISTRATION_IP_SOURCE]: source,
    [ACCOUNT_FIELD_REGISTRATION_TIME]: formatRegistrationTime(am.runtime.now().unixMs),
  });
  return true;
}

export function setRegistrationStatus(rt: OpenAIRuntimeSession, status: string): void {
  const clean = status.trim();
  if (!clean) return;
  setAccountPluginData(rt, { [ACCOUNT_FIELD_REGISTRATION_STATUS]: clean });
  if (clean === ACCOUNT_REGISTRATION_RATE_LIMITED) {
    const binding = rt.accountBinding();
    if (binding?.account?.id) {
      am.accountPool.touchAccount({ account: { pool: binding.account.pool, id: binding.account.id } });
    }
  }
}

export function setAuthorizationStatus(rt: OpenAIRuntimeSession, status: string): void {
  const clean = status.trim();
  if (clean) setAccountPluginData(rt, { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: clean });
}

export function setTemporaryPhoneBinding(rt: OpenAIRuntimeSession, phoneNumber: string): void {
  setAccountPluginData(rt, {
    [ACCOUNT_FIELD_BOUND_PHONE]: phoneNumber.trim(),
    [ACCOUNT_FIELD_PHONE_BINDING_STATUS]: ACCOUNT_PHONE_BINDING_TEMPORARY,
  });
}

export function setUnknownPhoneBindingAsUnbound(rt: OpenAIRuntimeSession): void {
  const binding = rt.accountBinding();
  if (!binding) return;
  if (accountPluginVal(binding.account, ACCOUNT_FIELD_PHONE_BINDING_STATUS) === ACCOUNT_PHONE_BINDING_UNKNOWN) {
    setAccountPluginData(rt, { [ACCOUNT_FIELD_PHONE_BINDING_STATUS]: ACCOUNT_PHONE_BINDING_UNBOUND });
  }
}

export function setPhoneBindingAfterWorkspaceConfirmation(rt: OpenAIRuntimeSession): void {
  const binding = rt.accountBinding();
  if (!binding) return;
  const status = accountPluginVal(binding.account, ACCOUNT_FIELD_PHONE_BINDING_STATUS);
  if (status && status !== ACCOUNT_PHONE_BINDING_UNBOUND && status !== ACCOUNT_PHONE_BINDING_UNKNOWN) {
    return;
  }
  const phone = String(rt.task.runPhoneNumber ?? '').trim() || '+18888888888';
  setTemporaryPhoneBinding(rt, phone);
}

export function setJoinedWorkspace(rt: OpenAIRuntimeSession, workspaceId: string, name: string): void {
  const id = workspaceId.trim();
  if (!id) return;
  setAccountPluginData(rt, { [ACCOUNT_FIELD_JOINED_WORKSPACES]: JSON.stringify({ [id]: name.trim() }) });
}

export function setAuthorizedWorkspace(rt: OpenAIRuntimeSession, workspaceId: string, name: string): void {
  const id = workspaceId.trim();
  if (!id) return;
  setAccountPluginData(rt, { [ACCOUNT_FIELD_AUTHORIZED_WORKSPACES]: JSON.stringify({ [id]: name.trim() }) });
}

export function recordOAuthAuthorizationSuccess(rt: OpenAIRuntimeSession): void {
  const selected = getSelectedOAuthWorkspace(rt);
  if (!selected?.id) throw new Error('OAuth 工作区 ID 缺失');
  const personalId = getPersonalWorkspaceId(rt);
  if (!personalId) throw new Error('个人空间 ID 缺失');
  if (selected.id.toLowerCase() === personalId.toLowerCase()) {
    setAccountPluginData(rt, {
      [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: ACCOUNT_AUTHORIZATION_AUTHORIZED,
      [ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID]: personalId,
    });
    rt.appendLog('info', '账号授权状态已更新为已授权。');
    return;
  }
  setAuthorizedWorkspace(rt, selected.id, selected.name);
  rt.appendLog('info', '已记录授权工作区。');
}

export function persistChatGPTSessionAccountData(rt: OpenAIRuntimeSession): void {
  const binding = rt.accountBinding();
  if (!binding) return;
  const updates: Record<string, string> = {};
  const session = getChatGPTSession(rt);
  if (session) {
    const wsId = sessionPersonalWorkspaceId(session);
    if (wsId) {
      setPersonalWorkspaceId(rt, wsId);
      const token = sessionAccessToken(session);
      if (token && accessTokenMatchesWorkspace(token, wsId) && token !== accountPluginVal(binding.account, ACCOUNT_FIELD_AT)) {
        updates[ACCOUNT_FIELD_AT] = token;
      }
    }
  }
  const personalWs = getPersonalWorkspaceId(rt);
  if (personalWs && personalWs !== accountPersonalWorkspaceId(binding.account)) {
    updates[ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID] = personalWs;
  }
  if (Object.keys(updates).length > 0) {
    setAccountPluginData(rt, updates);
  }
}

// --- Settings / Config Readers ---

export function loginModeForTask(task: TaskConfig): string {
  const mode = String(moduleConfigFromTask(task).loginMode ?? '')
    .trim()
    .toLowerCase();
  if (!mode || mode === OPENAI_LOGIN_MODE_EMAIL) return OPENAI_LOGIN_MODE_EMAIL;
  if (mode === OPENAI_LOGIN_MODE_SSO) return OPENAI_LOGIN_MODE_SSO;
  throw new Error(`unsupported login mode: ${mode}`);
}

export function taskUsesSSOLogin(task: TaskConfig): boolean {
  return (
    String(moduleConfigFromTask(task).loginMode ?? '')
      .trim()
      .toLowerCase() === OPENAI_LOGIN_MODE_SSO
  );
}

export function ssoLoginForTask(
  task: TaskConfig,
  account: Account,
): { method: string; secret: string } {
  const method = String(moduleConfigFromTask(task).ssoLoginMethod ?? '').trim() || OPENAI_SSO_LOGIN_PASSWORD;
  if (method === OPENAI_SSO_LOGIN_AUTH_CODE) {
    const secret = String(moduleConfigFromTask(task).ssoAuthCode ?? '').trim();
    if (!secret) throw new Error('SSO 授权码为空');
    return { method, secret };
  }
  if (method === OPENAI_SSO_LOGIN_PASSWORD) {
    const secret = String(account.password ?? '').trim();
    if (!secret) throw new Error('SSO 密码为空');
    return { method, secret };
  }
  throw new Error(`unsupported SSO login method: ${method}`);
}

export function workspaceModeForTask(task: TaskConfig): string {
  const mode = String(moduleConfigFromTask(task).workspaceMode ?? '').trim();
  if (
    mode === 'direct_confirm' ||
    mode === 'personal' ||
    mode === 'all' ||
    mode === 'specified'
  ) {
    return mode;
  }
  throw new Error(`unsupported workspace mode: ${mode}`);
}

export function workspaceOnErrorForTask(task: TaskConfig): string {
  const act = String(moduleConfigFromTask(task).workspaceOnError ?? '').trim();
  if (act === 'direct_confirm' || act === 'none') return act;
  throw new Error(`unsupported workspace error action: ${act}`);
}

export function targetWorkspaceIdForTask(task: TaskConfig): string {
  return String(moduleConfigFromTask(task).targetWorkspaceId ?? '').trim();
}

export function moduleConfigFromTask(task: unknown): Record<string, unknown> {
  if (!task || typeof task !== 'object' || Array.isArray(task)) return {};
  const value = task as Record<string, unknown>;
  const config = value.config;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const module = (config as Record<string, unknown>).module;
    if (module && typeof module === 'object' && !Array.isArray(module)) return module as Record<string, unknown>;
  }
  const module = value.module;
  if (module && typeof module === 'object' && !Array.isArray(module) && typeof module !== 'string') {
    return module as Record<string, unknown>;
  }
  return {};
}

export function authPlatformConfigForTask(task: TaskConfig): AuthPlatformClientConfig {
  const module = moduleConfigFromTask(task);
  const platform = String(module.authPlatform ?? '').trim();
  if (platform !== 'codex2api' && platform !== 'sub2api') {
    throw new Error(`unsupported authorization platform: ${platform}`);
  }
  return {
    platform,
    url: String(module.authPlatformUrl ?? '').trim(),
    adminKey: String(module.authPlatformAdminKey ?? '').trim(),
  };
}

export function normalizeStringList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof val === 'string') {
    return val
      .split(/[,\n\r\t]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function platformGroupIdsForTask(
  task: TaskConfig,
  key: string,
): number[] {
  const ap = moduleConfigFromTask(task) as Record<string, unknown>;
  const raw = normalizeStringList(ap[key]);
  const out: number[] = [];
  for (const s of raw) {
    const n = Number.parseInt(s, 10);
    if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

export function platformActionListForTask(
  task: TaskConfig,
  key: string,
): string[] {
  const ap = moduleConfigFromTask(task) as Record<string, unknown>;
  const raw = normalizeStringList(ap[key]);
  const out: string[] = [];
  for (const s of raw) {
    const norm = s.toLowerCase();
    if (!norm || norm === 'none' || out.includes(norm)) continue;
    out.push(norm);
  }
  return out;
}

export function filterModeForValue(val: unknown): string {
  return String(val ?? '').trim().toLowerCase() === OPENAI_FILTER_MODE_EXCLUDE
    ? OPENAI_FILTER_MODE_EXCLUDE
    : OPENAI_FILTER_MODE_INCLUDE;
}

export function maskVerificationCode(code: string): string {
  const trimmed = String(code ?? '').trim();
  if (!trimmed) return '-';
  return trimmed.length > 2 ? `***${trimmed.slice(-2)}` : '***';
}

export function redactPaymentLogUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '[redacted-url]';
  try {
    const parsed = new URL(trimmed);
    parsed.search = '';
    parsed.hash = '';
    parsed.pathname = parsed.pathname
      .split('/')
      .map((seg) => (/^(?:cs|oaics)_/i.test(seg) ? '[redacted]' : seg))
      .join('/');
    return parsed.toString();
  } catch {
    return '[redacted-url]';
  }
}

export function validateLinkModuleConfig(values: Record<string, unknown> | undefined): void {
  const mod = values ?? {};
  const country = String(mod[OPENAI_AT_LINK_SETTING_COUNTRY] ?? '').trim().toUpperCase();
  if (country) {
    lookupCheckoutRegion(country);
  }
  const rawAttempts = mod[OPENAI_AT_LINK_SETTING_ATTEMPTS];
  if (rawAttempts === undefined || rawAttempts === null || rawAttempts === '') {
    throw new Error('提链重试次数必填');
  }
  const num = Number(rawAttempts);
  if (!Number.isInteger(num) || num < 0) {
    throw new Error('提链重试次数必须是非负整数');
  }
  const mode = String(mod[OPENAI_AT_LINK_SETTING_PROXY_MODE] ?? '').trim().toLowerCase();
  if (mode && mode !== OPENAI_AT_LINK_PROXY_MODE_FIXED && mode !== OPENAI_AT_LINK_PROXY_MODE_ROTATE) {
    throw new Error('提链代理模式无效');
  }
}

export function proxyAddress(binding: ProxyBinding): string {
  if (binding.ipAddress?.trim()) return binding.ipAddress.trim();
  if (binding.host?.trim() && binding.port && binding.port > 0) {
    return `${binding.host.trim()}:${binding.port}`;
  }
  return binding.host?.trim() || binding.label?.trim() || binding.source?.trim() || '';
}

function accountPluginDataFilters(task: TaskConfig): Array<Record<string, unknown>> {
  const mod = (task.module ?? {}) as Record<string, unknown>;
  const filters: Array<Record<string, unknown>> = [];
  const addFilter = (key: string, values: string[]) => {
    const clean = Array.from(new Set(values.map((v) => v.toLowerCase().trim()).filter(Boolean)));
    if (clean.length > 0) {
      filters.push({ pluginId: TASK_TYPE_OPENAI, key, operator: 'eq', values: clean });
    }
  };
  addFilter(ACCOUNT_FIELD_REGISTRATION_STATUS, normalizeStringList(mod.registrationStatusFilters));
  addFilter(ACCOUNT_FIELD_AUTHORIZATION_STATUS, normalizeStringList(mod.authorizationStatusFilters));
  if (String(task.runtime?.workflow ?? '').trim().toLowerCase() === WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK) {
    addFilter('deactivationCheckStatus', normalizeStringList(mod.deactivationCheckStatusFilters));
  }
  addFilter(ACCOUNT_FIELD_PHONE_BINDING_STATUS, normalizeStringList(mod.phoneBindingStatusFilters));
  addFilter('freeRefreshDays', normalizeStringList(mod.freeRefreshDaysFilters));
  return filters;
}

export function accountContainsWorkspace(account: Account, field: string, workspaceId: string): boolean {
  const ws = workspaceId.trim();
  if (!ws) return false;
  const raw = accountPluginVal(account, field);
  if (!raw) return false;
  const parsed = parseOpenAIWorkspaceMap(raw);
  return Object.keys(parsed).some((id) => id.trim() === ws);
}

// --- Outcome Mappers ---

export function applyActionProxySignals(rt: OpenAIRuntimeSession, res: ActionResult): void {
  if (res.status !== 'failed' || !res.err) return;
  const binding = rt.proxyBinding();
  if (!binding?.enabled) return;
  if (errorIndicatesOpenAIForbidden(res.err)) return;
  if (!errorIndicatesProxyNetworkFailure(res.err)) return;
  const msg = res.err instanceof Error ? res.err.message : String(res.err);
  markProxyUnhealthy(rt, msg);
  rt.appendLog('warn', `检测到代理网络异常，释放代理时会按代理失败处理:${msg}`);
}

export function applyRegistrationStatusOutcome(
  rt: OpenAIRuntimeSession,
  status: string,
  reason = '',
): NodeOutcome {
  const finalStatus = status.trim() || ACCOUNT_REGISTRATION_INVALID;
  setFinalRegistrationStatus(rt, finalStatus, reason);
  setRegistrationStatus(rt, finalStatus);
  rt.appendLog('info', `账号状态已更新为${registrationStatusLabel(finalStatus)}。`);
  if (finalStatus === ACCOUNT_REGISTRATION_BANNED) {
    return {
      status: 'failed',
      signal: OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
      resultMessage: registrationFailureMessage(finalStatus, reason),
    };
  }
  return outcomeFailed(registrationFailureMessage(finalStatus, reason));
}

export function outcomeFromAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  applyActionProxySignals(rt, res);
  if (res.status === 'complete') {
    return {
      status: 'complete',
      ...(res.signal ? { signal: res.signal.trim() } : {}),
      ...(res.message ? { resultMessage: res.message.trim() } : {}),
      ...(res.data ? { data: res.data } : {}),
    };
  }
  return outcomeFailed(res.message?.trim() || '操作失败');
}

export function outcomeFromRoutedAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (res.status !== 'failed') return outcomeFromAction(rt, res);
  const msg = String(res.message ?? '').trim();
  const regStatus = openAIRegistrationStatusFromError(res.err);
  if (regStatus) {
    if (regStatus === ACCOUNT_REGISTRATION_BANNED) {
      rt.appendLog('info', '识别到账号已封禁。');
    }
    return applyRegistrationStatusOutcome(rt, regStatus, msg);
  }
  if (!res.suppressOAuthRefresh && openAIErrorNeedsOAuthRefresh(res.err)) {
    return {
      status: 'complete',
      signal: OPENAI_SIGNAL_OAUTH_SESSION_INVALID,
      resultMessage: msg,
    };
  }
  return outcomeFromAction(rt, res);
}

export function outcomeFromRegistrationAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (res.status === 'complete' && res.signal?.trim() === OPENAI_SIGNAL_OAUTH_SESSION_INVALID) {
    return registrationRestartOutcome(rt, String(res.message ?? ''));
  }
  if (res.status !== 'failed') return outcomeFromAction(rt, res);
  const msg = String(res.message ?? '').trim();
  if (
    openAIErrorHasCode(res.err, OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED) ||
    (!res.suppressOAuthRefresh && openAIErrorNeedsOAuthRefresh(res.err))
  ) {
    return registrationRestartOutcome(rt, msg);
  }
  const status = openAIRegistrationStatusFromError(res.err);
  if (status) {
    setFinalRegistrationStatus(rt, status, msg);
    if (status === ACCOUNT_REGISTRATION_BANNED) {
      rt.appendLog('info', '识别到账号已封禁。');
      return {
        status: 'failed',
        signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED,
        resultMessage: registrationFailureMessage(status, msg),
      };
    }
    return {
      status: 'complete',
      signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED,
      resultMessage: registrationFailureMessage(status, msg),
    };
  }
  return outcomeFromAction(rt, res);
}

export function outcomeFromRegistrationLoginAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (
    res.status === 'failed' &&
    openAIErrorHasCode(res.err, OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED)
  ) {
    return registrationRestartOutcome(rt, String(res.message ?? ''));
  }
  return outcomeFromRegistrationAction(rt, res);
}

export function registrationFailureOutcome(rt: OpenAIRuntimeSession, err: unknown): NodeOutcome {
  const res = actionError(err);
  applyActionProxySignals(rt, res);
  const msg = String(res.message ?? '');
  const status = openAIRegistrationStatusFromError(res.err);
  if (status) {
    return applyRegistrationStatusOutcome(rt, status, msg);
  }
  return outcomeFailed(msg);
}

export function completeRegistrationSuccessOutcome(
  rt: OpenAIRuntimeSession,
  opts: {
    statusOutcome?: (rt: OpenAIRuntimeSession, status: string, reason: string) => NodeOutcome;
    runLanding: (rt: OpenAIRuntimeSession) => string;
    ensureSession: (rt: OpenAIRuntimeSession) => void;
    persistRefreshDays?: (rt: OpenAIRuntimeSession) => void;
  },
): NodeOutcome {
  const statusOutcomeFn = opts.statusOutcome ?? applyRegistrationStatusOutcome;
  const finalStatus = getFinalRegistrationStatus(rt);
  if (finalStatus.status && finalStatus.status !== ACCOUNT_REGISTRATION_REGISTERED) {
    const out = statusOutcomeFn(rt, finalStatus.status, finalStatus.reason);
    if (finalStatus.status === ACCOUNT_REGISTRATION_BANNED) {
      out.signal = OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY;
    }
    return out;
  }

  let signal = '';
  try {
    signal = opts.runLanding(rt);
  } catch (err) {
    return registrationFailureOutcome(rt, err);
  }

  if (signal === OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED) {
    return { status: 'complete', signal };
  }

  try {
    opts.ensureSession(rt);
    persistChatGPTSessionAccountData(rt);
    opts.persistRefreshDays?.(rt);
    const updated = markRegistrationRegistered(rt);
    if (updated) rt.appendLog('info', '账号状态已更新为已注册。');
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
  return { status: 'complete', ...(signal ? { signal } : {}) };
}

export function outcomeFromAccountStatusAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (res.status !== 'failed') return outcomeFromAction(rt, res);
  const status = openAIRegistrationStatusFromError(res.err);
  if (status) {
    return applyRegistrationStatusOutcome(rt, status, String(res.message ?? ''));
  }
  return outcomeFromAction(rt, res);
}

export function outcomeFromPhoneVerificationAction(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (!getOAuthState(rt)) {
    return outcomeFromRegistrationAction(rt, res);
  }
  return outcomeFromRoutedAction(rt, res);
}

export function outcomeFromConfirmedOAuthWorkspace(rt: OpenAIRuntimeSession, res: ActionResult): NodeOutcome {
  if (res.status === 'complete' && res.signal === OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING) {
    try {
      setPhoneBindingAfterWorkspaceConfirmation(rt);
    } catch (err) {
      return outcomeFromRoutedAction(rt, actionError(err));
    }
  }
  return outcomeFromRoutedAction(rt, res);
}

function registrationRestartOutcome(rt: OpenAIRuntimeSession, reason: string): NodeOutcome {
  if (registrationRetryRequired(rt)) {
    rt.appendLog('warn', '注册会话已失效，重新打开注册页。');
    return {
      status: 'complete',
      signal: OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID,
      resultMessage: reason.trim(),
    };
  }
  setFinalRegistrationStatus(rt, ACCOUNT_REGISTRATION_INVALID, reason);
  return {
    status: 'complete',
    signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED,
    resultMessage: registrationFailureMessage(ACCOUNT_REGISTRATION_INVALID, reason),
  };
}

// --- Initialize / Account Resolution ---

function resolveAccountCandidates(
  rt: OpenAIRuntimeSession,
  eligibility: (account: Account) => boolean,
): AccountCandidate[] {
  const cached = rt.getStateJson<{ generation?: number; candidates?: AccountCandidate[] }>(
    STATE_ACCOUNT_CANDIDATES,
  );
  const gen = Number(rt.req.runGeneration ?? rt.task.runGeneration ?? 0);
  if (cached?.candidates && (!gen || cached.generation === gen)) {
    return cached.candidates;
  }

  const acctCfg = (rt.task.account ?? {}) as Record<string, unknown>;
  const source = String(acctCfg.source ?? '').trim();
  const limit = Math.max(rt.runIndex(), Number((rt.task.runOptions as Record<string, unknown> | undefined)?.runCount ?? 1) || 1);
  let candidates: AccountCandidate[] = [];

  if (source.toLowerCase() === 'manual') {
    const manual = normalizeStringList(acctCfg.manualAccounts);
    candidates = manual.map((email) => ({ email: email.toLowerCase(), source: 'manual' }));
  } else if (source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM) {
    const cfg = authPlatformConfigForTask(rt.task);
    const listRes = listAccounts(cfg) as { accounts?: PlatformAccount[] } | PlatformAccount[];
    const accounts = Array.isArray(listRes) ? listRes : listRes.accounts ?? [];
    const ap = moduleConfigFromTask(rt.task);
    const statusFilters = normalizeStringList(ap.authPlatformAccountStatusFilters).map((s) => s.toLowerCase());
    const groupIds = platformGroupIdsForTask(rt.task, 'authPlatformAccountGroupIds');
    const exclude = filterModeForValue(ap.authPlatformAccountFilterMode) === OPENAI_FILTER_MODE_EXCLUDE;
    const active = statusFilters.length > 0 || groupIds.length > 0;
    for (const acc of accounts) {
      const email = String(acc.email ?? '').trim().toLowerCase();
      if (!email || !acc.id || acc.id <= 0) continue;
      let matched = true;
      if (statusFilters.length > 0) {
        matched = statusFilters.some((f) => {
          if (f === OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL) {
            const st = String(acc.status ?? '').toLowerCase();
            return st === 'abnormal' || st === 'banned' || st === 'disabled' || st === 'error' || st === 'invalid';
          }
          if (f === OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY) return Boolean(acc.atOnly);
          return false;
        });
      }
      if (matched && groupIds.length > 0) {
        const accGroups = Array.isArray(acc.groupIds) ? acc.groupIds : [];
        matched = accGroups.some((g) => groupIds.includes(Number(g)));
      }
      if (exclude && active) matched = !matched;
      if (!matched) continue;
      candidates.push({ email, source: OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM, platformAccountId: acc.id });
      if (candidates.length >= limit) break;
    }
  } else {
    const statusFilters = normalizeStringList(acctCfg.statusFilters);
    const listRes = am.accountPool.listAccounts({
      request: {
        pool: source,
        accountDomain: String(acctCfg.accountDomain ?? '').trim(),
        includeUnavailableAccounts: statusFilters.length === 0,
        accountStatusFilters: statusFilters,
        accountGroupFilters: normalizeStringList(acctCfg.groupFilters),
        filterMode: filterModeForValue(moduleConfigFromTask(rt.task).statusFilterMode),
        pluginDataFilters: accountPluginDataFilters(rt.task),
      },
    }) as { accounts?: Account[] } | Account[];
    const accounts = Array.isArray(listRes) ? listRes : listRes.accounts ?? [];
    for (const acc of accounts) {
      if (!eligibility(acc)) continue;
      const email = String(acc.email ?? '').trim().toLowerCase();
      if (!email) continue;
      candidates.push({ email, source, ref: { pool: acc.pool, id: acc.id } });
      if (candidates.length >= limit) break;
    }
  }

  rt.setStateJson(STATE_ACCOUNT_CANDIDATES, { generation: gen, candidates });
  return candidates;
}

function findLocalAccountByEmail(email: string): { account: Account; total: number } | undefined {
  const target = email.trim().toLowerCase();
  const pools = ['outlook', 'outlook_alias', 'qq', 'qq_alias', 'google', 'cloudflare', 'icloud'];
  let total = 0;
  const matches: Account[] = [];
  for (const pool of pools) {
    const listRes = am.accountPool.listAccounts({
      request: {
        pool,
        allowAnyAccountDomain: true,
        includeUnavailableAccounts: true,
      },
    }) as { accounts?: Account[] } | Account[];
    const list = Array.isArray(listRes) ? listRes : listRes.accounts ?? [];
    total += list.length;
    for (const acc of list) {
      if (String(acc.email ?? '').trim().toLowerCase() === target) {
        matches.push(acc);
      }
    }
  }
  if (matches.length === 0) return undefined;
  if (matches.length > 1) {
    const refs = matches.map((m) => `${m.pool}/${m.id}`).join(', ');
    throw new Error(`本地账号邮箱跨账号池重复，无法确定账号引用:${target} (${refs})`);
  }
  return { account: matches[0]!, total };
}

function resolveAccountBindingForTask(
  rt: OpenAIRuntimeSession,
  eligibility: (account: Account) => boolean,
  isK12Source = false,
): AccountPoolBinding {
  const acctCfg = (rt.task.account ?? {}) as Record<string, unknown>;
  const source = String(acctCfg.source ?? '').trim().toLowerCase();
  const mode = String(acctCfg.accountSelectionMode ?? '').trim().toLowerCase();
  const leaseId = rt.taskLeaseId();

  if (mode === 'generate' && (source === 'cloudflare' || source === 'icloud')) {
    const binding = am.accountPool.resolvePool({
      request: {
        taskType: TASK_TYPE_OPENAI,
        taskId: leaseId,
        leaseScope: TASK_TYPE_OPENAI,
        pool: String(acctCfg.source ?? ''),
        accountDomain: String(acctCfg.accountDomain ?? ''),
        generatedMailReceiverId: acctCfg.mailReceiverId,
        accountSelectionMode: mode,
      },
    }) as AccountPoolBinding;
    return binding;
  }

  let candidates: AccountCandidate[];
  if (isK12Source) {
    const wsId = targetWorkspaceIdForTask(rt.task);
    if (!wsId) throw new Error('指定工作区ID为空');
    const pools = normalizeStringList(moduleConfigFromTask(rt.task).k12CompareAccountPools).map((p) => p.toLowerCase());
    if (pools.length === 0) throw new Error('未授权至平台账号来源需要选择比对账号池');
    const cfg = authPlatformConfigForTask(rt.task);
    const platRes = listAccounts(cfg) as { accounts?: PlatformAccount[] } | PlatformAccount[];
    const platAccounts = Array.isArray(platRes) ? platRes : platRes.accounts ?? [];
    const linked = new Set<string>();
    for (const pa of platAccounts) {
      if (String(pa.chatgptAccountId ?? '').trim().toLowerCase() === wsId.toLowerCase()) {
        const em = String(pa.email ?? '').trim().toLowerCase();
        if (em) linked.add(em);
      }
    }
    candidates = [];
    for (const pool of pools) {
      const listRes = am.accountPool.listAccounts({
        request: {
          pool,
          allowAnyAccountDomain: pool === 'cloudflare',
          includeUnavailableAccounts: normalizeStringList(acctCfg.statusFilters).length === 0,
          accountStatusFilters: normalizeStringList(acctCfg.statusFilters),
          accountGroupFilters: normalizeStringList(acctCfg.groupFilters),
          filterMode: filterModeForValue(moduleConfigFromTask(rt.task).statusFilterMode),
          pluginDataFilters: accountPluginDataFilters(rt.task),
        },
      }) as { accounts?: Account[] } | Account[];
      const accounts = Array.isArray(listRes) ? listRes : listRes.accounts ?? [];
      for (const acc of accounts) {
        const em = String(acc.email ?? '').trim().toLowerCase();
        if (!em || linked.has(em) || !eligibility(acc)) continue;
        candidates.push({ email: em, source: OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM, ref: { pool: acc.pool, id: acc.id } });
      }
    }
  } else {
    candidates = resolveAccountCandidates(rt, eligibility);
  }

  const idx = rt.runIndex() - 1;
  if (idx < 0 || idx >= candidates.length) {
    throw new Error(isK12Source ? '授权平台未授权账号不足' : '账号候选不足');
  }
  const candidate = candidates[idx]!;
  if (candidate.platformAccountId && candidate.platformAccountId > 0) {
    setPlatformAccountId(rt, candidate.platformAccountId);
  }
  if (!candidate.ref?.id && candidate.source === OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM) {
    const found = findLocalAccountByEmail(candidate.email);
    if (!found) throw new Error(`平台账号未匹配到本地账号池账号:${candidate.email}`);
    am.accountPool.claimAccount({
      request: {
        taskType: TASK_TYPE_OPENAI,
        taskId: leaseId,
        leaseScope: TASK_TYPE_OPENAI,
        accountRef: { pool: found.account.pool, id: found.account.id },
      },
    });
    return { pool: found.account.pool, total: found.total, account: found.account };
  }
  const reqPayload: Record<string, unknown> = {
    taskType: TASK_TYPE_OPENAI,
    taskId: leaseId,
    leaseScope: TASK_TYPE_OPENAI,
    pool: 'manual',
    accountSelectionMode: 'auto',
    includeUnavailableAccounts: true,
    ...(candidate.ref?.id ? { manualAccountRef: candidate.ref } : { manualAccountEmail: candidate.email }),
  };
  return am.accountPool.resolvePool({ request: reqPayload }) as AccountPoolBinding;
}

function resolveProxyForTask(rt: OpenAIRuntimeSession): ProxyBinding {
  const proxyCfg = (rt.task.proxy ?? {}) as Record<string, unknown>;
  const source = String(proxyCfg.source ?? '').trim().toLowerCase();
  if (!source || source === 'none' || proxyCfg.enabled === false) {
    return { enabled: false } as ProxyBinding;
  }
  const binding = rt.accountBinding();
  const preferredSource = binding ? accountPluginVal(binding.account, 'proxySource') : '';
  const preferredId = binding ? accountPluginVal(binding.account, 'proxyIdentity') : '';
  if (proxyCfg.stickyEnabled && preferredId) {
    rt.appendLog('info', `正在请求最后使用代理，代理身份:${preferredId}。`);
  } else {
    rt.appendLog('info', '正在请求代理。');
  }
  const workerId = rt.taskWorkerId();
  const pId = rt.parentTaskId() || workerId;
  const resolved = proxyResolveBrowser(
    buildProxyRequest({
      taskId: workerId,
      parentTaskId: pId,
      workerId,
      allocationScope: pId,
      proxyConfig: proxyCfg,
      preferredProxySource: preferredSource,
      preferredProxyIdentity: preferredId,
    }),
  ) as ProxyBinding;
  if (resolved?.enabled) {
    rt.appendLog('info', `代理请求完成，IP地址:${proxyAddress(resolved)}。`);
  }
  return resolved;
}

function openAIWebSessionKey(rt: OpenAIRuntimeSession, mode: string, binding?: AccountPoolBinding): string {
  const m = mode.trim().toLowerCase();
  if (m === 'account' && binding?.account?.pool && binding?.account?.id) {
    return accountWebSessionKey(binding.account.pool, binding.account.id);
  }
  if (m === 'task') {
    return taskWebSessionKey(TASK_TYPE_OPENAI, rt.parentTaskId());
  }
  return '';
}

function initializeProtocolClient(rt: OpenAIRuntimeSession, proxyBinding: ProxyBinding): void {
  rt.setStateValue(STATE_LOGIN_OWNER, 'protocol');
  const wsCfg = (rt.task.webSession ?? {}) as Record<string, unknown>;
  const mode = String(wsCfg.persistenceMode ?? '').trim().toLowerCase();
  const binding = rt.accountBinding();
  let restoredCookies = false;
  let snapshot;
  const sessionKey = openAIWebSessionKey(rt, mode, binding);
  if (sessionKey) {
    try {
      const prepared = webSessionPrepare(sessionKey) as Record<string, unknown> | undefined;
      const cand =
        prepared && typeof prepared === 'object' && prepared.snapshot && typeof prepared.snapshot === 'object'
          ? (prepared.snapshot as Record<string, unknown>)
          : prepared;
      if (cand && typeof cand === 'object') {
        snapshot = cand;
        restoredCookies = snapshotHasCookies(snapshot);
      }
    } catch {
      // Ignore webSession load errors and start fresh
    }
  }
  const client = new OpenAIProtocolClient({
    role: 'default',
    proxy: proxyBinding.enabled ? proxyBinding : undefined,
    ...(snapshot ? { snapshot: snapshot as never } : {}),
  });
  rt.setProtocolClient(client, 'default');
  if (restoredCookies) {
    setWebSessionRestored(rt, true);
    rt.appendLog('info', '已恢复账号登录 Cookies。');
  } else {
    rt.appendLog('info', '协议客户端已准备。');
  }
}

function initializeBrowserClient(rt: OpenAIRuntimeSession, proxyBinding: ProxyBinding): void {
  rt.setStateValue(STATE_LOGIN_OWNER, 'browser');
  const wsCfg = (rt.task.webSession ?? {}) as Record<string, unknown>;
  const rawMode = String(wsCfg.persistenceMode ?? '').trim().toLowerCase();
  const mode = rawMode && rawMode !== 'none' ? rawMode : 'temporary';
  const binding = rt.accountBinding();
  const res = controlNodesInitBrowser({
    persistenceMode: mode,
    ...(binding ? { accountRef: { pool: binding.account.pool, id: binding.account.id } } : {}),
    ...(proxyBinding.enabled ? { proxy: proxyBinding } : {}),
  }) as { node?: BrowserControlNode; session?: Record<string, unknown>; restored?: boolean };
  const node = res?.node ?? (res as unknown as BrowserControlNode);
  rt.setBrowserNode(node);
  if (res?.restored || snapshotHasCookies(res?.session)) {
    setWebSessionRestored(rt, true);
    rt.appendLog('info', '已恢复账号登录 Cookies。');
  }
}

function initializeWithMode(rt: OpenAIRuntimeSession, useBrowser: boolean, reusePersonalAT: boolean): NodeOutcome {
  try {
    if (reusePersonalAT && rt.getStateInt(STATE_AT_RELOGIN_PENDING) > 0) {
      const binding = rt.accountBinding();
      if (!binding) return outcomeFailed('重新登录缺少账号绑定');
      const regStatus = accountPluginVal(binding.account, ACCOUNT_FIELD_REGISTRATION_STATUS);
      if (regStatus === ACCOUNT_REGISTRATION_BANNED) {
        setFinalRegistrationStatus(rt, ACCOUNT_REGISTRATION_BANNED, registrationFailureMessage(ACCOUNT_REGISTRATION_BANNED, ''));
        rt.setStateInt(STATE_AT_RELOGIN_PENDING, 0);
        return { status: 'complete', signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED };
      }
      const proxyBinding = rt.proxyBinding() ?? ({ enabled: false } as ProxyBinding);
      if (useBrowser) initializeBrowserClient(rt, proxyBinding);
      else initializeProtocolClient(rt, proxyBinding);
      rt.setStateInt(STATE_AT_RELOGIN_PENDING, 0);
      return outcomeComplete();
    }

    rt.clearResourcesPreservingCandidates(false);
    loginModeForTask(rt.task);
    const range = String(rt.task.runtime?.executionRange ?? '').trim().toLowerCase();
    const acctSource = String((rt.task.account as Record<string, unknown> | undefined)?.source ?? '').trim().toLowerCase();
    const isK12 = reusePersonalAT && acctSource === OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM;
    const generalAT =
      range === OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION ||
      range === OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS ||
      range === OPENAI_EXECUTION_RANGE_SHORT_LINK ||
      openAIExecutionRangeIsPayPal(range);

    const eligibility = (acc: Account): boolean => {
      if (reusePersonalAT && !generalAT) {
        const wsId = targetWorkspaceIdForTask(rt.task);
        if (!wsId) throw new Error('指定工作区ID为空');
        return !accountContainsWorkspace(acc, ACCOUNT_FIELD_AUTHORIZED_WORKSPACES, wsId);
      }
      const spec = openAIExecutionRangeSpecFor(range);
      if (!spec && !reusePersonalAT) {
        throw new Error(`unsupported execution range: ${range}`);
      }
      return true;
    };

    const binding = resolveAccountBindingForTask(rt, eligibility, isK12);
    rt.setAccountBinding(binding);
    runtimeSetRunAccount({ pool: binding.account.pool, id: binding.account.id }, binding.account.email);
    rt.appendLog('info', `账号已占用:${binding.account.email}。`);

    const regStatus = accountPluginVal(binding.account, ACCOUNT_FIELD_REGISTRATION_STATUS);
    if (regStatus === ACCOUNT_REGISTRATION_BANNED) {
      setFinalRegistrationStatus(rt, ACCOUNT_REGISTRATION_BANNED, registrationFailureMessage(ACCOUNT_REGISTRATION_BANNED, ''));
      return { status: 'complete', signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED };
    }

    let cachedAT = '';
    if (reusePersonalAT) {
      cachedAT = accountPersonalAccessToken(binding.account);
      if (cachedAT) {
        setPersonalWorkspaceId(rt, accountPersonalWorkspaceId(binding.account));
        setPersonalAccessTokenState(rt, cachedAT);
      }
    }

    if (cachedAT && openAIExecutionRangeIsPayPal(range)) {
      if (useBrowser) initializeBrowserClient(rt, { enabled: false } as ProxyBinding);
      else initializeProtocolClient(rt, { enabled: false } as ProxyBinding);
      rt.appendLog('info', '账号侧载 AT 已写入运行数据。');
      return { status: 'complete', signal: OPENAI_SIGNAL_AT_READY };
    }

    const proxyBinding = resolveProxyForTask(rt);
    if (proxyBinding?.enabled) {
      rt.setProxy(proxyBinding);
      runtimeSetRunProxy(proxyBinding);
    } else {
      rt.appendLog('info', '代理未启用，跳过代理准备。');
    }

    const needsClient = !(reusePersonalAT && cachedAT && range === OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS);
    if (needsClient) {
      if (useBrowser) initializeBrowserClient(rt, proxyBinding);
      else initializeProtocolClient(rt, proxyBinding);
    }
    if (cachedAT) {
      return { status: 'complete', signal: OPENAI_SIGNAL_AT_READY };
    }
    return outcomeComplete();
  } catch (err) {
    rt.reportIssue(err);
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeProtocolInitialize(rt: OpenAIRuntimeSession): NodeOutcome {
  return initializeWithMode(rt, false, false);
}

export function executeBrowserInitialize(rt: OpenAIRuntimeSession): NodeOutcome {
  return initializeWithMode(rt, true, false);
}

export function executeProtocolATOperationsInitialize(rt: OpenAIRuntimeSession): NodeOutcome {
  if (openAIExecutionRangeUsesCheckoutLink(String(rt.task.runtime?.executionRange ?? ''))) {
    try {
      validateLinkModuleConfig(rt.task.module as Record<string, unknown> | undefined);
    } catch (err) {
      rt.reportIssue(err);
      return outcomeFailed(err instanceof Error ? err.message : String(err));
    }
  }
  return initializeWithMode(rt, false, true);
}

export function executeBrowserATOperationsInitialize(rt: OpenAIRuntimeSession): NodeOutcome {
  if (openAIExecutionRangeUsesCheckoutLink(String(rt.task.runtime?.executionRange ?? ''))) {
    try {
      validateLinkModuleConfig(rt.task.module as Record<string, unknown> | undefined);
    } catch (err) {
      rt.reportIssue(err);
      return outcomeFailed(err instanceof Error ? err.message : String(err));
    }
  }
  return initializeWithMode(rt, true, true);
}

export function recoverPayPalCheckoutAccessToken(rt: OpenAIRuntimeSession): void {
  clearChatGPTSession(rt);
  setPersonalAccessTokenState(rt, '');
  rt.setStateValue(OPENAI_PAYPAL_STATE_STRIPE_LINK, '');
  rt.setStateValue(OPENAI_PAYPAL_STATE_PAYPAL_URL, '');
  setAccountPersonalAccessToken(rt, '');
  const proxyBinding = resolveProxyForTask(rt);
  if (proxyBinding.enabled) {
    rt.setProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
  } else {
    rt.clearProxy();
    rt.appendLog('info', '代理未启用，跳过代理准备。');
  }
  const client = rt.getProtocolClient('default');
  if (client) {
    client.setProxy(proxyBinding.enabled ? proxyBinding : undefined);
  }
}

function payPalCompletionResultMessage(rt: OpenAIRuntimeSession): { message: string; error?: string } {
  const range = String(rt.task.runtime?.executionRange ?? '').trim().toLowerCase();
  if (!openAIExecutionRangeIsPayPal(range)) {
    return { message: '' };
  }
  const rawStripe = rt.getStateValue(OPENAI_PAYPAL_STATE_STRIPE_LINK).trim();
  const rawPayPalUrl = rt.getStateValue(OPENAI_PAYPAL_STATE_PAYPAL_URL).trim();
  let result = '';
  if (range === OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK) {
    let stripeUrl = rawStripe;
    if (stripeUrl) {
      try {
        const parsed = JSON.parse(stripeUrl) as { url?: unknown };
        if (typeof parsed.url === 'string') stripeUrl = parsed.url;
      } catch {
        // raw url string
      }
      stripeUrl = stripeUrl.trim();
      if (stripeUrl) result = `Stripe链接:${stripeUrl}`;
    }
  } else if (range === OPENAI_EXECUTION_RANGE_PAYPAL_FULL) {
    if (!openAIPayPalPaymentEnabled(rt.task.module)) {
      if (rawPayPalUrl) result = `Paypal链接:${rawPayPalUrl}`;
    } else if (rawStripe) {
      try {
        const parsed = JSON.parse(rawStripe) as { checkoutSessionId?: unknown };
        const csId = String(parsed.checkoutSessionId ?? '').trim();
        if (csId) result = `PayPal 支付完成: ${csId}`;
      } catch {
        // ignore
      }
    }
  }
  if (!result) {
    return { message: '', error: '提链结果为空' };
  }
  return { message: result };
}

export function executeComplete(rt: OpenAIRuntimeSession): NodeOutcome {
  const cleanupErrs: string[] = [];
  const binding = rt.accountBinding();
  const proxyBinding = rt.proxyBinding();
  const hasPrimaryProxy = Boolean(proxyBinding?.enabled);
  const shortLink = rt.getStateValue('openai.short_link.url').trim();
  const payPalResult = payPalCompletionResultMessage(rt);

  // Save webSession if enabled
  try {
    const wsCfg = (rt.task.webSession ?? {}) as Record<string, unknown>;
    const mode = String(wsCfg.persistenceMode ?? '').trim().toLowerCase();
    const owner = rt.getStateValue(STATE_LOGIN_OWNER);
    const sessionKey = openAIWebSessionKey(rt, mode, binding);
    if (sessionKey) {
      if (owner === 'protocol') {
        const client = rt.getProtocolClient('default');
        if (client) {
          const snapshot = client.snapshot() as Record<string, unknown>;
          webSessionSave(sessionKey, snapshot);
        }
      } else if (owner === 'browser') {
        const bNode = rt.browserNode();
        if (bNode) {
          const snap = am.browser.exportWebSession({ node: bNode }) as Record<string, unknown>;
          webSessionSave(sessionKey, snap);
        }
      }
    }
  } catch (err) {
    cleanupErrs.push(err instanceof Error ? err.message : String(err));
  }

  rt.clearProtocolClient('default');
  rt.clearProtocolClient('paypal');

  const bNode = rt.browserNode();
  let preserveBrowser = false;
  if (bNode) {
    try {
      controlNodesReleaseBrowser(bNode as never);
      rt.setBrowserNode(undefined);
      rt.appendLog('info', '控制节点已释放。');
    } catch (err) {
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
      preserveBrowser = true;
    }
  }

  if (proxyBinding?.enabled) {
    try {
      runtimeSetLastProxy(proxyBinding);
    } catch (err) {
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
    }
    if (binding && proxyBinding.source && proxyBinding.identity) {
      try {
        setAccountPluginData(rt, {
          proxySource: String(proxyBinding.source).trim(),
          proxyIdentity: String(proxyBinding.identity).trim(),
        });
      } catch (err) {
        cleanupErrs.push(err instanceof Error ? err.message : String(err));
      }
    }
    let proxyReleased = true;
    try {
      am.proxy.releaseLease({ taskId: rt.taskWorkerId() });
    } catch (err) {
      proxyReleased = false;
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
    }
    if (rt.task.executionId === rt.parentTaskId()) {
      try {
        am.proxy.releaseTask({ taskId: rt.taskWorkerId() });
      } catch (err) {
        proxyReleased = false;
        cleanupErrs.push(err instanceof Error ? err.message : String(err));
      }
    }
    rt.clearProxy();
    if (proxyReleased) {
      rt.appendLog('info', '代理已释放。');
    }
  }

  if (binding) {
    try {
      persistChatGPTSessionAccountData(rt);
    } catch (err) {
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
    }
    let accountReleased = true;
    try {
      am.accountPool.releaseTaskAccounts({ taskId: rt.taskLeaseId() });
    } catch (err) {
      accountReleased = false;
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
    }
    rt.setAccountBinding(undefined);
    if (accountReleased) {
      rt.appendLog('info', '账号已释放。');
    }
  }

  if (!rt.getStateValue(STATE_SUMMARY_COUNTED)) {
    const finalStatus = getFinalRegistrationStatus(rt).status;
    if (finalStatus === ACCOUNT_REGISTRATION_BANNED) {
      runtimeAddSummaryCounter(RUN_SUMMARY_COUNTER_BANNED, 1);
    } else if (finalStatus === ACCOUNT_REGISTRATION_RATE_LIMITED) {
      runtimeAddSummaryCounter(RUN_SUMMARY_COUNTER_RATE_LIMITED, 1);
    }
    rt.setStateValue(STATE_SUMMARY_COUNTED, 'true');
  }

  const range = String(rt.task.runtime?.executionRange ?? '').trim().toLowerCase();
  if (openAIExecutionRangeUsesCheckoutLink(range) && !hasPrimaryProxy) {
    const activeLinkProxy = rt.getStateValue(OPENAI_AT_LINK_STATE_ACTIVE_PROXY).trim();
    if (activeLinkProxy) {
      try {
        am.proxy.releaseLease({ taskId: rt.taskWorkerId() });
      } catch (err) {
        cleanupErrs.push(err instanceof Error ? err.message : String(err));
      }
      if (rt.task.executionId === rt.parentTaskId()) {
        try {
          am.proxy.releaseTask({ taskId: rt.taskWorkerId() });
        } catch (err) {
          cleanupErrs.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
  }

  rt.clearResourcesPreservingCandidates(preserveBrowser);

  if (cleanupErrs.length > 0) {
    return {
      status: 'failed',
      signal: 'failed',
      resultCode: 'failure',
      resultMessage: cleanupErrs.join('; '),
    };
  }
  if (payPalResult.error) {
    return {
      status: 'failed',
      signal: 'failed',
      resultCode: 'failure',
      resultMessage: payPalResult.error,
    };
  }
  let resultMessage = '';
  if (range === OPENAI_EXECUTION_RANGE_SHORT_LINK && shortLink) {
    resultMessage = `短链:${shortLink}`;
  } else if (openAIExecutionRangeIsPayPal(range) && payPalResult.message) {
    resultMessage = payPalResult.message;
  }
  return {
    status: 'complete',
    resultCode: 'success',
    ...(resultMessage ? { resultMessage } : {}),
  };
}

export function executePlatformAccountProcessing(
  rt: OpenAIRuntimeSession,
): NodeOutcome {
  try {
    const finalStatus = getFinalRegistrationStatus(rt).status;
    if (finalStatus === ACCOUNT_REGISTRATION_BANNED) {
      const actions = platformActionListForTask(
        rt.task,
        'authPlatformBannedActions',
      );
      if (actions.length === 0) return outcomeComplete();
      const cfg = authPlatformConfigForTask(rt.task);
      const email = runtimeAccountEmail(rt);
      const groupIds = platformGroupIdsForTask(
        rt.task,
        'authPlatformBannedGroupIds',
      );
      let lastErr: unknown;
      for (let i = 0; i < 3; i += 1) {
        try {
          const listRes = listAccounts(cfg) as
            | { accounts?: PlatformAccount[] }
            | PlatformAccount[];
          const accounts = (
            Array.isArray(listRes) ? listRes : (listRes.accounts ?? [])
          ).filter(
            (a) =>
              String(a.email ?? '')
                .trim()
                .toLowerCase() === email && a.id > 0,
          );
          for (const acc of accounts) {
            if (actions.includes('move_group') || actions.includes('disable')) {
              if (actions.includes('move_group') && groupIds.length === 0) {
                throw new Error('平台账号移动分组操作需要分组 ID');
              }
              updateAccount(cfg, acc.id, {
                disable: actions.includes('disable'),
                ...(actions.includes('move_group') ? { groupIds } : {}),
              });
            }
            if (actions.includes('clean_abnormal')) {
              deleteAccount(cfg, acc.id);
              rt.appendLog('info', `已清理封禁平台账号:${acc.id}。`);
            }
          }
          return outcomeComplete();
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    }

    const actions = platformActionListForTask(
      rt.task,
      'authPlatformAuthSuccessActions',
    );
    if (actions.length === 0) return outcomeComplete();
    if (actions.includes('clean_abnormal')) {
      return outcomeFailed('授权成功操作不支持清理异常账号');
    }
    const accountId = getPlatformAccountId(rt);
    if (accountId <= 0) return outcomeFailed('平台账号处理缺少平台账号ID');
    const cfg = authPlatformConfigForTask(rt.task);
    const groupIds = platformGroupIdsForTask(
      rt.task,
      'authPlatformAuthSuccessGroupIds',
    );
    if (actions.includes('move_group') && groupIds.length === 0) {
      return outcomeFailed('平台账号移动分组操作需要分组 ID');
    }
    let lastErr: unknown;
    for (let i = 0; i < 3; i += 1) {
      try {
        if (actions.includes('move_group') || actions.includes('disable')) {
          updateAccount(cfg, accountId, {
            disable: actions.includes('disable'),
            ...(actions.includes('move_group') ? { groupIds } : {}),
          });
        }
        return outcomeComplete();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeTargetWorkspacePlatformAccountResolve(
  rt: OpenAIRuntimeSession,
): NodeOutcome {
  try {
    if (
      platformActionListForTask(rt.task, 'authPlatformAuthSuccessActions')
        .length === 0
    ) {
      return outcomeComplete();
    }
    if (getPlatformAccountId(rt) > 0) return outcomeComplete();
    const cfg = authPlatformConfigForTask(rt.task);
    const email = runtimeAccountEmail(rt);
    const wsId = targetWorkspaceIdForTask(rt.task);
    if (!wsId) return outcomeFailed('指定工作区ID为空');
    const listRes = listAccounts(cfg) as
      | { accounts?: PlatformAccount[] }
      | PlatformAccount[];
    const accounts = Array.isArray(listRes)
      ? listRes
      : (listRes.accounts ?? []);
    const matched = accounts.filter(
      (a) =>
        String(a.email ?? '')
          .trim()
          .toLowerCase() === email &&
        String(a.chatgptAccountId ?? '')
          .trim()
          .toLowerCase() === wsId.toLowerCase() &&
        a.id > 0,
    );
    if (matched.length === 0) {
      return outcomeFailed(
        `未找到匹配的授权平台账号:${email}，工作区ID:${wsId}`,
      );
    }
    if (matched.length > 1) {
      return outcomeFailed(`匹配到多个授权平台账号:${email}，工作区ID:${wsId}`);
    }
    setPlatformAccountId(rt, matched[0]!.id);
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function syncPhoneVerificationDisplay(phone: string, code: string): void {
  runtimeSetPhoneVerification(phone, code);
}

export function checkOriginSame(urlA: string, urlB: string): boolean {
  const oa = protocolOrigin(urlA);
  const ob = protocolOrigin(urlB);
  return Boolean(oa && ob && oa === ob);
}
