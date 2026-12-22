import { AmError } from '@am/sdk';
import {
  AccountRecord,
  accountRefOf,
  mailGetMessage,
  mailListMessages,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import { DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS } from './contract.ts';

export interface XMailMessage {
  id?: string;
  mailbox?: string;
  from?: string;
  subject?: string;
  preview?: string;
  body?: string;
  bodyHtml?: string;
  html?: string;
  text?: string;
  timestamp?: number;
  date?: number;
}

const X_EMAIL_CODE_PATTERNS = [
  /confirmation code[^0-9]{0,20}([0-9]{6,8})/i,
  /verification code[^0-9]{0,20}([0-9]{6,8})/i,
  /\b([0-9]{6,8})\b/i,
];

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function unescapeHtmlEntities(input: string): string {
  return String(input ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    return NAMED_HTML_ENTITIES[lower] ?? full;
  });
}

function extractAddress(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim();
  const atIndex = candidate.indexOf('@');
  if (atIndex <= 0 || atIndex >= candidate.length - 1 || /\s/.test(candidate)) {
    return '';
  }
  return candidate.toLowerCase();
}

export function isXMailSender(rawFrom: string): boolean {
  const addr = extractAddress(rawFrom);
  if (!addr) {
    return false;
  }
  return addr.endsWith('@x.com') || addr.endsWith('@twitter.com');
}

export function mailMessageTimestampMs(msg: XMailMessage): number {
  const ts = typeof msg.timestamp === 'number' ? msg.timestamp : typeof msg.date === 'number' ? msg.date : 0;
  return Number.isFinite(ts) ? ts : 0;
}

export function isXMailFresh(message: XMailMessage, requestedAtMs: number): boolean {
  const ts = mailMessageTimestampMs(message);
  if (ts <= 0) {
    return false;
  }
  if (requestedAtMs <= 0) {
    return true;
  }
  return ts >= requestedAtMs - 30_000;
}

export function extractXEmailCodeFromText(text: string): string {
  const stripped = String(text ?? '').replace(/<[^>]+>/g, ' ');
  const normalized = unescapeHtmlEntities(stripped).replace(/\s+/g, ' ').trim();
  for (const pattern of X_EMAIL_CODE_PATTERNS) {
    const match = normalized.match(pattern);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

export function extractXEmailCode(message: XMailMessage): string {
  if (!isXMailSender(message.from ?? '')) {
    return '';
  }
  const combined = [
    message.subject ?? '',
    message.preview ?? '',
    message.body ?? message.text ?? '',
    message.bodyHtml ?? message.html ?? '',
  ].join('\n');
  return extractXEmailCodeFromText(combined);
}

export function listXMailMessages(accountRef: { pool: string; id: string }): XMailMessage[] {
  const seen = new Set<string>();
  const result: XMailMessage[] = [];
  const appendUnique = (items: XMailMessage[]) => {
    for (const msg of items) {
      const id = String(msg.id ?? '');
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      result.push(msg);
    }
  };

  for (const search of ['X', 'Twitter', 'confirmation']) {
    const msgs = mailListMessages({
      accountRef,
      mailbox: 'INBOX',
      includeJunk: true,
      limit: 20,
      search,
      includeBody: false,
    }) as XMailMessage[];
    appendUnique(msgs);
  }

  const latest = mailListMessages({
    accountRef,
    mailbox: 'INBOX',
    includeJunk: true,
    limit: 20,
    includeBody: false,
  }) as XMailMessage[];
  appendUnique(latest);
  return result;
}

export function waitForXEmailCode(
  account: AccountRecord,
  requestedAtMs: number,
  timeoutSeconds: number,
): string {
  const effectiveTimeout = timeoutSeconds > 0 ? timeoutSeconds : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  const deadlineMs = runtimeNow().unixMs + effectiveTimeout * 1000;
  const ref = accountRefOf(account);
  let attempt = 0;
  let lastErrMsg = '';

  while (true) {
    attempt += 1;
    let messages: XMailMessage[] | undefined;
    try {
      messages = listXMailMessages(ref);
    } catch (err) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
      if (runtimeNow().unixMs >= deadlineMs) {
        throw new AmError(
          'EMAIL_CODE_TIMEOUT',
          lastErrMsg ? `等待 X 邮箱验证码超时: ${lastErrMsg}` : '等待 X 邮箱验证码超时',
        );
      }
      if (attempt === 1 || attempt % 5 === 0) {
        am.log.warn(`读取 X 邮箱失败，继续重试(${attempt}/${effectiveTimeout}): ${lastErrMsg}`, {
          kind: 'x_email_code',
          slot: 'x_email_code',
        });
      }
      runtimeSleep(1000);
      continue;
    }

    const sorted = [...messages].sort((a, b) => mailMessageTimestampMs(b) - mailMessageTimestampMs(a));
    for (const msg of sorted) {
      if (!isXMailFresh(msg, requestedAtMs)) {
        continue;
      }
      const previewCode = extractXEmailCode(msg);
      if (previewCode) {
        return previewCode;
      }
      if (runtimeNow().unixMs >= deadlineMs) {
        throw new AmError('EMAIL_CODE_TIMEOUT', '等待 X 邮箱验证码超时');
      }
      const fullResp = mailGetMessage({
        accountRef: ref,
        messageId: String(msg.id ?? ''),
        mailbox: msg.mailbox ?? 'INBOX',
        includeBody: true,
      });
      if (fullResp.found && fullResp.message) {
        const fullCode = extractXEmailCode(fullResp.message as XMailMessage);
        if (fullCode) {
          return fullCode;
        }
      }
    }

    if (attempt === 1 || attempt % 5 === 0) {
      am.log.info(`等待 X 邮箱验证码(${attempt}/${effectiveTimeout})。`, {
        kind: 'x_email_code',
        slot: 'x_email_code',
      });
    }
    if (runtimeNow().unixMs >= deadlineMs) {
      throw new AmError('EMAIL_CODE_TIMEOUT', '等待 X 邮箱验证码超时');
    }
    runtimeSleep(1000);
  }
}
