import { generateOAuthAuthURL, exchangeOAuthCallback } from '../platform_client.ts';
import type { NodeOutcome } from '@am/sdk';
import {
  type ControlNode,
  browserClearCookies,
  browserClick,
  browserExportWebSession,
  browserFillCode,
  browserFillFirst,
  browserGetHTML,
  browserGetState,
  browserGoBack,
  browserOpenURL,
  browserPageFetch,
  browserQueryElements,
  browserSelectOption,
  browserSetCookie,
  browserSubmitForm,
  runtimeSleep,
  smsAcquirePhone,
  smsEnabled,
  smsPrepareAdditionalCode,
  smsReportUsage,
  smsWaitCode,
} from '@am/compat';
import {
  ACCOUNT_AUTHORIZATION_FAILED,
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_EMPTY_ACCOUNT,
  ACCOUNT_REGISTRATION_INVALID,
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
  OPENAI_ERROR_CODE_PHONE_CODE_INVALID,
  OPENAI_ERROR_CODE_PHONE_MAX_USAGE,
  OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED,
  OPENAI_ERROR_CODE_PHONE_THROTTLED,
  OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED,
  OPENAI_INVALID_CODE_PATTERN,
  OPENAI_PHONE_BANNED_PATTERN,
  OPENAI_PHONE_MAX_USAGE_PATTERN,
  OPENAI_PHONE_THROTTLED_PATTERN,
  OpenAIPhoneReplacementRequiredError,
  openAIErrorCanReplacePhone,
  openAIErrorCanResendPhoneCode,
  openAIErrorNeedsOAuthRefresh,
  openAIErrorRejectsPhone,
  openAIErrorWithCode,
  openAIPhoneErrorFromBoundaryError,
  openAIRegistrationStatusError,
  openAIRegistrationStatusFromError,
} from '../errors.ts';
import {
  ageOfProfile,
  fullNameOfProfile,
  generateRegistrationProfile,
  registrationPassword,
} from '../identity.ts';
import { OpenAIProtocolClient } from '../protocol_client.ts';
import {
  type ActionResult,
  OpenAIRuntimeSession,
  PROTOCOL_MAX_AUTH_STEPS,
  accessTokenMatchesWorkspace,
  accountPersonalAccessToken,
  actionComplete,
  actionError,
  clearChatGPTSession,
  clearOAuthCallbackRetry,
  clearRegistrationCallbackUrl,
  completeRegistrationSuccessOutcome,
  getChatGPTLoggedIn,
  getChatGPTSession,
  getEmailCodeRequestedAtMs,
  getOAuthCallbackUrlState,
  getOAuthSessionId,
  getOAuthState,
  getPersonalWorkspaceId,
  getRegistrationCallbackUrl,
  getTargetWorkspaceSession,
  getWebSessionRestored,
  maskVerificationCode,
  oauthCallbackRetryRequired,
  oauthWorkspaceCycleRequired,
  outcomeFromAccountStatusAction,
  outcomeFromAction,
  outcomeFromConfirmedOAuthWorkspace,
  outcomeFromPhoneVerificationAction,
  outcomeFromRegistrationAction,
  outcomeFromRegistrationLoginAction,
  outcomeFromRoutedAction,
  authPlatformConfigForTask,
  recordOAuthAuthorizationSuccess,
  requirePersonalAccessToken,
  runtimeAccount,
  runtimeAccountEmail,
  sessionAccessToken,
  sessionPersonalWorkspaceId,
  setAuthorizationStatus,
  setChatGPTLoggedIn,
  setChatGPTSession,
  setEmailCodeRequestedAtMs,
  setJoinedWorkspace,
  setOAuthAuthorizationContext,
  setOAuthCallbackUrlState,
  setOAuthWorkspaceTotal,
  setPersonalWorkspaceId,
  setPlatformAccountId,
  setRegistrationCallbackUrl,
  setSelectedOAuthWorkspace,
  setTargetWorkspaceSession,
  setTeamCodexToken,
  setUnknownPhoneBindingAsUnbound,
  ssoLoginForTask,
  syncPhoneVerificationDisplay,
  taskUsesSSOLogin,
  workspaceModeForTask,
} from '../runtime.ts';
import {
  atOperationsRegistrationSuccessOutcome,
  executeIdentityAuthorizationWithRegister,
  executeK12Authorization,
  executeTeamAuthorization,
  extractTeamCodexToken,
  k12InviteKnownError,
  prepareATWithSession,
  registerAgentIdentityWithClient,
  targetWorkspaceIdForRuntime,
  teamCodexTokenRequestPayload,
  teamInviteUrl,
} from './at_operations.ts';
import {
  PROTOCOL_OPENAI_URL,
  type ProtocolAuthPage,
  type WorkspaceOption,
  type WorkspaceSelection,
  authErrorFromUrl,
  authPageForUrl,
  chatGPTAuthenticatedPage,
  isChatGPTHomeUrl,
  pageIsRegistrationComplete,
  protocolAuthUrl,
  protocolCallbackUrlFromUrl,
  protocolChatGPTUrl,
  protocolWorkspaceOptions,
  safeLogUrl,
  selectLoginWorkspace,
  selectOAuthWorkspaceWithDirectId,
  storeOAuthWorkspaceFromClientAuthSessionCookie,
  storePersonalWorkspaceFromOptions,
  urlIsChatGPTSessionCallback,
  urlPathEquals,
  validateExchangeWorkspaceSession,
  waitForEmailCode,
} from './protocol_auth.ts';
import { clientBootstrapStateFromHtml } from './protocol_html.ts';
import { persistFreeRefreshDays } from './free_refresh_days.ts';

// --- Constants & Selectors ---

export const BROWSER_TRANSITION_POLL_INTERVAL_MS = 700;
export const BROWSER_TRANSITION_RETRY_INTERVAL_MS = 5000;
export const BROWSER_TRANSITION_TIMEOUT_MS = 45_000;
export const BROWSER_PHONE_SUBMIT_RESULT_TIMEOUT_MS = 10_000;
export const BROWSER_FETCH_MAX_TEXT_LENGTH = 200_000;
export const BROWSER_CLIENT_BOOTSTRAP_HTML_MAX_LENGTH = 512 * 1024;
export const BROWSER_COOKIE_ONE_YEAR_SEC = 365 * 24 * 60 * 60;
export const BROWSER_REGISTRATION_EMAIL_ENTRY_MAX_STEPS = 4;

export const BROWSER_ACTION_SELECTOR =
  'button, a, [role="button"], [role="link"], input[type="button"], input[type="submit"]';
export const BROWSER_ACCOUNT_CHOICE_SELECTOR =
  'button[name="session_id"], [role="button"][name="session_id"], button[data-dd-action-name="Select existing session"], [role="button"][data-dd-action-name="Select existing session"]';
export const BROWSER_PROFILE_CONSENT_SELECTOR = 'label:has(input[name="allCheckboxes"]:not(:checked))';
export const BROWSER_WORKSPACE_RADIO = 'input[name="workspace_id"]';

export const BROWSER_REGISTRATION_EMAIL_SELECTORS = [
  '[data-mobile-auth-dialog] form[data-auth-provider="email"] input[name="login_hint"]',
  '[data-mobile-auth-dialog] input#mobile-auth-email',
  'input[name="email"]',
  'input[type="email"]',
  'input[autocomplete="email"]',
  'input[autocomplete="username"]',
];
export const BROWSER_EMAIL_SELECTORS = [
  ...BROWSER_REGISTRATION_EMAIL_SELECTORS,
  'input[name="username"]',
];
export const BROWSER_VERIFICATION_CODE_SELECTORS = [
  'input[name="code"]',
  'input[name="otp"]',
  'input[autocomplete="one-time-code"]',
  'input[type="text"][maxlength="6"]',
  'input[type="tel"][maxlength="6"]',
];
export const BROWSER_SPLIT_CODE_SELECTORS = ['input[maxlength="1"]'];
export const BROWSER_PASSWORD_SELECTORS = [
  'input[type="password"]',
  'input[name="password"]',
  'input[autocomplete="new-password"]',
  'input[autocomplete="current-password"]',
];
export const BROWSER_FIRST_NAME_SELECTORS = [
  'input[name="firstName"]',
  'input[name="given_name"]',
  'input[autocomplete="given-name"]',
];
export const BROWSER_LAST_NAME_SELECTORS = [
  'input[name="lastName"]',
  'input[name="family_name"]',
  'input[autocomplete="family-name"]',
];
export const BROWSER_FULL_NAME_SELECTORS = [
  'input[name="name"]',
  'input[name="fullName"]',
  'input[autocomplete="name"]',
];
export const BROWSER_BIRTH_YEAR_SELECTORS = [
  'input[name="year"]',
  '[role="spinbutton"][data-type="year"]',
];
export const BROWSER_BIRTH_MONTH_SELECTORS = [
  'select[name="month"]',
  'input[name="month"]',
  '[role="spinbutton"][data-type="month"]',
];
export const BROWSER_BIRTH_DAY_SELECTORS = [
  'input[name="day"]',
  '[role="spinbutton"][data-type="day"]',
];
export const BROWSER_AGE_SELECTORS = [
  'input[name="age"]',
  'input[type="number"][name="age"]',
  'input[inputmode="numeric"][name="age"]',
];
export const BROWSER_PHONE_SELECTORS = [
  'input#tel',
  'input[name="__reservedForPhoneNumberInput_tel"]',
  'input[autocomplete="tel"]',
  'input[type="tel"]',
];

// --- Regex Patterns ---

const SIGNUP_ACTION_RE =
  /^\s*(?:sign\s+up\s+for\s+free|sign\s*up|register|create\s+account|create\s*account|免费注册|立即注册|注册|無料でサインアップ|サインアップ|新規登録|登録する|登録|アカウントを作成|アカウント作成)\s*$/i;
const HOME_LOGIN_ACTION_RE = /^\s*(?:log\s*in|sign\s*in|登录|登陆|ログイン|サインイン)\s*$/i;
const EMAIL_LOGIN_ACTION_RE =
  /^\s*(?:继续使用(?:电子邮件地址|邮箱)登录|改用(?:电子邮件地址|邮箱)登录|continue\s+using\s+(?:an?\s+)?email(?:\s+address)?(?:\s+(?:to\s+)?(?:log\s*in|sign\s*in|sign\s*up))?|continue\s+with\s+email(?:\s+address)?|use\s+(?:an?\s+)?email(?:\s+address)?(?:\s+instead)?|sign\s*(?:in|up)\s+with\s+email|email\s+address|邮箱|电子邮件|(?:メールアドレス|メール|電子メール)(?:で|を使用して)?(?:続行|続ける|ログイン|サインイン|サインアップ)?|(?:続行|続ける|使用|ログイン|サインイン|サインアップ)(?:して)?(?:メールアドレス|メール|電子メール))\s*$/i;
const OTHER_ACCOUNT_ACTION_RE =
  /^\s*(?:another\s+account|different\s+account|other\s+account|use\s+(?:a\s+)?(?:different|another)(?:\s+account)?|sign\s*in\s+(?:with\s+)?(?:another|different)(?:\s+account)?|log\s*in\s+(?:with\s+)?(?:another|different)(?:\s+account)?|其他(?:帐户|账户|账号)|另一个(?:帐户|账户|账号)|別のアカウント)\s*$/i;
const SIGNUP_EMAIL_CONTINUE_RE = /^\s*(?:continue|next|submit|继续|下一步|続行|続ける|次へ|送信)\s*$/i;
const CONTINUE_ACTION_RE =
  /^\s*(?:continue|next|submit|log\s+in|sign\s+in|继续|下一步|提交|登录|送信|続行|続ける|次へ|ログイン|サインイン)\s*$/i;
const PASSWORD_SUBMIT_RE = /^\s*(?:继续|continue|submit|创建|続行|続ける|次へ|サインアップ|登録|作成|create)\s*$/i;
const PASSWORDLESS_CODE_RE =
  /^\s*(?:(?:sign\s*up|log\s*in|sign\s*in|continue)\s+with\s+(?:a\s+)?one[-\s]?time\s+code|使用一次性(?:验证码|代码)(?:注册|登录)|一次性(?:验证码|代码)(?:注册|登录)|ワンタイムコードで(?:登録|ログイン))\s*$/i;
const VERIFICATION_SUBMIT_RE =
  /^\s*(?:verify|confirm|submit|continue|确认|验证|继续|確認|認証|検証|続行|続ける|次へ|送信)\s*$/i;
const PROFILE_SUBMIT_RE =
  /^\s*(?:完成|创建|create|continue|finish(?:\s+creating\s+(?:your\s+)?account)?|done|agree|完了|作成|アカウント作成|アカウントを作成|続行|続ける|次へ|同意)\s*$/i;
const OAUTH_CONTINUE_RE =
  /^\s*(?:continue|next|authorize|allow|confirm|继续|下一步|授权|确认|続行|続ける|次へ|許可|承認)\s*$/i;
const PERSONAL_ACCOUNT_ACTION_RE =
  /^\s*(?:personal\s+account|个人(?:帐户|账户|账号|空间)|個人(?:帳戶|帳號|空間))\s*$/i;
