import type { NodeOutcome } from '@am/sdk';
import {
  NODE_OAUTH_CALLBACK,
  NODE_OAUTH_CHOOSE_ACCOUNT,
  NODE_OAUTH_CONSENT,
  NODE_OAUTH_OPEN_AUTHORIZATION,
  NODE_OAUTH_WARNING,
  SIGNAL_ACCOUNT_SELECTION_REQUIRED,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_OAUTH_CALLBACK_READY,
  SIGNAL_OAUTH_CONSENT_REQUIRED,
  SIGNAL_OAUTH_WARNING_REQUIRED,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
} from '../contract.ts';
import {
  GOOGLE_ERROR_CODE,
  failedOutcome,
  googleErrorWithCode,
  googleFailedOutcome,
  stateValue,
  STATE_APPEAL_CONTACT_DOMAIN,
  STATE_QR_SWITCH_HK_PROXY,
} from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  googleQRCodeHasAlternateOption,
  isGoogleInsecureBrowserRejected,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';

export function browserOAuthRouteOutcome(probe: GoogleLoginPageProbe, page: string): NodeOutcome {
  let signal = '';
  switch (page) {
    case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
      signal = SIGNAL_ACCOUNT_SELECTION_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
      signal = SIGNAL_OAUTH_WARNING_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
      signal = SIGNAL_OAUTH_CONSENT_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
      signal = SIGNAL_OAUTH_CALLBACK_READY;
      break;
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      return failedOutcome(new Error(`Google OAuth 授权触发扫码验证: ${probe.url}`));
    case GOOGLE_LOGIN_PAGE.COMPLETE:
      return failedOutcome(new Error('Google OAuth 授权页面返回网站首页，未完成授权'));
    default:
      return googleLoginRouteOutcome(probe, page);
  }
  return { status: 'complete', signal };
}

export function googleLoginRouteOutcome(probe: GoogleLoginPageProbe, page: string): NodeOutcome {
  let signal = '';
  switch (page) {
    case GOOGLE_LOGIN_PAGE.IDENTIFIER:
      signal = SIGNAL_IDENTIFIER_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.PASSWORD:
      signal = SIGNAL_PASSWORD_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.TWO_FA:
    case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
    case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
    case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
    case GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE:
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
    case GOOGLE_LOGIN_PAGE.BIRTHDAY:
    case GOOGLE_LOGIN_PAGE.NEW_PHONE:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
    case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
    case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
    case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
    case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
    case GOOGLE_LOGIN_PAGE.SELECTION:
    case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
    case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
      signal = SIGNAL_TWO_FACTOR_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      return googleFailedOutcome(
        googleErrorWithCode(GOOGLE_ERROR_CODE.FACE_VERIFICATION_REQUIRED, 'Google 登录需要人脸识别'),
      );
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      if (googleQRCodeHasAlternateOption(probe) || stateValue(STATE_QR_SWITCH_HK_PROXY) === 'true') {
        signal = SIGNAL_TWO_FACTOR_REQUIRED;
      } else {
        return googleFailedOutcome(
          googleErrorWithCode(
            GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED,
            `Google 登录触发登录风控（仅支持扫码验证）: ${probe.url}`,
          ),
        );
      }
      break;
    case GOOGLE_LOGIN_PAGE.COMPLETE:
    case GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT:
      signal = SIGNAL_LOGGED_IN;
      break;
    case GOOGLE_LOGIN_PAGE.INVALID:
      return googleFailedOutcome(
        googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_INVALID, 'Google 账号不存在或已失效'),
      );
    case GOOGLE_LOGIN_PAGE.DISABLED:
      if (stateValue(STATE_APPEAL_CONTACT_DOMAIN) !== '') {
        signal = SIGNAL_TWO_FACTOR_REQUIRED;
      } else {
        return googleFailedOutcome(
          googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_BANNED, 'Google 账号已被封禁'),
        );
      }
      break;
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return googleFailedOutcome(
        googleErrorWithCode(GOOGLE_ERROR_CODE.PASSWORD_REJECTED, 'Google 账号密码错误'),
      );
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
      return failedOutcome(new Error(`Google 账号因异常活动触发风控（已被强制登出）: ${probe.url}`));
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
      if (isGoogleInsecureBrowserRejected(probe)) {
        return failedOutcome(new Error(`Google 判定当前浏览器或环境不安全: ${probe.url}`));
      }
      return failedOutcome(new Error(`Google 无法验证您的身份: ${probe.url}`));
    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
      return failedOutcome(new Error(`Google 手机验证触发限流（失败次数过多）: ${probe.challengeBannerText || 'Too many failed attempts'}`));
    case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG:
      return failedOutcome(new Error(`Google 登录页出现临时异常（Something went wrong）: ${probe.url}`));
    default:
      return googleFailedOutcome(
        googleErrorWithCode(GOOGLE_ERROR_CODE.LOGIN_PAGE_UNRECOGNIZED, `无法识别 Google 登录页面: ${probe.url}`),
      );
  }
  return { status: 'complete', signal };
}

export function googleLoginRouteOutcomeForNode(
  nodeId: string,
  probe: GoogleLoginPageProbe,
  page: string,
): NodeOutcome {
  switch (nodeId) {
    case NODE_OAUTH_OPEN_AUTHORIZATION:
    case NODE_OAUTH_CHOOSE_ACCOUNT:
    case NODE_OAUTH_WARNING:
    case NODE_OAUTH_CONSENT:
    case NODE_OAUTH_CALLBACK:
      return browserOAuthRouteOutcome(probe, page);
    default:
      return googleLoginRouteOutcome(probe, page);
  }
}

export function googleContinueActionLabel(_nodeId: string): string {
  return '继续登录';
}
