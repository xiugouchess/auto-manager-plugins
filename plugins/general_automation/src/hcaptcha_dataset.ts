import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  base64ToBytes,
  browserClick,
  browserEvalMainWorld,
  browserExecuteAction,
  browserFill,
  browserFramesClick,
  browserFramesFetch,
  browserFramesInspect,
  browserFramesQuery,
  browserFramesScreenshot,
  browserGetElement,
  browserHcaptchaStatus,
  browserGetState,
  browserNetworkCaptureList,
  browserNetworkCaptureReadChunk,
  browserNetworkCaptureRelease,
  browserNetworkCaptureStart,
  browserOpenURL,
  browserQueryElements,
  browserSolveTurnstile,
  bytesToBase64,
  runtimeNow,
  runtimeSleep,
  waitUntil,
  type ControlNode,
} from '@am/compat';
import {
  HCAPTCHA_DATASET_DEFAULT_LOOPS,
  HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS,
  HCAPTCHA_DATASET_DEMO_A_URL,
  HCAPTCHA_DATASET_TARGET_DEMO_A,
  HCAPTCHA_DATASET_TARGET_LINUXDO,
  LINUXDO_LOGIN_MANUAL,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_SETTING_HCAPTCHA_DATASET_LOOPS,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME,
  MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES,
  MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR,
  MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE,
  RUNTIME_SIGNAL_CONTINUE,
} from './contract.ts';
import {
  STATE_HCAPTCHA_CAPTURE_ID,
  appendLog,
  asTaskObj,
  failedOutcome,
  getStateString,
  getStoredBrowserNode,
  initializeBrowserRuntime,
  setStateString,
} from './runtime.ts';

export const HCAPTCHA_DATASET_CHUNK_BYTES = 32 * 1024;
export const HCAPTCHA_DATASET_TYPES = ['image_drag_drop', 'image_label_area_select', 'image_label_binary'] as const;

const LINUXDO_LOGIN_URL = 'https://linux.do/login';
const LINUXDO_AUTHORIZATION_SELECTOR = 'button, a, [role="button"], input[type="submit"]';
const LINUXDO_AUTHORIZATION_PATTERN =
  '(?i)(允许|授权|authorize|allow|continue|继续|点击继续|proceed)';
const LINUXDO_USERNAME_SELECTOR = '#login-account-name';
const LINUXDO_PASSWORD_SELECTOR = '#login-account-password';
const LINUXDO_LOGGED_OUT_SELECTOR =
  '#dialog-holder.dialog-container__logout-refresh[role="dialog"][aria-modal="true"]';
const LINUXDO_LOGIN_POLL_MS = 700;
const LINUXDO_LOGIN_TIMEOUT_MS = 90_000;

type LinuxDoPage =
  | 'unknown'
  | 'authenticated'
  | 'captcha'
  | 'login'
  | 'login_pending'
  | 'authorization';

type LinuxDoObservation = {
  url: string;
  title: string;
  text: string;
  readyState: string;
  loading: boolean;
  pendingUrl: string;
  lastNavigationError: string;
  page: LinuxDoPage;
};

function browserStateSnapshot(): {
  url: string;
  title: string;
  text: string;
  readyState: string;
  loading: boolean;
  pendingUrl: string;
  lastNavigationError: string;
} {
  const raw = browserGetState() as Record<string, unknown> | null;
  return {
    url: text(raw?.url),
    title: text(raw?.title),
    text: text(raw?.text),
    readyState: text(raw?.readyState),
    loading: Boolean(raw?.loading),
    pendingUrl: text(raw?.pendingUrl),
    lastNavigationError: text(raw?.lastNavigationError),
  };
}

function pressKey(key: string, node: ControlNode): void {
  browserExecuteAction('press_key', { key }, 0, node);
}

function isLinuxDoURL(raw: string): boolean {
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return host === 'linux.do' || host.endsWith('.linux.do');
  } catch {
    return false;
  }
}

function isLinuxDoLoginURL(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.hostname.toLowerCase() === 'linux.do' && parsed.pathname.replace(/\/+$/, '') === '/login';
  } catch {
    return false;
  }
}

function hcaptchaTargetSite(mod: Record<string, unknown>): string {
  const value = text(mod[MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]).toLowerCase();
  return value === HCAPTCHA_DATASET_TARGET_LINUXDO ? HCAPTCHA_DATASET_TARGET_LINUXDO : HCAPTCHA_DATASET_TARGET_DEMO_A;
}

function linuxDoLoginMethod(mod: Record<string, unknown>): string {
  const value = text(mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]).toLowerCase();
  return value === LINUXDO_LOGIN_MANUAL ? LINUXDO_LOGIN_MANUAL : LINUXDO_LOGIN_PASSWORD;
}

function linuxDoPasswordCredentials(mod: Record<string, unknown>): { username: string; password: string } {
  const username = text(mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]);
  const password = text(mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]);
  if (!username || !password) throw new Error('LinuxDo 账号密码登录需要填写账号和密码');
  return { username, password };
}

function hasLinuxDoHcaptchaModal(node: ControlNode): boolean {
  const snap = browserQueryElements({
    selector: '#discourse-modal-title, .d-modal .d-modal__footer button',
    visibleOnly: true,
    max: 2,
  }, node);
  return snap.length > 0;
}

function isLinuxDoCaptchaText(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.includes('hcaptcha') || lower.includes('h-captcha') ||
    lower.includes('验证成功。正在等待 connect.linux.do 响应');
}

function isLinuxDoCaptchaPage(
  node: ControlNode,
  state: Pick<LinuxDoObservation, 'text'>,
): boolean {
  const captchaState = browserHcaptchaStatus(node) as Record<string, unknown> | null;
  const captchaStatus = text(captchaState?.status);
  if (captchaStatus === 'passed' || captchaStatus === 'not_present') return false;
  if (captchaStatus === 'pending_click' || captchaStatus === 'loading') return true;
  if (isLinuxDoCaptchaText(state.text)) return true;
  const snap = browserQueryElements({
    selectors: [
      '#h-captcha-field',
      '.h-captcha',
      '.captcha-container',
      'iframe[src*="hcaptcha"]',
      'iframe[title="hCaptcha challenge"]',
      'iframe[src*="frame=challenge"]',
      'textarea[name="h-captcha-response"]',
    ],
    visibleOnly: true,
    max: 1,
  }, node);
  return snap.length > 0;
}

function linuxDoCaptchaStatus(node: ControlNode): string {
  const state = browserHcaptchaStatus(node) as Record<string, unknown> | null;
  const explicit = text(state?.status);
  if (explicit) return explicit;
  if (!state || !Boolean(state.present)) return 'not_present';
  if (text(state.token) !== '' || Boolean(state.checked)) return 'passed';
  if (Boolean(state.challengeVisible)) return 'loading';
  return 'pending_click';
}

function waitForLinuxDoChallengeWake(node: ControlNode, timeoutMs: number): void {
  let lastCheckboxClickAt = 0;
  waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => {
    const status = linuxDoCaptchaStatus(node);
    if (status === 'not_present' || status === 'passed') return undefined;
    const frame = promptFrame(inspectFrames(node));
    if (frame) {
      const prompt = promptFromFrame(frame);
      if (prompt) return prompt;
    }
    if (status === 'pending_click') {
      const now = runtimeNow().unixMs;
      if (now - lastCheckboxClickAt >= 1500) {
        lastCheckboxClickAt = now;
        appendLog('info', 'LinuxDo 出现 hCAPTCHA 复选框，点击复选框以唤醒题目。');
        browserExecuteAction('click_hcaptcha_checkbox', {}, 0, node);
      }
    }
    return undefined;
  }, { errorMessage: '等待 LinuxDo 登录后 hCAPTCHA 题目出现超时' });
}

function hasLinuxDoLoginForm(node: ControlNode): boolean {
  const snap = browserQueryElements({
    selector: `${LINUXDO_USERNAME_SELECTOR}, ${LINUXDO_PASSWORD_SELECTOR}`,
    visibleOnly: true,
    max: 2,
  }, node);
  return snap.length > 0;
}

function hasLinuxDoLoginFormElement(node: ControlNode): boolean {
  const snap = browserQueryElements({
    selector: `${LINUXDO_USERNAME_SELECTOR}, ${LINUXDO_PASSWORD_SELECTOR}`,
    max: 1,
  }, node);
  return snap.length > 0;
}

function hasLinuxDoAuthorizationButton(node: ControlNode): boolean {
  const snap = browserQueryElements({
    selector: LINUXDO_AUTHORIZATION_SELECTOR,
    pattern: LINUXDO_AUTHORIZATION_PATTERN,
    visibleOnly: true,
    enabledOnly: true,
    max: 1,
  }, node);
  return snap.length > 0;
}

