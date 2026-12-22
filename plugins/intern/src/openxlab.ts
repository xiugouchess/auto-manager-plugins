export const SSO_BASE = 'https://sso.openxlab.org.cn';
export const SSO_GATEWAY = `${SSO_BASE}/gw/uaa-be/api/v1`;
export const DISCOVERY_BASE = 'https://discovery.intern-ai.org.cn';
export const CLIENT_ID = 'dagw07mkg1bazlxzoy31';
export const SOURCE = 'discovery';

export const PATH_CHECK_USERNAME = `${SSO_GATEWAY}/personal/username/check`;
export const PATH_REGISTER = `${SSO_GATEWAY}/register/byEmail`;
export const PATH_ACTIVATE = `${SSO_GATEWAY}/register/active`;
export const PATH_SSO_USER_INFO = `${SSO_GATEWAY}/login/getUserInfo`;

export const DISCOVERY_API = `${DISCOVERY_BASE}/api`;
export const PATH_USER_INFO = `${DISCOVERY_API}/user-center/v1/users/getUserInfo`;
export const PATH_AUTH_BY_CODE = `${DISCOVERY_API}/user-center/v1/users/auth`;
export const PATH_FREE_GRANT_STATUS = `${DISCOVERY_API}/tokenplan/v1/users/free-grant-status`;
export const PATH_FREE_GRANT = `${DISCOVERY_API}/tokenplan/v1/users/free-grant`;
export const PATH_BALANCE = `${DISCOVERY_API}/tokenplan/v1/credits/balance`;
export const PATH_KEYS = `${DISCOVERY_API}/tokenplan/v1/keys`;
export const PATH_INTERNAL_AUTH = `${SSO_GATEWAY}/internal/auth`;
export const DISCOVERY_TOKEN_PLAN_PATH = '/token-plan/home';
export const DEFAULT_API_KEY_NAME = 'default';
export const JWT_COOKIE_NAME = 'uaa-token';
export const TOKEN_PLAN_URL = `${DISCOVERY_BASE}${DISCOVERY_TOKEN_PLAN_PATH}?tabIndex=0`;
export const JWT_COOKIE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

export const MSG_CODE_QUOTA_BLOCKED = 'B0000';
const PREVIEW_LIMIT = 300;

const SSO_PUBLIC_KEY_BASE64 =
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCOst3X5k3uqRpKtFOfLQdh5ZyakdP0fnP6CyPs' +
  '9e2BWF/Jud+BZNNWOPtm5roUu3Cf0wFbvha4uD+XxmNz/3Ea+VOrfbhIeSWX3CTZ+9oAWERz0ftF' +
  'oEYTf2nAt5LORhhNHt2Wea8yMTD8GoZ/asm2GX3B/CjIa6PwVlbRHX9/bwIDAQAB';

export const SSO_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\n' +
  (SSO_PUBLIC_KEY_BASE64.match(/.{1,64}/g) ?? [SSO_PUBLIC_KEY_BASE64]).join('\n') +
  '\n-----END PUBLIC KEY-----';

export interface SSOEnvelope {
  traceId: string;
  msgCode: string;
  msg: string;
  data: unknown;
  success: boolean;
}

export interface DiscoveryEnvelope {
  code: string;
  msg: string;
  data: unknown;
}

export interface RegisterData {
  ssoUid: string;
  email: string;
  username: string;
}

export interface UserInfo {
  username: string;
  email: string;
}

export interface FreeGrantStatus {
  hasReceived: boolean;
}

export interface Balance {
  availableCredits: string;
  rpmLimit: number;
}

export interface APIKey {
  id: string;
  name: string;
  key: string;
  maskedKey: string;
  status: string;
}

export function previewText(text: string): string {
  const trimmed = String(text ?? '').trim();
  return trimmed.length <= PREVIEW_LIMIT ? trimmed : `${trimmed.slice(0, PREVIEW_LIMIT)}...`;
}

