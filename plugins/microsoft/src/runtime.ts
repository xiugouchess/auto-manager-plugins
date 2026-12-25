import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserFill,
  browserFillCode,
  browserGetState,
  browserOpenURLNoWait,
  browserSelectOption,
  buildProxyRequest,
  controlNodesReleaseBrowser,
  mailGetMessage,
  mailListMessages,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeNow,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
  setAccountPluginData,
  type AccountRecord,
  type ControlNode,
} from '@am/compat';
import { DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS, TASK_TYPE_MICROSOFT } from './contract.ts';

export const STATE_BROWSER_NODE = 'microsoft.runtime.browser_node';
export const STATE_PROXY_BINDING = 'microsoft.runtime.proxy_binding';
export const STATE_ACCOUNT_RECORD = 'microsoft.runtime.account_record';

export const STATE_ALIAS_LOCAL_PART = 'microsoft.outlook_alias.local_part';
export const STATE_ALIAS_EMAIL = 'microsoft.outlook_alias.email';
export const STATE_ALIAS_GENERATED_AT = 'microsoft.outlook_alias.generated_at';
export const STATE_ALIAS_CREATED_COUNT = 'microsoft.outlook_alias.created_count';
export const STATE_ALIAS_LOGGED_PAGE = 'microsoft.outlook_alias.logged_page';

export const STATE_REAUTH_CODE = 'microsoft.outlook_reauthorize.code';
export const STATE_REAUTH_SESSION_RESET = 'microsoft.outlook_reauthorize.session_reset';
export const STATE_REAUTH_DELETED_ACCOUNT = 'microsoft.outlook_reauthorize.deleted_account';

export const OUTLOOK_ALIAS_CODE_LOOKBACK_MS = 10 * 60 * 1000;

export const PAGE = {
  UNKNOWN: 'unknown',
  SIGN_IN_EMAIL: 'signin_email',
  SIGN_IN_PASSWORD: 'signin_password',
  SET_RECOVERY_EMAIL: 'set_recovery_email',
  PROOF_TILES: 'proof_tiles',
  VERIFY_EMAIL: 'verify_email',
  LOGIN_CODE: 'login_code',
  PROOF_CHOICE: 'proof_choice',
  SECURITY_CODE: 'security_code',
  KEEP_SIGNED_IN: 'keep_signed_in',
  PASSKEY: 'passkey',
  ADD_ALIAS: 'add_alias',
  PRIVACY_NOTICE: 'privacy_notice',
  MANAGE_ALIASES: 'manage_aliases',
  TEMPORARY_ERROR: 'temporary_error',
} as const;

export type OutlookPage = (typeof PAGE)[keyof typeof PAGE];

export interface OutlookPageProbe {
  url: string;
  title: string;
  readyState: string;
  text: string;
  lowerText: string;
  navigationHistory: string[];
}

export interface TransitionResult<T> {
  matched: boolean;
  observation: T;
  elapsedMs: number;
}

export interface ProxyBinding {
  enabled?: boolean;
  key?: string;
  identity?: string;
  source?: string;
  label?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  ipAddress?: string;
  country?: string;
  [key: string]: unknown;
}

export interface VerificationCodeCandidate {
  code: string;
  messageId: string;
  subject: string;
  timestamp: number;
}

const TRANSITION_TIMEOUT_MS = 25_000;
const TRANSITION_POLL_MS = 250;
const ACTION_SETTLE_DELAY_MS = 500;
const ACTION_RETRY_INTERVAL_MS = 5_000;
const MAIL_CODE_PATTERN = /(?:^|[^\d])(\d{6})(?:[^\d]|$)/i;

const ACTION_OK_PATTERN = /^\s*OK\s*$/i;
const ACTION_DECLINE_PATTERN = /\b(skip|not now|no thanks|cancel|no)\b/i;
const ACTION_SEND_CODE_PATTERN = /^\s*send a code to\b/i;
const ACTION_SKIP_PROOF_PATTERN = /skip for now/i;

