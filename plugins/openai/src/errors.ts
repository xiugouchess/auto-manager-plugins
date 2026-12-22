import {
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_EMPTY_ACCOUNT,
  ACCOUNT_REGISTRATION_INVALID,
  ACCOUNT_REGISTRATION_MISSING_AC,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_RATE_LIMITED,
  ACCOUNT_REGISTRATION_REGISTERED,
} from './contract.ts';

export type OpenAIErrorCode =
  | 'openai_oauth_session_invalid'
  | 'openai_account_banned'
  | 'openai_empty_account'
  | 'openai_registration_session_expired'
  | 'openai_registration_invalid'
  | 'openai_registration_rate_limited'
  | 'openai_missing_access_token'
  | 'openai_no_mail'
  | 'openai_phone_code_invalid'
  | 'openai_phone_max_usage'
  | 'openai_phone_target_rejected'
  | 'openai_phone_throttled';

export const OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID: OpenAIErrorCode = 'openai_oauth_session_invalid';
export const OPENAI_ERROR_CODE_ACCOUNT_BANNED: OpenAIErrorCode = 'openai_account_banned';
export const OPENAI_ERROR_CODE_EMPTY_ACCOUNT: OpenAIErrorCode = 'openai_empty_account';
export const OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED: OpenAIErrorCode =
  'openai_registration_session_expired';
export const OPENAI_ERROR_CODE_REGISTRATION_INVALID: OpenAIErrorCode = 'openai_registration_invalid';
export const OPENAI_ERROR_CODE_REGISTRATION_RATE_LIMITED: OpenAIErrorCode =
  'openai_registration_rate_limited';
export const OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN: OpenAIErrorCode = 'openai_missing_access_token';
export const OPENAI_ERROR_CODE_NO_MAIL: OpenAIErrorCode = 'openai_no_mail';
export const OPENAI_ERROR_CODE_PHONE_CODE_INVALID: OpenAIErrorCode = 'openai_phone_code_invalid';
export const OPENAI_ERROR_CODE_PHONE_MAX_USAGE: OpenAIErrorCode = 'openai_phone_max_usage';
export const OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED: OpenAIErrorCode = 'openai_phone_target_rejected';
export const OPENAI_ERROR_CODE_PHONE_THROTTLED: OpenAIErrorCode = 'openai_phone_throttled';

