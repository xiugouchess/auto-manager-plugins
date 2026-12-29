import { AmError, NodeOutcome, NodeRequest, outcomeComplete, outcomeFailed, outcomeSignal } from '@am/sdk';
import {
  AccountPoolBinding,
  BrowserState,
  ControlNode,
  accountRefOf,
  browserClick,
  browserFill,
  browserGetState,
  browserOpenURL,
  browserSolveHcaptcha,
  buildAccountPoolRequest as buildCommonAccountPoolRequest,
  buildProxyRequest as buildCommonProxyRequest,
  configHelpers,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
} from '@am/compat';
import {
  HANDLER_CHECK_RESULT,
  HANDLER_CLOSE_PAYMENT,
  HANDLER_COMPLETE,
  HANDLER_DIAGNOSTIC_COMPLETE,
  HANDLER_DIAGNOSTIC_FILL_IDENTITY,
  HANDLER_DIAGNOSTIC_INITIALIZE,
  HANDLER_DIAGNOSTIC_OPEN_SIGNUP,
  HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA,
  HANDLER_FILL_ACCOUNT,
  HANDLER_FILL_ADDRESS,
  HANDLER_FILL_IDENTITY,
  HANDLER_FILL_PAYMENT,
  HANDLER_INITIALIZE,
  HANDLER_LAUNCH_ACQUIRE_PROXY,
  HANDLER_LAUNCH_COMPLETE,
  HANDLER_LAUNCH_CREATE_INSTANCE,
  HANDLER_LAUNCH_DISCOVER_RESOURCES,
  HANDLER_LAUNCH_INITIALIZE,
  HANDLER_OPEN_PAYMENT,
  HANDLER_OPEN_SIGNUP,
  HANDLER_OPEN_VERIFICATION,
  HANDLER_READ_VERIFICATION,
  HANDLER_SELECT_HOME_REGION,
  HANDLER_SEND_VERIFICATION,
  HANDLER_SOLVE_CAPTCHA,
  HANDLER_SUBMIT_REGISTRATION,
  HANDLER_WAIT_FOR_INSPECTION,
  MODULE_SETTING_ADDRESS1,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_CARD_TYPE,
  MODULE_SETTING_CITY,
  MODULE_SETTING_DEPARTMENT_NAME,
  MODULE_SETTING_EXPIRY_MONTH,
  MODULE_SETTING_EXPIRY_YEAR,
  MODULE_SETTING_FIRST_NAME,
  MODULE_SETTING_HOME_REGION,
  MODULE_SETTING_LAST_NAME,
  MODULE_SETTING_PASSWORD,
  MODULE_SETTING_PHONE_NUMBER,
  MODULE_SETTING_POSTAL_CODE,
  MODULE_SETTING_PROVINCE,
  RUNTIME_STATE_FAILURE,
  RUNTIME_STATE_PAYMENT_VERIFIED,
  RUNTIME_STATE_TRIAL_SUBMITTED,
  RUNTIME_STATE_VERIFICATION_REQUESTED_AT,
  SIGNAL_EMAIL_VERIFICATION_FAILED,
  SIGNAL_POSSIBLE_SUCCESS,
  SIGNAL_REGISTRATION_REJECTED,
  TASK_TYPE_ORACLE,
} from './contract.ts';
import { executeOpenVerification, executeReadVerification } from './email.ts';
import {
  ORACLE_COUNTRY_OPTION_SELECTOR,
  checkConsent,
  executeFillAccount,
  executeFillAddress,
  executeOpenPayment,
  executeSelectHomeRegion,
  requireSignupPage,
  waitFormElement,
} from './forms.ts';
import { homeRegionName } from './options.ts';
import { executeClosePayment, executeFillPayment } from './payment.ts';
import {
  executeLaunchAcquireProxy,
  executeLaunchComplete,
  executeLaunchCreateInstance,
  executeLaunchDiscoverResources,
  executeLaunchInitialize,
} from './launch.ts';
import {
  ORACLE_PAGE_TIMEOUT_MS,
  ORACLE_SIGNUP_URL,
  ProxyBinding,
  TaskLike,
  checkEmailVerificationError,
  clearRuntimeAccount,
  clearRuntimeResources,
  errorMessageOf,
  isSignupOrigin,
  loadBrowserNode,
  loadRuntimeAccount,
  loadRuntimeProxy,
  moduleString,
  pendingUrlOf,
  queryElementSnapshot,
  redactOracleSecrets,
  requireBrowserNode,
  saveBrowserNode,
  saveRuntimeAccount,
  saveRuntimeProxy,
  stateGet,
  stateSet,
  taskExecutionId,
  taskWorkerId,
  parentTaskId,
  waitForCondition,
  wrapOracleHandler,
} from './runtime.ts';

