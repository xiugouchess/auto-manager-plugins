import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserClick, browserQueryElements, runtimeSleep, type ControlNode } from '@am/compat';
import {
  ACCOUNT_RISK_STATUS_NORMAL,
  SIGNAL_ACCOUNT_SELECTION_REQUIRED,
  SIGNAL_OAUTH_CALLBACK_READY,
  SIGNAL_OAUTH_CONSENT_REQUIRED,
  SIGNAL_OAUTH_WARNING_REQUIRED,
} from '../contract.ts';
import { parseCallback } from '../oauth/oauth.ts';
import * as oauth from '../oauth/oauth.ts';
import {
  STATE_MANUAL_ADD_OAUTH_CODE,
  STATE_MANUAL_ADD_OAUTH_STATE,
  STATE_POST_LOGIN_FACE_SHOWN,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  googleManualAddInput,
  requireAccountBinding,
  requireBrowserNode,
  setGoogleRiskStatus,
  setStateString,
  stateValue,
  type RuntimeTask,
} from '../runtime.ts';
import { confirmGoogleIdentifier, selectGoogleAccount, waitGoogleKnownPageChangeWithRetry } from './account_chooser.ts';
import { waitAndClickGooglePrimaryOrFallback } from './account_chooser.ts';
import { submitGoogleIdentifier } from './fill_identifier.ts';
import { submitGooglePassword } from './fill_password.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  completeGoogleBirthdayInterstitial,
  dismissGoogleHomeAddress,
  dismissGooglePasskeyEnrollment,
  dismissGoogleProfilePicture,
  dismissGoogleRecoveryOptions,
  dismissGoogleSelfiePrecollection,
  firstPresentSelector,
  googleRuntimeRecoveryEmailValue,
  submitGoogleRecoveryEmail,
  tryGoogleTwoFA,
  trySelectGoogleAuthenticator,
  trySelectGoogleRecoveryEmail,
  waitGoogleManualContinue,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  googleLoginPageLabel,
  googlePhoneTerminalError,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  browserOAuthRouteOutcome as baseOAuthRouteOutcome,
  googleLoginRouteOutcome,
  googleLoginRouteOutcomeForNode,
} from './login_route.ts';
import { waitGoogleOAuthNavigationCommitted } from './maintenance.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { verifyGoogleLoginNewPhone, verifyGoogleOriginalOrBoundPhone } from './phone_verification.ts';

const GOOGLE_OAUTH_ACTION_SELECTOR = 'button, [role="button"], a';
const GOOGLE_OAUTH_APPROVE_BUTTON_SELECTOR = '#submit_approve_access button';
const GOOGLE_OAUTH_ID_CONTINUE_BUTTON_SELECTOR = 'div[jsname="xivUjb"] div[jsname="uRHG6"] button';

export function googleOAuthProceedPattern(): string {
  return '(?i)^\\s*((go to|continue to)\\b.*|(转至|转到|继续前往|ไปที่|ดำเนินการต่อไปยัง|移動|buka|lanjutkan ke|đi tới|tiếp tục tới).*)$';
}

export function googleOAuthConsentPattern(): string {
  return '(?i)^\\s*(continue|allow|sign in|继续|允许|登录|ลงชื่อเข้าใช้|ดำเนินการต่อ|อนุญาต|lanjutkan|izinkan|masuk|đăng nhập|tiếp tục|cho phép|ログイン|続行|許可|계속|허용|로그인|anmelden|weiter|zulassen|se connecter|continuer|autoriser|continuar|permitir|iniciar sesión|fazer login|продолжить|разрешить|войти)\\s*$';
}

function browserOAuthRouteOutcome(probe: GoogleLoginPageProbe, page: string): NodeOutcome {
  switch (page) {
    case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
      return { status: 'complete', signal: SIGNAL_ACCOUNT_SELECTION_REQUIRED };
    case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
      return { status: 'complete', signal: SIGNAL_OAUTH_WARNING_REQUIRED };
    case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
      return { status: 'complete', signal: SIGNAL_OAUTH_CONSENT_REQUIRED };
    case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
      return { status: 'complete', signal: SIGNAL_OAUTH_CALLBACK_READY };
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      return failedOutcome(new Error(`Google OAuth 授权触发扫码验证: ${probe.url}`));
    case GOOGLE_LOGIN_PAGE.COMPLETE:
      return failedOutcome(new Error('Google OAuth 授权页面返回网站首页，未完成授权'));
    default:
      return baseOAuthRouteOutcome(probe, page);
  }
}

function clickGoogleOAuthProceed(node: ControlNode): boolean {
  const pattern = googleOAuthProceedPattern();
  const els = browserQueryElements(
    { selector: GOOGLE_OAUTH_ACTION_SELECTOR, pattern, visibleOnly: true, enabledOnly: true, max: 1 },
    node,
  );
  if (els.length === 0) return false;
  browserClick({ selector: GOOGLE_OAUTH_ACTION_SELECTOR, pattern, method: 'dom' }, node);
  return true;
}

