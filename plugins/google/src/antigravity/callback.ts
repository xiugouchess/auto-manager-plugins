const AUTH_CODE_PATTERN = /4\/[A-Za-z0-9._~/-]{20,512}/;

function parseCallbackURL(callbackURL: string, hostCheck: (host: string, path: string) => boolean, label: string): {
  code: string;
  pending: boolean;
} {
  let parsed: URL;
  try {
    parsed = new URL(String(callbackURL ?? '').trim());
  } catch (err) {
    throw new Error(`解析${label}回调地址失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const host = parsed.hostname.trim().toLowerCase();
  const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
  if (!hostCheck(host, path)) {
    throw new Error(`当前页面不是${label} OAuth 回调页: ${String(callbackURL ?? '').trim()}`);
  }
  const q = parsed.searchParams;
  const oauthErr = (q.get('error') ?? '').trim();
  if (oauthErr) {
    const desc = (q.get('error_description') ?? '').trim();
    throw new Error(
      desc ? `Google ${label}授权被拒绝: ${oauthErr} (${desc})` : `Google ${label}授权被拒绝: ${oauthErr}`,
    );
  }
  return { code: (q.get('code') ?? '').trim(), pending: false };
}

export function isAntigravityCallbackURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
    if (path !== '/oauth-callback') return false;
    return host === 'antigravity.google' || host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export function extractStateFromAuthURL(rawAuthURL: string): string {
  try {
    const parsed = new URL(String(rawAuthURL ?? '').trim());
    return (parsed.searchParams.get('state') ?? '').trim();
  } catch {
    return '';
  }
}

export const ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING = '反重力回调页未包含有效授权码';

export function parseAntigravityCallbackCode(
  callbackURL: string,
  pageText: string,
  expectedState: string,
): string {
  const parsed = new URL(String(callbackURL ?? '').trim());
  const { code } = parseCallbackURL(
    callbackURL,
    () => isAntigravityCallbackURL(callbackURL),
    '反重力',
  );
  const expState = String(expectedState ?? '').trim();
  const gotState = (parsed.searchParams.get('state') ?? '').trim();
  if (expState && gotState !== expState) {
    throw new Error(gotState ? '反重力 OAuth state 不一致' : '反重力 OAuth 回调缺少 state 参数');
  }
  if (code) return code;
  const match = AUTH_CODE_PATTERN.exec(pageText ?? '');
  if (match && match[0]) return match[0].trim();
  throw new Error(ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING);
}
