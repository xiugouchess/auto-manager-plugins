import { runtimeSleep } from '@am/compat';
import { decodeHtmlEntities } from '../nodes/protocol_html.ts';
import type { OpenAIProtocolClient } from '../protocol_client.ts';

export const PAYPAL_ORIGIN = 'https://www.paypal.com';

export interface CaptchaConfig {
  apiUrl: string;
  apiKey: string;
}

export class PayPalChallengeError extends Error {
  readonly operation: string;
  readonly html: string;

  constructor(operation: string, html: string) {
    super(`PayPal ${operation} 需要安全验证`);
    this.name = 'PayPalChallengeError';
    this.operation = operation;
    this.html = html;
  }
}

const HTML_INPUT_PATTERN = /<input\b[^>]*>/gi;
const HTML_ATTR_PATTERN = /([a-zA-Z0-9_:-]+)\s*=\s*["']([^"']*)["']/gi;
const IFRAME_SRC_PATTERN = /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i;
const SITE_KEY_PATTERNS = [
  /(?:sitekey|site-key|publicKey)["'\s:=]+([A-Za-z0-9_-]{20,})/i,
  /[?&](?:k|sitekey)=([A-Za-z0-9_-]{20,})/i,
];

export function payPalLooksLikeChallenge(value: string): boolean {
  const trimmed = String(value ?? '').trim().toLowerCase();
  if (!trimmed.startsWith('<')) return false;
  const markers = [
    'authchallenge',
    'data-captcha-type',
    '/auth/validatecaptcha',
    'datadome',
    'captcha',
    'recaptcha',
    'hcaptcha',
    'captcha-delivery.com',
  ];
  return markers.some((m) => trimmed.includes(m));
}

function htmlAttributes(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  HTML_ATTR_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_ATTR_PATTERN.exec(source)) !== null) {
    const key = String(match[1] ?? '').toLowerCase();
    result[key] = decodeHtmlEntities(match[2] ?? '');
  }
  return result;
}

function challengeFields(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  const tags = source.match(HTML_INPUT_PATTERN) ?? [];
  for (const tag of tags) {
    const attrs = htmlAttributes(tag);
    if (attrs.name) {
      result[attrs.name] = attrs.value ?? '';
    }
  }
  for (const [key, value] of Object.entries(htmlAttributes(source))) {
    if (key === 'data-jse') {
      result.jse = value;
    } else if (key === 'data-csrf' && !result._csrf) {
      result._csrf = value;
    } else if (key === 'data-sessionid' && !result._sessionID) {
      result._sessionID = value;
    }
  }
  return result;
}

function challengeIframeUrl(source: string, baseUrl: string): string {
  const match = IFRAME_SRC_PATTERN.exec(source);
  if (!match?.[1]) return baseUrl;
  const raw = decodeHtmlEntities(match[1]);
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return raw;
  }
}

function challengeSiteKey(source: string, iframeUrl: string): string {
  for (const candidate of [source, iframeUrl]) {
    for (const pattern of SITE_KEY_PATTERNS) {
      const match = pattern.exec(candidate);
      if (match?.[1]) return match[1];
    }
  }
  return '';
}