function checkLinuxDoSessionError(
  node: ControlNode,
  state: Pick<LinuxDoObservation, 'url' | 'pendingUrl' | 'lastNavigationError'>,
): void {
  if (state.pendingUrl !== '' || state.lastNavigationError !== '' || !isLinuxDoURL(state.url)) return;
  const snap = browserQueryElements({
    selector: LINUXDO_LOGGED_OUT_SELECTOR,
    visibleOnly: true,
    max: 1,
  }, node);
  if (snap.length > 0) {
    throw new Error('LinuxDo 登录会话已失效（You were logged out.）');
  }
}

function classifyLinuxDoPage(
  node: ControlNode,
  state: Omit<LinuxDoObservation, 'page'>,
  preferLoginForm = false,
): LinuxDoObservation {
  const ready = state.lastNavigationError === '' && ['interactive', 'complete'].includes(state.readyState.toLowerCase());
  if (state.pendingUrl !== '' || !ready) return { ...state, page: 'unknown' };
  if (state.url === LINUXDO_LOGIN_URL && state.text.trim() !== '') {
    if (hasLinuxDoHcaptchaModal(node) || isLinuxDoCaptchaPage(node, state)) {
      return { ...state, page: 'captcha' };
    }
    if (hasLinuxDoLoginForm(node) || preferLoginForm) {
      return { ...state, page: 'login' };
    }
    return { ...state, page: 'login' };
  }
  if (!isLinuxDoURL(state.url)) {
    return { ...state, page: 'unknown' };
  }
  checkLinuxDoSessionError(node, state);
  if (isLinuxDoCaptchaPage(node, state)) return { ...state, page: 'captcha' };
  if (hasLinuxDoLoginForm(node)) return { ...state, page: 'login' };
  if (isLinuxDoLoginURL(state.url) && !hasLinuxDoLoginFormElement(node)) return { ...state, page: 'login_pending' };
  if (hasLinuxDoAuthorizationButton(node)) return { ...state, page: 'authorization' };
  if (state.url !== LINUXDO_LOGIN_URL && !state.url.endsWith('/login') && state.text.trim() !== '') {
    return { ...state, page: 'authenticated' };
  }
  return { ...state, page: 'unknown' };
}

function waitLinuxDoObservation(
  node: ControlNode,
  timeoutMs: number,
  preferLoginForm = false,
): LinuxDoObservation {
  return waitUntil(timeoutMs, LINUXDO_LOGIN_POLL_MS, () => {
    const state = browserStateSnapshot();
    const obs = classifyLinuxDoPage(node, state, preferLoginForm);
    return obs.page === 'unknown' || obs.page === 'login_pending' ? undefined : obs;
  }, { errorMessage: '等待 LinuxDo 登录页面状态超时' });
}

function fillCheckedLinuxDoField(node: ControlNode, selector: string, value: string): void {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const fillResult = browserFill(selector, value, node) as Record<string, unknown> | null;
      const elem = browserGetElement(selector, node) as Record<string, unknown> | null;
      const fillLength = Number(fillResult?.valueLength ?? 0);
      const elementLength = Number(elem?.valueLength ?? 0);
      appendLog(
        'info',
        `LinuxDo 填写 ${selector} 第${attempt}次：fill长度=${fillLength}，element长度=${elementLength}/${value.length}`,
      );
      if (elementLength === value.length || fillLength === value.length) return;
      pressKey('Escape', node);
      runtimeSleep(300);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendLog('warn', `LinuxDo 填写 ${selector} 第${attempt}次失败：${message}`);
      if (!message.toLowerCase().includes('did not receive focus') || attempt >= 3) throw err;
      pressKey('Escape', node);
      runtimeSleep(1500);
    }
  }
  throw new Error(`LinuxDo 输入框填写校验失败: ${selector}`);
}

function fillLinuxDoCredentials(node: ControlNode, username: string, password: string): void {
  appendLog('info', 'LinuxDo 开始填写账号。');
  fillCheckedLinuxDoField(node, LINUXDO_USERNAME_SELECTOR, username);
  appendLog('info', 'LinuxDo 账号已填写，开始填写密码。');
  fillCheckedLinuxDoField(node, LINUXDO_PASSWORD_SELECTOR, password);
  appendLog('info', 'LinuxDo 密码已填写，开始校验。');
  const userElem = browserGetElement(LINUXDO_USERNAME_SELECTOR, node) as Record<string, unknown> | null;
  const passElem = browserGetElement(LINUXDO_PASSWORD_SELECTOR, node) as Record<string, unknown> | null;
  const userName = text(userElem?.value);
  const userLength = Number(userElem?.valueLength ?? 0);
  const passLength = Number(passElem?.valueLength ?? 0);
  appendLog(
    'info',
    `LinuxDo 凭据校验：账号长度=${userLength}/${username.length}，密码长度=${passLength}/${password.length}`,
  );
  if (userName !== username || userLength !== username.length || passLength !== password.length) {
    throw new Error('LinuxDo 账号密码输入校验失败');
  }
}

function solveLinuxDoTurnstileIfPresent(node: ControlNode): boolean {
  const turnstileElements = browserQueryElements({
    selector: 'iframe[src*="challenges.cloudflare.com"], input[name="cf-turnstile-response"], .cf-turnstile',
    visibleOnly: true,
    max: 1,
  }, node);
  if (turnstileElements.length === 0) return false;
  const result = browserSolveTurnstile({
    mode: 'existing_page',
    allowNotPresent: true,
    clickMethod: 'native',
  }, node) as Record<string, unknown> | null;
  const phase = text(result?.phase);
  if (phase === 'token_ready' || phase === 'page_ready') {
    appendLog('info', 'LinuxDo Turnstile 验证已通过。');
    return true;
  }
  if (phase === 'not_present') return false;
  const message = text(result?.message) || (phase ? `turnstile phase=${phase}` : 'turnstile verification failed');
  throw new Error(message);
}

function waitLinuxDoContinue(req: NodeRequest, node: ControlNode, message: string): void {
  const mod = moduleSettings(req);
  if (linuxDoLoginMethod(mod) === LINUXDO_LOGIN_MANUAL) {
    appendLog('warn', `${message}；处理完成后点击提交。`);
    const raw = am.runtime.waitSignal({}) as Record<string, unknown> | null;
    const signal = text(raw?.signal);
    if (signal && signal !== RUNTIME_SIGNAL_CONTINUE && signal !== 'default') {
      throw new Error(`收到意外信号: ${signal}`);
    }
    return;
  }
  throw new Error(`${message}（当前 LinuxDo 登录方式为账号密码登录）`);
}