export const CODE_REJECTED_PATTERN =
  /(code (?:is )?(?:incorrect|invalid|expired)|incorrect code|invalid code|expired code|that code didn[’']?t work|check the code and try again)/i;
export const EMAIL_REJECTED_PATTERN =
  /(doesn[’']?t match the alternate email associated with your account|the correct email starts with)/i;

export function getStateJSON<T>(key: string): T | null {
  const res = runtimeStateGet(key);
  if (!res.exists || !res.value) {
    return null;
  }
  try {
    return JSON.parse(res.value) as T;
  } catch {
    return null;
  }
}

export function setStateJSON(key: string, value: unknown): void {
  runtimeStateSet(key, JSON.stringify(value));
}

export function getStateString(key: string): string {
  const res = runtimeStateGet(key);
  return res.exists ? res.value : '';
}

export function setStateString(key: string, value: string): void {
  runtimeStateSet(key, value);
}

export function getStoredAccount(): AccountRecord {
  const acc = getStateJSON<AccountRecord>(STATE_ACCOUNT_RECORD);
  if (!acc || !acc.id) {
    throw new Error('Outlook 母账号未初始化');
  }
  return acc;
}

export function setStoredAccount(account: AccountRecord): void {
  setStateJSON(STATE_ACCOUNT_RECORD, account);
}

export function getStoredBrowserNode(): ControlNode {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  if (!node || !node.id) {
    throw new Error('browser control node is not initialized');
  }
  return node;
}

export function setStoredBrowserNode(node: ControlNode | null): void {
  if (!node) {
    runtimeStateSet(STATE_BROWSER_NODE, '');
    return;
  }
  setStateJSON(STATE_BROWSER_NODE, node);
}

export function getStoredProxyBinding(): ProxyBinding | null {
  return getStateJSON<ProxyBinding>(STATE_PROXY_BINDING);
}

export function setStoredProxyBinding(binding: ProxyBinding | null): void {
  if (!binding) {
    runtimeStateSet(STATE_PROXY_BINDING, '');
    return;
  }
  setStateJSON(STATE_PROXY_BINDING, binding);
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export interface ParsedTask {
  id?: string;
  executionId?: string;
  parentTaskId?: string;
  runIndex?: number;
  nodes?: Array<Record<string, unknown>>;
  config?: {
    runtime?: Record<string, unknown>;
    module?: Record<string, unknown>;
    account?: Record<string, unknown>;
    proxy?: Record<string, unknown>;
    webSession?: { persistenceMode?: string };
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

export function asTaskObj(req: NodeRequest): ParsedTask {
  return (req.task && typeof req.task === 'object' ? req.task : {}) as ParsedTask;
}

export function appendProgressLog(slot: string, level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLogEvent({
    level,
    message,
    slot,
  });
}

export function taskExecutionID(req: NodeRequest): string {
  const exec = typeof req.executionId === 'string' ? req.executionId.trim() : '';
  if (!exec) throw new Error('missing required task identity: executionId');
  return exec;
}

export function parentTaskID(req: NodeRequest): string {
  const p = typeof req.parentTaskId === 'string' ? req.parentTaskId.trim() : '';
  if (!p) throw new Error('missing required task identity: parentTaskId');
  return p;
}

export function taskWorkerID(req: NodeRequest): string {
  const w = typeof req.workerId === 'string' ? req.workerId.trim() : '';
  if (!w) throw new Error('missing required task identity: workerId');
  return w;
}

export function taskLeaseID(req: NodeRequest): string {
  // Browser and proxy leases are isolated by task execution.
  return taskExecutionID(req);
}

export function failedOutcome(err: unknown): NodeOutcome {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return {
    status: 'failed',
    signal: 'failed',
    resultCode: 'failure',
    resultMessage: msg,
  };
}

export function previousTaskFailure(req: NodeRequest, currentNodeId: string): NodeOutcome | null {
  const nodes = asTaskObj(req).nodes ?? [];
  let currentOrder = 0;
  for (const n of nodes) {
    if (String(n.id ?? '') === currentNodeId) {
      currentOrder = Number(n.order ?? 0);
      break;
    }
  }
  for (const n of nodes) {
    const order = Number(n.order ?? 0);
    if (currentOrder > 0 && order >= currentOrder) {
      continue;
    }
    const status = String(n.status ?? '');
    const resultCode = String(n.resultCode ?? '');
    if (status === 'failed' || resultCode === 'failure') {
      return {
        status: 'complete',
        resultCode: 'failure',
        resultMessage: String(n.resultMessage ?? ''),
      };
    }
  }
  return null;
}

export function isAccountMailUnavailableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return msg.includes('account_mail_unavailable') || msg.includes('mail unavailable');
}

export function isRetryableBrowserError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('element not found') ||
    msg.includes('timeout') ||
    msg.includes('not ready') ||
    msg.includes('detached') ||
    msg.includes('not clickable') ||
    msg.includes('target closed') ||
    msg.includes('execution context was destroyed')
  );
}

export function outlookURLPath(rawURL: string): string {
  try {
    const parsed = new URL(rawURL.trim());
    return parsed.pathname.trim().toLowerCase();
  } catch {
    return rawURL.trim().toLowerCase();
  }
}

export function probeCurrentPage(node = getStoredBrowserNode()): OutlookPageProbe {
  const state = browserGetState(node);
  const url = String(state.url ?? '').trim();
  const title = String(state.title ?? '').trim();
  const readyState = String(state.readyState ?? '').trim();
  const text = String(state.text ?? '').trim();
  const navigationHistory = Array.isArray(state.navigationHistory)
    ? state.navigationHistory.map((item) => String(item))
    : [];
  return {
    url,
    title,
    readyState,
    text,
    lowerText: `${url}\n${title}\n${text}`.toLowerCase(),
    navigationHistory,
  };
}

export function outlookSignInPageForProbe(probe: OutlookPageProbe): OutlookPage {
  const lower = probe.lowerText || `${probe.url}\n${probe.title}\n${probe.text}`.toLowerCase();
  const path = outlookURLPath(probe.url);
  if (path.includes('/error.aspx') || lower.includes('site is temporarily unavailable')) {
    return PAGE.TEMPORARY_ERROR;
  }
  if (
    path.includes('/addassocid') ||
    lower.includes('add a username') ||
    lower.includes('create a new email address and add it as a username')
  ) {
    return PAGE.ADD_ALIAS;
  }
  if (path.includes('/names/manage') || lower.includes('account username')) {
    return PAGE.MANAGE_ALIASES;
  }
  if (lower.includes('quick note about your microsoft account')) {
    return PAGE.PRIVACY_NOTICE;
  }
  if (lower.includes('stay signed in')) {
    return PAGE.KEEP_SIGNED_IN;
  }
  if (lower.includes('enter your password')) {
    return PAGE.SIGN_IN_PASSWORD;
  }
  if (lower.includes('email or phone number') && lower.includes('sign in')) {
    return PAGE.SIGN_IN_EMAIL;
  }
  if (lower.includes("let's protect your account") && lower.includes('alternate email address')) {
    return PAGE.SET_RECOVERY_EMAIL;
  }
  if (lower.includes('almost there') && lower.includes('one more step')) {
    return PAGE.PROOF_TILES;
  }
  if (lower.includes('verify your email') && lower.includes('to verify this is your email')) {
    return PAGE.VERIFY_EMAIL;
  }
  if (lower.includes('enter your code')) {
    return PAGE.LOGIN_CODE;
  }
  if (
    lower.includes('enter the code we sent') ||
    (lower.includes('enter code') && lower.includes('where should we send your code'))
  ) {
    return PAGE.SECURITY_CODE;
  }
  if (lower.includes('where should we send your code')) {
    return PAGE.PROOF_CHOICE;
  }
  if (lower.includes('passkey') || lower.includes('windows hello')) {
    return PAGE.PASSKEY;
  }
  return PAGE.UNKNOWN;
}

export function outlookPageLabel(page: OutlookPage): string {
  switch (page) {
    case PAGE.SIGN_IN_EMAIL:
      return '输入邮箱页';
    case PAGE.SIGN_IN_PASSWORD:
      return '输入密码页';
    case PAGE.SET_RECOVERY_EMAIL:
      return '绑定恢复邮箱页';
    case PAGE.PROOF_TILES:
      return '验证方式选择页';
    case PAGE.VERIFY_EMAIL:
      return '验证恢复邮箱页';
    case PAGE.LOGIN_CODE:
      return '登录验证码页';
    case PAGE.PROOF_CHOICE:
      return '安全验证选择页';
    case PAGE.SECURITY_CODE:
      return '安全验证码页';
    case PAGE.KEEP_SIGNED_IN:
      return '保持登录页';
    case PAGE.PASSKEY:
      return '密钥快捷登录页';
    case PAGE.ADD_ALIAS:
      return '添加别名页';
    case PAGE.PRIVACY_NOTICE:
      return '隐私通知页';
    case PAGE.MANAGE_ALIASES:
      return '别名管理页';
    case PAGE.TEMPORARY_ERROR:
      return '添加别名临时错误页';
    default:
      return String(page);
  }
}

export function logDetectedPage(page: OutlookPage): void {
  const last = getStateString(STATE_ALIAS_LOGGED_PAGE);
  if (last === page) {
    return;
  }
  setStateString(STATE_ALIAS_LOGGED_PAGE, page);
  appendLog('info', `识别 Microsoft 页面:${outlookPageLabel(page)}。`);
}

export function transitionTimeoutError(probe: OutlookPageProbe): Error {
  return new Error(`等待 Microsoft 页面跳转超时: ${probe.url} 标题:${probe.title}`);
}

export function runTransition(
  action: (() => void) | null,
  decide: (probe: OutlookPageProbe) => 'reached' | 'pending',
  timeoutMs = TRANSITION_TIMEOUT_MS,
): TransitionResult<OutlookPageProbe> {
  const startMs = runtimeNow().unixMs;
  if (action) {
    action();
  }
  let lastProbe = probeCurrentPage();
  if (decide(lastProbe) === 'reached') {
    return { matched: true, observation: lastProbe, elapsedMs: runtimeNow().unixMs - startMs };
  }
  const deadline = startMs + timeoutMs;
  while (runtimeNow().unixMs < deadline) {
    runtimeSleep(TRANSITION_POLL_MS);
    lastProbe = probeCurrentPage();
    if (decide(lastProbe) === 'reached') {
      return { matched: true, observation: lastProbe, elapsedMs: runtimeNow().unixMs - startMs };
    }
  }
  return { matched: false, observation: lastProbe, elapsedMs: runtimeNow().unixMs - startMs };
}

export function runActionTransition(
  action: () => void,
  settled: (probe: OutlookPageProbe) => boolean,
  shouldRetry: (probe: OutlookPageProbe) => boolean,
): TransitionResult<OutlookPageProbe> {
  const startMs = runtimeNow().unixMs;
  const deadline = startMs + TRANSITION_TIMEOUT_MS;
  let lastAttemptMs = 0;

  while (true) {
    const now = runtimeNow().unixMs;
    const probe = probeCurrentPage();
    if (settled(probe)) {
      return { matched: true, observation: probe, elapsedMs: now - startMs };
    }
    if (now >= deadline) {
      return { matched: false, observation: probe, elapsedMs: now - startMs };
    }
    if (lastAttemptMs === 0 || (now - lastAttemptMs >= ACTION_RETRY_INTERVAL_MS && shouldRetry(probe))) {
      try {
        action();
        lastAttemptMs = runtimeNow().unixMs;
      } catch (err) {
        if (!isRetryableBrowserError(err)) {
          throw err;
        }
        lastAttemptMs = runtimeNow().unixMs;
      }
      runtimeSleep(ACTION_SETTLE_DELAY_MS);
      const afterProbe = probeCurrentPage();
      if (settled(afterProbe)) {
        return {
          matched: true,
          observation: afterProbe,
          elapsedMs: runtimeNow().unixMs - startMs,
        };
      }
      continue;
    }
    runtimeSleep(TRANSITION_POLL_MS);
  }
}

export function runPageAction(
  page: OutlookPage,
  action: () => void,
  requireTransition: boolean,
): TransitionResult<OutlookPageProbe> {
  const transition = runActionTransition(
    action,
    (probe) => outlookSignInPageForProbe(probe) !== page,
    (probe) => outlookSignInPageForProbe(probe) === page,
  );
  if (requireTransition && !transition.matched) {
    throw transitionTimeoutError(transition.observation);
  }
  return transition;
}

export function clickUntilPageLeaves(
  page: OutlookPage,
  selector: string,
  label: string,
): TransitionResult<OutlookPageProbe> {
  return runPageAction(page, () => outlookClick(selector, label), true);
}

export function outlookOpenURL(rawURL: string, actionLabel: string): void {
  const node = getStoredBrowserNode();
  try {
    browserOpenURLNoWait(rawURL, node);
  } catch (err) {
    throw new Error(
      `${actionLabel.trim()}失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function outlookFill(selector: string, value: string, label: string): void {
  const node = getStoredBrowserNode();
  const trimmedLabel = label.trim();
  if (!value.trim()) {
    throw new Error(`${trimmedLabel}内容为空`);
  }
  try {
    browserFill(selector, value, node);
  } catch (err) {
    throw new Error(
      `${trimmedLabel}填写失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const shortLabel = trimmedLabel.replace(/输入框$/, '');
  if (trimmedLabel.includes('邮箱') || trimmedLabel.includes('别名')) {
    appendLog('info', `输入${shortLabel}:${value}。`);
  } else {
    appendLog('info', `输入${shortLabel}。`);
  }
}

export function outlookClick(selector: string, label: string): void {
  const node = getStoredBrowserNode();
  const trimmedLabel = label.trim();
  try {
    browserClick({ selector, method: 'dom' }, node);
  } catch (err) {
    throw new Error(
      `${trimmedLabel}点击失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  appendLog('info', `点击${trimmedLabel}。`);
}

export function outlookClickText(selector: string, pattern: RegExp, label: string): void {
  const node = getStoredBrowserNode();
  const trimmedLabel = label.trim();
  try {
    browserClick({ selector, pattern: pattern.source, method: 'dom' }, node);
  } catch (err) {
    throw new Error(
      `${trimmedLabel}点击失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  appendLog('info', `点击${trimmedLabel}。`);
}

export function outlookSelectEmailProofOption(recoveryEmail: string): void {
  const node = getStoredBrowserNode();
  try {
    browserSelectOption(
      {
        selector: '#iProofOptions',
        value: 'Email',
        label: 'An alternate email address',
        method: 'native',
      },
      node,
    );
  } catch (err) {
    throw new Error(
      `选择恢复邮箱方式失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  outlookFill('#EmailAddress', recoveryEmail, '恢复邮箱输入框');
  clickUntilPageLeaves(PAGE.SET_RECOVERY_EMAIL, '#iNext', '恢复邮箱下一步按钮');
}

export function outlookSubmitSignInEmail(email: string): void {
  outlookFill('#usernameEntry', email, '登录邮箱输入框');
  outlookClick('button[data-testid="primaryButton"]', '登录邮箱下一步按钮');
}

export function outlookSubmitSignInPassword(password: string): void {
  outlookFill('#passwordEntry', password, '登录密码输入框');
  outlookClick('button[data-testid="primaryButton"]', '登录密码下一步按钮');
}

export function outlookKeepSignedIn(): void {
  outlookClick('button[data-testid="primaryButton"]', '保持登录按钮');
}

export function outlookSkipProof(): void {
  outlookClickText('a', ACTION_SKIP_PROOF_PATTERN, '验证安全信息跳过链接');
}

export function outlookChooseProof(): void {
  outlookClick('#iProof0', '恢复邮箱验证方式');
  clickUntilPageLeaves(PAGE.PROOF_CHOICE, '#iNext', '恢复邮箱验证码下一步按钮');
}

export function outlookDeclinePasskey(): void {
  outlookClickText(
    'button,input[type=button],input[type=submit],a',
    ACTION_DECLINE_PATTERN,
    '密钥快捷登录拒绝按钮',
  );
}

export function outlookAcceptPrivacyNotice(): void {
  outlookClickText('button', ACTION_OK_PATTERN, '隐私通知 OK 按钮');
}

export function outlookSelectEmailProofTile(): void {
  outlookClickText('span[role="button"]', ACTION_SEND_CODE_PATTERN, '发送验证码入口');
}

export function outlookSubmitCodeWithTransition(
  page: OutlookPage,
  action: () => void,
): boolean {
  let rejected = false;
  runActionTransition(
    action,
    (probe) => {
      if (outlookSignInPageForProbe(probe) !== page) {
        return true;
      }
      if (outlookProbeRejectsCode(probe)) {
        rejected = true;
        return true;
      }
      return false;
    },
    (probe) => outlookSignInPageForProbe(probe) === page && !outlookProbeRejectsCode(probe),
  );
  return !rejected;
}

export function outlookProbeRejectsCode(probe: OutlookPageProbe): boolean {
  const lower = probe.lowerText || `${probe.url}\n${probe.title}\n${probe.text}`.toLowerCase();
  return CODE_REJECTED_PATTERN.test(lower);
}

export function outlookProbeRejectsVerificationEmail(probe: OutlookPageProbe): boolean {
  const lower = probe.lowerText || `${probe.url}\n${probe.title}\n${probe.text}`.toLowerCase();
  return EMAIL_REJECTED_PATTERN.test(lower);
}

export function outlookSubmitSecurityCode(code: string): boolean {
  return outlookSubmitCodeWithTransition(PAGE.SECURITY_CODE, () => {
    outlookFill('#iOttText', code, '验证码输入框');
    outlookClick('#iNext', '验证码下一步按钮');
  });
}

export function outlookSubmitLoginCode(code: string): boolean {
  const node = getStoredBrowserNode();
  return outlookSubmitCodeWithTransition(PAGE.LOGIN_CODE, () => {
    try {
      browserFillCode(code, node);
    } catch (err) {
      throw new Error(
        `登录验证码填写失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    appendLog('info', '输入登录验证码。');
  });
}

export function normalizeMailTimestampMs(timestamp: unknown): number {
  const num = Number(timestamp ?? 0);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  if (num < 1e12) {
    return Math.trunc(num * 1000);
  }
  return Math.trunc(num);
}

export function mailCodeFreshCutoffMs(requestedAtMs: number): number {
  const normalized = normalizeMailTimestampMs(requestedAtMs);
  if (normalized <= 0) {
    return 0;
  }
  return Math.floor(normalized / 1000) * 1000;
}

export function extractMailVerificationCode(msg: {
  subject?: string;
  preview?: string;
  text?: string;
  body?: string;
}): string {
  const source = [msg.subject ?? '', msg.preview ?? '', msg.body ?? '', msg.text ?? ''].join('\n');
  const match = MAIL_CODE_PATTERN.exec(source);
  return match ? match[1] : '';
}

export function selectFreshVerificationCode(
  messages: Array<{
    id?: string;
    mailbox?: string;
    subject?: string;
    preview?: string;
    text?: string;
    body?: string;
    timestamp?: number;
    date?: number;
  }>,
  requestedAtMs: number,
  accountEmail: string,
  usedKeys: Set<string>,
): VerificationCodeCandidate | null {
  const cutoff = mailCodeFreshCutoffMs(requestedAtMs);
  const candidates: Array<{ result: VerificationCodeCandidate; index: number }> = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    const ts = normalizeMailTimestampMs(m.timestamp ?? m.date);
    if (cutoff > 0 && ts > 0 && ts < cutoff) {
      continue;
    }
    const code = extractMailVerificationCode(m);
    if (!code) {
      continue;
    }
    candidates.push({
      result: {
        code,
        messageId: String(m.id ?? '').trim(),
        subject: String(m.subject ?? ''),
        timestamp: ts,
      },
      index: i,
    });
  }
  candidates.sort((a, b) => {
    const lt = a.result.timestamp;
    const rt = b.result.timestamp;
    if (lt > 0 || rt > 0) {
      if (lt === rt) return a.index - b.index;
      if (lt === 0) return 1;
      if (rt === 0) return -1;
      return rt - lt;
    }
    return a.index - b.index;
  });

  const emailKey = accountEmail.trim().toLowerCase();
  for (const c of candidates) {
    const reserveKey = `${emailKey}:${c.result.messageId}:${c.result.code}`;
    if (!usedKeys.has(reserveKey)) {
      usedKeys.add(reserveKey);
      return c.result;
    }
  }
  return null;
}

export function waitForEmailCode(
  req: NodeRequest,
  account: { pool: string; id: string; email: string },
  requestedAtMs: number,
  lookbackMs: number,
  usedKeys: Set<string>,
): string {
  const accountCfg = (asTaskObj(req).config?.account ?? {}) as Record<string, unknown>;
  const rawTimeout = Number(accountCfg.emailCodeTimeoutSeconds ?? 0);
  const timeoutSeconds =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.trunc(rawTimeout)
      : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  const deadline = runtimeNow().unixMs + timeoutSeconds * 1000;
  const cutoffAtMs =
    lookbackMs > 0 ? (requestedAtMs || runtimeNow().unixMs) - lookbackMs : requestedAtMs || runtimeNow().unixMs;

  appendProgressLog('email_code', 'info', `获取 Microsoft 邮箱验证码:${account.email}。`);
  let attempt = 0;
  let lastSeen: Array<Record<string, unknown>> = [];

  while (true) {
    attempt += 1;
    const messages = mailListMessages({
      accountRef: { pool: account.pool, id: account.id },
      limit: 20,
      includeBody: false,
    }) as Array<Record<string, unknown>>;
    lastSeen = messages;

    const normalized = messages.map((m) => ({
      id: String(m.id ?? ''),
      mailbox: String(m.mailbox ?? ''),
      subject: String(m.subject ?? ''),
      preview: String(m.preview ?? ''),
      text: String(m.text ?? ''),
      body: String(m.body ?? ''),
      timestamp: normalizeMailTimestampMs(m.timestamp ?? m.date),
    }));

    const quick = selectFreshVerificationCode(normalized, cutoffAtMs, account.email, usedKeys);
    if (quick) {
      appendProgressLog(
        'email_code',
        'info',
        `获取 Microsoft 邮箱验证码成功(${account.email}，长度:${quick.code.length})。`,
      );
      return quick.code;
    }

    const freshList = normalized
      .filter((m) => {
        const cutoff = mailCodeFreshCutoffMs(cutoffAtMs);
        return !(cutoff > 0 && m.timestamp > 0 && m.timestamp < cutoff) && m.id !== '';
      })
      .sort((a, b) => b.timestamp - a.timestamp);

    for (const msg of freshList) {
      const fetched = mailGetMessage({
        accountRef: { pool: account.pool, id: account.id },
        messageId: msg.id,
        ...(msg.mailbox ? { mailbox: msg.mailbox } : {}),
        includeBody: true,
      });
      if (!fetched?.found || !fetched.message) {
        continue;
      }
      const full = fetched.message as unknown as Record<string, unknown>;
      const merged = {
        id: String(full.id ?? msg.id),
        mailbox: String(full.mailbox ?? msg.mailbox),
        subject: String(full.subject ?? msg.subject),
        preview: String(full.preview ?? msg.preview),
        text: String(full.text ?? msg.text),
        body: String(full.body ?? msg.body),
        timestamp: normalizeMailTimestampMs(full.timestamp ?? full.date ?? msg.timestamp),
      };
      const found = selectFreshVerificationCode([merged], cutoffAtMs, account.email, usedKeys);
      if (found) {
        appendProgressLog(
          'email_code',
          'info',
          `获取 Microsoft 邮箱验证码成功(${account.email}，长度:${found.code.length})。`,
        );
        return found.code;
      }
    }

    if (runtimeNow().unixMs >= deadline) {
      const summary = formatMailboxSummary(account.email, cutoffAtMs, lastSeen);
      throw new Error(`未获取到 Microsoft 邮箱验证码，${summary}`);
    }
    if (attempt === 1 || attempt % 5 === 0) {
      appendProgressLog(
        'email_code',
        'info',
        `等待 Microsoft 邮箱验证码(${attempt}/${timeoutSeconds})。`,
      );
    }
    runtimeSleep(1000);
  }
}

export function waitAndSubmitEmailCode(
  req: NodeRequest,
  account: { pool: string; id: string; email: string },
  requestedAtMs: number,
  lookbackMs: number,
  submit: (code: string) => boolean,
): void {
  const usedKeys = new Set<string>();
  let currentLookback = lookbackMs;
  while (true) {
    const code = waitForEmailCode(req, account, requestedAtMs, currentLookback, usedKeys);
    const accepted = submit(code);
    if (accepted) {
      return;
    }
    appendLog('info', 'Microsoft 验证码未通过，继续等待新的验证码。');
    currentLookback = 0;
  }
}

function formatMailboxSummary(
  email: string,
  cutoffAtMs: number,
  messages: Array<Record<string, unknown>>,
): string {
  const iso = cutoffAtMs > 0 ? new Date(cutoffAtMs).toISOString() : '';
  let summary = `邮箱:${email} 收到${messages.length}封 取码时间下限:${iso}`;
  const limit = Math.min(messages.length, 3);
  for (let i = 0; i < limit; i += 1) {
    const msg = messages[i];
    const stamp = normalizeMailTimestampMs(msg.timestamp ?? msg.date);
    const received = stamp > 0 ? new Date(stamp).toISOString() : '未知时间';
    summary += ` | 第${i + 1}封:${String(msg.subject ?? '').trim()}(${received})`;
  }
  return summary;
}

export function resolveTaskProxy(req: NodeRequest): ProxyBinding {
  const proxyCfg = (asTaskObj(req).config?.proxy ?? {}) as Record<string, unknown>;
  const source = String(proxyCfg.source ?? '').trim().toLowerCase();
  if (!source || source === 'none') {
    return { enabled: false };
  }
  const workerId = taskWorkerID(req);
  const pTaskId = parentTaskID(req) || workerId;
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: pTaskId,
    workerId,
    runId: taskExecutionID(req),
    allocationScope: pTaskId,
    proxyConfig: proxyCfg,
  });
  return proxyResolveBrowser(request) as ProxyBinding;
}

export function proxyAddressLabel(binding: ProxyBinding | null): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  const ip = typeof binding.ipAddress === 'string' ? binding.ipAddress.trim() : '';
  if (ip) {
    return ip;
  }
  const host = typeof binding.host === 'string' ? binding.host.trim() : '';
  const port = typeof binding.port === 'number' ? binding.port : Number(binding.port ?? 0);
  if (host && port > 0) {
    return `${host}:${port}`;
  }
  return host;
}

export function proxyURLFromBinding(binding: ProxyBinding | null): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  const host = typeof binding.host === 'string' ? binding.host.trim() : '';
  const port = typeof binding.port === 'number' ? binding.port : Number(binding.port ?? 0);
  if (host && port > 0) {
    const scheme = (typeof binding.scheme === 'string' && binding.scheme.trim()) || 'http';
    const user = typeof binding.username === 'string' ? binding.username : '';
    const pass = typeof binding.password === 'string' ? binding.password : '';
    const auth = user ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
    return `${scheme}://${auth}${host}:${port}`;
  }
  const key = typeof binding.key === 'string' ? binding.key.trim() : '';
  return key;
}

export function recordProxyUsageOnAccount(
  account: AccountRecord,
  proxyBinding: ProxyBinding | null,
  successful: boolean,
): void {
  if (!successful || !proxyBinding?.enabled) {
    return;
  }
  const address = proxyAddressLabel(proxyBinding);
  if (!address) {
    return;
  }
  const values: Record<string, string> = {
    lastLoginIp: address,
  };
  if (proxyBinding.identity) {
    values.lastProxyIdentity = String(proxyBinding.identity);
  }
  if (proxyBinding.source) {
    values.lastProxySource = String(proxyBinding.source);
  }
  const existingFirst = account.pluginData?.[TASK_TYPE_MICROSOFT]?.firstLoginIp?.trim() ?? '';
  if (!existingFirst) {
    values.firstLoginIp = address;
  }
  setAccountPluginData({ pool: account.pool, id: account.id }, TASK_TYPE_MICROSOFT, values);
  appendLog('info', `出口 IP 已记录:${address}。`);
}

export function finalizeTaskProxy(req: NodeRequest, successful: boolean): void {
  const binding = getStoredProxyBinding();
  if (!binding || !binding.enabled) {
    return;
  }
  const workerId = taskWorkerID(req);
  const pTaskId = parentTaskID(req);
  proxyReportResult({
    taskId: workerId,
    parentTaskId: pTaskId,
    workerId,
    key: binding.key ?? '',
    success: successful,
  });
  proxyReleaseLease(workerId);
  appendLog('info', '代理租约已释放。');
  if (taskExecutionID(req) === pTaskId) {
    proxyReleaseTask(workerId);
    appendLog('info', '代理使用已结束。');
  }
  setStoredProxyBinding(null);
}

export function releaseStoredBrowserNode(): void {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  if (!node || !node.id) {
    return;
  }
  controlNodesReleaseBrowser(node);
  setStoredBrowserNode(null);
  appendLog('info', '控制节点已释放。');
}

export function emailDomain(email: string): string {
  const clean = email.trim().toLowerCase();
  const at = clean.lastIndexOf('@');
  if (at <= 0 || at === clean.length - 1) {
    return '';
  }
  return clean.slice(at + 1);
}

export function deriveRecoveryEmail(parentEmail: string, domain: string): string {
  const cleanEmail = parentEmail.trim().toLowerCase();
  const cleanDomain = domain.trim().toLowerCase();
  const at = cleanEmail.lastIndexOf('@');
  if (at <= 0) {
    throw new Error(`Outlook 母账号邮箱无效: ${parentEmail}`);
  }
  if (!cleanDomain) {
    throw new Error('恢复邮箱域名无效');
  }
  return `${cleanEmail.slice(0, at)}@${cleanDomain}`;
}