export function validateIdentityInput(task: TaskLike): void {
  for (const field of [
    { key: MODULE_SETTING_BILLING_COUNTRY, label: '账单国家/地区' },
    { key: MODULE_SETTING_FIRST_NAME, label: 'First Name' },
    { key: MODULE_SETTING_LAST_NAME, label: 'Last Name' },
  ]) {
    if (moduleString(task, field.key) === '') {
      throw new AmError('MISSING_INPUT', `请在 Oracle 任务设置中填写${field.label}`);
    }
  }
}

export function validateRegistrationInput(task: TaskLike): void {
  validateIdentityInput(task);
  if (moduleString(task, MODULE_SETTING_BILLING_COUNTRY) === 'Japan' && moduleString(task, MODULE_SETTING_DEPARTMENT_NAME) === '') {
    throw new AmError('MISSING_DEPARTMENT', '请在 Oracle 任务设置中填写部门名称（Department Name，日本账单国家必填）');
  }
  for (const field of [
    { key: MODULE_SETTING_PASSWORD, label: '注册密码' },
    { key: MODULE_SETTING_HOME_REGION, label: '主区域' },
    { key: MODULE_SETTING_ADDRESS1, label: '地址1' },
    { key: MODULE_SETTING_CITY, label: '城市' },
    { key: MODULE_SETTING_PROVINCE, label: '省份' },
    { key: MODULE_SETTING_POSTAL_CODE, label: '邮编' },
    { key: MODULE_SETTING_PHONE_NUMBER, label: '电话号码' },
    { key: MODULE_SETTING_CARD_TYPE, label: '卡类型' },
    { key: MODULE_SETTING_CARD_NUMBER, label: '卡号' },
    { key: MODULE_SETTING_EXPIRY_MONTH, label: '有效期月份' },
    { key: MODULE_SETTING_EXPIRY_YEAR, label: '有效期年份' },
    { key: MODULE_SETTING_CARD_CVN, label: 'CVN' },
  ]) {
    if (moduleString(task, field.key) === '') {
      throw new AmError('MISSING_INPUT', `请在 Oracle 任务设置中填写${field.label}`);
    }
  }
  if (!homeRegionName(moduleString(task, MODULE_SETTING_HOME_REGION))) {
    throw new AmError('INVALID_HOME_REGION', '请选择有效的 Oracle 主区域');
  }
  const cardType = moduleString(task, MODULE_SETTING_CARD_TYPE);
  if (!['visa', 'mastercard', 'amex'].includes(cardType)) {
    throw new AmError('INVALID_CARD_TYPE', '请选择 Visa、Mastercard 或 American Express');
  }
  const monthStr = moduleString(task, MODULE_SETTING_EXPIRY_MONTH);
  if (!/^-?\d+$/.test(monthStr)) {
    throw new AmError('INVALID_EXPIRY_MONTH', '信用卡有效期月份必须为 1–12');
  }
  const month = Number.parseInt(monthStr, 10);
  if (month < 1 || month > 12) {
    throw new AmError('INVALID_EXPIRY_MONTH', '信用卡有效期月份必须为 1–12');
  }
  const yearStr = moduleString(task, MODULE_SETTING_EXPIRY_YEAR);
  if (!/^\d+$/.test(yearStr) || (yearStr.length !== 2 && yearStr.length !== 4)) {
    throw new AmError('INVALID_EXPIRY_YEAR', '信用卡有效期年份必须为两位或四位数字');
  }
}