const CREATE_PERSONAL_ACCOUNT_ACTION_RE =
  /^\s*(?:create\s+(?:a\s+)?personal\s+(?:account|workspace)|confirm\s+(?:a\s+)?personal\s+(?:account|workspace)|continue\s+with\s+(?:a\s+)?personal\s+(?:account|workspace)|创建个人(?:帐户|账户|账号|(?:工作)?空间)|确认个人(?:帐户|账户|账号|(?:工作)?空间)|使用个人(?:帐户|账户|账号|(?:工作)?空间)|個人(?:帳戶|帳號|空間)(?:を)?(?:作成|確認|使用))\s*$/i;
const RESEND_CODE_RE =
  /重新发送(?:验证码)?|再次发送(?:验证码)?|重发(?:验证码)?|未收到(?:验证码|邮件)|(?:コード|メール|確認コード|認証コード)(?:を)?再送信|再送信|新しい(?:コード|確認コード|認証コード)|届かない|受信していません|resend(?:\s+code)?|send\s+(?:a\s+)?new\s+code|send\s+(?:it\s+)?again|request\s+(?:a\s+)?new\s+code|didn'?t\s+receive/i;
const EMAIL_EXISTS_RE =
  /与此电子邮件地址相关联的帐户已存在|この(?:メールアドレス|メール|電子メール)(?:に関連付けられた)?アカウントは(?:既に|すでに)存在|メールアドレス.*(?:既に|すでに)存在|account\s+associated\s+with\s+this\s+email\s+address\s+already\s+exists|email\s+address.*already\s+exists|帐户已存在|账户已存在|アカウント.*存在/i;
const AUTH_ROUTE_ERROR_RE =
  /405\s+method\s+not\s+allowed|route\s+error|request\s+timeout|did\s+not\s+provide\s+an?\s+action|post\s+request\s+to\s+\/(?:email-verification|phone-verification)/i;
const ACCOUNT_BANNED_RE =
  /account_deactivated|account_disabled|account\s+suspended|account\s+banned|account\s+has\s+been\s+(?:deleted|deactivated|disabled)|you\s+do\s+not\s+have\s+an\s+account\s+because\s+it\s+has\s+been\s+deleted\s+or\s+deactivated|your\s+account\s+has\s+been\s+disabled|封禁|停用/i;
const ACCOUNT_MISSING_RE = /chatgpt_account_missing|未找到符合要求的\s*chatgpt\s*账户/i;
const AUTH_SESSION_EXPIRED_RE =
  /(?:login\s+)?session\s+(?:expired|has\s+expired|is\s+no\s+longer\s+valid)|会话(?:已)?(?:过期|失效)|登录会话已失效|セッション(?:の)?(?:有効期限切れ|期限切れ)/i;
const AUTH_TIMEOUT_TITLE_RE = /something\s+went\s+wrong|oops|糟糕|出错|問題が発生|エラー/i;
const AUTH_TIMEOUT_DETAIL_RE =
  /operation\s+timed\s+out|timed\s+out|failed\s+to\s+fetch|network\s+error|fetch\s+failed|请求超时|操作超时|タイムアウト|ネットワークエラー|取得に失敗/i;
const VERIFICATION_PAGE_RE =
  /检查您的收件箱|输入我们刚刚向|重新发送电子邮件|重新发送验证码|代码不正确|受信(?:トレイ|箱)を確認|(?:認証|確認)?コードを入力|送信した(?:認証|確認)?コード|メールで送信|再送信|email\s+verification|check\s+your\s+inbox|enter\s+the\s+code|we\s+just\s+sent|we\s+emailed|resend|验证码|收件箱|コード/i;
const PROFILE_PAGE_RE =
  /birth|birthday|date\s+of\s+birth|first\s+name|last\s+name|full\s+name|name|age|tell\s+us\s+about|生日|出生|出生日期|姓|名|全名|年龄|生年月日|氏名|名前/i;
const PROFILE_SUBMIT_ERROR_RE =
  /无法根据该信息创建帐户|请重试|アカウントを作成できません|アカウント作成に失敗|もう一度お試し|問題が発生しました|無効な(?:生年月日|誕生日|日付)|生年月日|誕生日|unable\s+to\s+create\s+(?:your\s+)?account|couldn'?t\s+create\s+(?:your\s+)?account|something\s+went\s+wrong|invalid\s+(?:birthday|birth|date)|生日|出生日期|注册资料异常/i;
const PASSWORD_PAGE_RE = /password|密码|パスワード/i;
const LOGIN_PAGE_RE =
  /(?:^|\b)(?:log\s*in|sign\s*in|continue\s+(?:with|using)\s+(?:email|chatgpt)|use\s+(?:an?\s+)?email|email\s+address)(?:\b|$)|登录|登陆|邮箱|电子邮件|ログイン|サインイン|メールアドレス|メール|電子メール/i;
const PHONE_REQUIRED_RE =
  /add[\s-]*(?:a\s+|your\s+)?phone|phone\s+number\s+required|add\s+your\s+phone\s+number|provide\s+(?:a\s+)?phone\s+number|verify\s+(?:your\s+)?phone|添加(?:手机|手机号|电话号码)|绑定(?:手机|手机号|电话号码)|验证(?:你的|您)?(?:手机|手机号|电话号码)|需要(?:手机|手机号|电话号码)|提供(?:手机|手机号|电话号码)|電話番号(?:を)?(?:追加|登録|確認|認証)|電話番号が必要|携帯(?:電話)?番号(?:を)?(?:追加|登録|確認|認証)/i;
const PHONE_CODE_PAGE_RE =
  /phone\s+verification|phone\s+code|sms|text\s+message|手机验证码|短信验证码|電話番号.*(?:確認|認証)|(?:確認|認証).*電話番号/i;
const OAUTH_CONSENT_RE =
  /使用\s*ChatGPT\s*登录到\s*Codex|ChatGPT\s*(?:を使用して|で)\s*Codex\s*(?:に)?(?:ログイン|サインイン)|Codex\s*(?:に)?(?:ログイン|サインイン)|認可|承認|sign\s+in\s+to\s+codex(?:\s+with\s+chatgpt)?|login\s+to\s+codex|log\s+in\s+to\s+codex|authorize|authorization|授权/i;
const OAUTH_WORKSPACE_RE =
  /select\s+a\s+workspace|workspace|选择一个工作空间|选择.*工作|工作区|工作空间|選択.*ワークスペース|ワークスペース.*選択/i;

// --- Types & Page Probe Helpers ---

export interface BrowserPageSnapshot {
  url: string;
  title: string;
  readyState: string;
  text: string;
  lowerText: string;
}

export interface BrowserPageProbe {
  snapshot: BrowserPageSnapshot;
  signupAction: boolean;
  emailInput: boolean;
  passwordInput: boolean;
  verificationCodeInput: boolean;
  splitVerificationCodeInput: boolean;
  firstNameInput: boolean;
  lastNameInput: boolean;
  fullNameInput: boolean;
  birthYearInput: boolean;
  birthMonthInput: boolean;
  birthDayInput: boolean;
  ageInput: boolean;
  phoneInput: boolean;
  homeLoginAction: boolean;
  loginEmailAction: boolean;
  accountChoiceAction: boolean;
  oauthAction: boolean;
  workspaceOptions: number;
}

interface ProbePlan {
  signupAction?: boolean;
  emailInput?: boolean;
  passwordInput?: boolean;
  verificationCodeInput?: boolean;
  splitVerificationCodeInput?: boolean;
  profileInput?: boolean;
  phoneInput?: boolean;
  homeLoginAction?: boolean;
  loginEmailAction?: boolean;
  accountChoiceAction?: boolean;
  oauthAction?: boolean;
  workspaceOptions?: boolean;
  fallbackToFull?: boolean;
}

interface QueriedElement {
  text?: string;
  value?: string;
  name?: string;
  attributes?: Record<string, string>;
}

function requireBrowserNode(rt: OpenAIRuntimeSession): ControlNode {
  const node = rt.browserNode();
  if (!node) throw new Error('browser control node is not initialized');
  return { ...node, id: String(node.id ?? node.nodeId ?? '') } as ControlNode;
}

function queryElementsList(node: ControlNode, query: Record<string, unknown>): QueriedElement[] {
  const raw = browserQueryElements(query, node) as unknown;
  if (Array.isArray(raw)) return raw as QueriedElement[];
  if (raw && typeof raw === 'object' && Array.isArray((raw as { elements?: unknown }).elements)) {
    return (raw as { elements: QueriedElement[] }).elements;
  }
  return [];
}

function hasTextElement(node: ControlNode, selector: string, pattern: RegExp): boolean {
  return (
    queryElementsList(node, {
      selector,
      pattern: pattern.source,
      visibleOnly: true,
      enabledOnly: true,
      max: 1,
    }).length > 0
  );
}

function hasAnyElement(node: ControlNode, selectors: string[], count = 1): boolean {
  return (
    queryElementsList(node, {
      selectors,
      visibleOnly: true,
      enabledOnly: true,
      max: count,
    }).length >= count
  );
}

function countElements(node: ControlNode, selector: string, max = 20): number {
  return queryElementsList(node, { selector, enabledOnly: true, max }).length;
}

function hasVerificationInput(p: BrowserPageProbe): boolean {
  return p.verificationCodeInput || p.splitVerificationCodeInput;
}

function isPasswordPage(p: BrowserPageProbe): boolean {
  return p.passwordInput || PASSWORD_PAGE_RE.test(p.snapshot.lowerText);
}

function isProfileForm(p: BrowserPageProbe): boolean {
  return (
    (p.firstNameInput && p.lastNameInput) ||
    (p.birthYearInput && (p.firstNameInput || p.lastNameInput)) ||
    (p.fullNameInput && (p.ageInput || (p.birthYearInput && p.birthMonthInput && p.birthDayInput)))
  );
}

function isPhonePage(p: BrowserPageProbe): boolean {
  return p.phoneInput || PHONE_REQUIRED_RE.test(p.snapshot.lowerText);
}

function isPhoneCodePage(p: BrowserPageProbe): boolean {
  return hasVerificationInput(p) && PHONE_CODE_PAGE_RE.test(p.snapshot.lowerText);
}

function isOAuthWorkspacePage(p: BrowserPageProbe): boolean {
  return p.workspaceOptions > 0 && OAUTH_WORKSPACE_RE.test(p.snapshot.lowerText);
}

function isAccountChoicePage(p: BrowserPageProbe): boolean {
  if (p.emailInput || isPasswordPage(p) || hasVerificationInput(p) || isPhonePage(p)) return false;
  return authPageForUrl(p.snapshot.url) === 'choose_account' || p.accountChoiceAction;
}

function isLoginEmailChoicePage(p: BrowserPageProbe): boolean {
  return p.loginEmailAction && !p.emailInput && !isPasswordPage(p) && !hasVerificationInput(p);
}

function isLoginEmailPage(p: BrowserPageProbe): boolean {
  return (
    p.emailInput &&
    LOGIN_PAGE_RE.test(p.snapshot.lowerText) &&
    !isPasswordPage(p) &&
    !hasVerificationInput(p)
  );
}

function isOAuthConsentPage(p: BrowserPageProbe): boolean {
  if (isAccountChoicePage(p) || isLoginEmailChoicePage(p) || isLoginEmailPage(p)) return false;
  return p.oauthAction && (OAUTH_CONSENT_RE.test(p.snapshot.lowerText) || isOAuthWorkspacePage(p));
}

function isRegistrationProfilePage(p: BrowserPageProbe): boolean {
  if (isOAuthConsentPage(p)) return false;
  if (isProfileForm(p)) return true;
  return authPageForUrl(p.snapshot.url) === 'profile' && PROFILE_PAGE_RE.test(p.snapshot.lowerText);
}

function isVerificationPage(p: BrowserPageProbe): boolean {
  return hasVerificationInput(p) && !isPhoneCodePage(p) && !isRegistrationProfilePage(p);
}

function isSignupEntryPage(p: BrowserPageProbe): boolean {
  if (!p.signupAction || p.emailInput || isPasswordPage(p) || hasVerificationInput(p) || isPhonePage(p)) {
    return false;
  }
  if (isAccountChoicePage(p) || isOAuthConsentPage(p) || isOAuthWorkspacePage(p)) return false;
  return true;
}

function probeHasSignals(p: BrowserPageProbe): boolean {
  return (
    p.signupAction ||
    p.emailInput ||
    p.passwordInput ||
    hasVerificationInput(p) ||
    p.firstNameInput ||
    p.lastNameInput ||
    p.fullNameInput ||
    p.birthYearInput ||
    p.birthMonthInput ||
    p.birthDayInput ||
    p.ageInput ||
    p.phoneInput ||
    p.homeLoginAction ||
    p.loginEmailAction ||
    p.accountChoiceAction ||
    p.oauthAction ||
    p.workspaceOptions > 0
  );
}

function isBrowserProbeChatGPTHome(p: BrowserPageProbe): boolean {
  return (
    isChatGPTHomeUrl(p.snapshot.url) &&
    !LOGIN_PAGE_RE.test(p.snapshot.lowerText) &&
    !p.signupAction &&
    !p.homeLoginAction &&
    !p.loginEmailAction &&
    !p.emailInput &&
    !p.passwordInput &&
    !hasVerificationInput(p) &&
    !p.phoneInput
  );
}

