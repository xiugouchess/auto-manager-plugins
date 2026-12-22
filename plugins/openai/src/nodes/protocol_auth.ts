import type { NodeOutcome } from '@am/sdk';
import {
  type MailMessage,
  platformExchangeOAuthCallback,
  platformGenerateOAuthAuthURL,
  base64ToBytes,
  base64UrlDecode,
  bytesToBase64,
  bytesToUtf8,
  mailGetMessage,
  mailListMessages,
  runtimeSleep,
  smsAcquirePhone,
  smsEnabled,
  smsPrepareAdditionalCode,
  smsReportUsage,
  smsWaitCode,
  utf8ToBytes,
} from '@am/compat';
import {
  ACCOUNT_AUTHORIZATION_FAILED,
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_NO_MAIL,
  OPENAI_SIGNAL_ACCOUNT_REGISTERED,
  OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED,
  OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
  OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
  OPENAI_SIGNAL_OAUTH_SESSION_INVALID,
  OPENAI_SIGNAL_OAUTH_WORKSPACE_CYCLE_DETECTED,
  OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
  OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
  OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
  OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED,
  OPENAI_SSO_LOGIN_AUTH_CODE,
} from '../contract.ts';
import {
  OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN,
  OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID,
  OpenAIPhoneReplacementRequiredError,
  openAIErrorCanReplacePhone,
  openAIErrorCanResendPhoneCode,
  openAIErrorCodeFromBoundaryText,
  openAIErrorFromBoundaryText,
  openAIErrorFromExternalCode,
  openAIErrorNeedsOAuthRefresh,
  openAIErrorRejectsPhone,
  openAIErrorWithCode,
  openAIPhoneErrorFromBoundaryText,
  openAIPhoneErrorFromExternalCode,
  openAIRegistrationStatusError,
  openAIRegistrationStatusFromError,
} from '../errors.ts';
import {
  birthdateOfProfile,
  fullNameOfProfile,
  generateRegistrationProfile,
  protocolDisplayName,
  randomUUID,
} from '../identity.ts';
import { VerificationCodeTracker, selectFreshVerificationCodeWithBody } from '../mailcode.ts';
import { OpenAIProtocolClient, OpenAIProtocolResponse, formatTraceSuffix, protocolOrigin } from '../protocol_client.ts';
import {
  type Account,
  type ActionResult,
  OpenAIRuntimeSession,
  PROTOCOL_DEFAULT_BIRTHDATE,
  PROTOCOL_MAX_AUTH_STEPS,
  accessTokenChatGPTAccountId,
  accessTokenMatchesWorkspace,
  accountPersonalAccessToken,
  accountRegistrationProxyCountry,
  actionComplete,
  actionError,
  applyActionProxySignals,
  applyRegistrationStatusOutcome,
  clearChatGPTSession,
  clearOAuthCallbackRetry,
  clearRegistrationCallbackUrl,
  getChatGPTLoggedIn,
  getChatGPTSession,
  getEmailCodeRequestedAtMs,
  getFinalRegistrationStatus,
  getOAuthCallbackUrlState,
  getOAuthSessionId,
  getOAuthState,
  getPersonalWorkspaceId,
  getProtocolV2ClientBootstrap,
  getRegistrationCallbackUrl,
  getSelectedOAuthWorkspace,
  getWebSessionRestored,
  markRegistrationRegistered,
  oauthCallbackRetryRequired,
  oauthWorkspaceCycleRequired,
  outcomeFromAction,
  outcomeFromConfirmedOAuthWorkspace,
  outcomeFromPhoneVerificationAction,
  outcomeFromRegistrationAction,
  outcomeFromRegistrationLoginAction,
  outcomeFromRoutedAction,
  persistChatGPTSessionAccountData,
  platformApiConfigForTask,
  recordOAuthAuthorizationSuccess,
  registrationFailureOutcome,
  registrationRetryRequired,
  runtimeAccount,
  runtimeAccountEmail,
  sessionChatGPTAccountId,
  sessionPersonalWorkspaceId,
  sessionAccessToken,
  setAuthorizationStatus,
  setChatGPTLoggedIn,
  setChatGPTSession,
  setEmailCodeRequestedAtMs,
  setOAuthAuthorizationContext,
  setOAuthCallbackUrlState,
  setOAuthWorkspaceTotal,
  setPersonalWorkspaceId,
  setPlatformAccountId,
  setProtocolV2ClientBootstrap,
  setRegistrationCallbackUrl,
  setSelectedOAuthWorkspace,
  setUnknownPhoneBindingAsUnbound,
  ssoLoginForTask,
  syncPhoneVerificationDisplay,
  taskUsesSSOLogin,
  workspaceModeForTask,
  workspaceOnErrorForTask,
} from '../runtime.ts';
import {
  CHATGPT_BASE_URL,
  type ClientInfo,
  IntegrityStateManager,
  SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH,
  SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH,
  SENTINEL_PING_PATH,
  SentinelState,
  SentinelTokens,
  applyChatRequirementHeaders,
  conversationReferer,
  ensureProtocolDeviceId,
  fetchAuthSentinelTokensForPurpose,
  formatJavaScriptDateString,
  generateProofToken,
  parseChatRequirementsPayload,
  postChatGPTSentinelReq,
  resolveClientInfo,
  runSessionObserverInSandbox,
  sentinelTimezoneContext,
  sessionIdFromHtml,
} from '../sentinel.ts';
import { persistFreeRefreshDays } from './free_refresh_days.ts';
import {
  type ProtocolHTMLForm,
  firstProtocolHtmlForm,
  htmlScriptTextById,
  htmlText,
  parseHtmlDocument,
  protocolAccountChoiceSessionId,
  protocolHtmlForms,
} from './protocol_html.ts';

export const PROTOCOL_AUTH_BASE_URL = 'https://auth.openai.com';
export const PROTOCOL_OPENAI_URL = 'https://openai.com';
export const PROTOCOL_ACCOUNTS_CHECK_PATH = '/backend-api/accounts/check/v4-2023-04-27';
export const PROTOCOL_ACCOUNTS_CHECK_ROUTE = '/backend-api/accounts/check/{version}';
export const PROTOCOL_ACCOUNTS_CHECK_TIMEZONE_OFFSET_MIN = '-480';
export const CHATGPT_NEW_ONBOARDING_FLOW_ANNOUNCEMENT_ID = 'oai/apps/hasSeenNewOnboardingFlow';
export const CHATGPT_BROWSER_VIEWED_ANNOUNCEMENT_IDS = [
  'oai/apps/welcomeNoticeDismissed',
  'oai/apps/memoryInSearchNoticeDismissed',
  'oai/apps/hasSeenVoiceConsentModal',
  CHATGPT_NEW_ONBOARDING_FLOW_ANNOUNCEMENT_ID,
];
export const PROTOCOL_V2_CHAT_MODEL = 'auto';
const WORKSPACE_LANDING_STABILIZATION_MS = 5000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProtocolAuthPage =
  | 'email_input'
  | 'create_password'
  | 'passwordless'
  | 'email_verification'
  | 'profile'
  | 'choose_account'
  | 'sso'
  | 'add_phone'
  | 'phone_verification'
  | 'registered'
  | 'callback'
  | 'callback_error'
  | 'consent'
  | 'workspace'
  | 'unknown';

export interface WorkspaceOption {
  id: string;
  text: string;
  kind: string;
  attributes: Record<string, string>;
}

export interface WorkspaceSelection {
  id: string;
  name: string;
  label: string;
  total: number;
  personal: boolean;
}

export interface ProtocolNextPageResult {
  page: ProtocolAuthPage;
  callbackUrl: string;
  oauthCallbackUrl: string;
  requestedAtMs: number;
}

export function protocolAuthUrl(path: string): string {
  return `${PROTOCOL_AUTH_BASE_URL}/${path.replace(/^\/+/, '')}`;
}

export function protocolChatGPTUrl(path: string): string {
  return `${CHATGPT_BASE_URL}/${path.replace(/^\/+/, '')}`;
}

export function safeLogUrl(rawUrl: string): string {
  const s = rawUrl.trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return s;
  }
}

export function urlPathEquals(rawUrl: string, wantPath: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.pathname.replace(/\/+$/, '').toLowerCase() ===
      wantPath.replace(/\/+$/, '').toLowerCase()
    );
  } catch {
    return false;
  }
}

export function resolveUrl(baseUrl: string, rawUrl: string): string {
  const target = rawUrl.trim();
  if (!target) return '';
  try {
    return new URL(target, baseUrl.trim() || undefined).toString();
  } catch {
    return target;
  }
}

export function appendQueryParams(rawUrl: string, params: Record<string, string>): string {
  const parsed = new URL(rawUrl.trim());
  for (const [k, v] of Object.entries(params)) {
    parsed.searchParams.set(k, v);
  }
  return parsed.toString();
}

export function urlIsChatGPTSessionCallback(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim(), CHATGPT_BASE_URL);
    if (rawUrl.trim().startsWith('/')) {
      return parsed.pathname.replace(/\/+$/, '').includes('/api/auth/callback/');
    }
    const host = parsed.hostname.trim().toLowerCase();
    const chatHost = new URL(CHATGPT_BASE_URL).hostname.toLowerCase();
    if (host && host !== chatHost) return false;
    return parsed.pathname.replace(/\/+$/, '').includes('/api/auth/callback/');
  } catch {
    return false;
  }
}

export function isChatGPTHomeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const chatHost = new URL(CHATGPT_BASE_URL).hostname.toLowerCase();
    if (parsed.hostname.trim().toLowerCase() !== chatHost) return false;
    const p = parsed.pathname.replace(/\/+$/, '');
    return p === '' || p === '/';
  } catch {
    return false;
  }
}

export function urlIsChatGPT(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const chatHost = new URL(CHATGPT_BASE_URL).hostname.toLowerCase();
    return parsed.hostname.trim().toLowerCase() === chatHost;
  } catch {
    return false;
  }
}

export function urlIsExternalSSO(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, '');
    if (host === 'external.auth.openai.com' && path === '/sso/authorize') {
      return true;
    }
    if (path !== '/authorize') return false;
    const redirectUri = (parsed.searchParams.get('redirect_uri') ?? '').trim().toLowerCase();
    if (redirectUri.includes('external.auth.openai.com/sso/oidc/')) return true;
    return host.startsWith('sso.') || host.endsWith('.lilili.website');
  } catch {
    return false;
  }
}

export function authPageForUrl(rawUrl: string): ProtocolAuthPage {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return 'unknown';
  }
  if (urlIsExternalSSO(rawUrl)) return 'sso';
  if (isChatGPTHomeUrl(rawUrl)) return 'registered';
  const path = parsed.pathname.replace(/\/+$/, '');
  switch (path) {
    case '/auth/error':
    case '/error':
      return 'callback_error';
    case '/oauth/authorize':
    case '/authorize':
    case '/log-in':
    case '/log-in-or-create-account':
    case '/create-account':
      return 'email_input';
    case '/choose-an-account':
      return 'choose_account';
    case '/sso':
      return 'sso';
    case '/create-account/password':
      return 'create_password';
    case '/log-in/password':
      return 'passwordless';
    case '/email-verification':
    case '/email-verification/register':
      return 'email_verification';
    case '/about-you':
    case '/create-account/profile':
      return 'profile';
    case '/add-phone':
      return 'add_phone';
    case '/phone-verification':
      return 'phone_verification';
    case '/workspace':
    case '/sign-in-with-chatgpt/codex/organization':
      return 'workspace';
    case '/sign-in-with-chatgpt/consent':
    case '/sign-in-with-chatgpt/codex/consent':
      return 'consent';
    default:
      if (path.includes('/api/auth/callback/')) return 'callback';
      return 'unknown';
  }
}

export function pageIsRegistrationComplete(page: ProtocolAuthPage): boolean {
  return (
    page === 'registered' ||
    page === 'callback' ||
    page === 'consent' ||
    page === 'workspace'
  );
}

export function pageRequiresPhoneVerification(page: ProtocolAuthPage): boolean {
  return page === 'add_phone' || page === 'phone_verification';
}

export function chatGPTAuthenticatedPage(rawUrl: string): boolean {
  if (!urlIsChatGPT(rawUrl)) return false;
  let path = '';
  try {
    path = new URL(rawUrl.trim()).pathname.replace(/\/+$/, '');
  } catch {
    return false;
  }
  if (
    path === '/workspace/deactivated' ||
    path.includes('/api/auth/callback/') ||
    path === '/auth/login_with' ||
    path === '/auth/error' ||
    path === '/error'
  ) {
    return false;
  }
  const page = authPageForUrl(rawUrl);
  return ![
    'email_input',
    'create_password',
    'passwordless',
    'email_verification',
    'profile',
    'choose_account',
    'sso',
    'add_phone',
    'phone_verification',
    'consent',
    'workspace',
    'callback',
    'callback_error',
  ].includes(page);
}

export function urlIsDeactivatedWorkspace(rawUrl: string): boolean {
  return urlPathEquals(rawUrl, '/workspace/deactivated');
}

export function responseIsDeactivatedWorkspacePage(resp: OpenAIProtocolResponse): boolean {
  if (urlIsDeactivatedWorkspace(resp.finalUrl)) return true;
  const lower = resp.text().toLowerCase();
  return (
    lower.includes('deactivated_workspace') ||
    lower.includes('workspace has been deactivated') ||
    lower.includes('workspace was deactivated') ||
    (lower.includes('workspace') && lower.includes('deactivated'))
  );
}

// --- Payload / Error Helpers ---

function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function asRec(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

export function payloadErrorCode(payload: Record<string, unknown>): string {
  const errObj = asRec(payload.error);
  return firstStr(
    payload.errorCode,
    payload.error_code,
    payload.code,
    errObj?.errorCode,
    errObj?.error_code,
    errObj?.code,
    typeof payload.error === 'string' ? payload.error : '',
    typeof errObj?.error === 'string' ? errObj.error : '',
  );
}

export function payloadErrorMessage(payload: Record<string, unknown>, fallback = ''): string {
  const errObj = asRec(payload.error);
  return firstStr(
    payload.message,
    payload.detail,
    payload.description,
    errObj?.message,
    errObj?.detail,
    errObj?.description,
    fallback,
  );
}

export function responseIsInvalidOAuthState(resp: OpenAIProtocolResponse): boolean {
  try {
    const payload = resp.jsonObject();
    if (payloadErrorCode(payload).toLowerCase() === 'invalid_state') return true;
    const errObj = asRec(payload.error);
    const msg = payloadErrorMessage(payload, '').toLowerCase();
    const redirectUri = firstStr(payload.redirect_uri, errObj?.redirect_uri).toLowerCase();
    if (msg.includes('session is no longer valid')) return true;
    if (redirectUri.includes('/log-in') && msg.includes('session')) return true;
  } catch {
    // non-json response
  }
  return openAIErrorCodeFromBoundaryText(resp.preview(300)) === OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID;
}

export function protocolRequireOK(resp: OpenAIProtocolResponse, action: string): void {
  if (resp.statusCode >= 200 && resp.statusCode < 300) return;
  const label = resp.trace.length > 0 ? `${resp.trace[resp.trace.length - 1].method} ${resp.trace[resp.trace.length - 1].url} -> ` : '';
  const msg = `${action.trim()}失败: ${label}HTTP ${resp.statusCode} ${resp.preview(300)}`;
  if (responseIsInvalidOAuthState(resp)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID, msg);
  }
  try {
    const payload = resp.jsonObject();
    const code = payloadErrorCode(payload);
    const detail = payloadErrorMessage(payload, msg);
    const ext = openAIErrorFromExternalCode(code, detail);
    if (ext) throw ext;
    const boundary = openAIErrorFromBoundaryText(detail, detail);
    if (boundary) throw boundary;
  } catch (e) {
    if (e instanceof Error && (e.name === 'OpenAIWorkflowError' || e.message !== msg)) {
      if (e.name === 'OpenAIWorkflowError') throw e;
    }
  }
  const previewErr = openAIErrorFromBoundaryText(resp.preview(300), msg);
  if (previewErr) throw previewErr;
  throw new Error(msg);
}

export function normalizeContinueUrl(rawUrl: string): string {
  const s = rawUrl.trim();
  if (!s) return '';
  if (s.startsWith('/')) {
    if (urlIsChatGPTSessionCallback(s)) return protocolChatGPTUrl(s);
    return protocolAuthUrl(s);
  }
  return s;
}

export function continueUrlFromPayload(payload: Record<string, unknown>): string {
  for (const key of ['continue_url', 'continueUrl', 'redirect_url', 'redirectUrl', 'url']) {
    const v = payload[key];
    if (typeof v === 'string' && v.trim()) {
      return normalizeContinueUrl(v);
    }
  }
  const page = asRec(payload.page);
  const pagePayload = asRec(page?.payload);
  if (pagePayload) {
    return continueUrlFromPayload(pagePayload);
  }
  return '';
}

export function authPageUrlFromPayload(payload: Record<string, unknown>): string {
  const next = continueUrlFromPayload(payload);
  if (next) return next;
  const page = asRec(payload.page);
  if (!page) return '';
  const pageType = firstStr(page.type);
  switch (pageType) {
    case 'email_otp_verification':
      return protocolAuthUrl('/email-verification');
    case 'email_otp_verification_registration':
      return protocolAuthUrl('/email-verification/register');
    case 'about_you':
      return protocolAuthUrl('/about-you');
    case 'choose_an_account':
      return protocolAuthUrl('/choose-an-account');
    case 'create_account_password':
      throw new Error('仍停留在创建密码页');
    case 'login_password':
      return protocolAuthUrl('/log-in/password');
    case 'workspace':
      return protocolAuthUrl('/workspace');
    case 'sign_in_with_chatgpt_consent':
      return protocolAuthUrl('/sign-in-with-chatgpt/consent');
    case 'sign_in_with_chatgpt_codex_consent':
      return protocolAuthUrl('/sign-in-with-chatgpt/codex/consent');
    case 'sign_in_with_chatgpt_codex_org':
      return protocolAuthUrl('/sign-in-with-chatgpt/codex/organization');
    case 'add_phone':
      return protocolAuthUrl('/add-phone');
    case 'phone_otp_verification':
      return protocolAuthUrl('/phone-verification');
    case 'external_url': {
      const pp = asRec(page.payload);
      const extUrl = pp ? continueUrlFromPayload(pp) : '';
      if (extUrl) return extUrl;
      throw new Error('external_url 页面缺少 continue_url');
    }
    case '':
      return '';
    default:
      throw new Error(`unsupported auth page type: ${pageType}`);
  }
}

function authDocumentNavigationId(htmlText: string): string {
  const script = htmlScriptTextById(htmlText, 'bootstrap-inert-script');
  if (!script) return '';
  try {
    const payload = JSON.parse(script.trim()) as Record<string, unknown>;
    const id = firstStr(payload.documentNavigationId).toLowerCase();
    return UUID_PATTERN.test(id) ? id : '';
  } catch {
    return '';
  }
}