export function executeHcaptchaDatasetLinuxDoLogin(req: NodeRequest): NodeOutcome {
  let node: ControlNode | null = null;
  let captureId = '';
  let handedOff = false;
  try {
    const config = moduleSettings(req);
    if (hcaptchaTargetSite(config) !== HCAPTCHA_DATASET_TARGET_LINUXDO) {
      return { status: 'complete', resultCode: 'success', resultMessage: '目标网站为 demo-A，跳过 LinuxDo 登录。' };
    }
    const method = linuxDoLoginMethod(config);
    node = getStoredBrowserNode();
    const startedAt = runtimeNow().unixMs;
    const deadline = startedAt + LINUXDO_LOGIN_TIMEOUT_MS;
    const remaining = () => Math.max(1, deadline - runtimeNow().unixMs);

    const capture = browserNetworkCaptureStart({ rules: HCAPTCHA_CAPTURE_RULES, maxResources: 4096, maxTotalBytes: 256 << 20 }, node) as { captureId?: string };
    captureId = text(capture?.captureId);
    if (!captureId) throw new Error('networkCapture.start 未返回 captureId');
    setStateString(STATE_HCAPTCHA_CAPTURE_ID, captureId);

    appendLog('info', `打开 Linux.do 登录页: ${LINUXDO_LOGIN_URL}`);
    browserOpenURL(LINUXDO_LOGIN_URL, node);

    let loginAttempted = false;
    for (;;) {
      let observation: LinuxDoObservation;
      try {
        observation = waitLinuxDoObservation(
          node,
          Math.min(30_000, remaining()),
          method === LINUXDO_LOGIN_PASSWORD,
        );
      } catch (err) {
        throw err;
      }
      if (observation.page === 'authenticated') {
        throw new Error('LinuxDo 登录后未出现 hCAPTCHA 题目');
      }
      if (observation.page === 'login_pending') {
        appendLog('info', 'LinuxDo 登录页未渲染登录框，刷新一次。');
        browserOpenURL(observation.url || LINUXDO_LOGIN_URL, node);
        solveLinuxDoTurnstileIfPresent(node);
        continue;
      }
      if (method === LINUXDO_LOGIN_PASSWORD && !loginAttempted &&
        (observation.page === 'login' || (observation.page === 'captcha' && hasLinuxDoLoginForm(node)))) {
        const { username, password } = linuxDoPasswordCredentials(config);
        appendLog('info', 'LinuxDo 未登录，开始使用账号密码登录。');
        fillLinuxDoCredentials(node, username, password);
        loginAttempted = true;
        const clickResult = browserClick({ selector: '#login-button', method: 'native' }, node) as Record<string, unknown> | null;
        appendLog('info', `LinuxDo 登录按钮已点击：${text(clickResult?.url) || '返回页面状态'}。`);
        try {
          solveLinuxDoTurnstileIfPresent(node);
        } catch (err) {
          appendLog('warn', `LinuxDo Turnstile 处理异常：${err instanceof Error ? err.message : String(err)}`);
        }
        waitForLinuxDoChallengeWake(node, remaining());
        appendLog('info', `LinuxDo 登录已唤醒 hCAPTCHA 题目，交接网络捕获: ${captureId}。`);
        handedOff = true;
        return { status: 'complete', resultCode: 'success', resultMessage: 'LinuxDo 登录已唤醒 hCAPTCHA 题目。' };
      }
      if (method === LINUXDO_LOGIN_MANUAL && observation.page === 'login') {
        waitLinuxDoContinue(req, node, 'LinuxDo 需要手动登录');
        continue;
      }
      if (observation.page === 'captcha') {
        waitForLinuxDoChallengeWake(node, remaining());
        appendLog('info', `LinuxDo 登录已唤醒 hCAPTCHA 题目，交接网络捕获: ${captureId}。`);
        handedOff = true;
        return { status: 'complete', resultCode: 'success', resultMessage: 'LinuxDo 登录已唤醒 hCAPTCHA 题目。' };
      }
      if (observation.page === 'authorization') {
        browserClick({
          selector: LINUXDO_AUTHORIZATION_SELECTOR,
          pattern: LINUXDO_AUTHORIZATION_PATTERN,
          method: 'dom',
        }, node);
        solveLinuxDoTurnstileIfPresent(node);
        continue;
      }
      if (runtimeNow().unixMs >= deadline) {
        throw new Error('LinuxDo 登录超时');
      }
      runtimeSleep(LINUXDO_LOGIN_POLL_MS);
    }
  } catch (err) {
    if (node && captureId && !handedOff) {
      try {
        browserNetworkCaptureRelease(captureId, node);
      } catch (releaseErr) {
        appendLog('warn', `释放 LinuxDo 网络捕获失败：${releaseErr instanceof Error ? releaseErr.message : String(releaseErr)}`);
      }
      try {
        setStateString(STATE_HCAPTCHA_CAPTURE_ID, '');
      } catch (stateErr) {
        appendLog('warn', `清理 LinuxDo 捕获状态失败：${stateErr instanceof Error ? stateErr.message : String(stateErr)}`);
      }
    }
    return failedOutcome(err);
  }
}

type FrameInfo = {
  readable?: boolean;
  text?: string;
  url?: string;
  matchedSelectors?: string[];
  targetFound?: boolean;
  targetSelector?: string;
  targetId?: string;
  viewportWidth?: number;
  viewportHeight?: number;
};
type FrameInspection = { result?: { frames?: FrameInfo[] }; frames?: FrameInfo[] };
type FrameClickResult = {
  clicked?: boolean;
  targetFound?: boolean;
  targetSelector?: string;
  frameUrl?: string;
  frameWidth?: number;
  frameHeight?: number;
};
type FrameQueryResult = {
  targetId: string;
  found: boolean;
  url: string;
  baseUri: string;
  rect?: { x: number; y: number; width: number; height: number };
  text: string;
  selectorCounts: Record<string, number>;
  selectorTexts: Record<string, string>;
  media: Array<{ role: string; selector?: string; uri: string }>;
  resourceUrls?: string[];
};
type FrameShotResult = { targetId: string; format: string; data: string; width: number; height: number; bytes: number };
type CaptureResource = {
  resourceId: string;
  requestId: string;
  contextId: string;
  url: string;
  method: string;
  status: number;
  completed: boolean;
  mimeType: string;
  bytes: number;
};
type CaptureList = { captureId: string; active: boolean; error?: string; resources: CaptureResource[]; failedUrls?: string[] };
type Chunk = { captureId: string; resourceId: string; offset: number; nextOffset: number; totalBytes: number; done: boolean; data: string };

type PayloadTask = {
  datapoint_uri?: string;
  task_key?: string;
  entities?: Array<{ entity_id?: string; entity_uri?: string; coords?: number[]; size?: number[] }>;
};
type Payload = {
  request_type?: string;
  requester_question?: Record<string, unknown>;
  requester_question_example?: null | string | string[];
  tasklist?: PayloadTask[];
  [key: string]: unknown;
};

const HCAPTCHA_FRAME_WAIT_MS = 15_000;
const HCAPTCHA_EXAMPLE_SETTLE_WAIT_MS = 5_000;
const HCAPTCHA_CAPTURE_POLL_MS = 250;
const HCAPTCHA_FRAME_CLICK_ATTEMPTS = 12;
const HCAPTCHA_FRAME_QUERY = {
  hostname: 'hcaptcha.com',
  includeSubdomains: true,
  selectors: ['#checkbox', '.challenge-view', '.prompt-text', '.task-image', 'canvas', '.refresh.button'],
  maxTextLength: 8000,
};

const HCAPTCHA_CAPTURE_RULES = [
  { pathContains: '/getcaptcha/' },
  { pathSuffixes: ['/hsw.js'] },
  { hostContains: 'imgs' },
];

