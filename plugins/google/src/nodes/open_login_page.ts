import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserQueryElements,
  browserSetProxy,
  proxyReleaseLease,
  proxyResolveBrowser,
  runtimeSetRunProxy,
  type ControlNode,
} from '@am/compat';
import { SIGNAL_LOGGED_IN } from '../contract.ts';
import {
  appendLog,
  asTask,
  discardRuntimeProfilePersistence,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  getBrowserNode,
  getProxyBinding,
  googleProxyValidationTargets,
  proxyRequestForTask,
  replaceProtocolProxy,
  requireAccountBinding,
  setProxyBinding,
  setStateString,
  stateValue,
  taskWorkerId,
  STATE_PROTOCOL_HANDLE,
  STATE_WORKSPACE_CHECKOUT_LOGGED_IN,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';
import {
  GoogleConfirmIdentifierMismatchError,
  confirmGoogleIdentifierAndWait,
  selectGoogleAccountAndWait,
} from './account_chooser.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  ERR_GOOGLE_LOGIN_PAGE_LOAD_TIMEOUT,
  GOOGLE_ACCOUNT_EMAIL_SELECTOR,
  GOOGLE_LOGIN_PAGE,
  extractGoogleEmails,
  isGoogleAccountAboutURL,
  isGoogleMyAccountHost,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { googleLoginRouteOutcome } from './login_route.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';

const GOOGLE_LOGIN_PROXY_SWITCH_LIMIT = 2;
const GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT = 2;

export function googleBrowserLoginURL(): string {
  const target = new URL('https://accounts.google.com/v3/signin/identifier');
  target.searchParams.set('continue', 'https://myaccount.google.com/');
  target.searchParams.set('service', 'accountsettings');
  target.searchParams.set('flowName', 'GlifWebSignIn');
  target.searchParams.set('flowEntry', 'ServiceLogin');
  return target.toString();
}

export function isGoogleProxySwitchableError(err: unknown): boolean {
  if (!err) return false;
  const msg = errorMessage(err);
  if (
    msg.includes(ERR_GOOGLE_LOGIN_PAGE_LOAD_TIMEOUT) ||
    msg.includes('google proxy health check failed') ||
    msg.includes('代理连通性探活失败')
  ) {
    return true;
  }
  const lower = msg.toLowerCase();
  return (
    lower.includes('proxyconnectfailure') ||
    lower.includes('proxyresolvefailure') ||
    lower.includes('about:neterror?e=proxy') ||
    lower.includes('about:neterror?e=connectionfailure') ||
    lower.includes('about:neterror?e=nettimeout') ||
    lower.includes('about:neterror?e=netreset') ||
    lower.includes('err_proxy_') ||
    lower.includes('err_tunnel_') ||
    lower.includes('err_socks_') ||
    lower.includes('err_connection_') ||
    lower.includes('err_timed_out') ||
    lower.includes('err_empty_response') ||
    lower.includes('err_name_not_resolved') ||
    lower.includes('chrome-error://chromewebdata/') ||
    lower.includes('socks connect') ||
    lower.includes('general socks server failure')
  );
}

export function isRotatableGoogleProxySource(source: string): boolean {
  const s = String(source ?? '').trim().toLowerCase();
  return s === 'resin' || s === 'nex';
}

export function canRotateGoogleProxy(task: RuntimeTask): boolean {
  const src = String((task.config?.proxy as Record<string, unknown> | undefined)?.source ?? '').trim();
  return isRotatableGoogleProxySource(src);
}

export function applyGoogleSwitchedProxy(
  node: ControlNode,
  nextProxy: ProxyBinding,
): void {
  const targetNode = node.id ? node : getBrowserNode();
  if (targetNode?.id) {
    try {
      browserSetProxy(nextProxy as Record<string, unknown>, targetNode);
    } catch (err) {
      throw new Error(`更新浏览器代理失败: ${errorMessage(err)}`);
    }
  }
  if (stateValue(STATE_PROTOCOL_HANDLE) !== '') {
    try {
      replaceProtocolProxy({}, nextProxy);
    } catch (err) {
      throw new Error(`更新协议客户端代理失败: ${errorMessage(err)}`);
    }
  }
  setProxyBinding(nextProxy);
  try {
    runtimeSetRunProxy(nextProxy as Record<string, unknown>);
  } catch {
    // optional
  }
}

function localHasProtocolClient(): boolean {
  // imported helper check via runtime state key
  return Boolean(getProxyBinding() && (am?.protocol ? true : false));
}

export function switchGoogleLoginProxy(
  req: NodeRequest | undefined,
  task: RuntimeTask,
  node: ControlNode,
): ProxyBinding {
  const safeReq = req ?? ({} as NodeRequest);
  const workerId = taskWorkerId(task, safeReq);
  try {
    proxyReleaseLease(workerId);
  } catch {
    // ignore release errors before rotation
  }
  const proxyReq = proxyRequestForTask(safeReq, task);
  proxyReq.rotate = true;
  proxyReq.stickyEnabled = false;
  proxyReq.preferredProxySource = '';
  proxyReq.preferredProxyIdentity = '';
  proxyReq.resinSelectedIp = '';
  proxyReq.validationTargets = googleProxyValidationTargets();

  const nextProxy = proxyResolveBrowser(proxyReq) as ProxyBinding;
  if (!nextProxy.enabled) {
    throw new Error('切换后的代理不可用');
  }
  applyGoogleSwitchedProxy(node, nextProxy);
  return nextProxy;
}

export function openGoogleLoginEntryWithProxyFailover(
  req: NodeRequest,
  task: RuntimeTask,
  node: ControlNode,
): { probe: GoogleLoginPageProbe; page: string } {
  const canSwitch = canRotateGoogleProxy(task);
  for (let switchAttempt = 0; ; switchAttempt++) {
    let openErr: unknown = null;
    try {
      openGoogleURLWithNetworkProtocolRetry(node, 'https://myaccount.google.com/');
      return waitGoogleLoginPage(node);
    } catch (err) {
      openErr = err;
    }
    if (!canSwitch || switchAttempt >= GOOGLE_LOGIN_PROXY_SWITCH_LIMIT || !isGoogleProxySwitchableError(openErr)) {
      throw openErr;
    }
    let nextProxy: ProxyBinding;
    try {
      nextProxy = switchGoogleLoginProxy(req, task, node);
    } catch (switchErr) {
      appendLog('warn', `代理节点异常尝试切换新代理失败: ${errorMessage(switchErr)}。`);
      throw openErr;
    }
    appendLog(
      'info',
      `当前代理节点连接异常，已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试打开登录页（第 ${switchAttempt + 1}/${GOOGLE_LOGIN_PROXY_SWITCH_LIMIT} 次切换）。`,
    );
  }
}

export function currentGoogleSignedInEmail(node: ControlNode, probe: GoogleLoginPageProbe): string {
  const elements = browserQueryElements(
    { selector: GOOGLE_ACCOUNT_EMAIL_SELECTOR, visibleOnly: true, enabledOnly: false, max: 20 },
    node,
  );
  const candidates = new Set<string>();
  for (const el of elements) {
    for (const c of [el.value, el.text, el.ariaLabel, el.title]) {
      for (const email of extractGoogleEmails(String(c ?? ''))) {
        candidates.add(email);
      }
    }
  }
  if (candidates.size === 0 && probe.signedInEmail.trim()) {
    candidates.add(probe.signedInEmail.trim());
  }
  if (candidates.size === 1) {
    return [...candidates][0];
  }
  throw new Error('无法明确读取 Google 当前登录邮箱');
}

export function consumeGoogleSomethingWentWrongRetry(stateVal: string, setter: (v: string) => void): {
  attempt: number;
  allowed: boolean;
} {
  const parsed = Number.parseInt(stateVal, 10);
  const used = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  if (used >= GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT) {
    return { attempt: used, allowed: false };
  }
  const next = used + 1;
  setter(String(next));
  return { attempt: next, allowed: true };
}

export function executeOpenLoginPage(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const node = getBrowserNode();
  if (!node) {
    return failedOutcome(new Error('Google 网站登录浏览器未初始化'));
  }
  appendLog('info', '正在检查 Google 当前登录态。');
  let probe: GoogleLoginPageProbe;
  let page: string;
  try {
    ({ probe, page } = openGoogleLoginEntryWithProxyFailover(req, task, node));
  } catch (err) {
    return failedOutcome(err);
  }
  let binding;
  try {
    binding = requireAccountBinding();
  } catch (err) {
    discardRuntimeProfilePersistence();
    return failedOutcome(err);
  }

  if (page === GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT) {
    try {
      const email = currentGoogleSignedInEmail(node, probe).trim();
      if (email && email.toLowerCase() !== String(binding.account.email ?? '').trim().toLowerCase()) {
        discardRuntimeProfilePersistence();
        return failedOutcome(
          new Error(`Google 当前登录邮箱 ${email} 与目标账号 ${binding.account.email} 不一致`),
        );
      }
    } catch {
      // allow workspace checkout if email could not be scraped
    }
    setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, 'true');
    appendLog('info', '检测到 Google Workspace 结账页，视为已完成登录并将跳过后续流程。');
    return { status: 'complete', signal: SIGNAL_LOGGED_IN };
  }

  if (page === GOOGLE_LOGIN_PAGE.COMPLETE) {
    try {
      const email = currentGoogleSignedInEmail(node, probe);
      if (email.toLowerCase() !== String(binding.account.email ?? '').trim().toLowerCase()) {
        discardRuntimeProfilePersistence();
        return failedOutcome(
          new Error(`Google 当前登录邮箱 ${email} 与目标账号 ${binding.account.email} 不一致`),
        );
      }
    } catch (err) {
      discardRuntimeProfilePersistence();
      return failedOutcome(err);
    }
    appendLog('info', 'Google 当前登录账号与目标账号一致。');
    return { status: 'complete', signal: SIGNAL_LOGGED_IN };
  }

  if (isGoogleMyAccountHost(probe.url) || isGoogleAccountAboutURL(probe.url)) {
    if (page !== GOOGLE_LOGIN_PAGE.IDENTIFIER) {
      discardRuntimeProfilePersistence();
      return failedOutcome(new Error(`无法确认 Google 当前登录账号: ${probe.url}`));
    }
    try {
      openGoogleURLWithNetworkProtocolRetry(node, googleBrowserLoginURL());
      ({ probe, page } = waitGoogleLoginPage(node));
    } catch (err) {
      return failedOutcome(err);
    }
  }

  let swwRetries = 0;
  for (let attempts = 0; attempts < 12; attempts++) {
    if (probe.url.trim()) {
      appendLog('info', `Google 网站登录页已打开:${probe.url}。`);
    }
    if (page === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
      appendLog('info', `Google 登录需要选择账号，正在选择:${binding.account.email}。`);
      try {
        ({ probe, page } = selectGoogleAccountAndWait(node, probe, String(binding.account.email ?? '')));
      } catch (err) {
        return failedOutcome(err);
      }
      continue;
    }
    if (page === GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER) {
      appendLog('info', `Google 登录需要确认账号，正在确认:${binding.account.email}。`);
      try {
        ({ probe, page } = confirmGoogleIdentifierAndWait(node, probe, String(binding.account.email ?? '')));
      } catch (err) {
        if (err instanceof GoogleConfirmIdentifierMismatchError) {
          discardRuntimeProfilePersistence();
        }
        return failedOutcome(err);
      }
      continue;
    }
    if (page === GOOGLE_LOGIN_PAGE.HUMAN_VERIFY) {
      try {
        solveGoogleHumanVerification(node, probe);
        ({ probe, page } = waitGoogleLoginPage(node));
      } catch (err) {
        return failedOutcome(err);
      }
      continue;
    }
    if (page === GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG) {
      if (swwRetries >= GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT) {
        return failedOutcome(new Error(`Google 登录页持续出现临时异常（Something went wrong）: ${probe.url}`));
      }
      swwRetries++;
      appendLog(
        'warn',
        `检测到 Google 登录入口临时异常（Something went wrong），正在重新打开登录页（第 ${swwRetries}/${GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT} 次重试）。`,
      );
      try {
        openGoogleURLWithNetworkProtocolRetry(node, googleBrowserLoginURL());
        ({ probe, page } = waitGoogleLoginPage(node));
      } catch (err) {
        return failedOutcome(err);
      }
      continue;
    }
    return googleLoginRouteOutcome(probe, page);
  }
  return failedOutcome(new Error(`Google 登录入口页面处理超过上限: ${probe.url}`));
}

export { STATE_PROTOCOL_HANDLE };
