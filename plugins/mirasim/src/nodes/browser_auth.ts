import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type ControlNode,
  getString,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  setAccountPluginData,
} from '@am/compat';
import { finishMirasimLogin, startMirasimLogin } from '../platform_client.ts';
import {
  ACCOUNT_FIELD_ACCESS_TOKEN,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_DEVICE_PROFILE,
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_INVITE_STATUS,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REFRESH_TOKEN,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_TOKEN_UPDATED_AT,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  MIRASIM_AUTHORIZATION_AUTHORIZED,
  MIRASIM_AUTHORIZATION_UNAUTHORIZED,
  MIRASIM_INVITE_FILLED,
  MIRASIM_INVITE_UNFILLED,
  MIRASIM_REGISTRATION_FAILED,
  MIRASIM_REGISTRATION_REGISTERED,
  MODULE_SETTING_INVITE_CODE_FETCH_ENABLED,
  MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED,
  TASK_TYPE_MIRASIM,
} from '../contract.ts';
import { executionRangeFromConfig, platformAPIOrigin } from '../config.ts';
import { waitForEmailCode } from '../email.ts';
import {
  MIRASIM_BYO_TURN_HARD_MAX,
  MIRASIM_BYO_TURN_MIN,
  MIRASIM_SITE_BASE_URL,
  type MirasimInviteRewardStatus,
  type MirasimProtocolClient,
  assertMirasimMeMatches,
  mirasimAppSigninCallback,
  mirasimAppSigninCode,
  mirasimAppSigninParameters,
  mirasimBackfillInvite,
  mirasimClientSignin,
  mirasimCreatePermanentAccessToken,
  mirasimDeviceHashFromId,
  mirasimExtractOwnInviteCode,
  mirasimGenerateDeviceProfile,
  mirasimHasInviter,
  mirasimInviteCode,
  mirasimParseDeviceProfile,
  mirasimRandomBYOTurnCount,
  mirasimReadCreditsActivity,
  mirasimReadInviteConfig,
  mirasimReadInviteStatus,
  mirasimRewardCredits,
  mirasimSendBYOSignals,
  mirasimSendOnboardingSignals,
  mirasimSiteMe,
  mirasimSiteSessionCookies,
  waitMirasimCredits,
  withNodeProtocolClient,
} from '../protocol_ops.ts';
import {
  type RegistrationRuntimeState,
  type TaskDescriptor,
  accountInvitedCount,
  accountPluginData,
  accountPluginProxyValues,
  appendLog,
  boolField,
  buildRegistrationAuthAccountPoolRequest,
  clearRuntimeState,
  firstFailedNodeMessage,
  getStoredAccount,
  getStoredBrowserNode,
  getStoredProxy,
  incrementInviterCount,
  inviteEnabledFromModule,
  inviteLimitFromTask,
  loadRuntimeState,
  numField,
  proxyBindingLabel,
  proxyBindingURL,
  releaseMirasimProxy,
  resolveInviter,
  resolveMirasimProxy,
  saveRuntimeState,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredBrowserSession,
  setStoredProxy,
  setStoredWebSession,
  strField,
  successOutcome,
  taskHasFailureBeforeNode,
  taskLeaseId,
  taskOf,
  taskPlatformConfig,
  tryGetStoredAccount,
  tryGetStoredBrowserNode,
  tryLoadRuntimeState,
} from '../runtime.ts';

const MIRASIM_EMAIL_INPUT_SELECTOR = '#si-email';
const MIRASIM_CODE_INPUT_SELECTOR = '#si-code';
const MIRASIM_INVITE_INPUT_SELECTOR = '#si-istep-code';
const MIRASIM_CONSENT_CHECKBOX_SELECTOR = '[data-signin-consent="box"] input[type="checkbox"]';
const MIRASIM_PAGE_WAIT_TIMEOUT_MS = 60_000;
const MIRASIM_CODE_PAGE_WAIT_TIMEOUT_MS = 20_000;
const MIRASIM_TURNSTILE_TIMEOUT_MS = 90_000;
const MIRASIM_AUTHORIZATION_TIMEOUT_MS = 180_000;
const MIRASIM_SIGNIN_URL = `${MIRASIM_SITE_BASE_URL}/signin?next=%2Faccount`;

export interface MirasimBrowserState {
  url: string;
  text: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
}

function stripZeroWidth(text: string): string {
  return String(text ?? '').replace(/\u200b/g, '');
}

function getMirasimBrowserState(node: ControlNode): MirasimBrowserState {
  const raw = am.browser.getState({ node });
  return {
    url: strField(raw, 'url', 'URL'),
    text: strField(raw, 'text', 'Text'),
    lastNavigationError: strField(raw, 'lastNavigationError', 'LastNavigationError'),
    lastNavigationErrorUrl: strField(raw, 'lastNavigationErrorUrl', 'LastNavigationErrorURL'),
  };
}

export function mirasimCallbackURL(rawURL: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    return '';
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return '';
  }
  if (!parsed.pathname.includes('/callback/')) {
    return '';
  }
  if (!(parsed.searchParams.get('code') ?? '').trim()) {
    return '';
  }
  return parsed.toString();
}

export function mirasimCodePageReady(state: MirasimBrowserState): boolean {
  const text = stripZeroWidth(state.text);
  const chinese =
    text.includes('验证码已发到') || (text.includes('验证码') && text.includes('重新发送'));
  const english =
    text.includes('We sent a 6-digit code to') ||
    text.includes('We sent a code') ||
    text.includes('Enter the code') ||
    (text.includes('Verification code') && text.includes('Resend'));
  return chinese || english;
}