export function authXHRHeaders(
  client: OpenAIProtocolClient,
  rawUrl: string,
  referer: string,
  contentType = 'application/json',
  accept = 'application/json',
): Record<string, string> {
  const headers = client.xhrHeaders(rawUrl, referer, contentType, accept);
  if (protocolOrigin(rawUrl) === protocolOrigin(protocolAuthUrl('/'))) {
    const did = ensureProtocolDeviceId(client);
    if (did) headers['OAI-Device-ID'] = did;
    headers['X-Access-Flow-Invocation-ID'] = randomUUID();
    const docNavId = authDocumentNavigationId(client.lastDocumentHtml());
    if (docNavId) headers['X-OpenAI-Document-Navigation-ID'] = docNavId;
  }
  return headers;
}

export function protocolPostJson(
  client: OpenAIProtocolClient,
  rawUrl: string,
  referer: string,
  payload: unknown,
  headersOverride?: Record<string, string>,
  followRedirects?: boolean,
): OpenAIProtocolResponse {
  const headers = headersOverride ?? authXHRHeaders(client, rawUrl, referer, 'application/json', 'application/json');
  return client.request({
    kind: 'xhr',
    method: 'POST',
    url: rawUrl,
    headers,
    body: JSON.stringify(payload),
    ...(typeof followRedirects === 'boolean' ? { followRedirects } : {}),
  });
}

export function protocolNavigateAndRequireOk(
  client: OpenAIProtocolClient,
  nextUrl: string,
  action: string,
): void {
  const target = nextUrl.trim();
  if (!target) throw new Error(`${action.trim()}后未返回下一页`);
  if (client.currentUrl().trim().toLowerCase() === target.toLowerCase()) return;
  const resp = client.document(target);
  protocolRequireOK(resp, action);
}

// --- Callback Error & OAuth Parsing ---

function decodePayloadParamError(rawPayload: string): { code: string; detail: string } {
  const s = rawPayload.trim();
  if (!s) return { code: '', detail: '' };
  const candidates = [s];
  for (const cand of candidates) {
    try {
      let decodedBytes: Uint8Array;
      try {
        decodedBytes = base64ToBytes(cand);
      } catch {
        decodedBytes = base64UrlDecode(cand);
      }
      const obj = JSON.parse(bytesToUtf8(decodedBytes)) as Record<string, unknown>;
      const code = firstStr(obj.errorCode, obj.error_code, obj.code, obj.error);
      let detail = firstStr(obj.message, obj.detail, obj.description, obj.kind, obj.requestId);
      if (code && detail && !detail.includes(code)) detail = `${code}: ${detail}`;
      if (!detail) detail = code;
      return { code, detail };
    } catch {
      // try next
    }
  }
  return { code: '', detail: '' };
}

export function protocolCallbackErrorFromParsedUrl(parsed: URL): { errText: string; detail: string } {
  let errText = (parsed.searchParams.get('error') ?? '').trim();
  let detail = (parsed.searchParams.get('error_description') ?? '').trim();
  if (errText || detail) return { errText, detail };
  const payloadParam = parsed.searchParams.get('payload') ?? '';
  if (payloadParam) {
    const p = decodePayloadParamError(payloadParam);
    if (p.code || p.detail) return { errText: p.code, detail: p.detail };
  }
  const frag = parsed.hash.replace(/^#/, '').replace(/^\?/, '').trim();
  if (!frag) return { errText: '', detail: '' };
  const fp = new URLSearchParams(frag);
  errText = (fp.get('error') ?? '').trim();
  detail = (fp.get('error_description') ?? '').trim();
  return { errText, detail };
}

export function authErrorFromUrl(rawUrl: string, action: string): Error | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const path = parsed.pathname.replace(/\/+$/, '');
  if (path !== '/auth/error' && path !== '/error') return null;
  let { errText, detail } = protocolCallbackErrorFromParsedUrl(parsed);
  if (!errText && !detail) errText = (parsed.searchParams.get('error') ?? '').trim();
  if (!detail) detail = errText || parsed.toString();
  const label = action.trim() || 'auth';
  const msg = `${label}返回错误: ${detail}`;
  const ext = openAIErrorFromExternalCode(errText, msg);
  if (ext) return ext;
  const b = openAIErrorFromBoundaryText(detail, msg);
  if (b) return b;
  return new Error(msg);
}

export function protocolCallbackUrlFromUrl(rawUrl: string, expectedState: string): string {
  const s = rawUrl.trim();
  if (!s) return '';
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch (err) {
    throw new Error(`解析 OAuth 回调地址失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const host = parsed.hostname.trim().toLowerCase();
  if (host !== 'localhost' && host !== '::1' && !host.startsWith('127.') && host !== '[::1]') {
    return '';
  }
  const { errText, detail: rawDetail } = protocolCallbackErrorFromParsedUrl(parsed);
  if (errText) {
    const detail = rawDetail || errText;
    const msg = `OAuth 授权返回错误: ${detail}`;
    const ext = openAIErrorFromExternalCode(errText, msg);
    if (ext) throw ext;
    const b = openAIErrorFromBoundaryText(detail, msg);
    if (b) throw b;
    throw new Error(msg);
  }
  let code = (parsed.searchParams.get('code') ?? '').trim();
  let state = (parsed.searchParams.get('state') ?? '').trim();
  if (!code || !state) {
    const frag = parsed.hash.replace(/^#/, '').replace(/^\?/, '').trim();
    if (frag) {
      const fp = new URLSearchParams(frag);
      if (!code) code = (fp.get('code') ?? '').trim();
      if (!state) state = (fp.get('state') ?? '').trim();
    }
  }
  if (!code) return '';
  if (!state) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID, 'OAuth 回调地址缺少 state');
  }
  const expected = expectedState.trim();
  if (expected && state !== expected) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID, 'OAuth callback state mismatch');
  }
  return parsed.toString();
}

// --- Client Auth Session Cookie & Workspace Helpers ---

export function decodeClientAuthSessionCookie(rawValue: string): Record<string, unknown> | undefined {
  const s = rawValue.trim();
  if (!s) return undefined;
  const candidates = [s];
  try {
    const unesc = decodeURIComponent(s);
    if (unesc !== s) candidates.push(unesc);
  } catch {
    // ignore
  }
  for (const cand of candidates) {
    const cleaned = cand.replace(/^["']|["']$/g, '');
    const payloadPart = cleaned.split('.', 2)[0].trim();
    if (!payloadPart) continue;
    try {
      const decoded = base64UrlDecode(payloadPart);
      const parsed = JSON.parse(bytesToUtf8(decoded)) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // ignore
    }
  }
  return undefined;
}

export function workspaceOptionsFromClientAuthSession(
  session: Record<string, unknown> | undefined,
): WorkspaceOption[] {
  if (!session) return [];
  const workspaces = session.workspaces;
  if (!Array.isArray(workspaces)) return [];
  const out: WorkspaceOption[] = [];
  for (const item of workspaces) {
    const ws = asRec(item);
    if (!ws) continue;
    const id = firstStr(ws.id);
    if (!id) continue;
    out.push({
      id,
      text: firstStr(ws.name),
      kind: firstStr(ws.kind).toLowerCase(),
      attributes: {},
    });
  }
  return out;
}

export function storePersonalWorkspaceFromOptions(
  rt: OpenAIRuntimeSession,
  options: WorkspaceOption[],
): void {
  if (getPersonalWorkspaceId(rt)) return;
  for (const opt of options) {
    if (workspaceOptionIsPersonal(opt) && opt.id.trim()) {
      setPersonalWorkspaceId(rt, opt.id.trim());
      return;
    }
  }
}

export function storeOAuthWorkspaceFromAuthSessionPayload(
  rt: OpenAIRuntimeSession,
  payload: Record<string, unknown>,
): void {
  const clientAuth = asRec(payload['oai-client-auth-session']);
  if (!clientAuth) return;
  storePersonalWorkspaceFromOptions(rt, workspaceOptionsFromClientAuthSession(clientAuth));
}

export function storeOAuthWorkspaceFromClientAuthSessionCookie(
  rt: OpenAIRuntimeSession,
  rawCookie: string,
): void {
  const parsed = decodeClientAuthSessionCookie(rawCookie);
  if (parsed) {
    storePersonalWorkspaceFromOptions(rt, workspaceOptionsFromClientAuthSession(parsed));
  }
}

export function workspaceOptionIsPersonal(opt: WorkspaceOption): boolean {
  const kind = opt.kind.trim().toLowerCase();
  if (kind) return kind === 'personal';
  const text = opt.text.trim();
  const lower = text.toLowerCase();
  return (
    text.includes('个人帐户') ||
    text.includes('个人账户') ||
    text.includes('个人账号') ||
    text.includes('個人帳戶') ||
    text.includes('個人帳號') ||
    lower.includes('personal account')
  );
}

function workspaceOptionMatchesPersonal(rt: OpenAIRuntimeSession, opt: WorkspaceOption): boolean {
  if (opt.kind.trim()) return opt.kind.trim().toLowerCase() === 'personal';
  const pid = getPersonalWorkspaceId(rt);
  return workspaceOptionIsPersonal(opt) || Boolean(pid && opt.id.trim().toLowerCase() === pid.toLowerCase());
}

function workspaceSelectionFromOption(
  opt: WorkspaceOption,
  index: number,
  total: number,
  personal: boolean,
): WorkspaceSelection {
  let label = opt.text.trim() || opt.id.trim();
  if (total > 1) {
    label = label ? `${label} (${index + 1}/${total})` : `${index + 1}/${total}`;
  }
  return {
    id: opt.id.trim(),
    name: opt.text.trim(),
    label,
    total,
    personal,
  };
}

export function protocolWorkspaceOptions(htmlStr: string): WorkspaceOption[] {
  if (!htmlStr.trim()) return [];
  const doc = parseHtmlDocument(htmlStr);
  const options: WorkspaceOption[] = [];
  const seen = new Set<string>();

  const walk = (node: typeof doc, parent: typeof doc | null, ancestorLabelText: string) => {
    let labelText = ancestorLabelText;
    if (node.tag === 'label') {
      labelText = htmlText(node);
    }
    const nameAttr = (node.attrs.name ?? '').toLowerCase();
    if ((node.tag === 'input' || node.tag === 'button') && nameAttr === 'workspace_id') {
      const id = String(node.attrs.value ?? '').trim();
      const kind = firstStr(node.attrs.kind, node.attrs['data-kind'], node.attrs['data-workspace-kind']).toLowerCase();
      const text =
        node.tag === 'button'
          ? htmlText(node)
          : (labelText || (parent ? htmlText(parent) : '')).trim();
      const key = `${id}\0${text}`;
      if (!seen.has(key)) {
        seen.add(key);
        options.push({ id, text, kind, attributes: node.attrs });
      }
    }
    for (const child of node.children) {
      if (child.type === 'element') {
        walk(child, node, labelText);
      }
    }
  };

  walk(doc, null, '');
  return options;
}

export function selectLoginWorkspace(options: WorkspaceOption[]): {
  selection: WorkspaceSelection;
  mode: string;
} {
  if (options.length === 0) {
    throw new Error('登录工作区页面未找到工作区选项');
  }
  const personal = options.find((o) => workspaceOptionIsPersonal(o));
  if (personal) {
    return {
      selection: workspaceSelectionFromOption(personal, 0, 0, true),
      mode: '个人账号',
    };
  }
  return {
    selection: workspaceSelectionFromOption(options[0], 0, options.length, false),
    mode: '可用工作区',
  };
}

export function selectOAuthWorkspaceWithDirectId(
  rt: OpenAIRuntimeSession,
  options: WorkspaceOption[],
  allowDirectId: boolean,
): WorkspaceSelection {
  const mode = workspaceModeForTask(rt.task);
  const doneCount = rt.getStateInt('openai.oauth.workspace_done');
  switch (mode) {
    case 'direct_confirm': {
      if (options.length > 0) {
        const opt = options[0];
        return workspaceSelectionFromOption(opt, 0, 1, workspaceOptionMatchesPersonal(rt, opt));
      }
      if (allowDirectId) {
        const sel = getSelectedOAuthWorkspace(rt);
        if (sel?.id) {
          const personal = sel.personal || sel.id.toLowerCase() === getPersonalWorkspaceId(rt).toLowerCase();
          return { id: sel.id, name: sel.name, label: sel.name, total: 1, personal };
        }
      }
      return { id: '', name: '', label: '', total: 0, personal: false };
    }
    case 'personal': {
      if (options.length > 0) {
        const opt =
          options.find((o) => workspaceOptionIsPersonal(o)) ??
          options.find((o) => workspaceOptionMatchesPersonal(rt, o));
        if (opt) {
          return workspaceSelectionFromOption(opt, 0, 1, true);
        }
      }
      if (allowDirectId) {
        const pid = getPersonalWorkspaceId(rt);
        if (pid) return { id: pid, name: '', label: pid, total: 1, personal: true };
      }
      throw new Error('未找到个人空间');
    }
    case 'all': {
      const total = options.length;
      if (total <= 0) {
        if (allowDirectId) {
          const sel = getSelectedOAuthWorkspace(rt);
          if (sel?.id) {
            const personal = sel.personal || sel.id.toLowerCase() === getPersonalWorkspaceId(rt).toLowerCase();
            return { id: sel.id, name: sel.name, label: sel.name, total: 1, personal };
          }
        }
        return { id: '', name: '', label: '', total: 1, personal: false };
      }
      const idx = doneCount >= 0 && doneCount < total ? doneCount : 0;
      const opt = options[idx];
      return workspaceSelectionFromOption(opt, idx, total, workspaceOptionMatchesPersonal(rt, opt));
    }
    case 'specified': {
      const target = String(rt.task.module?.authWorkspace ?? '').trim();
      const targetLower = target.toLowerCase();
      const matched = targetLower
        ? options.find(
            (o) =>
              o.id.trim().toLowerCase() === targetLower ||
              `${o.id} ${o.text}`.toLowerCase().includes(targetLower),
          )
        : options.find((o) => workspaceOptionIsPersonal(o));
      if (matched) {
        return workspaceSelectionFromOption(matched, 0, 0, workspaceOptionMatchesPersonal(rt, matched));
      }
      if (allowDirectId && target) {
        return {
          id: target,
          name: '',
          label: target,
          total: 0,
          personal: targetLower === getPersonalWorkspaceId(rt).toLowerCase(),
        };
      }
      const onError = workspaceOnErrorForTask(rt.task);
      if (onError === 'direct_confirm') {
        return { id: '', name: '', label: '', total: 0, personal: false };
      }
      if (!target) throw new Error('未找到个人工作区');
      throw new Error(`未找到工作区: ${target}`);
    }
    default:
      throw new Error(`unsupported workspace mode: ${mode}`);
  }
}

export function protocolSelectWorkspace(
  client: OpenAIProtocolClient,
  referer: string,
  workspaceId: string,
): string {
  const resp = protocolPostJson(
    client,
    protocolAuthUrl('/api/accounts/workspace/select'),
    referer,
    { workspace_id: workspaceId.trim() },
    undefined,
    false,
  );
  const loc = resp.header('Location').trim();
  if (loc) return resolveUrl(resp.finalUrl, loc);
  protocolRequireOK(resp, '选择 OAuth 工作区');
  return continueUrlFromPayload(resp.jsonObject());
}

// --- ChatGPT Session & Workspace Exchange ---

export function protocolChatGPTSessionHeaders(
  client: OpenAIProtocolClient,
  targetUrl: string,
  referer = protocolChatGPTUrl('/'),
): Record<string, string> {
  const ref = referer.trim() || protocolChatGPTUrl('/');
  const headers = client.xhrHeaders(targetUrl, ref, '', '*/*');
  headers['X-OpenAI-Target-Path'] = '/api/auth/session';
  headers['X-OpenAI-Target-Route'] = '/api/auth/session';
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
  return headers;
}

export function protocolSetChatGPTAccountCookie(client: OpenAIProtocolClient, workspaceId: string): void {
  const ws = workspaceId.trim();
  if (!ws) return;
  client.setCookies(protocolChatGPTUrl('/'), [
    {
      name: '_account',
      value: ws,
      path: '/',
    },
  ]);
}

export function fetchChatGPTSessionProtocol(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  referer = protocolChatGPTUrl('/'),
): Record<string, unknown> {
  const sessionUrl = protocolChatGPTUrl('/api/auth/session');
  let resp: OpenAIProtocolResponse;
  try {
    resp = client.xhr('GET', sessionUrl, protocolChatGPTSessionHeaders(client, sessionUrl, referer));
  } catch (err) {
    throw new Error(`获取 ChatGPT session 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  protocolRequireOK(resp, '获取 ChatGPT session');
  const payload = resp.jsonObject();
  setChatGPTSession(rt, payload);
  const pid = sessionPersonalWorkspaceId(payload);
  if (pid) setPersonalWorkspaceId(rt, pid);
  return payload;
}

export function validateExchangeWorkspaceSession(
  session: Record<string, unknown>,
  workspaceId: string,
  action: string,
): void {
  const at = sessionAccessToken(session);
  if (!at) {
    throw openAIRegistrationStatusError('missing_ac', `${action}响应缺少 accessToken`);
  }
  const expected = workspaceId.trim();
  if (!expected) return;
  const actual = accessTokenChatGPTAccountId(at);
  if (!actual) throw new Error(`${action}响应缺少 ChatGPT account id`);
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`${action}返回工作区不匹配: ${actual}`);
  }
}

