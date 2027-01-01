import { mailGetMessage, mailListMessages, runtimeNow, runtimeSleep } from '@am/compat';
import { DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS } from './config.ts';
import { appendProgressLog, numField, strField } from './runtime.ts';

const MIRASIM_KEYWORD_CODE_PATTERN =
  /(?:verification\s*code|one-time\s*code|验证码)[^0-9]{0,40}([0-9]{4,8})/i;
const MIRASIM_REVERSE_KEYWORD_CODE_PATTERN =
  /\b([0-9]{4,8})\b[^0-9]{0,40}(?:is\s+your\b[^.!?\n]{0,40}\bcode\b|(?:为|是)您的[^。\n]{0,20}验证码)/i;
const MIRASIM_SIX_DIGIT_FALLBACK_PATTERN = /\b([0-9]{6})\b/;
const MIRASIM_SENDER_DOMAIN_PATTERN = /@(?:[a-z0-9-]+\.)?(?:mira\.pro|mirasim\.ai)\b/i;
const MIRASIM_BRAND_PATTERN = /mirasim|mira\.pro|\bmira\b/i;
const MIRASIM_RELEVANCE_KEYWORD_PATTERN =
  /verification\s*code|验证码|one-time\s*code|\bsign[\s-]?in\b|\blog[\s-]?in\b|\bcode\b/i;

const PERMANENT_MAIL_ERROR_CODES = [
  'ACCOUNT_MAIL_UNAVAILABLE',
  'CAPABILITY_DENIED',
  'CAPABILITY_UNAVAILABLE',
];

export function isPermanentMailError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const haystack = `${code} ${msg}`.toUpperCase();
  return PERMANENT_MAIL_ERROR_CODES.some((marker) => haystack.includes(marker));
}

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

export function extractEmailCodeFromText(text: string, allowFallback = true): string {
  const cleaned = unescapeHTML(String(text ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  const keywordMatch = MIRASIM_KEYWORD_CODE_PATTERN.exec(cleaned);
  if (keywordMatch && keywordMatch[1]) {
    return keywordMatch[1].trim();
  }
  const reverseKeywordMatch = MIRASIM_REVERSE_KEYWORD_CODE_PATTERN.exec(cleaned);
  if (reverseKeywordMatch && reverseKeywordMatch[1]) {
    return reverseKeywordMatch[1].trim();
  }
  if (allowFallback) {
    const fallbackMatch = MIRASIM_SIX_DIGIT_FALLBACK_PATTERN.exec(cleaned);
    if (fallbackMatch && fallbackMatch[1]) {
      return fallbackMatch[1].trim();
    }
  }
  return '';
}

export function extractEmailCode(message: Record<string, unknown>, allowFallback = true): string {
  const text = [
    strField(message, 'subject', 'Subject'),
    strField(message, 'preview', 'Preview'),
    strField(message, 'body', 'Body', 'text'),
    strField(message, 'bodyHtml', 'BodyHTML', 'html'),
  ].join('\n');
  return extractEmailCodeFromText(text, allowFallback);
}

export function mailIsFresh(message: Record<string, unknown>, requestedAtUnixMs: number): boolean {
  const ts = numField(message, 'timestamp', 'Timestamp', 'date');
  if (requestedAtUnixMs <= 0) {
    return true;
  }
  if (ts <= 0) {
    return false;
  }
  return ts >= requestedAtUnixMs - 30_000;
}

export function mirasimMailMatches(
  message: Record<string, unknown>,
  expectedAccountId: string,
  requestedAtUnixMs: number,
): boolean {
  if (!mailIsFresh(message, requestedAtUnixMs)) {
    return false;
  }
  const msgAccountId = strField(message, 'accountId', 'AccountID').trim();
  const expectedId = String(expectedAccountId ?? '').trim();
  if (expectedId && msgAccountId && msgAccountId !== expectedId) {
    return false;
  }
  const from = strField(message, 'from', 'From');
  if (from.toLowerCase().includes('mirasim') || MIRASIM_SENDER_DOMAIN_PATTERN.test(from)) {
    return true;
  }
  const content = [
    strField(message, 'subject', 'Subject'),
    strField(message, 'preview', 'Preview'),
    strField(message, 'body', 'Body', 'text'),
    strField(message, 'bodyHtml', 'BodyHTML', 'html'),
  ].join(' ');
  return MIRASIM_BRAND_PATTERN.test(content) && MIRASIM_RELEVANCE_KEYWORD_PATTERN.test(content);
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
  let lastErr: unknown;
  const timeoutError = () => {
    const detail = lastErr
      ? `（最后错误: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}）`
      : '';
    return new Error(`等待 Mirasim 邮箱验证码超时${detail}`);
  };

  for (;;) {
    attempt++;
    let messages: Array<Record<string, unknown>> = [];
    let listFailed = false;
    try {
      messages = mailListMessages({
        accountRef,
        mailbox: 'INBOX',
        includeJunk: true,
        limit: 20,
        includeBody: false,
      }) as Array<Record<string, unknown>>;
    } catch (err) {
      if (isPermanentMailError(err)) {
        throw err;
      }
      lastErr = err;
      listFailed = true;
    }

    if (!listFailed) {
      const sorted = [...messages].sort(
        (a, b) => numField(b, 'timestamp', 'Timestamp', 'date') - numField(a, 'timestamp', 'Timestamp', 'date'),
      );
      for (const message of sorted) {
        if (!mailIsFresh(message, requestedAtUnixMs)) {
          continue;
        }
        const previewMatches = mirasimMailMatches(message, accountRef.id, requestedAtUnixMs);
        const previewCode = extractEmailCode(message, previewMatches);
        if (previewMatches && previewCode) {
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
          if (isPermanentMailError(err)) {
            throw err;
          }
          lastErr = err;
          continue;
        }
        const found = Boolean(fullResp?.found ?? true);
        const fullMsg = (fullResp?.message as Record<string, unknown> | undefined) ?? fullResp;
        if (found && fullMsg && mirasimMailMatches(fullMsg, accountRef.id, requestedAtUnixMs)) {
          const code = extractEmailCode(fullMsg, true);
          if (code) {
            return code;
          }
        }
      }
    }

    if (attempt === 1 || attempt % 5 === 0) {
      appendProgressLog('mirasim_email_code', 'info', `等待 Mirasim 邮箱验证码(${attempt}/${timeoutSeconds})。`);
    }

    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw timeoutError();
    }
    runtimeSleep(Math.min(1000, remaining));
  }
}