function buildAccountPoolRequest(task: TaskLike): Record<string, unknown> {
  const acc = (task.config?.account as Record<string, unknown> | undefined) ?? {};
  const workerId = taskWorkerId(task);
  const pId = parentTaskId(task) || workerId;
  const taskExt = task as TaskLike & { runIndex?: number; batchAccount?: Record<string, unknown> | null };
  return buildCommonAccountPoolRequest({
    taskType: String(task.moduleId ?? TASK_TYPE_ORACLE),
    taskId: workerId,
    leaseScope: pId,
    accountConfig: acc,
    runIndex: taskExt.runIndex,
    batchAccount: taskExt.batchAccount ?? null,
  });
}

function buildProxyRequest(task: TaskLike): Record<string, unknown> {
  const cfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const workerId = taskWorkerId(task);
  const pId = parentTaskId(task) || workerId;
  return buildCommonProxyRequest({
    taskId: workerId,
    parentTaskId: pId,
    workerId,
    allocationScope: pId,
    proxyConfig: cfg,
  });
}

function executeInitialize(task: TaskLike): NodeOutcome {
  validateRegistrationInput(task);
  if (loadBrowserNode()) {
    throw new AmError('BROWSER_ALREADY_INITIALIZED', 'Oracle 浏览器已初始化，请先停止任务再重新初始化');
  }
  clearRuntimeResources();

  const account = resolveAccountPool(buildAccountPoolRequest(task));
  saveRuntimeAccount(account);
  runtimeSetRunAccount(accountRefOf(account.account), account.account.email);

  const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase() || 'none';
  let binding: ProxyBinding = {};
  if (proxySource !== 'none') {
    binding = proxyResolveBrowser(buildProxyRequest(task)) as ProxyBinding;
    if (!binding.enabled) {
      throw new AmError('MISSING_PROXY', 'Oracle 未获取到配置的代理');
    }
    saveRuntimeProxy(binding);
    runtimeSetRunProxy(binding as Record<string, unknown>);
  }

  const webSessionCfg = (task.config?.webSession as Record<string, unknown> | undefined) ?? {};
  const initResp = controlNodesInitBrowser({
    persistenceMode: String(webSessionCfg.persistenceMode ?? 'task').trim() || 'task',
    accountRef: accountRefOf(account.account),
    proxy: binding,
  });
  saveBrowserNode(initResp.node);
  return outcomeComplete();
}

function executeOpenSignup(): NodeOutcome {
  const node = requireBrowserNode();
  browserOpenURL(ORACLE_SIGNUP_URL, node);
  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const page = queryElementSnapshot(
      { selectors: ['#firstName', '#lastName', '#email'], visibleOnly: true, max: 3 },
      node,
    );
    return isSignupOrigin(page.url) && page.elements.length === 3;
  });
  if (!ok) {
    throw new AmError('SIGNUP_TIMEOUT', '等待 Oracle 注册表单失败');
  }
  return outcomeComplete();
}

function executeFillIdentity(task: TaskLike): NodeOutcome {
  validateIdentityInput(task);
  const node = requireBrowserNode();
  const binding = loadRuntimeAccount();
  if (!binding?.account || !String(binding.account.email ?? '').trim()) {
    throw new AmError('MISSING_EMAIL', 'Oracle 注册邮箱尚未初始化');
  }
  const page = browserGetState(node);
  if (!isSignupOrigin(String(page.url ?? ''))) {
    throw new AmError('INVALID_ORIGIN', '当前页面不是 Oracle 注册站点');
  }

  browserClick({ selector: 'label.redwoodSelect', method: 'native' }, node);
  const options = queryElementSnapshot(
    { selector: ORACLE_COUNTRY_OPTION_SELECTOR, visibleOnly: true, max: 300 },
    node,
  );
  const country = moduleString(task, MODULE_SETTING_BILLING_COUNTRY);
  const matched = options.elements.find((opt) => String(opt.text ?? '').trim() === country);
  const optionId = String(matched?.id ?? '');
  if (!optionId) {
    throw new AmError('UNKNOWN_COUNTRY_OPTION', `Oracle 账单国家选项不存在: ${country}`);
  }
  browserClick({ selector: `#${optionId}`, method: 'native' }, node);

  for (const field of [
    { selector: '#firstName', value: moduleString(task, MODULE_SETTING_FIRST_NAME) },
    { selector: '#lastName', value: moduleString(task, MODULE_SETTING_LAST_NAME) },
    { selector: '#email', value: binding.account.email },
  ]) {
    browserFill(field.selector, field.value, node);
  }
  browserClick({ selector: 'h2.title6', method: 'native' }, node);
  return outcomeComplete();
}