export function protocolExchangeWorkspaceSession(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  workspaceId: string,
  reason = 'setCurrentAccount',
  referer = protocolChatGPTUrl('/'),
  action = '切换 ChatGPT 工作区',
): Record<string, unknown> {
  const ws = workspaceId.trim();
  const r = reason.trim() || 'setCurrentAccount';
  const targetUrl = `${protocolChatGPTUrl('/api/auth/session')}?exchange_workspace_token=true&workspace_id=${encodeURIComponent(ws)}&reason=${encodeURIComponent(r)}`;
  const headers = protocolChatGPTSessionHeaders(client, targetUrl, referer);
  let resp: OpenAIProtocolResponse;
  try {
    resp = client.xhr('GET', targetUrl, headers);
  } catch (err) {
    throw new Error(`${action}失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  protocolRequireOK(resp, action);
  const session = resp.jsonObject();
  validateExchangeWorkspaceSession(session, ws, action);
  protocolSetChatGPTAccountCookie(client, ws);
  setChatGPTSession(rt, session);
  const pid = sessionPersonalWorkspaceId(session);
  if (pid) setPersonalWorkspaceId(rt, pid);
  setChatGPTLoggedIn(rt, true);
  return session;
}

export function refreshWorkspaceIdForSession(
  client: OpenAIProtocolClient,
  session?: Record<string, unknown>,
): string {
  const pid = sessionPersonalWorkspaceId(session);
  if (pid) return pid;
  return client.cookieValue(protocolChatGPTUrl('/'), '_account').trim();
}

export function refreshAndFetchChatGPTSession(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  workspaceId: string,
): Record<string, unknown> {
  const refreshUrl = protocolChatGPTUrl('/?refresh_account=true');
  const resp = client.document(refreshUrl, client.navigationHeaders(refreshUrl, protocolChatGPTUrl('/')));
  protocolRequireOK(resp, '刷新 ChatGPT 工作区');
  protocolSetChatGPTAccountCookie(client, workspaceId);
  return fetchChatGPTSessionProtocol(rt, client);
}

export function chatGPTBackendSessionProtocol(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
): { session: Record<string, unknown>; accessToken: string; accountId: string } {
  let session = getChatGPTSession(rt);
  if (!session || Object.keys(session).length === 0) {
    session = fetchChatGPTSessionProtocol(rt, client);
  }
  let at = sessionAccessToken(session);
  if (!at) {
    rt.appendLog('info', 'ChatGPT session 缺少AC，刷新后重试。');
    session = refreshAndFetchChatGPTSession(rt, client, refreshWorkspaceIdForSession(client, session));
    at = sessionAccessToken(session);
    if (!at) {
      throw openAIRegistrationStatusError('missing_ac', 'ChatGPT session 响应缺少 accessToken');
    }
  }
  let accountId = sessionChatGPTAccountId(session, at);
  if (!accountId) {
    accountId = client.cookieValue(protocolChatGPTUrl('/'), '_account').trim();
  }
  return { session, accessToken: at, accountId };
}

function chatGPTAccountHeaders(
  client: OpenAIProtocolClient,
  targetUrl: string,
  referer: string,
  accessToken: string,
  accountId: string,
): Record<string, string> {
  const headers = client.xhrHeaders(targetUrl, referer, '', '*/*');
  headers.Authorization = `Bearer ${accessToken.trim()}`;
  if (accountId.trim()) headers['ChatGPT-Account-ID'] = accountId.trim();
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
  return headers;
}

export function protocolGetOptimizedAccounts(
  client: OpenAIProtocolClient,
  accessToken: string,
  accountId: string,
): OpenAIProtocolResponse {
  const targetPath = '/backend-api/accounts/optimized/check';
  const targetUrl = protocolChatGPTUrl(targetPath);
  const headers = chatGPTAccountHeaders(client, targetUrl, protocolChatGPTUrl('/'), accessToken, accountId);
  headers['X-OpenAI-Target-Path'] = targetPath;
  headers['X-OpenAI-Target-Route'] = targetPath;
  return client.xhr('GET', targetUrl, headers);
}

export function protocolGetAccountsCheck(
  client: OpenAIProtocolClient,
  accessToken: string,
  accountId: string,
): OpenAIProtocolResponse {
  const targetUrl = `${protocolChatGPTUrl(PROTOCOL_ACCOUNTS_CHECK_PATH)}?timezone_offset_min=${PROTOCOL_ACCOUNTS_CHECK_TIMEZONE_OFFSET_MIN}`;
  const headers = chatGPTAccountHeaders(client, targetUrl, protocolChatGPTUrl('/'), accessToken, accountId);
  headers['X-OpenAI-Target-Path'] = PROTOCOL_ACCOUNTS_CHECK_PATH;
  headers['X-OpenAI-Target-Route'] = PROTOCOL_ACCOUNTS_CHECK_ROUTE;
  return client.xhr('GET', targetUrl, headers);
}

export function personalAccountIdFromAccountsPayload(payload: Record<string, unknown>): string {
  const accounts = asRec(payload.accounts);
  if (!accounts) return '';
  const ordered: string[] = [];
  if (Array.isArray(payload.account_ordering)) {
    for (const k of payload.account_ordering) {
      if (typeof k === 'string' && k.trim()) ordered.push(k.trim());
    }
  }
  for (const k of Object.keys(accounts).sort()) ordered.push(k);
  const seen = new Set<string>();
  for (const key of ordered) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const entry = asRec(accounts[key]);
    if (!entry) continue;
    const acc = asRec(entry.account) ?? entry;
    if (firstStr(acc.structure).toLowerCase() !== 'personal') continue;
    const id = firstStr(acc.account_id, acc.accountId, acc.id, entry.account_id, entry.accountId, entry.id);
    if (id) return id;
  }
  return '';
}

function responseIsDeactivatedWorkspace402(resp: OpenAIProtocolResponse): boolean {
  if (resp.statusCode !== 402) return false;
  try {
    const payload = resp.jsonObject();
    const detail = asRec(payload.detail);
    if (firstStr(detail?.code) === 'deactivated_workspace') return true;
  } catch {
    // ignore
  }
  return resp.text().toLowerCase().includes('deactivated_workspace');
}

export function protocolCheckOptimizedAccounts(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
): void {
  const { accessToken, accountId } = chatGPTBackendSessionProtocol(rt, client);
  const resp = protocolGetOptimizedAccounts(client, accessToken, accountId);
  if (resp.statusCode !== 402) {
    protocolRequireOK(resp, '检查 ChatGPT 账号状态');
    rt.appendLog('info', '账号状态正常。');
    return;
  }
  if (!responseIsDeactivatedWorkspace402(resp)) {
    protocolRequireOK(resp, '检查 ChatGPT 账号状态');
    return;
  }

  rt.appendLog('info', '检查到停用工作区，尝试选择个人空间。');
  const deactUrl = protocolChatGPTUrl('/workspace/deactivated');
  const deactResp = client.document(
    deactUrl,
    client.navigationHeaders(deactUrl, client.currentUrl() || protocolChatGPTUrl('/')),
  );
  protocolRequireOK(deactResp, '打开停用工作区页面');

  // Try existing personal account from /accounts/check
  try {
    const checkResp = protocolGetAccountsCheck(client, accessToken, accountId);
    protocolRequireOK(checkResp, '获取 ChatGPT 账号列表');
    const personalId = personalAccountIdFromAccountsPayload(checkResp.jsonObject());
    if (personalId) {
      const ref = client.currentUrl() || deactUrl;
      protocolExchangeWorkspaceSession(rt, client, personalId, 'setCurrentAccount', ref, '选择个人账号 session');
      setPersonalWorkspaceId(rt, personalId);
      rt.appendLog('info', '个人空间选择成功。');
      return;
    }
  } catch {
    // fall through to creating personal workspace
  }

  rt.appendLog('info', '未能选择个人空间，尝试确认个人空间。');
  const personalUrl = protocolChatGPTUrl('/backend-api/accounts/personal');
  const headers = chatGPTAccountHeaders(
    client,
    personalUrl,
    client.currentUrl() || protocolChatGPTUrl('/'),
    accessToken,
    accountId,
  );
  headers['X-OpenAI-Target-Path'] = '/backend-api/accounts/personal';
  headers['X-OpenAI-Target-Route'] = '/backend-api/accounts/personal';
  const personalResp = client.xhr('POST', personalUrl, headers, '');
  protocolRequireOK(personalResp, '请求个人账号');
  const personalPayload = personalResp.jsonObject();
  const personalAccountId = firstStr(personalPayload.id, personalPayload.account_id, personalPayload.accountId);
  if (!personalAccountId) throw new Error('个人账号响应缺少 account id');
  rt.appendLog('info', '个人空间已确认，正在切换空间。');
  protocolExchangeWorkspaceSession(
    rt,
    client,
    personalAccountId,
    'DeactivatedWorkspaceModal.createPersonal',
    client.currentUrl() || deactUrl,
    '切换个人账号 session',
  );
  setPersonalWorkspaceId(rt, personalAccountId);
  rt.appendLog('info', '切换成功。');
}

// --- Email Verification ---

function appendVerificationCodeSubmitLog(rt: OpenAIRuntimeSession, code: string, err?: unknown): void {
  const displayCode = code.trim() || '-';
  if (!err || openAIRegistrationStatusFromError(err) === ACCOUNT_REGISTRATION_BANNED) {
    rt.appendLog('info', `提交验证码:${displayCode}，成功。`);
    return;
  }
  const errText = err instanceof Error ? err.message.trim() : String(err).trim();
  rt.appendLog('info', `提交验证码:${displayCode}，失败，${errText || '未知错误'}。`);
}

export function waitForEmailCode(
  rt: OpenAIRuntimeSession,
  account: Account,
  requestedAtMs: number,
  timeoutSeconds: number,
): string {
  const email = String(account.email ?? '').trim().toLowerCase();
  if (!email) throw new Error('账号邮箱必填');
  if (!String(account.pool ?? '').trim()) throw new Error('邮件验证码需要账号池');
  if (timeoutSeconds <= 0) throw new Error('email code timeout seconds must be positive');

  const deadlineMs = am.runtime.now().unixMs + timeoutSeconds * 1000;
  const tracker = new VerificationCodeTracker();
  let attempt = 0;

  while (true) {
    attempt += 1;
    let messages: MailMessage[];
    try {
      messages = mailListMessages({
        accountRef: { pool: account.pool, id: account.id },
        mailbox: 'INBOX',
        includeJunk: true,
        limit: 20,
        includeBody: false,
      }) as MailMessage[];
    } catch (err) {
      if (am.runtime.now().unixMs >= deadlineMs) {
        throw openAIRegistrationStatusError(
          ACCOUNT_REGISTRATION_NO_MAIL,
          '未获取到登录验证码',
        );
      }
      throw err;
    }

    const res = selectFreshVerificationCodeWithBody(
      {
        messages,
        requestedAtMillis: requestedAtMs,
        accountEmail: email,
        tracker,
      },
      (msg) =>
        mailGetMessage({
          accountRef: { pool: account.pool, id: account.id },
          messageId: msg.id,
          mailbox: msg.mailbox,
          includeBody: true,
        }) as { message: MailMessage; found: boolean },
    );
    if (res) {
      return res.code.trim();
    }
    if (am.runtime.now().unixMs >= deadlineMs) {
      throw openAIRegistrationStatusError(ACCOUNT_REGISTRATION_NO_MAIL, '未获取到登录验证码');
    }
    if (attempt === 1 || attempt % 5 === 0) {
      rt.appendProgressLog('email_code', 'info', `等待登录验证码(${attempt}/${timeoutSeconds})。`);
    }
    const sleepMs = Math.min(1000, Math.max(100, deadlineMs - am.runtime.now().unixMs));
    runtimeSleep(sleepMs);
  }
}

// --- Auth Form Submissions ---

export function protocolSubmitAuthorizeContinue(
  client: OpenAIProtocolClient,
  email: string,
  referer: string,
): { nextUrl: string; requestedAtMs: number } {
  const sentinel = fetchAuthSentinelTokensForPurpose(client, 'authorize_continue');
  const targetUrl = protocolAuthUrl('/api/accounts/authorize/continue');
  const headers = authXHRHeaders(client, targetUrl, referer, 'application/json', 'application/json');
  sentinel.applyHeaders(headers);
  const requestedAtMs = am.runtime.now().unixMs;
  const resp = protocolPostJson(
    client,
    targetUrl,
    referer,
    {
      username: { kind: 'email', value: email.trim() },
      screen_hint: 'login_or_signup',
    },
    headers,
  );
  const loc = resp.header('Location').trim();
  if (loc) {
    return { nextUrl: resolveUrl(resp.finalUrl, loc), requestedAtMs };
  }
  protocolRequireOK(resp, '提交授权邮箱');
  const payload = resp.jsonObject();
  const nextUrl = continueUrlFromPayload(payload) || authPageUrlFromPayload(payload);
  return { nextUrl, requestedAtMs };
}

export function protocolSubmitAccountChoice(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  currentUrl: string,
  targetEmail: string,
): { nextUrl: string; reused: boolean } {
  const resp = client.document(currentUrl);
  protocolRequireOK(resp, '打开账号选择页');
  const sessionId = protocolAccountChoiceSessionId(resp.text(), targetEmail);
  if (!sessionId) return { nextUrl: '', reused: false };
  const sentinel = fetchAuthSentinelTokensForPurpose(client, 'authorize_continue');
  const selectUrl = protocolAuthUrl('/api/accounts/session/select');
  const headers = authXHRHeaders(client, selectUrl, resp.finalUrl, 'application/json', 'application/json');
  sentinel.applyHeaders(headers);
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  const next = protocolPostJson(client, selectUrl, resp.finalUrl, { session_id: sessionId }, headers);
  protocolRequireOK(next, '选择登录账号');
  const payload = next.jsonObject();
  storeOAuthWorkspaceFromAuthSessionPayload(rt, payload);
  const nextUrl = authPageUrlFromPayload(payload);
  if (!nextUrl) throw new Error('选择登录账号后未返回下一页');
  return { nextUrl, reused: true };
}

function oauthCallbackNextPage(
  rt: OpenAIRuntimeSession,
  rawUrl: string,
  requestedAtMs: number,
): ProtocolNextPageResult | undefined {
  const expected = getOAuthState(rt).trim();
  if (!expected) return undefined;
  const cb = protocolCallbackUrlFromUrl(rawUrl, expected);
  if (!cb) return undefined;
  setOAuthCallbackUrlState(rt, cb);
  return {
    page: 'callback',
    callbackUrl: '',
    oauthCallbackUrl: cb,
    requestedAtMs,
  };
}

export function protocolSubmitCreatePassword(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  referer: string,
): ProtocolNextPageResult {
  const acc = runtimeAccount(rt);
  const email = String(acc.email ?? '').trim();
  if (!email) throw new Error('账号邮箱必填');
  const password = String(acc.password ?? '').trim() || '';
  rt.appendLog('info', '获取注册密码风控令牌。');
  const sentinel = fetchAuthSentinelTokensForPurpose(client, 'username_password_create');
  const targetUrl = protocolAuthUrl('/api/accounts/user/register');
  const headers = authXHRHeaders(client, targetUrl, referer, 'application/json', 'application/json');
  sentinel.applyHeaders(headers);
  const requestedAtMs = am.runtime.now().unixMs;
  rt.appendLog('info', '提交注册密码。');
  const resp = protocolPostJson(
    client,
    targetUrl,
    referer,
    { password, username: email },
    headers,
  );
  protocolRequireOK(resp, '提交注册密码');
  const nextUrl = authPageUrlFromPayload(resp.jsonObject());
  if (!nextUrl) throw new Error('提交注册密码后未返回下一页');
  const oauthNext = oauthCallbackNextPage(rt, nextUrl, requestedAtMs);
  if (oauthNext) return oauthNext;
  if (urlIsChatGPTSessionCallback(nextUrl)) {
    return { page: 'callback', callbackUrl: nextUrl, oauthCallbackUrl: '', requestedAtMs };
  }
  const nav = client.document(nextUrl);
  protocolRequireOK(nav, '打开注册密码后续页');
  return {
    page: authPageForUrl(client.currentUrl()),
    callbackUrl: '',
    oauthCallbackUrl: '',
    requestedAtMs,
  };
}

export function protocolSendPasswordlessOTP(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  referer: string,
): ProtocolNextPageResult {
  rt.appendLog('info', '发送邮箱验证码。');
  const requestedAtMs = am.runtime.now().unixMs;
  const resp = protocolPostJson(client, protocolAuthUrl('/api/accounts/passwordless/send-otp'), referer, {});
  protocolRequireOK(resp, '发送邮箱验证码');
  const payload = resp.jsonObject();
  const nextUrl = continueUrlFromPayload(payload) || protocolAuthUrl('/email-verification');
  const oauthNext = oauthCallbackNextPage(rt, nextUrl, requestedAtMs);
  if (oauthNext) return oauthNext;
  if (urlIsChatGPTSessionCallback(nextUrl)) {
    return { page: 'callback', callbackUrl: nextUrl, oauthCallbackUrl: '', requestedAtMs };
  }
  const nav = client.document(nextUrl);
  protocolRequireOK(nav, '打开邮箱验证码页');
  return {
    page: authPageForUrl(client.currentUrl()),
    callbackUrl: '',
    oauthCallbackUrl: '',
    requestedAtMs,
  };
}

export function protocolSubmitEmailVerificationCode(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  referer: string,
  sentinelPurpose = '',
): ProtocolNextPageResult {
  const acc = runtimeAccount(rt);
  rt.appendProgressLog('email_code', 'info', '获取登录验证码。');
  const accountCfg = (rt.task.account ?? {}) as Record<string, unknown>;
  const timeoutSec = Number(accountCfg.emailCodeTimeoutSeconds ?? 120) || 120;
  const code = waitForEmailCode(rt, acc, getEmailCodeRequestedAtMs(rt), timeoutSec);
  rt.appendProgressLog('email_code', 'info', `获取登录验证码成功:${code}。`);
  const validateUrl = protocolAuthUrl('/api/accounts/email-otp/validate');
  const headers = authXHRHeaders(client, validateUrl, referer, 'application/json', 'application/json');
  if (sentinelPurpose.trim()) {
    rt.appendLog('info', '获取邮箱验证码风控令牌。');
    const sentinel = fetchAuthSentinelTokensForPurpose(client, sentinelPurpose);
    sentinel.applyHeaders(headers);
  }
  let resp: OpenAIProtocolResponse;
  try {
    resp = protocolPostJson(client, validateUrl, referer, { code: code.trim() }, headers);
    protocolRequireOK(resp, '提交邮箱验证码请求');
  } catch (err) {
    appendVerificationCodeSubmitLog(rt, code, err);
    throw err;
  }
  appendVerificationCodeSubmitLog(rt, code);
  const payload = resp.jsonObject();
  storeOAuthWorkspaceFromAuthSessionPayload(rt, payload);
  const errCode = payloadErrorCode(payload);
  if (errCode) {
    const ext = openAIErrorFromExternalCode(errCode, payloadErrorMessage(payload));
    if (ext) throw ext;
  }
  const errMsg = payloadErrorMessage(payload);
  if (errMsg) {
    const b = openAIErrorFromBoundaryText(errMsg, errMsg);
    if (b) throw b;
  }
  const nextUrl = authPageUrlFromPayload(payload);
  if (!nextUrl) throw new Error('提交邮箱验证码后未返回下一页');
  const oauthNext = oauthCallbackNextPage(rt, nextUrl, 0);
  if (oauthNext) return oauthNext;
  if (urlIsChatGPTSessionCallback(nextUrl)) {
    return { page: 'callback', callbackUrl: nextUrl, oauthCallbackUrl: '', requestedAtMs: 0 };
  }
  const nav = client.document(nextUrl);
  protocolRequireOK(nav, '打开邮箱验证码后续页');
  return {
    page: authPageForUrl(client.currentUrl()),
    callbackUrl: '',
    oauthCallbackUrl: '',
    requestedAtMs: 0,
  };
}

export function protocolSubmitRegistrationProfilePayload(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  referer: string,
  name: string,
  birthdate: string,
): ProtocolNextPageResult {
  rt.appendLog('info', '获取注册风控令牌。');
  const sentinel = fetchAuthSentinelTokensForPurpose(client, 'register');
  rt.appendLog('info', '发送注册资料创建请求。');
  const createUrl = protocolAuthUrl('/api/accounts/create_account');
  const headers = authXHRHeaders(client, createUrl, referer, 'application/json', 'application/json');
  sentinel.applyHeaders(headers);
  const resp = protocolPostJson(
    client,
    createUrl,
    referer,
    { name: name.trim(), birthdate: birthdate.trim() },
    headers,
  );
  protocolRequireOK(resp, '提交注册资料请求');
  const payload = resp.jsonObject();
  const nextUrl = authPageUrlFromPayload(payload);
  if (!nextUrl) throw new Error('提交注册资料后未返回下一页');
  const oauthNext = oauthCallbackNextPage(rt, nextUrl, 0);
  if (oauthNext) return oauthNext;
  if (urlIsChatGPTSessionCallback(nextUrl)) {
    return { page: 'callback', callbackUrl: nextUrl, oauthCallbackUrl: '', requestedAtMs: 0 };
  }
  const nav = client.document(nextUrl);
  protocolRequireOK(nav, '打开注册资料后续页');
  return {
    page: authPageForUrl(client.currentUrl()),
    callbackUrl: '',
    oauthCallbackUrl: '',
    requestedAtMs: 0,
  };
}

// --- SSO Support ---

function normalizeInputName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function submitHtmlForm(
  client: OpenAIProtocolClient,
  baseUrl: string,
  form: ProtocolHTMLForm,
  action: string,
): OpenAIProtocolResponse {
  const actionUrl = form.action.trim() || baseUrl;
  const resolved = resolveUrl(baseUrl, actionUrl);
  const method = form.method.trim().toUpperCase() || 'POST';
  if (method === 'GET') {
    const u = new URL(resolved);
    for (const [k, vals] of Object.entries(form.values)) {
      u.searchParams.delete(k);
      for (const v of vals) u.searchParams.append(k, v);
    }
    const resp = client.document(u.toString());
    protocolRequireOK(resp, action);
    return resp;
  }
  const headers = client.browserHeaders(
    baseUrl,
    'application/x-www-form-urlencoded',
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  );
  const orig = protocolOrigin(baseUrl);
  if (orig) headers.Origin = orig;
  const params = new URLSearchParams();
  for (const [k, vals] of Object.entries(form.values)) {
    for (const v of vals) params.append(k, v);
  }
  const resp = client.request({
    kind: 'document',
    method,
    url: resolved,
    headers,
    body: params.toString(),
  });
  protocolRequireOK(resp, action);
  return resp;
}

function ssoConnectionFromClientAuth(data: Record<string, unknown> | undefined): { name: string; provider: number } | undefined {
  if (!data) return undefined;
  const sso = asRec(data.sso);
  if (!sso || !Array.isArray(sso.connections)) return undefined;
  for (const item of sso.connections) {
    const rec = asRec(item);
    if (!rec) continue;
    const name = firstStr(rec.connection_name);
    const provider = Number(rec.connection_provider ?? 0) || 0;
    if (name && provider !== 0) return { name, provider };
  }
  return undefined;
}

function ssoConnectionFromHtml(htmlTextStr: string): { name: string; provider: number } | undefined {
  for (const form of protocolHtmlForms(htmlTextStr)) {
    const raw = (form.values.get('ssoConnection') ?? '').trim();
    if (!raw) continue;
    try {
      const payload = JSON.parse(raw) as Record<string, unknown>;
      const name = firstStr(payload.connection_name);
      const provider = Number(payload.connection_provider ?? 0) || 0;
      if (name && provider !== 0) return { name, provider };
    } catch {
      // ignore
    }
  }
  return undefined;
}

function ssoConnectionFromSession(client: OpenAIProtocolClient, referer: string): { name: string; provider: number } {
  for (const rawCookie of [
    client.cookieValue(protocolAuthUrl('/'), 'oai-client-auth-session'),
    client.cookieValue(PROTOCOL_OPENAI_URL, 'oai-client-auth-session'),
  ]) {
    const conn = ssoConnectionFromClientAuth(decodeClientAuthSessionCookie(rawCookie));
    if (conn) return conn;
  }
  const dumpUrl = protocolAuthUrl('/api/accounts/client_auth_session_dump');
  const resp = client.xhr('GET', dumpUrl, authXHRHeaders(client, dumpUrl, referer, '', 'application/json'));
  protocolRequireOK(resp, '读取 SSO 连接');
  const payload = resp.jsonObject();
  const c1 = ssoConnectionFromClientAuth(asRec(payload.client_auth_session));
  if (c1) return c1;
  const c2 = ssoConnectionFromClientAuth(payload);
  if (c2) return c2;
  throw new Error('未识别到 SSO 连接');
}

function ssoNextUrlFromPayload(payload: Record<string, unknown>): string {
  const v = continueUrlFromPayload(payload);
  if (v) return v;
  const page = asRec(payload.page);
  if (page) {
    const pp = asRec(page.payload);
    if (pp) {
      const pv = continueUrlFromPayload(pp);
      if (pv) return pv;
    }
    if (firstStr(page.type) === 'sso') return protocolAuthUrl('/sso');
  }
  return '';
}

function externalSSOCompleteUrl(rawUrl: string): boolean {
  try {
    if (protocolCallbackUrlFromUrl(rawUrl, '')) return true;
  } catch {
    // ignore
  }
  const page = authPageForUrl(rawUrl);
  return page === 'add_phone' || page === 'phone_verification' || page === 'consent' || page === 'workspace';
}

function setSSOEmailFields(form: ProtocolHTMLForm, email: string, htmlStr: string): void {
  const visible: string[] = [];
  for (const input of form.inputs) {
    const name = input.name.trim();
    if (!name || !form.values.has(name)) continue;
    const t = input.type.toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio'].includes(t)) continue;
    visible.push(name);
  }
  let field = '';
  for (const marker of ['prefix', 'emailprefix', 'username', 'email', 'user', 'login', 'identifier']) {
    const hit = visible.find((n) => normalizeInputName(n).includes(marker));
    if (hit) {
      field = hit;
      break;
    }
  }
  if (!field && visible.length > 0) field = visible[0];
  if (!field) {
    for (const k of ['prefix', 'email_prefix', 'emailPrefix', 'username', 'email', 'user']) {
      if (form.values.has(k)) {
        field = k;
        break;
      }
    }
  }
  if (!field) {
    field = htmlStr.toLowerCase().includes('email prefix') ? 'prefix' : 'email';
  }
  if (field !== 'email' && form.values.has('email')) {
    form.values.set('email', email.trim());
  }
  form.values.set(field, email.trim());
}

function setSSOAuthCodeFields(form: ProtocolHTMLForm, authCode: string): boolean {
  const code = authCode.trim();
  if (!code) return false;
  for (const input of form.inputs) {
    const name = input.name.trim();
    if (!name) continue;
    const t = input.type.toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio', 'password'].includes(t)) continue;
    const norm = normalizeInputName(`${name} ${input.id}`);
    if (
      norm === 'cdk' ||
      norm.includes('cdk') ||
      norm.includes('authcode') ||
      norm.includes('authorizationcode') ||
      norm.includes('onetimecode') ||
      norm.includes('otp')
    ) {
      form.values.set(name, code);
      return true;
    }
  }
  for (const k of ['cdk', 'auth_code', 'authCode', 'authorization_code', 'authorizationCode', 'otp', 'code']) {
    if (form.values.has(k)) {
      form.values.set(k, code);
      return true;
    }
  }
  return false;
}

function setSSOPasswordFields(form: ProtocolHTMLForm, password: string): void {
  if (!password.trim()) return;
  let set = false;
  for (const input of form.inputs) {
    const name = input.name.trim();
    if (!name) continue;
    const norm = normalizeInputName(`${name} ${input.id}`);
    if (input.type === 'password' || norm.includes('password') || norm.includes('passwd') || norm.includes('pwd')) {
      form.values.set(name, password);
      set = true;
    }
  }
  if (!set && form.values.has('password')) {
    form.values.set('password', password);
  }
}

export function protocolCompleteExternalSSO(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  email: string,
  login: { method: string; secret: string },
  continueUrl: string,
): string {
  const resp = client.document(continueUrl);
  if (resp.statusCode >= 400) {
    throw new Error(`打开外部 SSO 页面失败: HTTP ${resp.statusCode} ${resp.preview(300)}`);
  }
  if (externalSSOCompleteUrl(resp.finalUrl)) return resp.finalUrl;
  const form = firstProtocolHtmlForm(resp.text());
  if (!form) throw new Error(`外部 SSO 页面未识别到表单: ${resp.finalUrl}`);
  setSSOEmailFields(form, email, resp.text());
  if (login.method === OPENAI_SSO_LOGIN_AUTH_CODE) {
    if (!setSSOAuthCodeFields(form, login.secret)) {
      throw new Error('SSO 授权码字段未识别');
    }
    rt.appendLog('info', '使用授权码提交 SSO 表单。');
  } else {
    setSSOPasswordFields(form, login.secret);
  }
  rt.appendLog('info', '提交 SSO 表单。');
  const submitted = submitHtmlForm(client, resp.finalUrl, form, '提交 SSO 表单');
  if (submitted.statusCode >= 400) {
    throw new Error(`SSO 表单提交失败: HTTP ${submitted.statusCode} ${submitted.preview(300)}`);
  }
  if (externalSSOCompleteUrl(submitted.finalUrl)) return submitted.finalUrl;
  const nextForm = firstProtocolHtmlForm(submitted.text());
  if (!nextForm) return submitted.finalUrl;
  const interstitial = (nextForm.values.get('interstitial_token') ?? '').trim();
  const csrf = (nextForm.values.get('csrf_token') ?? '').trim();
  if (!interstitial || !csrf) return submitted.finalUrl;
  nextForm.values = new URLSearchParams({
    interstitial_token: interstitial,
    csrf_token: csrf,
    action: (nextForm.values.get('action') ?? '').trim() || 'confirm',
  });
  const confirmed = submitHtmlForm(client, submitted.finalUrl, nextForm, '确认 SSO 跳转');
  if (confirmed.statusCode >= 400) {
    throw new Error(`确认 SSO 跳转失败: HTTP ${confirmed.statusCode} ${confirmed.preview(300)}`);
  }
  return confirmed.finalUrl;
}

export function protocolCompleteOpenAISSO(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  email: string,
  login: { method: string; secret: string },
  ssoUrl: string,
): string {
  const urlStr = ssoUrl.trim() || protocolAuthUrl('/sso');
  const resp = client.document(urlStr);
  protocolRequireOK(resp, '打开 SSO 页面');
  const conn = ssoConnectionFromHtml(resp.text()) ?? ssoConnectionFromSession(client, resp.finalUrl);
  rt.appendLog('info', `选择 SSO 连接:${conn.name}/${conn.provider}。`);
  const sentinel = fetchAuthSentinelTokensForPurpose(client, 'authorize_continue');
  const targetUrl = protocolAuthUrl('/api/accounts/authorize/continue');
  const headers = authXHRHeaders(client, targetUrl, resp.finalUrl, 'application/json', 'application/json');
  sentinel.applyHeaders(headers);
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  const next = protocolPostJson(
    client,
    targetUrl,
    resp.finalUrl,
    { connection: conn.name, connection_provider: conn.provider },
    headers,
  );
  protocolRequireOK(next, '提交 SSO 连接');
  const nextUrl = ssoNextUrlFromPayload(next.jsonObject());
  if (!nextUrl) throw new Error('SSO 连接未返回继续地址');
  return protocolCompleteExternalSSO(rt, client, email, login, nextUrl);
}

export function protocolCompleteSSO(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  currentUrl: string,
): void {
  const acc = runtimeAccount(rt);
  const email = String(acc.email ?? '').trim().toLowerCase();
  if (!email) throw new Error('SSO 账号邮箱必填');
  const login = ssoLoginForTask(rt.task, acc);
  const nextUrl = urlIsExternalSSO(currentUrl)
    ? protocolCompleteExternalSSO(rt, client, email, login, currentUrl)
    : protocolCompleteOpenAISSO(rt, client, email, login, currentUrl);
  if (!nextUrl.trim()) throw new Error('SSO 登录后未返回下一页');
  protocolNavigateAndRequireOk(client, nextUrl, '打开 SSO 后续页');
}

// --- ChatGPT Web Context & SignIn ---

export function protocolPrepareChatGPTWebContext(client: OpenAIProtocolClient): void {
  const landingUrl = protocolChatGPTUrl('/');
  ensureProtocolDeviceId(client);
  const resp = client.document(landingUrl, client.navigationHeaders(landingUrl, ''));
  protocolRequireOK(resp, '打开 ChatGPT 首页');
}

export function protocolChatGPTCsrfWithReferer(
  client: OpenAIProtocolClient,
  referer: string,
): string {
  const csrfUrl = protocolChatGPTUrl('/api/auth/csrf');
  const headers = client.xhrHeaders(csrfUrl, referer, '', 'application/json');
  headers['Cache-Control'] = 'no-cache';
  headers.Pragma = 'no-cache';
  const resp = client.xhr('GET', csrfUrl, headers);
  protocolRequireOK(resp, '获取 ChatGPT CSRF');
  const payload = resp.jsonObject();
  const csrf = firstStr(payload.csrfToken);
  if (!csrf) throw new Error('ChatGPT CSRF 响应缺少 csrfToken');
  return csrf;
}

export function protocolStartChatGPTSignIn(client: OpenAIProtocolClient, email: string): string {
  protocolPrepareChatGPTWebContext(client);
  const csrf = protocolChatGPTCsrfWithReferer(client, protocolChatGPTUrl('/'));
  const did = ensureProtocolDeviceId(client);
  if (!did) throw new Error('OpenAI device identity is not initialized');
  const params = new URLSearchParams({
    login_hint: email.trim(),
    'ext-oai-did': did,
    prompt: 'login',
    auth_session_logging_id: randomUUID(),
    'ext-passkey-client-capabilities': '1111',
    screen_hint: 'login_or_signup',
  });
  const body = new URLSearchParams({
    callbackUrl: protocolChatGPTUrl('/'),
    csrfToken: csrf,
    json: 'true',
  });
  const signInUrl = `${protocolChatGPTUrl('/api/auth/signin/openai')}?${params.toString()}`;
  const resp = client.request({
    kind: 'xhr',
    method: 'POST',
    url: signInUrl,
    headers: client.xhrHeaders(signInUrl, protocolChatGPTUrl('/'), 'application/x-www-form-urlencoded', '*/*'),
    body: body.toString(),
    followRedirects: false,
  });
  const loc = resp.header('Location').trim();
  if (loc) return resolveUrl(resp.finalUrl, loc);
  protocolRequireOK(resp, '开始登录');
  const payload = resp.jsonObject();
  const authUrl = firstStr(payload.url, payload.redirect_url, payload.redirectUrl, payload.callbackUrl);
  if (!authUrl) throw new Error('登录未返回授权地址');
  return resolveUrl(resp.finalUrl, authUrl);
}

// --- Registration Callback & Restored Session ---

export function protocolChatGPTSessionAuthenticated(client: OpenAIProtocolClient): boolean {
  const sessionUrl = protocolChatGPTUrl('/api/auth/session');
  const resp = client.xhr('GET', sessionUrl, client.xhrHeaders(sessionUrl, protocolChatGPTUrl('/'), '', 'application/json'));
  protocolRequireOK(resp, '获取 ChatGPT session');
  const payload = resp.jsonObject();
  if (!payload || Object.keys(payload).length === 0) return false;
  if (firstStr(payload.accessToken, payload.session_token, payload.sessionToken)) return true;
  for (const k of ['user', 'account', 'profile']) {
    const v = payload[k];
    if (Array.isArray(v) && v.length > 0) return true;
    if (v && typeof v === 'object' && Object.keys(v as object).length > 0) return true;
  }
  return firstStr(payload.expires) !== '' && Object.keys(payload).length > 1;
}

export function protocolOpenChatGPTAuthCallbackDocument(
  client: OpenAIProtocolClient,
  callbackUrl: string,
  action: string,
): OpenAIProtocolResponse {
  const urlStr = callbackUrl.trim();
  if (!urlStr) throw new Error(`${action.trim()}地址为空`);
  const resp = client.document(urlStr, client.navigationHeaders(urlStr, protocolChatGPTUrl('/')));
  try {
    protocolRequireOK(resp, action);
    const urlErr = authErrorFromUrl(client.currentUrl(), action);
    if (urlErr) throw urlErr;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${msg}${formatTraceSuffix(resp.trace)}`);
  }
  return resp;
}

