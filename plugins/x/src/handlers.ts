import { AmError, NodeOutcome, NodeRequest, outcomeComplete, outcomeFailed, outcomeSignal } from '@am/sdk';
import {
  AccountPoolBinding,
  BrowserElement,
  BrowserElementQuery,
  BrowserState,
  ControlNode,
  accountRefOf,
  accountWebSessionKey,
  browserClick,
  browserExecuteAction,
  browserExportWebSession,
  browserFillCode,
  browserGetState,
  browserOpenURL,
  browserQueryElements,
  browserSelectOption,
  configHelpers,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  proxyReleaseLease,
  proxyReleaseTask,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  setAccountPluginData,
  snapshotHasSessionData,
  taskWebSessionKey,
  webSessionSave,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_USERNAME,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_REGISTERED,
  ACCOUNT_REGISTRATION_RISK_CONTROL,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  HANDLER_BIRTHDAY,
  HANDLER_CHECK_REGISTRATION,
  HANDLER_COMPLETE,
  HANDLER_CONFIRM_EMAIL,
  HANDLER_FILL_PROFILE,
  HANDLER_FINISH_ONBOARDING,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_SIGNUP,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_PRIVACY_PREFERENCES,
  HANDLER_SUBMIT_EMAIL,
  HANDLER_VERIFY_EMAIL_CODE,
  RUN_MODE_DUAL,
  RUN_MODE_ROTATE,
  RUN_MODE_SINGLE,
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_EMAIL_CODE_REQUIRED,
  SIGNAL_EMAIL_CONFIRMATION,
  SIGNAL_PROFILE_REQUIRED,
  TASK_TYPE_X,
} from './contract.ts';
import { waitForXEmailCode } from './email.ts';
import {
  X_MAX_PROXY_SWITCHES,
  coolCurrentXProxy,
  markCurrentXProxyUsed,
  primeClickEnabled,
  proxyFailoverEnabled,
  proxyScopeForBinding,
  rejectXProxyBranch,
  runModeEnabled,
  runModeFromConfig,
  switchToNextXProxy,
  switchToPrimaryXProxy,
  workBuddyHandoffEnabled,
  xBranchRejectReason,
  xHasAcceptedSubmission,
} from './runmode.ts';
import {
  ProxyBinding,
  TaskLike,
  XHumanVerificationError,
  XRegistrationRuntimeState,
  XRiskControlError,
  accountPluginData,
  accountPluginProxyValues,
  clearRuntimeResources,
  errorMessageOf,
  loadBrowserNode,
  loadRegistrationState,
  loadRuntimeAccount,
  loadRuntimeProxy,
  randomName,
  randomPassword,
  randomUsername,
  requireBrowserNode,
  requireRuntimeAccount,
  resolveXProxy,
  saveBrowserNode,
  saveRegistrationState,
  saveRuntimeAccount,
  saveRuntimeProxy,
  taskExecutionId,
  taskWorkerId,
  parentTaskId,
  waitForCondition,
  xAccountPoolRequestForTask,
} from './runtime.ts';

export const X_BASE_URL = 'https://x.com';
export const X_SIGNUP_URL = `${X_BASE_URL}/`;

const X_EMAIL_INPUT_SELECTOR = 'input[name="username_or_email"]';
const X_EMAIL_CONTINUE_SELECTOR = 'button';
const X_CONTINUE_PATTERN = '^\\s*continue\\s*$';
const X_NAME_INPUT_SELECTOR = 'input[name="name"]';
const X_USERNAME_INPUT_SELECTOR = 'input[name="username"]';
const X_PASSWORD_INPUT_SELECTOR = 'input[name="password"]';
const X_PAGE_SETTLE_TIMEOUT_MS = 30_000;
const X_BRANCH_SETTLE_TIMEOUT_MS = 45_000;

export type XPageBranch =
  | 'unknown'
  | 'entry'
  | 'email_confirmation'
  | 'email_code'
  | 'birthday'
  | 'profile'
  | 'privacy_preferences'
  | 'onboarding'
  | 'knowledge_check'
  | 'phone_required'
  | 'human_verification'
  | 'page_error'
  | 'home';

function queryElementSnapshot(
  query: BrowserElementQuery,
  node?: ControlNode,
): { url: string; elements: BrowserElement[] } {
  const raw = browserQueryElements(query, node) as unknown;
  if (Array.isArray(raw)) {
    return { url: '', elements: raw as BrowserElement[] };
  }
  if (raw && typeof raw === 'object') {
    const snap = raw as { url?: string; elements?: BrowserElement[] };
    return {
      url: String(snap.url ?? ''),
      elements: Array.isArray(snap.elements) ? snap.elements : [],
    };
  }
  return { url: '', elements: [] };
}

export function truncateText(text: string, limit: number): string {
  const collapsed = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (limit <= 0 || collapsed.length <= limit) {
    return collapsed;
  }
  return `${collapsed.slice(0, limit)}…`;
}

