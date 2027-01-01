import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserClick, browserFillFirst, browserGetState, browserQueryElements, type ControlNode } from '@am/compat';
import {
  appendLog,
  errorMessage,
  failedOutcome,
  getBrowserNode,
  getStateString,
  markGoogleEnteredLoginFlow,
  requireAccountBinding,
  setStateString,
  STATE_SOMETHING_WENT_WRONG_RETRIES,
} from '../runtime.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import { hasVisibleGoogleElementSafe, queryGoogleChallengeErrorMessage, waitGoogleSelectorMounted } from './login_challenge_actions.ts';
import {
  GOOGLE_ACTIVE_SPINNER_SELECTOR,
  GOOGLE_CHALLENGE_ERROR_SELECTOR,
  GOOGLE_HUMAN_VERIFY_SELECTOR,
  GOOGLE_IDENTIFIER_INPUT_SELECTOR,
  GOOGLE_LOGIN_PAGE,
  GOOGLE_PASSWORD_INPUT_SELECTOR,
  containsAny,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { googleLoginRouteOutcomeForNode } from './login_route.ts';
import { getGoogleBrowserState, openGoogleURLWithNetworkProtocolRetry, type NavRetryFlag } from './navigation_error.ts';
import { googleBrowserLoginURL } from './open_login_page.ts';
import { confirmGoogleIdentifierAndWait, selectGoogleAccountAndWait } from './account_chooser.ts';
import { BROWSER_TRANSITION_PENDING, BROWSER_TRANSITION_REACHED, runBrowserTransition } from './transition.ts';

const GOOGLE_IDENTIFIER_REJECTED_SELECTOR = '#identifierId[aria-invalid="true"], input[name="identifier"][aria-invalid="true"]';
const GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT = 1;
const GOOGLE_IDENTIFIER_STALE_ERROR_GUARD_MS = 2_000;
export const GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT = 2;

export function isGoogleEmptyIdentifierError(errText: string): boolean {
  return containsAny(
    String(errText ?? '').trim().toLowerCase(),
    'enter an email or phone number',
    '请输入电子邮件地址或电话号码',
    '請輸入電子郵件地址或電話號碼',
    'メールアドレスまたは電話番号を入力',
    '이메일 또는 휴대전화 번호를 입력',
    'ป้อนอีเมลหรือหมายเลขโทรศัพท์',
    'masukkan email atau nomor telepon',
    'nhập email hoặc số điện thoại',
  );
}

export function consumeSomethingWentWrongRetry(): { attempt: number; ok: boolean } {
  const raw = getStateString(STATE_SOMETHING_WENT_WRONG_RETRIES).trim();
  const parsed = Number.parseInt(raw, 10);
  const used = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  if (used >= GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT) {
    return { attempt: used, ok: false };
  }
  const next = used + 1;
  setStateString(STATE_SOMETHING_WENT_WRONG_RETRIES, String(next));
  return { attempt: next, ok: true };
}

export function restartGoogleLoginToPassword(node: ControlNode): { probe: GoogleLoginPageProbe; page: string } {
  const binding = requireAccountBinding();
  try {
    openGoogleURLWithNetworkProtocolRetry(node, googleBrowserLoginURL());
  } catch (err) {
    throw new Error(`重新打开 Google 登录页失败: ${errorMessage(err)}`);
  }
  let { probe, page } = waitGoogleLoginPage(node);
  if (page === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
    ({ probe, page } = selectGoogleAccountAndWait(node, probe, String(binding.account.email ?? '')));
  }
  if (page === GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER) {
    ({ probe, page } = confirmGoogleIdentifierAndWait(node, probe, String(binding.account.email ?? '')));
  }
  if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER) {
    submitGoogleIdentifier(node, String(binding.account.email ?? ''));
    ({ probe, page } = waitGoogleLoginPage(node));
  }
  while (page === GOOGLE_LOGIN_PAGE.HUMAN_VERIFY) {
    solveGoogleHumanVerification(node, probe);
    ({ probe, page } = waitGoogleLoginPage(node));
  }
  if (page === GOOGLE_LOGIN_PAGE.PASSWORD && !probe.passwordInput) {
    try {
      waitGoogleSelectorMounted(node, GOOGLE_PASSWORD_INPUT_SELECTOR);
    } catch {
      // ignore
    }
    ({ probe, page } = waitGoogleLoginPage(node));
  }
  return { probe, page };
}

export function submitGoogleIdentifier(node: ControlNode, email: string): void {
  for (let attempt = 0; attempt <= GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT; attempt++) {
    const { emptyRejected, err } = submitGoogleIdentifierOnce(node, email, attempt > 0);
    if (!err) return;
    if (emptyRejected && attempt < GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT) {
      appendLog('warn', 'Google 账号输入框提交为空，正在重新填写账号并点击下一步。');
      continue;
    }
    throw err;
  }
}

