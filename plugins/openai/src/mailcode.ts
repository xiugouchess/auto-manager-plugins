import type { MailMessage } from '@am/compat';

const MAIL_CODE_FRESHNESS_MS = 1000;
const MAIL_VERIFICATION_CODE_PATTERN = /(?:^|[^\d])(\d{6})(?:[^\d]|$)/i;

export interface VerificationCodeResult {
  code: string;
  messageId: string;
  subject: string;
  timestamp: number;
}

export interface VerificationCodeSelection {
  messages: MailMessage[];
  requestedAtMillis: number;
  accountEmail: string;
  tracker?: VerificationCodeTracker;
  match?: (msg: MailMessage) => boolean;
}

export class VerificationCodeTracker {
  private used = new Set<string>();

  reserve(accountEmail: string, result: VerificationCodeResult): boolean {
    const keys = verificationCodeKeys(accountEmail, result);
    if (keys.length === 0) {
      return false;
    }
    for (const key of keys) {
      if (this.used.has(key)) {
        return false;
      }
    }
    for (const key of keys) {
      this.used.add(key);
    }
    return true;
  }
}

export function verificationCodeKeys(accountEmail: string, result: VerificationCodeResult): string[] {
  const email = accountEmail.trim().toLowerCase();
  const code = result.code.trim();
  if (!email || !code) {
    return [];
  }
  const keys: string[] = [];
  const messageId = result.messageId.trim();
  if (messageId) {
    keys.push(`message:${email}:${messageId}`);
  }
  keys.push(`code:${email}:${code}`);
  return keys;
}

export function normalizeMailTimestampMillis(timestamp: number): number {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return 0;
  }
  if (timestamp < 1_000_000_000_000) {
    return Math.trunc(timestamp) * 1000;
  }
  return Math.trunc(timestamp);
}

export function mailCodeFreshCutoffMillis(requestedAtMillis: number): number {
  const normalized = normalizeMailTimestampMillis(requestedAtMillis);
  if (normalized <= 0) {
    return 0;
  }
  return normalized - (normalized % MAIL_CODE_FRESHNESS_MS);
}

function messageTimestamp(msg: MailMessage): number {
  const raw = (msg as { timestamp?: number; date?: number }).timestamp ?? msg.date ?? 0;
  return Number(raw || 0);
}

function messagePreview(msg: MailMessage): string {
  return String((msg as { preview?: string }).preview ?? '');
}

function messageBody(msg: MailMessage): string {
  return String((msg as { body?: string }).body ?? msg.text ?? msg.html ?? '');
}

export function extractMailVerificationCode(message: MailMessage): string {
  const source = [message.subject ?? '', messagePreview(message), messageBody(message)].join('\n');
  const match = MAIL_VERIFICATION_CODE_PATTERN.exec(source);
  return match?.[1] ?? '';
}

export function selectFreshVerificationCode(selection: VerificationCodeSelection): VerificationCodeResult | null {
  const cutoff = mailCodeFreshCutoffMillis(selection.requestedAtMillis);
  const candidates: Array<{ result: VerificationCodeResult; index: number }> = [];
  for (let index = 0; index < selection.messages.length; index += 1) {
    const message = selection.messages[index];
    const timestamp = normalizeMailTimestampMillis(messageTimestamp(message));
    if (cutoff > 0 && timestamp > 0 && timestamp < cutoff) {
      continue;
    }
    if (selection.match && !selection.match(message)) {
      continue;
    }
    const code = extractMailVerificationCode(message);
    if (!code) {
      continue;
    }
    candidates.push({
      result: {
        code,
        messageId: String(message.id ?? '').trim(),
        subject: String(message.subject ?? ''),
        timestamp,
      },
      index,
    });
  }

  candidates.sort((a, b) => {
    const left = a.result;
    const right = b.result;
    if (left.timestamp > 0 || right.timestamp > 0) {
      if (left.timestamp === right.timestamp) {
        return a.index - b.index;
      }
      if (left.timestamp === 0) return 1;
      if (right.timestamp === 0) return -1;
      return right.timestamp - left.timestamp;
    }
    return a.index - b.index;
  });

  for (const candidate of candidates) {
    if (!selection.tracker || selection.tracker.reserve(selection.accountEmail, candidate.result)) {
      return candidate.result;
    }
  }
  return null;
}

function freshVerificationMessages(selection: VerificationCodeSelection): MailMessage[] {
  const cutoff = mailCodeFreshCutoffMillis(selection.requestedAtMillis);
  const indexed: Array<{ msg: MailMessage; index: number; ts: number }> = [];
  for (let index = 0; index < selection.messages.length; index += 1) {
    const msg = selection.messages[index];
    const ts = normalizeMailTimestampMillis(messageTimestamp(msg));
    if (cutoff > 0 && ts > 0 && ts < cutoff) {
      continue;
    }
    if (selection.match && !selection.match(msg)) {
      continue;
    }
    indexed.push({ msg, index, ts });
  }
  indexed.sort((a, b) => {
    if (a.ts > 0 || b.ts > 0) {
      if (a.ts === b.ts) return a.index - b.index;
      if (a.ts === 0) return 1;
      if (b.ts === 0) return -1;
      return b.ts - a.ts;
    }
    return a.index - b.index;
  });
  return indexed.map((item) => item.msg);
}

function mergeFetchedMailMessage(header: MailMessage, full: MailMessage): MailMessage {
  const merged: MailMessage & Record<string, unknown> = { ...full };
  if (!String(merged.id ?? '').trim()) merged.id = header.id;
  if (!String(merged.from ?? '').trim()) merged.from = header.from;
  if (!String(merged.to ?? '').trim()) merged.to = header.to;
  if (!String(merged.subject ?? '').trim()) merged.subject = header.subject;
  if (!String(merged.preview ?? '').trim()) merged.preview = messagePreview(header);
  if (messageTimestamp(merged) <= 0) {
    merged.date = messageTimestamp(header);
    merged.timestamp = messageTimestamp(header);
  }
  if (!String(merged.mailbox ?? '').trim() && (header as { mailbox?: string }).mailbox) {
    merged.mailbox = (header as { mailbox?: string }).mailbox;
  }
  return merged;
}

export function selectFreshVerificationCodeWithBody(
  selection: VerificationCodeSelection,
  fetchBody?: (msg: MailMessage) => { message: MailMessage; found: boolean },
): VerificationCodeResult | null {
  const immediate = selectFreshVerificationCode(selection);
  if (immediate) {
    return immediate;
  }
  if (!fetchBody) {
    return null;
  }
  for (const msg of freshVerificationMessages(selection)) {
    if (!String(msg.id ?? '').trim()) {
      continue;
    }
    const { message: full, found } = fetchBody(msg);
    if (!found) {
      continue;
    }
    const merged = mergeFetchedMailMessage(msg, full);
    const selected = selectFreshVerificationCode({
      messages: [merged],
      requestedAtMillis: selection.requestedAtMillis,
      accountEmail: selection.accountEmail,
      tracker: selection.tracker,
      match: selection.match,
    });
    if (selected) {
      return selected;
    }
  }
  return null;
}