export function mirasimSigninPageReady(state: MirasimBrowserState): boolean {
  if (mirasimCodePageReady(state)) return false;
  const text = stripZeroWidth(state.text);
  const chinese =
    (/登录\s*Mira\b/.test(text) || text.includes('创建 Mira 账号')) &&
    text.includes('发送验证码');
  const english =
    (/Sign in to Mira\b/.test(text) || text.includes('Create your account')) &&
    text.includes('Send code');
  return chinese || english;
}

export function mirasimInviteLinkedPageReady(state: MirasimBrowserState): boolean {
  const text = stripZeroWidth(state.text);
  const lower = text.toLowerCase();
  return (
    text.includes('已绑定邀请人') ||
    text.includes('邀请人已绑定') ||
    text.includes('邀请码已绑定') ||
    text.includes('邀请了你') ||
    lower.includes('inviter linked') ||
    lower.includes('invite linked') ||
    lower.includes('invited you')
  );
}

export function mirasimInvitePageReady(state: MirasimBrowserState): boolean {
  if (mirasimInviteLinkedPageReady(state)) return false;
  const text = stripZeroWidth(state.text);
  const lower = text.toLowerCase();
  return (
    text.includes('账号已经建好') ||
    lower.includes('your account is ready') ||
    text.includes('有邀请码') ||
    lower.includes('have an invite code') ||
    text.includes('邀请链接或邀请码') ||
    lower.includes('invite link or code') ||
    lower.includes('invite code')
  );
}

export function mirasimSurveyPageReady(state: MirasimBrowserState): boolean {
  const text = stripZeroWidth(state.text);
  return (
    text.includes('你最早是在哪看到 Mira 的') ||
    text.toLowerCase().includes('where did you first come across mira')
  );
}

export function mirasimSkipPageReady(state: MirasimBrowserState): boolean {
  const text = stripZeroWidth(state.text);
  return (
    (text.includes('跳过') ||
      text.includes('Skip') ||
      text.includes('稍后再说') ||
      text.includes('Later')) &&
    !mirasimInvitePageReady(state) &&
    !mirasimInviteLinkedPageReady(state)
  );
}

export function mirasimLoginCompleted(state: MirasimBrowserState): boolean {
  if (
    mirasimCallbackURL(state.url) !== '' ||
    mirasimInvitePageReady(state) ||
    mirasimInviteLinkedPageReady(state) ||
    mirasimSurveyPageReady(state) ||
    mirasimSkipPageReady(state)
  ) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(state.url.trim());
  } catch {
    return false;
  }
  if (!parsed.host || parsed.protocol === 'about:') {
    return false;
  }
  return !parsed.pathname.toLowerCase().includes('/signin');
}

function tokenHostPriority(raw: string): number {
  const cleaned = String(raw ?? '').trim().toLowerCase();
  if (!cleaned) return 0;
  let host = cleaned;
  if (cleaned.includes('://')) {
    try {
      host = new URL(cleaned).hostname.toLowerCase();
    } catch {
      host = cleaned;
    }
  }
  host = host.replace(/^\.+/, '');
  if (host === 'mira.pro' || host === 'www.mira.pro' || host.endsWith('.mira.pro')) {
    return 2;
  }
  if (host === 'mirasim.ai' || host === 'www.mirasim.ai' || host.endsWith('.mirasim.ai')) {
    return 1;
  }
  return 0;
}

export function mirasimTokensFromSession(snapshot: Record<string, unknown>): {
  accessToken: string;
  refreshToken: string;
} {
  let accessToken = '';
  let refreshToken = '';
  let bestAtPriority = 0;
  let bestRtPriority = 0;

  const considerCookie = (cookie: Record<string, unknown>, originPriority: number) => {
    const domainPriority = tokenHostPriority(strField(cookie, 'domain', 'Domain'));
    const priority = Math.max(originPriority, domainPriority);
    if (priority <= 0) return;
    const name = strField(cookie, 'name', 'Name').trim();
    const val = strField(cookie, 'value', 'Value').trim();
    if (!val) return;
    if ((name === 'msim_at' || name === '__Host-msim_at') && priority >= bestAtPriority) {
      accessToken = val;
      bestAtPriority = priority;
    }
    if ((name === 'msim_rt' || name === '__Host-msim_rt') && priority >= bestRtPriority) {
      refreshToken = val;
      bestRtPriority = priority;
    }
  };

  const cookiesByOrigin = (snapshot?.cookies ?? snapshot?.Cookies ?? {}) as Record<
    string,
    Array<Record<string, unknown>>
  >;
  if (Array.isArray(cookiesByOrigin)) {
    for (const cookie of cookiesByOrigin as Array<Record<string, unknown>>) {
      considerCookie(cookie, 0);
    }
    return { accessToken, refreshToken };
  }

  for (const [origin, cookies] of Object.entries(cookiesByOrigin)) {
    if (!Array.isArray(cookies)) continue;
    const originPriority = tokenHostPriority(origin);
    for (const cookie of cookies) {
      considerCookie(cookie, originPriority);
    }
  }
  return { accessToken, refreshToken };
}

