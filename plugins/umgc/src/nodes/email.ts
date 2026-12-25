import { mailGetMessage, mailListMessages, runtimeNow, runtimeSleep } from '@am/compat';
import { normalizeEmailCodeTimeoutSeconds } from './timeout_helper.ts';
import { logProgress } from '../runtime.ts';

export interface UMGCMailMessage {
  id: string;
  mailbox?: string;
  from?: string;
  to?: string;
  subject?: string;
  preview?: string;
  body?: string;
  bodyHtml?: string;
  text?: string;
  html?: string;
  timestamp?: number;
  date?: number;
}

export interface UMGCStudentCredentials {
  email: string;
  password: string;
  studentId: string;
}

const UMGC_VERIFICATION_SUBJECT_KEYWORDS = ['verify', 'admissions'];
const UMGC_VERIFICATION_SENDER_DOMAIN = 'umgc.edu';
const UMGC_VERIFICATION_CODE_PATTERN = /(?:^|[^\d])(\d{6})(?:[^\d]|$)/;

const UMGC_WELCOME_SUBJECT_KEYWORDS = ['welcome', 'umgc'];
const UMGC_WELCOME_EMAIL_PATTERN =
  /Email:\s*([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})/i;
const UMGC_WELCOME_PASSWORD_PATTERN = /Temporary\s+Password:\s*(\S+)/i;
const UMGC_WELCOME_STUDENT_ID_PATTERN = /EmplID\)?\s*:\s*(\d+)/i;