function captchaApiPost(
  client: OpenAIProtocolClient,
  targetUrl: string,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const resp = client.api(
    'POST',
    targetUrl,
    {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    JSON.stringify(body),
  );
  if (resp.statusCode !== 200) {
    throw new Error(`验证码 API HTTP ${resp.statusCode}`);
  }
  return resp.jsonObject();
}

function solveCaptchaGateway(
  client: OpenAIProtocolClient,
  config: CaptchaConfig,
  taskType: string,
  pageUrl: string,
  siteKey: string,
  action: string,
): string {
  const baseUrl = config.apiUrl.trim().replace(/\/+$/, '');
  const task: Record<string, unknown> = {
    type: taskType,
    websiteURL: pageUrl,
    websiteKey: siteKey,
  };
  if (taskType.toLowerCase().includes('v3')) {
    task.pageAction = action;
    task.isEnterprise = true;
  }
  const createPayload = captchaApiPost(client, `${baseUrl}/createTask`, {
    clientKey: config.apiKey,
    task,
  });
  const taskId = String(createPayload.taskId ?? '').trim();
  if (!taskId) {
    throw new Error(`验证码 API 未返回 taskId: ${String(createPayload.errorDescription ?? '')}`);
  }

  const deadlineMs = am.runtime.now().unixMs + 180_000;
  while (am.runtime.now().unixMs < deadlineMs) {
    runtimeSleep(2000);
    const result = captchaApiPost(client, `${baseUrl}/getTaskResult`, {
      clientKey: config.apiKey,
      taskId,
    });
    const status = String(result.status ?? '').trim().toLowerCase();
    if (status === 'processing') continue;
    if (status === 'ready') {
      const solution = (result.solution ?? {}) as Record<string, unknown>;
      const token =
        String(solution.gRecaptchaResponse ?? '').trim() || String(solution.token ?? '').trim();
      if (!token) {
        throw new Error('验证码 API solution 缺少 token');
      }
      return token;
    }
    const errId = String(result.errorId ?? '').trim();
    if (errId && errId !== '0') {
      throw new Error(`验证码 API 失败: ${String(result.errorDescription ?? '')}`);
    }
  }
  throw new Error('验证码 API 等待超时');
}

export function solvePayPalChallenge(
  client: OpenAIProtocolClient,
  challenge: PayPalChallengeError,
  signupUrl: string,
  config: CaptchaConfig,
): void {
  if (!challenge?.html.trim()) {
    throw new Error('PayPal challenge 内容为空');
  }
  if (!config.apiUrl.trim() || !config.apiKey.trim()) {
    throw new Error('PayPal 安全验证需要配置验证码 API');
  }
  const fields = challengeFields(challenge.html);
  for (const required of ['_csrf', '_requestId', '_hash', '_sessionID', 'jse']) {
    if (!String(fields[required] ?? '').trim()) {
      throw new Error(`PayPal challenge 缺少字段 ${required}`);
    }
  }
  const iframeUrl = challengeIframeUrl(challenge.html, signupUrl);
  const siteKey = challengeSiteKey(challenge.html, iframeUrl);
  if (!siteKey) {
    throw new Error('PayPal challenge 缺少 site key');
  }
  let kind = 'recaptcha_v3';
  let taskType = 'RecaptchaV3TaskProxyless';
  const lower = `${challenge.html} ${iframeUrl}`.toLowerCase();
  if (lower.includes('hcaptcha')) {
    kind = 'hcaptcha';
    taskType = 'HCaptchaTaskProxyless';
  } else if (lower.includes('recaptcha_v2') || lower.includes('g-recaptcha')) {
    kind = 'recaptcha_v2';
    taskType = 'RecaptchaV2TaskProxyless';
  }
  let action = 'default';
  try {
    const qAction = new URL(iframeUrl).searchParams.get('action');
    if (qAction) action = qAction;
  } catch {
    action = 'default';
  }

  const token = solveCaptchaGateway(client, config, taskType, iframeUrl, siteKey, action);
  const now = am.runtime.now().unixMs;
  const form = new URLSearchParams({
    _csrf: fields._csrf ?? '',
    _requestId: fields._requestId ?? '',
    _hash: fields._hash ?? '',
    _sessionID: fields._sessionID ?? '',
    jse: fields.jse ?? '',
  });
  if (kind === 'hcaptcha') {
    form.set('hcaptchaToken', token);
    form.set('publicKey', siteKey);
    form.set('hcaptcha_passive_eval_start_time_utc', String(now - 5500));
    form.set('hcaptcha_passive_render_start_time_utc', String(now - 5000));
    form.set('hcaptcha_passive_render_end_time_utc', String(now - 900));
    form.set('hcaptcha_passive_verification_time_utc', String(now));
  } else if (kind === 'recaptcha_v2') {
    form.set('_recaptchaEnterpriseEnabled', 'true');
    form.set('_adsRecaptchaSiteKey', siteKey);
    form.set('recaptcha', token);
    form.set('isPolicyBasedChallenge', 'false');
    form.set('grc_eval_start_time_utc', String(now - 16000));
    form.set('grc_render_start_time_utc', String(now - 15000));
    form.set('grc_render_end_time_utc', String(now - 14300));
    form.set('grc_verification_time_utc', String(now));
  } else {
    form.set('grcV3EntToken', token);
    form.set('grcV3RenderStartTime', String(now - 3000));
    form.set('grcV3RenderEndTime', String(now));
  }

  const targetUrl = `${PAYPAL_ORIGIN}/auth/validatecaptcha`;
  const headers = client.xhrHeaders(targetUrl, signupUrl, 'application/x-www-form-urlencoded', '*/*');
  headers.Origin = PAYPAL_ORIGIN;
  headers['X-Requested-With'] = 'fetch';
  const resp = client.xhr('POST', targetUrl, headers, form.toString());
  const text = resp.text().trim();
  const head = text.slice(0, 500).toLowerCase();
  if (
    resp.statusCode !== 200 ||
    payPalLooksLikeChallenge(text) ||
    head.includes('"error"') ||
    head.includes('"errors"') ||
    (text !== '' && !text.startsWith('{'))
  ) {
    throw new Error(`PayPal validatecaptcha 未通过: HTTP ${resp.statusCode}`);
  }
}