export function xPageReady(page: BrowserState): boolean {
  const readyState = String((page as { readyState?: string }).readyState ?? '');
  return (
    !String((page as { lastNavigationError?: string }).lastNavigationError ?? '') &&
    !String((page as { pendingUrl?: string; pendingURL?: string }).pendingUrl ??
      (page as { pendingURL?: string }).pendingURL ??
      '') &&
    (readyState === 'interactive' || readyState === 'complete') &&
    String(page.text ?? '').trim() !== ''
  );
}

export function classifyXPage(page: BrowserState): XPageBranch {
  if (!xPageReady(page)) {
    return 'unknown';
  }
  const text = String(page.text ?? '').toLowerCase();
  if (
    text.includes('something went wrong') ||
    text.includes('try again later') ||
    text.includes('something is not right') ||
    text.includes('different method to sign up')
  ) {
    return 'page_error';
  }
  if (
    text.includes("confirm you're a human") ||
    text.includes('face liveness') ||
    text.includes('confirm with face')
  ) {
    return 'human_verification';
  }
  if (text.includes('enter your phone number')) {
    return 'phone_required';
  }
  if (text.includes('privacy preferences')) {
    return 'privacy_preferences';
  }
  if (text.includes("when's your birthday") || text.includes('date of birth')) {
    return 'birthday';
  }
  if (
    text.includes('pick your interests') ||
    text.includes('set a profile picture') ||
    text.includes('create a passkey') ||
    text.includes('never miss a moment')
  ) {
    return 'onboarding';
  }
  if (
    text.includes('confirm your account') ||
    text.includes('incorrect answer provided') ||
    (text.includes('forgot password?') && text.includes('login'))
  ) {
    return 'knowledge_check';
  }
  if (
    text.includes('verification code') ||
    (text.includes('confirm your email') && text.includes('code'))
  ) {
    return 'email_code';
  }
  if (
    text.includes('set up your account') ||
    text.includes('create your account') ||
    (text.includes('password') && !text.includes('email or username'))
  ) {
    return 'profile';
  }
  if (text.includes('email or username')) {
    try {
      const parsed = new URL(String(page.url ?? ''));
      if (parsed.hostname === 'x.com' && (parsed.pathname === '' || parsed.pathname === '/')) {
        return 'entry';
      }
      if (text.includes('select an option below') && !parsed.searchParams.get('username')) {
        return 'entry';
      }
    } catch {
      if (text.includes('select an option below')) {
        return 'entry';
      }
    }
    return 'email_confirmation';
  }
  if (String(page.url ?? '').includes('x.com/home')) {
    return 'home';
  }
  if (text.includes('for you') && text.includes("what's happening")) {
    return 'home';
  }
  return 'unknown';
}

function readXPageBranch(node: ControlNode): { page: BrowserState; branch: XPageBranch } {
  const page = browserGetState(node);
  const branch = classifyXPage(page);
  if (branch === 'phone_required') {
    const fields = queryElementSnapshot(
      { selector: 'input[name="phone"]', visibleOnly: true, max: 2 },
      node,
    );
    if (fields.url !== String(page.url ?? '') || fields.elements.length !== 1 || !fields.elements[0].visible) {
      return { page, branch: 'unknown' };
    }
  }
  return { page, branch };
}

function waitXPageBranch(
  node: ControlNode,
  timeoutMs: number,
  allowed: XPageBranch[],
): XPageBranch {
  const allowedSet = new Set<XPageBranch>(allowed);
  let lastPage: BrowserState = { url: '', title: '' };
  let matched: XPageBranch = 'unknown';

  const ok = waitForCondition(timeoutMs, () => {
    const { page, branch } = readXPageBranch(node);
    lastPage = page;
    if (allowedSet.has(branch) && branch !== 'unknown') {
      matched = branch;
      return true;
    }
    return false;
  });

  if (!ok) {
    throw new AmError(
      'BRANCH_TIMEOUT',
      `等待 X 注册页面分支失败（当前地址 ${String(lastPage.url ?? '').trim()}，页面文本 ${JSON.stringify(truncateText(String(lastPage.text ?? ''), 160))}）`,
    );
  }
  return matched;
}

function xAccountStatusForFailure(state: XRegistrationRuntimeState): string {
  if (state.riskControl) {
    return ACCOUNT_REGISTRATION_RISK_CONTROL;
  }
  if (!state.registrationStatus || state.registrationStatus === ACCOUNT_REGISTRATION_PENDING) {
    return ACCOUNT_REGISTRATION_FAILED;
  }
  return state.registrationStatus;
}

export function xAccountPluginDataForPersist(state: XRegistrationRuntimeState): Record<string, string> {
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_REGISTERED,
  };
  if (!state.alreadyRegistered) {
    values[ACCOUNT_FIELD_USERNAME] = String(state.username ?? '');
    values[ACCOUNT_FIELD_PASSWORD] = String(state.password ?? '');
  }
  return values;
}