export function browserAuthPageForProbe(p: BrowserPageProbe): ProtocolAuthPage {
  try {
    if (protocolCallbackUrlFromUrl(p.snapshot.url, '')) return 'callback';
  } catch {
    // ignore state mismatch here; router catches it
  }
  const urlPage = authPageForUrl(p.snapshot.url);
  if (urlPage !== 'unknown' && (urlPage !== 'registered' || isBrowserProbeChatGPTHome(p))) {
    return urlPage;
  }
  if (isBrowserProbeChatGPTHome(p)) return 'registered';
  if (isAccountChoicePage(p)) return 'choose_account';
  if (isOAuthWorkspacePage(p)) return 'workspace';
  if (isOAuthConsentPage(p)) return 'consent';
  if (isPhoneCodePage(p)) return 'phone_verification';
  if (isPhonePage(p)) return 'add_phone';
  if (isRegistrationProfilePage(p)) return 'profile';
  if (isVerificationPage(p)) return 'email_verification';
  if (isPasswordPage(p)) return 'create_password';
  if (isLoginEmailChoicePage(p) || isLoginEmailPage(p) || p.emailInput) return 'email_input';
  return 'unknown';
}

function pageReady(p: BrowserPageProbe): boolean {
  if (!p.snapshot.url.trim()) return false;
  if (probeHasSignals(p)) return true;
  if (p.snapshot.readyState.trim().toLowerCase() === 'loading') return false;
  return Boolean(p.snapshot.title.trim() || p.snapshot.text.trim());
}

function probePlanForSnapshot(s: BrowserPageSnapshot): ProbePlan {
  const urlPage = authPageForUrl(s.url);
  switch (urlPage) {
    case 'registered':
      return { signupAction: true, emailInput: true, homeLoginAction: true };
    case 'email_input':
      return { emailInput: true, loginEmailAction: true };
    case 'create_password':
    case 'passwordless':
      return { passwordInput: true };
    case 'email_verification':
    case 'phone_verification':
      return { verificationCodeInput: true, splitVerificationCodeInput: true };
    case 'profile':
      return { profileInput: true };
    case 'choose_account':
      return { accountChoiceAction: true };
    case 'sso':
      return {
        emailInput: true,
        passwordInput: true,
        verificationCodeInput: true,
        splitVerificationCodeInput: true,
        oauthAction: true,
      };
    case 'add_phone':
      return { phoneInput: true };
    case 'consent':
      return { oauthAction: true };
    case 'workspace':
      return { oauthAction: true, workspaceOptions: true };
    case 'callback':
    case 'callback_error':
      return {};
  }
  if (OAUTH_WORKSPACE_RE.test(s.lowerText)) return { oauthAction: true, workspaceOptions: true, fallbackToFull: true };
  if (OAUTH_CONSENT_RE.test(s.lowerText)) return { oauthAction: true, fallbackToFull: true };
  if (PHONE_CODE_PAGE_RE.test(s.lowerText)) {
    return { verificationCodeInput: true, splitVerificationCodeInput: true, fallbackToFull: true };
  }
  if (PHONE_REQUIRED_RE.test(s.lowerText)) return { phoneInput: true, fallbackToFull: true };
  if (PROFILE_PAGE_RE.test(s.lowerText)) return { profileInput: true, fallbackToFull: true };
  if (VERIFICATION_PAGE_RE.test(s.lowerText)) {
    return { verificationCodeInput: true, splitVerificationCodeInput: true, fallbackToFull: true };
  }
  if (PASSWORD_PAGE_RE.test(s.lowerText)) return { passwordInput: true, fallbackToFull: true };
  if (LOGIN_PAGE_RE.test(s.lowerText)) {
    return { emailInput: true, homeLoginAction: true, loginEmailAction: true, fallbackToFull: true };
  }
  return {
    signupAction: true,
    emailInput: true,
    passwordInput: true,
    verificationCodeInput: true,
    splitVerificationCodeInput: true,
    profileInput: true,
    phoneInput: true,
    homeLoginAction: true,
    loginEmailAction: true,
    accountChoiceAction: true,
    oauthAction: true,
    workspaceOptions: true,
  };
}

function applyProbePlan(node: ControlNode, p: BrowserPageProbe, plan: ProbePlan): void {
  if (plan.signupAction) p.signupAction = hasTextElement(node, BROWSER_ACTION_SELECTOR, SIGNUP_ACTION_RE);
  if (plan.emailInput) p.emailInput = hasAnyElement(node, BROWSER_EMAIL_SELECTORS, 1);
  if (plan.passwordInput) p.passwordInput = hasAnyElement(node, BROWSER_PASSWORD_SELECTORS, 1);
  if (plan.verificationCodeInput) {
    p.verificationCodeInput = hasAnyElement(node, BROWSER_VERIFICATION_CODE_SELECTORS, 1);
  }
  if (plan.splitVerificationCodeInput) {
    p.splitVerificationCodeInput = hasAnyElement(node, BROWSER_SPLIT_CODE_SELECTORS, 6);
  }
  if (plan.profileInput) {
    p.firstNameInput = hasAnyElement(node, BROWSER_FIRST_NAME_SELECTORS, 1);
    p.lastNameInput = hasAnyElement(node, BROWSER_LAST_NAME_SELECTORS, 1);
    p.fullNameInput = hasAnyElement(node, BROWSER_FULL_NAME_SELECTORS, 1);
    p.birthYearInput = hasAnyElement(node, BROWSER_BIRTH_YEAR_SELECTORS, 1);
    p.birthMonthInput = hasAnyElement(node, BROWSER_BIRTH_MONTH_SELECTORS, 1);
    p.birthDayInput = hasAnyElement(node, BROWSER_BIRTH_DAY_SELECTORS, 1);
    p.ageInput = hasAnyElement(node, BROWSER_AGE_SELECTORS, 1);
  }
  if (plan.phoneInput) p.phoneInput = hasAnyElement(node, BROWSER_PHONE_SELECTORS, 1);
  if (plan.homeLoginAction) p.homeLoginAction = hasTextElement(node, BROWSER_ACTION_SELECTOR, HOME_LOGIN_ACTION_RE);
  if (plan.loginEmailAction) p.loginEmailAction = hasTextElement(node, BROWSER_ACTION_SELECTOR, EMAIL_LOGIN_ACTION_RE);
  if (plan.accountChoiceAction) p.accountChoiceAction = hasAnyElement(node, [BROWSER_ACCOUNT_CHOICE_SELECTOR], 1);
  if (plan.oauthAction) p.oauthAction = hasTextElement(node, BROWSER_ACTION_SELECTOR, OAUTH_CONTINUE_RE);
  if (plan.workspaceOptions) p.workspaceOptions = countElements(node, BROWSER_WORKSPACE_RADIO, 20);
}

