import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserFillFirst, type ControlNode } from '@am/compat';
import {
  appendLog,
  errorMessage,
  failedOutcome,
  getBrowserNode,
  markGoogleEnteredLoginFlow,
  requireAccountBinding,
  setGoogleRuntimeAccountPassword,
  setStateString,
  stateValue,
  STATE_DB_PASSWORD,
  STATE_VERIFIED_PASSWORD,
} from '../runtime.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  clickGooglePasswordNext,
  waitGoogleManualContinue,
  waitGoogleSelectorMounted,
} from './login_challenge_actions.ts';
import { GOOGLE_LOGIN_PAGE, GOOGLE_PASSWORD_INPUT_SELECTOR, waitGoogleLoginPage, type GoogleLoginPageProbe } from './login_page_probe.ts';
import { googleContinueActionLabel, googleLoginRouteOutcomeForNode } from './login_route.ts';
import { consumeSomethingWentWrongRetry, restartGoogleLoginToPassword } from './fill_identifier.ts';

export function submitGooglePassword(node: ControlNode, password: string): void {
  try {
    browserFillFirst(
      ['input[name="Passwd"]', 'input[type="password"]', 'input[autocomplete="current-password"]'],
      password,
      node,
    );
  } catch (err) {
    throw new Error(`填写 Google 密码失败: ${errorMessage(err)}`);
  }
  try {
    clickGooglePasswordNext(node);
  } catch (err) {
    throw new Error(`提交 Google 密码失败: ${errorMessage(err)}`);
  }
}

export function submitGooglePasswordWithFallback(
  node: ControlNode,
  primaryPassword: string,
): { probe: GoogleLoginPageProbe; page: string } {
  const pwd = primaryPassword.trim();
  submitGooglePassword(node, pwd);
  appendLog('info', 'Google 密码已填写并点击下一步。');
  let { probe, page } = waitGoogleLoginPage(node);
  if (page === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
    const fallbackPassword = stateValue(STATE_DB_PASSWORD);
    if (fallbackPassword && fallbackPassword !== pwd) {
      appendLog('warn', '任务配置的 Google 密码验证失败，尝试使用账号池已有密码重试。');
      submitGooglePassword(node, fallbackPassword);
      ({ probe, page } = waitGoogleLoginPage(node));
      if (
        page !== GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED &&
        page !== GOOGLE_LOGIN_PAGE.PASSWORD &&
        page !== GOOGLE_LOGIN_PAGE.IDENTIFIER &&
        page !== GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG
      ) {
        try {
          setGoogleRuntimeAccountPassword(fallbackPassword);
        } catch {
          // ignore
        }
        setStateString(STATE_VERIFIED_PASSWORD, fallbackPassword);
        appendLog('info', '已使用账号池已有密码通过验证。');
      }
      return { probe, page };
    }
    return { probe, page };
  }
  if (
    page !== GOOGLE_LOGIN_PAGE.IDENTIFIER &&
    page !== GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG &&
    pwd
  ) {
    setStateString(STATE_VERIFIED_PASSWORD, pwd);
  }
  return { probe, page };
}

export function executeFillPassword(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  const nodeId = String(req.nodeId ?? '').trim();
  const node = getBrowserNode();
  if (!node) return failedOutcome(new Error('Google 网站登录浏览器未初始化'));
  try {
    let { probe, page } = waitGoogleLoginPage(node);
    while (true) {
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
      if (page === GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG) {
        const retry = consumeSomethingWentWrongRetry();
        if (!retry.ok) {
          return failedOutcome(new Error(`Google 登录页持续出现临时异常（Something went wrong）: ${probe.url}`));
        }
        appendLog(
          'warn',
          `检测到 Google 密码页临时异常（Something went wrong），正在重新打开登录页并重新提交账号（第 ${retry.attempt}/2 次重试）。`,
        );
        ({ probe, page } = restartGoogleLoginToPassword(node));
        continue;
      }
      if (page !== GOOGLE_LOGIN_PAGE.PASSWORD || !probe.passwordInput) {
        if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER) {
          return failedOutcome(new Error(`Google 登录返回账号输入页面: ${probe.url}`));
        }
        if (page === GOOGLE_LOGIN_PAGE.PASSWORD) {
          return failedOutcome(new Error(`Google 密码输入框未就绪: ${probe.url}`));
        }
        return googleLoginRouteOutcomeForNode(nodeId, probe, page);
      }
      const binding = requireAccountBinding();
      const pwd = String(binding.account.password ?? '').trim();
      if (!pwd) {
        appendLog('warn', `Google 账号未保存密码，请在浏览器中填写后点击${googleContinueActionLabel(nodeId)}。`);
        waitGoogleManualContinue();
        ({ probe, page } = waitGoogleLoginPage(node));
        if (page === GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG) continue;
        if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
          return failedOutcome(new Error(`人工填写 Google 密码后未进入后续页面: ${probe.url}`));
        }
        return googleLoginRouteOutcomeForNode(nodeId, probe, page);
      }
      appendLog('info', '正在填写 Google 账号密码。');
      ({ probe, page } = submitGooglePasswordWithFallback(node, pwd));
      if (page === GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG) {
        const retry = consumeSomethingWentWrongRetry();
        if (!retry.ok) {
          return failedOutcome(new Error(`Google 登录页持续出现临时异常（Something went wrong）: ${probe.url}`));
        }
        appendLog(
          'warn',
          `提交 Google 密码后遇到临时异常（Something went wrong），正在重新打开登录页重试（第 ${retry.attempt}/2 次重试）。`,
        );
        ({ probe, page } = restartGoogleLoginToPassword(node));
        continue;
      }
      if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
        return failedOutcome(new Error(`提交 Google 密码后未进入后续页面: ${probe.url}`));
      }
      return googleLoginRouteOutcomeForNode(nodeId, probe, page);
    }
  } catch (err) {
    return failedOutcome(err);
  }
}