export function proceedGoogleOAuthWarning(node: ControlNode, before: GoogleLoginPageProbe): void {
  const clickWarning = (): void => {
    if (clickGoogleOAuthProceed(node)) return;
    try {
      browserClick(
        {
          selector: GOOGLE_OAUTH_ACTION_SELECTOR,
          pattern: '(?i)^\\s*(advanced|高级|ขั้นสูง|詳細|고급|lanjutan|nâng cao)\\s*$',
          method: 'dom',
        },
        node,
      );
    } catch (err) {
      throw new Error(`点击 Google OAuth 高级选项失败: ${errorMessage(err)}`);
    }
    try {
      browserClick(
        {
          selector: GOOGLE_OAUTH_ACTION_SELECTOR,
          pattern: googleOAuthProceedPattern(),
          method: 'dom',
        },
        node,
      );
    } catch (err) {
      throw new Error(`点击 Google OAuth 继续访问失败: ${errorMessage(err)}`);
    }
  };
  clickWarning();
  waitGoogleKnownPageChangeWithRetry(node, before, GOOGLE_LOGIN_PAGE.OAUTH_WARNING, clickWarning);
}

function ensureGoogleOAuthConsentCheckboxesChecked(node: ControlNode): void {
  const uncheckedSelectors = [
    'input[type="checkbox"]:not(:checked):not([disabled])',
    '[role="checkbox"][aria-checked="false"]:not([aria-disabled="true"])',
  ];
  for (let attempt = 0; attempt < 12; attempt++) {
    const els = browserQueryElements(
      { selectors: uncheckedSelectors, visibleOnly: true, enabledOnly: false, max: 10 },
      node,
    );
    let sel = firstPresentSelector(els, ...uncheckedSelectors);
    if (!sel) {
      try {
        const hiddenEls = browserQueryElements(
          {
            selectors: ['input[type="checkbox"]:not(:checked):not([disabled])'],
            visibleOnly: false,
            enabledOnly: true,
            max: 10,
          },
          node,
        );
        if (hiddenEls.length === 0) return;
        sel = 'input[type="checkbox"]:not(:checked):not([disabled])';
      } catch {
        return;
      }
    }
    if (attempt === 0) {
      appendLog('info', '检测到 Google OAuth 权限勾选框，正在勾选全部授权范围。');
    }
    try {
      browserClick({ selector: sel, method: 'dom' }, node);
    } catch (err) {
      throw new Error(`勾选 Google OAuth 权限复选框失败: ${errorMessage(err)}`);
    }
    runtimeSleep(200);
  }
}

export function continueGoogleOAuthConsent(node: ControlNode, before: GoogleLoginPageProbe): void {
  const consentPattern = googleOAuthConsentPattern();
  const clickConsent = (): void => {
    ensureGoogleOAuthConsentCheckboxesChecked(node);
    let clicked = false;
    try {
      clicked = waitAndClickGooglePrimaryOrFallback(
        node,
        [GOOGLE_OAUTH_APPROVE_BUTTON_SELECTOR, GOOGLE_OAUTH_ID_CONTINUE_BUTTON_SELECTOR],
        GOOGLE_OAUTH_ACTION_SELECTOR,
        consentPattern,
      );
    } catch (err) {
      throw new Error(`点击 Google OAuth 继续按钮失败: ${errorMessage(err)}`);
    }
    if (clicked) return;
    try {
      browserClick(
        {
          selector: 'button, [role="button"]',
          pattern:
            '(?i)^\\s*(scroll down|向下滚动|เลื่อนลง|下にスクロール|아래로 스크롤|gulir ke bawah|cuộn xuống)\\s*$',
          method: 'dom',
        },
        node,
      );
    } catch (scrollErr) {
      try {
        browserClick(
          { selector: GOOGLE_OAUTH_ACTION_SELECTOR, pattern: consentPattern, method: 'dom' },
          node,
        );
        return;
      } catch (directErr) {
        throw new Error(
          `点击 Google OAuth 继续按钮失败: ${errorMessage(directErr)}; scroll: ${errorMessage(scrollErr)}`,
        );
      }
    }
    let clickedAfterScroll = false;
    try {
      clickedAfterScroll = waitAndClickGooglePrimaryOrFallback(
        node,
        [GOOGLE_OAUTH_APPROVE_BUTTON_SELECTOR, GOOGLE_OAUTH_ID_CONTINUE_BUTTON_SELECTOR],
        GOOGLE_OAUTH_ACTION_SELECTOR,
        consentPattern,
      );
    } catch (err) {
      throw new Error(`点击 Google OAuth 继续按钮失败: ${errorMessage(err)}`);
    }
    if (!clickedAfterScroll) {
      try {
        browserClick(
          { selector: GOOGLE_OAUTH_ACTION_SELECTOR, pattern: consentPattern, method: 'dom' },
          node,
        );
      } catch (err) {
        throw new Error(`点击 Google OAuth 继续按钮失败: ${errorMessage(err)}`);
      }
    }
  };
  clickConsent();
  waitGoogleKnownPageChangeWithRetry(node, before, GOOGLE_LOGIN_PAGE.OAUTH_CONSENT, clickConsent);
}