function moduleSettings(req: NodeRequest): Record<string, unknown> {
  return (asTaskObj(req).config?.module ?? {}) as Record<string, unknown>;
}
function text(value: unknown): string { return String(value ?? '').trim(); }
function commandResult<T>(value: unknown): T {
  if (!value || typeof value !== 'object' || !('result' in value)) throw new Error('browser command result envelope missing');
  return (value as { result: T }).result;
}
function intSetting(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(text(value));
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
export function normalizeRequesterExamples(value: Payload['requester_question_example']): string[] {
  if (value == null) return [];
  if (typeof value === 'string') return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.map(String);
  throw new Error('requester_question_example must be null, scalar, or list');
}
export function normalizeHcaptchaPrompt(payload: Payload): string {
  const value = payload.requester_question?.en;
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown';
}
function urlKey(value: string): string {
  try { const parsed = new URL(value); parsed.hash = ''; return parsed.toString(); } catch { return value; }
}
function hash(bytes: Uint8Array): string {
  return am.crypto.hash({ algorithm: 'sha256', dataBase64: bytesToBase64(bytes), outputEncoding: 'hex' }).digest;
}
function jsonBytes(value: unknown): Uint8Array { return new TextEncoder().encode(JSON.stringify(value, null, 2)); }
function extension(mime: string): string {
  const m = text(mime).toLowerCase().split(';')[0];
  if (m.includes('png')) return '.png';
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  if (m.includes('webm')) return '.webm';
  if (m.includes('mp4')) return '.mp4';
  return '.bin';
}
export function imageSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 2;
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos += 1;
        continue;
      }
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (pos + 2 > bytes.length) break;
      const segmentLength = view.getUint16(pos);
      if (segmentLength < 2 || pos + segmentLength > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && pos + 7 <= bytes.length) {
        const height = view.getUint16(pos + 3);
        const width = view.getUint16(pos + 5);
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
      pos += segmentLength;
    }
    return undefined;
  }
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
  }
  return undefined;
}
function save(path: string, bytes: Uint8Array): void {
  am.fs.writeFile({ path, dataBase64: bytesToBase64(bytes), createParents: true, atomic: true });
}
const HOMOGLYPH_FOLD: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', ԁ: 'd', ɡ: 'g',
  А: 'A', Е: 'E', О: 'O', Р: 'P', С: 'C', У: 'Y', Х: 'X', І: 'I', Ѕ: 'S', Ј: 'J',
  ο: 'o', α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y',
  Ο: 'O', Α: 'A', Ε: 'E', Ι: 'I', Κ: 'K', Ν: 'N', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
  һ: 'h', Н: 'H', М: 'M', В: 'B', К: 'K', Т: 'T',
};
function foldHomoglyphs(value: string): string {
  let out = '';
  for (const ch of value.normalize('NFKC')) {
    out += HOMOGLYPH_FOLD[ch] ?? ch;
  }
  return out;
}
function safePathSegment(value: string): string {
  const cleaned = value
    .replace(/[\\/]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .replace(/[.\s]+$/g, '');
  return cleaned || 'unknown';
}
export function normalizeHcaptchaPromptDir(value: string): string {
  return safePathSegment(normalizePromptText(value));
}

// ---- frame helpers (existing, kept) ----
function inspectFrames(node: ControlNode): FrameInfo[] {
  const response = browserFramesInspect(HCAPTCHA_FRAME_QUERY, node) as FrameInspection | null;
  const frames = response?.result?.frames ?? response?.frames;
  return Array.isArray(frames) ? frames : [];
}
function frameHas(frame: FrameInfo, selector: string): boolean {
  return Array.isArray(frame.matchedSelectors) && frame.matchedSelectors.includes(selector);
}
function clickableFrame(frame: FrameInfo, selector: string): boolean {
  return frame.readable === true && frame.targetFound === true && frame.targetSelector === selector && frameHas(frame, selector);
}
function promptFrame(frames: FrameInfo[]): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frameHas(frame, '.challenge-view') && frameHas(frame, '.prompt-text'));
}
function promptFromFrame(frame: FrameInfo): string {
  const raw = text(frame.text);
  const cut = raw.search(/Please try again\.|Skip\s+EN/i);
  return text(cut >= 0 ? raw.slice(0, cut) : raw);
}
function waitForFrame(node: ControlNode, predicate: (frames: FrameInfo[]) => FrameInfo | undefined, timeoutMs: number, description: string): FrameInfo {
  return waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => predicate(inspectFrames(node)), { errorMessage: description });
}
function clickFrame(node: ControlNode, selector: string, targetId: string, method: 'native' | 'human'): FrameClickResult | null {
  const response = browserFramesClick({ hostname: 'hcaptcha.com', includeSubdomains: true, selectors: [selector], method, targetIds: [targetId] }, node) as { result?: FrameClickResult } | null;
  const result = response?.result ?? (response as FrameClickResult | null);
  return result ?? null;
}
function clickConfirmed(result: FrameClickResult | null, selector: string, frame: FrameInfo): boolean {
  return result?.clicked === true && result.targetFound === true && result.targetSelector === selector &&
    result.frameWidth === frame.viewportWidth && result.frameHeight === frame.viewportHeight;
}
function promptFrameForTarget(frames: FrameInfo[], targetId: string): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frame.targetId === targetId && frameHas(frame, '.challenge-view') && frameHas(frame, '.prompt-text'));
}
function refreshButtonFrame(frames: FrameInfo[], targetId: string): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frame.targetId === targetId && frameHas(frame, '.refresh.button'));
}
function clickFrameWhenReady(node: ControlNode, selector: string, timeoutMs: number): void {
  for (let attempt = 0; attempt < HCAPTCHA_FRAME_CLICK_ATTEMPTS; attempt += 1) {
    const frame = waitForFrame(node, (frames) => frames.find((candidate) => clickableFrame(candidate, selector)), timeoutMs, '等待 iframe 目标可点击超时: ' + selector);
    if (frame.targetId && clickConfirmed(clickFrame(node, selector, frame.targetId, 'native'), selector, frame)) return;
    const clickedAt = runtimeNow().unixMs;
    waitUntil(500, 100, () => runtimeNow().unixMs - clickedAt >= 500);
  }
  throw new Error('iframe 点击未生效: ' + selector);
}
function refreshForNewPrompt(node: ControlNode, previousPrompt: string, challengeTargetId: string, timeoutMs: number): void {
  for (let attempt = 0; attempt < HCAPTCHA_FRAME_CLICK_ATTEMPTS; attempt += 1) {
    const challenge = waitForFrame(node, (frames) => refreshButtonFrame(frames, challengeTargetId), timeoutMs, '等待 challenge iframe 的刷新按钮可点击超时');
    const clicked = clickFrame(node, '.refresh.button', challengeTargetId, 'native');
    const clickedAt = runtimeNow().unixMs;
    if (!clickConfirmed(clicked, '.refresh.button', challenge)) {
      waitUntil(500, 100, () => runtimeNow().unixMs - clickedAt >= 500);
      continue;
    }
    try {
      const transition = waitUntil(Math.min(timeoutMs, 8000), HCAPTCHA_CAPTURE_POLL_MS, () => {
        const current = promptFrameForTarget(inspectFrames(node), challengeTargetId);
        const prompt = current ? promptFromFrame(current) : '';
        if (!prompt) return runtimeNow().unixMs - clickedAt >= 1500 ? 'prompt_cleared' : undefined;
        return prompt !== previousPrompt ? 'prompt_changed' : undefined;
      }, { errorMessage: '点击 iframe 刷新后未读取到新题目' });
      if (transition === 'prompt_changed') return;
      const next = waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => {
        const current = promptFrameForTarget(inspectFrames(node), challengeTargetId);
        return current ? promptFromFrame(current) || undefined : undefined;
      }, { errorMessage: '点击 iframe 刷新后未读取到新题目' });
      if (next) return;
    } catch (err) {
      if (attempt + 1 >= HCAPTCHA_FRAME_CLICK_ATTEMPTS) throw err;
    }
  }
  throw new Error('iframe 刷新点击未生效');
}

// ---- msgpack decode (payload after hsw) ----
function readMsgpack(bytes: Uint8Array): unknown {
  let pos = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf = new TextDecoder();
  function readStr(len: number): string {
    const s = utf.decode(bytes.subarray(pos, pos + len));
    pos += len;
    return s;
  }
  function readVal(): unknown {
    const b = bytes[pos++];
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 0x100;
    if (b >= 0x80 && b <= 0x8f) return readMap(b & 0x0f);
    if (b >= 0x90 && b <= 0x9f) return readArray(b & 0x0f);
    if (b >= 0xa0 && b <= 0xbf) return readStr(b & 0x1f);
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: case 0xc5: case 0xc6: {
        const len = b === 0xc4 ? bytes[pos++] : b === 0xc5 ? (view.getUint16(pos), pos += 2, view.getUint16(pos - 2)) : (view.getUint32(pos), pos += 4, view.getUint32(pos - 4));
        const out = bytes.subarray(pos, pos + len); pos += len; return out;
      }
      case 0xca: { const v = view.getFloat32(pos); pos += 4; return v; }
      case 0xcb: { const v = view.getFloat64(pos); pos += 8; return v; }
      case 0xcc: return bytes[pos++];
      case 0xcd: { const v = view.getUint16(pos); pos += 2; return v; }
      case 0xce: { const v = view.getUint32(pos); pos += 4; return v; }
      case 0xcf: { const v = Number(view.getBigUint64(pos)); pos += 8; return v; }
      case 0xd0: { const v = view.getInt8(pos); pos += 1; return v; }
      case 0xd1: { const v = view.getInt16(pos); pos += 2; return v; }
      case 0xd2: { const v = view.getInt32(pos); pos += 4; return v; }
      case 0xd3: { const v = Number(view.getBigInt64(pos)); pos += 8; return v; }
      case 0xd9: { const len = bytes[pos++]; return readStr(len); }
      case 0xda: { const len = view.getUint16(pos); pos += 2; return readStr(len); }
      case 0xdb: { const len = view.getUint32(pos); pos += 4; return readStr(len); }
      case 0xdc: { const n = view.getUint16(pos); pos += 2; return readArray(n); }
      case 0xdd: { const n = view.getUint32(pos); pos += 4; return readArray(n); }
      case 0xde: { const n = view.getUint16(pos); pos += 2; return readMap(n); }
      case 0xdf: { const n = view.getUint32(pos); pos += 4; return readMap(n); }
      default: throw new Error('unsupported msgpack tag 0x' + b.toString(16));
    }
  }
  function readArray(n: number): unknown[] { const out: unknown[] = []; for (let i = 0; i < n; i++) out.push(readVal()); return out; }
  function readMap(n: number): Record<string, unknown> { const out: Record<string, unknown> = {}; for (let i = 0; i < n; i++) { const k = readVal(); const v = readVal(); out[String(k)] = v; } return out; }
  const root = readVal();
  void pos;
  return root;
}

// ---- network capture helpers ----
function readCaptureBytes(node: ControlNode, captureId: string, resourceId: string): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let total = -1;
  for (;;) {
    const chunk = browserNetworkCaptureReadChunk({ captureId, resourceId, offset }, node) as Chunk;
    const bytes = base64ToBytes(String(chunk.data ?? ''));
    if (chunk.captureId !== captureId || chunk.resourceId !== resourceId || chunk.offset !== offset ||
      chunk.nextOffset !== offset + bytes.length || chunk.nextOffset > chunk.totalBytes || bytes.length > HCAPTCHA_DATASET_CHUNK_BYTES ||
      (total >= 0 && total !== chunk.totalBytes)) throw new Error('invalid network capture chunk envelope');
    total = chunk.totalBytes;
    parts.push(bytes);
    offset = chunk.nextOffset;
    if (chunk.done) {
      if (offset !== total) throw new Error('network capture chunk done before total');
      const result = new Uint8Array(offset);
      let cursor = 0;
      for (const part of parts) { result.set(part, cursor); cursor += part.length; }
      return result;
    }
    if (!bytes.length) throw new Error('network capture chunk made no progress');
  }
}
function listCapture(node: ControlNode, captureId: string, stop = false): CaptureList {
  return browserNetworkCaptureList({ captureId, stop }, node) as CaptureList;
}
function waitForCaptureResource(node: ControlNode, captureId: string, predicate: (resource: CaptureResource) => boolean, timeoutMs: number, description: string): CaptureResource {
  return waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => {
    const listed = listCapture(node, captureId);
    if (listed.error) throw new Error('network capture error: ' + listed.error);
    return listed.resources.find(predicate);
  }, { errorMessage: description });
}
function waitForCaptureResourceByUrl(node: ControlNode, captureId: string, url: string, timeoutMs: number): CaptureResource {
  const key = urlKey(url);
  return waitForCaptureResource(node, captureId, (r) => captureUrlMatches(r.url, key) && r.completed, timeoutMs, '等待网络捕获资源超时: ' + url.slice(0, 120));
}