function captchaReady(node: ControlNode): boolean {
  const page = queryElementSnapshot({ selector: '#verifyMyEmail', max: 1 }, node);
  if (!isSignupOrigin(page.url)) {
    throw new AmError('INVALID_ORIGIN', '当前页面不是 Oracle 注册站点');
  }
  if (page.elements.length !== 1 || !page.elements[0].visible) {
    throw new AmError('VERIFY_BTN_MISSING', 'Oracle 邮箱验证按钮不存在');
  }
  return Boolean(page.elements[0].enabled);
}

function executeSolveCaptcha(): NodeOutcome {
  const node = requireBrowserNode();
  const page = browserGetState(node);
  if (!isSignupOrigin(String(page.url ?? ''))) {
    throw new AmError('INVALID_ORIGIN', '当前页面不是 Oracle 注册站点');
  }
  const result = browserSolveHcaptcha(
    { pageMode: 'current_page', pageUrl: page.url },
    node,
  );
  const phase = String(result?.phase ?? '').trim();
  if (!result || (phase !== 'passed' && phase !== 'page_changed')) {
    const msg =
      String(result?.message ?? '').trim() ||
      String(result?.rejectReason ?? '').trim() ||
      (phase ? `hCaptcha phase=${phase}` : 'hCaptcha challenge was not solved');
    throw new AmError('CAPTCHA_UNSOLVED', msg);
  }
  const ok = waitForCondition(5000, () => captchaReady(node));
  if (!ok) {
    throw new AmError('VERIFY_BTN_NOT_READY', 'Oracle 邮箱验证按钮未就绪');
  }
  return outcomeComplete();
}

function executeDiagnosticSolveCaptcha(): NodeOutcome {
  const node = requireBrowserNode();
  const page = browserGetState(node);
  if (!isSignupOrigin(String(page.url ?? ''))) {
    throw new AmError('INVALID_ORIGIN', '当前页面不是 Oracle 注册站点');
  }
  const result = browserSolveHcaptcha(
    { pageMode: 'current_page', pageUrl: page.url },
    node,
  );
  const phase = String(result?.phase ?? '').trim();
  const token = String(result?.token ?? '').trim();
  if (!result || phase !== 'passed' || token === '') {
    const msg =
      String(result?.message ?? '').trim() ||
      String(result?.rejectReason ?? '').trim() ||
      (phase ? `hCaptcha phase=${phase}` : 'hCaptcha 未返回 token');
    throw new AmError('CAPTCHA_UNSOLVED', msg);
  }
  am.log.info('Oracle 注册诊断已通过 hCaptcha 并拿到 token，立即结束');
  return outcomeComplete(
    { phase, tokenLength: token.length },
    { resultCode: 'success', resultMessage: 'Oracle 注册诊断：已通过 hCaptcha 并拿到 token' },
  );
}

function executeDiagnosticInitialize(task: TaskLike): NodeOutcome {
  validateIdentityInput(task);
  if (loadBrowserNode()) {
    throw new AmError('BROWSER_ALREADY_INITIALIZED', 'Oracle 诊断浏览器已初始化，请先停止任务再重新初始化');
  }
  clearRuntimeResources();
  const account = resolveAccountPool(buildAccountPoolRequest(task));
  saveRuntimeAccount(account);
  runtimeSetRunAccount(accountRefOf(account.account), account.account.email);

  const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase() || 'none';
  let binding: ProxyBinding = {};
  if (proxySource !== 'none') {
    binding = proxyResolveBrowser(buildProxyRequest(task)) as ProxyBinding;
    if (!binding.enabled) {
      throw new AmError('MISSING_PROXY', 'Oracle 诊断未获取到配置的代理');
    }
    saveRuntimeProxy(binding);
    runtimeSetRunProxy(binding as Record<string, unknown>);
  }
  const webSessionCfg = (task.config?.webSession as Record<string, unknown> | undefined) ?? {};
  const initResp = controlNodesInitBrowser({
    persistenceMode: String(webSessionCfg.persistenceMode ?? 'temporary').trim() || 'temporary',
    accountRef: accountRefOf(account.account),
    proxy: binding,
  });
  saveBrowserNode(initResp.node);
  return outcomeComplete();
}