export function encryptPassword(identity: string, password: string, nowUnixSec: number): string {
  if (!identity || !password) {
    throw new Error('OpenXLab 密码加密需要账号标识与密码');
  }
  const plain = `${identity}||${password}${Math.floor(nowUnixSec)}`;
  try {
    const encrypted = am.crypto.rsaEncrypt({
      publicKeyPem: SSO_PUBLIC_KEY_PEM,
      padding: 'pkcs1v15',
      data: plain,
      inputEncoding: 'utf8',
      outputEncoding: 'base64',
    });
    if (!encrypted || typeof encrypted.ciphertext !== 'string' || !encrypted.ciphertext) {
      throw new Error('加密返回为空');
    }
    return encrypted.ciphertext;
  } catch (err) {
    throw new Error(`OpenXLab 密码 RSA 加密失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function envelopeRejection(e: SSOEnvelope): string {
  return `${String(e.msgCode ?? '').trim()} ${String(e.msg ?? '').trim()}`.trim();
}

export function envelopeQuotaBlocked(e: SSOEnvelope): boolean {
  return !e.success && String(e.msgCode ?? '').trim() === MSG_CODE_QUOTA_BLOCKED;
}

export function decodeEnvelope(text: string): SSOEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `解析 OpenXLab 响应失败: ${err instanceof Error ? err.message : String(err)}（${previewText(text)}）`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`解析 OpenXLab 响应失败: 响应不是 JSON 对象（${previewText(text)}）`);
  }
  const obj = parsed as Record<string, unknown>;
  return {
    traceId: typeof obj.traceId === 'string' ? obj.traceId : '',
    msgCode: typeof obj.msgCode === 'string' ? obj.msgCode : '',
    msg: typeof obj.msg === 'string' ? obj.msg : '',
    data: obj.data,
    success: Boolean(obj.success),
  };
}

export function usernameAvailable(envelope: SSOEnvelope): boolean {
  if (typeof envelope.data !== 'boolean') {
    throw new Error('解析 OpenXLab 用户名检查响应失败: data 不是布尔值');
  }
  return envelope.data;
}

export function registerBody(
  username: string,
  email: string,
  password: string,
  nowUnixSec: number,
): string {
  const encrypted = encryptPassword(email, password, nowUnixSec);
  return JSON.stringify({
    username,
    email,
    password: encrypted,
    source: SOURCE,
    clientId: CLIENT_ID,
  });
}

export function decodeRegisterData(envelope: SSOEnvelope): RegisterData {
  if (envelope.data === null || envelope.data === undefined) {
    return { ssoUid: '', email: '', username: '' };
  }
  if (typeof envelope.data !== 'object' || Array.isArray(envelope.data)) {
    throw new Error('解析 OpenXLab 注册响应失败: data 不是对象');
  }
  const obj = envelope.data as Record<string, unknown>;
  const rawUid = obj.ssoUid;
  const ssoUid =
    rawUid === null || rawUid === undefined ? '' : String(rawUid).trim();
  return {
    ssoUid,
    email: typeof obj.email === 'string' ? obj.email.trim() : '',
    username: typeof obj.username === 'string' ? obj.username.trim() : '',
  };
}

export function checkUsernameBody(username: string): string {
  return JSON.stringify({ username });
}

export function activateBody(token: string, sign: string): string {
  return JSON.stringify({ token, sign });
}

export function activationTokenSign(rawURL: string): { token: string; sign: string } {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch (err) {
    throw new Error(`激活链接无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'openxlab.org.cn' && !host.endsWith('.openxlab.org.cn'))) {
    throw new Error(`激活链接不属于 openxlab.org.cn: ${rawURL}`);
  }
  const token = (parsed.searchParams.get('token') ?? '').trim();
  const sign = (parsed.searchParams.get('sign') ?? '').trim();
  if (!token || !sign) {
    throw new Error('激活链接缺少 token 或 sign');
  }
  return { token, sign };
}

export function loginURL(): string {
  const redirect = `${DISCOVERY_BASE}/token-plan/home?tabIndex=0&clientId=${CLIENT_ID}&source=${SOURCE}`;
  return `${SSO_BASE}/login?redirect=${encodeURIComponent(redirect)}`;
}

