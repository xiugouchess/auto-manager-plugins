import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  browserGetHTML,
  NODE_RESULT,
  openProtocolClient,
  persistentDataGet,
  persistentDataUpdate,
  runtimeLog,
  runtimeNow,
  runtimeSleep,
  taskWebSessionKey,
  webSessionPrepare,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  MODULE_SETTING_TELEAGENT_PASSWORD,
  MODULE_SETTING_TELEAGENT_USERNAME,
  NODE_TELEAGENT_KEEPALIVE,
} from '../contract.ts';
import { moduleString } from '../config.ts';
import {
  applyRunProxy,
  cleanupRuntimeResources,
  type ControlNodeRef,
  type ExecuteNodeRequest,
  failedOutcome,
  firstExceptionNodeMessage,
  firstFailedNodeMessage,
  initializeBrowserNode,
  type ProxyBinding,
  proxyBindingLabel,
  reportRuntimeIssue,
  resolveProxyForTask,
  RuntimeResourceStore,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskModuleConfig,
  taskWebSessionPersistenceMode,
} from '../runtime.ts';
import {
  BROWSER_CLICK_DOM,
  BROWSER_CLICK_NATIVE,
  browserNodeClick,
  browserNodeClickPoint,
  browserNodeFetchJSON,
  browserNodeFill,
  browserNodeHoverPoint,
  browserNodeLocateElement,
  browserNodeOpenURLNoWait,
  browserNodeQueryElements,
  browserNodeState,
  type BrowserState,
  browserStateReadyForInteraction,
  checkInPlanMode,
  siteEntryFailure,
  siteNavigationFailed,
  stateOnPage,
  waitBrowserStateTransition,
  waitManualLoginOrFailForNode,
} from './browser_helpers.ts';
import { publicWelfareComplete } from './checkin_sites.ts';

const TELEAGENT_ORIGIN = 'https://agent.teleai.com.cn';
const TELEAGENT_HOME_URL = 'https://agent.teleai.com.cn/teleagent';
const TELEAGENT_AUTH_PATH = '/cowork/auth';
const TELEAGENT_LOGIN_PATH = '/meter/teleagent-login/login';
const TELEAGENT_LOGIN_FRAME_ORIGIN = 'https://www.teleai.com.cn';
const TELEAGENT_LOGIN_FRAME_SELECTOR = 'iframe.login-webview';
const TELEAGENT_LOGIN_TIMEOUT_MS = 120_000;
const TELEAGENT_PERSIST_KEY = 'teleAgentKeepAlive';
const TELEAGENT_CAPTCHA_TIMEOUT_MS = 20_000;
const TELEAGENT_INSTANCE_LIST_PATH = '/teleagent-manager/v1/instance/list';
const TELEAGENT_INSTANCE_CREATE_PATH = '/teleagent-manager/v1/instance/create';
const TELEAGENT_INSTANCE_START_PATH = '/teleagent-manager/v1/instance/start';
const TELEAGENT_INSTANCE_HEARTBEAT = '/teleagent-manager/v1/instance/heartbeat';
const TELEAGENT_INSTANCE_CONNECT = '/teleagent-manager/v1/instance/connect';
const TELEAGENT_INSTANCE_STATUS_OK = 4;
const TELEAGENT_INSTANCE_STATUS_OLD = 100;
const TELEAGENT_INSTANCE_STATUS_DOWN = 3;
const TELEAGENT_INSTANCE_STATUS_FAIL = 100;
const TELEAGENT_WAIT_TIMEOUT_MS = 180_000;
const TELEAGENT_POLL_INTERVAL_MS = 3000;

export class TeleAgentLoginRequiredError extends Error {
  constructor() {
    super('TeleAgent login required');
    this.name = 'TeleAgentLoginRequiredError';
  }
}

export interface TeleAgentInstance {
  id: string;
  status: number;
  statusReason?: number;
}

export interface TeleAgentKeepAliveState {
  username?: string;
  instanceId?: string;
  lastKeepAliveAt?: string;
  lastMode?: string;
}

type TeleAgentAPIFn = (method: string, path: string, body: string) => { statusCode: number; bodyText: string };