export function protocolOpenChatGPTAuthCallback(
  client: OpenAIProtocolClient,
  callbackUrl: string,
  action: string,
): void {
  const resp = protocolOpenChatGPTAuthCallbackDocument(client, callbackUrl, action);
  const authed = protocolChatGPTSessionAuthenticated(client);
  if (!authed) {
    throw new Error(`${action.trim()}后未获得 ChatGPT session${formatTraceSuffix(resp.trace)}`);
  }
}

export function completeRegistrationCallback(
  rt: OpenAIRuntimeSession,
): void {
  const client = rt.getProtocolClient('default');
  let callbackUrl = getRegistrationCallbackUrl(rt);
  if (!callbackUrl && client) {
    const cur = client.currentUrl().trim();
    const page = authPageForUrl(cur);
    if (page === 'callback') callbackUrl = cur;
    else if (page === 'callback_error') {
      const urlErr = authErrorFromUrl(cur, '注册回调');
      if (urlErr) throw urlErr;
    }
  }
  if (!callbackUrl) return;
  if (!client) throw new Error('注册回调需要协议客户端');
  protocolOpenChatGPTAuthCallbackDocument(client, callbackUrl, '注册回调');
  clearRegistrationCallbackUrl(rt);
}

// --- Registration & Login Nodes (V1) ---

function openRegistrationFromRestoredSession(rt: OpenAIRuntimeSession): ActionResult | undefined {
  if (!getWebSessionRestored(rt)) return undefined;
  const client = rt.requireProtocolClient();
  try {
    const session = fetchChatGPTSessionProtocol(rt, client);
    const at = sessionAccessToken(session);
    if (!at) throw new Error('ChatGPT session 响应缺少 accessToken');
    const accountId = sessionChatGPTAccountId(session, at) || client.cookieValue(protocolChatGPTUrl('/'), '_account');
    const resp = protocolGetOptimizedAccounts(client, at, accountId);
    protocolRequireOK(resp, '检查 ChatGPT 账号状态');
    setChatGPTLoggedIn(rt, true);
    rt.appendLog('info', '账号已登录。');
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  } catch {
    clearChatGPTSession(rt);
    rt.appendLog('info', '账号 Cookies 已恢复，但登录态已失效。');
    return undefined;
  }
}

export function executeProtocolOpenRegistration(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    rt.appendLog('info', 'SSO 登录无需注册，跳过注册阶段。');
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  const restored = openRegistrationFromRestoredSession(rt);
  if (restored) return outcomeFromAction(rt, restored);
  try {
    const client = rt.requireProtocolClient();
    rt.appendLog('info', '打开注册页。');
    setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);
    const resp = client.document(protocolAuthUrl('/create-account'));
    protocolRequireOK(resp, '打开注册页');
    return outcomeFromAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAction(rt, actionError(err));
  }
}