export const OPENAI_PHONE_BANNED_PATTERN =
  /fraud_guard|rate_limit_exceeded|too\s+many\s+phone\s+verification\s+requests|detected\s+suspicious\s+behavior\s+from\s+phone\s+numbers\s+similar\s+to\s+yours|unable\s+to\s+send\s+(?:a\s+)?verification\s+code|(?:we\s+)?couldn['’]?t\s+send\s+a\s+text\s+message\s+to\s+this\s+phone\s+number|cannot\s+send|can't\s+send|could\s+not\s+send|无法.*发送.*(?:验证码|短信)|不能.*发送.*(?:验证码|短信)/i;
export const OPENAI_PHONE_THROTTLED_PATTERN =
  /phone\s+number\s+(?:was\s+)?recently\s+used|recently\s+used|请求过于频繁|请稍后再试/i;
export const OPENAI_PHONE_MAX_USAGE_PATTERN =
  /phone_max_usage_exceeded|phone_number_in_use|maximum\s+number\s+of\s+accounts|already\s+(?:in\s+use|linked|registered|associated)|not\s+eligible|cannot\s+be\s+used|号码.*(?:已|被).*(?:使用|占用|绑定|注册)|手机号.*(?:已|被).*(?:使用|占用|绑定|注册)/i;
export const OPENAI_INVALID_CODE_PATTERN =
  /invalid[_\s-]*code|incorrect\s+code|invalid\s+otp|代码不正确|验证码不正确|验证码错误/i;

export class OpenAIWorkflowError extends Error {
  readonly code: OpenAIErrorCode;
  readonly registrationStatus: string;
  readonly causeErr?: unknown;

  constructor(code: OpenAIErrorCode, registrationStatus: string, message: string, causeErr?: unknown) {
    super(message.trim() || (causeErr instanceof Error ? causeErr.message : String(causeErr ?? '')) || code);
    this.name = 'OpenAIWorkflowError';
    this.code = code;
    this.registrationStatus = registrationStatus;
    this.causeErr = causeErr;
  }
}

export class OpenAIPhoneReplacementRequiredError extends Error {
  readonly causeErr?: unknown;

  constructor(causeErr?: unknown) {
    super(
      causeErr instanceof Error
        ? causeErr.message
        : String(causeErr ?? '') || 'openai phone replacement required',
    );
    this.name = 'OpenAIPhoneReplacementRequiredError';
    this.causeErr = causeErr;
  }
}

export class OpenAIInvalidAccessTokenError extends Error {
  readonly causeErr?: unknown;

  constructor(causeErr?: unknown) {
    super(causeErr instanceof Error ? causeErr.message : String(causeErr ?? '') || 'Access Token 已失效');
    this.name = 'OpenAIInvalidAccessTokenError';
    this.causeErr = causeErr;
  }
}

export function registrationStatusForCode(code: OpenAIErrorCode): string {
  switch (code) {
    case OPENAI_ERROR_CODE_EMPTY_ACCOUNT:
      return ACCOUNT_REGISTRATION_EMPTY_ACCOUNT;
    case OPENAI_ERROR_CODE_ACCOUNT_BANNED:
      return ACCOUNT_REGISTRATION_BANNED;
    case OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED:
    case OPENAI_ERROR_CODE_REGISTRATION_INVALID:
      return ACCOUNT_REGISTRATION_INVALID;
    case OPENAI_ERROR_CODE_REGISTRATION_RATE_LIMITED:
      return ACCOUNT_REGISTRATION_RATE_LIMITED;
    case OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN:
      return ACCOUNT_REGISTRATION_MISSING_AC;
    case OPENAI_ERROR_CODE_NO_MAIL:
      return ACCOUNT_REGISTRATION_NO_MAIL;
    default:
      return '';
  }
}

export function errorCodeForRegistrationStatus(status: string): OpenAIErrorCode | undefined {
  switch (status.trim()) {
    case ACCOUNT_REGISTRATION_EMPTY_ACCOUNT:
      return OPENAI_ERROR_CODE_EMPTY_ACCOUNT;
    case ACCOUNT_REGISTRATION_BANNED:
      return OPENAI_ERROR_CODE_ACCOUNT_BANNED;
    case ACCOUNT_REGISTRATION_INVALID:
      return OPENAI_ERROR_CODE_REGISTRATION_INVALID;
    case ACCOUNT_REGISTRATION_RATE_LIMITED:
      return OPENAI_ERROR_CODE_REGISTRATION_RATE_LIMITED;
    case ACCOUNT_REGISTRATION_MISSING_AC:
      return OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN;
    case ACCOUNT_REGISTRATION_NO_MAIL:
      return OPENAI_ERROR_CODE_NO_MAIL;
    default:
      return undefined;
  }
}

export function openAIErrorWithCode(
  code: OpenAIErrorCode,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError {
  return new OpenAIWorkflowError(code, registrationStatusForCode(code), message, causeErr);
}

export function openAIRegistrationStatusError(
  status: string,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError {
  const code = errorCodeForRegistrationStatus(status) ?? OPENAI_ERROR_CODE_REGISTRATION_INVALID;
  return new OpenAIWorkflowError(code, status.trim(), message, causeErr);
}

export function openAIErrorCodeFromError(err: unknown): OpenAIErrorCode | undefined {
  if (!err) return undefined;
  if (err instanceof OpenAIWorkflowError) {
    return err.code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.toLowerCase().includes('openai oauth session invalid')) {
    return OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID;
  }
  if (err instanceof OpenAIWorkflowError === false && typeof err === 'object' && err !== null) {
    const rec = err as { code?: unknown; causeErr?: unknown };
    if (typeof rec.code === 'string' && rec.code.startsWith('openai_')) {
      return rec.code as OpenAIErrorCode;
    }
    if (rec.causeErr) {
      return openAIErrorCodeFromError(rec.causeErr);
    }
  }
  return undefined;
}

export function openAIErrorHasCode(err: unknown, code: OpenAIErrorCode): boolean {
  return openAIErrorCodeFromError(err) === code;
}

export function openAIRegistrationStatusFromError(err: unknown): string {
  if (!err) return '';
  if (err instanceof OpenAIWorkflowError) {
    if (err.registrationStatus.trim()) {
      return err.registrationStatus.trim();
    }
    return registrationStatusForCode(err.code);
  }
  const code = openAIErrorCodeFromError(err);
  return code ? registrationStatusForCode(code) : '';
}

export function openAIErrorNeedsOAuthRefresh(err: unknown): boolean {
  if (openAIErrorHasCode(err, OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID)) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return msg.includes('openai oauth session invalid');
}

export function openAIErrorIsInvalidAccessToken(err: unknown): boolean {
  return err instanceof OpenAIInvalidAccessTokenError;
}

export function openAIErrorFromExternalCode(
  code: string,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError | null {
  const norm = code.trim().toLowerCase();
  const msg = message.trim();
  if (!norm) return null;
  switch (norm) {
    case 'invalid_state':
    case 'oauth_session_invalid':
    case 'oauth_session_expired':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID, msg, causeErr);
    case 'chatgpt_account_missing':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_EMPTY_ACCOUNT, msg, causeErr);
    case 'account_deactivated':
    case 'account_disabled':
    case 'account_suspended':
    case 'account_banned':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_BANNED, msg, causeErr);
    case 'session_expired':
    case 'session_invalid':
    case 'registration_session_expired':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED, msg, causeErr);
    case 'username_already_exists':
    case 'invalid_registration':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_INVALID, msg, causeErr);
    case 'rate_limit_exceeded':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_RATE_LIMITED, msg, causeErr);
    case 'missing_access_token':
    case 'missing_ac':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_MISSING_AC, msg, causeErr);
    case 'no_mail':
      return openAIRegistrationStatusError(ACCOUNT_REGISTRATION_NO_MAIL, msg, causeErr);
    default:
      return null;
  }
}