export function decodeTeleAgentAPIResponse<T = unknown>(statusCode: number, bodyText: string): T | null {
  const trimmed = bodyText.trim();
  if (statusCode === 401) {
    throw new TeleAgentLoginRequiredError();
  }
  if (trimmed === '') {
    if (statusCode >= 200 && statusCode < 300) {
      return null;
    }
    throw new Error(`TeleAgent 实例接口请求失败（HTTP ${statusCode}）`);
  }
  let parsed: Record<string, unknown> | null = null;
  try {
    const val = JSON.parse(trimmed) as unknown;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      parsed = val as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  if (parsed && ('code' in parsed || 'data' in parsed || 'error' in parsed)) {
    const rawCode = (val: unknown) => {
      if (val === undefined || val === null) return '';
      return String(val).trim();
    };
    let code = rawCode(parsed.code);
    let message = typeof parsed.message === 'string' ? parsed.message.trim() : '';
    const errObj = parsed.error as { code?: unknown; message?: unknown } | undefined;
    if (errObj && typeof errObj === 'object') {
      const ec = rawCode(errObj.code);
      if (ec) code = ec;
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        message = errObj.message.trim();
      }
    }
    if (code === '4001') {
      throw new TeleAgentLoginRequiredError();
    }
    if (code !== '' && code !== '0' && code !== '200') {
      throw new Error(`TeleAgent 实例接口返回错误: ${message || `code ${code}`}`);
    }
    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`TeleAgent 实例接口请求失败: ${message || `HTTP ${statusCode}`}`);
    }
    return parsed.data !== undefined && parsed.data !== null ? (parsed.data as T) : null;
  }
  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`TeleAgent 实例接口请求失败（HTTP ${statusCode}）`);
  }
  return (JSON.parse(trimmed) as T) ?? null;
}

export function teleAgentPickInstance(
  instances: TeleAgentInstance[],
  preferredID: string,
): TeleAgentInstance | null {
  const pref = preferredID.trim();
  if (pref !== '') {
    for (const item of instances) {
      if (String(item.id ?? '').trim() === pref) return item;
    }
  }
  for (const item of instances) {
    if (String(item.id ?? '').trim() !== '') return item;
  }
  return null;
}

export function teleAgentEnsureKeepAlive(
  api: TeleAgentAPIFn,
  preferredID: string,
): TeleAgentInstance {
  const req = <T>(method: string, path: string, body = ''): T => {
    const res = api(method, path, body);
    return decodeTeleAgentAPIResponse<T>(res.statusCode, res.bodyText) as T;
  };
  const listInstances = () => (req<TeleAgentInstance[]>('GET', TELEAGENT_INSTANCE_LIST_PATH) ?? []);
  let instances = listInstances();
  let instance = teleAgentPickInstance(instances, preferredID);
  if (!instance) {
    instance = req<TeleAgentInstance>('POST', TELEAGENT_INSTANCE_CREATE_PATH, '{}');
    if (!instance || !String(instance.id ?? '').trim()) {
      instances = listInstances();
      instance = teleAgentPickInstance(instances, '');
      if (!instance) throw new Error('TeleAgent 实例服务未返回实例标识');
    }
  }
  if (!String(instance.id ?? '').trim()) {
    throw new Error('TeleAgent 实例服务未返回实例标识');
  }
  const instBody = JSON.stringify({ id: instance.id.trim() });
  if (instance.status === TELEAGENT_INSTANCE_STATUS_DOWN || instance.status === 0) {
    req('POST', TELEAGENT_INSTANCE_START_PATH, instBody);
  }
  if (
    instance.status !== TELEAGENT_INSTANCE_STATUS_OK &&
    instance.status !== TELEAGENT_INSTANCE_STATUS_OLD
  ) {
    const deadline = runtimeNow().unixMs + TELEAGENT_WAIT_TIMEOUT_MS;
    let lastStatus = instance.status;
    while (true) {
      const list = listInstances();
      const found = teleAgentPickInstance(list, instance.id);
      if (!found) {
        throw new Error(`TeleAgent 云电脑实例已不可用: ${instance.id}`);
      }
      lastStatus = found.status;
      if (found.status === TELEAGENT_INSTANCE_STATUS_OK || found.status === TELEAGENT_INSTANCE_STATUS_OLD) {
        instance = found;
        break;
      }
      if (found.status > TELEAGENT_INSTANCE_STATUS_FAIL) {
        throw new Error(`TeleAgent 云电脑实例状态异常（状态码：${found.status}）`);
      }
      if (found.status === TELEAGENT_INSTANCE_STATUS_DOWN || found.status === 0) {
        req('POST', TELEAGENT_INSTANCE_START_PATH, instBody);
      }
      if (found.status === 5) {
        req('POST', TELEAGENT_INSTANCE_HEARTBEAT, instBody);
      }
      if (runtimeNow().unixMs >= deadline) {
        throw new Error(`等待 TeleAgent 云电脑启动超时，最后状态：${lastStatus}`);
      }
      runtimeSleep(TELEAGENT_POLL_INTERVAL_MS);
    }
  }
  req('POST', TELEAGENT_INSTANCE_HEARTBEAT, instBody);
  return instance;
}