export function executeProtocolSubmitRegistrationEmail(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  try {
    const client = rt.requireProtocolClient();
    const email = runtimeAccountEmail(rt);
    if (!client.currentUrl().trim()) {
      throw new Error('protocol client current URL is empty, open registration page first');
    }
    rt.appendLog('info', `提交注册邮箱:${email}。`);
    const authUrl = protocolStartChatGPTSignIn(client, email);
    let requestedAtMs = am.runtime.now().unixMs;
    const resp = client.document(authUrl);
    protocolRequireOK(resp, '提交注册邮箱');
    const cur = client.currentUrl().trim();
    const page = authPageForUrl(cur);
    if (page === 'callback') {
      setRegistrationCallbackUrl(rt, cur);
      setEmailCodeRequestedAtMs(rt, requestedAtMs);
      return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
    }
    if (page === 'callback_error') {
      throw authErrorFromUrl(cur, '注册回调') ?? new Error(`注册回调返回错误: ${cur}`);
    }
    if (page === 'registered' || page === 'consent' || page === 'workspace') {
      setEmailCodeRequestedAtMs(rt, requestedAtMs);
      return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
    }
    if (page === 'email_input') {
      const submitted = protocolSubmitAuthorizeContinue(client, email, cur);
      if (!submitted.nextUrl) throw new Error('提交注册邮箱后未返回下一页');
      if (submitted.requestedAtMs > 0) requestedAtMs = submitted.requestedAtMs;
      if (urlIsChatGPTSessionCallback(submitted.nextUrl)) {
        setRegistrationCallbackUrl(rt, submitted.nextUrl);
        setEmailCodeRequestedAtMs(rt, requestedAtMs);
        return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      protocolNavigateAndRequireOk(client, submitted.nextUrl, '打开注册邮箱后续页');
    }
    setEmailCodeRequestedAtMs(rt, requestedAtMs);
    return outcomeFromRegistrationAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

function fillLoginInformationCore(
  rt: OpenAIRuntimeSession,
  sentinelPurpose: string,
): ActionResult {
  const client = rt.requireProtocolClient();
  for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty');
    const page = authPageForUrl(cur);
    switch (page) {
      case 'choose_account': {
        const email = runtimeAccountEmail(rt);
        const choice = protocolSubmitAccountChoice(rt, client, cur, email);
        if (!choice.reused) throw new Error(`账号选择页未命中注册账号: ${email}`);
        rt.appendLog('info', '账号选择页复用注册账号。');
        protocolNavigateAndRequireOk(client, choice.nextUrl, '打开账号选择后续页');
        break;
      }
      case 'create_password': {
        const next = protocolSubmitCreatePassword(rt, client, cur);
        if (next.requestedAtMs > 0) setEmailCodeRequestedAtMs(rt, next.requestedAtMs);
        if (next.callbackUrl) {
          setRegistrationCallbackUrl(rt, next.callbackUrl);
          return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
        }
        break;
      }
      case 'passwordless': {
        const next = protocolSendPasswordlessOTP(rt, client, cur);
        if (next.requestedAtMs > 0) setEmailCodeRequestedAtMs(rt, next.requestedAtMs);
        if (next.callbackUrl) {
          setRegistrationCallbackUrl(rt, next.callbackUrl);
          return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
        }
        break;
      }
      case 'email_verification': {
        const next = protocolSubmitEmailVerificationCode(rt, client, cur, sentinelPurpose);
        if (next.callbackUrl) {
          setRegistrationCallbackUrl(rt, next.callbackUrl);
          return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
        }
        break;
      }
      case 'profile':
        return actionComplete();
      case 'add_phone':
      case 'phone_verification':
      case 'registered':
      case 'consent':
      case 'workspace':
        return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
      case 'callback':
        setRegistrationCallbackUrl(rt, cur);
        return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
      case 'callback_error':
        throw authErrorFromUrl(cur, '登录回调') ?? new Error(`登录回调返回错误: ${cur}`);
      default:
        throw new Error(`未支持的授权页面: ${cur}`);
    }
  }
  throw new Error('登录信息节点超过最大处理步数');
}

export function executeProtocolFillLoginInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    return outcomeFromRegistrationLoginAction(rt, fillLoginInformationCore(rt, ''));
  } catch (err) {
    return outcomeFromRegistrationLoginAction(rt, actionError(err));
  }
}

export function executeProtocolFillRegistrationInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty');
    const page = authPageForUrl(cur);
    if (page === 'profile') {
      const acc = runtimeAccount(rt);
      const next = protocolSubmitRegistrationProfilePayload(
        rt,
        client,
        cur,
        protocolDisplayName(),
        PROTOCOL_DEFAULT_BIRTHDATE,
      );
      if (next.callbackUrl) {
        setRegistrationCallbackUrl(rt, next.callbackUrl);
        return outcomeFromRegistrationAction(rt, actionComplete());
      }
      if (pageIsRegistrationComplete(next.page) || pageRequiresPhoneVerification(next.page)) {
        return outcomeFromRegistrationAction(rt, actionComplete());
      }
      throw new Error(`提交注册资料后进入未支持页面: ${client.currentUrl()}`);
    }
    if (page === 'registered' || page === 'consent' || page === 'workspace') {
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    if (page === 'callback') {
      setRegistrationCallbackUrl(rt, cur);
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    if (page === 'add_phone' || page === 'phone_verification') {
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    throw new Error(`未支持的注册信息页面: ${cur}`);
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

// --- Phone Verification (Protocol) ---

export function normalizePhoneNumber(phoneNumber: string): string {
  const s = phoneNumber.trim();
  if (!s) return '';
  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!digits) return '';
  if (!hasPlus && digits.startsWith('00') && digits.length > 2) digits = digits.slice(2);
  return `+${digits}`;
}

function phoneErrorFromProtocolResponse(resp: OpenAIProtocolResponse, fallback: string): Error | null {
  try {
    const payload = resp.jsonObject();
    const code = payloadErrorCode(payload);
    const msg = payloadErrorMessage(payload, fallback);
    return openAIPhoneErrorFromExternalCode(code, msg) ?? null;
  } catch {
    return null;
  }
}

function checkProtocolPhoneResponse(resp: OpenAIProtocolResponse, actionLabel: string): void {
  if (resp.statusCode >= 200 && resp.statusCode < 300) return;
  const preview = resp.preview(300);
  const msg = `${actionLabel}失败: HTTP ${resp.statusCode} ${preview}`;
  if (responseIsInvalidOAuthState(resp)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID, msg);
  }
  const byJson = phoneErrorFromProtocolResponse(resp, msg);
  if (byJson) throw byJson;
  const byText = openAIPhoneErrorFromBoundaryText(preview, msg);
  if (byText) throw byText;
  throw new Error(msg);
}

function protocolSubmitPhoneNumber(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  phoneNumber: string,
  referer: string,
): string {
  if (!phoneNumber.trim()) throw new Error('手机号为空');
  try {
    const resp = protocolPostJson(
      client,
      protocolAuthUrl('/api/accounts/add-phone/send'),
      referer,
      { phone_number: normalizePhoneNumber(phoneNumber), channel: 'sms' },
    );
    checkProtocolPhoneResponse(resp, '发送手机验证码');
    rt.appendProgressLog('sms_phone', 'info', `发送手机验证码成功。号码:${phoneNumber}`);
    const loc = resp.header('Location').trim();
    if (loc) return resolveUrl(resp.finalUrl, loc);
    const nextUrl = authPageUrlFromPayload(resp.jsonObject());
    if (!nextUrl) throw new Error('发送手机验证码后未返回下一页');
    return nextUrl;
  } catch (err) {
    rt.appendProgressLog(
      'sms_phone',
      'info',
      `发送手机验证码失败:${err instanceof Error ? err.message : String(err)}。号码:${phoneNumber}`,
    );
    throw err;
  }
}

function protocolRecoverAddPhonePage(rt: OpenAIRuntimeSession, client: OpenAIProtocolClient): boolean {
  if (authPageForUrl(client.currentUrl()) === 'add_phone') return true;
  rt.appendLog('info', '尝试回到手机号填写页。');
  try {
    const resp = client.document(protocolAuthUrl('/add-phone'));
    protocolRequireOK(resp, '打开手机号填写页');
    return authPageForUrl(client.currentUrl()) === 'add_phone';
  } catch (err) {
    rt.appendLog('warn', `回到手机号填写页失败: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

function reportPhoneUsageSafe(
  rt: OpenAIRuntimeSession,
  leaseId: string,
  result: 'success' | 'failure' | 'rejected',
  cause?: unknown,
): void {
  try {
    smsReportUsage(leaseId, result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    rt.appendLog('warn', `手机号使用上报失败:${msg}。`);
    if (cause) {
      throw new Error(`${msg}; original phone error: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    throw err;
  }
}

function requestAdditionalPhoneCode(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  leaseId: string,
): void {
  rt.appendLog('info', '请求重发手机验证码。');
  try {
    smsPrepareAdditionalCode(leaseId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('unsupported')) {
      rt.appendLog('info', '短信通道不支持重发手机验证码，准备更换手机号。');
    } else {
      rt.appendLog('info', `请求重发手机验证码失败:${msg}。`);
    }
    throw new OpenAIPhoneReplacementRequiredError(msg);
  }
  const ref = client.currentUrl().trim();
  if (!ref) throw new Error('protocol client current URL is empty');
  const resendUrl = protocolAuthUrl('/api/accounts/phone-otp/resend');
  try {
    const resp = client.xhr('POST', resendUrl, authXHRHeaders(client, resendUrl, ref, '', '*/*'));
    if (resp.statusCode >= 200 && resp.statusCode < 300) {
      if (resp.text().trim()) {
        const p = resp.jsonObject();
        if (!p.success) {
          const code = payloadErrorCode(p);
          const msg = payloadErrorMessage(p, resp.preview(300));
          throw (
            openAIPhoneErrorFromExternalCode(code, msg) ??
            openAIPhoneErrorFromBoundaryText(msg, msg) ??
            new Error(`重发手机验证码失败: ${msg}`)
          );
        }
      }
      rt.appendLog('info', '重发手机验证码成功。');
      return;
    }
    checkProtocolPhoneResponse(resp, '重发手机验证码');
  } catch (err) {
    rt.appendLog('info', `重发手机验证码失败:${err instanceof Error ? err.message : String(err)}。`);
    throw err;
  }
}

function pollAndSubmitPhoneCode(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  lease: { leaseId: string; phoneNumber: string; reused: boolean },
): string {
  while (true) {
    let code = '';
    try {
      const res = smsWaitCode(lease.leaseId);
      code = String(res.code ?? '').trim();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('timeout') && lease.reused) {
        requestAdditionalPhoneCode(rt, client, lease.leaseId);
        continue;
      }
      throw err;
    }
    if (!code) throw new Error('手机验证码为空');
    syncPhoneVerificationDisplay(lease.phoneNumber, code);
    const ref = client.currentUrl().trim();
    if (!ref) throw new Error('protocol client current URL is empty');
    rt.appendLog('info', '提交手机验证码。');
    try {
      const resp = protocolPostJson(client, protocolAuthUrl('/api/accounts/phone-otp/validate'), ref, { code });
      checkProtocolPhoneResponse(resp, '提交手机验证码');
      const loc = resp.header('Location').trim();
      if (loc) return resolveUrl(resp.finalUrl, loc);
      const nextUrl = authPageUrlFromPayload(resp.jsonObject());
      if (!nextUrl) throw new Error('提交手机验证码后未返回下一页');
      return nextUrl;
    } catch (err) {
      if (openAIErrorNeedsOAuthRefresh(err) || !openAIErrorCanResendPhoneCode(err)) {
        throw err;
      }
      requestAdditionalPhoneCode(rt, client, lease.leaseId);
    }
  }
}

export function executeProtocolPhoneVerification(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const smsCfg = (rt.task.sms ?? {}) as Record<string, unknown>;
    if (!smsCfg.enabled || !smsEnabled()) {
      throw new Error('手机号验证需要启用短信配置');
    }

    while (true) {
      const cur = client.currentUrl().trim();
      if (!cur) throw new Error('protocol client current URL is empty');
      const page = authPageForUrl(cur);
      if (pageIsRegistrationComplete(page)) {
        return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      if (page !== 'add_phone' && page !== 'phone_verification') {
        throw new Error(`手机号验证页未激活: ${cur}`);
      }

      const leaseRaw = smsAcquirePhone();
      const leaseId = firstStr(leaseRaw.leaseId);
      const phoneNumber = firstStr(leaseRaw.phoneNumber);
      const reused = Boolean(leaseRaw.reused);
      if (!phoneNumber) throw new Error('手机号为空');
      syncPhoneVerificationDisplay(phoneNumber, '');

      let nextUrl = '';
      try {
        nextUrl = protocolSubmitPhoneNumber(rt, client, phoneNumber, cur);
      } catch (err) {
        if (openAIErrorNeedsOAuthRefresh(err)) {
          reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
          return outcomeFromPhoneVerificationAction(
            rt,
            actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID, err instanceof Error ? err.message : String(err)),
          );
        }
        if (openAIErrorCanReplacePhone(err)) {
          reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
          if (!protocolRecoverAddPhonePage(rt, client)) {
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
          }
          continue;
        }
        reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
        throw err;
      }

      if (nextUrl) {
        const expected = getOAuthState(rt);
        if (expected) {
          const cb = protocolCallbackUrlFromUrl(nextUrl, expected);
          if (cb) {
            setOAuthCallbackUrlState(rt, cb);
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING));
          }
        }
        try {
          const resp = client.document(nextUrl);
          protocolRequireOK(resp, '打开手机验证码页');
        } catch (err) {
          reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
          throw err;
        }
      }

      let validateNextUrl = '';
      try {
        validateNextUrl = pollAndSubmitPhoneCode(rt, client, { leaseId, phoneNumber, reused });
      } catch (err) {
        if (openAIErrorNeedsOAuthRefresh(err)) {
          reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
          return outcomeFromPhoneVerificationAction(
            rt,
            actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID, err instanceof Error ? err.message : String(err)),
          );
        }
        if (openAIErrorCanReplacePhone(err)) {
          reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
          if (!protocolRecoverAddPhonePage(rt, client)) {
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
          }
          continue;
        }
        reportPhoneUsageSafe(rt, leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure', err);
        throw err;
      }

      reportPhoneUsageSafe(rt, leaseId, 'success');

      if (validateNextUrl) {
        const expected = getOAuthState(rt);
        if (expected) {
          const cb = protocolCallbackUrlFromUrl(validateNextUrl, expected);
          if (cb) {
            setOAuthCallbackUrlState(rt, cb);
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING));
          }
        }
        if (urlIsChatGPTSessionCallback(validateNextUrl)) {
          if (getOAuthState(rt)) {
            protocolOpenChatGPTAuthCallback(client, validateNextUrl, '授权登录回调');
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
          }
          setRegistrationCallbackUrl(rt, validateNextUrl);
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
        }
        const nav = client.document(validateNextUrl);
        protocolRequireOK(nav, '打开手机验证后续页');
      }

      const finalUrl = client.currentUrl();
      if (getOAuthState(rt)) {
        const routed = routeAuthorizationPage(rt, finalUrl);
        if (routed) return outcomeFromPhoneVerificationAction(rt, routed);
        const fp = authPageForUrl(finalUrl);
        if (fp === 'profile') {
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED));
        }
        if (['choose_account', 'sso', 'email_input', 'create_password', 'passwordless', 'email_verification'].includes(fp)) {
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED));
        }
      }
      if (pageIsRegistrationComplete(authPageForUrl(finalUrl))) {
        return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      return outcomeFromPhoneVerificationAction(rt, actionComplete());
    }
  } catch (err) {
    return outcomeFromPhoneVerificationAction(rt, actionError(err));
  }
}

// --- Registration Success & V2 Finalization ---

function ensureChatGPTSessionAccountData(rt: OpenAIRuntimeSession): void {
  if (!getChatGPTLoggedIn(rt)) return;
  const binding = rt.accountBinding();
  if (!binding) return;
  const session = getChatGPTSession(rt);
  const personalSessionWsId = sessionPersonalWorkspaceId(session);
  if (personalSessionWsId) {
    const personalAT = sessionAccessToken(session);
    setPersonalWorkspaceId(rt, personalSessionWsId);
    if (accessTokenMatchesWorkspace(personalAT, personalSessionWsId)) return;
  }
  const sessionToken = sessionAccessToken(session);
  if (accessTokenMatchesWorkspace(sessionToken, getPersonalWorkspaceId(rt))) return;
  if (accountPersonalAccessToken(binding.account) && getPersonalWorkspaceId(rt)) return;
  const client = rt.getProtocolClient('default');
  if (client) {
    fetchChatGPTSessionProtocol(rt, client);
  }
}

function selectRegistrationLoginWorkspace(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  currentUrl: string,
  fetchSessionAfterLoginWorkspace: boolean,
): void {
  const resp = client.document(currentUrl);
  protocolRequireOK(resp, '打开登录工作区选择页');
  const options = protocolWorkspaceOptions(resp.text());
  storePersonalWorkspaceFromOptions(rt, options);
  const { selection, mode } = selectLoginWorkspace(options);
  if (!selection.id) throw new Error('登录工作区选项缺少 workspace id');
  rt.appendLog('info', `检测到工作区页面，选择登录工作区:${mode} ${selection.label}。`);
  if (selection.personal) setPersonalWorkspaceId(rt, selection.id);
  const nextUrl = protocolSelectWorkspace(client, resp.finalUrl, selection.id);
  if (!nextUrl) throw new Error('登录工作区选择后未返回下一页');
  let next = client.document(nextUrl);
  protocolRequireOK(next, '打开登录工作区选择后页面');

  // Stabilize non-personal workspace landing
  if (!selection.personal && !responseIsDeactivatedWorkspacePage(next)) {
    const np = authPageForUrl(next.finalUrl);
    if (np === 'workspace' || chatGPTAuthenticatedPage(next.finalUrl) || urlPathEquals(next.finalUrl, '/auth/login_with')) {
      runtimeSleep(WORKSPACE_LANDING_STABILIZATION_MS);
      const curAfter = client.currentUrl().trim() || next.finalUrl;
      if (!curAfter) throw new Error('选择登录工作区后页面地址为空');
      next = client.document(curAfter);
      protocolRequireOK(next, '等待登录工作区页面稳定');
    }
  }

  if (responseIsDeactivatedWorkspacePage(next)) {
    rt.appendLog('info', '检测到停用工作区，按停用工作区流程处理。');
    protocolCheckOptimizedAccounts(rt, client);
    if (!getChatGPTLoggedIn(rt)) setChatGPTLoggedIn(rt, true);
    return;
  }

  const nextPage = authPageForUrl(next.finalUrl);
  if (nextPage === 'workspace') {
    throw new Error(`选择登录工作区后仍停留在工作区页面: ${safeLogUrl(next.finalUrl)}`);
  }
  if (chatGPTAuthenticatedPage(next.finalUrl) || nextPage === 'registered' || nextPage === 'callback') {
    setChatGPTLoggedIn(rt, true);
  } else if (nextPage !== 'add_phone' && nextPage !== 'phone_verification') {
    throw new Error(`选择登录工作区后未进入支持页面: ${safeLogUrl(next.finalUrl)}`);
  }
  if (fetchSessionAfterLoginWorkspace) {
    fetchChatGPTSessionProtocol(rt, client);
  }
}

