import {
  browserFramesInspect,
  browserGetHTML,
  browserPageFetch,
  browserQueryElements,
  browserSolveRecaptchaV2,
  type ControlNode,
} from '@am/compat';
import { appendLog, errorMessage } from '../runtime.ts';
import {
  GOOGLE_CHALLENGE_OPTION_SELECTOR,
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  probeGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { getGoogleBrowserState, type NavRetryFlag } from './navigation_error.ts';
import { BROWSER_TRANSITION_PENDING, BROWSER_TRANSITION_REACHED, runBrowserTransition } from './transition.ts';
import { browserClick } from '@am/compat';

const GOOGLE_LOGIN_HTML_MAX_LENGTH = 2 << 20;
const GOOGLE_RECAPTCHA_SITEKEY_WAIT_TIMEOUT_MS = 30_000;
const GOOGLE_RECAPTCHA_SITEKEY_POLL_INTERVAL_MS = 500;
const GOOGLE_RECAPTCHA_HTML_POLL_INTERVAL_MS = 2_000;

const RECAPTCHA_SITEKEY_PATTERNS = [
  /data-sitekey\s*=\s*["']([^"']+)["']/i,
  /sitekey\s*[:=]\s*["']([^"']+)["']/i,
  /["'](?:site[_-]?key|k)["']\s*[:=]\s*["']([^"']+)["']/i,
  /[?&]k=([A-Za-z0-9_-]{10,})/i,
];

export function isGoogleImageTextCaptchaHTML(htmlSource: string): boolean {
  const lower = String(htmlSource ?? '').toLowerCase();
  const hasImageCaptcha =
    lower.includes('id="captchaimg"') ||
    lower.includes("id='captchaimg'") ||
    lower.includes('name="ca"') ||
    lower.includes("name='ca'");
  if (!hasImageCaptcha) return false;
  return (
    !lower.includes('recaptcha/api2') &&
    !lower.includes('recaptcha/enterprise') &&
    !lower.includes('g-recaptcha')
  );
}

export function normalizeGoogleRecaptchaSource(source: string): string {
  return String(source ?? '')
    .trim()
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\\\\u0026/g, '&')
    .replace(/\\\\u003d/g, '=')
    .replace(/\\\\x26/g, '&')
    .replace(/\\\\x3d/g, '=')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/g, '=')
    .replace(/\\x26/g, '&')
    .replace(/\\x3d/g, '=')
    .replace(/\\"/g, '"')
    .replace(/\\\//g, '/');
}

export function extractGoogleRecaptchaSiteKey(source: string): string {
  const normalized = normalizeGoogleRecaptchaSource(source);
  for (const pattern of RECAPTCHA_SITEKEY_PATTERNS) {
    const m = pattern.exec(normalized);
    if (m && m[1]?.trim()) {
      return m[1].trim();
    }
  }
  return '';
}

function inspectGoogleRecaptchaFrames(node: ControlNode): { siteKey: string; frameURLs: string[] } {
  const frameURLs: string[] = [];
  const seen = new Set<string>();
  for (const hostname of ['google.com', 'recaptcha.net']) {
    try {
      const res = browserFramesInspect(
        {
          hostname,
          includeSubdomains: true,
          selectors: ['iframe[src*="recaptcha" i]'],
        },
        node,
      );
      const frames = Array.isArray(res.frames) ? (res.frames as Array<{ url?: string }>) : [];
      for (const frame of frames) {
        const frameURL = String(frame.url ?? '').trim();
        if (frameURL && !seen.has(frameURL)) {
          seen.add(frameURL);
          frameURLs.push(frameURL);
        }
        const key = extractGoogleRecaptchaSiteKey(frameURL);
        if (key) return { siteKey: key, frameURLs };
      }
    } catch {
      // continue checking other hostnames
    }
  }
  return { siteKey: '', frameURLs };
}

function fetchGoogleRecaptchaSiteKeyOnce(
  node: ControlNode,
  targetURL: string,
  fetched: Set<string>,
): string {
  const clean = String(targetURL ?? '').trim();
  if (!clean || fetched.has(clean)) return '';
  const lower = clean.toLowerCase();
  if (lower.includes('/_/bscframe') || lower.startsWith('about:')) {
    fetched.add(clean);
    return '';
  }
  fetched.add(clean);
  try {
    const doc = browserPageFetch(
      { url: clean, credentials: 'include', maxTextLength: GOOGLE_LOGIN_HTML_MAX_LENGTH },
      node,
    );
    return extractGoogleRecaptchaSiteKey(String(doc.text ?? ''));
  } catch {
    return '';
  }
}

export function waitGoogleRecaptchaSiteKey(
  node: ControlNode,
  beforeURL: string,
): { siteKey: string; leftChallenge: boolean; htmlLen: number; frameURLs: string[] } {
  interface SiteKeyObs {
    siteKey: string;
    leftChallenge: boolean;
    htmlLen: number;
    frameURLs: string[];
  }
  const navRefreshed: NavRetryFlag = { retried: false };
  const fetchedURLs = new Set<string>();
  let lastHtmlAt = 0;
  let lastObs: SiteKeyObs = { siteKey: '', leftChallenge: false, htmlLen: 0, frameURLs: [] };

  const res = runBrowserTransition<SiteKeyObs>(
    {
      timeoutMs: GOOGLE_RECAPTCHA_SITEKEY_WAIT_TIMEOUT_MS,
      pollIntervalMs: GOOGLE_RECAPTCHA_SITEKEY_POLL_INTERVAL_MS,
    },
    null,
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      if (String(state.pendingUrl ?? '').trim() === '') {
        const curURL = String(state.url ?? '').trim();
        if (
          curURL &&
          beforeURL.toLowerCase().includes('/challenge/recaptcha') &&
          !curURL.toLowerCase().includes('/challenge/recaptcha') &&
          curURL.toLowerCase() !== 'about:blank'
        ) {
          lastObs = { siteKey: '', leftChallenge: true, htmlLen: lastObs.htmlLen, frameURLs: lastObs.frameURLs };
          return lastObs;
        }
      }
      const frameCheck = inspectGoogleRecaptchaFrames(node);
      if (frameCheck.siteKey) {
        lastObs = {
          siteKey: frameCheck.siteKey,
          leftChallenge: false,
          htmlLen: lastObs.htmlLen,
          frameURLs: frameCheck.frameURLs,
        };
        return lastObs;
      }

      const now = Date.now();
      let htmlLen = lastObs.htmlLen;
      if (lastHtmlAt === 0 || now - lastHtmlAt >= GOOGLE_RECAPTCHA_HTML_POLL_INTERVAL_MS) {
        let html = '';
        let pageURL = String(state.url ?? '').trim();
        try {
          html = browserGetHTML(GOOGLE_LOGIN_HTML_MAX_LENGTH, node);
        } catch (err) {
          throw new Error(`读取 Google 人机验证页面失败: ${errorMessage(err)}`);
        }
        lastHtmlAt = now;
        htmlLen = html.length;
        const fromHtml = extractGoogleRecaptchaSiteKey(html);
        if (fromHtml) {
          lastObs = { siteKey: fromHtml, leftChallenge: false, htmlLen, frameURLs: frameCheck.frameURLs };
          return lastObs;
        }
        if (frameCheck.frameURLs.length === 0 && isGoogleImageTextCaptchaHTML(html)) {
          throw new Error('Google 登录触发图片文字验证码（非 reCAPTCHA v2，暂不支持自动识别）');
        }
        const fromPageFetch = fetchGoogleRecaptchaSiteKeyOnce(node, pageURL, fetchedURLs);
        if (fromPageFetch) {
          lastObs = { siteKey: fromPageFetch, leftChallenge: false, htmlLen, frameURLs: frameCheck.frameURLs };
          return lastObs;
        }
      }

      for (const frameURL of frameCheck.frameURLs) {
        const key = fetchGoogleRecaptchaSiteKeyOnce(node, frameURL, fetchedURLs);
        if (key) {
          lastObs = { siteKey: key, leftChallenge: false, htmlLen, frameURLs: frameCheck.frameURLs };
          return lastObs;
        }
      }
      lastObs = { siteKey: '', leftChallenge: false, htmlLen, frameURLs: frameCheck.frameURLs };
      return lastObs;
    },
    (obs) => (obs.siteKey || obs.leftChallenge ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  void res;
  return lastObs;
}

export function solveGoogleHumanVerification(node: ControlNode, before: GoogleLoginPageProbe): void {
  const { siteKey, leftChallenge, htmlLen, frameURLs } = waitGoogleRecaptchaSiteKey(node, before.url);
  if (leftChallenge) {
    appendLog('info', '等待 reCAPTCHA 挂载期间页面已跳转离开人机验证，继续检查下一阶段。');
    return;
  }
  if (!siteKey) {
    throw new Error(
      `未能从 Google 人机验证页面解析 reCAPTCHA sitekey (HTML长度:${htmlLen}, frame:${frameURLs.join(' | ')})`,
    );
  }
  let result: Record<string, unknown> = {};
  let pageChanged = false;
  try {
    result = browserSolveRecaptchaV2(
      {
        siteKey,
        pageMode: 'current_page',
        pageUrl: before.url.trim(),
        timeoutMs: 600_000,
      },
      {},
      node,
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (errMsg.toLowerCase().includes('captcha page changed during verification')) {
      pageChanged = true;
    } else {
      throw new Error(`完成 Google 人机验证失败: ${errMsg}`);
    }
  }
  const completionReason = String(result.completionReason ?? '').trim();
  const token = String(result.token ?? '').trim();
  if (pageChanged) {
    appendLog('info', 'Google 人机验证点击后页面已自动跳转，正在检查登录下一阶段。');
  } else if (completionReason !== 'token' && !token) {
    const rejectReason = String(result.rejectReason ?? '').trim();
    const detail = [completionReason, rejectReason, String(result.message ?? '').trim()]
      .filter(Boolean)
      .join(': ');
    throw new Error(`完成 Google 人机验证失败: ${detail || '验证码未完成'}`);
  }

  waitGoogleLoginURLChangeSimple(node, before.url);
  const after = waitGooglePageAfterChallenge(node);
  if (
    after.page === GOOGLE_LOGIN_PAGE.HUMAN_VERIFY ||
    after.page === GOOGLE_LOGIN_PAGE.IDENTIFIER ||
    after.page === GOOGLE_LOGIN_PAGE.UNKNOWN
  ) {
    throw new Error(`Google 人机验证完成后仍未进入登录下一阶段: ${after.probe.url}`);
  }
}

function waitGoogleLoginURLChangeSimple(node: ControlNode, previousURL: string): string {
  const prev = previousURL.trim();
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => String(getGoogleBrowserState(node).url ?? '').trim(),
    (cur) => (cur && cur !== prev ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched) {
    throw new Error(`Google 人机验证完成后未进入下一页面: 等待 Google 登录页面从 ${prev} 跳转超时`);
  }
  return res.observation;
}

function waitGooglePageAfterChallenge(node: ControlNode): { probe: GoogleLoginPageProbe; page: string } {
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 250 },
    null,
    () => probeGoogleLoginPage(node),
    (probe) =>
      classifyGoogleLoginPage(probe) !== GOOGLE_LOGIN_PAGE.UNKNOWN
        ? BROWSER_TRANSITION_REACHED
        : BROWSER_TRANSITION_PENDING,
  );
  return { probe: res.observation, page: classifyGoogleLoginPage(res.observation) };
}

export function skipGoogleFaceVerification(
  node: ControlNode,
  before: GoogleLoginPageProbe,
): { probe: GoogleLoginPageProbe; page: string } {
  try {
    browserClick(
      {
        selector: GOOGLE_CHALLENGE_OPTION_SELECTOR,
        pattern: '(?i)^\\s*(not now|现在不要|暂不|以后再说)\\s*$',
        method: 'dom',
      },
      node,
    );
  } catch (err) {
    throw new Error(`点击 Google 人脸验证“Not now”失败: ${errorMessage(err)}`);
  }
  const beforeClass = classifyGoogleLoginPage(before);
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => probeGoogleLoginPage(node),
    (probe) => {
      const p = classifyGoogleLoginPage(probe);
      if (
        p !== GOOGLE_LOGIN_PAGE.FACE_VERIFICATION &&
        p !== GOOGLE_LOGIN_PAGE.UNKNOWN &&
        (p !== beforeClass || probe.url.trim() !== before.url.trim())
      ) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const p = classifyGoogleLoginPage(res.observation);
  if (!res.matched) {
    throw new Error('点击 Google 人脸验证“Not now”后未进入可识别页面');
  }
  return { probe: res.observation, page: p };
}

export function waitGooglePostLoginFacePage(
  node: ControlNode,
): { probe: GoogleLoginPageProbe; page: string } {
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => probeGoogleLoginPage(node),
    (probe) => {
      const page = classifyGoogleLoginPage(probe);
      if (
        page === GOOGLE_LOGIN_PAGE.FACE_VERIFICATION ||
        page === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT ||
        page === GOOGLE_LOGIN_PAGE.COMPLETE ||
        page === GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT
      ) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const page = classifyGoogleLoginPage(res.observation);
  if (!res.matched) {
    throw new Error('等待 Google 登录后人脸验证页面超时');
  }
  return { probe: res.observation, page };
}

export { browserQueryElements };