function teleAgentCredentials(values: Record<string, unknown>): { username: string; password: string } {
  const username = moduleString(values, MODULE_SETTING_TELEAGENT_USERNAME);
  const password = moduleString(values, MODULE_SETTING_TELEAGENT_PASSWORD);
  if (!username || !password) {
    throw new Error('星辰体电脑保活需要填写账号和密码');
  }
  return { username, password };
}

function teleAgentSnapshotHasLogin(snapshot: Record<string, unknown>): boolean {
  const cookies = snapshot?.cookies as Record<string, unknown[]> | undefined;
  if (!cookies || typeof cookies !== 'object') return false;
  for (const [origin, list] of Object.entries(cookies)) {
    if (origin.toLowerCase().includes('agent.teleai.com.cn') && Array.isArray(list) && list.length > 0) {
      return true;
    }
  }
  return false;
}

function isTeleAgentURL(raw: string): boolean {
  return raw.includes('agent.teleai.com.cn');
}

function isTeleAgentHomeURL(raw: string): boolean {
  const s = raw.trim();
  return (
    s.includes('agent.teleai.com.cn/teleagent') &&
    !s.includes(TELEAGENT_LOGIN_PATH) &&
    !s.includes(TELEAGENT_AUTH_PATH) &&
    !s.includes('/master-auth')
  );
}

function isTeleAgentLoginURL(raw: string): boolean {
  const s = raw.trim();
  return (
    s.includes(TELEAGENT_LOGIN_PATH) ||
    s.includes(TELEAGENT_AUTH_PATH) ||
    s.includes('/master-auth')
  );
}