function captureUrlMatches(rawUrl: string, key: string): boolean {
  const ru = urlKey(rawUrl);
  return ru === key || ru.startsWith(key + '.') || ru.startsWith(key + '?');
}

type LoadedResourceResult = { status?: string; data?: string; mimeType?: string; source?: string; url?: string };
function tryLoadedResource(node: ControlNode, url: string): MediaEntry | undefined {
  try {
    const res = commandResult<LoadedResourceResult>(browserExecuteAction('get_loaded_resource', { url }, 60_000, node));
    if (res && res.data && (res.status === undefined || res.status === 'ready')) {
      return { bytes: base64ToBytes(res.data), mimeType: res.mimeType || '' };
    }
  } catch (err) {
    appendLog('warn', 'get_loaded_resource 未取到 ' + url.slice(0, 120) + ': ' + (err instanceof Error ? err.message : String(err)));
  }
  return undefined;
}

function captureListAll(node: ControlNode, captureId: string): CaptureResource[] {
  const listed = listCapture(node, captureId);
  if (listed.error) throw new Error('network capture error: ' + listed.error);
  return listed.resources;
}

function captureUrlPath(raw: string): string {
  try { return new URL(raw).pathname.toLowerCase(); } catch { return raw.toLowerCase(); }
}
function captureKind(resource: CaptureResource): 'payload' | 'hsw' | 'media' | 'other' {
  const path = captureUrlPath(resource.url);
  if (path.includes('/getcaptcha/')) return 'payload';
  if (path.endsWith('/hsw.js')) return 'hsw';
  if (resource.url.includes('imgs')) return 'media';
  return 'other';
}

function normalizePromptText(value: string): string {
  return foldHomoglyphs(value).replace(/\s+/g, ' ').trim().toLowerCase();
}

export type ExampleDomObservation = {
  index: number;
  url: string;
  boxWidth: number;
  boxHeight: number;
  imgWidth: number;
  imgHeight: number;
  boxTop: number;
  imgTop: number;
  marginTopPx?: number;
  loadingHidden: boolean;
  frameCount: number;
  spriteFrameIndex?: number;
  aligned: boolean;
};

export function parseExampleDomObservation(raw: Record<string, unknown>, fallbackIndex: number): ExampleDomObservation {
  const index = typeof raw.index === 'number' && Number.isInteger(raw.index) ? raw.index : fallbackIndex;
  const url = text(raw.url);
  const boxWidth = Number(raw.boxWidth ?? 0);
  const boxHeight = Number(raw.boxHeight ?? 0);
  const imgWidth = Number(raw.imgWidth ?? 0);
  const imgHeight = Number(raw.imgHeight ?? 0);
  const boxTop = Number(raw.boxTop ?? 0);
  const imgTop = Number(raw.imgTop ?? 0);
  const marginTopPx = typeof raw.marginTopPx === 'number' && Number.isFinite(raw.marginTopPx) ? raw.marginTopPx : undefined;
  const loadingHidden = raw.loadingHidden !== false;

  let frameCount = 1;
  let spriteFrameIndex: number | undefined;
  let aligned = true;

  if (boxHeight > 0 && imgHeight > 0) {
    const ratio = imgHeight / boxHeight;
    if (ratio >= 1.5) {
      frameCount = Math.max(2, Math.round(ratio));
      const rectIdx = (boxTop - imgTop) / boxHeight;
      const rectRounded = Math.round(rectIdx);
      const rectAligned = Math.abs(rectIdx - rectRounded) <= 0.12 && rectRounded >= 0 && rectRounded < frameCount;
      if (rectAligned) {
        spriteFrameIndex = rectRounded;
        aligned = true;
      } else if (marginTopPx !== undefined) {
        const marginIdx = (-marginTopPx - boxHeight / 2) / boxHeight;
        const marginRounded = Math.round(marginIdx);
        const marginAligned = Math.abs(marginIdx - marginRounded) <= 0.12 && marginRounded >= 0 && marginRounded < frameCount;
        if (marginAligned) {
          spriteFrameIndex = marginRounded;
          aligned = true;
        } else {
          aligned = false;
        }
      } else {
        aligned = false;
      }
    }
  }

  return {
    index,
    url,
    boxWidth,
    boxHeight,
    imgWidth,
    imgHeight,
    boxTop,
    imgTop,
    ...(marginTopPx !== undefined ? { marginTopPx } : {}),
    loadingHidden,
    frameCount,
    ...(spriteFrameIndex !== undefined ? { spriteFrameIndex } : {}),
    aligned,
  };
}

const EXAMPLE_DOM_INSPECT_SCRIPT = [
  'const extractUrl = (bg) => {',
  '  const m = String(bg || "").match(/url\\((?:"([^"]+)"|\'([^\']+)\'|([^)]+))\\)/i);',
  '  return m ? (m[1] || m[2] || m[3] || "").trim() : "";',
  '};',
  'return [...document.querySelectorAll(".challenge-example")].map((el, index) => {',
  '  const box = el.querySelector(".image-wrapper") || el;',
  '  const img = el.querySelector(".image");',
  '  const loader = el.querySelector(".loading-indicator");',
  '  const boxR = box ? box.getBoundingClientRect() : null;',
  '  const imgR = img ? img.getBoundingClientRect() : null;',
  '  const cs = img ? getComputedStyle(img) : null;',
  '  const loaderCs = loader ? getComputedStyle(loader) : null;',
  '  const marginTopRaw = cs ? parseFloat(cs.marginTop) : NaN;',
  '  const loaderOpacity = loaderCs ? parseFloat(loaderCs.opacity) : 0;',
  '  return {',
  '    index,',
  '    url: extractUrl(cs ? cs.backgroundImage : ""),',
  '    boxWidth: boxR ? boxR.width : 0,',
  '    boxHeight: boxR ? boxR.height : 0,',
  '    imgWidth: imgR ? imgR.width : 0,',
  '    imgHeight: imgR ? imgR.height : 0,',
  '    boxTop: boxR ? boxR.top : 0,',
  '    imgTop: imgR ? imgR.top : 0,',
  '    marginTopPx: Number.isFinite(marginTopRaw) ? marginTopRaw : null,',
  '    loadingHidden: !loader || (Number.isFinite(loaderOpacity) && loaderOpacity <= 0.05),',
  '  };',
  '});',
].join('\n');

function inspectChallengeExamplesOnce(node: ControlNode, targetId: string): ExampleDomObservation[] | undefined {
  try {
    const evalResult = browserEvalMainWorld({
      targetId,
      script: EXAMPLE_DOM_INSPECT_SCRIPT,
    }, node) as { value?: unknown };
    if (!Array.isArray(evalResult?.value)) return undefined;
    return evalResult.value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => parseExampleDomObservation(item, idx));
  } catch (err) {
    appendLog('warn', '读取示例图 DOM 位置失败: ' + (err instanceof Error ? err.message : String(err)));
    return undefined;
  }
}

function matchExampleObservation(
  observations: ExampleDomObservation[],
  resolvedUrl: string,
  idx: number,
  totalExpected: number,
): ExampleDomObservation | undefined {
  const key = urlKey(resolvedUrl);
  const byUrl = observations.find((obs) => obs.url && captureUrlMatches(obs.url, key));
  if (byUrl) return byUrl;
  if (observations.length === totalExpected && idx < observations.length) return observations[idx];
  if (totalExpected === 1 && observations.length === 1) return observations[0];
  return undefined;
}

