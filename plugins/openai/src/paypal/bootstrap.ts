import { decodeHtmlEntities } from '../nodes/protocol_html.ts';
import type { OpenAIProtocolClient } from '../protocol_client.ts';
import { PayPalChallengeError, payPalLooksLikeChallenge } from './challenge.ts';
import type { PayPalRegion } from './regions.ts';

export interface PayPalBootstrapResult {
  baToken: string;
  ecToken: string;
  signupUrl: string;
  contentIdentifier?: string;
  html?: string;
}

const EC_TOKEN_PATTERN = /\bEC-[A-Z0-9]+\b/i;
const SIGNUP_URL_PATTERN = /https?:\/\/(?:www\.)?paypal\.com\/checkoutweb\/signup[^\s"'<>]+/i;
const SIGNUP_PATH_PATTERN = /(?:\\?["'])?(\/checkoutweb\/signup\?[^"'<>]+)/i;
const CONTENT_IDENTIFIER_PATTERNS = [
  /"contentIdentifier"\s*:\s*"([^"]*signupTerms[^"]*)"/i,
  /\\"contentIdentifier\\"\s*:\s*\\"([^"\\]*signupTerms[^"\\]*)\\"/i,
  /([A-Z]{2}:[a-z]{2}:[0-9a-f]{16,64}:compliance\.signupTerms)/i,
];

export function isPayPalBAUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl ?? '').trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'paypal.com' && !host.endsWith('.paypal.com')) return false;
    return (
      parsed.pathname.replace(/\/+$/, '').toLowerCase() === '/agreements/approve' &&
      Boolean(parsed.searchParams.get('ba_token')?.trim())
    );
  } catch {
    return false;
  }
}

function payPalUnescape(value: string): string {
  return decodeHtmlEntities(String(value ?? '').trim())
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/g, '=')
    .replace(/\\\//g, '/')
    .replace(/\\\\/g, '\\');
}

function extractECToken(...values: string[]): string {
  for (const val of values) {
    const match = EC_TOKEN_PATTERN.exec(payPalUnescape(val));
    if (match?.[0]) return match[0];
  }
  return '';
}

function extractSignupUrl(...values: string[]): string {
  for (const raw of values) {
    const unescaped = payPalUnescape(raw);
    const full = SIGNUP_URL_PATTERN.exec(unescaped);
    if (full?.[0]) return full[0].replace(/\\+$/, '');
    const path = SIGNUP_PATH_PATTERN.exec(unescaped);
    if (path?.[1]) return `https://www.paypal.com${path[1].replace(/\\+$/, '')}`;
  }
  return '';
}

export function languageForLocale(locale: string): string {
  const part = String(locale ?? '').trim().split('-', 1)[0]?.toLowerCase() ?? '';
  return part || 'en';
}

function extractContentIdentifier(value: string, region: PayPalRegion): string {
  for (const pattern of CONTENT_IDENTIFIER_PATTERNS) {
    const match = pattern.exec(value);
    if (match?.[1]) return payPalUnescape(match[1]);
  }
  const lang = languageForLocale(region.browserLocale);
  if (region.country.toUpperCase() === 'US' && lang === 'en') {
    return 'US:en:f411614ea3eaac38abc54763fcfca00e:compliance.signupTerms';
  }
  return `${region.country.toUpperCase()}:${lang}:compliance.signupTerms`;
}

function buildPayPalSignupUrl(baToken: string, ecToken: string, region: PayPalRegion): string {
  const country = region.country.trim().toUpperCase() || 'US';
  const locale = region.browserLocale.trim().replace(/-/g, '_') || 'en_US';
  const params = new URLSearchParams({
    ul: '1',
    'country.x': country,
    'locale.x': locale,
    modxo_redirect_reason: 'guest_user',
    ba_token: baToken,
    token: ecToken,
    rcache: '1',
    cookieBannerVariant: 'hidden',
  });
  return `https://www.paypal.com/checkoutweb/signup?${params.toString()}`;
}

export function bootstrapPayPal(
  client: OpenAIProtocolClient,
  approveUrl: string,
  region: PayPalRegion,
): PayPalBootstrapResult {
  const target = approveUrl.trim();
  if (!isPayPalBAUrl(target)) {
    throw new Error('PayPal BA 地址无效');
  }
  const baToken = new URL(target).searchParams.get('ba_token')?.trim() ?? '';
  const resp = client.document(target);
  const body = resp.text();
  if (resp.statusCode < 200 || resp.statusCode >= 400) {
    if (payPalLooksLikeChallenge(body)) {
      throw new PayPalChallengeError('bootstrap', body);
    }
    throw new Error(`打开 PayPal BA 地址失败: HTTP ${resp.statusCode}`);
  }
  if (payPalLooksLikeChallenge(body)) {
    throw new PayPalChallengeError('bootstrap', body);
  }
  const respUrl = resp.finalUrl || client.currentUrl() || target;
  let signupUrl = extractSignupUrl(respUrl, resp.header('Location'), body);
  let ecToken = extractECToken(respUrl, signupUrl, body);
  if (!ecToken) {
    throw new Error('PayPal 响应缺少 EC token');
  }
  if (!signupUrl) {
    signupUrl = buildPayPalSignupUrl(baToken, ecToken, region);
  }

  const signupResp = client.document(signupUrl);
  const signupBody = signupResp.text();
  if (signupResp.statusCode < 200 || signupResp.statusCode >= 400) {
    if (payPalLooksLikeChallenge(signupBody)) {
      throw new PayPalChallengeError('signup bootstrap', signupBody);
    }
    throw new Error(`打开 PayPal 开户页失败: HTTP ${signupResp.statusCode}`);
  }
  if (payPalLooksLikeChallenge(signupBody)) {
    throw new PayPalChallengeError('signup bootstrap', signupBody);
  }
  const finalSignupUrl = signupResp.finalUrl || client.currentUrl() || signupUrl;
  const updatedEc = extractECToken(finalSignupUrl, signupBody);
  if (updatedEc) ecToken = updatedEc;
  if (finalSignupUrl.toLowerCase().includes('/checkoutweb/signup')) {
    signupUrl = finalSignupUrl;
  }
  return {
    baToken,
    ecToken,
    signupUrl,
    contentIdentifier: extractContentIdentifier(signupBody, region),
    html: signupBody,
  };
}