export function openAIErrorCodeFromBoundaryText(raw: string): OpenAIErrorCode | '' {
  const text = raw.trim().toLowerCase();
  if (!text) return '';
  if (
    text.includes('invalid_state') ||
    text.includes('invalid state') ||
    text.includes('session is no longer valid') ||
    text.includes('oauth session invalid') ||
    (text.includes('authorization link') && text.includes('stale')) ||
    (text.includes('authorization request') && text.includes('expired')) ||
    (text.includes('auth link') && text.includes('expired')) ||
    (text.includes('oauth') && text.includes('expired')) ||
    (text.includes('oauth') && text.includes('过期')) ||
    (text.includes('授权') && text.includes('太久'))
  ) {
    return OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID;
  }
  if (
    text.includes('account_deactivated') ||
    text.includes('account_disabled') ||
    text.includes('account suspended') ||
    text.includes('account banned') ||
    text.includes('account has been deleted') ||
    text.includes('account has been deactivated') ||
    text.includes('account has been disabled') ||
    text.includes('you do not have an account because it has been deleted or deactivated') ||
    text.includes('your account has been disabled') ||
    text.includes('封禁') ||
    text.includes('停用')
  ) {
    return OPENAI_ERROR_CODE_ACCOUNT_BANNED;
  }
  if (
    text.includes('chatgpt_account_missing') ||
    text.includes('未找到符合要求的 chatgpt 账户') ||
    text.includes('未找到符合要求的chatgpt账户')
  ) {
    return OPENAI_ERROR_CODE_EMPTY_ACCOUNT;
  }
  if (
    text.includes('认证会话已过期') ||
    text.includes('session expired') ||
    text.includes('session has expired') ||
    text.includes('login session has expired') ||
    text.includes('登录会话已失效') ||
    text.includes('会话已失效') ||
    text.includes('会话已过期') ||
    text.includes('会话过期')
  ) {
    return OPENAI_ERROR_CODE_REGISTRATION_SESSION_EXPIRED;
  }
  if (text.includes('username_already_exists') || text.includes('failed to register username')) {
    return OPENAI_ERROR_CODE_REGISTRATION_INVALID;
  }
  if (
    text.includes('rate_limit_exceeded') ||
    text.includes('rate limit exceeded') ||
    text.includes('too many requests') ||
    text.includes('请求过于频繁')
  ) {
    return OPENAI_ERROR_CODE_REGISTRATION_RATE_LIMITED;
  }
  if (
    text.includes('accesstoken') &&
    (text.includes('缺少') || text.includes('缺失') || text.includes('missing'))
  ) {
    return OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN;
  }
  if (text.includes('未获取到登录验证码') || text.includes('获取不到登录验证码')) {
    return OPENAI_ERROR_CODE_NO_MAIL;
  }
  return '';
}