export function probeBrowserPage(rt: OpenAIRuntimeSession): BrowserPageProbe {
  const node = requireBrowserNode(rt);
  let state: Record<string, unknown>;
  try {
    state = browserGetState(node) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`识别浏览器页面状态失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const url = String(state.url ?? '').trim();
  const title = String(state.title ?? '').trim();
  const readyState = String(state.readyState ?? state.ready_state ?? '').trim();
  const text = String(state.text ?? '').trim();
  const probe: BrowserPageProbe = {
    snapshot: {
      url,
      title,
      readyState,
      text,
      lowerText: `${url}\n${title}\n${text}`.toLowerCase(),
    },
    signupAction: false,
    emailInput: false,
    passwordInput: false,
    verificationCodeInput: false,
    splitVerificationCodeInput: false,
    firstNameInput: false,
    lastNameInput: false,
    fullNameInput: false,
    birthYearInput: false,
    birthMonthInput: false,
    birthDayInput: false,
    ageInput: false,
    phoneInput: false,
    homeLoginAction: false,
    loginEmailAction: false,
    accountChoiceAction: false,
    oauthAction: false,
    workspaceOptions: 0,
  };
  try {
    if (protocolCallbackUrlFromUrl(url, '')) return probe;
  } catch {
    // ignore
  }
  const plan = probePlanForSnapshot(probe.snapshot);
  applyProbePlan(node, probe, plan);
  if (plan.fallbackToFull && !probeHasSignals(probe)) {
    applyProbePlan(node, probe, {
      signupAction: true,
      emailInput: true,
      passwordInput: true,
      verificationCodeInput: true,
      splitVerificationCodeInput: true,
      profileInput: true,
      phoneInput: true,
      homeLoginAction: true,
      loginEmailAction: true,
      accountChoiceAction: true,
      oauthAction: true,
      workspaceOptions: true,
    });
  }
  return probe;
}

function detectBrowserPageError(snapshot: BrowserPageSnapshot): void {
  const lower = `${snapshot.url}\n${snapshot.title}\n${snapshot.text}`.toLowerCase();
  if (ACCOUNT_BANNED_RE.test(lower)) {
    throw openAIRegistrationStatusError(ACCOUNT_REGISTRATION_BANNED, '账号已封禁');
  }
  if (EMAIL_EXISTS_RE.test(lower)) {
    throw openAIRegistrationStatusError(ACCOUNT_REGISTRATION_INVALID, '注册邮箱已存在');
  }
  if (OPENAI_INVALID_CODE_PATTERN.test(lower)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_CODE_INVALID, '验证码错误');
  }
  if (ACCOUNT_MISSING_RE.test(lower)) {
    throw openAIRegistrationStatusError(ACCOUNT_REGISTRATION_EMPTY_ACCOUNT, '未找到符合要求的 ChatGPT 账户');
  }
  if (PROFILE_SUBMIT_ERROR_RE.test(lower) && PROFILE_PAGE_RE.test(lower)) {
    throw openAIRegistrationStatusError(ACCOUNT_REGISTRATION_INVALID, '注册资料异常');
  }
  if (AUTH_SESSION_EXPIRED_RE.test(lower)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED, '认证会话已过期');
  }
  if (AUTH_ROUTE_ERROR_RE.test(lower) || (AUTH_TIMEOUT_TITLE_RE.test(lower) && AUTH_TIMEOUT_DETAIL_RE.test(lower))) {
    throw new Error('认证页面异常');
  }
}

function detectBrowserPhonePageError(snapshot: BrowserPageSnapshot): void {
  const lower = `${snapshot.url}\n${snapshot.title}\n${snapshot.text}`.toLowerCase();
  if (OPENAI_PHONE_MAX_USAGE_PATTERN.test(lower)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_MAX_USAGE, '手机号达到使用上限');
  }
  if (OPENAI_PHONE_BANNED_PATTERN.test(lower)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED, '目标站无法向该手机号发送短信');
  }
  if (OPENAI_PHONE_THROTTLED_PATTERN.test(lower)) {
    throw openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_THROTTLED, '手机号短信请求被限流');
  }
  if (AUTH_ROUTE_ERROR_RE.test(lower) || (AUTH_TIMEOUT_TITLE_RE.test(lower) && AUTH_TIMEOUT_DETAIL_RE.test(lower))) {
    throw new Error('手机号验证页面异常');
  }
}

type TransitionDecision = 'pending' | 'reached' | 'retry_action';

function runBrowserTransition<T>(
  opts: { pollMs?: number; retryMs?: number; timeoutMs?: number },
  action: (() => void) | null,
  observe: () => T,
  decide: (obs: T) => TransitionDecision,
): { observation: T; matched: boolean } {
  const pollMs = opts.pollMs && opts.pollMs > 0 ? opts.pollMs : BROWSER_TRANSITION_POLL_INTERVAL_MS;
  const retryMs = opts.retryMs && opts.retryMs > 0 ? opts.retryMs : BROWSER_TRANSITION_RETRY_INTERVAL_MS;
  const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : BROWSER_TRANSITION_TIMEOUT_MS;
  const startMs = am.runtime.now().unixMs;
  const deadlineMs = startMs + timeoutMs;
  let nextRetryMs = startMs + retryMs;

  if (action) action();
  while (true) {
    const obs = observe();
    const decision = decide(obs);
    if (decision === 'reached') return { observation: obs, matched: true };
    const nowMs = am.runtime.now().unixMs;
    if (nowMs >= deadlineMs) return { observation: obs, matched: false };
    if (decision === 'retry_action' && action && nowMs >= nextRetryMs) {
      action();
      nextRetryMs = am.runtime.now().unixMs + retryMs;
    }
    runtimeSleep(Math.min(pollMs, Math.max(10, deadlineMs - am.runtime.now().unixMs)));
  }
}

function waitForBrowserProbe(
  rt: OpenAIRuntimeSession,
  timeoutMs: number,
  matches: (p: BrowserPageProbe) => boolean,
  observeFn?: () => BrowserPageProbe,
): BrowserPageProbe {
  const observe =
    observeFn ??
    (() => {
      const p = probeBrowserPage(rt);
      detectBrowserPageError(p.snapshot);
      return p;
    });
  const res = runBrowserTransition({ timeoutMs }, null, observe, (p) =>
    matches(p) ? 'reached' : 'pending',
  );
  if (!res.matched) {
    throw new Error(
      `等待浏览器页面状态超时: ${res.observation.snapshot.readyState} / ${res.observation.snapshot.url}`,
    );
  }
  return res.observation;
}

function browserOpenUrlUntilReady(rt: OpenAIRuntimeSession, rawUrl: string, action: string): BrowserPageProbe {
  const node = requireBrowserNode(rt);
  if (!rawUrl.trim()) throw new Error(`${action.trim()}地址为空`);
  const res = runBrowserTransition(
    { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
    () => {
      const r = browserOpenURL(rawUrl, node);
      if (r.url?.trim()) rt.appendLog('info', `当前地址:${r.url.trim()}。`);
    },
    () => {
      const p = probeBrowserPage(rt);
      detectBrowserPageError(p.snapshot);
      return p;
    },
    (p) => (pageReady(p) ? 'reached' : 'pending'),
  );
  if (!res.matched) {
    throw new Error(
      `等待浏览器页面状态超时: ${res.observation.snapshot.readyState} / ${res.observation.snapshot.url}`,
    );
  }
  return res.observation;
}

function logBrowserClick(rt: OpenAIRuntimeSession, label: string, result: unknown, el?: QueriedElement): void {
  const cleanLabel = label.trim().replace(/(?:输入框|按钮|表单)$/, '').trim() || '元素';
  const resText = String((result as { text?: string } | undefined)?.text ?? '').trim();
  const elText = String(el?.text ?? '').trim();
  const text = (resText || elText).replace(/\s+/g, ' ').trim();
  const shortText = text.length > 80 ? `${text.slice(0, 80)}...` : text;
  rt.appendLog(
    'info',
    `点击${cleanLabel}。匹配方式:text${shortText ? `，按钮文本:${shortText}` : ''}。`,
  );
}

function clickTextWithin(
  rt: OpenAIRuntimeSession,
  selector: string,
  pattern: RegExp,
  label: string,
  timeoutMs = BROWSER_TRANSITION_TIMEOUT_MS,
): void {
  const node = requireBrowserNode(rt);
  let snapshotEl: QueriedElement | undefined;
  const wait = runBrowserTransition(
    { timeoutMs },
    null,
    () =>
      queryElementsList(node, {
        selector,
        pattern: pattern.source,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      }),
    (els) => {
      if (els.length > 0) {
        snapshotEl = els[0];
        return 'reached';
      }
      return 'pending';
    },
  );
  if (!wait.matched) throw new Error(`等待${label.trim()}超时`);
  const result = browserClick({ selector, pattern: pattern.source, method: 'dom' }, node);
  logBrowserClick(rt, label, result, snapshotEl);
}

function clickActionAndWait(
  rt: OpenAIRuntimeSession,
  pattern: RegExp,
  label: string,
  matches: (p: BrowserPageProbe) => boolean,
  timeoutMs = BROWSER_TRANSITION_TIMEOUT_MS,
): BrowserPageProbe {
  const res = runBrowserTransition(
    { timeoutMs },
    () => clickTextWithin(rt, BROWSER_ACTION_SELECTOR, pattern, label, timeoutMs),
    () => {
      const p = probeBrowserPage(rt);
      detectBrowserPageError(p.snapshot);
      return p;
    },
    (p) => (matches(p) ? 'reached' : 'pending'),
  );
  if (!res.matched) {
    throw new Error(
      `等待浏览器页面状态超时: ${res.observation.snapshot.readyState} / ${res.observation.snapshot.url}`,
    );
  }
  return res.observation;
}

function clickTextAndWait(
  rt: OpenAIRuntimeSession,
  selector: string,
  pattern: RegExp,
  label: string,
  matches: (p: BrowserPageProbe) => boolean,
): BrowserPageProbe {
  const res = runBrowserTransition(
    { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
    () => clickTextWithin(rt, selector, pattern, label, BROWSER_TRANSITION_TIMEOUT_MS),
    () => {
      const p = probeBrowserPage(rt);
      detectBrowserPageError(p.snapshot);
      return p;
    },
    (p) => (matches(p) ? 'reached' : 'pending'),
  );
  if (!res.matched) {
    throw new Error(
      `等待浏览器页面状态超时: ${res.observation.snapshot.readyState} / ${res.observation.snapshot.url}`,
    );
  }
  return res.observation;
}

function clickActionIfPresent(rt: OpenAIRuntimeSession, pattern: RegExp, label: string): boolean {
  const node = requireBrowserNode(rt);
  const els = queryElementsList(node, {
    selector: BROWSER_ACTION_SELECTOR,
    pattern: pattern.source,
    visibleOnly: true,
    enabledOnly: true,
    max: 1,
  });
  if (els.length === 0) return false;
  const result = browserClick({ selector: BROWSER_ACTION_SELECTOR, pattern: pattern.source, method: 'dom' }, node);
  logBrowserClick(rt, label, result, els[0]);
  return true;
}

function fillFirstWhenReady(
  rt: OpenAIRuntimeSession,
  selectors: string[],
  value: string,
  label: string,
): void {
  const node = requireBrowserNode(rt);
  if (!value.trim()) throw new Error(`${label.trim()}内容为空`);
  const wait = runBrowserTransition(
    { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
    null,
    () => queryElementsList(node, { selectors, visibleOnly: true, enabledOnly: true, max: 1 }),
    (els) => (els.length > 0 ? 'reached' : 'pending'),
  );
  if (!wait.matched) throw new Error(`等待${label.trim()}超时`);
  browserFillFirst(selectors, value, node);
  const target = label.trim().replace(/(?:输入框|按钮|表单)$/, '').trim() || '元素';
  rt.appendLog('info', target.includes('邮箱') ? `输入${target}:${value.trim()}。` : `输入${target}。`);
}

function fillFirstIfPresent(rt: OpenAIRuntimeSession, selectors: string[], value: string): void {
  const node = requireBrowserNode(rt);
  if (!value.trim()) return;
  if (!hasAnyElement(node, selectors, 1)) return;
  browserFillFirst(selectors, value, node);
}

// --- Browser PageFetch & ChatGPT Session Helpers ---

function sameOrigin(urlA: string, urlB: string): boolean {
  try {
    const a = new URL(urlA.trim());
    const b = new URL(urlB.trim());
    return a.protocol.toLowerCase() === b.protocol.toLowerCase() && a.host.toLowerCase() === b.host.toLowerCase();
  } catch {
    return false;
  }
}

export function browserEnsureChatGPTPage(rt: OpenAIRuntimeSession): void {
  const node = requireBrowserNode(rt);
  const chatUrl = protocolChatGPTUrl('/');
  try {
    const st = browserGetState(node) as { url?: string };
    if (sameOrigin(String(st.url ?? ''), chatUrl)) return;
  } catch {
    // navigate to chatgpt
  }
  const r = browserOpenURL(chatUrl, node);
  if (r.url?.trim()) rt.appendLog('info', `当前地址:${r.url.trim()}。`);
}

interface PageFetchResp {
  status: number;
  statusText: string;
  text: string;
  json: Record<string, unknown>;
}

function execBrowserPageFetch(rt: OpenAIRuntimeSession, req: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: string;
}): PageFetchResp {
  const node = requireBrowserNode(rt);
  const raw = browserPageFetch(
    {
      url: req.url,
      method: req.method ?? 'GET',
      headers: req.headers,
      body: req.body,
      credentials: 'include',
      maxTextLength: BROWSER_FETCH_MAX_TEXT_LENGTH,
      ...(req.redirect ? { redirect: req.redirect } : {}),
      cookieHeaders: { 'OAI-Device-ID': 'oai-did' },
      languageHeader: 'OAI-Language',
    },
    node,
  ) as {
    status?: number;
    statusText?: string;
    text?: string;
    json?: Record<string, unknown>;
  };
  let parsedJson = raw.json && typeof raw.json === 'object' ? raw.json : {};
  const text = String(raw.text ?? '');
  if (Object.keys(parsedJson).length === 0 && text.trim().startsWith('{')) {
    try {
      parsedJson = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsedJson = {};
    }
  }
  return {
    status: Number(raw.status ?? 0),
    statusText: String(raw.statusText ?? ''),
    text,
    json: parsedJson,
  };
}

function requireFetchOk(resp: PageFetchResp, action: string): void {
  if (resp.status >= 200 && resp.status < 300) return;
  const preview = (resp.text.trim() || resp.statusText.trim()).slice(0, 300);
  throw new Error(preview ? `${action.trim()}失败: status=${resp.status} body=${preview}` : `${action.trim()}失败: status=${resp.status}`);
}

export function browserFetchChatGPTSession(rt: OpenAIRuntimeSession): Record<string, unknown> {
  browserEnsureChatGPTPage(rt);
  const resp = execBrowserPageFetch(rt, {
    url: protocolChatGPTUrl('/api/auth/session'),
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-OpenAI-Target-Path': '/api/auth/session',
      'X-OpenAI-Target-Route': '/api/auth/session',
    },
  });
  requireFetchOk(resp, '获取 ChatGPT session');
  if (Object.keys(resp.json).length === 0) throw new Error('ChatGPT session 响应不是 JSON');
  setChatGPTSession(rt, resp.json);
  const pid = sessionPersonalWorkspaceId(resp.json);
  if (pid) setPersonalWorkspaceId(rt, pid);
  setChatGPTLoggedIn(rt, true);
  return resp.json;
}

export function browserFetchWorkspaceSession(
  rt: OpenAIRuntimeSession,
  workspaceId: string,
  reason = 'setCurrentAccount',
  accessToken = '',
  accountId = '',
  action = '切换 ChatGPT 工作区',
): Record<string, unknown> {
  browserEnsureChatGPTPage(rt);
  const ws = workspaceId.trim();
  const r = reason.trim() || 'setCurrentAccount';
  const targetUrl = `${protocolChatGPTUrl('/api/auth/session')}?exchange_workspace_token=true&workspace_id=${encodeURIComponent(ws)}&reason=${encodeURIComponent(r)}`;
  const headers: Record<string, string> = {
    Accept: '*/*',
    'X-OpenAI-Target-Path': '/api/auth/session',
    'X-OpenAI-Target-Route': '/api/auth/session',
  };
  if (accessToken.trim()) headers.Authorization = `Bearer ${accessToken.trim()}`;
  if (accountId.trim()) headers['ChatGPT-Account-ID'] = accountId.trim();
  const resp = execBrowserPageFetch(rt, { url: targetUrl, method: 'GET', headers });
  requireFetchOk(resp, action);
  if (Object.keys(resp.json).length === 0) throw new Error(`${action}响应不是 JSON`);
  validateExchangeWorkspaceSession(resp.json, ws, action);
  return resp.json;
}

// --- Registration (Browser) ---

function browserRegistrationEntryUrl(): string {
  return `${protocolChatGPTUrl('/auth/login_with')}?callback_path=%2F&screen_hint=login_or_signup`;
}

function browserRegistrationOpenFromRestoredSession(rt: OpenAIRuntimeSession): ActionResult | undefined {
  if (!getWebSessionRestored(rt)) return undefined;
  try {
    const session = browserFetchChatGPTSession(rt);
    const at = sessionAccessToken(session);
    if (!at) throw new Error('ChatGPT session 响应缺少 accessToken');
    const resp = execBrowserPageFetch(rt, {
      url: protocolChatGPTUrl('/backend-api/accounts/optimized/check'),
      method: 'GET',
      headers: {
        Accept: '*/*',
        Authorization: `Bearer ${at.trim()}`,
        'X-OpenAI-Target-Path': '/backend-api/accounts/optimized/check',
        'X-OpenAI-Target-Route': '/backend-api/accounts/optimized/check',
      },
    });
    requireFetchOk(resp, '检查 ChatGPT 账号状态');
    setChatGPTLoggedIn(rt, true);
    rt.appendLog('info', '账号已登录。');
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  } catch {
    clearChatGPTSession(rt);
    rt.appendLog('info', '账号 Cookies 已恢复，但登录态已失效。');
    return undefined;
  }
}

export function executeBrowserOpenRegistration(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    rt.appendLog('info', 'SSO 登录无需注册，跳过注册阶段。');
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  const restored = browserRegistrationOpenFromRestoredSession(rt);
  if (restored) return outcomeFromAction(rt, restored);
  try {
    const node = requireBrowserNode(rt);
    rt.appendLog('info', '打开注册页。');
    const probe = browserOpenUrlUntilReady(rt, protocolChatGPTUrl('/'), '打开注册页');
    if (browserAuthPageForProbe(probe) === 'registered') {
      const html = browserGetHTML(BROWSER_CLIENT_BOOTSTRAP_HTML_MAX_LENGTH, node);
      const state = clientBootstrapStateFromHtml(html);
      if (state) {
        if (state.authStatus === 'logged_in') {
          const targetEmail = runtimeAccountEmail(rt);
          if (state.email.trim().toLowerCase() !== targetEmail.trim().toLowerCase()) {
            clearChatGPTSession(rt);
            browserClearCookies(protocolChatGPTUrl('/'), node);
            browserClearCookies(protocolAuthUrl('/'), node);
            rt.appendLog(
              'info',
              state.email.trim()
                ? `当前浏览器已登录其他账号:${state.email.trim()}，已清理账号 Cookies。`
                : '当前浏览器已登录其他账号，已清理账号 Cookies。',
            );
            rt.appendLog('info', '重新打开注册页。');
            browserOpenUrlUntilReady(rt, browserRegistrationEntryUrl(), '重新打开注册页');
            return outcomeFromAction(rt, actionComplete());
          }
          let sess = state.session;
          if (!sess || !sessionAccessToken(sess)) sess = browserFetchChatGPTSession(rt);
          setChatGPTSession(rt, sess);
          const pid = sessionPersonalWorkspaceId(sess);
          if (pid) setPersonalWorkspaceId(rt, pid);
          setChatGPTLoggedIn(rt, true);
          rt.appendLog('info', '账号已登录。');
          return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
        }
        if (state.authStatus === 'logged_out') clearChatGPTSession(rt);
      }
    }
    browserOpenUrlUntilReady(rt, browserRegistrationEntryUrl(), '打开注册页');
    return outcomeFromAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAction(rt, actionError(err));
  }
}

function browserRegistrationTerminalResult(rt: OpenAIRuntimeSession, p: BrowserPageProbe): ActionResult | undefined {
  const cur = p.snapshot.url.trim();
  if (urlIsChatGPTSessionCallback(cur)) {
    setRegistrationCallbackUrl(rt, cur);
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  }
  const page = browserAuthPageForProbe(p);
  if (page === 'consent' || page === 'workspace' || page === 'callback') {
    if (page === 'callback') setRegistrationCallbackUrl(rt, cur);
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  }
  if (page === 'add_phone' || page === 'phone_verification') {
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  }
  if (page === 'callback_error') {
    throw authErrorFromUrl(cur, '注册回调') ?? new Error(`注册回调返回错误: ${cur}`);
  }
  return undefined;
}

function browserDeactivatedWorkspacePage(p: BrowserPageProbe): boolean {
  if (p.snapshot.url.trim().toLowerCase().includes('/workspace/deactivated')) return true;
  return (
    p.snapshot.lowerText.includes('deactivated_workspace') ||
    p.snapshot.lowerText.includes('workspace has been deactivated') ||
    p.snapshot.lowerText.includes('workspace was deactivated') ||
    (p.snapshot.lowerText.includes('工作区') && p.snapshot.lowerText.includes('停用'))
  );
}

function browserRegistrationPageAfterEmail(p: BrowserPageProbe): boolean {
  const page = browserAuthPageForProbe(p);
  return (
    [
      'create_password',
      'passwordless',
      'email_verification',
      'profile',
      'add_phone',
      'phone_verification',
      'consent',
      'workspace',
      'callback',
      'callback_error',
    ].includes(page) || browserDeactivatedWorkspacePage(p)
  );
}

function browserRegistrationTerminalPage(p: BrowserPageProbe): boolean {
  if (urlIsChatGPTSessionCallback(p.snapshot.url)) return true;
  const page = browserAuthPageForProbe(p);
  return (
    ['consent', 'workspace', 'callback', 'add_phone', 'phone_verification', 'callback_error'].includes(page) ||
    browserDeactivatedWorkspacePage(p)
  );
}

function registrationEmailEntryAction(p: BrowserPageProbe): { pattern: RegExp; label: string; state: string } | undefined {
  if (isSignupEntryPage(p) || p.signupAction) {
    return { pattern: SIGNUP_ACTION_RE, label: '注册入口按钮', state: 'signup' };
  }
  if (p.homeLoginAction && isChatGPTHomeUrl(p.snapshot.url)) {
    return { pattern: HOME_LOGIN_ACTION_RE, label: '登录入口按钮', state: 'home-login' };
  }
  if (isLoginEmailChoicePage(p) || p.loginEmailAction) {
    return { pattern: EMAIL_LOGIN_ACTION_RE, label: '邮箱登录按钮', state: 'email-login' };
  }
  return undefined;
}

export function executeBrowserSubmitRegistrationEmail(rt: OpenAIRuntimeSession): NodeOutcome {
  if (taskUsesSSOLogin(rt.task)) {
    return outcomeFromAction(rt, actionComplete(OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED));
  }
  try {
    const email = runtimeAccountEmail(rt);
    const emailEntryReady = (p: BrowserPageProbe) =>
      pageReady(p) &&
      (browserRegistrationTerminalPage(p) ||
        browserRegistrationPageAfterEmail(p) ||
        isLoginEmailPage(p) ||
        p.emailInput);

    let probe = waitForBrowserProbe(
      rt,
      BROWSER_TRANSITION_TIMEOUT_MS,
      (p) => emailEntryReady(p) || Boolean(registrationEmailEntryAction(p)),
    );
    for (let step = 0; step < BROWSER_REGISTRATION_EMAIL_ENTRY_MAX_STEPS; step += 1) {
      if (emailEntryReady(probe)) break;
      const act = registrationEmailEntryAction(probe);
      if (!act) break;
      const res = runBrowserTransition(
        { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
        () => clickTextWithin(rt, BROWSER_ACTION_SELECTOR, act.pattern, act.label),
        () => {
          const p = probeBrowserPage(rt);
          detectBrowserPageError(p.snapshot);
          return p;
        },
        (next) => {
          if (emailEntryReady(next)) return 'reached';
          const nextState = registrationEmailEntryAction(next)?.state ?? '';
          return nextState && nextState !== act.state ? 'reached' : 'pending';
        },
      );
      if (!res.matched) throw new Error(`等待浏览器页面状态超时: ${res.observation.snapshot.readyState} / ${res.observation.snapshot.url}`);
      probe = res.observation;
    }
    if (!emailEntryReady(probe)) {
      throw new Error(probe.snapshot.url ? `注册邮箱输入框未出现: ${probe.snapshot.url}` : '注册邮箱输入框未出现');
    }

    const term = browserRegistrationTerminalResult(rt, probe);
    if (term) return outcomeFromRegistrationAction(rt, term);
    if (browserRegistrationPageAfterEmail(probe)) {
      return outcomeFromRegistrationAction(rt, actionComplete());
    }

    rt.appendLog('info', `提交注册邮箱:${email}。`);
    fillFirstWhenReady(rt, BROWSER_REGISTRATION_EMAIL_SELECTORS, email, '注册邮箱输入框');
    setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);

    const submitRes = runBrowserTransition(
      { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
      () => clickTextWithin(rt, BROWSER_ACTION_SELECTOR, SIGNUP_EMAIL_CONTINUE_RE, '继续按钮'),
      () => {
        const p = probeBrowserPage(rt);
        detectBrowserPageError(p.snapshot);
        return p;
      },
      (p) => {
        if (browserRegistrationTerminalPage(p) || browserRegistrationPageAfterEmail(p)) return 'reached';
        if (pageReady(p) && (isSignupEntryPage(p) || isLoginEmailChoicePage(p) || isLoginEmailPage(p) || p.emailInput)) {
          return 'retry_action';
        }
        return 'pending';
      },
    );
    if (!submitRes.matched) {
      throw new Error(`提交邮箱后页面跳转超时: ${submitRes.observation.snapshot.url}`);
    }
    const postTerm = browserRegistrationTerminalResult(rt, submitRes.observation);
    if (postTerm) return outcomeFromRegistrationAction(rt, postTerm);
    return outcomeFromRegistrationAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

function browserFillCodeAndSubmit(
  rt: OpenAIRuntimeSession,
  code: string,
  submitLabel: string,
  selectors: string[],
  onCompleteReady?: (p: BrowserPageProbe) => boolean,
): BrowserPageProbe {
  const node = requireBrowserNode(rt);
  if (!code.trim()) throw new Error('验证码为空');
  const wait = runBrowserTransition(
    { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
    null,
    () =>
      queryElementsList(node, {
        selectors: [...selectors, ...BROWSER_SPLIT_CODE_SELECTORS],
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      }),
    (els) => (els.length > 0 ? 'reached' : 'pending'),
  );
  if (!wait.matched) throw new Error('等待验证码输入框超时');
  browserFillCode(code, node);
  rt.appendLog('info', '输入验证码。');
  return clickActionAndWait(rt, VERIFICATION_SUBMIT_RE, submitLabel, (p) => {
    const page = browserAuthPageForProbe(p);
    if (page === 'email_verification' || page === 'phone_verification') {
      if (OPENAI_INVALID_CODE_PATTERN.test(p.snapshot.lowerText)) {
        throw openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_CODE_INVALID, '验证码错误');
      }
      return false;
    }
    if (onCompleteReady) return onCompleteReady(p);
    return pageReady(p);
  });
}

function browserSubmitEmailCode(
  rt: OpenAIRuntimeSession,
  purpose: string,
  ready?: (p: BrowserPageProbe) => boolean,
): BrowserPageProbe {
  const acc = runtimeAccount(rt);
  rt.appendProgressLog('email_code', 'info', '获取登录验证码。');
  const acctCfg = (rt.task.account ?? {}) as Record<string, unknown>;
  const timeoutSec = Number(acctCfg.emailCodeTimeoutSeconds ?? 120) || 120;
  const code = waitForEmailCode(rt, acc, getEmailCodeRequestedAtMs(rt), timeoutSec);
  const maskedCode = maskVerificationCode(code);
  rt.appendProgressLog('email_code', 'info', `获取登录验证码成功:${maskedCode}。`);
  try {
    const probe = browserFillCodeAndSubmit(
      rt,
      code,
      `${purpose}验证码提交按钮`,
      BROWSER_VERIFICATION_CODE_SELECTORS,
      ready,
    );
    rt.appendLog('info', `提交验证码:${maskedCode}，成功。`);
    return probe;
  } catch (err) {
    if (openAIRegistrationStatusFromError(err) === ACCOUNT_REGISTRATION_BANNED) {
      rt.appendLog('info', `提交验证码:${maskedCode}，成功。`);
    } else {
      rt.appendLog('info', `提交验证码:${maskedCode}，失败，${err instanceof Error ? err.message : String(err)}。`);
    }
    throw err;
  }
}

export function executeBrowserFillLoginInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
      const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => {
        if (!pageReady(p)) return false;
        if (browserRegistrationTerminalPage(p) || browserAuthPageForProbe(p) === 'registered') return true;
        const page = browserAuthPageForProbe(p);
        if (page === 'create_password' || page === 'passwordless') return isPasswordPage(p);
        if (page === 'email_verification') return isVerificationPage(p);
        if (page === 'profile') return isRegistrationProfilePage(p);
        return true;
      });
      if (browserRegistrationTerminalPage(probe)) {
        const term = browserRegistrationTerminalResult(rt, probe);
        if (term) return outcomeFromRegistrationLoginAction(rt, term);
      }
      if (browserAuthPageForProbe(probe) === 'registered') {
        return outcomeFromRegistrationLoginAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      const page = browserAuthPageForProbe(probe);
      if (page === 'create_password' || page === 'passwordless') {
        if (!isPasswordPage(probe)) throw new Error(`密码输入框未就绪: ${probe.snapshot.url}`);
        setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);
        clickActionAndWait(
          rt,
          PASSWORDLESS_CODE_RE,
          '邮箱验证码按钮',
          (p) => browserAuthPageForProbe(p) === 'email_verification' && isVerificationPage(p),
        );
      } else if (page === 'email_verification') {
        browserSubmitEmailCode(rt, '注册', (p) => {
          if (!pageReady(p)) return false;
          if (browserRegistrationTerminalPage(p)) return true;
          const nextPage = browserAuthPageForProbe(p);
          if (nextPage === 'profile') return isRegistrationProfilePage(p);
          if (nextPage === 'registered') return true;
          return false;
        });
      } else if (page === 'profile') {
        return outcomeFromRegistrationLoginAction(rt, actionComplete());
      } else {
        throw new Error(`未支持的登录信息页面: ${probe.snapshot.url}`);
      }
    }
    throw new Error('登录信息节点超过最大处理步数');
  } catch (err) {
    return outcomeFromRegistrationLoginAction(rt, actionError(err));
  }
}

function browserSubmitRegistrationProfile(rt: OpenAIRuntimeSession): BrowserPageProbe {
  const node = requireBrowserNode(rt);
  const profile = generateRegistrationProfile();
  let probe = waitForBrowserProbe(
    rt,
    BROWSER_TRANSITION_TIMEOUT_MS,
    (p) => pageReady(p) && (isProfileForm(p) || (browserAuthPageForProbe(p) === 'profile' && isRegistrationProfilePage(p))),
  );
  if (!isProfileForm(probe) && isRegistrationProfilePage(probe)) {
    probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => isProfileForm(p));
  }
  if (probe.fullNameInput && probe.ageInput) {
    fillFirstWhenReady(rt, BROWSER_FULL_NAME_SELECTORS, fullNameOfProfile(profile), '全名输入框');
    fillFirstWhenReady(rt, BROWSER_AGE_SELECTORS, ageOfProfile(profile), '年龄输入框');
  } else if (probe.fullNameInput && probe.birthYearInput && probe.birthMonthInput && probe.birthDayInput) {
    fillFirstWhenReady(rt, BROWSER_FULL_NAME_SELECTORS, fullNameOfProfile(profile), '全名输入框');
    fillFirstWhenReady(rt, BROWSER_BIRTH_YEAR_SELECTORS, profile.birthYear, '生日年份输入框');
    fillFirstWhenReady(rt, BROWSER_BIRTH_MONTH_SELECTORS, profile.birthMonth, '生日月份输入框');
    fillFirstWhenReady(rt, BROWSER_BIRTH_DAY_SELECTORS, profile.birthDay, '生日日期输入框');
  } else {
    fillFirstWhenReady(rt, BROWSER_FIRST_NAME_SELECTORS, profile.firstName, '名字输入框');
    fillFirstWhenReady(rt, BROWSER_LAST_NAME_SELECTORS, profile.lastName, '姓氏输入框');
    fillFirstWhenReady(rt, BROWSER_BIRTH_YEAR_SELECTORS, profile.birthYear, '生日年份输入框');
    fillFirstIfPresent(rt, BROWSER_BIRTH_MONTH_SELECTORS, profile.birthMonth);
    fillFirstIfPresent(rt, BROWSER_BIRTH_DAY_SELECTORS, profile.birthDay);
  }
  if (hasAnyElement(node, [BROWSER_PROFILE_CONSENT_SELECTOR], 1)) {
    browserClick({ selector: BROWSER_PROFILE_CONSENT_SELECTOR, method: 'dom' }, node);
    rt.appendLog('info', '勾选注册资料同意项。');
  }
  return clickActionAndWait(
    rt,
    PROFILE_SUBMIT_RE,
    '创建账号按钮',
    (next) => pageReady(next) && browserAuthPageForProbe(next) !== 'profile',
  );
}

export function executeBrowserFillRegistrationInformation(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => {
      if (!pageReady(p)) return false;
      if (browserRegistrationTerminalPage(p) || browserAuthPageForProbe(p) === 'registered') return true;
      return browserAuthPageForProbe(p) === 'profile' && isRegistrationProfilePage(p);
    });
    if (browserRegistrationTerminalPage(probe) || browserAuthPageForProbe(probe) === 'registered') {
      return outcomeFromRegistrationAction(rt, actionComplete());
    }
    if (browserAuthPageForProbe(probe) !== 'profile') {
      throw new Error(`未支持的注册信息页面: ${probe.snapshot.url}`);
    }
    browserSubmitRegistrationProfile(rt);
    return outcomeFromRegistrationAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromRegistrationAction(rt, actionError(err));
  }
}

// --- Registration Success (Browser) ---

export function isBrowserRegistrationSuccessLandingProbe(p: BrowserPageProbe): boolean {
  if (!pageReady(p)) return false;
  if (browserDeactivatedWorkspacePage(p)) return true;
  const page = browserAuthPageForProbe(p);
  if (
    pageIsRegistrationComplete(page) ||
    page === 'callback' ||
    page === 'callback_error' ||
    page === 'add_phone' ||
    page === 'phone_verification'
  ) {
    return true;
  }
  return chatGPTAuthenticatedPage(p.snapshot.url) && !isChatGPTHomeUrl(p.snapshot.url);
}

function ensureBrowserChatGPTSessionAccountData(rt: OpenAIRuntimeSession): void {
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
  if (rt.browserNode()) {
    browserFetchChatGPTSession(rt);
  }
}

export function executeBrowserRegistrationSuccess(rt: OpenAIRuntimeSession): NodeOutcome {
  return completeRegistrationSuccessOutcome(rt, {
    runLanding: (sessionRt) => {
      const cbUrl = getRegistrationCallbackUrl(sessionRt);
      if (cbUrl) {
        const urlErr = authErrorFromUrl(cbUrl, '注册回调');
        if (urlErr) throw urlErr;
        clearRegistrationCallbackUrl(sessionRt);
      }
      let probe: BrowserPageProbe | undefined;
      if (!cbUrl) {
        probe = waitForBrowserProbe(
          sessionRt,
          BROWSER_TRANSITION_TIMEOUT_MS,
          isBrowserRegistrationSuccessLandingProbe,
        );
        if (browserAuthPageForProbe(probe) === 'callback_error') {
          throw authErrorFromUrl(probe.snapshot.url, '注册回调') ?? new Error('注册回调返回错误');
        }
      }
      let signal = '';
      if (!getChatGPTLoggedIn(sessionRt)) {
        for (let step = 0; step < 4; step += 1) {
          if (!probe?.snapshot.url) probe = probeBrowserPage(sessionRt);
          const page = browserAuthPageForProbe(probe);
          if (browserDeactivatedWorkspacePage(probe)) {
            const matchesHome = (n: BrowserPageProbe) => pageReady(n) && browserAuthPageForProbe(n) === 'registered';
            if (clickActionIfPresent(sessionRt, PERSONAL_ACCOUNT_ACTION_RE, '个人空间选项')) {
              probe = waitForBrowserProbe(sessionRt, BROWSER_TRANSITION_TIMEOUT_MS, matchesHome);
              setChatGPTLoggedIn(sessionRt, true);
              continue;
            }
            if (clickActionIfPresent(sessionRt, CREATE_PERSONAL_ACCOUNT_ACTION_RE, '创建个人空间按钮')) {
              probe = waitForBrowserProbe(sessionRt, BROWSER_TRANSITION_TIMEOUT_MS, matchesHome);
              setChatGPTLoggedIn(sessionRt, true);
              continue;
            }
            throw new Error('停用工作区页面未找到个人空间操作');
          }
          if (page === 'workspace') {
            const node = requireBrowserNode(sessionRt);
            const html = browserGetHTML(BROWSER_FETCH_MAX_TEXT_LENGTH, node);
            const options = protocolWorkspaceOptions(html);
            storePersonalWorkspaceFromOptions(sessionRt, options);
            const { selection, mode } = selectLoginWorkspace(options);
            if (!selection.id) throw new Error('登录工作区选项缺少 workspace id');
            sessionRt.appendLog('info', `检测到工作区页面，选择登录工作区:${mode} ${selection.label}。`);
            if (selection.personal) setPersonalWorkspaceId(sessionRt, selection.id);
            const escaped = selection.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            const sel = `button[name="workspace_id"][value="${escaped}"],input[name="workspace_id"][value="${escaped}"]`;
            browserClick({ selector: sel, method: 'dom' }, node);
            probe = waitForBrowserProbe(sessionRt, BROWSER_TRANSITION_TIMEOUT_MS, (n) => {
              if (!pageReady(n)) return false;
              if (browserDeactivatedWorkspacePage(n)) return true;
              const np = browserAuthPageForProbe(n);
              return np !== 'workspace' && !urlPathEquals(n.snapshot.url, '/auth/login_with');
            });
            if (!browserDeactivatedWorkspacePage(probe)) {
              const np = browserAuthPageForProbe(probe);
              if (chatGPTAuthenticatedPage(probe.snapshot.url) || np === 'registered' || np === 'callback') {
                setChatGPTLoggedIn(sessionRt, true);
              }
            }
            continue;
          }
          if (
            pageReady(probe) &&
            (browserAuthPageForProbe(probe) === 'registered' || chatGPTAuthenticatedPage(probe.snapshot.url)) &&
            (probe.snapshot.lowerText.includes("you're all set") ||
              probe.snapshot.lowerText.includes('you’re all set') ||
              (probe.snapshot.lowerText.includes('by continuing') && probe.snapshot.lowerText.includes('continue')))
          ) {
            probe = clickActionAndWait(sessionRt, CONTINUE_ACTION_RE, 'ChatGPT 注册收尾 Continue 按钮', (n) => {
              if (!pageReady(n)) return false;
              if (n.snapshot.lowerText.includes("you're all set")) return false;
              return chatGPTAuthenticatedPage(n.snapshot.url) || browserAuthPageForProbe(n) === 'registered';
            });
            setChatGPTLoggedIn(sessionRt, true);
            continue;
          }
          if (page === 'add_phone' || page === 'phone_verification') {
            signal = OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED;
          }
          break;
        }
        if (!signal && !getChatGPTLoggedIn(sessionRt)) {
          const p = probe ? browserAuthPageForProbe(probe) : 'unknown';
          if (
            p === 'registered' ||
            (probe && chatGPTAuthenticatedPage(probe.snapshot.url) && !isChatGPTHomeUrl(probe.snapshot.url))
          ) {
            setChatGPTLoggedIn(sessionRt, true);
          } else if (p === 'callback') {
            const session = browserFetchChatGPTSession(sessionRt);
            if (!sessionAccessToken(session)) {
              setChatGPTLoggedIn(sessionRt, false);
              throw new Error('注册回调后未获得有效 ChatGPT 登录会话');
            }
          } else {
            throw new Error(`注册成功后落地页未识别: ${safeLogUrl(probe?.snapshot.url ?? '') || p}`);
          }
        }
      }
      return signal;
    },
    ensureSession: ensureBrowserChatGPTSessionAccountData,
    persistRefreshDays: persistFreeRefreshDays,
  });
}

// --- Phone Verification (Browser) ---

function browserPhoneCurrentPageResult(rt: OpenAIRuntimeSession, p: BrowserPageProbe): ActionResult | undefined {
  if (getOAuthState(rt)) {
    const routed = browserRouteAuthorizationPage(rt, p);
    if (routed && routed.signal !== OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED) return routed;
  }
  if (pageIsRegistrationComplete(browserAuthPageForProbe(p))) {
    return actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED);
  }
  return undefined;
}

export function executeBrowserPhoneVerification(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const smsCfg = (rt.task.sms ?? {}) as Record<string, unknown>;
    if (!smsCfg.enabled || !smsEnabled()) throw new Error('手机号验证需要启用短信配置');
    const node = requireBrowserNode(rt);

    while (true) {
      const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => {
        if (browserPhoneCurrentPageResult(rt, p)) return true;
        const page = browserAuthPageForProbe(p);
        if (page === 'add_phone' && p.snapshot.url && p.snapshot.readyState.toLowerCase() !== 'loading') return true;
        if (!pageReady(p)) return false;
        if (page === 'add_phone') return isPhonePage(p);
        if (page === 'phone_verification') return isPhoneCodePage(p) || hasVerificationInput(p);
        return false;
      });
      const existingResult = browserPhoneCurrentPageResult(rt, probe);
      if (existingResult) return outcomeFromPhoneVerificationAction(rt, existingResult);

      const lease = smsAcquirePhone();
      const leaseId = String(lease.leaseId ?? '').trim();
      const phoneNumber = String(lease.phoneNumber ?? '').trim();
      const countryCode = String(lease.countryCode ?? '').trim();
      const nationalNumber = String(lease.nationalNumber ?? '').trim();
      const e164Number = String(lease.e164Number ?? '').trim();
      const reused = Boolean(lease.reused);
      if (!phoneNumber) throw new Error('手机号为空');
      syncPhoneVerificationDisplay(phoneNumber, '');

      const reportFailure = (err: unknown) => {
        smsReportUsage(leaseId, openAIErrorRejectsPhone(err) ? 'rejected' : 'failure');
      };

      let nextProbe: BrowserPageProbe;
      try {
        if (!countryCode || !nationalNumber || !e164Number) {
          throw new Error('短信号码缺少国家代码、本地号码或 E.164 号码');
        }
        rt.appendProgressLog('sms_phone', 'info', `发送手机验证码。号码:${phoneNumber}`);
        const form = 'form[action="/add-phone"]';
        browserFillFirst(BROWSER_PHONE_SELECTORS, '', node);
        browserSelectOption({ selector: `${form} select`, value: countryCode, method: 'native' }, node);
        browserFillFirst(BROWSER_PHONE_SELECTORS, nationalNumber, node);
        browserClick({ selector: `${form} label:has(input[type="radio"][value="sms"])`, method: 'native' }, node);
        const verifyForm = runBrowserTransition(
          { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
          null,
          () =>
            queryElementsList(node, {
              selectors: [`${form} input[name="phoneNumber"]`, `${form} input[name="channel"]`],
              max: 2,
            }),
          (els) => {
            const pOk = els.some((e) => e.name === 'phoneNumber' && e.value === e164Number);
            const cOk = els.some((e) => e.name === 'channel' && e.value === 'sms');
            return pOk && cOk ? 'reached' : 'pending';
          },
        );
        if (!verifyForm.matched) throw new Error('手机号表单未接受完整号码或短信渠道');
        browserClick({ selector: `${form} button[type="submit"]`, method: 'native' }, node);

        const waitSubmit = runBrowserTransition(
          { timeoutMs: BROWSER_PHONE_SUBMIT_RESULT_TIMEOUT_MS },
          null,
          () => {
            const p = probeBrowserPage(rt);
            detectBrowserPhonePageError(p.snapshot);
            return p;
          },
          (p) => {
            const page = browserAuthPageForProbe(p);
            if (
              ['phone_verification', 'consent', 'workspace', 'callback', 'callback_error', 'registered'].includes(page)
            ) {
              return 'reached';
            }
            return 'pending';
          },
        );
        if (!waitSubmit.matched) {
          throw new Error(`发送手机验证码后仍停留在手机号填写页: ${waitSubmit.observation.snapshot.url}`);
        }
        nextProbe = waitSubmit.observation;
        rt.appendProgressLog('sms_phone', 'info', `发送手机验证码成功。号码:${phoneNumber}`);
      } catch (err) {
        const mapped = openAIPhoneErrorFromBoundaryError(err);
        rt.appendProgressLog('sms_phone', 'info', `发送手机验证码失败:${mapped instanceof Error ? mapped.message : String(mapped)}。号码:${phoneNumber}`);
        reportFailure(mapped);
        if (openAIErrorNeedsOAuthRefresh(mapped)) {
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
        }
        if (openAIErrorCanReplacePhone(mapped)) {
          browserGoBack(node);
          continue;
        }
        throw mapped;
      }

      if (browserAuthPageForProbe(nextProbe) === 'phone_verification') {
        try {
          while (true) {
            let code = '';
            try {
              const res = smsWaitCode(leaseId);
              code = String(res.code ?? '').trim();
            } catch (err) {
              if (String(err).toLowerCase().includes('timeout') && reused) {
                smsPrepareAdditionalCode(leaseId);
                clickActionIfPresent(rt, RESEND_CODE_RE, '重发验证码按钮');
                continue;
              }
              throw err;
            }
            if (!code) throw new Error('手机验证码为空');
            syncPhoneVerificationDisplay(phoneNumber, code);
            try {
              nextProbe = browserFillCodeAndSubmit(
                rt,
                code,
                '手机验证码提交按钮',
                BROWSER_VERIFICATION_CODE_SELECTORS,
              );
              break;
            } catch (err) {
              if (openAIErrorNeedsOAuthRefresh(err) || !openAIErrorCanResendPhoneCode(err)) throw err;
              smsPrepareAdditionalCode(leaseId);
              clickActionIfPresent(rt, RESEND_CODE_RE, '重发验证码按钮');
            }
          }
        } catch (err) {
          reportFailure(err);
          if (openAIErrorNeedsOAuthRefresh(err)) {
            return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
          }
          if (openAIErrorCanReplacePhone(err)) {
            browserGoBack(node);
            continue;
          }
          throw err;
        }
      }

      smsReportUsage(leaseId, 'success');
      if (getOAuthState(rt)) {
        const routed = browserRouteAuthorizationPage(rt, nextProbe);
        if (routed) return outcomeFromPhoneVerificationAction(rt, routed);
        const fp = browserAuthPageForProbe(nextProbe);
        if (fp === 'profile') {
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED));
        }
        if (['email_input', 'create_password', 'passwordless', 'email_verification', 'choose_account', 'sso'].includes(fp)) {
          return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED));
        }
      }
      if (pageIsRegistrationComplete(browserAuthPageForProbe(nextProbe))) {
        return outcomeFromPhoneVerificationAction(rt, actionComplete(OPENAI_SIGNAL_ACCOUNT_REGISTERED));
      }
      throw new Error(`手机号验证后进入未支持页面: ${nextProbe.snapshot.url}`);
    }
  } catch (err) {
    return outcomeFromPhoneVerificationAction(rt, actionError(err));
  }
}

// --- OAuth Authorization (Browser) ---

function browserRouteAuthorizationPage(rt: OpenAIRuntimeSession, p: BrowserPageProbe): ActionResult | undefined {
  if (urlIsChatGPTSessionCallback(p.snapshot.url)) {
    return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
  }
  try {
    const cb = protocolCallbackUrlFromUrl(p.snapshot.url, getOAuthState(rt));
    if (cb) {
      setOAuthCallbackUrlState(rt, cb);
      return actionComplete(OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING);
    }
  } catch (err) {
    if (openAIErrorNeedsOAuthRefresh(err)) return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
    return actionError(err);
  }
  const page = browserAuthPageForProbe(p);
  if (page === 'callback_error') {
    const err = authErrorFromUrl(p.snapshot.url, 'OAuth 授权') ?? new Error(`OAuth 授权返回错误: ${p.snapshot.url}`);
    return openAIErrorNeedsOAuthRefresh(err)
      ? actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID)
      : actionError(err);
  }
  if (page === 'registered') return actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID);
  if (page === 'consent' || page === 'workspace') return actionComplete(OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED);
  if (page === 'add_phone' || page === 'phone_verification') return actionComplete(OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED);
  return undefined;
}

function browserRouteAuthorizationEntryPage(rt: OpenAIRuntimeSession, p: BrowserPageProbe): ActionResult | undefined {
  const routed = browserRouteAuthorizationPage(rt, p);
  if (routed) return routed;
  const page = browserAuthPageForProbe(p);
  if (page === 'email_input') return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED);
  if (['create_password', 'passwordless', 'email_verification', 'sso'].includes(page)) {
    return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED);
  }
  if (page === 'profile') return actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED);
  return undefined;
}

function browserAuthEntryStageReady(rt: OpenAIRuntimeSession, p: BrowserPageProbe): boolean {
  if (!pageReady(p)) return false;
  if (urlIsChatGPTSessionCallback(p.snapshot.url)) return true;
  try {
    if (protocolCallbackUrlFromUrl(p.snapshot.url, getOAuthState(rt))) return true;
  } catch {
    return true;
  }
  const page = browserAuthPageForProbe(p);
  if (['registered', 'consent', 'workspace', 'add_phone', 'phone_verification', 'callback', 'callback_error'].includes(page)) {
    return true;
  }
  if (page === 'choose_account') return isAccountChoicePage(p);
  if (page === 'email_input') return p.emailInput || isLoginEmailChoicePage(p) || isLoginEmailPage(p);
  if (page === 'create_password' || page === 'passwordless') return isPasswordPage(p);
  if (page === 'email_verification') return isVerificationPage(p);
  if (page === 'profile') return isRegistrationProfilePage(p);
  if (page === 'sso') return pageReady(p) && (p.emailInput || p.passwordInput || hasVerificationInput(p) || p.oauthAction);
  return false;
}

export function executeBrowserRefreshOAuthURL(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    rt.appendLog('info', '获取授权平台 OAuth 地址。');
    const platformConfig = authPlatformConfigForTask(rt.task);
    const authRes = generateOAuthAuthURL(platformConfig);
    const authUrl = new URL(String(authRes.authUrl ?? '').trim()).toString();
    const state = String(authRes.state ?? '').trim();
    if (!state) throw new Error('授权平台 OAuth state is empty');
    setOAuthAuthorizationContext(rt, authUrl, String(authRes.sessionId ?? '').trim(), state);

    rt.appendLog('info', '打开授权平台 OAuth 地址。');
    browserOpenUrlUntilReady(rt, authUrl, '打开授权平台 OAuth 地址');
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => browserAuthEntryStageReady(rt, p));
    const routed = browserRouteAuthorizationEntryPage(rt, probe);
    if (routed) return outcomeFromAction(rt, routed);
    if (browserAuthPageForProbe(probe) !== 'choose_account') {
      throw new Error(`不支持的 OAuth 页面: ${probe.snapshot.url}`);
    }
    return outcomeFromAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAction(rt, actionError(err));
  }
}

export function executeBrowserSelectAuthorizationAccount(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const email = runtimeAccountEmail(rt);
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => browserAuthEntryStageReady(rt, p));
    const routed = browserRouteAuthorizationEntryPage(rt, probe);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    if (browserAuthPageForProbe(probe) !== 'choose_account') {
      throw new Error(`不支持的 OAuth 页面: ${probe.snapshot.url}`);
    }
    const node = requireBrowserNode(rt);
    const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cardPattern = new RegExp(escapedEmail);
    if (hasTextElement(node, BROWSER_ACCOUNT_CHOICE_SELECTOR, cardPattern)) {
      rt.appendLog('info', `选择授权账号:${email}。`);
      const next = clickTextAndWait(rt, BROWSER_ACCOUNT_CHOICE_SELECTOR, cardPattern, '授权账号卡', (p) =>
        browserAuthEntryStageReady(rt, p),
      );
      const nextRouted = browserRouteAuthorizationEntryPage(rt, next);
      if (nextRouted) return outcomeFromRoutedAction(rt, nextRouted);
      throw new Error(`不支持的 OAuth 页面: ${next.snapshot.url}`);
    }
    if (hasTextElement(node, BROWSER_ACTION_SELECTOR, OTHER_ACCOUNT_ACTION_RE)) {
      rt.appendLog('info', '切换到另一个授权账号。');
      clickActionAndWait(rt, OTHER_ACCOUNT_ACTION_RE, '另一个账号登录入口', (p) => {
        try {
          return new URL(p.snapshot.url).pathname.replace(/\/+$/, '') === '/log-in-or-create-account';
        } catch {
          return false;
        }
      });
      return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED));
    }
    throw new Error('账号选择页未找到目标账号或另一个账号登录入口');
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

export function executeBrowserSubmitAuthorizationEmail(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const email = runtimeAccountEmail(rt);
    const emailMatches = (p: BrowserPageProbe) => {
      if (browserAuthEntryStageReady(rt, p) && browserAuthPageForProbe(p) !== 'email_input') return true;
      return browserAuthPageForProbe(p) === 'email_input' && (p.emailInput || isLoginEmailPage(p));
    };
    const res = runBrowserTransition(
      { timeoutMs: BROWSER_TRANSITION_TIMEOUT_MS },
      () => {
        const cur = probeBrowserPage(rt);
        if (!emailMatches(cur) && (isLoginEmailChoicePage(cur) || cur.loginEmailAction)) {
          clickActionIfPresent(rt, EMAIL_LOGIN_ACTION_RE, '邮箱登录按钮');
        }
      },
      () => {
        const p = probeBrowserPage(rt);
        detectBrowserPageError(p.snapshot);
        return p;
      },
      (p) => {
        if (emailMatches(p)) return 'reached';
        if (isLoginEmailChoicePage(p) || p.loginEmailAction) return 'retry_action';
        return 'pending';
      },
    );
    if (!res.matched) throw new Error(`等待授权邮箱输入框超时: ${res.observation.snapshot.url}`);
    const probe = res.observation;
    const routed = browserRouteAuthorizationPage(rt, probe);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    const entryRouted = browserRouteAuthorizationEntryPage(rt, probe);
    if (entryRouted && entryRouted.signal !== OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED) {
      return outcomeFromRoutedAction(rt, entryRouted);
    }
    if (browserAuthPageForProbe(probe) !== 'email_input' || !probe.emailInput) {
      throw new Error(`授权邮箱提交入口未激活: ${probe.snapshot.url}`);
    }
    rt.appendLog('info', `提交授权邮箱:${email}。`);
    fillFirstWhenReady(rt, BROWSER_EMAIL_SELECTORS, email, '授权邮箱输入框');
    setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);
    const next = clickActionAndWait(rt, SIGNUP_EMAIL_CONTINUE_RE, '继续按钮', (p) =>
      browserAuthEntryStageReady(rt, p) && browserAuthPageForProbe(p) !== 'email_input',
    );
    const nextRouted = browserRouteAuthorizationEntryPage(rt, next);
    if (nextRouted) return outcomeFromRoutedAction(rt, nextRouted);
    throw new Error(`提交授权邮箱后进入未支持页面: ${next.snapshot.url}`);
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

function browserCompleteSSO(rt: OpenAIRuntimeSession): ActionResult | undefined {
  const acc = runtimeAccount(rt);
  const login = ssoLoginForTask(rt.task, acc);
  const email = String(acc.email ?? '').trim().toLowerCase();
  if (!email) throw new Error('SSO 账号邮箱必填');

  for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) =>
      browserAuthEntryStageReady(rt, p),
    );
    const routed = browserRouteAuthorizationPage(rt, probe);
    if (routed) return routed;
    if (browserAuthPageForProbe(probe) !== 'sso') return undefined;
    if (probe.emailInput) {
      rt.appendLog('info', `提交 SSO 授权账号:${email}。`);
      fillFirstWhenReady(rt, BROWSER_EMAIL_SELECTORS, email, 'SSO 邮箱输入框');
      clickActionAndWait(
        rt,
        CONTINUE_ACTION_RE,
        'SSO 继续按钮',
        (n) => !n.emailInput || browserAuthPageForProbe(n) !== 'sso',
      );
    } else if (login.method === OPENAI_SSO_LOGIN_AUTH_CODE && hasVerificationInput(probe)) {
      rt.appendLog('info', '使用授权码提交 SSO 表单。');
      browserFillCodeAndSubmit(rt, login.secret, 'SSO 授权码提交按钮', BROWSER_VERIFICATION_CODE_SELECTORS);
    } else if (login.method !== OPENAI_SSO_LOGIN_AUTH_CODE && probe.passwordInput) {
      rt.appendLog('info', '提交 SSO 密码。');
      fillFirstWhenReady(rt, BROWSER_PASSWORD_SELECTORS, login.secret, 'SSO 密码输入框');
      clickActionAndWait(
        rt,
        CONTINUE_ACTION_RE,
        'SSO 登录按钮',
        (n) => !n.passwordInput || browserAuthPageForProbe(n) !== 'sso',
      );
    } else if (probe.oauthAction) {
      clickActionAndWait(rt, OAUTH_CONTINUE_RE, 'SSO 继续按钮', (n) => browserAuthPageForProbe(n) !== 'sso');
    } else {
      throw new Error(`SSO 表单未识别: ${probe.snapshot.url}`);
    }
  }
  throw new Error('SSO 登录超过最大处理步数');
}

export function executeBrowserFillAuthorizationLogin(rt: OpenAIRuntimeSession): NodeOutcome {
  let result: ActionResult;
  try {
    let finalRes: ActionResult | undefined;
    for (let step = 0; step < PROTOCOL_MAX_AUTH_STEPS; step += 1) {
      const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => browserAuthEntryStageReady(rt, p));
      const routed = browserRouteAuthorizationPage(rt, probe);
      if (routed) {
        finalRes = routed;
        break;
      }
      const page = browserAuthPageForProbe(probe);
      if (page === 'email_input') {
        if (isLoginEmailChoicePage(probe)) {
          clickActionAndWait(rt, EMAIL_LOGIN_ACTION_RE, '邮箱登录按钮', (n) => browserAuthEntryStageReady(rt, n));
          continue;
        }
        throw new Error(`授权邮箱未提交: ${probe.snapshot.url}`);
      }
      if (page === 'choose_account') throw new Error(`OAuth 账号选择未处理: ${probe.snapshot.url}`);
      if (page === 'sso') {
        const ssoRes = browserCompleteSSO(rt);
        if (ssoRes) {
          finalRes = ssoRes;
          break;
        }
        continue;
      }
      if (page === 'create_password' || page === 'passwordless') {
        if (!isPasswordPage(probe)) throw new Error(`授权登录密码输入框未就绪: ${probe.snapshot.url}`);
        const acc = runtimeAccount(rt);
        const password = registrationPassword(String(acc.password ?? ''));
        fillFirstWhenReady(rt, BROWSER_PASSWORD_SELECTORS, password, '授权登录密码输入框');
        setEmailCodeRequestedAtMs(rt, am.runtime.now().unixMs);
        clickActionAndWait(rt, PASSWORD_SUBMIT_RE, '登录按钮', (n) => {
          const np = browserAuthPageForProbe(n);
          return (np !== 'create_password' && np !== 'passwordless') || !isPasswordPage(n);
        });
        continue;
      }
      if (page === 'email_verification') {
        const next = browserSubmitEmailCode(rt, '登录', (n) => browserAuthEntryStageReady(rt, n));
        const nextRouted = browserRouteAuthorizationPage(rt, next);
        if (nextRouted) {
          finalRes = nextRouted;
          break;
        }
        continue;
      }
      if (page === 'profile') {
        finalRes = actionComplete(OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED);
        break;
      }
      throw new Error(`不支持的 OAuth 页面: ${probe.snapshot.url}`);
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

export function executeBrowserFillAuthorizationRegistration(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => {
      if (!pageReady(p)) return false;
      if (browserAuthEntryStageReady(rt, p) && browserAuthPageForProbe(p) !== 'profile') return true;
      return browserAuthPageForProbe(p) === 'profile' && isRegistrationProfilePage(p);
    });
    const routed = browserRouteAuthorizationPage(rt, probe);
    if (routed) return outcomeFromRoutedAction(rt, routed);
    if (browserAuthPageForProbe(probe) !== 'profile') {
      throw new Error(`未支持的授权注册信息页面: ${probe.snapshot.url}`);
    }
    const next = browserSubmitRegistrationProfile(rt);
    const nextRouted = browserRouteAuthorizationPage(rt, next);
    if (nextRouted) return outcomeFromRoutedAction(rt, nextRouted);
    return outcomeFromRoutedAction(rt, actionComplete(OPENAI_SIGNAL_OAUTH_SESSION_INVALID));
  } catch (err) {
    return outcomeFromRoutedAction(rt, actionError(err));
  }
}

export function executeBrowserConfirmOAuthWorkspace(rt: OpenAIRuntimeSession): NodeOutcome {
  let result: ActionResult;
  try {
    const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) => {
      if (!pageReady(p)) return false;
      const page = browserAuthPageForProbe(p);
      if (page === 'consent') return isOAuthConsentPage(p);
      if (page === 'workspace') return isOAuthWorkspacePage(p);
      return ['callback', 'callback_error', 'registered', 'add_phone', 'phone_verification'].includes(page);
    });
    const routed = browserRouteAuthorizationPage(rt, probe);
    if (routed && routed.signal !== OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED) {
      return outcomeFromConfirmedOAuthWorkspace(rt, routed);
    }
    const page = browserAuthPageForProbe(probe);
    if (page !== 'consent' && page !== 'workspace') {
      throw new Error(`OAuth 当前页面不是确认页或工作区页: ${probe.snapshot.url}`);
    }

    const mode = workspaceModeForTask(rt.task);
    const node = requireBrowserNode(rt);
    const onWorkspacePage = page === 'workspace' || isOAuthWorkspacePage(probe);

    if (mode === 'direct_confirm') {
      const snap = browserExportWebSession(node) as { cookies?: Array<{ name?: string; value?: string }> };
      for (const c of snap.cookies ?? []) {
        if (String(c.name ?? '').toLowerCase() === 'oai-client-auth-session' && c.value) {
          storeOAuthWorkspaceFromClientAuthSessionCookie(rt, c.value);
        }
      }
      const pid = getPersonalWorkspaceId(rt);
      if (!pid) throw new Error('OAuth 登录会话缺少个人空间 ID');
      setSelectedOAuthWorkspace(rt, pid, '', true);
    } else if (onWorkspacePage) {
      const html = browserGetHTML(BROWSER_FETCH_MAX_TEXT_LENGTH, node);
      const options = protocolWorkspaceOptions(html);
      storePersonalWorkspaceFromOptions(rt, options);
      let selection: WorkspaceSelection;
      if (mode === 'all') {
        const done = rt.getStateInt('openai.oauth.workspace_done');
        const radios = queryElementsList(node, { selector: BROWSER_WORKSPACE_RADIO, enabledOnly: true, max: 100 });
        const total = radios.length;
        if (total > 0) {
          setOAuthWorkspaceTotal(rt, total);
          const idx = done >= 0 && done < total ? done : 0;
          const val = String(radios[idx].value ?? '').trim();
          const parsed = options.find((o) => o.id.toLowerCase() === val.toLowerCase());
          const escaped = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          browserClick({ selector: `${BROWSER_WORKSPACE_RADIO}[value="${escaped}"]`, method: 'dom' }, node);
          const isPers = parsed ? parsed.kind === 'personal' : val.toLowerCase() === getPersonalWorkspaceId(rt).toLowerCase();
          setSelectedOAuthWorkspace(rt, val, parsed?.text ?? String(radios[idx].text ?? ''), isPers);
          rt.appendLog('info', `选择 OAuth 工作区:${idx + 1}/${total}。`);
        } else {
          setOAuthWorkspaceTotal(rt, 1);
        }
      } else {
        selection = selectOAuthWorkspaceWithDirectId(rt, options, false);
        if (selection.total > 0) setOAuthWorkspaceTotal(rt, selection.total);
        if (selection.id) {
          rt.appendLog('info', selection.label ? `选择 OAuth 工作区:${selection.label}。` : '选择 OAuth 工作区。');
          const escaped = selection.id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          browserClick({ selector: `${BROWSER_WORKSPACE_RADIO}[value="${escaped}"]`, method: 'dom' }, node);
          setSelectedOAuthWorkspace(rt, selection.id, selection.name, selection.personal);
        }
      }
    }

    const next = clickActionAndWait(rt, OAUTH_CONTINUE_RE, 'OAuth 确认按钮', (p) => {
      if (!pageReady(p)) return false;
      try {
        if (protocolCallbackUrlFromUrl(p.snapshot.url, getOAuthState(rt))) return true;
      } catch {
        return true;
      }
      return ['callback', 'callback_error', 'registered', 'add_phone', 'phone_verification'].includes(
        browserAuthPageForProbe(p),
      );
    });
    const postRouted = browserRouteAuthorizationPage(rt, next);
    if (!postRouted) throw new Error(`OAuth 工作区确认后未返回回调地址: ${next.snapshot.url}`);
    result = postRouted;
  } catch (err) {
    result = actionError(err);
  }
  return outcomeFromConfirmedOAuthWorkspace(rt, result);
}

export function executeBrowserPlatformCallbackVerification(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    let callbackUrl = getOAuthCallbackUrlState(rt);
    if (!callbackUrl) {
      const probe = waitForBrowserProbe(rt, BROWSER_TRANSITION_TIMEOUT_MS, (p) =>
        Boolean(protocolCallbackUrlFromUrl(p.snapshot.url, getOAuthState(rt))),
      );
      callbackUrl = protocolCallbackUrlFromUrl(probe.snapshot.url, getOAuthState(rt));
    }
    if (!callbackUrl) throw new Error('OAuth 回调地址为空');
    const email = runtimeAccountEmail(rt);
    const sessionId = getOAuthSessionId(rt);
    const platformConfig = authPlatformConfigForTask(rt.task);
    const workspaceMode = workspaceModeForTask(rt.task);
    let resp: Record<string, unknown>;
    try {
      resp = exchangeOAuthCallback(platformConfig, {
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
      } catch {
        // ignore status update error
      }
      return outcomeFromRoutedAction(rt, actionError(err, true));
    }
    setPlatformAccountId(rt, Number(resp.id ?? 0) || 0);
    clearOAuthCallbackRetry(rt);
    recordOAuthAuthorizationSuccess(rt);
    const cycleRequired = oauthWorkspaceCycleRequired(rt, rt.task);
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
      // ignore
    }
    return outcomeFromRoutedAction(rt, actionError(err, true));
  }
}

// --- Browser AT Operations (PrepareAT, K12, Team, Identity) ---

export function executeBrowserATOperationsRegistrationSuccess(rt: OpenAIRuntimeSession): NodeOutcome {
  return atOperationsRegistrationSuccessOutcome(rt, executeBrowserRegistrationSuccess(rt));
}

export function executeBrowserPrepareAT(rt: OpenAIRuntimeSession): NodeOutcome {
  return prepareATWithSession(rt, false, (sessionRt) => browserFetchChatGPTSession(sessionRt));
}

export function executeBrowserK12Join(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const reqToken = requirePersonalAccessToken(rt);
    rt.appendLog('info', '请求加入指定K12工作区。');
    browserEnsureChatGPTPage(rt);
    const targetPath = `/backend-api/accounts/${workspaceId}/invites/request`;
    const resp = execBrowserPageFetch(rt, {
      url: protocolChatGPTUrl(targetPath),
      method: 'POST',
      headers: {
        Accept: '*/*',
        Authorization: `Bearer ${reqToken}`,
        'Content-Type': 'application/json',
        'X-OpenAI-Target-Path': targetPath,
        'X-OpenAI-Target-Route': '/backend-api/accounts/{account_id}/invites/request',
      },
      body: '{}',
    });
    if (resp.status < 200 || resp.status >= 300) {
      const known = k12InviteKnownError(resp.status);
      if (known) throw new Error(`请求K12工作区邀请失败: ${known}`);
      requireFetchOk(resp, '请求K12工作区邀请');
    }
    setJoinedWorkspace(rt, workspaceId, '');
    rt.appendLog('info', 'K12工作区加入请求已完成。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeBrowserK12Session(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const personalWsId = getPersonalWorkspaceId(rt);
    if (!personalWsId) throw new Error('运行数据缺少个人空间ID');
    const at = requirePersonalAccessToken(rt);
    const session = browserFetchWorkspaceSession(
      rt,
      workspaceId,
      'setCurrentAccount',
      at,
      personalWsId,
      '获取K12工作区 Session',
    );
    setTargetWorkspaceSession(rt, session);
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export const executeBrowserK12Authorization = executeK12Authorization;

export function executeBrowserTeamJoin(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const email = runtimeAccountEmail(rt);
    const token = requirePersonalAccessToken(rt);
    rt.appendLog('info', '请求加入指定 Team 工作区。');
    browserEnsureChatGPTPage(rt);
    const headers: Record<string, string> = {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Authorization: `Bearer ${token}`,
      'X-OpenAI-Target-Path': '/accept-invite',
      'X-OpenAI-Target-Route': '/accept-invite',
    };
    const pid = getPersonalWorkspaceId(rt);
    if (pid) headers['ChatGPT-Account-ID'] = pid;
    const resp = execBrowserPageFetch(rt, {
      url: teamInviteUrl(workspaceId, email),
      method: 'GET',
      headers,
      redirect: 'follow',
    });
    requireFetchOk(resp, '请求Team工作区邀请');
    setJoinedWorkspace(rt, workspaceId, 'Team');
    rt.appendLog('info', 'Team 工作区加入请求已完成。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeBrowserTeamSession(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const personalWsId = getPersonalWorkspaceId(rt);
    if (!personalWsId) throw new Error('运行数据缺少个人空间ID');
    const at = requirePersonalAccessToken(rt);
    const session = browserFetchWorkspaceSession(
      rt,
      workspaceId,
      'setCurrentAccount',
      at,
      personalWsId,
      '获取Team工作区 Session',
    );
    setTargetWorkspaceSession(rt, session);
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeBrowserTeamCreateCodexToken(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const session = getTargetWorkspaceSession(rt);
    if (!session) throw new Error('运行数据缺少指定工作区 Session');
    const workspaceAT = sessionAccessToken(session);
    if (!workspaceAT) throw new Error('指定工作区 Session 缺少 Access Token');
    browserEnsureChatGPTPage(rt);
    const resp = execBrowserPageFetch(rt, {
      url: protocolChatGPTUrl('/backend-api/wham/auth-credentials'),
      method: 'POST',
      headers: {
        Accept: '*/*',
        Authorization: `Bearer ${workspaceAT.trim()}`,
        'ChatGPT-Account-ID': workspaceId,
        'Content-Type': 'application/json',
        'X-OpenAI-Target-Path': '/backend-api/wham/auth-credentials',
        'X-OpenAI-Target-Route': '/backend-api/wham/auth-credentials',
      },
      body: JSON.stringify(teamCodexTokenRequestPayload()),
    });
    requireFetchOk(resp, '创建Team Codex Personal Access Token');
    const token = extractTeamCodexToken(resp.json);
    setTeamCodexToken(rt, token);
    rt.appendLog('info', 'Team Codex Personal Access Token 已创建。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export const executeBrowserTeamAuthorization = executeTeamAuthorization;

export function executeBrowserIdentityAuthorization(rt: OpenAIRuntimeSession): NodeOutcome {
  return executeIdentityAuthorizationWithRegister(rt, (sessionRt, token, publicKey) => {
    const proxyBinding = sessionRt.proxyBinding();
    const client = new OpenAIProtocolClient({
      role: 'identity_tmp',
      proxy: proxyBinding,
      persistToState: false,
    });
    try {
      return registerAgentIdentityWithClient(client, token, publicKey);
    } finally {
      client.syncAndClose();
    }
  });
}

// Keep unused imports clean or suppress unused helpers if not referenced externally
export { PROTOCOL_OPENAI_URL, browserSetCookie, browserSubmitForm };