function submitGoogleIdentifierOnce(
  node: ControlNode,
  email: string,
  checkStaleInvalid: boolean,
): { emptyRejected: boolean; err: Error | null } {
  const state = browserGetState(node);
  const previousURL = String(state.url ?? '').trim();
  const clickNext = () => {
    try {
      browserClick({ selector: '#identifierNext button', method: 'dom' }, node);
    } catch {
      browserClick(
        {
          selector: 'button, [role="button"]',
          pattern:
            '(?i)^\\s*(next|下一步|继续|次へ|ถัดไป|ดำเนินการต่อ|berikutnya|lanjutkan|tiếp theo|tiếp tục|다음)\\s*$',
          method: 'dom',
        },
        node,
      );
    }
  };

  browserFillFirst(
    ['#identifierId', 'input[name="identifier"]', 'input[type="email"]', 'input[autocomplete="username"]'],
    email,
    node,
  );
  const wasInvalid = checkStaleInvalid ? hasVisibleGoogleElementSafe(node, GOOGLE_IDENTIFIER_REJECTED_SELECTOR) : false;
  clickNext();
  const submittedAt = Date.now();

  interface IdentifierObs {
    url: string;
    pending: boolean;
    identifierInput: boolean;
    nextStage: boolean;
    spinner: boolean;
    rejected: boolean;
    errText: string;
  }
  const navRefreshed: NavRetryFlag = { retried: false };
  let emptyRejected = false;
  let terminalErr: Error | null = null;

  const transition = runBrowserTransition<IdentifierObs>(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => {
      const cur = getGoogleBrowserState(node, navRefreshed);
      const obs: IdentifierObs = {
        url: String(cur.url ?? '').trim(),
        pending: String(cur.pendingUrl ?? '').trim() !== '',
        identifierInput: false,
        nextStage: false,
        spinner: false,
        rejected: false,
        errText: '',
      };
      if (obs.pending || (obs.url && obs.url !== previousURL)) return obs;
      try {
        const els = browserQueryElements(
          {
            selectors: [
              GOOGLE_IDENTIFIER_INPUT_SELECTOR,
              GOOGLE_PASSWORD_INPUT_SELECTOR,
              GOOGLE_HUMAN_VERIFY_SELECTOR,
              GOOGLE_ACTIVE_SPINNER_SELECTOR,
              GOOGLE_IDENTIFIER_REJECTED_SELECTOR,
              GOOGLE_CHALLENGE_ERROR_SELECTOR,
            ],
            visibleOnly: true,
            enabledOnly: false,
            max: 10,
          },
          node,
        );
        for (const el of els) {
          switch (el.selector) {
            case GOOGLE_IDENTIFIER_INPUT_SELECTOR:
              if (el.enabled) obs.identifierInput = true;
              break;
            case GOOGLE_PASSWORD_INPUT_SELECTOR:
            case GOOGLE_HUMAN_VERIFY_SELECTOR:
              obs.nextStage = true;
              break;
            case GOOGLE_ACTIVE_SPINNER_SELECTOR:
              obs.spinner = true;
              break;
            case GOOGLE_IDENTIFIER_REJECTED_SELECTOR:
              obs.rejected = true;
              break;
            case GOOGLE_CHALLENGE_ERROR_SELECTOR: {
              const msg = String(el.text ?? '').trim();
              if (msg && !obs.errText) obs.errText = msg;
              break;
            }
          }
        }
      } catch {
        // retry on next tick
      }
      return obs;
    },
    (obs) => {
      if (obs.pending || obs.nextStage || (obs.url && obs.url !== previousURL)) {
        return BROWSER_TRANSITION_REACHED;
      }
      if (!obs.spinner && (obs.rejected || obs.errText)) {
        if (wasInvalid && Date.now() - submittedAt < GOOGLE_IDENTIFIER_STALE_ERROR_GUARD_MS) {
          return BROWSER_TRANSITION_PENDING;
        }
        if (obs.errText) {
          if (isGoogleEmptyIdentifierError(obs.errText)) emptyRejected = true;
          terminalErr = new Error(`提交 Google 账号被拒绝: ${obs.errText}`);
        } else {
          terminalErr = new Error('提交 Google 账号被拒绝（账号无效或不存在）');
        }
        return BROWSER_TRANSITION_REACHED;
      }
      if (!obs.identifierInput) return BROWSER_TRANSITION_REACHED;
      return BROWSER_TRANSITION_PENDING;
    },
  );
  if (terminalErr) return { emptyRejected, err: terminalErr };
  if (!transition.matched) {
    const currentURL = transition.observation.url.trim() || previousURL;
    return {
      emptyRejected: false,
      err: new Error(`提交 Google 账号后仍停留在账号输入页面: ${currentURL}`),
    };
  }
  return { emptyRejected: false, err: null };
}

export function executeFillIdentifier(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  const nodeId = String(req.nodeId ?? '').trim();
  const node = getBrowserNode();
  if (!node) return failedOutcome(new Error('Google 网站登录浏览器未初始化'));
  let binding;
  try {
    binding = requireAccountBinding();
  } catch (err) {
    return failedOutcome(err);
  }
  appendLog('info', '正在填写 Google 账号。');
  try {
    submitGoogleIdentifier(node, String(binding.account.email ?? ''));
  } catch (err) {
    return failedOutcome(err);
  }
  appendLog('info', 'Google 账号已填写并点击下一步。');
  try {
    let { probe, page } = waitGoogleLoginPage(node);
    while (true) {
      if (page === GOOGLE_LOGIN_PAGE.HUMAN_VERIFY) {
        solveGoogleHumanVerification(node, probe);
        ({ probe, page } = waitGoogleLoginPage(node));
        continue;
      }
      if (page === GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG) {
        const retry = consumeSomethingWentWrongRetry();
        if (!retry.ok) {
          return failedOutcome(new Error(`Google 登录页持续出现临时异常（Something went wrong）: ${probe.url}`));
        }
        appendLog(
          'warn',
          `提交 Google 账号后遇到临时异常（Something went wrong），正在重新打开登录页重试（第 ${retry.attempt}/${GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT} 次重试）。`,
        );
        ({ probe, page } = restartGoogleLoginToPassword(node));
        continue;
      }
      if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER) {
        return failedOutcome(new Error(`提交 Google 账号后仍停留在账号输入页面: ${probe.url}`));
      }
      return googleLoginRouteOutcomeForNode(nodeId, probe, page);
    }
  } catch (err) {
    return failedOutcome(err);
  }
}

export { queryGoogleChallengeErrorMessage };
