import { AmError, type NodeOutcome, type NodeRequest, outcomeComplete, outcomeFailed } from '@am/sdk';
import {
  accountRefOf,
  browserClick,
  browserFill,
  browserGetState,
  browserOpenURL,
  browserQueryElementsSnapshot,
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
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_FIRST_NAME,
  MODULE_SETTING_LAST_NAME,
  TASK_TYPE_RUNTIME_DIAGNOSTICS,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  clearRuntimeState,
  clearStoredAccount,
  getOptionalBrowserNode,
  getStoredAccount,
  getStoredFailure,
  getStoredProxyBinding,
  parentTaskID,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredFailure,
  setStoredProxyBinding,
  taskExecutionID,
  taskHasFailureBeforeNode,
  taskWorkerID,
  type ProxyBinding,
} from './runtime.ts';

export const ORACLE_SIGNUP_URL = 'https://signup.cloud.oracle.com/';
export const ORACLE_PAGE_TIMEOUT_MS = 30_000;
export const ORACLE_COUNTRY_OPTION_SELECTOR = '[id^="react-select-"][id*="-option-"]';

function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? '');
}

function moduleString(req: NodeRequest, key: string): string {
  const mod = asTaskObj(req).config?.module;
  const val = mod?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

export function isSignupOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.host === 'signup.cloud.oracle.com' &&
      parsed.username === '' &&
      parsed.password === '' &&
      !/^https:\/\/[^/]*@/.test(rawUrl)
    );
  } catch {
    return false;
  }
}

export function waitForCondition(
  timeoutMs: number,
  check: () => boolean,
  intervalMs = 500,
): boolean {
  const deadline = runtimeNow().unixMs + timeoutMs;
  while (true) {
    if (check()) {
      return true;
    }
    if (runtimeNow().unixMs >= deadline) {
      return false;
    }
    runtimeSleep(intervalMs);
  }
}

export function validateIdentityInput(req: NodeRequest): void {
  for (const field of [
    { key: MODULE_SETTING_BILLING_COUNTRY, label: '账单国家/地区' },
    { key: MODULE_SETTING_FIRST_NAME, label: 'First Name' },
    { key: MODULE_SETTING_LAST_NAME, label: 'Last Name' },
  ]) {
    if (moduleString(req, field.key) === '') {
      throw new AmError('MISSING_INPUT', `请在任务设置中填写${field.label}`);
    }
  }
}

function requireHcaptcha3x3BrowserNode(): ControlNode {
  const node = getOptionalBrowserNode();
  if (!node) {
    throw new AmError('BROWSER_NOT_INITIALIZED', 'hCaptcha测试3X3 浏览器尚未初始化');
  }
  return node;
}

export function buildHcaptcha3x3AccountPoolRequest(req: NodeRequest): Record<string, unknown> {
  const task = asTaskObj(req);
  const acc = (task.config?.account as Record<string, unknown> | undefined) ?? {};
  const workerId = taskWorkerID(req);
  const pId = parentTaskID(req) || workerId;
  const runIndex = req.runIndex ?? task.runIndex;
  const batchAccount = (req.batchAccount ?? task.batchAccount ?? null) as Record<
    string,
    unknown
  > | null;
  return buildCommonAccountPoolRequest({
    taskType: String(task.moduleId ?? TASK_TYPE_RUNTIME_DIAGNOSTICS),
    taskId: workerId,
    leaseScope: pId,
    accountConfig: acc,
    runIndex,
    batchAccount,
  });
}

export function buildHcaptcha3x3ProxyRequest(req: NodeRequest): Record<string, unknown> {
  const task = asTaskObj(req);
  const cfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const workerId = taskWorkerID(req);
  const pId = parentTaskID(req) || workerId;
  return buildCommonProxyRequest({
    taskId: workerId,
    parentTaskId: pId,
    workerId,
    runId: taskExecutionID(req),
    allocationScope: pId,
    proxyConfig: cfg,
  });
}

function wrapHcaptcha3x3Handler(
  fn: (req: NodeRequest) => NodeOutcome,
): (req: NodeRequest) => NodeOutcome {
  return (req: NodeRequest) => {
    try {
      return fn(req);
    } catch (err) {
      const msg = errorMessageOf(err);
      try {
        setStoredFailure(msg);
      } catch {
        // Best-effort failure persistence
      }
      return outcomeFailed(msg);
    }
  };
}