const HTML_ENTITY_NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHTMLEntities(text: string): string {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, ent: string) => {
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const cp = Number.parseInt(ent.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (ent.startsWith('#')) {
      const cp = Number.parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    const mapped = HTML_ENTITY_NAMED[ent.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

export function umgcHTMLToText(text: string): string {
  const withoutTags = String(text ?? '').replace(/<[^>]+>/g, ' ');
  return decodeHTMLEntities(withoutTags)
    .trim()
    .split(/\s+/)
    .filter((p) => p !== '')
    .join(' ');
}

function parseEmailAddressPart(rawFrom: string): string {
  const trimmed = String(rawFrom ?? '').trim();
  const angleMatch = /<([^<>@\s]+@[^<>@\s]+)>/.exec(trimmed);
  if (angleMatch) {
    return angleMatch[1].trim();
  }
  return trimmed;
}

export function umgcSenderMatches(rawFrom: string): boolean {
  const address = parseEmailAddressPart(rawFrom).toLowerCase();
  const atIdx = address.indexOf('@');
  if (atIdx <= 0) return false;
  const localPart = address.slice(0, atIdx);
  const domain = address.slice(atIdx + 1);
  if (!localPart || !domain) return false;
  if (
    domain === UMGC_VERIFICATION_SENDER_DOMAIN ||
    domain.endsWith(`.${UMGC_VERIFICATION_SENDER_DOMAIN}`)
  ) {
    return true;
  }
  const isSalesforceBounce =
    domain === 'bnc.salesforce.com' || domain.endsWith('.bnc.salesforce.com');
  return isSalesforceBounce && /(?:^|[^a-z0-9._-])[^=]+=umgc\.edu(?:__|$)/i.test(localPart);
}

export function umgcSubjectMatches(subject: string): boolean {
  const normalized = String(subject ?? '').trim().toLowerCase();
  if (normalized === '') return false;
  return UMGC_VERIFICATION_SUBJECT_KEYWORDS.every((kw) => normalized.includes(kw));
}

export function messageTimestampMs(message: UMGCMailMessage): number {
  const ts = Number(message.timestamp ?? message.date ?? 0);
  return Number.isFinite(ts) ? ts : 0;
}

export function umgcMailMatches(message: UMGCMailMessage, requestedAtUnixMs: number): boolean {
  if (!umgcSenderMatches(String(message.from ?? ''))) return false;
  if (!umgcSubjectMatches(String(message.subject ?? ''))) return false;
  const ts = messageTimestampMs(message);
  if (ts <= 0) return false;
  return ts >= requestedAtUnixMs - 30_000;
}

export function extractUMGCVerificationCodeFromText(text: string): string {
  const plain = umgcHTMLToText(text);
  const match = UMGC_VERIFICATION_CODE_PATTERN.exec(plain);
  return match && match[1] ? match[1].trim() : '';
}

export function extractUMGCVerificationCode(message: UMGCMailMessage): string {
  const combined = [
    message.subject ?? '',
    message.preview ?? '',
    message.body ?? message.text ?? '',
    message.bodyHtml ?? message.html ?? '',
  ].join('\n');
  return extractUMGCVerificationCodeFromText(combined);
}

export function listUMGCMailMessages(accountRef: { pool: string; id: string }): UMGCMailMessage[] {
  return (
    (mailListMessages({
      accountRef,
      mailbox: 'INBOX',
      includeJunk: true,
      limit: 20,
      includeBody: false,
    }) as unknown as UMGCMailMessage[]) ?? []
  );
}

export function getUMGCMailMessage(
  accountRef: { pool: string; id: string },
  messageId: string,
  mailbox?: string,
): { message: UMGCMailMessage; found: boolean } {
  const res = mailGetMessage({
    accountRef,
    messageId,
    ...(mailbox ? { mailbox } : {}),
    includeBody: true,
  }) as unknown as { message?: UMGCMailMessage; found?: boolean } | null;
  return {
    message: res?.message ?? ({} as UMGCMailMessage),
    found: Boolean(res?.found),
  };
}

export function waitForUMGCEmailCode(
  accountRef: { pool: string; id: string },
  requestedAtUnixMs: number,
  timeoutSecondsInput?: number,
): string {
  if (!Number.isFinite(requestedAtUnixMs) || requestedAtUnixMs <= 0) {
    throw new Error('UMGC 验证码请求时间不存在');
  }
  const timeoutSeconds = normalizeEmailCodeTimeoutSeconds(timeoutSecondsInput);
  const deadline = runtimeNow().unixMs + timeoutSeconds * 1000;
  for (let attempt = 1; ; attempt++) {
    const messages = listUMGCMailMessages(accountRef)
      .slice()
      .sort((a, b) => messageTimestampMs(b) - messageTimestampMs(a));
    for (const msg of messages) {
      if (!umgcMailMatches(msg, requestedAtUnixMs)) continue;
      const quick = extractUMGCVerificationCode(msg);
      if (quick !== '') return quick;
      const fullRes = getUMGCMailMessage(accountRef, msg.id, msg.mailbox);
      if (fullRes.found) {
        const fullCode = extractUMGCVerificationCode(fullRes.message);
        if (fullCode !== '') return fullCode;
      }
    }
    if (attempt === 1 || attempt % 5 === 0) {
      logProgress('umgc_email_code', `等待 UMGC 邮箱验证码(${attempt}/${timeoutSeconds}秒)。`);
    }
    const remaining = deadline - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new Error('等待 UMGC 邮箱验证码超时');
    }
    runtimeSleep(Math.min(1000, remaining));
  }
}

export function umgcWelcomeSubjectMatches(subject: string): boolean {
  const normalized = String(subject ?? '').trim().toLowerCase();
  if (normalized === '') return false;
  return UMGC_WELCOME_SUBJECT_KEYWORDS.every((kw) => normalized.includes(kw));
}

export function umgcWelcomeMailMatches(message: UMGCMailMessage): boolean {
  if (!umgcSenderMatches(String(message.from ?? ''))) return false;
  return umgcWelcomeSubjectMatches(String(message.subject ?? ''));
}

export function extractUMGCStudentCredentials(message: UMGCMailMessage): UMGCStudentCredentials {
  const text = [
    message.body ?? message.text ?? '',
    umgcHTMLToText(String(message.bodyHtml ?? message.html ?? '')),
    message.preview ?? '',
  ].join('\n');
  const emailMatch = UMGC_WELCOME_EMAIL_PATTERN.exec(text);
  const passwordMatch = UMGC_WELCOME_PASSWORD_PATTERN.exec(text);
  const idMatch = UMGC_WELCOME_STUDENT_ID_PATTERN.exec(text);
  return {
    email: emailMatch?.[1]?.trim() ?? '',
    password: passwordMatch?.[1]?.trim() ?? '',
    studentId: idMatch?.[1]?.trim() ?? '',
  };
}

export function isStudentCredentialsComplete(creds: UMGCStudentCredentials): boolean {
  return creds.email !== '' && creds.password !== '';
}