export function teleAgentInitialize(req: ExecuteNodeRequest): NodeOutcome {
  try {
    teleAgentCredentials(taskModuleConfig(req));
  } catch (err) {
    return failedOutcome(err);
  }
  const resources = RuntimeResourceStore.load();
  resources.clear();
  try {
    const proxyBinding = resolveProxyForTask(req);
    if (proxyBinding.enabled) {
      applyRunProxy(resources, proxyBinding);
      for (const msg of proxyBinding.messages ?? []) {
        if (String(msg ?? '').trim() !== '') runtimeLog('info', String(msg).trim());
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
    } else {
      runtimeLog('info', '代理未启用，跳过代理准备。');
    }
    resources.flush();
    return outcomeComplete();
  } catch (err) {
    reportRuntimeIssue(err);
    resources.flush();
    return failedOutcome(err);
  }
}

export function teleAgentKeepAlive(req: ExecuteNodeRequest): NodeOutcome {
  let creds;
  try {
    creds = teleAgentCredentials(taskModuleConfig(req));
  } catch (err) {
    return failedOutcome(err);
  }
  const resources = RuntimeResourceStore.load();
  const data = persistentDataGet();
  const state: TeleAgentKeepAliveState =
    data[TELEAGENT_PERSIST_KEY] && typeof data[TELEAGENT_PERSIST_KEY] === 'object'
      ? { ...(data[TELEAGENT_PERSIST_KEY] as TeleAgentKeepAliveState) }
      : {};

  // Try protocol first when task-scoped saved login state exists
  const persistenceMode = taskWebSessionPersistenceMode(req, 'task');
  if (persistenceMode === 'task') {
    const taskId = String(req.task?.parentTaskId ?? '').trim() || String(req.task?.id ?? '').trim();
    const sessionKey = taskWebSessionKey('public_welfare_automation', taskId);
    let client: ProtocolClientHandle | null = null;
    try {
      const prep = sessionKey ? webSessionPrepare(sessionKey) : undefined;
      const snapshot = (
        prep && typeof prep === 'object' && prep.snapshot && typeof prep.snapshot === 'object'
          ? prep.snapshot
          : prep
      ) as Record<string, unknown> | undefined;
      if (snapshot && teleAgentSnapshotHasLogin(snapshot)) {
        const proxyBinding: ProxyBinding = resources.data.proxy ?? { enabled: false };
        client = openProtocolClient({
          proxy: proxyBinding.enabled ? (proxyBinding as unknown as Record<string, unknown>) : undefined,
        });
        client.replaceWebSession({ ...snapshot, currentUrl: `${TELEAGENT_ORIGIN}/teleagent` });
        const protoAPI: TeleAgentAPIFn = (method, path, body) => {
          const resp = client!.request({
            kind: 'api',
            method,
            url: `${TELEAGENT_ORIGIN}${path}`,
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-Client-Platform': 'web',
            },
            body: body.trim() === '' ? undefined : body,
          });
          return { statusCode: resp.status, bodyText: resp.text() };
        };
        const instance = teleAgentEnsureKeepAlive(protoAPI, String(state.instanceId ?? ''));
        state.instanceId = instance.id;
        state.lastKeepAliveAt = new Date(runtimeNow().unixMs).toISOString();
        state.lastMode = 'protocol';
        persistentDataUpdate({ set: { [TELEAGENT_PERSIST_KEY]: state } });
        client.close();
        runtimeLog('info', `星辰体电脑协议保活完成，实例:${instance.id}。`);
        resources.flush();
        return outcomeComplete();
      }
      runtimeLog('info', '未找到已保存的星辰体电脑登录态，使用浏览器登录。');
    } catch (err) {
      if (client) {
        try {
          client.close();
        } catch {
          // ignore
        }
      }
      if (err instanceof TeleAgentLoginRequiredError) {
        runtimeLog('info', '已保存的星辰体电脑登录态失效，使用浏览器重新登录。');
      } else {
        runtimeLog(
          'warn',
          `协议保活失败，改用浏览器:${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } else if (persistenceMode === 'temporary') {
    runtimeLog('info', '临时数据模式不使用已保存登录态，使用浏览器登录。');
  } else {
    runtimeLog('info', '绑定账号模式使用绑定账号档案启动浏览器。');
  }

  // Fallback to browser keepalive
  try {
    if (!resources.data.node) {
      initializeBrowserNode(req, resources, resources.data.proxy ?? { enabled: false });
      resources.flush();
    }
    const node = resources.data.node!;
    const frameNode: ControlNodeRef & { frameOrigin?: string; frameSelector?: string } = {
      ...node,
      frameOrigin: TELEAGENT_LOGIN_FRAME_ORIGIN,
      frameSelector: TELEAGENT_LOGIN_FRAME_SELECTOR,
    };

    const atHome = () => stateOnPage(browserNodeState(node), isTeleAgentHomeURL);

    const captchaPresent = () => {
      try {
        const html = browserGetHTML(2_000_000, frameNode);
        return html.includes('verify-move-block');
      } catch {
        return false;
      }
    };

    const waitHome = () => {
      const deadline = runtimeNow().unixMs + TELEAGENT_LOGIN_TIMEOUT_MS;
      while (true) {
        const st = browserNodeState(node);
        if (stateOnPage(st, isTeleAgentHomeURL) && browserStateReadyForInteraction(st)) return;
        if (runtimeNow().unixMs >= deadline) {
          throw new Error(`等待星辰体电脑登录完成超时，当前页面:${st.url}`);
        }
        runtimeSleep(2000);
      }
    };

    const frameRetry = (label: string, fn: () => void) => {
      let lastErr: unknown;
      for (let i = 0; i < 6; i++) {
        try {
          fn();
          return;
        } catch (err) {
          lastErr = err;
          runtimeSleep(500);
        }
      }
      throw new Error(
        `${label}失败: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      );
    };

    const performBrowserLogin = () => {
      const frameDeadline = runtimeNow().unixMs + TELEAGENT_LOGIN_TIMEOUT_MS;
      while (true) {
        if (atHome()) return;
        try {
          const html = browserGetHTML(2_000_000, frameNode);
          if (html.includes('form_item_loginName') || html.includes('账号登录')) break;
        } catch {
          // frame not ready
        }
        if (runtimeNow().unixMs >= frameDeadline) {
          throw new Error('等待星辰体电脑账号登录页超时');
        }
        runtimeSleep(2000);
      }

      const loc = browserNodeLocateElement(node, {
        selector: 'iframe.login-webview',
        visibleAncestor: true,
        timeoutMs: 10_000,
      });
      if (!loc.found) throw new Error('定位星辰体电脑登录框失败');
      let switched = false;
      for (const [rx, ry] of [
        [0.72, 0.106],
        [0.76, 0.106],
        [0.68, 0.106],
      ]) {
        const x = (loc.viewportLeft ?? Math.round(loc.x)) + Math.round(loc.width * rx);
        const y = (loc.viewportTop ?? Math.round(loc.y)) + Math.round(loc.height * ry);
        try {
          browserNodeClickPoint(node, { x, y, method: BROWSER_CLICK_NATIVE });
        } catch {
          continue;
        }
        if (
          browserNodeQueryElements(frameNode, {
            selector: '#form_item_loginName',
            visibleOnly: true,
            enabledOnly: true,
            max: 1,
          }).elements.length > 0
        ) {
          switched = true;
          break;
        }
        runtimeSleep(500);
      }
      if (!switched) throw new Error('切换星辰体电脑账号登录失败');

      const formDeadline = runtimeNow().unixMs + 30_000;
      while (true) {
        if (
          browserNodeQueryElements(frameNode, {
            selector: '#form_item_loginName',
            visibleOnly: true,
            enabledOnly: true,
            max: 1,
          }).elements.length > 0
        ) {
          break;
        }
        if (runtimeNow().unixMs >= formDeadline) {
          throw new Error('等待星辰体电脑登录表单超时: #form_item_loginName');
        }
        runtimeSleep(500);
      }

      frameRetry('填写星辰体电脑账号', () =>
        browserNodeFill(frameNode, '#form_item_loginName', creds.username),
      );
      frameRetry('填写星辰体电脑密码', () =>
        browserNodeFill(frameNode, '#form_item_loginPassword', creds.password),
      );
      frameRetry('勾选星辰体电脑登录协议', () => {
        try {
          browserNodeClick(frameNode, {
            selector: 'label.platform-ant-checkbox-wrapper',
            method: BROWSER_CLICK_NATIVE,
          });
        } catch {
          browserNodeClick(frameNode, {
            selector: '#form_item_agreement',
            method: BROWSER_CLICK_DOM,
          });
        }
      });
      try {
        frameRetry('提交星辰体电脑登录', () =>
          browserNodeClick(frameNode, {
            selector: 'button[type=submit]',
            method: BROWSER_CLICK_NATIVE,
          }),
        );
      } catch (err) {
        if (!captchaPresent() && !atHome()) throw err;
      }

      const capDeadline = runtimeNow().unixMs + TELEAGENT_CAPTCHA_TIMEOUT_MS;
      while (true) {
        if (atHome()) break;
        if (captchaPresent()) {
          while (!atHome() && captchaPresent()) {
            if (checkInPlanMode(taskModuleConfig(req))) {
              throw new Error('检测到星辰体电脑登录滑块，计划模式不等待人工处理');
            }
            waitManualLoginOrFailForNode(req, '检测到星辰体电脑登录滑块，请在浏览器中手动完成');
            runtimeSleep(1000);
          }
          break;
        }
        if (runtimeNow().unixMs >= capDeadline) {
          throw new Error('等待星辰体电脑安全验证超时');
        }
        runtimeSleep(500);
      }
      waitHome();
    };

    const waitPage = (): BrowserState => {
      const tr = waitBrowserStateTransition(node, (st) => {
        if (siteNavigationFailed(st, isTeleAgentURL)) {
          throw siteEntryFailure('星辰体电脑', '页面', isTeleAgentURL, st);
        }
        if (st.pendingUrl.trim() !== '' || !browserStateReadyForInteraction(st)) return 'pending';
        return isTeleAgentURL(st.url) ? 'reached' : 'pending';
      });
      if (!tr.matched) {
        throw siteEntryFailure('星辰体电脑', '页面', isTeleAgentURL, tr.observation);
      }
      return tr.observation;
    };

    runtimeLog('info', '打开星辰体电脑。');
    browserNodeOpenURLNoWait(node, TELEAGENT_HOME_URL);
    const entry = waitPage();
    const pwdVisible =
      browserNodeQueryElements(node, {
        selector: 'input[type=password]',
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      }).elements.length > 0;
    if (isTeleAgentLoginURL(entry.url) || pwdVisible) {
      runtimeLog('info', '识别到星辰体电脑未登录，开始账号登录。');
      performBrowserLogin();
    }
    waitHome();

    const browserAPI: TeleAgentAPIFn = (method, path, body) => {
      const res = browserNodeFetchJSON(node, {
        url: `${TELEAGENT_ORIGIN}${path}`,
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Client-Platform': 'web',
        },
        body: body.trim(),
        requireSameOrigin: true,
        timeoutMs: 30_000,
      });
      const text =
        String(res.text ?? '').trim() || (res.body ? JSON.stringify(res.body) : '');
      return { statusCode: res.statusCode, bodyText: text };
    };

    let instance: TeleAgentInstance;
    try {
      instance = teleAgentEnsureKeepAlive(browserAPI, String(state.instanceId ?? ''));
    } catch (err) {
      if (!(err instanceof TeleAgentLoginRequiredError)) throw err;
      runtimeLog('info', '星辰体电脑登录态无效，开始账号登录。');
      if (atHome()) {
        runtimeLog('info', '打开星辰体电脑登录页。');
        browserNodeOpenURLNoWait(node, `${TELEAGENT_ORIGIN}${TELEAGENT_LOGIN_PATH}`);
        waitPage();
      }
      performBrowserLogin();
      instance = teleAgentEnsureKeepAlive(browserAPI, String(state.instanceId ?? ''));
    }

    runtimeLog('info', `星辰体电脑实例:${instance.id} 已保活。`);
    let connectURL = '';
    try {
      const connRes = browserAPI(
        'POST',
        TELEAGENT_INSTANCE_CONNECT,
        JSON.stringify({ id: instance.id }),
      );
      const decoded = decodeTeleAgentAPIResponse<{ connectURL?: string }>(
        connRes.statusCode,
        connRes.bodyText,
      );
      connectURL = String(decoded?.connectURL ?? '').trim();
    } catch (err) {
      runtimeLog(
        'warn',
        `获取云电脑连接地址失败:${err instanceof Error ? err.message : String(err)}`,
      );
    }

    for (const label of ['立即体验', '开始体验', '进入体验']) {
      try {
        browserNodeClick(node, { text: label, method: BROWSER_CLICK_NATIVE });
        runtimeLog('info', `已处理星辰体电脑欢迎界面:${label}。`);
        runtimeSleep(2000);
        break;
      } catch {
        // optional
      }
    }

    if (connectURL !== '') {
      try {
        browserNodeOpenURLNoWait(node, connectURL);
        const anyTr = waitBrowserStateTransition(node, (st) => {
          if (st.pendingUrl.trim() !== '' || !browserStateReadyForInteraction(st)) return 'pending';
          if (st.lastNavigationError !== '') {
            throw new Error(`云电脑页面无法访问:${st.lastNavigationError}`);
          }
          return 'reached';
        });
        if (!anyTr.matched) {
          throw new Error(`云电脑页面未就绪，当前页面:${anyTr.observation.url}`);
        }
        let loc = browserNodeLocateElement(node, {
          selector: 'canvas',
          visibleAncestor: true,
          timeoutMs: 10_000,
        });
        if (!loc.found) {
          loc = browserNodeLocateElement(node, {
            selector: 'body',
            visibleAncestor: true,
            timeoutMs: 5000,
          });
        }
        if (!loc.found) throw new Error('定位云电脑页面失败');
        const vx = Math.round(loc.viewportX ?? loc.x);
        const vy = Math.round(loc.viewportY ?? loc.y);
        browserNodeHoverPoint(node, { x: vx, y: vy, durationMs: 150 });
        runtimeSleep(300);
        browserNodeHoverPoint(node, { x: vx + 24, y: vy + 6, durationMs: 200 });
        runtimeLog('info', '已在云电脑页面移动鼠标，防止闲置。');
      } catch (err) {
        runtimeLog(
          'warn',
          `云电脑防闲置输入失败:${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    state.username = creds.username;
    state.instanceId = instance.id;
    state.lastKeepAliveAt = new Date(runtimeNow().unixMs).toISOString();
    state.lastMode = 'browser';
    persistentDataUpdate({ set: { [TELEAGENT_PERSIST_KEY]: state } });
    resources.flush();
    runtimeLog('info', '星辰体电脑保活完成。');
    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  }
}

export function teleAgentComplete(req: ExecuteNodeRequest): NodeOutcome {
  return publicWelfareComplete(req);
}

void NODE_TELEAGENT_KEEPALIVE;
