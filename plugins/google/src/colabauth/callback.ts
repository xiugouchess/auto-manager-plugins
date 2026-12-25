import { extractStateFromAuthURL } from '../antigravity/callback.ts';

const COLAB_CALLBACK_HOST = 'sdk.cloud.google.com';
const COLAB_CALLBACK_PATH = '/applicationdefaultauthcode.html';
const AUTH_CODE_PATTERN = /4\/[A-Za-z0-9._~/-]{20,512}/;

export const ERR_COLAB_CALLBACK_CODE_PENDING = 'Colab 回调页未包含有效授权码';

export { extractStateFromAuthURL };

export function isColabCallbackURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
    return host === COLAB_CALLBACK_HOST && path === COLAB_CALLBACK_PATH;
  } catch {
    return false;
  }
}

export function parseColabCallbackCode(
  callbackURL: string,
  pageText: string,
  expectedState: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(String(callbackURL ?? '').trim());
  } catch (err) {
    throw new Error(`解析 Colab 回调地址失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isColabCallbackURL(callbackURL)) {
    throw new Error(`当前页面不是 Colab OAuth 回调页: ${String(callbackURL ?? '').trim()}`);
  }
  const q = parsed.searchParams;
  const oauthErr = (q.get('error') ?? '').trim();
  if (oauthErr) {
    const desc = (q.get('error_description') ?? '').trim();
    throw new Error(
      desc ? `Google Colab 授权被拒绝: ${oauthErr} (${desc})` : `Google Colab 授权被拒绝: ${oauthErr}`,
    );
  }
  const expState = String(expectedState ?? '').trim();
  const gotState = (q.get('state') ?? '').trim();
  if (expState && gotState !== expState) {
    throw new Error(gotState ? 'Colab OAuth state 不一致' : 'Colab OAuth 回调缺少 state 参数');
  }
  const code = (q.get('code') ?? '').trim();
  if (code) return code;
  const match = AUTH_CODE_PATTERN.exec(pageText ?? '');
  if (match && match[0]) return match[0].trim();
  throw new Error(ERR_COLAB_CALLBACK_CODE_PENDING);
}