function executeSendVerification(): NodeOutcome {
  const node = requireBrowserNode();
  const page = browserGetState(node);
  if (isSignupOrigin(String(page.url ?? '')) && String(page.text ?? '').includes('Email verification link sent')) {
    if (!stateGet(RUNTIME_STATE_VERIFICATION_REQUESTED_AT)) {
      throw new AmError('MISSING_REQUEST_TIME', '缺少本轮 Oracle 邮件发送时间，请重新启动注册');
    }
    return outcomeComplete();
  }
  if (!captchaReady(node)) {
    throw new AmError('VERIFY_BTN_DISABLED', 'Oracle 邮箱验证按钮尚未就绪，无法发送验证邮件');
  }
  stateSet(RUNTIME_STATE_VERIFICATION_REQUESTED_AT, String(runtimeNow().unixMs));
  browserClick({ selector: '#verifyMyEmail', method: 'native' }, node);
  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const nextPage = browserGetState(node);
    const text = String(nextPage.text ?? '');
    checkEmailVerificationError(text);
    return isSignupOrigin(String(nextPage.url ?? '')) && text.includes('Email verification link sent');
  });
  if (!ok) {
    throw new AmError('SEND_VERIFICATION_TIMEOUT', 'Oracle 未确认验证邮件已发送');
  }
  am.log.info('Oracle 已确认发送验证邮件');
  return outcomeComplete();
}

function executeSubmitRegistration(): NodeOutcome {
  const node = requireSignupPage();
  if (stateGet(RUNTIME_STATE_TRIAL_SUBMITTED) === 'true') {
    return outcomeComplete();
  }
  if (stateGet(RUNTIME_STATE_PAYMENT_VERIFIED) !== 'true') {
    throw new AmError('PAYMENT_NOT_VERIFIED', '尚未确认信用卡验证完成，不能提交 Oracle 注册');
  }
  checkConsent(node, '.agreementComponent');
  try {
    waitFormElement(node, { selector: '#startMyTrialBtn', enabledOnly: true });
  } catch (err) {
    throw new AmError('TRIAL_BTN_DISABLED', `Oracle 开始免费试用按钮未启用: ${errorMessageOf(err)}`);
  }
  stateSet(RUNTIME_STATE_TRIAL_SUBMITTED, 'true');
  browserClick({ selector: '#startMyTrialBtn', method: 'native' }, node);
  am.log.info('已提交 Oracle 免费试用注册，等待站点结果');
  return outcomeComplete();
}

export function registrationFailure(text: string): { signal: string; message: string } {
  try {
    checkEmailVerificationError(text);
  } catch (err) {
    return {
      signal: SIGNAL_EMAIL_VERIFICATION_FAILED,
      message: errorMessageOf(err),
    };
  }
  const lower = String(text ?? '').toLowerCase();
  if (
    lower.includes("we're unable to complete your sign up") ||
    lower.includes('error occurred while creating your account')
  ) {
    return {
      signal: SIGNAL_REGISTRATION_REJECTED,
      message: 'Oracle 拒绝注册（ABC 错误：资料、位置/身份或重复账号检查未通过）',
    };
  }
  return { signal: '', message: '' };
}

