import { AmError } from '@am/sdk';
import {
  AccountRecord,
  accountRefOf,
  browserGetState,
  browserOpenURL,
  mailGetMessage,
  mailListMessages,
  runtimeNow,
} from '@am/compat';
import {
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  RUNTIME_STATE_VERIFICATION_REQUESTED_AT,
  RUNTIME_STATE_VERIFICATION_URL,
} from './contract.ts';
import {
  ORACLE_PAGE_TIMEOUT_MS,
  TaskLike,
  checkEmailVerificationError,
  isSignupOrigin,
  loadRuntimeAccount,
  queryElementSnapshot,
  requireBrowserNode,
  stateGet,
  stateSet,
  waitForCondition,
} from './runtime.ts';

export interface OracleMailMessage {
  id?: string;
  accountId?: string;
  mailbox?: string;
  from?: string;
  to?: string;
  subject?: string;
  body?: string;
  bodyHtml?: string;
  html?: string;
  text?: string;
  timestamp?: number;
  date?: number;
}

const VERIFICATION_URL_PATTERN = /https:\/\/signup\.cloud\.oracle\.com[^\s<>"']*/g;

function extractEmailsFromAddressList(raw: string): string[] {
  const input = String(raw ?? '').trim();
  if (!input) {
    return [];
  }
  const results: string[] = [];
  for (const part of input.split(',')) {
    const piece = part.trim();
    if (!piece) {
      continue;
    }
    const angle = piece.match(/<([^<>]+)>/);
    const candidate = (angle ? angle[1] : piece).trim();
    if (!candidate.includes('@') || /\s/.test(candidate)) {
      return [];
    }
    results.push(candidate);
  }
  return results;
}

export function oracleMailMatches(
  message: OracleMailMessage,
  account: Pick<AccountRecord, 'id' | 'email'>,
  requestedAtMs: number,
): boolean {
  const ts = typeof message.timestamp === 'number' ? message.timestamp : typeof message.date === 'number' ? message.date : 0;
  const truncatedRequestedAt = Math.floor(requestedAtMs / 1000) * 1000;
  if (
    requestedAtMs <= 0 ||
    ts <= 0 ||
    ts < truncatedRequestedAt ||
    String(message.accountId ?? '') !== String(account.id ?? '') ||
    !String(message.from ?? '').toLowerCase().includes('oracle')
  ) {
    return false;
  }
  const recipients = extractEmailsFromAddressList(message.to ?? '');
  if (recipients.length === 0) {
    return false;
  }
  const expected = String(account.email ?? '').trim().toLowerCase();
  return recipients.some((addr) => addr.toLowerCase() === expected);
}

export function validVerificationUrl(raw: string): boolean {
  if (!isSignupOrigin(raw)) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.pathname !== '' && parsed.pathname !== '/') {
      return false;
    }
    const tokens = parsed.searchParams.getAll('verify_email');
    return tokens.length === 1 && tokens[0].trim() !== '';
  } catch {
    return false;
  }
}

export function verificationLink(message: OracleMailMessage): string {
  const bodyHtml = String(message.bodyHtml ?? message.html ?? '');
  if (bodyHtml !== '') {
    const parsed = am.html.parse({ html: bodyHtml });
    const links = Array.isArray(parsed?.links) ? parsed.links : [];
    for (const link of links) {
      const href = String(link?.href ?? '');
      if (validVerificationUrl(href)) {
        return href;
      }
    }
  }
  const bodyText = String(message.body ?? message.text ?? '');
  const matches = bodyText.match(VERIFICATION_URL_PATTERN) ?? [];
  for (const candidate of matches) {
    if (validVerificationUrl(candidate)) {
      return candidate;
    }
  }
  return '';
}

export function executeReadVerification(task: TaskLike) {
  const binding = loadRuntimeAccount();
  if (!binding?.account) {
    throw new AmError('MISSING_ACCOUNT', 'Oracle 注册邮箱尚未初始化');
  }
  const rawReq = stateGet(RUNTIME_STATE_VERIFICATION_REQUESTED_AT);
  const requestedAt = Number.parseInt(rawReq, 10);
  if (!Number.isFinite(requestedAt) || requestedAt <= 0) {
    throw new AmError('MISSING_REQUEST_TIMESTAMP', '缺少本轮 Oracle 邮件发送时间');
  }

  const acc = (task.config?.account as Record<string, unknown> | undefined) ?? {};
  const rawSeconds = acc.emailCodeTimeoutSeconds;
  const seconds =
    typeof rawSeconds === 'number' && Number.isFinite(rawSeconds)
      ? Math.trunc(rawSeconds)
      : Number.parseInt(String(rawSeconds ?? DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS), 10) ||
        DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  if (seconds <= 0) {
    throw new AmError('INVALID_TIMEOUT', 'Oracle 收件超时设置必须大于零');
  }

  const ref = accountRefOf(binding.account);
  let lastError: unknown;
  const ok = waitForCondition(seconds * 1000, () => {
    try {
      const listed = mailListMessages({
        accountRef: ref,
        mailbox: 'INBOX',
        includeJunk: true,
        search: 'oracle',
        limit: 20,
        includeBody: false,
      }) as OracleMailMessage[];
      const sorted = [...listed].sort((a, b) => Number(b.timestamp ?? 0) - Number(a.timestamp ?? 0));
      for (const msg of sorted) {
        if (!oracleMailMatches(msg, binding.account, requestedAt)) {
          continue;
        }
        const fullResp = mailGetMessage({
          accountRef: ref,
          messageId: String(msg.id ?? ''),
          mailbox: msg.mailbox ?? 'INBOX',
          includeBody: true,
        });
        if (!fullResp.found || !fullResp.message) {
          continue;
        }
        const fullMsg = fullResp.message as OracleMailMessage;
        if (!oracleMailMatches(fullMsg, binding.account, requestedAt)) {
          continue;
        }
        const link = verificationLink(fullMsg);
        if (link !== '') {
          stateSet(RUNTIME_STATE_VERIFICATION_URL, link);
          return true;
        }
      }
      return false;
    } catch (err) {
      lastError = err;
      throw err;
    }
  });

  if (!ok) {
    const detail = lastError ? `: ${String(lastError)}` : ` (deadline ${runtimeNow().unixMs})`;
    throw new AmError('READ_VERIFICATION_FAILED', `读取本轮 Oracle 验证邮件失败${detail}`);
  }
  am.log.info('已读取本轮 Oracle 邮箱验证链接');
}

export function executeOpenVerification(): void {
  const node = requireBrowserNode();
  const link = stateGet(RUNTIME_STATE_VERIFICATION_URL);
  if (!validVerificationUrl(link)) {
    throw new AmError('INVALID_VERIFICATION_URL', 'Oracle 邮箱验证链接缺失或无效');
  }
  browserOpenURL(link, node);

  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const page = browserGetState(node);
    checkEmailVerificationError(String(page.text ?? ''));
    const form = queryElementSnapshot(
      {
        selectors: ['input[name="password"]', 'input[name="matchPassword"]', '#accountNameInput'],
        visibleOnly: true,
        max: 3,
      },
      node,
    );
    return isSignupOrigin(form.url) && form.elements.length === 3;
  });

  if (!ok) {
    throw new AmError('OPEN_VERIFICATION_TIMEOUT', '打开 Oracle 邮箱验证后的账号表单失败');
  }
  am.log.info('Oracle 邮箱验证完成，已进入账号表单；尚未提交注册');
}