function waitForExampleObservations(
  node: ControlNode,
  targetId: string,
  resolvedExampleUrls: string[],
  mediaByUri: Map<string, MediaEntry>,
  timeoutMs: number,
): ExampleDomObservation[] {
  if (!resolvedExampleUrls.length) return [];
  const started = runtimeNow().unixMs;
  let lastObserved: ExampleDomObservation[] = [];
  for (;;) {
    const observed = inspectChallengeExamplesOnce(node, targetId);
    if (observed === undefined) return lastObserved;
    lastObserved = observed;
    const allReady = resolvedExampleUrls.every((resolvedUrl, idx) => {
      const obs = matchExampleObservation(observed, resolvedUrl, idx, resolvedExampleUrls.length);
      if (!obs) return false;
      if (obs.boxWidth <= 0 || obs.boxHeight <= 0 || obs.imgWidth <= 0 || obs.imgHeight <= 0) return false;
      if (!obs.url || !obs.loadingHidden || !obs.aligned) return false;
      const hit = mediaByUri.get(urlKey(resolvedUrl));
      const dim = hit ? imageSize(hit.bytes) : undefined;
      const expectSprite = Boolean(dim && dim.width > 0 && dim.height >= dim.width * 1.5);
      if (expectSprite && (obs.frameCount < 2 || obs.spriteFrameIndex === undefined)) return false;
      return true;
    });
    if (allReady) return observed;
    if (runtimeNow().unixMs - started >= timeoutMs) {
      appendLog('warn', '等待示例图 DOM 渲染定位超时，使用最后一次观测结果');
      return lastObserved;
    }
    runtimeSleep(HCAPTCHA_CAPTURE_POLL_MS);
  }
}

type PayloadCandidate = { resource: CaptureResource; bytes: Uint8Array; payload: Payload };

const HSW_DECODE_SCRIPT = [
  'if (typeof globalThis.hsw !== "function") return { ok: false, reason: "no_hsw" };',
  'const raw = atob(args.b64);',
  'const input = new Uint8Array(raw.length);',
  'for (let i = 0; i < raw.length; i++) input[i] = raw.charCodeAt(i);',
  'const output = await globalThis.hsw(0, input);',
  'const bytes = output instanceof Uint8Array ? output : Uint8Array.from(output);',
  'let binary = ""; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));',
  'return { ok: true, data: btoa(binary) };',
].join('\n');

function extractHswEvalBase64(evalResult: { value?: unknown } | undefined): { data?: string; missingHsw?: boolean } {
  const val = evalResult?.value;
  if (typeof val === 'string' && val) return { data: val };
  if (val && typeof val === 'object') {
    const obj = val as { ok?: unknown; data?: unknown; reason?: unknown };
    if (obj.ok === true && typeof obj.data === 'string' && obj.data) return { data: obj.data };
    if (obj.reason === 'no_hsw') return { missingHsw: true };
  }
  return {};
}

function tryDecodePayload(node: ControlNode, captureId: string, targetId: string, resource: CaptureResource): Payload | undefined {
  const bytes = readCaptureBytes(node, captureId, resource.resourceId);
  const mime = text(resource.mimeType).toLowerCase().split(';')[0];
  try {
    if (mime === 'application/json' || mime === 'text/plain') {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Payload & { pass?: boolean };
      if (parsed.pass === true) return undefined;
      return parsed.request_config !== undefined ? parsed : undefined;
    }
    const b64 = bytesToBase64(bytes);
    // encrypted payload: first try globalThis.hsw already loaded in the challenge frame (avoids cache/order misses)
    let decodedB64 = '';
    try {
      const directResult = browserEvalMainWorld({
        targetId,
        script: HSW_DECODE_SCRIPT,
        args: { b64 },
      }, node) as { value?: unknown };
      decodedB64 = extractHswEvalBase64(directResult).data ?? '';
    } catch {
      decodedB64 = '';
    }
    if (!decodedB64) {
      // fallback: preload captured hsw.js into its context or challenge frame, call hsw(0, bytes), decode msgpack
      const hswResource = waitForCaptureResource(node, captureId, (r) =>
        captureKind(r) === 'hsw' && r.completed && r.status >= 200 && r.status < 300,
      15_000, '等待 hsw.js 网络捕获超时');
      const evalResult = browserEvalMainWorld({
        targetId: hswResource.contextId || targetId,
        script: HSW_DECODE_SCRIPT,
        args: { b64 },
        preloadCapture: { captureId, resourceId: hswResource.resourceId },
      }, node) as { value?: unknown };
      decodedB64 = extractHswEvalBase64(evalResult).data ?? '';
    }
    if (!decodedB64) return undefined;
    const payload = readMsgpack(base64ToBytes(decodedB64)) as Payload;
    return payload.request_config !== undefined ? payload : undefined;
  } catch (err) {
    appendLog('warn', 'hcaptcha payload 解码失败，跳过候选: ' + (err instanceof Error ? err.message : String(err)));
    return undefined;
  }
}

function waitForPayloadCandidate(node: ControlNode, captureId: string, targetId: string, used: Set<string>, timeoutMs: number, expectedPrompt: string): PayloadCandidate {
  const started = runtimeNow().unixMs;
  let fallback: PayloadCandidate | undefined;
  for (;;) {
    const listed = listCapture(node, captureId);
    if (listed.error) throw new Error('network capture error: ' + listed.error);
    for (const resource of listed.resources) {
      if (captureKind(resource) !== 'payload') continue;
      if (!resource.completed || resource.status < 200 || resource.status >= 300 || used.has(resource.resourceId)) continue;
      used.add(resource.resourceId);
      const payload = tryDecodePayload(node, captureId, targetId, resource);
      if (!payload) continue;
      const candidate: PayloadCandidate = { resource, bytes: readCaptureBytes(node, captureId, resource.resourceId), payload };
      const candidatePrompt = normalizePromptText(normalizeHcaptchaPrompt(payload));
      const wanted = normalizePromptText(expectedPrompt);
      if (!wanted || candidatePrompt === wanted || wanted.includes(candidatePrompt) || candidatePrompt.includes(wanted)) return candidate;
      // a payload for another challenge prompt: keep it as fallback, but keep waiting for the matching one
      if (!fallback) fallback = candidate;
    }
    if (runtimeNow().unixMs - started >= timeoutMs) {
      if (fallback) return fallback;
      throw new Error('等待 challenge iframe 的 /getcaptcha/ 载荷超时');
    }
    runtimeSleep(HCAPTCHA_CAPTURE_POLL_MS);
  }
}

function payloadUriRefs(payload: Payload): Array<{ uri: string; example: boolean; entityIndex?: number }> {
  const refs: Array<{ uri: string; example: boolean; entityIndex?: number }> = [];
  for (const task of payload.tasklist ?? []) {
    if (text(task.datapoint_uri)) refs.push({ uri: text(task.datapoint_uri), example: false });
    (task.entities ?? []).forEach((entity, idx) => {
      if (text(entity.entity_uri)) refs.push({ uri: text(entity.entity_uri), example: false, entityIndex: idx });
    });
  }
  for (const uri of normalizeRequesterExamples(payload.requester_question_example)) {
    if (uri) refs.push({ uri, example: true });
  }
  return refs;
}

function resolveRefUri(baseUri: string, ref: string): string {
  try { return new URL(ref, baseUri).toString(); } catch { return ref; }
}

type SampleTaskFile = { relPath: string; bytes: Uint8Array };
type MediaEntry = { bytes: Uint8Array; mimeType: string };