export function openAIErrorFromBoundaryText(
  text: string,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError | null {
  const code = openAIErrorCodeFromBoundaryText(text);
  if (!code) return null;
  const msg = message.trim() || text.trim();
  return openAIErrorWithCode(code, msg, causeErr);
}

export function openAIPhoneErrorFromExternalCode(
  code: string,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError | null {
  const norm = code.trim().toLowerCase();
  const msg = message.trim();
  if (!norm) return null;
  switch (norm) {
    case 'invalid_code':
    case 'incorrect_code':
    case 'invalid_otp':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_CODE_INVALID, msg, causeErr);
    case 'phone_max_usage_exceeded':
    case 'phone_number_in_use':
    case 'phone_number_already_used':
    case 'phone_number_already_linked':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_MAX_USAGE, msg, causeErr);
    case 'fraud_guard':
    case 'invalid_phone_number':
    case 'phone_number_rejected':
    case 'unable_to_send_sms':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED, msg, causeErr);
    case 'rate_limit_exceeded':
    case 'phone_number_recently_used':
      return openAIErrorWithCode(OPENAI_ERROR_CODE_PHONE_THROTTLED, msg, causeErr);
    default:
      return null;
  }
}

export function openAIPhoneErrorCodeFromBoundaryText(raw: string): OpenAIErrorCode | '' {
  const text = raw.trim();
  if (!text) return '';
  if (OPENAI_INVALID_CODE_PATTERN.test(text)) return OPENAI_ERROR_CODE_PHONE_CODE_INVALID;
  if (OPENAI_PHONE_MAX_USAGE_PATTERN.test(text)) return OPENAI_ERROR_CODE_PHONE_MAX_USAGE;
  if (OPENAI_PHONE_BANNED_PATTERN.test(text)) return OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED;
  if (OPENAI_PHONE_THROTTLED_PATTERN.test(text)) return OPENAI_ERROR_CODE_PHONE_THROTTLED;
  return '';
}

export function openAIPhoneErrorFromBoundaryText(
  text: string,
  message: string,
  causeErr?: unknown,
): OpenAIWorkflowError | null {
  const code = openAIPhoneErrorCodeFromBoundaryText(text);
  if (!code) return null;
  return openAIErrorWithCode(code, message.trim() || text.trim(), causeErr);
}

export function openAIPhoneErrorFromBoundaryError(err: unknown): unknown {
  if (!err) return null;
  if (openAIErrorCodeFromError(err)) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const classified = openAIPhoneErrorFromBoundaryText(msg, msg, err);
  return classified ?? err;
}

export function isPhoneCodeSendLimitError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: unknown })?.code;
  if (code === 'SMS_PHONE_CODE_SEND_LIMIT') return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('send limit') || msg.includes('重发上限') || msg.includes('sms phone code send limit reached');
}

export function isPhoneAdditionalCodeUnsupportedError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: unknown })?.code;
  if (code === 'SMS_ADDITIONAL_CODE_UNSUPPORTED') return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('additional code unsupported') || msg.includes('不支持重发');
}