function initializeImpl(req: NodeRequest): NodeOutcome {
  validateIdentityInput(req);
  if (getOptionalBrowserNode()) {
    throw new AmError(
      'BROWSER_ALREADY_INITIALIZED',
      'hCaptcha测试3X3 浏览器已初始化，请先停止任务再重新初始化',
    );
  }
  clearRuntimeState();

  const account = resolveAccountPool(buildHcaptcha3x3AccountPoolRequest(req));
  setStoredAccount(account);
  runtimeSetRunAccount(accountRefOf(account.account), account.account.email);

  const proxyCfg = (asTaskObj(req).config?.proxy as Record<string, unknown> | undefined) ?? {};
  const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase() || 'none';
  let binding: ProxyBinding = {};
  if (proxySource !== 'none') {
    binding = proxyResolveBrowser(buildHcaptcha3x3ProxyRequest(req)) as ProxyBinding;
    if (!binding.enabled) {
      throw new AmError('MISSING_PROXY', 'hCaptcha测试3X3 未获取到配置的代理');
    }
    setStoredProxyBinding(binding);
    runtimeSetRunProxy(binding as Record<string, unknown>);
  }

  const webSessionCfg =
    (asTaskObj(req).config?.webSession as Record<string, unknown> | undefined) ?? {};
  const initResp = controlNodesInitBrowser({
    persistenceMode: String(webSessionCfg.persistenceMode ?? 'temporary').trim() || 'temporary',
    accountRef: accountRefOf(account.account),
    proxy: binding,
  });
  setStoredBrowserNode(initResp.node);
  return outcomeComplete();
}

function openSignupImpl(_req: NodeRequest): NodeOutcome {
  const node = requireHcaptcha3x3BrowserNode();
  browserOpenURL(ORACLE_SIGNUP_URL, node);
  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const page = browserQueryElementsSnapshot(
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

function fillIdentityImpl(req: NodeRequest): NodeOutcome {
  validateIdentityInput(req);
  const node = requireHcaptcha3x3BrowserNode();
  const binding = getStoredAccount();
  if (!binding?.account || !String(binding.account.email ?? '').trim()) {
    throw new AmError('MISSING_EMAIL', 'hCaptcha测试3X3 注册邮箱尚未初始化');
  }
  const page = browserGetState(node);
  if (!isSignupOrigin(String(page.url ?? ''))) {
    throw new AmError('INVALID_ORIGIN', '当前页面不是 Oracle 注册站点');
  }

  browserClick({ selector: 'label.redwoodSelect', method: 'native' }, node);
  const options = browserQueryElementsSnapshot(
    { selector: ORACLE_COUNTRY_OPTION_SELECTOR, visibleOnly: true, max: 300 },
    node,
  );
  const country = moduleString(req, MODULE_SETTING_BILLING_COUNTRY);
  const matched = options.elements.find((opt) => String(opt.text ?? '').trim() === country);
  const optionId = String(matched?.id ?? '');
  if (!optionId) {
    throw new AmError('UNKNOWN_COUNTRY_OPTION', `Oracle 账单国家选项不存在: ${country}`);
  }
  browserClick({ selector: `#${optionId}`, method: 'native' }, node);

  for (const field of [
    { selector: '#firstName', value: moduleString(req, MODULE_SETTING_FIRST_NAME) },
    { selector: '#lastName', value: moduleString(req, MODULE_SETTING_LAST_NAME) },
    { selector: '#email', value: binding.account.email },
  ]) {
    browserFill(field.selector, field.value, node);
  }
  browserClick({ selector: 'h2.title6', method: 'native' }, node);
  return outcomeComplete();
}

function solveCaptchaImpl(_req: NodeRequest): NodeOutcome {
  const node = requireHcaptcha3x3BrowserNode();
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
  appendLog('info', 'hCaptcha测试3X3已通过 hCaptcha 并拿到 token，立即结束');
  return outcomeComplete(
    { phase, tokenLength: token.length },
    { resultCode: 'success', resultMessage: 'hCaptcha测试3X3：已通过 hCaptcha 并拿到 token' },
  );
}

function completeImpl(req: NodeRequest): NodeOutcome {
  const storedFailure = getStoredFailure().trim();
  const prevFailure = storedFailure
    ? { failed: false, message: '' }
    : taskHasFailureBeforeNode(req, req.nodeId ?? '');
  const failure = storedFailure || (prevFailure.failed ? prevFailure.message : '');
  const cleanupErrors: string[] = [];

  const browserNode = getOptionalBrowserNode();
  if (browserNode) {
    try {
      controlNodesReleaseBrowser(browserNode);
      setStoredBrowserNode(null);
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  const account = getStoredAccount();
  if (account?.account) {
    try {
      releaseTaskAccounts(taskWorkerID(req));
      clearStoredAccount();
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  const proxy = getStoredProxyBinding();
  if (proxy?.enabled) {
    try {
      const workerId = taskWorkerID(req);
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
      if (taskExecutionID(req) === parentTaskID(req)) {
        try {
          proxyReleaseTask(workerId);
        } catch (err) {
          cleanupErrors.push(errorMessageOf(err));
        }
      }
    } catch (err) {
      cleanupErrors.push(errorMessageOf(err));
    }
  }

  try {
    clearRuntimeState();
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
  return outcomeComplete(undefined, { resultCode: 'success' });
}

export const executeHcaptcha3x3Initialize = wrapHcaptcha3x3Handler(initializeImpl);
export const executeHcaptcha3x3OpenSignup = wrapHcaptcha3x3Handler(openSignupImpl);
export const executeHcaptcha3x3FillIdentity = wrapHcaptcha3x3Handler(fillIdentityImpl);
export const executeHcaptcha3x3SolveCaptcha = wrapHcaptcha3x3Handler(solveCaptchaImpl);
export const executeHcaptcha3x3Complete = wrapHcaptcha3x3Handler(completeImpl);