export function protocolCompleteRegistrationLoginLanding(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  fetchSessionAfterLoginWorkspace: boolean,
): string {
  for (let step = 0; step < 4; step += 1) {
    if (getChatGPTLoggedIn(rt)) return '';
    const cur = client.currentUrl().trim();
    if (!cur) return '';
    if (urlIsDeactivatedWorkspace(cur)) {
      rt.appendLog('info', '检测到停用工作区，按停用工作区流程处理。');
      protocolCheckOptimizedAccounts(rt, client);
      if (!getChatGPTLoggedIn(rt)) setChatGPTLoggedIn(rt, true);
      continue;
    }
    const page = authPageForUrl(cur);
    if (page === 'workspace') {
      selectRegistrationLoginWorkspace(rt, client, cur, fetchSessionAfterLoginWorkspace);
      continue;
    }
    if (page === 'add_phone' || page === 'phone_verification') {
      rt.appendLog('info', '登录收尾需要继续处理:手机号验证。');
      return OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED;
    }
    return '';
  }
  throw new Error(`注册登录后页面处理次数过多: ${safeLogUrl(client.currentUrl())}`);
}

export function protocolRegistrationSuccessOutcome(
  rt: OpenAIRuntimeSession,
  opts: {
    statusOutcome?: (rt: OpenAIRuntimeSession, status: string, reason: string) => NodeOutcome;
    fetchSessionAfterLoginWorkspace?: boolean;
    v2Finalizer?: boolean;
  } = {},
): NodeOutcome {
  const statusOutcomeFn = opts.statusOutcome ?? applyRegistrationStatusOutcome;
  const finalStatus = getFinalRegistrationStatus(rt);
  if (finalStatus.status && finalStatus.status !== 'registered') {
    const out = statusOutcomeFn(rt, finalStatus.status, finalStatus.reason);
    if (finalStatus.status === ACCOUNT_REGISTRATION_BANNED) {
      out.signal = 'platform_account_state_ready';
    }
    return out;
  }

  let signal = '';
  try {
    completeRegistrationCallback(rt);
    if (!getChatGPTLoggedIn(rt)) {
      const client = rt.getProtocolClient('default');
      if (client) {
        signal = protocolCompleteRegistrationLoginLanding(
          rt,
          client,
          Boolean(opts.fetchSessionAfterLoginWorkspace),
        );
        if (!signal) {
          if (opts.v2Finalizer) {
            protocolV2CompleteSignupFinalization(rt, client);
          } else {
            protocolCompleteSignupFinalization(rt, client);
          }
        }
      }
      if (!signal && !getChatGPTLoggedIn(rt)) {
        rt.appendLog('info', '检查 ChatGPT 账号状态。');
        if (client) protocolCheckOptimizedAccounts(rt, client);
        const p = client ? authPageForUrl(client.currentUrl()) : 'unknown';
        if (p === 'add_phone' || p === 'phone_verification') {
          signal = OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED;
        }
      }
    }
  } catch (err) {
    return registrationFailureOutcome(rt, err);
  }

  try {
    ensureChatGPTSessionAccountData(rt);
    persistChatGPTSessionAccountData(rt);
    persistFreeRefreshDays(rt);
    const updated = markRegistrationRegistered(rt);
    if (updated) rt.appendLog('info', '账号状态已更新为已注册。');
  } catch (err) {
    return {
      status: 'failed',
      resultMessage: err instanceof Error ? err.message : String(err),
    };
  }
  return { status: 'complete', ...(signal ? { signal } : {}) };
}

export function executeProtocolRegistrationSuccess(rt: OpenAIRuntimeSession): NodeOutcome {
  return protocolRegistrationSuccessOutcome(rt, { v2Finalizer: false });
}

// --- V1 & V2 Signup Finalization ---

interface V2ChatGPTContext {
  accessToken: string;
  accountId: string;
  sessionId: string;
  turnTraceId: string;
  loadedAtMs: number;
  clientInfo: ClientInfo;
  integrity: IntegrityStateManager;
  sentinel: SentinelState;
}

interface V2ChatGPTRequest {
  method: string;
  path: string;
  query?: string;
  route?: string;
  referer?: string;
  contentType?: string;
  accept?: string;
  payload?: unknown;
  emptyBody?: boolean;
  action: string;
  required: boolean;
}

function newV2ChatGPTContext(client: OpenAIProtocolClient, accessToken: string, accountId = ''): V2ChatGPTContext {
  return {
    accessToken: accessToken.trim(),
    accountId: accountId.trim(),
    sessionId: sessionIdFromHtml(client.lastDocumentHtml()) || randomUUID(),
    turnTraceId: randomUUID(),
    loadedAtMs: am.runtime.now().unixMs,
    clientInfo: { buildNumber: '', version: '' },
    integrity: new IntegrityStateManager(),
    sentinel: new SentinelState(),
  };
}

function buildV2RequirementsToken(client: OpenAIProtocolClient, ctx: V2ChatGPTContext): string {
  const startedMs = am.runtime.now().unixMs;
  const rtProfile = client.runtime();
  const env = client.environment();
  const id = client.identity();
  const config: unknown[] = [
    `${id.screen.width}x${id.screen.height}`,
    formatJavaScriptDateString(env.timezone, startedMs),
    Math.max(4, id.hardwareConcurrency || 4),
    1,
    `${rtProfile.userAgent}`,
    null,
    null,
    env.locale,
    env.languages.join(','),
    Math.random(),
    'userAgent',
    'location',
    'window',
    ctx.loadedAtMs > 0 ? Math.max(0, startedMs - ctx.loadedAtMs) : 0,
    ctx.sentinel.proofSid || randomUUID(),
    '',
    id.hardwareConcurrency,
    ctx.loadedAtMs,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ];
  const elapsed = Math.max(0, am.runtime.now().unixMs - startedMs);
  config[9] = elapsed;
  return `gAAAAAC${bytesToBase64(utf8ToBytes(JSON.stringify(config)))}`;
}

function v2ChatGPTBackendHeaders(
  client: OpenAIProtocolClient,
  targetUrl: string,
  ctx: V2ChatGPTContext,
  targetPath: string,
  targetRoute: string,
  contentType = '',
  accept = '',
  refererOverride = '',
): { headers: Record<string, string>; integrityReq: { expectedState: string; expectedStateOk: boolean; active: boolean } } {
  const ref = refererOverride.trim() || client.currentUrl().trim() || protocolChatGPTUrl('/');
  const headers = client.xhrHeaders(targetUrl, ref, contentType, accept);
  if (ctx.accessToken) headers.Authorization = `Bearer ${ctx.accessToken}`;
  if (ctx.accountId) headers['ChatGPT-Account-ID'] = ctx.accountId;
  if (contentType) headers['Content-Type'] = contentType;
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
  if (ctx.clientInfo.buildNumber) headers['OAI-Client-Build-Number'] = ctx.clientInfo.buildNumber;
  if (ctx.clientInfo.version) headers['OAI-Client-Version'] = ctx.clientInfo.version;
  if (ctx.sessionId) headers['OAI-Session-ID'] = ctx.sessionId;
  if (targetPath.trim()) headers['X-OpenAI-Target-Path'] = targetPath.trim();
  const route = targetRoute.trim() || targetPath.trim();
  if (route) headers['X-OpenAI-Target-Route'] = route;
  const reqSource = accept.toLowerCase().includes('text/event-stream') ? 's' : 'r';
  const integrityReq = ctx.integrity.prepare(client, headers, targetUrl, reqSource);
  return { headers, integrityReq };
}