function waitMirasimPage(
  node: ControlNode,
  matches: (s: MirasimBrowserState) => boolean,
  timeoutMs: number,
  label: string,
): void {
  const deadlineMs = runtimeNow().unixMs + timeoutMs;
  let lastURL = '';
  while (runtimeNow().unixMs < deadlineMs) {
    const current = getMirasimBrowserState(node);
    if (current.url !== lastURL) lastURL = current.url;
    if (matches(current)) return;
    if (current.lastNavigationError !== '') {
      throw new Error(`打开${label}失败: ${current.lastNavigationErrorUrl}`);
    }
    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) break;
    runtimeSleep(Math.min(500, remaining));
  }
  throw new Error(`等待${label}超时，当前地址: ${lastURL}`);
}

function clickMirasimPattern(node: ControlNode, pattern: string): void {
  am.browser.click({
    node,
    request: { selector: 'button', pattern, method: 'native' },
  });
}

function solveMirasimTurnstile(node: ControlNode): void {
  let raw: unknown;
  try {
    raw = am.browser.solveTurnstile({
      node,
      request: {
        mode: 'existing_page',
        clickMethod: 'human',
        timeoutMs: MIRASIM_TURNSTILE_TIMEOUT_MS,
      },
    });
  } catch (err) {
    throw new Error(
      `Mirasim Cloudflare 验证失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const phase = strField(raw, 'phase', 'Phase').trim().toLowerCase();
  const token = strField(raw, 'token', 'Token').trim();
  const solved =
    boolField(raw, 'solved', 'Solved') ||
    phase === 'token_ready' ||
    phase === 'page_ready' ||
    phase === 'not_present' ||
    token.length > 0;
  const status = strField(raw, 'status', 'Status').trim();
  const detail = strField(raw, 'detail', 'Detail', 'message', 'Message').trim();
  if (!solved && (phase || (status && status !== 'not_present' && status !== 'solved'))) {
    throw new Error(`Mirasim Cloudflare 验证失败: ${detail || phase || status}`);
  }
  appendLog('info', 'Mirasim Cloudflare 验证已通过。');
}

function validateRegistrationInput(task: TaskDescriptor): void {
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  if (executionRange === EXECUTION_RANGE_AUTHORIZATION) {
    const cfg = taskPlatformConfig(task);
    if (!cfg.url) throw new Error('Mirasim 平台地址为空');
    try {
      platformAPIOrigin(cfg.url);
    } catch (err) {
      throw new Error(`Mirasim 平台地址无效: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!cfg.adminKey) throw new Error('Mirasim 平台管理员密钥为空');
  }
  const selectionMode = String(task.config?.account?.accountSelectionMode ?? '')
    .trim()
    .toLowerCase();
  if (
    (executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) &&
    selectionMode === 'generate'
  ) {
    throw new Error('Mirasim 该执行范围只能选择已有账号，不能自动生成账号');
  }
  if (
    (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION) &&
    inviteEnabledFromModule(task)
  ) {
    inviteLimitFromTask(task);
  }
}