export function ssoOrigin(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      parsed.host === 'sso.openxlab.org.cn' &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function discoveryOrigin(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      parsed.host === 'discovery.intern-ai.org.cn' &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function decodeDiscoveryEnvelope(text: string): DiscoveryEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `解析 discovery 响应失败: ${err instanceof Error ? err.message : String(err)}（${previewText(text)}）`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`解析 discovery 响应失败: 响应不是 JSON 对象（${previewText(text)}）`);
  }
  const obj = parsed as Record<string, unknown>;
  const code = obj.code === null || obj.code === undefined ? '' : String(obj.code).trim();
  return {
    code,
    msg: typeof obj.msg === 'string' ? obj.msg : '',
    data: obj.data,
  };
}

export function decodeDiscoveryData(text: string): Record<string, unknown> | null {
  const envelope = decodeDiscoveryEnvelope(text);
  if (envelope.code !== '' && envelope.code !== '0') {
    throw new Error(`discovery 返回错误: code=${envelope.code} msg=${envelope.msg.trim()}`);
  }
  if (envelope.data === null || envelope.data === undefined) {
    return null;
  }
  if (typeof envelope.data !== 'object' || Array.isArray(envelope.data)) {
    throw new Error('解析 discovery data 失败: data 不是对象');
  }
  return envelope.data as Record<string, unknown>;
}

export function userInfoBody(jwt: string): string {
  return JSON.stringify({ jwt });
}

export function createKeyBody(name: string): string {
  return JSON.stringify({ name });
}

export function bearerHeaders(jwt: string): Record<string, string> {
  return {
    Authorization: `Bearer ${String(jwt ?? '').trim()}`,
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
  };
}

export function decodeSSOUserInfo(
  status: number,
  text: string,
): { info: UserInfo; authenticated: boolean } {
  if (status === 401) {
    return { info: { username: '', email: '' }, authenticated: false };
  }
  if (status !== 200) {
    throw new Error(`SSO 身份核验请求 HTTP ${status}`);
  }
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('响应不是 JSON 对象');
    }
    parsed = raw as Record<string, unknown>;
  } catch (err) {
    throw new Error(`SSO 身份核验响应格式错误: ${err instanceof Error ? err.message : String(err)}`);
  }
  const msgCode = typeof parsed.msgCode === 'string' ? parsed.msgCode : '';
  if (!parsed.success) {
    if (msgCode === 'A0202') {
      return { info: { username: '', email: '' }, authenticated: false };
    }
    throw new Error(`SSO 身份核验被拒绝（msgCode=${msgCode}）`);
  }
  if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    throw new Error('SSO 身份核验 data 格式错误');
  }
  const data = parsed.data as Record<string, unknown>;
  const email = typeof data.email === 'string' ? data.email.trim() : '';
  const username = typeof data.username === 'string' ? data.username : '';
  if (!email) {
    throw new Error('SSO 身份核验响应缺少邮箱');
  }
  return { info: { email, username }, authenticated: true };
}

export function decodeDiscoveryUserInfo(
  status: number,
  text: string,
): { info: UserInfo; authenticated: boolean } {
  if (status === 401) {
    return { info: { username: '', email: '' }, authenticated: false };
  }
  if (status !== 200) {
    throw new Error(`discovery 身份核验请求 HTTP ${status}`);
  }
  let envelope: DiscoveryEnvelope;
  try {
    envelope = decodeDiscoveryEnvelope(text);
  } catch (err) {
    throw new Error(
      `discovery 身份核验响应格式错误: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (envelope.code === '-10002') {
    return { info: { username: '', email: '' }, authenticated: false };
  }
  if (envelope.code !== '0') {
    throw new Error(`discovery 身份核验被拒绝或缺少结果码（code=${envelope.code}）`);
  }
  if (!envelope.data || typeof envelope.data !== 'object' || Array.isArray(envelope.data)) {
    throw new Error('discovery 身份核验 data 格式错误');
  }
  const data = envelope.data as Record<string, unknown>;
  const email = typeof data.sso_email === 'string' ? data.sso_email.trim() : '';
  const username = typeof data.sso_username === 'string' ? data.sso_username : '';
  if (!email) {
    throw new Error('discovery 身份核验响应缺少邮箱');
  }
  return { info: { email, username }, authenticated: true };
}