export function isPhoneCodeTimeoutError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: unknown })?.code;
  if (code === 'SMS_CODE_TIMEOUT' || code === 'TIMEOUT') return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('waiting for sms code timed out');
}

export function openAIErrorCanResendPhoneCode(err: unknown): boolean {
  if (!err || openAIErrorNeedsOAuthRefresh(err) || isPhoneCodeSendLimitError(err)) {
    return false;
  }
  return openAIErrorHasCode(err, OPENAI_ERROR_CODE_PHONE_CODE_INVALID);
}

export function openAIErrorCanReplacePhone(err: unknown): boolean {
  if (!err || openAIErrorNeedsOAuthRefresh(err)) {
    return false;
  }
  if (
    err instanceof OpenAIPhoneReplacementRequiredError ||
    isPhoneCodeSendLimitError(err) ||
    isPhoneCodeTimeoutError(err)
  ) {
    return true;
  }
  const code = openAIErrorCodeFromError(err);
  return (
    code === OPENAI_ERROR_CODE_PHONE_CODE_INVALID ||
    code === OPENAI_ERROR_CODE_PHONE_MAX_USAGE ||
    code === OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED ||
    code === OPENAI_ERROR_CODE_PHONE_THROTTLED
  );
}

export function openAIErrorRejectsPhone(err: unknown): boolean {
  const code = openAIErrorCodeFromError(err);
  return code === OPENAI_ERROR_CODE_PHONE_MAX_USAGE || code === OPENAI_ERROR_CODE_PHONE_TARGET_REJECTED;
}

export function errorIndicatesProxyNetworkFailure(err: unknown): boolean {
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase().trim();
  if (!msg) return false;
  const markers = [
    'proxyconnect',
    'proxy connection',
    'proxy error',
    'err_proxy',
    'err_tunnel_connection_failed',
    'connection refused',
    'connection reset',
    'connection timed out',
    'i/o timeout',
    'tls handshake timeout',
    'no such host',
  ];
  return markers.some((m) => msg.includes(m));
}

export function errorIndicatesOpenAIForbidden(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object' && err !== null && 'statusCode' in err && Number((err as { statusCode?: unknown }).statusCode) === 403) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase().trim();
  return msg.includes('http 403') || msg.includes('status=403') || msg.includes('status 403');
}

export function registrationStatusLabel(status: string): string {
  switch (status.trim()) {
    case ACCOUNT_REGISTRATION_REGISTERED:
      return '已注册';
    case ACCOUNT_REGISTRATION_EMPTY_ACCOUNT:
      return '空账号';
    case ACCOUNT_REGISTRATION_BANNED:
      return '封禁';
    case ACCOUNT_REGISTRATION_INVALID:
      return '失效';
    case ACCOUNT_REGISTRATION_RATE_LIMITED:
      return '限流';
    case ACCOUNT_REGISTRATION_MISSING_AC:
      return '缺失AC';
    case ACCOUNT_REGISTRATION_NO_MAIL:
      return '无法收件';
    default:
      return status.trim() || '未知状态';
  }
}

export function registrationFailureMessage(status: string, reason: string): string {
  const trimmedReason = reason.trim();
  if (trimmedReason) {
    return trimmedReason;
  }
  switch (status.trim()) {
    case ACCOUNT_REGISTRATION_BANNED:
      return 'OpenAI 账号已被封禁';
    case ACCOUNT_REGISTRATION_EMPTY_ACCOUNT:
      return 'OpenAI 空账号（缺少 ChatGPT 账户）';
    case ACCOUNT_REGISTRATION_INVALID:
      return 'OpenAI 账号已失效';
    case ACCOUNT_REGISTRATION_RATE_LIMITED:
      return 'OpenAI 请求已限流';
    case ACCOUNT_REGISTRATION_MISSING_AC:
      return 'OpenAI 账号缺失 AC';
    case ACCOUNT_REGISTRATION_NO_MAIL:
      return '邮箱无法收件或未收到验证码';
    default:
      return 'OpenAI 账号不可用';
  }
}
