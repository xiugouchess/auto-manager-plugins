import { mailListMessages, runtimeNow, runtimeSleep } from '@am/compat';
import { appendProgressLog, numField, strField } from './runtime.ts';

const GROK_SUBJECT_CODE_PATTERN = /^Grok confirmation code: ([A-Z0-9]{3}-[A-Z0-9]{3})$/;

export class GrokEmailCodeTimeoutError extends Error {
  constructor() {
    super('等待 xAI 邮箱验证码超时');
  }
}

function extractEmailAddress(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const lt = trimmed.lastIndexOf('<');
  const gt = trimmed.lastIndexOf('>');
  if (lt >= 0 && gt > lt) {
    return trimmed.slice(lt + 1, gt).trim();
  }
  return trimmed;
}

export function grokMailSender(address: string): boolean {
  const norm = String(address ?? '').trim().toLowerCase();
  if (norm === 'noreply@x.ai') {
    return true;
  }
  const atIdx = norm.indexOf('@');
  if (atIdx <= 0) return false;
  const local = norm.slice(0, atIdx);
  const domain = norm.slice(atIdx + 1);
  return (
    domain === 'icloud.com' &&
    local.startsWith('noreply_at_x_ai_') &&
    local.length > 'noreply_at_x_ai_'.length
  );
}

export function grokMailMatches(message: Record<string, unknown>, requestedAtMs: number): boolean {
  const fromAddr = extractEmailAddress(strField(message, 'from', 'From'));
  if (!fromAddr || !grokMailSender(fromAddr)) {
    return false;
  }
  const ts = numField(message, 'timestamp', 'Timestamp', 'date');
  if (ts <= 0) {
    return false;
  }
  if (requestedAtMs > 0 && ts < requestedAtMs) {
    return false;
  }
  const subject = strField(message, 'subject', 'Subject').trim();
  return GROK_SUBJECT_CODE_PATTERN.test(subject);
}

export function extractGrokCode(message: Record<string, unknown>): string {
  const subject = strField(message, 'subject', 'Subject').trim();
  const match = GROK_SUBJECT_CODE_PATTERN.exec(subject);
  if (!match || !match[1]) {
    return '';
  }
  return match[1].replace(/-/g, '');
}

export function waitForGrokEmailCode(
  accountRef: { pool: string; id: string },
  requestedAtMs: number,
  timeoutSeconds: number,
): string {
  if (!timeoutSeconds || timeoutSeconds <= 0) {
    throw new Error('Grok 邮箱验证码超时时间必须大于 0');
  }
  const deadlineMs = runtimeNow().unixMs + timeoutSeconds * 1000;
  let attempt = 0;

  for (;;) {
    attempt++;
    let messages: Array<Record<string, unknown>>;
    try {
      messages = mailListMessages({
        accountRef,
        limit: 20,
        includeBody: false,
      }) as Array<Record<string, unknown>>;
    } catch (err) {
      if (runtimeNow().unixMs >= deadlineMs) {
        throw new GrokEmailCodeTimeoutError();
      }
      throw err;
    }

    const sorted = [...messages].sort(
      (a, b) => numField(b, 'timestamp', 'Timestamp', 'date') - numField(a, 'timestamp', 'Timestamp', 'date'),
    );
    for (const msg of sorted) {
      if (!grokMailMatches(msg, requestedAtMs)) {
        continue;
      }
      const code = extractGrokCode(msg);
      if (code) {
        return code;
      }
    }

    if (attempt === 1 || attempt % 5 === 0) {
      appendProgressLog('grok_email_code', 'info', `等待 xAI 邮箱验证码(${attempt}/${timeoutSeconds})。`);
    }

    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new GrokEmailCodeTimeoutError();
    }
    runtimeSleep(Math.min(1000, remaining));
  }
}