function wrapXHandler(fn: (task: TaskLike) => NodeOutcome): (task: TaskLike) => NodeOutcome {
  return (task: TaskLike) => {
    try {
      return fn(task);
    } catch (err) {
      let message = errorMessageOf(err);
      try {
        const state = loadRegistrationState();
        for (const secret of [state.password ?? '', state.emailCode ?? '']) {
          if (secret.trim() !== '') {
            message = message.split(secret).join('[敏感信息]');
          }
        }
        state.failed = true;
        state.failureMessage = message;
        if (err instanceof XHumanVerificationError || message.includes('X 要求真人验证')) {
          state.humanVerification = true;
        }
        if (err instanceof XRiskControlError || message.includes('X 账号风控')) {
          state.riskControl = true;
          state.registrationStatus = ACCOUNT_REGISTRATION_RISK_CONTROL;
        }
        saveRegistrationState(state);
      } catch {
        // Ignore missing/corrupt state when persisting redacted error
      }
      return outcomeFailed(message);
    }
  };
}

function executeInitialize(task: TaskLike): NodeOutcome {
  if (loadBrowserNode()) {
    throw new AmError('BROWSER_ALREADY_INITIALIZED', 'X 浏览器已初始化，请先停止任务再重新初始化');
  }
  clearRuntimeResources();

  const request = xAccountPoolRequestForTask(task);
  let binding: AccountPoolBinding;
  try {
    binding = resolveAccountPool(request);
  } catch (err) {
    runtimeReportIssue({ message: errorMessageOf(err) });
    throw err;
  }
  saveRuntimeAccount(binding);
  runtimeSetRunAccount(accountRefOf(binding.account), binding.account.email);

  let proxyBinding: ProxyBinding;
  try {
    proxyBinding = resolveXProxy(task, binding.account);
  } catch (err) {
    runtimeReportIssue({ message: errorMessageOf(err) });
    throw err;
  }
  if (proxyBinding.enabled) {
    saveRuntimeProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding as Record<string, unknown>);
  }

  const webSessionCfg = (task.config?.webSession as Record<string, unknown> | undefined) ?? {};
  const initResp = controlNodesInitBrowser({
    persistenceMode: String(webSessionCfg.persistenceMode ?? 'temporary').trim() || 'temporary',
    accountRef: accountRefOf(binding.account),
    proxy: proxyBinding,
  });
  saveBrowserNode(initResp.node);

  const pluginData = accountPluginData(binding);
  if (String(pluginData[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim() === ACCOUNT_REGISTRATION_REGISTERED) {
    saveRegistrationState({
      username: String(pluginData[ACCOUNT_FIELD_USERNAME] ?? '').trim(),
      password: String(pluginData[ACCOUNT_FIELD_PASSWORD] ?? '').trim(),
      registrationStatus: ACCOUNT_REGISTRATION_REGISTERED,
    });
    am.log.info('X 账号侧载已标记为已注册，跳过注册流程。');
    return outcomeSignal(SIGNAL_ALREADY_REGISTERED);
  }

  const username = randomUsername();
  const name = randomName();
  const password = randomPassword(binding.account.email);
  saveRegistrationState({
    name,
    username,
    password,
    registrationStatus: ACCOUNT_REGISTRATION_PENDING,
    runMode: runModeFromConfig(task),
    proxyScope: proxyScopeForBinding(task, proxyBinding),
  });
  am.log.info(`待注册 X 账号已准备: ${binding.account.email}。`);
  return outcomeComplete();
}

function openXSignupPage(node: ControlNode): void {
  browserOpenURL(X_SIGNUP_URL, node);
  const ready = waitForCondition(X_PAGE_SETTLE_TIMEOUT_MS, () => {
    const page = queryElementSnapshot(
      { selector: X_EMAIL_INPUT_SELECTOR, visibleOnly: true, enabledOnly: true, max: 2 },
      node,
    );
    return page.elements.length === 1 && page.url.includes('x.com');
  });
  if (!ready) {
    throw new AmError('SIGNUP_PAGE_TIMEOUT', '等待 X 注册页就绪失败');
  }
}

function primeOnlyOpenSignup(task: TaskLike, node: ControlNode): NodeOutcome {
  const state = loadRegistrationState();
  const switched = switchToPrimaryXProxy(task, node, state);
  if (!switched) {
    state.failed = true;
    state.failureMessage = 'X 预热代理已打开注册页，但主代理不可用';
    saveRegistrationState(state);
    return outcomeFailed(state.failureMessage);
  }
  saveRegistrationState(state);
  am.log.info('X 代理：预热完成，已切到主代理打开注册页。');
  try {
    openXSignupPage(node);
  } catch (err) {
    state.failed = true;
    state.failureMessage = '主代理打开 X 注册页失败';
    saveRegistrationState(state);
    return outcomeFailed(`${state.failureMessage}: ${errorMessageOf(err)}`);
  }
  return outcomeComplete();
}

function dualOpenSignup(task: TaskLike, node: ControlNode, state: XRegistrationRuntimeState): NodeOutcome {
  if (state.dualSwitched) {
    state.failed = true;
    state.failureMessage = 'X 注册页无法打开；预热代理与主代理均失败';
    saveRegistrationState(state);
    return outcomeFailed(state.failureMessage);
  }
  const switched = switchToPrimaryXProxy(task, node, state);
  if (!switched) {
    state.failed = true;
    state.failureMessage = 'X 注册页无法打开；主代理不可用';
    saveRegistrationState(state);
    return outcomeFailed(state.failureMessage);
  }
  saveRegistrationState(state);
  am.log.warn('X 代理：预热代理打不开注册页，已切到主代理重试。');
  try {
    openXSignupPage(node);
  } catch (err) {
    state.failed = true;
    state.failureMessage = '主代理打开 X 注册页失败';
    saveRegistrationState(state);
    return outcomeFailed(`${state.failureMessage}: ${errorMessageOf(err)}`);
  }
  am.log.info('X 代理：主代理已打开注册页。');
  return outcomeComplete();
}

function proxyOpenSignupLoop(task: TaskLike, node: ControlNode): NodeOutcome {
  const state = loadRegistrationState();
  if (state.runMode === RUN_MODE_DUAL) {
    return dualOpenSignup(task, node, state);
  }
  for (let attempt = 1; attempt <= X_MAX_PROXY_SWITCHES; attempt += 1) {
    coolCurrentXProxy(task);
    const switched = switchToNextXProxy(task, node);
    if (!switched) {
      state.failed = true;
      state.failureMessage = 'X 注册页无法打开；已无可用出口';
      saveRegistrationState(state);
      return outcomeFailed(state.failureMessage);
    }
    try {
      openXSignupPage(node);
      am.log.info(`X 代理：第 ${attempt} 条出口打开注册页成功。`);
      return outcomeComplete();
    } catch {
      // Try next exit proxy
    }
  }
  const finalState = loadRegistrationState();
  finalState.failed = true;
  finalState.failureMessage = `X 注册页在 ${X_MAX_PROXY_SWITCHES} 条出口上均无法打开`;
  saveRegistrationState(finalState);
  return outcomeFailed(finalState.failureMessage);
}

function executeOpenSignup(task: TaskLike): NodeOutcome {
  const node = requireBrowserNode();
  try {
    openXSignupPage(node);
    am.log.info('打开 X 注册页。');
    if (runModeEnabled() === RUN_MODE_DUAL && !primeClickEnabled(task)) {
      const state = loadRegistrationState();
      if (!state.dualSwitched) {
        return primeOnlyOpenSignup(task, node);
      }
    }
    return outcomeComplete();
  } catch (err) {
    if (proxyFailoverEnabled()) {
      return proxyOpenSignupLoop(task, node);
    }
    throw err;
  }
}

function clickXEmailContinue(node: ControlNode): void {
  browserClick(
    { selector: X_EMAIL_CONTINUE_SELECTOR, pattern: X_CONTINUE_PATTERN, method: 'native' },
    node,
  );
}

function clickXContinue(node: ControlNode): void {
  runtimeSleep(700);
  browserClick(
    { selector: 'button', pattern: X_CONTINUE_PATTERN, method: 'native' },
    node,
  );
}

function typeXEmail(node: ControlNode, email: string): void {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      browserClick({ selector: X_EMAIL_INPUT_SELECTOR, method: 'native' }, node);
      browserExecuteAction('key_combo', { keys: ['Control', 'a'] }, 10_000, node);
      browserExecuteAction('human_type', { text: email, minDelayMs: 45, maxDelayMs: 120 }, 60_000, node);
      const snapshot = queryElementSnapshot(
        { selector: X_EMAIL_INPUT_SELECTOR, visibleOnly: true, max: 2 },
        node,
      );
      if (snapshot.elements.length !== 1 || snapshot.elements[0].value !== email) {
        lastErr = new Error(`X 注册邮箱输入值不匹配（期望 ${email}）`);
        continue;
      }
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? '输入 X 注册邮箱失败'));
}