export function buildSampleFiles(
  payload: Payload,
  payloadBytes: Uint8Array,
  questionPng: Uint8Array,
  mediaByUri: Map<string, MediaEntry>,
  captureMetadata: Record<string, unknown>,
  baseUri = '',
  exampleObservations: ExampleDomObservation[] = [],
): {
  files: SampleTaskFile[];
  meta: Record<string, unknown>;
  prompt: string;
  promptRaw: string;
  promptDir: string;
  requestType: string;
  sampleId: string;
  sampleRelDir: string;
} {
  const requestType = text(payload.request_type) || 'unknown';
  const promptRaw = normalizeHcaptchaPrompt(payload);
  const prompt = normalizePromptText(promptRaw) || 'unknown';
  const promptDir = normalizeHcaptchaPromptDir(promptRaw);
  const payloadHash = hash(payloadBytes);
  const sampleId = payloadHash.slice(0, 16);
  const sampleRelDir = `${requestType}/${promptDir}/${sampleId}`;

  const files: SampleTaskFile[] = [];
  files.push({ relPath: 'captcha.json', bytes: payloadBytes });

  const tasklist = payload.tasklist ?? [];
  const roundCount = requestType === 'image_label_binary'
    ? Math.max(1, Math.ceil(tasklist.length / 9))
    : Math.max(1, tasklist.length);
  const roundSuffix = (roundIndex: number): string => (roundCount > 1 ? `-${roundIndex + 1}` : '');

  const lookupMedia = (rawUri: string): MediaEntry | undefined => {
    if (!rawUri) return undefined;
    const resolved = baseUri ? resolveRefUri(baseUri, rawUri) : rawUri;
    return mediaByUri.get(urlKey(resolved)) ?? mediaByUri.get(urlKey(rawUri));
  };

  const qRel0 = `question${roundSuffix(0)}.png`;
  files.push({ relPath: qRel0, bytes: questionPng });
  const qSize = imageSize(questionPng);
  const firstQuestionRef: Record<string, unknown> = {
    path: qRel0,
    sha256: hash(questionPng),
    ...(qSize ? { image_size: [qSize.width, qSize.height] } : {}),
  };

  const exampleUris = normalizeRequesterExamples(payload.requester_question_example);
  const buildExampleRef = (uri: string, idx: number, relPath: string): Record<string, unknown> | null => {
    const resolved = baseUri ? resolveRefUri(baseUri, uri) : uri;
    const hit = lookupMedia(uri);
    if (!hit) return null;
    const fullRel = `${relPath}${extension(hit.mimeType)}`;
    files.push({ relPath: fullRel, bytes: hit.bytes });
    const dim = imageSize(hit.bytes);
    const obs = matchExampleObservation(exampleObservations, resolved, idx, exampleUris.length);
    const domFrames = obs && obs.frameCount > 1 ? obs.frameCount : undefined;
    const dimRatio = dim && dim.width > 0 && dim.height >= dim.width * 1.5 ? dim.height / dim.width : undefined;
    const dimFrames = dimRatio !== undefined && Math.abs(dimRatio - Math.round(dimRatio)) <= 0.15
      ? Math.round(dimRatio)
      : undefined;
    const frameCount = domFrames ?? dimFrames;
    return {
      ...(frameCount && frameCount > 1 ? {
        kind: 'vertical_sprite',
        frame_count: frameCount,
        ...(dim ? { frame_size: [dim.width, Math.round(dim.height / frameCount)] } : {}),
        sprite_frame_index_base: 0,
        ...(obs?.spriteFrameIndex !== undefined ? { sprite_frame_index: obs.spriteFrameIndex } : {}),
      } : {}),
      ...(dim ? { image_size: [dim.width, dim.height] } : {}),
      path: fullRel,
      sha256: hash(hit.bytes),
    };
  };

  const tasks: Array<Record<string, unknown>> = [];
  for (let roundIdx = 0; roundIdx < roundCount; roundIdx += 1) {
    const sfx = roundSuffix(roundIdx);
    const resources: Array<Record<string, unknown>> = [];
    const addMedia = (
      bytes: Uint8Array,
      relPath: string,
      role: string,
      extra: Record<string, unknown> = {},
    ): void => {
      files.push({ relPath, bytes });
      const size = imageSize(bytes);
      resources.push({
        role,
        ...extra,
        path: relPath,
        sha256: hash(bytes),
        ...(size ? { image_size: [size.width, size.height] } : {}),
      });
    };

    if (requestType === 'image_label_binary') {
      const start = roundIdx * 9;
      const slice = tasklist.slice(start, start + 9);
      slice.forEach((task, offset) => {
        const dpHit = lookupMedia(text(task.datapoint_uri));
        if (!dpHit) return;
        const order = offset + 1;
        const ext = extension(dpHit.mimeType);
        addMedia(
          dpHit.bytes,
          `entities${sfx}/${String(order).padStart(2, '0')}${ext}`,
          'tile',
          { order, source_task_index: start + offset },
        );
      });
    } else {
      const task = tasklist[roundIdx];
      if (task) {
        const dpHit = lookupMedia(text(task.datapoint_uri));
        if (dpHit) {
          const ext = extension(dpHit.mimeType);
          if (requestType === 'image_drag_drop') {
            addMedia(dpHit.bytes, `background${sfx}${ext}`, 'background', { source_task_index: roundIdx });
          } else {
            const videoMime = dpHit.mimeType.toLowerCase().includes('video') || ext === '.webm' || ext === '.mp4';
            if (videoMime) {
              addMedia(dpHit.bytes, `video${sfx}${ext}`, 'video', { source_task_index: roundIdx });
            } else {
              addMedia(dpHit.bytes, `background${sfx}${ext}`, 'background', { source_task_index: roundIdx });
            }
          }
        }
        (task.entities ?? []).forEach((entity, entityIndex) => {
          const eHit = lookupMedia(text(entity.entity_uri));
          if (!eHit) return;
          addMedia(
            eHit.bytes,
            `entities${sfx}/${String(entityIndex).padStart(2, '0')}${extension(eHit.mimeType)}`,
            'entity',
            { entity_index: entityIndex },
          );
        });
      }
    }

    const exUri = exampleUris[roundIdx];
    const exampleRef = exUri ? buildExampleRef(exUri, roundIdx, `example${sfx}`) : null;

    tasks.push({
      round: roundIdx + 1,
      original_task_index: requestType === 'image_label_binary' ? null : (tasklist[roundIdx] ? roundIdx : null),
      ...(requestType === 'image_label_binary' ? { source_page_index: roundIdx } : {}),
      question: roundIdx === 0 ? firstQuestionRef : null,
      example: exampleRef,
      resources,
    });
  }

  const extraExamples: Array<Record<string, unknown>> = [];
  for (let idx = roundCount; idx < exampleUris.length; idx += 1) {
    const ref = buildExampleRef(exampleUris[idx], idx, `example-${idx + 1}`);
    if (ref) extraExamples.push(ref);
  }

  const meta: Record<string, unknown> = {
    schema_version: 2,
    sample_id: sampleId,
    kind: requestType,
    prompt,
    prompt_raw: promptRaw,
    layout: requestType === 'image_label_binary' ? 'grid_3x3' : 'unclassified',
    original_task_count: tasklist.length,
    round_count: roundCount,
    captcha: {
      path: 'captcha.json',
      sha256: payloadHash,
    },
    question: tasks[0]?.question ?? null,
    example: tasks[0]?.example ?? null,
    tasks,
    ...(extraExamples.length > 0 ? { extra_examples: extraExamples } : {}),
    ...(captureMetadata && Object.keys(captureMetadata).length > 0 ? { capture: captureMetadata } : {}),
  };
  files.push({ relPath: 'meta.json', bytes: jsonBytes(meta) });
  return { files, meta, prompt, promptRaw, promptDir, requestType, sampleId, sampleRelDir };
}

export function executeHcaptchaDatasetInitialize(req: NodeRequest): NodeOutcome {
  return initializeBrowserRuntime(req, false);
}