export function initialize(req: NodeRequest): NodeOutcome {
  clearRuntimeState();
  const task = taskOf(req);
  validateRegistrationInput(task);

  const poolReq = buildRegistrationAuthAccountPoolRequest(task);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  setStoredAccount(binding);
  const pool = String(binding.account.pool ?? '').trim().toLowerCase();
  const id = String(binding.account.id ?? '').trim();
  runtimeSetRunAccount({ pool, id }, binding.account.email);

  const proxyBinding = resolveMirasimProxy(task);
  if (proxyBinding.enabled) {
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
    appendLog('info', `Mirasim 出站代理已准备:${proxyBindingLabel(proxyBinding)}。`);
  } else {
    appendLog('warn', 'Mirasim 出站代理未启用。');
  }

  const persistenceMode =
    getString((task.config?.webSession ?? {}) as Record<string, unknown>, 'persistenceMode', 'account').toLowerCase() ||
    'account';
  const initResp = am.controlNodes.initBrowser({
    request: {
      persistenceMode,
      accountRef: { pool, id },
      proxy: proxyBinding,
    },
  }) as {
    node?: ControlNode;
    session?: Record<string, unknown>;
    webSessionKey?: string;
    persistenceMode?: string;
  };
  if (!initResp?.node?.id) {
    throw new Error('初始化 Mirasim 浏览器控制节点失败');
  }
  setStoredBrowserNode(initResp.node);
  setStoredBrowserSession(initResp.session ?? {});
  const resolvedMode = initResp.persistenceMode || persistenceMode;
  const resolvedKey =
    initResp.webSessionKey ||
    strField(initResp.session, 'webSessionKey') ||
    (resolvedMode === 'account' && pool && id ? `account/${pool}/${id}/profile` : '');
  setStoredWebSession({ key: resolvedKey, mode: resolvedMode });

  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const inviteEnabled =
    (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION) &&
    inviteEnabledFromModule(task);
  const platformCfg = taskPlatformConfig(task);
  const invitedCount = accountInvitedCount(binding.account);
  const state: RegistrationRuntimeState = {
    accountEmail: binding.account.email,
    platformUrl: platformCfg.url,
    platformAdminKey: platformCfg.adminKey,
    inviteEnabled,
    invitedCount,
    ownInvitedCount: invitedCount,
    permanentAccessToken: String(
      accountPluginData(binding.account)[ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN] ?? '',
    ).trim(),
  };

  if (state.inviteEnabled) {
    const limit = inviteLimitFromTask(task);
    const inviter = resolveInviter(task, { pool, id }, limit);
    state.inviter = inviter.account;
    state.inviterLimit = limit;
    state.inviteCode = String(
      accountPluginData(inviter.account)[ACCOUNT_FIELD_INVITE_CODE] ?? '',
    ).trim();
    if (!state.inviteCode) {
      throw new Error('Mirasim 邀请人账号邀请码为空');
    }
    state.inviteLimit = limit;
  }
  saveRuntimeState(state);

  const node = initResp.node;
  appendLog('info', '打开 Mirasim 授权地址。');
  try {
    am.browser.openURL({ node, url: MIRASIM_SIGNIN_URL });
  } catch (err) {
    throw new Error(`打开 Mirasim 登录页失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  waitMirasimPage(node, mirasimSigninPageReady, MIRASIM_PAGE_WAIT_TIMEOUT_MS, 'Mirasim 登录页');
  appendLog('info', 'Mirasim 登录页已就绪。');
  return successOutcome();
}

function checkConsentCheckboxIfVisible(node: ControlNode): void {
  const queried = am.browser.queryElements({
    node,
    query: { selector: MIRASIM_CONSENT_CHECKBOX_SELECTOR },
  });
  const visible = Array.isArray(queried?.elements) && queried.elements.some((el) => el.visible);
  if (!visible) return;
  appendLog('info', '勾选 Mira 登录合规同意复选框。');
  am.browser.click({
    node,
    request: { selector: MIRASIM_CONSENT_CHECKBOX_SELECTOR, method: 'native' },
  });
}

export function submitEmail(_req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadRuntimeState();
  waitMirasimPage(
    node,
    (cur) => mirasimSigninPageReady(cur) || mirasimCodePageReady(cur),
    MIRASIM_PAGE_WAIT_TIMEOUT_MS,
    'Mirasim 登录页',
  );
  const current = getMirasimBrowserState(node);
  if (mirasimCodePageReady(current)) {
    return successOutcome();
  }
  solveMirasimTurnstile(node);
  appendLog('info', `填写 Mirasim 登录邮箱:${state.accountEmail ?? ''}。`);
  try {
    am.browser.fill({ node, selector: MIRASIM_EMAIL_INPUT_SELECTOR, value: state.accountEmail ?? '' });
  } catch (err) {
    throw new Error(`填写 Mirasim 登录邮箱失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    checkConsentCheckboxIfVisible(node);
  } catch (err) {
    throw new Error(`勾选 Mirasim 合规复选框失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  state.emailCodeRequestedAtUnixMilli = runtimeNow().unixMs;
  saveRuntimeState(state);
  try {
    clickMirasimPattern(node, '(?i)发送验证码|send code');
  } catch (err) {
    throw new Error(`点击 Mirasim 发送验证码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  waitMirasimPage(
    node,
    (cur) => mirasimCodePageReady(cur) || mirasimCallbackURL(cur.url) !== '',
    MIRASIM_CODE_PAGE_WAIT_TIMEOUT_MS,
    'Mirasim 验证码页',
  );
  return successOutcome();
}

export function verifyEmailCode(req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadRuntimeState();
  const current = getMirasimBrowserState(node);
  const callback = mirasimCallbackURL(current.url);
  if (callback) {
    state.callbackUrl = callback;
    saveRuntimeState(state);
    return successOutcome();
  }
  if (!mirasimCodePageReady(current)) {
    throw new Error(`Mirasim 验证码页未就绪: ${current.url}`);
  }
  const task = taskOf(req);
  const binding = getStoredAccount();
  const timeoutSec =
    typeof task.config?.account?.emailCodeTimeoutSeconds === 'number'
      ? task.config.account.emailCodeTimeoutSeconds
      : 90;
  let code: string;
  try {
    code = waitForEmailCode(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      state.emailCodeRequestedAtUnixMilli ?? 0,
      timeoutSec,
    );
  } catch (err) {
    throw new Error(`获取 Mirasim 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  appendLog('info', '已获取 Mirasim 邮箱验证码。');
  try {
    am.browser.fill({ node, selector: MIRASIM_CODE_INPUT_SELECTOR, value: code });
  } catch (err) {
    throw new Error(`填写 Mirasim 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    clickMirasimPattern(node, '(?i)登录|验证邮箱|sign in|verify email');
  } catch (err) {
    throw new Error(`点击 Mirasim 登录失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  waitMirasimPage(node, mirasimLoginCompleted, MIRASIM_AUTHORIZATION_TIMEOUT_MS, 'Mirasim 登录完成');
  return successOutcome();
}

function isInviteInputVisible(node: ControlNode): boolean {
  const queried = am.browser.queryElements({
    node,
    query: { selector: MIRASIM_INVITE_INPUT_SELECTOR },
  });
  return Array.isArray(queried?.elements) && queried.elements.some((el) => el.visible);
}

function fillMirasimInvite(node: ControlNode, state: RegistrationRuntimeState): void {
  appendLog('info', '填写 Mirasim 邀请码。');
  if (!isInviteInputVisible(node)) {
    try {
      clickMirasimPattern(node, '(?i)有邀请码|have an invite code');
    } catch (err) {
      throw new Error(`展开 Mirasim 邀请码输入框失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const deadlineMs = runtimeNow().unixMs + 5_000;
    while (!isInviteInputVisible(node) && runtimeNow().unixMs < deadlineMs) {
      runtimeSleep(200);
    }
  }
  try {
    am.browser.fill({ node, selector: MIRASIM_INVITE_INPUT_SELECTOR, value: state.inviteCode ?? '' });
  } catch (err) {
    throw new Error(`填写 Mirasim 邀请码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    clickMirasimPattern(node, '(?i)^绑定$|^add$');
  } catch (err) {
    throw new Error(`提交 Mirasim 邀请码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  let matchedInviteLinked = false;
  waitMirasimPage(
    node,
    (cur) => {
      if (mirasimInviteLinkedPageReady(cur)) {
        matchedInviteLinked = true;
        return true;
      }
      return (
        mirasimCallbackURL(cur.url) !== '' ||
        mirasimSurveyPageReady(cur) ||
        (!mirasimInvitePageReady(cur) && mirasimLoginCompleted(cur))
      );
    },
    MIRASIM_PAGE_WAIT_TIMEOUT_MS,
    'Mirasim 邀请码提交之后',
  );
  if (matchedInviteLinked) {
    state.inviteFilled = true;
    saveRuntimeState(state);
  }
}

export function skipAuthorizationPages(_req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadRuntimeState();
  const deadlineMs = runtimeNow().unixMs + MIRASIM_AUTHORIZATION_TIMEOUT_MS;
  const skipPattern = '(?i)^跳过$|^skip$|^继续|^continue|^稍后再说$|^later$';
  while (runtimeNow().unixMs < deadlineMs) {
    const current = getMirasimBrowserState(node);
    const callback = mirasimCallbackURL(current.url);
    if (callback) {
      state.callbackUrl = callback;
      saveRuntimeState(state);
      appendLog('info', '已识别 Mirasim 回调地址。');
      return successOutcome();
    }
    if (mirasimInviteLinkedPageReady(current)) {
      appendLog('info', '退出 Mirasim 邀请绑定成功页。');
      try {
        clickMirasimPattern(node, '(?i)^稍后再说$|^later$|^继续|^continue|^跳过$|^skip$');
      } catch (err) {
        throw new Error(`退出 Mirasim 邀请绑定成功页失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      waitMirasimPage(
        node,
        (cur) => mirasimCallbackURL(cur.url) !== '' || !mirasimInviteLinkedPageReady(cur),
        MIRASIM_PAGE_WAIT_TIMEOUT_MS,
        'Mirasim 邀请绑定成功页之后',
      );
      continue;
    }
    if (mirasimInvitePageReady(current)) {
      if (state.inviteEnabled && state.inviteCode && (state.invitedCount ?? 0) < (state.inviteLimit ?? 0)) {
        fillMirasimInvite(node, state);
        continue;
      }
      appendLog('info', '跳过 Mirasim 邀请码页面。');
      try {
        clickMirasimPattern(node, skipPattern);
      } catch (err) {
        throw new Error(`跳过 Mirasim 邀请码页面失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      waitMirasimPage(
        node,
        (cur) => mirasimCallbackURL(cur.url) !== '' || !mirasimInvitePageReady(cur),
        MIRASIM_PAGE_WAIT_TIMEOUT_MS,
        'Mirasim 邀请码页面之后',
      );
      continue;
    }
    if (mirasimSurveyPageReady(current) || mirasimSkipPageReady(current)) {
      appendLog('info', '跳过 Mirasim 附加页面。');
      try {
        clickMirasimPattern(node, skipPattern);
      } catch (err) {
        throw new Error(`跳过 Mirasim 附加页面失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      waitMirasimPage(
        node,
        (cur) =>
          mirasimCallbackURL(cur.url) !== '' ||
          (!mirasimSurveyPageReady(cur) && !mirasimSkipPageReady(cur)),
        MIRASIM_PAGE_WAIT_TIMEOUT_MS,
        'Mirasim 附加页面之后',
      );
      continue;
    }
    if (mirasimLoginCompleted(current)) {
      appendLog('info', 'Mirasim 登录已完成。');
      return successOutcome();
    }
    runtimeSleep(500);
  }
  throw new Error(`等待 Mirasim 登录完成超时: ${state.accountEmail ?? ''}`);
}

function persistMirasimTokenState(state: RegistrationRuntimeState): void {
  const binding = getStoredAccount();
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_TOKEN_UPDATED_AT]: String(runtimeNow().unixMs),
  };
  const accessToken = String(state.accessToken ?? '').trim();
  const refreshToken = String(state.refreshToken ?? '').trim();
  if (accessToken) values[ACCOUNT_FIELD_ACCESS_TOKEN] = accessToken;
  if (refreshToken) values[ACCOUNT_FIELD_REFRESH_TOKEN] = refreshToken;
  if (state.deviceProfile) {
    values[ACCOUNT_FIELD_DEVICE_PROFILE] = JSON.stringify(state.deviceProfile);
  }
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      values,
    );
  } catch (err) {
    throw new Error(`保存 Mirasim AC/RT 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistMirasimBrowserRegistered(): void {
  const binding = getStoredAccount();
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI]: String(runtimeNow().unixMs),
  };
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      values,
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 注册状态失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function savePermanentToken(token: string): void {
  const trimmed = String(token ?? '').trim();
  if (!trimmed) throw new Error('Mirasim 永久访问令牌为空');
  const binding = getStoredAccount();
  setAccountPluginData(
    { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
    TASK_TYPE_MIRASIM,
    { [ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN]: trimmed },
  );
}

function computeBYOTurnCount(status: MirasimInviteRewardStatus): number {
  const needTurns =
    numField(status.newcomer?.byo, 'needTurns') || numField(status.need, 'turns');
  const baseTurns = Math.max(MIRASIM_BYO_TURN_MIN, needTurns > 0 ? needTurns : MIRASIM_BYO_TURN_MIN);
  if (baseTurns > 5) {
    return Math.min(MIRASIM_BYO_TURN_HARD_MAX, baseTurns);
  }
  return Math.max(baseTurns, mirasimRandomBYOTurnCount());
}

function sendBYOSignalsOnce(
  state: RegistrationRuntimeState,
  inviteStatus: MirasimInviteRewardStatus,
  proxyBinding: Record<string, unknown> | null,
): void {
  if (state.byoTriggered) return;
  if (inviteStatus.newcomer?.byo?.done) {
    state.byoTriggered = true;
    appendLog('info', 'Mirasim BYO 新人礼已完成，跳过重复上报。');
    return;
  }
  if (!state.deviceProfile) {
    appendLog('warn', '缺少 Mirasim 设备标识，跳过 BYO 新人礼信号上报。');
    return;
  }
  try {
    const deviceHash = mirasimDeviceHashFromId(state.deviceProfile.deviceId);
    const turns = computeBYOTurnCount(inviteStatus);
    mirasimSendBYOSignals(state.accessToken ?? '', deviceHash, runtimeNow(), turns, proxyBinding);
    state.byoTriggered = true;
  } catch (err) {
    appendLog('warn', `上报 Mirasim BYO 新人礼信号失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function fetchOwnInviteCode(
  state: RegistrationRuntimeState,
  proxyBinding: Record<string, unknown> | null,
): void {
  try {
    const status = mirasimReadInviteStatus(state.accessToken ?? '', proxyBinding);
    state.ownInviteCode = mirasimExtractOwnInviteCode(status);
    state.ownInvitedCount = numField(status, 'friendsTotal');
  } catch (err) {
    appendLog('warn', `读取 Mirasim 自身邀请码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function createPermanentTokenIfNeeded(
  client: MirasimProtocolClient,
  state: RegistrationRuntimeState,
  enabled: boolean,
): void {
  if (!enabled || String(state.permanentAccessToken ?? '').trim()) return;
  let token = '';
  try {
    token = mirasimCreatePermanentAccessToken(client, state.accessToken ?? '', runtimeNow().unixMs);
  } catch (err) {
    appendLog('warn', `创建 Mirasim 永久访问令牌失败: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  state.permanentAccessToken = token;
  try {
    savePermanentToken(token);
  } catch (err) {
    state.permanentAccessToken = '';
    appendLog('warn', `保存 Mirasim 永久访问令牌失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function summarizeCredits(
  state: RegistrationRuntimeState,
  fetchOwn: boolean,
  proxyBinding: Record<string, unknown> | null,
): void {
  waitMirasimCredits();
  try {
    const status = mirasimReadInviteStatus(state.accessToken ?? '', proxyBinding);
    if (fetchOwn && !state.ownInviteCode) {
      state.ownInviteCode = mirasimExtractOwnInviteCode(status);
    }
    state.ownInvitedCount = numField(status, 'friendsTotal');
    const credits = mirasimRewardCredits(status);
    let onboardCredits = credits.onboard;
    let byoCredits = credits.byo;
    state.balanceCredits = undefined;

    try {
      const activity = mirasimReadCreditsActivity(state.accessToken ?? '', proxyBinding);
      if (activity) {
        if (activity.onboardLotCredits > onboardCredits) {
          onboardCredits = activity.onboardLotCredits;
        }
        if (activity.byoLotCredits > byoCredits) {
          byoCredits = activity.byoLotCredits;
        }
        if (activity.remaining !== null) {
          state.balanceCredits = activity.remaining;
        }
      }
    } catch (actErr) {
      appendLog(
        'warn',
        `查询 Mirasim 额度流水失败: ${actErr instanceof Error ? actErr.message : String(actErr)}`,
      );
    }

    state.onboardCredits = onboardCredits;
    state.byoCredits = byoCredits;
    const balanceSuffix =
      typeof state.balanceCredits === 'number' ? `，可用余额=${state.balanceCredits}` : '';
    state.creditsSummary = `新人礼额度：onboarding=${state.onboardCredits}，BYO=${state.byoCredits}${balanceSuffix}`;
    appendLog('info', `Mirasim ${state.creditsSummary}。`);
  } catch (err) {
    appendLog('warn', `查询 Mirasim 新人礼额度失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function finishPlatformLogin(req: NodeRequest): NodeOutcome {
  const state = loadRuntimeState();
  const node = getStoredBrowserNode();
  let snapshot: Record<string, unknown>;
  try {
    snapshot = am.browser.exportWebSession({ node }) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`导出 Mirasim 浏览器登录态失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const tokens = mirasimTokensFromSession(snapshot);
  state.accessToken = tokens.accessToken;
  state.refreshToken = tokens.refreshToken;
  if (!state.accessToken) {
    throw new Error('浏览器登录后未取得 Mirasim Access Token');
  }
  saveRuntimeState(state);

  const task = taskOf(req);
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const isRegistration =
    executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION;
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  const ownInviteCodeEnabled = String(mod[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] ?? '').trim() === 'true';
  const permanentTokenSettingEnabled =
    String(mod[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] ?? '').trim() === 'true';
  const shouldCreatePermanent =
    executionRange === EXECUTION_RANGE_TOKEN
      ? true
      : executionRange === EXECUTION_RANGE_OWN_INVITE_CODE
        ? false
        : permanentTokenSettingEnabled;
  const proxyBinding = getStoredProxy();

  withNodeProtocolClient(snapshot, (client) => {
    client.setCookies(
      `${MIRASIM_SITE_BASE_URL}/`,
      mirasimSiteSessionCookies(state.accessToken!, state.refreshToken),
    );
    const me = mirasimSiteMe(client);
    assertMirasimMeMatches(me, state.accountEmail ?? '');

    const binding = getStoredAccount();
    const existingProfile = mirasimParseDeviceProfile(
      accountPluginData(binding.account)[ACCOUNT_FIELD_DEVICE_PROFILE],
    );
    state.deviceProfile = state.deviceProfile ?? existingProfile ?? mirasimGenerateDeviceProfile();

    // 先落库令牌、设备标识与注册状态并置 loggedIn=true，再调 client-signin。
    persistMirasimTokenState(state);
    if (isRegistration) {
      persistMirasimBrowserRegistered();
    }
    state.loggedIn = true;
    saveRuntimeState(state);

    if (executionRange !== EXECUTION_RANGE_TOKEN) {
      try {
        mirasimClientSignin(state.accessToken!, state.deviceProfile, proxyBinding);
        state.clientSignedIn = true;
        saveRuntimeState(state);
      } catch (err) {
        appendLog('warn', `上报 Mirasim 客户端登录失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (executionRange === EXECUTION_RANGE_TOKEN) {
      createPermanentTokenIfNeeded(client, state, true);
      if (!String(state.permanentAccessToken ?? '').trim()) {
        throw new Error('创建 Mirasim 永久访问令牌失败');
      }
      saveRuntimeState(state);
      appendLog('info', 'Mirasim 永久访问令牌已保存。');
      return;
    }

    let inviteConfigEnabled = true;
    try {
      const cfg = mirasimReadInviteConfig(state.accessToken!, proxyBinding);
      inviteConfigEnabled = cfg.enabled;
    } catch (err) {
      appendLog('warn', `读取 Mirasim 邀请配置失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    let inviteStatus: MirasimInviteRewardStatus = {};
    if (inviteConfigEnabled) {
      try {
        inviteStatus = mirasimReadInviteStatus(state.accessToken!, proxyBinding);
      } catch (err) {
        appendLog('warn', `查询 Mirasim 邀请状态失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      appendLog('warn', 'Mirasim 邀请与新人礼活动当前未开启，跳过信号上报。');
    }

    if (executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
      if (inviteConfigEnabled) {
        sendBYOSignalsOnce(state, inviteStatus, proxyBinding);
      }
      fetchOwnInviteCode(state, proxyBinding);
      summarizeCredits(state, true, proxyBinding);
      if (!String(state.ownInviteCode ?? '').trim()) {
        throw new Error('Mirasim 自身邀请码为空');
      }
      saveRuntimeState(state);
      return;
    }

    if (inviteConfigEnabled) {
      if (state.inviteEnabled && !state.inviteFilled) {
        if (mirasimHasInviter(inviteStatus)) {
          state.inviteFilled = true;
          state.inviterCountUpdated = true;
          saveRuntimeState(state);
        } else {
          try {
            const code = mirasimInviteCode(state.inviteCode ?? '');
            const backfill = mirasimBackfillInvite(state.accessToken!, code, proxyBinding);
            if (backfill.ok) {
              state.inviteFilled = true;
              saveRuntimeState(state);
            } else if (backfill.error === 'already_bound' && backfill.same === true) {
              state.inviteFilled = true;
              state.inviterCountUpdated = true;
              saveRuntimeState(state);
            } else {
              const detail =
                backfill.error === 'already_bound'
                  ? `already_bound (same=${String(backfill.same ?? false)}${backfill.inviterAlias ? `, inviter=${backfill.inviterAlias}` : ''})`
                  : backfill.error;
              appendLog('warn', `绑定 Mirasim 邀请码未生效: ${detail}`);
            }
          } catch (err) {
            appendLog('warn', `绑定 Mirasim 邀请码失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
      if (inviteStatus.newcomer?.onboard?.done) {
        appendLog('info', 'Mirasim onboarding 新人礼已完成，跳过重复上报。');
      } else {
        try {
          const deviceHash = mirasimDeviceHashFromId(state.deviceProfile.deviceId);
          mirasimSendOnboardingSignals(
            state.accessToken!,
            deviceHash,
            runtimeNow().unixMs,
            proxyBinding,
          );
        } catch (err) {
          appendLog('warn', `上报 Mirasim onboarding 新人礼信号失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (state.inviteFilled || ownInviteCodeEnabled) {
        sendBYOSignalsOnce(state, inviteStatus, proxyBinding);
      }
    }

    if (state.inviteFilled && !state.inviterCountUpdated) {
      if (!state.inviter) {
        throw new Error('Mirasim 邀请人账号未初始化，无法更新已邀请人数');
      }
      incrementInviterCount({
        account: state.inviter,
        limit: state.inviterLimit ?? 1,
      });
      state.inviterCountUpdated = true;
      saveRuntimeState(state);
    }

    const fetchOwn = ownInviteCodeEnabled || Boolean(state.inviteFilled && state.byoTriggered);
    if (fetchOwn) {
      fetchOwnInviteCode(state, proxyBinding);
    }
    createPermanentTokenIfNeeded(client, state, shouldCreatePermanent);
    summarizeCredits(state, fetchOwn, proxyBinding);
    saveRuntimeState(state);

    if (executionRange !== EXECUTION_RANGE_AUTHORIZATION) {
      return;
    }

    const proxyURL = proxyBinding && proxyBinding.enabled ? proxyBindingURL(proxyBinding) : '';
    const platformConfig = {
      platform: 'codex2api',
      url: String(state.platformUrl ?? '').trim(),
      adminKey: String(state.platformAdminKey ?? '').trim(),
    };
    let start: Record<string, unknown>;
    try {
      start = startMirasimLogin(platformConfig, proxyURL, state.accountEmail ?? '');
    } catch (err) {
      throw new Error(`获取 Mirasim 授权地址失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const flowId = strField(start, 'flowId', 'FlowID');
    const authorizeUrl = strField(start, 'authorizeUrl', 'AuthorizeURL');
    const {
      challenge,
      state: cbState,
      loopback,
      client: appClient,
    } = mirasimAppSigninParameters(authorizeUrl);
    state.flowId = flowId;
    state.authorizeUrl = authorizeUrl;
    saveRuntimeState(state);

    const page = client.navigate(authorizeUrl);
    if (page.statusCode >= 400) {
      throw new Error(`打开 Mirasim 应用授权页失败: HTTP ${page.statusCode}`);
    }
    const { code, requestId } = mirasimAppSigninCode(client, challenge, appClient);
    const cb = mirasimAppSigninCallback(loopback, code, cbState);
    let result: Record<string, unknown>;
    try {
      result = finishMirasimLogin(platformConfig, flowId, cb);
    } catch (err) {
      throw new Error(`授权平台完成 Mirasim 登录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const accountId = strField(result, 'accountId', 'AccountID').trim();
    const email = strField(result, 'email', 'Email').trim();
    if (!accountId) {
      throw new Error('授权平台未返回 Mirasim 账号ID');
    }
    if (email && email.toLowerCase() !== String(state.accountEmail ?? '').trim().toLowerCase()) {
      throw new Error(`授权平台返回的账号邮箱与当前账号不一致: ${email}`);
    }
    state.accountEmail = email || state.accountEmail;
    state.gatewayAccountId = accountId;
    saveRuntimeState(state);
    appendLog('info', `Mirasim 纯协议授权完成: account=${accountId} request=${requestId}。`);
  });

  return successOutcome();
}

export function persistAccount(req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const state = loadRuntimeState();
  const task = taskOf(req);
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const ref = { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() };

  if (executionRange === EXECUTION_RANGE_TOKEN) {
    appendLog('info', 'Mirasim 获取令牌完成。');
    return successOutcome();
  }
  const proxyBinding = getStoredProxy();
  if (executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
    const values: Record<string, string> = {
      [ACCOUNT_FIELD_INVITED_COUNT]: String(state.ownInvitedCount ?? 0),
    };
    const inviteCode = String(state.ownInviteCode ?? '').trim();
    if (inviteCode) values[ACCOUNT_FIELD_INVITE_CODE] = inviteCode;
    if (proxyBinding && proxyBinding.enabled) {
      Object.assign(values, accountPluginProxyValues(proxyBinding));
    }
    setAccountPluginData(ref, TASK_TYPE_MIRASIM, values);
    appendLog('info', 'Mirasim 自身邀请码已保存到账号侧载数据。');
    return successOutcome();
  }

  const isAuthorizedRange = executionRange === EXECUTION_RANGE_AUTHORIZATION;
  if (isAuthorizedRange && !String(state.gatewayAccountId ?? '').trim()) {
    throw new Error('Mirasim 授权账号ID为空，无法标记已授权');
  }
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_INVITE_STATUS]: state.inviteFilled ? MIRASIM_INVITE_FILLED : MIRASIM_INVITE_UNFILLED,
    [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: isAuthorizedRange
      ? MIRASIM_AUTHORIZATION_AUTHORIZED
      : MIRASIM_AUTHORIZATION_UNAUTHORIZED,
    [ACCOUNT_FIELD_INVITED_COUNT]: String(state.ownInvitedCount ?? 0),
    [ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI]: String(runtimeNow().unixMs),
  };
  const inviteCode = String(state.ownInviteCode ?? '').trim();
  if (inviteCode) values[ACCOUNT_FIELD_INVITE_CODE] = inviteCode;
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  setAccountPluginData(ref, TASK_TYPE_MIRASIM, values);
  appendLog('info', 'Mirasim 注册状态与已邀请人数已保存到账号侧载数据。');
  return successOutcome();
}

export function complete(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const { state, error: stateErr } = tryLoadRuntimeState();
  const failed = Boolean(stateErr || state?.failed || taskHasFailureBeforeNode(req));
  let message = String(state?.failureMessage ?? '').trim();
  if (stateErr) message = stateErr;
  if (!message) {
    const nodeMessage = firstFailedNodeMessage(req);
    if (nodeMessage) message = nodeMessage;
  }

  const cleanupErrors: string[] = [];
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  if (
    failed &&
    !state?.loggedIn &&
    (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION)
  ) {
    const binding = tryGetStoredAccount();
    if (binding) {
      try {
        setAccountPluginData(
          { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
          TASK_TYPE_MIRASIM,
          { [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_FAILED },
        );
      } catch (err) {
        cleanupErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  const browserNode = tryGetStoredBrowserNode();
  if (browserNode) {
    try {
      am.controlNodes.releaseBrowser({ node: browserNode });
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }
  try {
    releaseMirasimProxy(task);
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }
  try {
    releaseTaskAccounts(taskLeaseId(task));
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  clearRuntimeState();

  if (cleanupErrors.length > 0) {
    const joined = cleanupErrors.join('; ');
    return {
      status: 'failed',
      signal: 'failed',
      resultCode: 'failure',
      resultMessage: failed && message ? `${message}: ${joined}` : joined,
    };
  }
  if (failed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: message || 'Mirasim 任务失败',
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: String(state?.creditsSummary ?? '').trim(),
  };
}