export function possibleRegistrationPage(page: BrowserState, blocked: boolean): boolean {
  let host = '';
  try {
    const parsed = new URL(String(page.url ?? ''));
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      /^https:\/\/[^/]*@/.test(String(page.url ?? ''))
    ) {
      return false;
    }
    host = parsed.hostname;
  } catch {
    return false;
  }
  if (host !== 'oracle.com' && !host.endsWith('.oracle.com')) {
    return false;
  }
  const text = String(page.text ?? '').toLowerCase();
  const lastNavErr = String((page as { lastNavigationError?: string }).lastNavigationError ?? '');
  const readyState = String((page as { readyState?: string }).readyState ?? '');
  return (
    !blocked &&
    lastNavErr === '' &&
    pendingUrlOf(page) === '' &&
    (readyState === 'interactive' || readyState === 'complete') &&
    String(page.text ?? '').trim() !== '' &&
    !text.includes('by clicking start my free trial') &&
    !text.includes('error')
  );
}

function executeCheckResult(): NodeOutcome {
  const node = requireBrowserNode();
  if (stateGet(RUNTIME_STATE_TRIAL_SUBMITTED) !== 'true') {
    throw new AmError('NOT_SUBMITTED', '尚未提交 Oracle 注册，不能判定注册结果');
  }
  let stableSinceMs = 0;
  let stableUrl = '';
  let outcome: NodeOutcome = outcomeComplete();

  const ok = waitForCondition(300_000, () => {
    const page = browserGetState(node);
    const { signal, message } = registrationFailure(String(page.text ?? ''));
    if (message !== '') {
      stateSet(RUNTIME_STATE_FAILURE, message);
      outcome = outcomeFailed(message, { signal, resultCode: 'failure' });
      return true;
    }
    if (!possibleRegistrationPage(page, false)) {
      stableSinceMs = 0;
      return false;
    }
    const blockers = queryElementSnapshot(
      {
        selector:
          '.agreementComponent, #startMyTrialBtn, #firstName, #address1, #opayifrm, [aria-busy="true"], [role="progressbar"], .spinner, .loading, .icon.error',
        visibleOnly: true,
        max: 10,
      },
      node,
    );
    if (blockers.elements.length !== 0 || blockers.url !== String(page.url ?? '')) {
      stableSinceMs = 0;
      return false;
    }
    const now = runtimeNow().unixMs;
    if (stableSinceMs === 0 || stableUrl !== String(page.url ?? '')) {
      stableSinceMs = now;
      stableUrl = String(page.url ?? '');
    }
    if (now - stableSinceMs < 3000) {
      return false;
    }
    outcome = outcomeSignal(SIGNAL_POSSIBLE_SUCCESS);
    return true;
  });

  if (!ok) {
    throw new AmError('CHECK_RESULT_TIMEOUT', '等待 Oracle 注册结果失败（尚未确认成功）');
  }
  return outcome;
}

function executeWaitForInspection(): NodeOutcome {
  const node = requireBrowserNode();
  am.log.info('疑似注册成功，尚未确认；保留浏览器现场，等待手动停止任务');
  while (true) {
    const page = browserGetState(node);
    const { message } = registrationFailure(String(page.text ?? ''));
    if (message !== '') {
      throw new AmError('REGISTRATION_FAILED', message);
    }
    runtimeSleep(2000);
  }
}