export function executeHcaptchaDatasetCollection(req: NodeRequest): NodeOutcome {
  try {
    const config = moduleSettings(req);
    const targetSite = hcaptchaTargetSite(config);
    const saveDir = text(config[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]);
    if (!saveDir) throw new Error('hcaptcha 数据集采集保存目录无效');
    const loops = intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], HCAPTCHA_DATASET_DEFAULT_LOOPS);
    const deadline = runtimeNow().unixMs + intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS) * 1000;
    const selected = Array.isArray(config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]) ? (config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES] as unknown[]).map(String) : [];
    const accepted = selected.length ? selected : [...HCAPTCHA_DATASET_TYPES];
    const node = getStoredBrowserNode();
    const remaining = () => Math.max(1, deadline - runtimeNow().unixMs);

    const handoffCaptureId = getStateString(STATE_HCAPTCHA_CAPTURE_ID).trim();
    if (targetSite === HCAPTCHA_DATASET_TARGET_LINUXDO && !handoffCaptureId) {
      throw new Error('LinuxDo 目标缺少已交接的网络捕获会话');
    }
    const captureId = handoffCaptureId || (() => {
      const capture = browserNetworkCaptureStart({ rules: HCAPTCHA_CAPTURE_RULES, maxResources: 4096, maxTotalBytes: 256 << 20 }, node) as { captureId?: string };
      const started = text(capture?.captureId);
      if (!started) throw new Error('networkCapture.start 未返回 captureId');
      return started;
    })();

    try {
      if (handoffCaptureId) {
        appendLog('info', `接管 LinuxDo 已唤醒的 hCAPTCHA 题目与网络捕获: ${handoffCaptureId}。`);
      } else {
        // demo-A 路径：启动捕获后直接打开官方演示页并点击复选框。
        browserOpenURL(HCAPTCHA_DATASET_DEMO_A_URL, node);
        clickFrameWhenReady(node, '#checkbox', Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
      }

      let written = 0;
      let previousPrompt = '';
      const usedPayloads = new Set<string>();
      while (written < loops && runtimeNow().unixMs < deadline) {
        const challenge = waitForFrame(node, (frames) => {
          const current = promptFrame(frames);
          if (!current) return undefined;
          const prompt = promptFromFrame(current);
          return prompt ? { ...current, text: prompt } : undefined;
        }, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()), '等待 challenge iframe 的题目加载超时');
        const targetId = text(challenge.targetId);
        if (!targetId) throw new Error('challenge frame 缺少 targetId');
        const prompt = promptFromFrame(challenge);

        const query = browserFramesQuery({
          targetId,
          rootSelector: '.challenge-view',
          selectors: ['.prompt-text', '.task-image', 'canvas'],
          mediaSelectors: ['.task-image'],
          includeResources: true,
        }, node) as FrameQueryResult;
        if (!query?.found) throw new Error('browser.frames.query 未找到 challenge-view');
        let domPrompt = text(query.selectorTexts?.['.prompt-text']) || text(query.text) || prompt;

        // find an unconsumed /getcaptcha/ payload belonging to this challenge frame (plain JSON or hsw-encrypted msgpack)
        const candidate = waitForPayloadCandidate(node, captureId, targetId, usedPayloads, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()), domPrompt);
        const payload = candidate.payload;
        // the decoded payload object is the raw captcha payload stored as captcha.json
        const payloadBytes = jsonBytes(payload);

        const requestType = text(payload.request_type);
        if (!HCAPTCHA_DATASET_TYPES.includes(requestType as (typeof HCAPTCHA_DATASET_TYPES)[number])) throw new Error('unsupported hcaptcha request_type: ' + requestType);
        if (!accepted.includes(requestType)) {
          appendLog('info', 'hcaptcha 题型不在采集范围，跳过: ' + requestType);
          if (written >= loops) break;
          previousPrompt = domPrompt;
          refreshForNewPrompt(node, previousPrompt, targetId, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
          continue;
        }
        const payloadPrompt = normalizeHcaptchaPrompt(payload);
        const promptMatches = (candidate: string): boolean => {
          const a = normalizePromptText(payloadPrompt);
          const b = normalizePromptText(candidate);
          return a === b || b.includes(a);
        };
        if (!promptMatches(domPrompt)) {
          // the frame text can lag behind the payload during a refresh; wait for it to settle on the payload prompt
          domPrompt = waitUntil(5000, 250, () => {
            const q = browserFramesQuery({
              targetId,
              rootSelector: '.challenge-view',
              selectors: ['.prompt-text'],
              mediaSelectors: [],
              includeResources: false,
            }, node) as FrameQueryResult;
            const t = text(q?.selectorTexts?.['.prompt-text']) || text(q?.text);
            return t && promptMatches(t) ? t : undefined;
          }, { errorMessage: 'payload prompt 与 challenge iframe 不一致: ' + payloadPrompt + ' vs ' + domPrompt });
        }
        appendLog('info', 'hcaptcha payload: ' + requestType + ' | ' + payloadPrompt.slice(0, 80) + ' | tasks=' + (payload.tasklist?.length ?? 0) + ' | uris=' + payloadUriRefs(payload).length + ' | example=' + (payload.requester_question_example == null ? 'null' : 'set'));

        // collect media referenced by the payload: from capture, or fetch inside the frame to trigger a capture
        const mediaByUri = new Map<string, MediaEntry>();
        const baseUri = text(query.baseUri) || text(query.url);
        const pendingMedia = new Map<string, string>();
        for (const ref of payloadUriRefs(payload)) {
          const resolved = resolveRefUri(baseUri, ref.uri);
          const key = urlKey(resolved);
          if (!mediaByUri.has(key) && !pendingMedia.has(key)) pendingMedia.set(key, resolved);
        }
        // the challenge's media responses arrive over the next few seconds; wait for the whole batch together
        const mediaDeadline = runtimeNow().unixMs + Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining());
        let lastMediaProgressAt = runtimeNow().unixMs;
        while (pendingMedia.size > 0 && runtimeNow().unixMs < mediaDeadline) {
          const listed = captureListAll(node, captureId);
          let progressed = false;
          for (const [key, resolved] of [...pendingMedia]) {
            void resolved;
            const hit = listed.find((r) => {
              const ru = urlKey(r.url);
              return (ru === key || ru.startsWith(key + '.') || ru.startsWith(key + '?')) && r.completed && r.status >= 200 && r.status < 300;
            });
            if (!hit) continue;
            mediaByUri.set(key, { bytes: readCaptureBytes(node, captureId, hit.resourceId), mimeType: hit.mimeType || '' });
            pendingMedia.delete(key);
            progressed = true;
          }
          if (progressed) {
            lastMediaProgressAt = runtimeNow().unixMs;
          } else if (mediaByUri.size > 0 && runtimeNow().unixMs - lastMediaProgressAt >= 2500) {
            // Round 1 media already arrived and the page is not preloading round 2; actively fetch remaining URIs.
            break;
          }
          if (pendingMedia.size > 0) runtimeSleep(HCAPTCHA_CAPTURE_POLL_MS);
        }
        for (const [key, resolved] of [...pendingMedia]) {
          // may already be loaded in the page (e.g. CSS background example image); read its original bytes
          const loaded = tryLoadedResource(node, resolved);
          if (loaded) {
            mediaByUri.set(key, loaded);
            pendingMedia.delete(key);
          }
        }
        if (pendingMedia.size > 0) {
          appendLog('info', '主动补抓页面未预加载媒体: ' + [...pendingMedia.values()].map((u) => u.slice(-70)).join(' | '));
        }
        for (const [key, resolved] of [...pendingMedia]) {
          // imgs*.hcaptcha.com serves Access-Control-Allow-Origin: *, which rejects credentials: "include".
          try {
            browserFramesFetch({ targetId, url: resolved, credentials: 'omit' }, node);
            const captured = waitForCaptureResourceByUrl(node, captureId, resolved, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
            mediaByUri.set(key, { bytes: readCaptureBytes(node, captureId, captured.resourceId), mimeType: captured.mimeType || '' });
            pendingMedia.delete(key);
          } catch (err) {
            appendLog('warn', '资源未取到，跳过 ' + resolved.slice(-80) + ': ' + (err instanceof Error ? err.message : String(err)));
          }
        }

        // wait for example image rendering & sprite positionImage() offset to settle before reading DOM and taking screenshot
        const resolvedExampleUrls = normalizeRequesterExamples(payload.requester_question_example)
          .map((uri) => resolveRefUri(baseUri, uri));
        const exampleObservations = waitForExampleObservations(
          node,
          targetId,
          resolvedExampleUrls,
          mediaByUri,
          Math.min(HCAPTCHA_EXAMPLE_SETTLE_WAIT_MS, remaining()),
        );

        // screenshot the challenge view via the frame primitive (not a full-page screenshot)
        const shot = browserFramesScreenshot({ targetId, selector: '.challenge-view' }, node) as FrameShotResult;
        if (!shot?.data) throw new Error('browser.frames.screenshot 未返回题图');
        const questionPng = base64ToBytes(shot.data);

        const captureMetadata = {
          challenge_url: text(challenge.url),
          frame_target_id: targetId,
          captured_at: runtimeNow().unixMs,
          task_keys: (payload.tasklist ?? []).map((t) => t.task_key ?? '').filter(Boolean),
          datapoint_uris: (payload.tasklist ?? []).map((t) => t.datapoint_uri ?? '').filter(Boolean),
          ...(exampleObservations.length > 0 ? { example_dom: exampleObservations } : {}),
          ...(pendingMedia.size > 0 ? { unresolved_media: [...pendingMedia.values()] } : {}),
        };
        const built = buildSampleFiles(payload, payloadBytes, questionPng, mediaByUri, captureMetadata, baseUri, exampleObservations);
        const firstExample = built.meta.example as Record<string, unknown> | null;
        if (firstExample && firstExample.kind === 'vertical_sprite' && firstExample.sprite_frame_index === undefined) {
          appendLog('warn', '检测到竖排雪碧图示例但未从 DOM 读到 sprite_frame_index: ' + built.sampleId);
        }
        const rootDir = saveDir.replace(/[\\/]+$/, '');
        const prefix = rootDir + '/' + built.sampleRelDir;
        for (const file of built.files) save(prefix + '/' + file.relPath, file.bytes);
        const spriteSuffix = firstExample && firstExample.kind === 'vertical_sprite'
          ? ` | sprite=${String(firstExample.sprite_frame_index ?? '?')}/${String(firstExample.frame_count ?? '?')}`
          : '';
        appendLog('info', 'hcaptcha 数据集样本已保存: ' + built.sampleId + ' ' + built.requestType + ' ' + built.prompt.slice(0, 120) + spriteSuffix);
        written += 1;
        if (written >= loops) break;
        previousPrompt = payloadPrompt || domPrompt;
        refreshForNewPrompt(node, previousPrompt, targetId, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
      }
      if (written < loops) return failedOutcome(new Error('已保存 ' + written + ' 条样本，未达到目标 ' + loops + ' 条'));
      return { status: 'complete', resultCode: 'success', resultMessage: '已写入 ' + written + ' 个 hcaptcha 数据集样本。' };
    } finally {
      try {
        browserNetworkCaptureRelease(captureId, node);
      } finally {
        if (handoffCaptureId && getStateString(STATE_HCAPTCHA_CAPTURE_ID).trim() === handoffCaptureId) {
          setStateString(STATE_HCAPTCHA_CAPTURE_ID, '');
        }
      }
    }
  } catch (err) {
    return failedOutcome(err);
  }
}