function storeBrowserOAuthCallback(callbackURL: string, expectedState: string): void {
  const callback = parseCallback(callbackURL);
  if (callback.state !== expectedState.trim()) {
    throw new Error('回调 URL 的 state 与本次授权不一致,可能打开的是另一个任务的授权页');
  }
  setStateString(STATE_MANUAL_ADD_OAUTH_CODE, callback.code);
  appendLog('info', '已捕获 Google OAuth 回调。');
}

function processGoogleOAuthAuthorization(
  task: RuntimeTask,
  node: ControlNode,
  nodeId: string,
): NodeOutcome {
  const binding = requireAccountBinding();
  for (let attempts = 0; attempts < 12; attempts++) {
    const { probe, page } = waitGoogleLoginPage(node);
    switch (page) {
      case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
        selectGoogleAccount(node, binding.account.email);
        break;
      case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
        confirmGoogleIdentifier(node, probe, binding.account.email);
        break;
      case GOOGLE_LOGIN_PAGE.IDENTIFIER:
        submitGoogleIdentifier(node, binding.account.email);
        break;
      case GOOGLE_LOGIN_PAGE.PASSWORD: {
        const pwd = String(binding.account.password ?? '').trim();
        if (!pwd) {
          return failedOutcome(new Error('Google 账号未保存密码，OAuth 授权无法自动继续'));
        }
        submitGooglePassword(node, pwd);
        break;
      }
      case GOOGLE_LOGIN_PAGE.TWO_FA: {
        const twoFAResult = tryGoogleTwoFA(node, binding.account.email);
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
          break;
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
          return failedOutcome(new Error(twoFAResult.reason.trim() || 'Google 2FA 验证码连续验证被拒绝'));
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.ERROR) {
          return failedOutcome(new Error(twoFAResult.reason.trim() || '执行 Google 2FA 验证失败'));
        }
        appendLog('warn', 'OAuth 授权需要二步验证，请在浏览器中完成并点击“继续登录”。');
        if (twoFAResult.reason) {
          appendLog('warn', `自动获取 Google 验证码失败:${twoFAResult.reason}`);
        }
        waitGoogleManualContinue();
        break;
      }
      case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
        const recoveryEmail = googleRuntimeRecoveryEmailValue();
        if (!recoveryEmail) {
          return failedOutcome(new Error('Google OAuth 授权需要确认辅助邮箱，但账号未配置辅助邮箱'));
        }
        submitGoogleRecoveryEmail(node, recoveryEmail);
        appendLog('info', '已填写 Google 辅助邮箱并提交。');
        break;
      }
      case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
        solveGoogleHumanVerification(node, probe);
        break;
      case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
        appendLog('info', '检测到 Google 恢复信息确认页，正在跳过。');
        try {
          dismissGoogleRecoveryOptions(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`跳过 Google 恢复信息确认页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
        appendLog('info', '检测到 Google 家庭住址引导页，正在跳过。');
        try {
          dismissGoogleHomeAddress(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`跳过 Google 家庭住址引导页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
        appendLog('info', '检测到 Google 头像引导页，正在跳过。');
        try {
          dismissGoogleProfilePicture(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`跳过 Google 头像引导页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
        appendLog('info', '检测到 Google 通行密钥引导页，正在跳过。');
        try {
          dismissGooglePasskeyEnrollment(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`跳过 Google 通行密钥引导页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
        appendLog('info', '检测到 Google 自拍登录引导页，正在跳过。');
        try {
          dismissGoogleSelfiePrecollection(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`跳过 Google 自拍登录引导页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.BIRTHDAY:
        appendLog('info', '检测到 Google 生日信息补全页，正在填写并确认。');
        try {
          completeGoogleBirthdayInterstitial(node, probe);
        } catch (err) {
          return failedOutcome(new Error(`处理 Google 生日信息补全页失败: ${errorMessage(err)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
        return failedOutcome(
          new Error(`Google OAuth 授权手机验证触发限流（失败次数过多）: ${googlePhoneTerminalError(probe)}`),
        );
      case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        return failedOutcome(new Error('Google OAuth 授权需要邮箱验证'));
      case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
        if (!verifyGoogleOriginalOrBoundPhone(node, probe, page)) {
          return failedOutcome(new Error(`Google OAuth 授权需要人工完成${googleLoginPageLabel(page)}`));
        }
        break;
      case GOOGLE_LOGIN_PAGE.NEW_PHONE:
        if (!verifyGoogleLoginNewPhone(task, node)) {
          return failedOutcome(new Error('Google OAuth 授权需要人工完成新手机号验证'));
        }
        break;
      case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
      case GOOGLE_LOGIN_PAGE.SELECTION: {
        let selected = false;
        let selErr: unknown = null;
        try {
          selected = trySelectGoogleAuthenticator(node, page);
        } catch (err) {
          selErr = err;
        }
        if (!selected) {
          const recoveryEmail = googleRuntimeRecoveryEmailValue();
          if (recoveryEmail) {
            let currentPage: string = page;
            try {
              currentPage = waitGoogleLoginPage(node).page;
            } catch {
              // keep page
            }
            if (currentPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) {
              selected = true;
            } else if (trySelectGoogleRecoveryEmail(node, currentPage)) {
              selected = true;
            }
          }
        }
        if (!selected) {
          if (selErr) return failedOutcome(selErr);
          return failedOutcome(new Error(`Google OAuth 授权需要人工完成${googleLoginPageLabel(page)}`));
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
      case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
      case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
      case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
        return failedOutcome(new Error(`Google OAuth 授权需要人工完成${googleLoginPageLabel(page)}`));
      default:
        return googleLoginRouteOutcomeForNode(nodeId, probe, page);
    }
  }
  return failedOutcome(new Error('Google OAuth 授权验证步骤超过上限'));
}

export function executeOAuthOpenAuthorization(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const account = googleManualAddInput(task);
    const state = stateValue(STATE_MANUAL_ADD_OAUTH_STATE);
    if (!state) {
      return failedOutcome(new Error('本次授权的 state 丢失'));
    }
    const authURL = oauth.authURL(account.clientID ?? '', state);
    appendLog('info', '正在打开 Google OAuth 授权页面。');
    try {
      openGoogleURLWithNetworkProtocolRetry(node, authURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google OAuth 授权页面失败: ${errorMessage(err)}`));
    }
    waitGoogleOAuthNavigationCommitted(node);
    const { probe, page } = waitGoogleLoginPage(node);
    if (page === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
      return browserOAuthRouteOutcome(probe, page);
    }
    return processGoogleOAuthAuthorization(task, node, String(req.nodeId ?? ''));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOAuthChooseAccount(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const binding = requireAccountBinding();
    const { page } = waitGoogleLoginPage(node);
    if (page === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
      appendLog('info', `Google OAuth 需要选择账号，正在选择:${binding.account.email}。`);
      selectGoogleAccount(node, binding.account.email);
    }
    return processGoogleOAuthAuthorization(task, node, String(req.nodeId ?? ''));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOAuthWarning(_req: NodeRequest): NodeOutcome {
  try {
    const node = requireBrowserNode();
    const first = waitGoogleLoginPage(node);
    if (first.page !== GOOGLE_LOGIN_PAGE.OAUTH_WARNING) {
      return browserOAuthRouteOutcome(first.probe, first.page);
    }
    appendLog('info', 'Google OAuth 出现未验证应用提示，正在继续。');
    proceedGoogleOAuthWarning(node, first.probe);
    const next = waitGoogleLoginPage(node);
    return browserOAuthRouteOutcome(next.probe, next.page);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOAuthConsent(_req: NodeRequest): NodeOutcome {
  try {
    const node = requireBrowserNode();
    const first = waitGoogleLoginPage(node);
    if (first.page !== GOOGLE_LOGIN_PAGE.OAUTH_CONSENT) {
      return browserOAuthRouteOutcome(first.probe, first.page);
    }
    appendLog('info', 'Google OAuth 授权确认页已打开，正在继续。');
    continueGoogleOAuthConsent(node, first.probe);
    const next = waitGoogleLoginPage(node);
    return browserOAuthRouteOutcome(next.probe, next.page);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOAuthCallback(_req: NodeRequest): NodeOutcome {
  try {
    const node = requireBrowserNode();
    const { probe, page } = waitGoogleLoginPage(node);
    if (page !== GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK) {
      return failedOutcome(new Error(`Google OAuth 尚未进入回调页面: ${probe.url}`));
    }
    const state = stateValue(STATE_MANUAL_ADD_OAUTH_STATE);
    if (!state) {
      return failedOutcome(new Error('本次授权的 state 丢失'));
    }
    storeBrowserOAuthCallback(probe.url, state);
    if (stateValue(STATE_POST_LOGIN_FACE_SHOWN) === 'true') {
      setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
      setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');
    }
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export { googleLoginRouteOutcome };