function executeComplete(task: TaskLike): NodeOutcome {
  const failure = stateGet(RUNTIME_STATE_FAILURE);
  const cleanupErrors: string[] = [];

  const browserNode = loadBrowserNode();
  if (browserNode) {
    try {
      controlNodesReleaseBrowser(browserNode);
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  const account = loadRuntimeAccount();
  if (account?.account) {
    try {
      releaseTaskAccounts(taskWorkerId(task));
      clearRuntimeAccount();
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  const proxy = loadRuntimeProxy();
  if (proxy?.enabled) {
    const workerId = taskWorkerId(task);
    if (failure === '') {
      try {
        runtimeSetLastProxy(proxy);
      } catch (err) {
        cleanupErrors.push(errorMessageOf(err));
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

  try {
    clearRuntimeResources();
  } catch (err) {
    cleanupErrors.push(errorMessageOf(err));
  }

  if (cleanupErrors.length > 0) {
    const cleanupMessage = cleanupErrors.join('; ');
    return outcomeFailed(failure !== '' ? `${failure}; ${cleanupMessage}` : cleanupMessage);
  }
  if (failure !== '') {
    return outcomeComplete(undefined, { resultCode: 'failure', resultMessage: failure });
  }
  return outcomeComplete();
}

const HANDLER_MAP: Record<string, (task: TaskLike) => NodeOutcome> = {
  [HANDLER_INITIALIZE]: wrapOracleHandler(executeInitialize),
  [HANDLER_OPEN_SIGNUP]: wrapOracleHandler(() => executeOpenSignup()),
  [HANDLER_FILL_IDENTITY]: wrapOracleHandler(executeFillIdentity),
  [HANDLER_SOLVE_CAPTCHA]: wrapOracleHandler(() => executeSolveCaptcha()),
  [HANDLER_SEND_VERIFICATION]: wrapOracleHandler(() => executeSendVerification()),
  [HANDLER_READ_VERIFICATION]: wrapOracleHandler((task) => {
    executeReadVerification(task);
    return outcomeComplete();
  }),
  [HANDLER_OPEN_VERIFICATION]: wrapOracleHandler(() => {
    executeOpenVerification();
    return outcomeComplete();
  }),
  [HANDLER_FILL_ACCOUNT]: wrapOracleHandler((task) => {
    executeFillAccount(task);
    return outcomeComplete();
  }),
  [HANDLER_SELECT_HOME_REGION]: wrapOracleHandler((task) => {
    executeSelectHomeRegion(task);
    return outcomeComplete();
  }),
  [HANDLER_FILL_ADDRESS]: wrapOracleHandler((task) => {
    executeFillAddress(task);
    return outcomeComplete();
  }),
  [HANDLER_OPEN_PAYMENT]: wrapOracleHandler(() => {
    executeOpenPayment();
    return outcomeComplete();
  }),
  [HANDLER_FILL_PAYMENT]: wrapOracleHandler((task) => {
    executeFillPayment(task);
    return outcomeComplete();
  }),
  [HANDLER_CLOSE_PAYMENT]: wrapOracleHandler(() => {
    executeClosePayment();
    return outcomeComplete();
  }),
  [HANDLER_SUBMIT_REGISTRATION]: wrapOracleHandler(() => executeSubmitRegistration()),
  [HANDLER_CHECK_RESULT]: wrapOracleHandler(() => executeCheckResult()),
  [HANDLER_WAIT_FOR_INSPECTION]: wrapOracleHandler(() => executeWaitForInspection()),
  [HANDLER_COMPLETE]: wrapOracleHandler(executeComplete),
  [HANDLER_DIAGNOSTIC_INITIALIZE]: wrapOracleHandler(executeDiagnosticInitialize),
  [HANDLER_DIAGNOSTIC_OPEN_SIGNUP]: wrapOracleHandler(() => executeOpenSignup()),
  [HANDLER_DIAGNOSTIC_FILL_IDENTITY]: wrapOracleHandler(executeFillIdentity),
  [HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA]: wrapOracleHandler(() => executeDiagnosticSolveCaptcha()),
  [HANDLER_DIAGNOSTIC_COMPLETE]: wrapOracleHandler(executeComplete),
  [HANDLER_LAUNCH_INITIALIZE]: wrapOracleHandler(executeLaunchInitialize),
  [HANDLER_LAUNCH_ACQUIRE_PROXY]: wrapOracleHandler(executeLaunchAcquireProxy),
  [HANDLER_LAUNCH_DISCOVER_RESOURCES]: wrapOracleHandler(executeLaunchDiscoverResources),
  [HANDLER_LAUNCH_CREATE_INSTANCE]: wrapOracleHandler(executeLaunchCreateInstance),
  [HANDLER_LAUNCH_COMPLETE]: wrapOracleHandler(executeLaunchComplete),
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
  const fn = HANDLER_MAP[handler];
  if (!fn) {
    return outcomeFailed(`unknown oracle node handler: ${handler}`);
  }
  // Redact secrets identically if executeComplete fails unexpectedly before clean exit
  try {
    return fn(task);
  } catch (err) {
    return outcomeFailed(redactOracleSecrets(task, errorMessageOf(err)));
  }
}
