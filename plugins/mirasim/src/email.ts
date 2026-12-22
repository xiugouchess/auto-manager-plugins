import { mailGetMessage, mailListMessages, runtimeNow, runtimeSleep } from '@am/compat';
import { DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS } from './config.ts';
import { appendProgressLog, numField, strField } from './runtime.ts';

const MIRASIM_CODE_PATTERNS: RegExp[] = [
  /(?:verification\s*code|验证码)[^0-9]{0,40}([0-9]{4,8})/i,
  /\b([0-9]{6})\b/,
  /\b([0-9]{4,8})\b/,
];

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

function unescapeHTML(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);|&#(\d+);|&#x([0-9a-fA-F]+);/g, (full, named, dec, hex) => {
    if (named) return HTML_ENTITY_MAP[full] ?? full;
    if (dec) return String.fromCodePoint(Number.parseInt(dec, 10));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    return full;
  });
}

export function extractEmailCodeFromText(text: string): string {
  const cleaned = unescapeHTML(String(text ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  for (const pattern of MIRASIM_CODE_PATTERNS) {
    const match = pattern.exec(cleaned);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

export function extractEmailCode(message: Record<string, unknown>): string {
  const text = [
    strField(message, 'subject', 'Subject'),
    strField(message, 'preview', 'Preview'),
    strField(message, 'body', 'Body', 'text'),
    strField(message, 'bodyHtml', 'BodyHTML', 'html'),
  ].join('\n');
  return extractEmailCodeFromText(text);
}

export function mailIsFresh(message: Record<string, unknown>, requestedAtUnixMs: number): boolean {
  const ts = numField(message, 'timestamp', 'Timestamp', 'date');
  if (requestedAtUnixMs <= 0 || ts <= 0) {
    return true;
  }
  return ts >= requestedAtUnixMs - 30_000;
}

export function waitForEmailCode(
  accountRef: { pool: string; id: string },
  requestedAtUnixMs: number,
  timeoutSecondsInput: number,
): string {
  const timeoutSeconds =
    timeoutSecondsInput > 0 ? timeoutSecondsInput : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  const deadlineMs = runtimeNow().unixMs + timeoutSeconds * 1000;
  let attempt = 0;

  for (;;) {
    attempt++;
    let messages: Array<Record<string, unknown>>;
    try {
      messages = mailListMessages({
        accountRef,
        mailbox: 'INBOX',
        includeJunk: true,
        limit: 20,
        includeBody: false,
      }) as Array<Record<string, unknown>>;
    } catch (err) {
      if (runtimeNow().unixMs >= deadlineMs) {
        throw new Error('等待 Mirasim 邮箱验证码超时');
      }
      throw err;
    }

    const sorted = [...messages].sort(
      (a, b) => numField(b, 'timestamp', 'Timestamp', 'date') - numField(a, 'timestamp', 'Timestamp', 'date'),
    );
    for (const message of sorted) {
      if (!mailIsFresh(message, requestedAtUnixMs)) {
        continue;
      }
      const previewCode = extractEmailCode(message);
      if (previewCode) {
        return previewCode;
      }
      let fullResp: Record<string, unknown>;
      try {
        fullResp = mailGetMessage({
          accountRef,
          messageId: strField(message, 'id', 'ID'),
          mailbox: strField(message, 'mailbox', 'Mailbox') || 'INBOX',
          includeBody: true,
        }) as unknown as Record<string, unknown>;
      } catch (err) {
        if (runtimeNow().unixMs >= deadlineMs) {
          throw new Error('等待 Mirasim 邮箱验证码超时');
        }
        throw err;
      }
      const found = Boolean(fullResp?.found ?? true);
      const fullMsg = (fullResp?.message as Record<string, unknown> | undefined) ?? fullResp;
      if (found && fullMsg) {
        const code = extractEmailCode(fullMsg);
        if (code) {
          return code;
        }
      }
    }

    if (attempt === 1 || attempt % 5 === 0) {
      appendProgressLog('mirasim_email_code', 'info', `等待 Mirasim 邮箱验证码(${attempt}/${timeoutSeconds})。`);
    }

    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new Error('等待 Mirasim 邮箱验证码超时');
    }
    runtimeSleep(Math.min(1000, remaining));
  }
}