function doV2BootstrapWithHeaders(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  req: V2ChatGPTRequest,
  targetUrl: string,
  headers: Record<string, string>,
  integrityReq: { expectedState: string; expectedStateOk: boolean; active: boolean },
): OpenAIProtocolResponse | undefined {
  const method = req.method.trim() || 'GET';
  const body =
    req.payload !== undefined ? JSON.stringify(req.payload) : req.emptyBody ? '' : undefined;
  let resp: OpenAIProtocolResponse;
  try {
    resp = client.xhr(method, targetUrl, headers, body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (req.required) throw new Error(`${req.action}失败: ${msg}`);
    rt.appendLog('warn', `${req.action}失败: ${msg}`);
    return undefined;
  }
  ctxIntegrityComplete(client, resp, integrityReq);
  try {
    protocolRequireOK(resp, req.action);
  } catch (err) {
    if (req.required) throw err;
    rt.appendLog('warn', err instanceof Error ? err.message : String(err));
  }
  return resp;
}

function ctxIntegrityComplete(
  client: OpenAIProtocolClient,
  resp: OpenAIProtocolResponse,
  req: { expectedState: string; expectedStateOk: boolean; active: boolean },
): void {
  const mgr = new IntegrityStateManager();
  mgr.complete(client, resp, req);
}

function v2PostChatRequirementsPrepare(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  req: V2ChatGPTRequest,
  targetUrl: string,
): OpenAIProtocolResponse | undefined {
  const reqToken = buildV2RequirementsToken(client, ctx);
  ctx.sentinel.requirements.requirementsToken = reqToken;
  const fullReq: V2ChatGPTRequest = { ...req, payload: { p: reqToken }, emptyBody: false };
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(
    client,
    targetUrl,
    ctx,
    SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH,
    SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH,
    'application/json',
    req.accept ?? '',
    req.referer ?? '',
  );
  const resp = doV2BootstrapWithHeaders(rt, client, fullReq, targetUrl, headers, integrityReq);
  if (!resp || resp.statusCode < 200 || resp.statusCode >= 300) return resp;
  try {
    const parsed = parseChatRequirementsPayload(resp.jsonObject());
    parsed.requirementsToken = reqToken;
    ctx.sentinel.mergeRequirements(parsed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (req.required) throw new Error(`解析 ChatGPT 风控准备响应失败: ${msg}`);
    rt.appendLog('warn', `解析 ChatGPT 风控准备响应失败: ${msg}`);
  }
  return resp;
}

function v2PostChatRequirementsFinalize(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  req: V2ChatGPTRequest,
  targetUrl: string,
): OpenAIProtocolResponse | undefined {
  const proofToken = generateProofToken(client, ctx.sentinel, ctx.loadedAtMs, ctx.sentinel.requirements);
  if (proofToken) ctx.sentinel.requirements.proofToken = proofToken;
  const fullReq: V2ChatGPTRequest = {
    ...req,
    payload: {
      prepare_token: ctx.sentinel.requirements.prepareToken,
      ...(proofToken ? { proofofwork: proofToken } : {}),
      ...(ctx.sentinel.requirements.turnstileToken ? { turnstile: ctx.sentinel.requirements.turnstileToken } : {}),
    },
    emptyBody: false,
  };
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(
    client,
    targetUrl,
    ctx,
    SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH,
    SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH,
    'application/json',
    req.accept ?? '',
    req.referer ?? '',
  );
  const resp = doV2BootstrapWithHeaders(rt, client, fullReq, targetUrl, headers, integrityReq);
  if (!resp || resp.statusCode < 200 || resp.statusCode >= 300) return resp;
  try {
    ctx.sentinel.mergeRequirements(parseChatRequirementsPayload(resp.jsonObject()));
    if (proofToken && !ctx.sentinel.requirements.proofToken) {
      ctx.sentinel.requirements.proofToken = proofToken;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (req.required) throw new Error(`解析 ChatGPT 风控完成响应失败: ${msg}`);
    rt.appendLog('warn', `解析 ChatGPT 风控完成响应失败: ${msg}`);
  }
  return resp;
}

function doV2BootstrapUrl(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  req: V2ChatGPTRequest,
  targetUrl: string,
): OpenAIProtocolResponse | undefined {
  if (req.path === SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH) {
    return v2PostChatRequirementsPrepare(rt, client, ctx, req, targetUrl);
  }
  if (req.path === SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH) {
    return v2PostChatRequirementsFinalize(rt, client, ctx, req, targetUrl);
  }
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(
    client,
    targetUrl,
    ctx,
    req.path,
    req.route ?? '',
    req.contentType ?? '',
    req.accept ?? '',
    req.referer ?? '',
  );
  return doV2BootstrapWithHeaders(rt, client, req, targetUrl, headers, integrityReq);
}

function doV2Bootstrap(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  req: V2ChatGPTRequest,
): OpenAIProtocolResponse | undefined {
  const urlStr = `${protocolChatGPTUrl(req.path)}${req.query ? `?${req.query}` : ''}`;
  return doV2BootstrapUrl(rt, client, ctx, req, urlStr);
}

function v2PostSentinelPing(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  pingSource: string,
  referer: string,
): void {
  const reqs = ctx.sentinel.requirements;
  if (!reqs.token && !reqs.prepareToken && !reqs.proofToken && !reqs.turnstileToken) return;
  const collectSO =
    pingSource === 'session_observer_background_submit' ||
    pingSource === 'conversation_heartbeat';
  let soToken = '';
  if (collectSO && reqs.soRequired) {
    soToken = reqs.soToken.trim();
    if (reqs.soSnapshotDx) {
      try {
        soToken = runSessionObserverInSandbox({
          client,
          requirements: reqs,
        });
        reqs.soToken = soToken;
      } catch (err) {
        rt.appendLog(
          'warn',
          `生成 ChatGPT Session Observer token失败: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
    }
    if (!soToken) return;
  }
  const targetUrl = protocolChatGPTUrl(SENTINEL_PING_PATH);
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(
    client,
    targetUrl,
    ctx,
    SENTINEL_PING_PATH,
    SENTINEL_PING_PATH,
    '',
    '*/*',
    referer,
  );
  applyChatRequirementHeaders(headers, ctx.sentinel, false);
  if (soToken) headers['OpenAI-Sentinel-SO-Token'] = soToken;
  else delete headers['OpenAI-Sentinel-SO-Token'];
  headers['OpenAI-Sentinel-Extra-Data'] = ctx.sentinel.nextPingExtraData(pingSource, soToken !== '');
  doV2BootstrapWithHeaders(
    rt,
    client,
    {
      method: 'POST',
      path: SENTINEL_PING_PATH,
      route: SENTINEL_PING_PATH,
      referer,
      action: '提交 ChatGPT 风控心跳',
      required: false,
    },
    targetUrl,
    headers,
    integrityReq,
  );
}

function v2PostPrepare(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
  ctx: V2ChatGPTContext,
  action: string,
  required: boolean,
): string {
  const path = '/backend-api/f/conversation/prepare';
  const targetUrl = protocolChatGPTUrl(path);
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(
    client,
    targetUrl,
    ctx,
    path,
    path,
    'application/json',
    '',
  );
  if (ctx.turnTraceId) headers['X-OAI-Turn-Trace-ID'] = ctx.turnTraceId;
  const resp = doV2BootstrapWithHeaders(
    rt,
    client,
    { method: 'POST', path, contentType: 'application/json', emptyBody: true, action, required },
    targetUrl,
    headers,
    integrityReq,
  );
  if (!resp) return '';
  try {
    const p = resp.jsonObject();
    const tok = asRec(p.token);
    return firstStr(p.conduit_token, p.conduitToken, tok?.conduit);
  } catch (err) {
    if (required) {
      throw new Error(`解析 ChatGPT 会话准备响应失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    return '';
  }
}

export function protocolCompleteSignupFinalization(
  _rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
): void {
  const { accessToken } = chatGPTBackendSessionProtocol(_rt, client);
  const targetPath = '/backend-api/settings/announcement_viewed';
  const targetUrl = `${protocolChatGPTUrl(targetPath)}?announcement_id=${encodeURIComponent(CHATGPT_NEW_ONBOARDING_FLOW_ANNOUNCEMENT_ID)}`;
  const ctx = newV2ChatGPTContext(client, accessToken);
  try {
    ctx.clientInfo = resolveClientInfo(client);
  } catch {
    // optional
  }
  const { headers, integrityReq } = v2ChatGPTBackendHeaders(client, targetUrl, ctx, targetPath, targetPath, '', '*/*');
  const resp = client.xhr('POST', targetUrl, headers);
  ctx.integrity.complete(client, resp, integrityReq);
  protocolRequireOK(resp, '确认 ChatGPT 新手引导');
}

export function protocolV2CompleteSignupFinalization(
  rt: OpenAIRuntimeSession,
  client: OpenAIProtocolClient,
): void {
  const { accessToken } = chatGPTBackendSessionProtocol(rt, client);
  protocolPrepareChatGPTWebContext(client);
  const clientInfo = resolveClientInfo(client);
  const ctx = newV2ChatGPTContext(client, accessToken);
  ctx.clientInfo = clientInfo;
  const checkoutCountry = accountRegistrationProxyCountry(rt) || 'US';
  const normalizedCountry = checkoutCountry.trim().length === 2 ? checkoutCountry.trim().toUpperCase() : 'US';
  const convQuery = 'offset=0&limit=28&order=updated&is_archived=false&is_starred=false';
  rt.appendLog('info', '执行 ChatGPT 浏览器式注册收尾。');

  const preRequests: V2ChatGPTRequest[] = [
    { method: 'GET', path: '/backend-api/user_granular_consent', action: '获取 ChatGPT 用户授权状态', required: true },
    { method: 'GET', path: '/backend-api/accounts/optimized/check', action: '检查 ChatGPT 账号状态', required: false },
    { method: 'GET', path: '/backend-api/me', action: '获取 ChatGPT 用户信息', required: true },
    { method: 'GET', path: PROTOCOL_ACCOUNTS_CHECK_PATH, query: `timezone_offset_min=${PROTOCOL_ACCOUNTS_CHECK_TIMEZONE_OFFSET_MIN}`, route: PROTOCOL_ACCOUNTS_CHECK_ROUTE, action: '获取 ChatGPT 账号列表', required: true },
    { method: 'GET', path: '/backend-api/settings/user', action: '获取 ChatGPT 用户设置', required: true },
    { method: 'POST', path: SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH, contentType: 'application/json', emptyBody: true, action: '准备 ChatGPT 风控要求', required: false },
    { method: 'GET', path: '/backend-api/system_hints', query: 'mode=basic', action: '获取 ChatGPT 基础系统提示', required: false },
    { method: 'GET', path: '/backend-api/system_hints', query: 'mode=plugins', action: '获取 ChatGPT 插件系统提示', required: false },
    { method: 'GET', path: '/backend-api/system_hints', query: 'mode=custom_agents', action: '获取 ChatGPT 自定义代理系统提示', required: false },
    { method: 'GET', path: '/backend-api/models', query: 'iim=false&is_gizmo=false&supports_model_picker_upgrade_presets=true', action: '获取 ChatGPT 模型列表', required: false },
    { method: 'GET', path: '/backend-api/calpico/chatgpt/rooms/summary', query: 'limit=10&include_pinned=true', action: '获取 ChatGPT 房间摘要', required: false },
    { method: 'GET', path: '/backend-api/pins', action: '获取 ChatGPT 置顶列表', required: false },
    { method: 'GET', path: '/backend-api/conversations', query: convQuery, action: '获取 ChatGPT 会话列表', required: false },
    { method: 'GET', path: '/backend-api/aip/first-party/eligibility', action: '获取 ChatGPT AIP 可用性', required: false },
    { method: 'POST', path: '/backend-api/bazaar/obi/sync-token', contentType: 'application/json', emptyBody: true, action: '同步 ChatGPT OBI token', required: false },
    { method: 'POST', path: '/backend-api/aip/connectors/list_accessible', query: 'include_actions=false&external_logos=true&skip_directory=true', contentType: 'application/json', emptyBody: true, action: '获取 ChatGPT 连接器列表', required: false },
    { method: 'GET', path: '/backend-api/system_hints', query: 'mode=plugins&suggestions=true', action: '获取 ChatGPT 插件建议', required: false },
    { method: 'POST', path: SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH, contentType: 'application/json', emptyBody: true, action: '完成 ChatGPT 风控要求', required: false },
    { method: 'GET', path: '/backend-api/settings/voices', query: 'voice_mode=advanced', action: '获取 ChatGPT 语音设置', required: false },
    { method: 'POST', path: '/backend-api/conversation/init', contentType: 'application/json', emptyBody: true, action: '初始化 ChatGPT 会话', required: false },
    { method: 'GET', path: `/backend-api/checkout_pricing_config/configs/${normalizedCountry}`, route: '/backend-api/checkout_pricing_config/configs/{country_code}', action: '获取 ChatGPT 价格配置', required: false },
    { method: 'GET', path: '/backend-api/gizmos/snorlax/sidebar', query: 'owned_only=true&conversations_per_gizmo=5&limit=20', action: '获取 ChatGPT GPT 侧栏', required: false },
    { method: 'GET', path: '/backend-api/user_system_messages', action: '获取 ChatGPT 用户系统消息', required: false },
    { method: 'GET', path: '/backend-api/client/strings', action: '获取 ChatGPT 客户端文案', required: false },
    { method: 'GET', path: '/backend-api/apps/sources_dropdown', action: '获取 ChatGPT 应用来源', required: false },
    { method: 'GET', path: '/backend-api/images/bootstrap', action: '获取 ChatGPT 图片启动数据', required: false },
    { method: 'GET', path: '/backend-api/amphora/notifications', query: 'limit=20', action: '获取 ChatGPT 通知', required: false },
    { method: 'POST', path: '/backend-api/accounts/backfill_workspace_owner_domains', action: '回填 ChatGPT 工作区域名', required: false },
    { method: 'GET', path: '/backend-api/user_surveys/active', action: '获取 ChatGPT 用户问卷', required: false },
    { method: 'GET', path: '/backend-api/tasks', action: '获取 ChatGPT 任务列表', required: false },
    { method: 'GET', path: '/backend-api/beacons/home', query: 'product=chatgpt', action: '获取 ChatGPT 首页 beacon', required: false },
    { method: 'GET', path: '/backend-api/prompt_library/', query: 'limit=4&use_v2=true&model_slug=auto', action: '获取 ChatGPT 提示库', required: false },
    { method: 'GET', path: '/backend-api/celsius/ws/user', action: '获取 ChatGPT Celsius 用户状态', required: false },
  ];
  for (const r of preRequests) doV2Bootstrap(rt, client, ctx, r);
  v2PostPrepare(rt, client, ctx, '预热 ChatGPT 会话准备', false);
  for (const r of [
    { method: 'GET', path: '/backend-api/user_segments/codex_surface_usage', action: '获取 ChatGPT Codex 分群', required: false },
    { method: 'GET', path: '/backend-api/user_segments', action: '获取 ChatGPT 用户分群', required: false },
    { method: 'GET', path: '/backend-api/pageConfigs/billing', action: '获取 ChatGPT 账单页面配置', required: false },
  ]) {
    doV2Bootstrap(rt, client, ctx, r);
  }

  for (const annId of CHATGPT_BROWSER_VIEWED_ANNOUNCEMENT_IDS.slice(0, -1)) {
    const annPath = '/backend-api/settings/announcement_viewed';
    const annUrl = `${protocolChatGPTUrl(annPath)}?announcement_id=${encodeURIComponent(annId)}`;
    doV2BootstrapUrl(rt, client, ctx, { method: 'POST', path: annPath, route: annPath, action: '确认 ChatGPT 新手引导', required: true }, annUrl);
  }
  doV2Bootstrap(rt, client, ctx, {
    method: 'GET',
    path: '/backend-api/memories',
    query: 'exclusive_to_gizmo=false&include_memory_entries=false',
    action: '获取 ChatGPT 记忆设置',
    required: false,
  });
  v2PostPrepare(rt, client, ctx, '预热 ChatGPT 新手引导会话准备', false);
  v2PostPrepare(rt, client, ctx, '再次预热 ChatGPT 新手引导会话准备', false);
  ctx.turnTraceId = randomUUID();
  const conduitToken = v2PostPrepare(rt, client, ctx, '准备 ChatGPT 新手引导会话', true);
  {
    const annPath = '/backend-api/settings/announcement_viewed';
    const annUrl = `${protocolChatGPTUrl(annPath)}?announcement_id=${encodeURIComponent(CHATGPT_NEW_ONBOARDING_FLOW_ANNOUNCEMENT_ID)}`;
    doV2BootstrapUrl(rt, client, ctx, { method: 'POST', path: annPath, route: annPath, action: '确认 ChatGPT 新手引导', required: true }, annUrl);
  }

  const msgId = randomUUID();
  ctx.sentinel.lastMessageId = msgId;
  const id = client.identity();
  const env = client.environment();
  const tz = sentinelTimezoneContext(env.timezone);
  const screenW = id.screen.width || 1440;
  const screenH = id.screen.height || 900;
  const convPayload = {
    action: 'next',
    messages: [
      {
        id: msgId,
        author: { role: 'user', metadata: { real_author: 'onboarding' } },
        create_time: am.runtime.now().unixMs / 1000,
        content: {
          content_type: 'text',
          parts: ['Write the first assistant message for this onboarding conversation.'],
        },
        metadata: {
          onboarding: { conversation_title: 'Welcome to ChatGPT', system_hint_variant: 'generic' },
          system_hints: ['onboarding'],
          is_visually_hidden_from_conversation: true,
        },
      },
    ],
    parent_message_id: 'client-created-root',
    model: PROTOCOL_V2_CHAT_MODEL,
    client_prepare_state: 'success',
    timezone_offset_min: Number.parseInt(PROTOCOL_ACCOUNTS_CHECK_TIMEZONE_OFFSET_MIN, 10) || -480,
    timezone: env.timezone || tz.timezoneName,
    conversation_mode: { kind: 'primary_assistant' },
    system_hints: ['onboarding'],
    supports_buffering: true,
    supported_encodings: ['v1'],
    client_contextual_info: {
      is_dark_mode: false,
      time_since_loaded: ctx.loadedAtMs > 0 ? Math.max(0, Math.floor((am.runtime.now().unixMs - ctx.loadedAtMs) / 1000)) : 0,
      page_height: screenH > 148 ? screenH - 148 : screenH,
      page_width: screenW > 9 ? screenW - 9 : screenW,
      pixel_ratio: 1,
      screen_height: screenH,
      screen_width: screenW,
      app_name: 'chatgpt.com',
      has_web_push_capabilities: true,
      web_push_notification_permission: 'default',
    },
    paragen_cot_summary_display_override: 'allow',
    is_onboarding_conversation: true,
    force_parallel_switch: 'auto',
    local_function_names: ['local.continue_in_work'],
  };

  const convPath = '/backend-api/f/conversation';
  const convUrl = protocolChatGPTUrl(convPath);
  const convHeadersData = v2ChatGPTBackendHeaders(
    client,
    convUrl,
    ctx,
    convPath,
    convPath,
    'application/json',
    'text/event-stream',
  );
  if (ctx.turnTraceId) convHeadersData.headers['X-OAI-Turn-Trace-ID'] = ctx.turnTraceId;
  if (conduitToken.trim()) convHeadersData.headers['X-Conduit-Token'] = conduitToken.trim();
  applyChatRequirementHeaders(convHeadersData.headers, ctx.sentinel, true);
  convHeadersData.headers['OAI-Echo-Logs'] = '';
  const convResp = doV2BootstrapWithHeaders(
    rt,
    client,
    {
      method: 'POST',
      path: convPath,
      contentType: 'application/json',
      accept: 'text/event-stream',
      payload: convPayload,
      action: '提交 ChatGPT 新手引导会话',
      required: true,
    },
    convUrl,
    convHeadersData.headers,
    convHeadersData.integrityReq,
  );
  let conversationId = '';
  if (convResp) {
    try {
      const p = convResp.jsonObject();
      conversationId = firstStr(p.conversation_id, p.conversationId, p.id);
    } catch {
      const m = /"conversation_id"\s*:\s*"([^"]+)"/.exec(convResp.text());
      if (m?.[1]) conversationId = m[1].trim();
    }
  }
  ctx.sentinel.serverThreadId = conversationId;
  v2PostSentinelPing(rt, client, ctx, 'session_observer_background_submit', protocolChatGPTUrl('/'));

  const convRef = conversationReferer(conversationId);
  for (const r of [
    { method: 'POST', path: SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH, contentType: 'application/json', action: '准备 ChatGPT 新手引导后风控要求', required: false },
    { method: 'GET', path: '/backend-api/settings/user', action: '刷新 ChatGPT 用户设置', required: false },
    { method: 'GET', path: '/backend-api/settings/user', action: '再次刷新 ChatGPT 用户设置', required: false },
    { method: 'POST', path: SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH, contentType: 'application/json', action: '完成 ChatGPT 新手引导后风控要求', required: false },
    { method: 'POST', path: '/backend-api/settings/announcement_viewed', query: `announcement_id=${encodeURIComponent('oai/apps/hasSeenOnboarding')}`, action: '确认 ChatGPT 旧新手引导', required: false },
    { method: 'GET', path: '/backend-api/settings/user', action: '刷新 ChatGPT 旧新手引导后用户设置', required: false },
    { method: 'GET', path: '/backend-api/conversations', query: convQuery, action: '刷新 ChatGPT 会话列表', required: false },
    { method: 'POST', path: '/backend-api/settings/announcement_viewed', query: `announcement_id=${encodeURIComponent(CHATGPT_NEW_ONBOARDING_FLOW_ANNOUNCEMENT_ID)}`, action: '再次确认 ChatGPT 新手引导', required: false },
    { method: 'POST', path: '/backend-api/beacons/event', contentType: 'application/json', emptyBody: true, action: '提交 ChatGPT beacon 事件', required: false },
    { method: 'GET', path: '/backend-api/conversations', query: convQuery, action: '再次刷新 ChatGPT 会话列表', required: false },
  ]) {
    doV2Bootstrap(rt, client, ctx, r);
  }
  v2PostSentinelPing(rt, client, ctx, 'conversation_heartbeat', convRef);
  postChatGPTSentinelReq(client, 'conversation');
  doV2Bootstrap(rt, client, ctx, {
    method: 'GET',
    path: '/backend-api/settings/is_adult',
    referer: convRef,
    action: '获取 ChatGPT 成年状态',
    required: false,
  });
  v2PostSentinelPing(rt, client, ctx, 'conversation_heartbeat', convRef);
  const postRequests: V2ChatGPTRequest[] = [
    { method: 'POST', path: '/backend-api/conversation/init', referer: convRef, contentType: 'application/json', emptyBody: true, action: '再次初始化 ChatGPT 会话', required: false },
    { method: 'GET', path: '/backend-api/memories', referer: convRef, query: 'exclusive_to_gizmo=false&include_memory_entries=false', action: '再次获取 ChatGPT 记忆设置', required: false },
  ];
  if (conversationId) {
    postRequests.push(
      { method: 'GET', path: `/backend-api/conversation/${conversationId}/textdocs`, route: '/backend-api/conversation/{conversation_id}/textdocs', referer: convRef, action: '获取 ChatGPT 新手引导 textdocs', required: false },
      { method: 'GET', path: `/backend-api/conversation/${conversationId}/stream_status`, route: '/backend-api/conversation/{conversation_id}/stream_status', referer: convRef, action: '获取 ChatGPT 新手引导流状态', required: false },
    );
  }
  postRequests.push(
    { method: 'GET', path: '/backend-api/conversations', referer: convRef, query: convQuery, action: '最终刷新 ChatGPT 会话列表', required: false },
    { method: 'GET', path: '/backend-api/settings/user', referer: convRef, action: '最终刷新 ChatGPT 用户设置', required: false },
  );
  for (const r of postRequests) doV2Bootstrap(rt, client, ctx, r);
  v2PostSentinelPing(rt, client, ctx, 'conversation_heartbeat', convRef);

  const session = fetchChatGPTSessionProtocol(rt, client, convRef);
  ctx.accountId = sessionChatGPTAccountId(session, accessToken) || client.cookieValue(protocolChatGPTUrl('/'), '_account');
  doV2Bootstrap(rt, client, ctx, {
    method: 'POST',
    path: '/backend-api/lat/r',
    referer: convRef,
    contentType: 'application/json',
    action: '提交 ChatGPT 注册收尾回执',
    emptyBody: true,
    required: true,
  });
  doV2Bootstrap(rt, client, ctx, {
    method: 'GET',
    path: '/backend-api/conversations',
    referer: convRef,
    query: convQuery,
    action: '刷新 ChatGPT session 后会话列表',
    required: false,
  });
  v2PostSentinelPing(rt, client, ctx, 'conversation_heartbeat', convRef);
  postChatGPTSentinelReq(client, 'conversation');
  v2PostSentinelPing(rt, client, ctx, 'conversation_heartbeat', convRef);
  setChatGPTLoggedIn(rt, true);
}

// --- Registration V2 Nodes ---

export function executeProtocolV2OpenRegistration(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    rt.appendLog('info', 'SSO 登录无需注册，跳过注册阶段。');
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  const restored = openRegistrationFromRestoredSession(rt);
  if (restored) return outcomeFromAction(rt, restored);
  try {
    const client = rt.requireProtocolClient();
    rt.appendLog('info', '打开注册页。');
    setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);
    protocolPrepareChatGPTWebContext(client);
    const clientInfo = resolveClientInfo(client);
    const sessionId = sessionIdFromHtml(client.lastDocumentHtml());
    if (!sessionId) throw new Error('ChatGPT 页面缺少 sessionId');
    setProtocolV2ClientBootstrap(rt, clientInfo, sessionId);
    const entryUrl = `${protocolChatGPTUrl('/auth/login_with')}?callback_path=%2F&screen_hint=login_or_signup`;
    protocolNavigateAndRequireOk(client, entryUrl, '打开注册页');

    const ctx = newV2ChatGPTContext(client, '');
    ctx.clientInfo = clientInfo;
    ctx.sessionId = sessionId;
    for (const r of [
      { method: 'POST', path: '/backend-anon/bazaar/obi/sync-token', contentType: 'application/json', emptyBody: true, action: '同步 ChatGPT 匿名 OBI token', required: false },
      { method: 'GET', path: '/backend-anon/accounts/check/v4-2023-04-27', query: `timezone_offset_min=${PROTOCOL_ACCOUNTS_CHECK_TIMEZONE_OFFSET_MIN}`, route: '/backend-anon/accounts/check/{version}', action: '获取 ChatGPT 匿名账号列表', required: false },
      { method: 'GET', path: '/backend-anon/me', action: '获取 ChatGPT 匿名用户信息', required: false },
    ]) {
      doV2Bootstrap(rt, client, ctx, r);
      if (r.path === '/backend-anon/accounts/check/v4-2023-04-27') {
        try {
          const provUrl = protocolChatGPTUrl('/api/auth/providers');
          const provResp = client.xhr('GET', provUrl, client.xhrHeaders(provUrl, client.currentUrl() || entryUrl, 'application/json', 'application/json'));
          protocolRequireOK(provResp, '获取 ChatGPT 登录平台列表');
        } catch (err) {
          rt.appendLog('warn', `获取 ChatGPT 登录平台列表失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return outcomeFromAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAction(rt, actionError(err));
  }
}

export function executeProtocolV2SubmitRegistrationEmail(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  try {
    const client = rt.requireProtocolClient();
    const email = runtimeAccountEmail(rt);
    if (!client.currentUrl().trim()) {
      throw new Error('protocol client current URL is empty, open registration page first');
    }
    rt.appendLog('info', `提交注册邮箱:${email}。`);
    const entryUrl = `${protocolChatGPTUrl('/auth/login_with')}?callback_path=%2F&screen_hint=login_or_signup`;
    const referer = client.currentUrl().trim() || entryUrl;
    const csrf = protocolChatGPTCsrfWithReferer(client, referer);
    const did = ensureProtocolDeviceId(client);
    if (!did) throw new Error('OpenAI device identity is not initialized');
    const params = new URLSearchParams({
      prompt: 'login',
      screen_hint: 'login_or_signup',
      'ext-oai-did': did,
      auth_session_logging_id: randomUUID(),
    });
    const body = new URLSearchParams({ callbackUrl: '/', csrfToken: csrf, json: 'true' });
    const signInUrl = `${protocolChatGPTUrl('/api/auth/signin/openai')}?${params.toString()}`;
    const signInResp = client.request({
      kind: 'xhr',
      method: 'POST',
      url: signInUrl,
      headers: client.xhrHeaders(signInUrl, referer, 'application/x-www-form-urlencoded', '*/*'),
      body: body.toString(),
      followRedirects: false,
    });
    let authUrl = '';
    const loc = signInResp.header('Location').trim();
    if (loc) {
      authUrl = resolveUrl(signInResp.finalUrl, loc);
    } else {
      protocolRequireOK(signInResp, '开始登录');
      const p = signInResp.jsonObject();
      const raw = firstStr(p.url, p.redirect_url, p.redirectUrl, p.callbackUrl);
      if (!raw) throw new Error('登录未返回授权地址');
      authUrl = resolveUrl(signInResp.finalUrl, raw);
    }

    const bootstrap = getProtocolV2ClientBootstrap(rt);
    if (!bootstrap) throw new Error('ChatGPT 客户端启动信息未初始化');
    const ctx = newV2ChatGPTContext(client, '');
    ctx.clientInfo = { buildNumber: bootstrap.info.buildNumber, version: bootstrap.info.version };
    ctx.sessionId = bootstrap.sessionId;
    const rawCountry = accountRegistrationProxyCountry(rt) || 'US';
    const country = rawCountry.trim().length === 2 ? rawCountry.trim().toUpperCase() : 'US';
    doV2Bootstrap(rt, client, ctx, {
      method: 'GET',
      path: `/backend-anon/checkout_pricing_config/configs/${country}`,
      route: '/backend-anon/checkout_pricing_config/configs/{country_code}',
      action: '获取 ChatGPT 匿名价格配置',
      required: false,
    });

    let requestedAtMs = am.runtime.now().unixMs;
    protocolNavigateAndRequireOk(client, authUrl, '打开注册邮箱页');
    if (urlPathEquals(client.currentUrl(), '/api/accounts/authorize')) {
      protocolNavigateAndRequireOk(client, protocolAuthUrl('/log-in-or-create-account'), '打开注册邮箱输入页');
    }
    const cur = client.currentUrl().trim();
    const page = authPageForUrl(cur);
    if (page === 'callback') {
      setRegistrationCallbackUrl(rt, cur);
      setEmailCodeRequestedAtMs(rt, requestedAtMs);
      return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
    }
    if (page === 'callback_error') {
      throw authErrorFromUrl(cur, '注册回调') ?? new Error(`注册回调返回错误: ${cur}`);
    }
    if (page === 'registered' || page === 'consent' || page === 'workspace') {
      setEmailCodeRequestedAtMs(rt, requestedAtMs);
      return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
    }
    if (page === 'email_input') {
      const sub = protocolSubmitAuthorizeContinue(client, email, cur);
      if (!sub.nextUrl) throw new Error('提交注册邮箱后未返回下一页');
      if (sub.requestedAtMs > 0) requestedAtMs = sub.requestedAtMs;
      if (urlIsChatGPTSessionCallback(sub.nextUrl)) {
        setRegistrationCallbackUrl(rt, sub.nextUrl);
        setEmailCodeRequestedAtMs(rt, requestedAtMs);
        return outcomeFromRegistrationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      protocolNavigateAndRequireOk(client, sub.nextUrl, '打开注册邮箱后续页');
      setEmailCodeRequestedAtMs(rt, requestedAtMs);
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    throw new Error(`未支持的授权页面: ${cur}`);
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

export function executeProtocolV2FillLoginInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    return outcomeFromRegistrationLoginAction(rt, fillLoginInformationCore(rt, 'email_otp_validate'));
  } catch (err) {
    return outcomeFromRegistrationLoginAction(rt, actionError(err));
  }
}

export function executeProtocolV2FillRegistrationInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty');
    const page = authPageForUrl(cur);
    if (page === 'profile') {
      const profile = generateRegistrationProfile();
      const next = protocolSubmitRegistrationProfilePayload(
        rt,
        client,
        cur,
        fullNameOfProfile(profile),
        birthdateOfProfile(profile),
      );
      if (next.callbackUrl) {
        setRegistrationCallbackUrl(rt, next.callbackUrl);
        return outcomeFromRegistrationAction(rt, actionComplete());
      }
      if (pageIsRegistrationComplete(next.page) || pageRequiresPhoneVerification(next.page)) {
        return outcomeFromRegistrationAction(rt, actionComplete());
      }
      throw new Error(`提交注册资料后进入未支持页面: ${client.currentUrl()}`);
    }
    if (['registered', 'consent', 'workspace', 'add_phone', 'phone_verification'].includes(page)) {
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    if (page === 'callback') {
      setRegistrationCallbackUrl(rt, cur);
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    throw new Error(`未支持的注册信息页面: ${cur}`);
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

export function executeProtocolV2RegistrationSuccess(rt: OpenAIRuntimeSession): NodeOutcome {
  return protocolRegistrationSuccessOutcome(rt, { v2Finalizer: true });
}

// --- OAuth Authorization Nodes (Protocol) ---

function routeAuthorizationPage(rt: OpenAIRuntimeSession, rawUrl: string): ActionResult | undefined {
  let callback = '';
  try {
    callback = protocolCallbackUrlFromUrl(rawUrl, getOAuthState(rt));
  } catch (err) {
    if (openAIErrorNeedsOAuthRefresh(err)) {
      return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID, err instanceof Error ? err.message : String(err));
    }
    return actionError(err);
  }
  if (callback) {
    setOAuthCallbackUrlState(rt, callback);
    return actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING);
  }
  const page = authPageForUrl(rawUrl);
  if (page === 'registered') return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
  if (page === 'consent' || page === 'workspace') return actionComplete(OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED);
  if (page === 'add_phone' || page === 'phone_verification') return actionComplete(OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED);
  return undefined;
}

function routeAuthorizationEntryPage(rt: OpenAIRuntimeSession, rawUrl: string): ActionResult | undefined {
  const routed = routeAuthorizationPage(rt, rawUrl);
  if (routed) return routed;
  const page = authPageForUrl(rawUrl);
  if (page === 'email_input') return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED);
  if (['create_password', 'passwordless', 'email_verification', 'sso'].includes(page)) {
    return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED);
  }
  if (page === 'profile') return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED);
  if (page === 'callback_error') {
    const err = authErrorFromUrl(rawUrl, 'OAuth 授权') ?? new Error(`OAuth 授权返回错误: ${rawUrl.trim()}`);
    if (openAIErrorNeedsOAuthRefresh(err)) {
      return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID, err.message);
    }
    return actionError(err);
  }
  return undefined;
}

export function executeProtocolRefreshOAuthURL(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    rt.appendLog('info', '获取授权平台 OAuth 地址。');
    const platformConfig = platformApiConfigForTask(rt.task);
    const authRes = platformGenerateOAuthAuthURL(platformConfig as unknown as Record<string, unknown>);
    const rawAuthUrl = firstStr(authRes.authUrl, authRes.url);
    const parsed = new URL(rawAuthUrl);
    if (!parsed.protocol || !parsed.host) throw new Error('OAuth 地址无效');
    const authUrl = parsed.toString();
    const state = firstStr(authRes.state);
    if (!state) throw new Error('授权平台 OAuth state is empty');
    const sessionId = firstStr(authRes.sessionId);
    setOAuthAuthorizationContext(rt, authUrl, sessionId, state);

    rt.appendLog('info', '打开授权平台 OAuth 地址。');
    const resp = client.document(authUrl);
    protocolRequireOK(resp, '打开授权平台 OAuth 地址');
    const cur = client.currentUrl().trim() || resp.finalUrl.trim();
    const routed = routeAuthorizationEntryPage(rt, cur);
    if (routed) return outcomeFromAction(rt, routed);
    if (authPageForUrl(cur) !== 'choose_account') {
      throw new Error(`不支持的 OAuth 页面: ${cur}`);
    }
    return outcomeFromAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAction(rt, actionError(err));
  }
}

export function executeProtocolSelectAuthorizationAccount(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const email = runtimeAccountEmail(rt);
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty, open OAuth address first');
    rt.appendLog('info', '检查授权账号页面。');
    const page = authPageForUrl(cur);
    const routed = routeAuthorizationEntryPage(rt, cur);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    if (page !== 'choose_account') throw new Error(`不支持的 OAuth 页面: ${cur}`);

    const choice = protocolSubmitAccountChoice(rt, client, cur, email);
    if (!choice.reused) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED));
    }
    rt.appendLog('info', '账号选择页复用目标账号。');
    protocolNavigateAndRequireOk(client, choice.nextUrl, '打开账号选择后续页');
    const nextRouted = routeAuthorizationEntryPage(rt, client.currentUrl());
    if (nextRouted) return outcomeFromRoutedAction(rt, nextRouted);
    throw new Error(`不支持的 OAuth 页面: ${client.currentUrl()}`);
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

export function executeProtocolSubmitAuthorizationEmail(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const email = runtimeAccountEmail(rt);
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty, open OAuth address first');
    const page = authPageForUrl(cur);
    const routed = routeAuthorizationPage(rt, cur);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    if (page !== 'email_input' && page !== 'choose_account') {
      throw new Error(`授权邮箱提交入口未激活: ${cur}`);
    }

    let nextUrl = '';
    let requestedAtMs = 0;
    if (!taskUsesSSOLogin(rt.task)) {
      rt.appendLog('info', `提交授权邮箱:${email}。`);
      const res = protocolSubmitAuthorizeContinue(client, email, cur);
      nextUrl = res.nextUrl;
      requestedAtMs = res.requestedAtMs;
    } else {
      const acc = runtimeAccount(rt);
      const login = ssoLoginForTask(rt.task, acc);
      rt.appendLog('info', `提交 SSO 授权账号:${email}。`);
      const sentinel = fetchAuthSentinelTokensForPurpose(client, 'authorize_continue');
      const targetUrl = protocolAuthUrl('/api/accounts/authorize/continue');
      const headers = authXHRHeaders(client, targetUrl, cur, 'application/json', 'application/json');
      sentinel.applyHeaders(headers);
      const did = ensureProtocolDeviceId(client);
      if (did) headers['OAI-Device-ID'] = did;
      const resp = protocolPostJson(
        client,
        targetUrl,
        cur,
        { username: { kind: 'email', value: email.trim() } },
        headers,
      );
      const loc = resp.header('Location').trim();
      let pageType = '';
      if (loc) {
        nextUrl = resolveUrl(resp.finalUrl, loc);
      } else {
        protocolRequireOK(resp, '提交 SSO 授权账号');
        const p = resp.jsonObject();
        nextUrl = ssoNextUrlFromPayload(p);
        pageType = firstStr(asRec(p.page)?.type);
      }
      if (nextUrl && (pageType === 'sso' || urlPathEquals(nextUrl, '/sso'))) {
        nextUrl = protocolCompleteOpenAISSO(rt, client, email, login, nextUrl);
      } else if (nextUrl && (pageType === 'external_url' || urlIsExternalSSO(nextUrl))) {
        nextUrl = protocolCompleteExternalSSO(rt, client, email, login, nextUrl);
      }
      if (!nextUrl) throw new Error('提交 SSO 授权账号后未返回下一页');
    }

    if (requestedAtMs > 0) setEmailCodeRequestedAtMs(rt, requestedAtMs);
    protocolNavigateAndRequireOk(client, nextUrl, '打开授权邮箱后续页');
    const nextRouted = routeAuthorizationEntryPage(rt, client.currentUrl());
    if (nextRouted) return outcomeFromRoutedAction(rt, nextRouted);
    throw new Error(`提交授权邮箱后进入未支持页面: ${client.currentUrl()}`);
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

export function executeProtocolFillAuthorizationLogin(rt: OpenAIRuntimeSession): NodeOutcome {
  let result: ActionResult;
  try {
    const client = rt.requireProtocolClient();
    let finalRes: ActionResult | undefined;
    for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
      const cur = client.currentUrl().trim();
      if (!cur) throw new Error('protocol client current URL is empty');
      const routed = routeAuthorizationPage(rt, cur);
      if (routed) {
        finalRes = routed;
        break;
      }
      const page = authPageForUrl(cur);
      if (page === 'email_input') throw new Error(`授权邮箱未提交: ${cur}`);
      if (page === 'sso') {
        protocolCompleteSSO(rt, client, cur);
        continue;
      }
      if (page === 'create_password' || page === 'passwordless' || page === 'email_verification') {
        const next =
          page === 'create_password'
            ? protocolSubmitCreatePassword(rt, client, cur)
            : page === 'passwordless'
              ? protocolSendPasswordlessOTP(rt, client, cur)
              : protocolSubmitEmailVerificationCode(rt, client, cur);
        if (next.oauthCallbackUrl) {
          finalRes = actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING);
          break;
        }
        if (next.requestedAtMs > 0) setEmailCodeRequestedAtMs(rt, next.requestedAtMs);
        if (next.callbackUrl) {
          rt.appendLog('info', '打开授权登录回调地址。');
          protocolOpenChatGPTAuthCallback(client, next.callbackUrl, '授权登录回调');
          finalRes = actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
          break;
        }
        continue;
      }
      if (page === 'profile') {
        finalRes = actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED);
        break;
      }
      if (page === 'callback_error') {
        const err = authErrorFromUrl(cur, '授权回调') ?? new Error(`授权回调返回错误: ${cur}`);
        if (openAIErrorNeedsOAuthRefresh(err)) {
          finalRes = actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID, err.message);
          break;
        }
        throw err;
      }
      throw new Error(`未支持的授权页面: ${cur}`);
    }
    result = finalRes ?? actionError(new Error('授权登录信息节点超过最大处理步数'));
  } catch (err) {
    result = actionError(err);
  }
  if (result.status === 'complete' && result.signal === OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED) {
    try {
      setUnknownPhoneBindingAsUnbound(rt);
    } catch (err) {
      result = actionError(err);
    }
  }
  return outcomeFromRoutedAction(rt, result);
}

export function executeProtocolFillAuthorizationRegistration(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.requireProtocolClient();
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty');
    const routed = routeAuthorizationPage(rt, cur);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    if (authPageForUrl(cur) !== 'profile') {
      throw new Error(`未支持的授权注册信息页面: ${cur}`);
    }
    const acc = runtimeAccount(rt);
    const next = protocolSubmitRegistrationProfilePayload(
      rt,
      client,
      cur,
      protocolDisplayName(),
      PROTOCOL_DEFAULT_BIRTHDATE,
    );
    if (next.oauthCallbackUrl) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING));
    }
    if (next.callbackUrl) {
      rt.appendLog('info', '打开授权登录回调地址。');
      protocolOpenChatGPTAuthCallback(client, next.callbackUrl, '授权登录回调');
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
    }
    const postRouted = routeAuthorizationPage(rt, client.currentUrl());
    if (postRouted) return outcomeFromRoutedAction(rt, postRouted);
    if (pageRequiresPhoneVerification(next.page)) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED));
    }
    if (pageIsRegistrationComplete(next.page)) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
    }
    throw new Error(`OAuth 补充资料后进入未支持页面: ${client.currentUrl()}`);
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

export function executeProtocolConfirmOAuthWorkspace(rt: OpenAIRuntimeSession): NodeOutcome {
  let result: ActionResult;
  try {
    const client = rt.requireProtocolClient();
    const cur = client.currentUrl().trim();
    if (!cur) throw new Error('protocol client current URL is empty');
    const expected = getOAuthState(rt);
    if (expected) {
      const cb = protocolCallbackUrlFromUrl(cur, expected);
      if (cb) {
        return outcomeFromConfirmedOAuthWorkspace(rt, actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING));
      }
    }
    const page = authPageForUrl(cur);
    if (page !== 'consent' && page !== 'workspace') {
      throw new Error(`OAuth 当前页面不是确认页或工作区页: ${cur}`);
    }
    const resp = client.document(cur);
    try {
      protocolRequireOK(resp, '打开 OAuth 工作区确认页');
    } catch (err) {
      if (openAIErrorNeedsOAuthRefresh(err)) {
        return outcomeFromConfirmedOAuthWorkspace(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
      }
      throw err;
    }
    const options = protocolWorkspaceOptions(resp.text());
    storePersonalWorkspaceFromOptions(rt, options);
    const selection = selectOAuthWorkspaceWithDirectId(rt, options, true);
    if (selection.total > 0) setOAuthWorkspaceTotal(rt, selection.total);
    rt.appendLog('info', selection.label ? `提交 OAuth 工作区确认:${selection.label}。` : '提交 OAuth 工作区确认。');

    let nextUrl = '';
    try {
      nextUrl = protocolSelectWorkspace(client, resp.finalUrl, selection.id);
    } catch (err) {
      if (openAIErrorNeedsOAuthRefresh(err)) {
        return outcomeFromConfirmedOAuthWorkspace(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
      }
      throw err;
    }
    if (selection.id) {
      setSelectedOAuthWorkspace(rt, selection.id, selection.name, selection.personal);
    }
    if (!nextUrl) throw new Error('OAuth 工作区确认后未返回下一页');

    // Follow redirects until callback URL
    let resolvedNext = nextUrl;
    let followed: ActionResult | undefined;
    for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
      const cb1 = protocolCallbackUrlFromUrl(resolvedNext, expected);
      if (cb1) {
        setOAuthCallbackUrlState(rt, cb1);
        followed = actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING);
        break;
      }
      const navResp = client.request({
        kind: 'document',
        method: 'GET',
        url: resolvedNext,
        followRedirects: false,
      });
      const cb2 = protocolCallbackUrlFromUrl(navResp.finalUrl, expected);
      if (cb2) {
        setOAuthCallbackUrlState(rt, cb2);
        followed = actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING);
        break;
      }
      const loc = navResp.header('Location').trim();
      if (loc) {
        resolvedNext = resolveUrl(navResp.finalUrl, loc);
        continue;
      }
      try {
        protocolRequireOK(navResp, '打开 OAuth 回调页');
      } catch (err) {
        if (openAIErrorNeedsOAuthRefresh(err)) {
          followed = actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
          break;
        }
        throw err;
      }
      throw new Error(`OAuth 工作区确认后未返回回调地址: ${navResp.finalUrl}`);
    }
    result = followed ?? actionError(new Error('OAuth 工作区确认后重定向次数过多'));
  } catch (err) {
    result = actionError(err);
  }
  return outcomeFromConfirmedOAuthWorkspace(rt, result);
}

export function executeProtocolPlatformCallbackVerification(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    let callbackUrl = getOAuthCallbackUrlState(rt);
    if (!callbackUrl) {
      const client = rt.getProtocolClient('default');
      if (client) callbackUrl = protocolCallbackUrlFromUrl(client.currentUrl(), getOAuthState(rt));
    }
    if (!callbackUrl) throw new Error('OAuth 回调地址为空');

    const email = runtimeAccountEmail(rt);
    const sessionId = getOAuthSessionId(rt);
    const platformConfig = platformApiConfigForTask(rt.task);
    const workspaceMode = workspaceModeForTask(rt.task);
    let resp: Record<string, unknown>;
    try {
      resp = platformExchangeOAuthCallback(platformConfig as unknown as Record<string, unknown>, {
        callbackUrl,
        sessionId,
        expectedState: getOAuthState(rt),
        accountEmail: email,
        workspaceMode,
      });
    } catch (err) {
      if (oauthCallbackRetryRequired(rt)) {
        return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
      }
      try {
        setAuthorizationStatus(rt, ACCOUNT_AUTHORIZATION_FAILED);
        rt.appendLog('info', '账号授权状态已更新为失败。');
      } catch (statusErr) {
        const res = actionError(
          new Error(`${err instanceof Error ? err.message : String(err)}; 更新授权状态失败: ${statusErr instanceof Error ? statusErr.message : String(statusErr)}`),
          true,
        );
        return outcomeFromRoutedAction(rt, res);
      }
      return outcomeFromRoutedAction(rt, actionError(err, true));
    }

    const platformAccountId = Number(resp.id ?? 0) || 0;
    setPlatformAccountId(rt, platformAccountId);
    clearOAuthCallbackRetry(rt);
    const cycleRequired = oauthWorkspaceCycleRequired(rt, rt.task);
    recordOAuthAuthorizationSuccess(rt);
    if (cycleRequired) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_WORKSPACE_CYCLE_DETECTED));
    }
    return outcomeFromRoutedAction(rt, actionComplete());
  } catch (err) {
    if (openAIErrorNeedsOAuthRefresh(err)) {
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
    }
    try {
      setAuthorizationStatus(rt, ACCOUNT_AUTHORIZATION_FAILED);
      rt.appendLog('info', '账号授权状态已更新为失败。');
    } catch {
      // preserve primary error
    }
    return outcomeFromRoutedAction(rt, actionError(err, true));
  }
}