function waitXEmailInput(node: ControlNode, timeoutMs: number): void {
  let lastUrl = '';
  const ok = waitForCondition(timeoutMs, () => {
    const page = queryElementSnapshot(
      { selector: X_EMAIL_INPUT_SELECTOR, visibleOnly: true, enabledOnly: true, max: 2 },
      node,
    );
    lastUrl = page.url;
    return page.elements.length === 1;
  });
  if (!ok) {
    throw new AmError('EMAIL_INPUT_TIMEOUT', `等待 X 邮箱输入框可编辑失败（地址 ${lastUrl.trim()}）`);
  }
}

function submitXEmailUntilBranch(node: ControlNode, email: string, timeoutMs: number): XPageBranch {
  waitXEmailInput(node, 20_000);
  typeXEmail(node, email);
  clickXEmailContinue(node);
  try {
    return waitXPageBranch(node, timeoutMs, [
      'email_confirmation',
      'email_code',
      'knowledge_check',
      'phone_required',
      'profile',
      'human_verification',
      'page_error',
    ]);
  } catch (err) {
    if (proxyFailoverEnabled()) {
      try {
        return classifyXPage(browserGetState(node));
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

function executeSubmitEmail(task: TaskLike): NodeOutcome {
  const node = requireBrowserNode();
  const binding = requireRuntimeAccount();
  const state = loadRegistrationState();
  const requestedAtMs = runtimeNow().unixMs;

  let branch: XPageBranch;
  try {
    branch = submitXEmailUntilBranch(node, binding.account.email, X_BRANCH_SETTLE_TIMEOUT_MS);
  } catch (err) {
    if (state.runMode !== RUN_MODE_SINGLE) {
      try {
        branch = classifyXPage(browserGetState(node));
      } catch {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (state.runMode !== RUN_MODE_SINGLE) {
    if (branch === 'human_verification') {
      state.humanVerification = true;
      state.failed = true;
      state.failureMessage = 'X 人脸验证：出口 IP 触发，换档案重试';
      saveRegistrationState(state);
      return outcomeFailed(state.failureMessage);
    }
    if (branch === 'phone_required') {
      state.riskControl = true;
      state.registrationStatus = ACCOUNT_REGISTRATION_RISK_CONTROL;
      state.failed = true;
      state.failureMessage = 'X 账号风控：要求手机号验证';
      saveRegistrationState(state);
      return outcomeFailed(state.failureMessage);
    }
    if (branch === 'entry' || branch === 'unknown') {
      let reason = xBranchRejectReason(branch);
      if (xHasAcceptedSubmission(node)) {
        reason = 'X 提交邮箱后页面未跳转（网络包有 2xx 响应）';
      }
      return rejectXProxyBranch(task, node, state, reason);
    }
    if (branch === 'page_error') {
      return rejectXProxyBranch(task, node, state, xBranchRejectReason(branch));
    }
    if (state.runMode === RUN_MODE_ROTATE || (state.runMode === RUN_MODE_DUAL && !state.dualSwitched)) {
      markCurrentXProxyUsed(task, state);
    }
  }

  state.emailCodeRequestedAtUnixMilli = requestedAtMs;
  saveRegistrationState(state);

  switch (branch) {
    case 'knowledge_check':
      state.alreadyRegistered = true;
      state.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;
      saveRegistrationState(state);
      am.log.info('X 返回账号确认页，判定该邮箱已注册。');
      return outcomeSignal(SIGNAL_ALREADY_REGISTERED);
    case 'email_confirmation':
      return outcomeSignal(SIGNAL_EMAIL_CONFIRMATION);
    case 'email_code':
      return outcomeSignal(SIGNAL_EMAIL_CODE_REQUIRED);
    case 'profile':
      return outcomeSignal(SIGNAL_PROFILE_REQUIRED);
    case 'phone_required':
      throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
    case 'human_verification':
      throw new XHumanVerificationError();
    case 'page_error':
      throw new AmError('PAGE_ERROR', 'X 提交邮箱失败：页面显示错误提示');
    default:
      throw new AmError('UNKNOWN_BRANCH', 'X 提交邮箱后未进入可识别的注册步骤');
  }
}

function executeConfirmEmail(): NodeOutcome {
  const node = requireBrowserNode();
  const binding = requireRuntimeAccount();
  typeXEmail(node, binding.account.email);

  const state = loadRegistrationState();
  state.emailCodeRequestedAtUnixMilli = runtimeNow().unixMs;
  saveRegistrationState(state);

  clickXEmailContinue(node);
  const branch = waitXPageBranch(node, X_BRANCH_SETTLE_TIMEOUT_MS, [
    'email_code',
    'knowledge_check',
    'phone_required',
    'profile',
    'human_verification',
    'page_error',
  ]);

  switch (branch) {
    case 'email_code':
      return outcomeSignal(SIGNAL_EMAIL_CODE_REQUIRED);
    case 'knowledge_check': {
      const updated = loadRegistrationState();
      updated.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;
      updated.alreadyRegistered = true;
      saveRegistrationState(updated);
      return outcomeSignal(SIGNAL_ALREADY_REGISTERED);
    }
    case 'phone_required':
      throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
    case 'human_verification':
      throw new XHumanVerificationError();
    case 'page_error':
      throw new AmError('PAGE_ERROR', 'X 确认邮箱失败：页面显示错误提示');
    case 'profile':
      return outcomeSignal(SIGNAL_PROFILE_REQUIRED);
    default:
      throw new AmError('UNKNOWN_BRANCH', 'X 确认邮箱后未进入可识别的注册步骤');
  }
}

function waitXPageBranchAfterCode(node: ControlNode, timeoutMs: number): XPageBranch {
  const startedAt = runtimeNow().unixMs;
  while (true) {
    const elapsed = runtimeNow().unixMs - startedAt;
    if (elapsed >= timeoutMs) {
      const page = browserGetState(node);
      throw new AmError(
        'CODE_SUBMIT_TIMEOUT',
        `X 验证码提交后未进入下一步（地址 ${String(page.url ?? '').trim()}，页面文本 ${JSON.stringify(truncateText(String(page.text ?? ''), 160))}）`,
      );
    }
    const { branch } = readXPageBranch(node);
    switch (branch) {
      case 'birthday':
      case 'profile':
        return branch;
      case 'phone_required':
        throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
      case 'human_verification':
        throw new XHumanVerificationError();
      case 'page_error':
        throw new AmError('PAGE_ERROR', 'X 验证码提交失败：页面显示错误提示');
      case 'email_code':
        if (elapsed < 20_000) {
          runtimeSleep(500);
          continue;
        }
        try {
          browserClick({ selector: 'button', pattern: X_CONTINUE_PATTERN, method: 'native' }, node);
        } catch {
          am.log.warn('X 验证码页未自动跳转，Continue 按钮不可点，继续等待页面变化。');
          runtimeSleep(1000);
          continue;
        }
        break;
      default:
        break;
    }
    runtimeSleep(500);
  }
}

function executeVerifyEmailCode(task: TaskLike): NodeOutcome {
  const node = requireBrowserNode();
  const binding = requireRuntimeAccount();
  const state = loadRegistrationState();
  const requestedAt = Number(state.emailCodeRequestedAtUnixMilli ?? 0);
  if (requestedAt <= 0) {
    throw new AmError('MISSING_CODE_TIMESTAMP', '缺少本轮 X 邮箱验证码请求时间');
  }

  const acc = (task.config?.account as Record<string, unknown> | undefined) ?? {};
  const timeoutSec = configHelpers.getInt(acc, 'emailCodeTimeoutSeconds', DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS);
  const code = waitForXEmailCode(binding.account, requestedAt, timeoutSec);

  browserFillCode(code, node);
  state.emailCode = code;
  saveRegistrationState(state);

  const branch = waitXPageBranchAfterCode(node, X_BRANCH_SETTLE_TIMEOUT_MS);
  if (branch === 'birthday') {
    am.log.info('X 邮箱验证码已提交。');
    return outcomeComplete();
  }
  if (branch === 'profile') {
    am.log.info('X 邮箱验证码已提交。');
    return outcomeSignal(SIGNAL_PROFILE_REQUIRED);
  }
  throw new AmError('UNEXPECTED_BRANCH', 'X 邮箱验证码提交后未进入生日或资料页');
}

function executeBirthday(): NodeOutcome {
  const node = requireBrowserNode();
  const fields = [
    { selector: 'select[name="date_of_birth-month"]', value: '3' },
    { selector: 'select[name="date_of_birth-day"]', value: '14' },
    { selector: 'select[name="date_of_birth-year"]', value: '1994' },
  ];
  for (const field of fields) {
    browserSelectOption({ selector: field.selector, value: field.value, method: 'native' }, node);
  }
  clickXContinue(node);
  const branch = waitXPageBranch(node, X_BRANCH_SETTLE_TIMEOUT_MS, [
    'profile',
    'phone_required',
    'human_verification',
    'page_error',
  ]);
  if (branch === 'phone_required') {
    throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
  }
  if (branch === 'human_verification') {
    throw new XHumanVerificationError();
  }
  if (branch === 'page_error') {
    throw new AmError('PAGE_ERROR', 'X 生日提交失败：页面显示错误提示');
  }
  am.log.info('X 生日已提交。');
  return outcomeComplete();
}

function fillXNative(node: ControlNode, selector: string, value: string): void {
  browserClick({ selector, method: 'native' }, node);
  browserExecuteAction('key_combo', { keys: ['Control', 'a'] }, 10_000, node);
  browserExecuteAction('human_type', { text: value, minDelayMs: 45, maxDelayMs: 120 }, 60_000, node);
  const snapshot = queryElementSnapshot({ selector, visibleOnly: true, max: 2 }, node);
  if (snapshot.elements.length !== 1 || snapshot.elements[0].value !== value) {
    throw new AmError('VALUE_MISMATCH', `输入值不匹配（期望 ${value}）`);
  }
}

function executeFillProfile(): NodeOutcome {
  const node = requireBrowserNode();
  const state = loadRegistrationState();
  if (!String(state.username ?? '').trim() || !String(state.password ?? '').trim()) {
    throw new AmError('EMPTY_CREDENTIALS', 'X 注册用户名或密码为空');
  }
  fillXNative(node, X_NAME_INPUT_SELECTOR, String(state.name ?? ''));
  fillXNative(node, X_USERNAME_INPUT_SELECTOR, String(state.username ?? ''));
  fillXNative(node, X_PASSWORD_INPUT_SELECTOR, String(state.password ?? ''));
  clickXContinue(node);

  const branch = waitXPageBranch(node, X_BRANCH_SETTLE_TIMEOUT_MS, [
    'privacy_preferences',
    'onboarding',
    'home',
    'phone_required',
    'human_verification',
    'page_error',
  ]);
  if (branch === 'privacy_preferences' || branch === 'onboarding' || branch === 'home') {
    return outcomeComplete();
  }
  if (branch === 'phone_required') {
    throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
  }
  if (branch === 'human_verification') {
    throw new XHumanVerificationError();
  }
  throw new AmError('UNKNOWN_BRANCH', 'X 资料提交后未进入可识别的下一步');
}

function executePrivacyPreferences(): NodeOutcome {
  const node = requireBrowserNode();
  const current = classifyXPage(browserGetState(node));
  if (current === 'onboarding' || current === 'home') {
    return outcomeComplete();
  }
  clickXContinue(node);
  const branch = waitXPageBranch(node, X_BRANCH_SETTLE_TIMEOUT_MS, ['onboarding', 'home']);
  if (branch !== 'home') {
    am.log.info('X 隐私偏好已确认。');
  }
  return outcomeComplete();
}

function executeFinishOnboarding(): NodeOutcome {
  const node = requireBrowserNode();
  const deadline = runtimeNow().unixMs + X_BRANCH_SETTLE_TIMEOUT_MS;
  while (runtimeNow().unixMs < deadline) {
    const page = browserGetState(node);
    if (classifyXPage(page) === 'home') {
      am.log.info('X 注册完成，已进入首页。');
      return outcomeComplete();
    }
    let clicked = false;
    for (const text of ['Skip for now', 'Skip', 'Not Now']) {
      try {
        browserClick({ selector: 'button', text, method: 'native' }, node);
        clicked = true;
        runtimeSleep(1000);
        break;
      } catch {
        // Button not present yet
      }
    }
    if (!clicked) {
      runtimeSleep(500);
    }
  }
  const finalPage = browserGetState(node);
  if (classifyXPage(finalPage) === 'home') {
    return outcomeComplete();
  }
  throw new AmError('ONBOARDING_TIMEOUT', `X 注册引导页未能跳过（地址 ${String(finalPage.url ?? '').trim()}）`);
}

function executeCheckRegistration(task: TaskLike): NodeOutcome {
  const node = requireBrowserNode();
  let lastPage: BrowserState = { url: '', title: '' };
  const ok = waitForCondition(X_BRANCH_SETTLE_TIMEOUT_MS, () => {
    const { page, branch } = readXPageBranch(node);
    lastPage = page;
    const pendingUrl = String(
      (page as { pendingUrl?: string; pendingURL?: string }).pendingUrl ??
        (page as { pendingURL?: string }).pendingURL ??
        '',
    );
    if (!xPageReady(page) || pendingUrl !== '') {
      return false;
    }
    if (branch === 'home') {
      return true;
    }
    if (branch === 'phone_required') {
      throw new XRiskControlError('X 注册要求手机号验证，当前邮箱注册链路无法继续');
    }
    if (branch === 'human_verification') {
      throw new XHumanVerificationError();
    }
    return false;
  });

  if (!ok) {
    throw new AmError(
      'CHECK_REGISTRATION_TIMEOUT',
      `等待 X 注册完成失败（地址 ${String(lastPage.url ?? '').trim()}，页面文本 ${JSON.stringify(truncateText(String(lastPage.text ?? ''), 160))}）`,
    );
  }

  const state = loadRegistrationState();
  if (state.holdForWorkBuddy || workBuddyHandoffEnabled(task)) {
    state.failed = true;
    state.failureMessage = 'X 注册成功，等待 WorkBuddy 接号';
    state.holdForWorkBuddy = true;
    state.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;
    saveRegistrationState(state);
    am.log.info('X 注册成功，已保留账号等待 WorkBuddy 接号。');
    return outcomeFailed(state.failureMessage);
  }

  state.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;
  saveRegistrationState(state);
  return outcomeComplete();
}

function executePersistAccount(task: TaskLike): NodeOutcome {
  const binding = requireRuntimeAccount();
  const state = loadRegistrationState();
  const values = xAccountPluginDataForPersist(state);
  setAccountPluginData(accountRefOf(binding.account), TASK_TYPE_X, values);
  const webSessionCfg = (task.config?.webSession as Record<string, unknown> | undefined) ?? {};
  const mode = String(webSessionCfg.persistenceMode ?? 'temporary').trim().toLowerCase() || 'temporary';
  const key =
    mode === 'account'
      ? accountWebSessionKey(binding.account.pool, binding.account.id)
      : mode === 'task'
        ? taskWebSessionKey(TASK_TYPE_X, parentTaskId(task))
        : '';
  const browserNode = loadBrowserNode();
  if (key && browserNode) {
    const snapshot = browserExportWebSession(browserNode);
    if (snapshotHasSessionData(snapshot)) {
      webSessionSave(key, snapshot);
    }
  }
  state.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;
  state.webSessionFinalized = true;
  saveRegistrationState(state);
  am.log.info('X 注册资料已保存。');
  return outcomeComplete();
}

function executeComplete(task: TaskLike): NodeOutcome {
  let state: XRegistrationRuntimeState = {};
  let loadErrMsg = '';
  try {
    state = loadRegistrationState();
  } catch (err) {
    loadErrMsg = errorMessageOf(err);
  }

  const failed = loadErrMsg !== '' || Boolean(state.failed);
  let message = String(state.failureMessage ?? '').trim();
  if (loadErrMsg) {
    message = loadErrMsg;
  }

  const cleanupErrors: string[] = [];
  const accountBinding = loadRuntimeAccount();

  if (failed && !state.humanVerification && accountBinding?.account) {
    const status = xAccountStatusForFailure(state);
    const values: Record<string, string> = {
      [ACCOUNT_FIELD_REGISTRATION_STATUS]: status,
    };
    if (
      status === ACCOUNT_REGISTRATION_REGISTERED &&
      !state.alreadyRegistered &&
      String(state.username ?? '').trim() !== '' &&
      String(state.password ?? '').trim() !== ''
    ) {
      values[ACCOUNT_FIELD_USERNAME] = String(state.username ?? '');
      values[ACCOUNT_FIELD_PASSWORD] = String(state.password ?? '');
    }
    try {
      setAccountPluginData(accountRefOf(accountBinding.account), TASK_TYPE_X, values);
    } catch (err) {
      cleanupErrors.push(`更新 X 失败状态异常: ${errorMessageOf(err)}`);
    }
  }

  const browserNode = loadBrowserNode();
  if (browserNode) {
    try {
      controlNodesReleaseBrowser(browserNode);
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  const proxyBinding = loadRuntimeProxy();
  if (proxyBinding?.enabled) {
    const workerId = taskWorkerId(task);
    if (!failed && state.runMode === RUN_MODE_SINGLE && accountBinding?.account) {
      try {
        setAccountPluginData(
          accountRefOf(accountBinding.account),
          TASK_TYPE_X,
          accountPluginProxyValues(proxyBinding),
        );
      } catch (err) {
        cleanupErrors.push(`记录 X 账号最后代理失败: ${errorMessageOf(err)}`);
      }
    }
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
    if (taskExecutionId(task) === parentTaskId(task)) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        cleanupErrors.push(errorMessageOf(err));
      }
    }
  }

  if (accountBinding?.account) {
    try {
      releaseTaskAccounts(taskWorkerId(task));
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  clearRuntimeResources();

  if (cleanupErrors.length > 0) {
    const joined = failed && message ? `${message}; ${cleanupErrors.join('; ')}` : cleanupErrors.join('; ');
    return outcomeFailed(joined);
  }
  if (failed) {
    return outcomeComplete(undefined, {
      resultCode: 'failure',
      resultMessage: message || 'X 注册失败',
    });
  }
  return outcomeComplete(undefined, { resultCode: 'success' });
}

const WRAPPED_HANDLERS: Record<string, (task: TaskLike) => NodeOutcome> = {
  [HANDLER_INITIALIZE]: wrapXHandler(executeInitialize),
  [HANDLER_OPEN_SIGNUP]: wrapXHandler(executeOpenSignup),
  [HANDLER_SUBMIT_EMAIL]: wrapXHandler(executeSubmitEmail),
  [HANDLER_CONFIRM_EMAIL]: wrapXHandler(() => executeConfirmEmail()),
  [HANDLER_VERIFY_EMAIL_CODE]: wrapXHandler(executeVerifyEmailCode),
  [HANDLER_BIRTHDAY]: wrapXHandler(() => executeBirthday()),
  [HANDLER_FILL_PROFILE]: wrapXHandler(() => executeFillProfile()),
  [HANDLER_PRIVACY_PREFERENCES]: wrapXHandler(() => executePrivacyPreferences()),
  [HANDLER_FINISH_ONBOARDING]: wrapXHandler(() => executeFinishOnboarding()),
  [HANDLER_CHECK_REGISTRATION]: wrapXHandler(executeCheckRegistration),
  [HANDLER_PERSIST_ACCOUNT]: wrapXHandler(executePersistAccount),
};

export function executeNode(req: NodeRequest): NodeOutcome {
  const rawTask = (req.task as TaskLike | undefined) ?? {};
  const task: TaskLike = {
    ...rawTask,
    runWorkerId: req.workerId ?? rawTask.runWorkerId,
    executionId: req.executionId ?? rawTask.executionId,
    parentTaskId: req.parentTaskId ?? rawTask.parentTaskId,
    runGeneration: req.runGeneration ?? rawTask.runGeneration,
    runIndex: req.runIndex ?? rawTask.runIndex,
    batchAccount: req.batchAccount ?? rawTask.batchAccount,
  };
  const handler = String(req.handler ?? '').trim();
  if (handler === HANDLER_COMPLETE) {
    return executeComplete(task);
  }
  const fn = WRAPPED_HANDLERS[handler];
  if (!fn) {
    return outcomeFailed(`unknown x node handler: ${handler}`);
  }
  return fn(task);
}
