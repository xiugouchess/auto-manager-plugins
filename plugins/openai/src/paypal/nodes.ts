import type { NodeOutcome } from '@am/sdk';
import {
  type TaskConfig,
  smsAcquirePhone,
  smsEnabled,
  smsReportUsage,
  smsWaitCode,
} from '@am/compat';
import {
  outcomeComplete,
  outcomeFailed,
  recoverPayPalCheckoutAccessToken,
  redactPaymentLogUrl,
  type OpenAIRuntimeSession,
} from '../runtime.ts';
import {
  OPENAI_AT_LINK_SETTING_ATTEMPTS,
  OPENAI_AT_LINK_SETTING_COUNTRY,
  OPENAI_AT_LINK_STATE_ATTEMPT,
  OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL,
  OPENAI_PAYPAL_SETTING_CARD_EXPIRATION,
  OPENAI_PAYPAL_SETTING_CARD_NUMBER,
  OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE,
  OPENAI_PAYPAL_SETTING_CARD_TYPE,
  OPENAI_PAYPAL_STATE_AUTHORIZE,
  OPENAI_PAYPAL_STATE_BOOTSTRAP,
  OPENAI_PAYPAL_STATE_PAYPAL_URL,
  OPENAI_PAYPAL_STATE_PROFILE,
  OPENAI_PAYPAL_STATE_SIGNUP,
  OPENAI_PAYPAL_STATE_STRIPE_LINK,
  OPENAI_SIGNAL_LINK_RETRY,
  OPENAI_SIGNAL_PAYPAL_PAYMENT_SKIPPED,
  OPENAI_SIGNAL_PAYPAL_RELOGIN,
  OPENAI_STATE_PERSONAL_ACCESS_TOKEN,
  openAIPayPalPaymentEnabled,
} from '../contract.ts';
import { randomHex } from '../identity.ts';
import { prepareLinkProxy } from '../linkproxy.ts';
import { OpenAIProtocolClient } from '../protocol_client.ts';
import { bootstrapPayPal, type PayPalBootstrapResult } from './bootstrap.ts';
import { PayPalChallengeError, solvePayPalChallenge } from './challenge.ts';
import {
  authorizePayPal,
  ChatGPTCheckoutUnauthorizedError,
  completePayPalReturn,
  confirmPayPalOTP,
  initiatePayPalOTP,
  PayPalCheckoutGenerator,
  PayPalLinkNotFoundError,
  signupPayPal,
  warmPayPalSignup,
  type PayPalAuthorization,
  type PayPalCard,
  type PayPalSignupProfile,
  type PayPalSignupResult,
  type StripeLink,
} from './client.ts';
import { lookupPayPalRegion, type PayPalRegion } from './regions.ts';

function getPersonalAccessToken(rt: OpenAIRuntimeSession): string {
  const token = rt.getStateValue(OPENAI_STATE_PERSONAL_ACCESS_TOKEN).trim();
  if (!token) {
    throw new Error('运行态 Access Token 不存在');
  }
  return token;
}

function currentAttempt(rt: OpenAIRuntimeSession): number {
  const raw = rt.getStateValue(OPENAI_AT_LINK_STATE_ATTEMPT);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function setAttempt(rt: OpenAIRuntimeSession, attempt: number): void {
  rt.setStateValue(OPENAI_AT_LINK_STATE_ATTEMPT, String(Math.max(0, attempt)));
}

function attemptLabel(attempt: number, attempts: number): string {
  return attempts === 0 ? `第${attempt}次` : `第${attempt}/${attempts}次`;
}

function retryOrFail(attempt: number, attempts: number, errMsg: string): NodeOutcome {
  if (attempts === 0 || attempt < attempts) {
    return {
      status: 'complete',
      signal: OPENAI_SIGNAL_LINK_RETRY,
      resultMessage: errMsg,
    };
  }
  return outcomeFailed(`PayPal 提链尝试耗尽: ${errMsg}`);
}

function newGenerator(rt: OpenAIRuntimeSession): { generator: PayPalCheckoutGenerator; cleanup: () => void } {
  const chatGPT = rt.getProtocolClient('chatgpt');
  if (!chatGPT) {
    throw new Error('OpenAI 协议 Session 未初始化');
  }
  const activeProxy = rt.getActiveProxyBinding();
  const stripe = new OpenAIProtocolClient({
    role: 'stripe',
    proxy: activeProxy,
    identity: chatGPT.identity(),
  });
  return {
    generator: new PayPalCheckoutGenerator({
      chatGPT,
      stripe,
      pollIntervalMs: 1000,
      pollTimeoutMs: 35_000,
    }),
    cleanup: () => {
      stripe.syncAndClose();
    },
  };
}

function withChallengeRetry<T>(
  client: OpenAIProtocolClient,
  task: TaskConfig,
  referer: string,
  operation: () => T,
): T {
  try {
    return operation();
  } catch (err) {
    if (!(err instanceof PayPalChallengeError)) throw err;
    const mod = (task.module ?? {}) as Record<string, unknown>;
    solvePayPalChallenge(client, err, referer, {
      apiUrl: String(mod[OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL] ?? '').trim(),
      apiKey: String(mod[OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY] ?? '').trim(),
    });
    return operation();
  }
}

function paymentRegion(task: TaskConfig): PayPalRegion {
  const country = String(task.module?.[OPENAI_AT_LINK_SETTING_COUNTRY] ?? '').trim();
  return lookupPayPalRegion(country);
}

function payPalCardFromTask(task: TaskConfig): PayPalCard | null {
  const mod = (task.module ?? {}) as Record<string, unknown>;
  const number = String(mod[OPENAI_PAYPAL_SETTING_CARD_NUMBER] ?? '').trim();
  if (!number) return null;
  const cardType = String(mod[OPENAI_PAYPAL_SETTING_CARD_TYPE] ?? '').trim() || 'VISA';
  return {
    number,
    expirationDate: String(mod[OPENAI_PAYPAL_SETTING_CARD_EXPIRATION] ?? '').trim(),
    securityCode: String(mod[OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE] ?? '').trim(),
    type: cardType,
  };
}

function parseStateJson<T>(rt: OpenAIRuntimeSession, key: string): T {
  const raw = rt.getStateValue(key).trim();
  if (!raw) throw new Error(`PayPal 运行数据不存在: ${key}`);
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(`PayPal 运行数据无效: ${key}: ${String(err)}`);
  }
}

export function executePayPalPrepareLinkProxy(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    prepareLinkProxy(rt.task, rt, currentAttempt(rt));
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalGenerateStripeLink(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const token = getPersonalAccessToken(rt);
    const mod = (rt.task.module ?? {}) as Record<string, unknown>;
    const attempts = Number(mod[OPENAI_AT_LINK_SETTING_ATTEMPTS] ?? 0) || 0;
    const country = String(mod[OPENAI_AT_LINK_SETTING_COUNTRY] ?? '').trim().toUpperCase();
    const { generator, cleanup } = newGenerator(rt);
    const attempt = currentAttempt(rt) + 1;
    rt.appendLog('info', `Stripe 长链${attemptLabel(attempt, attempts)}开始，Checkout 国家=${country}。`);
    try {
      const link = generator.createStripeLink(token, country);
      setAttempt(rt, attempt);
      rt.setStateValue(OPENAI_PAYPAL_STATE_STRIPE_LINK, JSON.stringify(link));
      rt.appendLog('info', `Stripe 长链提取成功:${redactPaymentLogUrl(link.url)}`);
      return {
        status: 'complete',
        data: {
          url: link.url,
          checkoutSessionId: link.checkoutSessionId,
        },
      };
    } catch (err) {
      if (err instanceof ChatGPTCheckoutUnauthorizedError) {
        rt.appendLog('warn', `Stripe 长链${attemptLabel(attempt, attempts)}检测到 AT 失效:${err.message}`);
        recoverPayPalCheckoutAccessToken(rt);
        return {
          status: 'complete',
          signal: OPENAI_SIGNAL_PAYPAL_RELOGIN,
          resultMessage: err.message,
        };
      }
      setAttempt(rt, attempt);
      const msg = err instanceof Error ? err.message : String(err);
      rt.appendLog('warn', `Stripe 长链${attemptLabel(attempt, attempts)}失败:${msg}`);
      return retryOrFail(attempt, attempts, `Stripe 长链提取失败: ${msg}`);
    } finally {
      cleanup();
    }
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalExtractLink(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const token = getPersonalAccessToken(rt);
    const stripeLink = parseStateJson<StripeLink>(rt, OPENAI_PAYPAL_STATE_STRIPE_LINK);
    const attempt = currentAttempt(rt);
    const attempts = Number(rt.task.module?.[OPENAI_AT_LINK_SETTING_ATTEMPTS] ?? 0) || 0;
    const { generator, cleanup } = newGenerator(rt);
    try {
      const result = generator.extractPayPalLink(token, stripeLink);
      rt.setStateValue(OPENAI_PAYPAL_STATE_PAYPAL_URL, result.url);
      rt.appendLog('info', `PP 链接提取成功:${redactPaymentLogUrl(result.url)}`);
      const range = String(rt.task.runtime?.executionRange ?? '').trim().toLowerCase();
      const skipPay =
        range === OPENAI_EXECUTION_RANGE_PAYPAL_FULL && !openAIPayPalPaymentEnabled(rt.task.module);
      return {
        status: 'complete',
        ...(skipPay ? { signal: OPENAI_SIGNAL_PAYPAL_PAYMENT_SKIPPED } : {}),
        data: {
          url: result.url,
          checkoutSessionId: result.checkoutSessionId,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof PayPalLinkNotFoundError) {
        const detail = msg.replace(/^未提取到 PayPal 链接:?/, '').trim();
        rt.appendLog(
          'warn',
          detail
            ? `PayPal 提链${attemptLabel(attempt, attempts)}未提取到 PayPal 链接:${detail}`
            : `PayPal 提链${attemptLabel(attempt, attempts)}未提取到 PayPal 链接。`,
        );
        return retryOrFail(attempt, attempts, msg);
      }
      rt.appendLog('warn', `PayPal 提链${attemptLabel(attempt, attempts)}失败:${msg}`);
      return retryOrFail(attempt, attempts, `提取 PayPal 链接失败: ${msg}`);
    } finally {
      cleanup();
    }
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalBootstrap(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const approveUrl = rt.getStateValue(OPENAI_PAYPAL_STATE_PAYPAL_URL).trim();
    if (!approveUrl) return outcomeFailed('PayPal BA 地址不存在');
    const region = paymentRegion(rt.task);
    const client = rt.requireProtocolClient('paypal');
    const result = withChallengeRetry(client, rt.task, approveUrl, () =>
      bootstrapPayPal(client, approveUrl, region),
    );
    warmPayPalSignup(client, result, region);
    const stored: PayPalBootstrapResult = { ...result, html: '' };
    rt.setStateValue(OPENAI_PAYPAL_STATE_BOOTSTRAP, JSON.stringify(stored));
    rt.appendLog('info', 'PayPal 初始化完成，已取得 EC Token 和开户上下文。');
    return {
      status: 'complete',
      data: {
        signupUrl: result.signupUrl,
        ecToken: result.ecToken,
      },
    };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalPhoneVerification(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const bootstrap = parseStateJson<PayPalBootstrapResult>(rt, OPENAI_PAYPAL_STATE_BOOTSTRAP);
    const region = paymentRegion(rt.task);
    if (!smsEnabled()) {
      return outcomeFailed('PayPal 手机验证需要启用短信配置');
    }
    const lease = smsAcquirePhone() as { leaseId: string; phoneNumber: string };
    const client = rt.requireProtocolClient('paypal');

    let challenge;
    try {
      challenge = withChallengeRetry(client, rt.task, bootstrap.signupUrl, () =>
        initiatePayPalOTP(client, bootstrap, region, lease.phoneNumber),
      );
    } catch (err) {
      smsReportUsage(lease.leaseId, 'failure');
      throw err;
    }

    let codeRes: { code?: string };
    try {
      codeRes = smsWaitCode(lease.leaseId) as { code?: string };
    } catch (err) {
      smsReportUsage(lease.leaseId, 'failure');
      throw err;
    }

    try {
      withChallengeRetry(client, rt.task, bootstrap.signupUrl, () => {
        confirmPayPalOTP(client, bootstrap, challenge, String(codeRes.code ?? ''));
      });
    } catch (err) {
      smsReportUsage(lease.leaseId, 'failure');
      throw err;
    }

    smsReportUsage(lease.leaseId, 'success');

    const name = region.billingNames[0] || 'James Smith';
    const parts = name.trim().split(/\s+/);
    const firstName = parts[0] || 'James';
    const lastName = parts.slice(1).join(' ') || 'Smith';
    const address = region.billing[0] ?? { line1: '', city: '', state: '', postalCode: '' };
    const id = randomHex(6);
    const profile: PayPalSignupProfile = {
      email: `buyer.${id}@outlook.com`,
      password: `Pp!${randomHex(8)}9a`,
      firstName,
      lastName,
      phoneE164: challenge.phone,
      address,
    };
    rt.setStateValue(OPENAI_PAYPAL_STATE_PROFILE, JSON.stringify(profile));
    rt.appendLog('info', 'PayPal 手机验证完成。');
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalSignup(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const bootstrap = parseStateJson<PayPalBootstrapResult>(rt, OPENAI_PAYPAL_STATE_BOOTSTRAP);
    const profile = parseStateJson<PayPalSignupProfile>(rt, OPENAI_PAYPAL_STATE_PROFILE);
    profile.card = payPalCardFromTask(rt.task);
    const region = paymentRegion(rt.task);
    const client = rt.requireProtocolClient('paypal');
    const result: PayPalSignupResult = withChallengeRetry(client, rt.task, bootstrap.signupUrl, () =>
      signupPayPal(client, bootstrap, region, profile),
    );
    rt.setStateValue(OPENAI_PAYPAL_STATE_SIGNUP, JSON.stringify(result));
    rt.appendLog('info', 'PayPal 账户创建完成。');
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalAuthorize(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const bootstrap = parseStateJson<PayPalBootstrapResult>(rt, OPENAI_PAYPAL_STATE_BOOTSTRAP);
    const signup = parseStateJson<PayPalSignupResult>(rt, OPENAI_PAYPAL_STATE_SIGNUP);
    const client = rt.requireProtocolClient('paypal');
    const result: PayPalAuthorization = withChallengeRetry(client, rt.task, bootstrap.signupUrl, () =>
      authorizePayPal(client, bootstrap, signup.euat, payPalCardFromTask(rt.task) !== null),
    );
    rt.setStateValue(OPENAI_PAYPAL_STATE_AUTHORIZE, JSON.stringify(result));
    rt.appendLog('info', 'PayPal Billing Agreement 已批准。');
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalReturn(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const authorization = parseStateJson<PayPalAuthorization>(rt, OPENAI_PAYPAL_STATE_AUTHORIZE);
    const client = rt.requireProtocolClient('paypal');
    completePayPalReturn(client, authorization.returnUrl);
    rt.appendLog('info', 'PayPal 已回跳 Stripe。');
    return outcomeComplete();
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executePayPalVerify(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const stripeLink = parseStateJson<StripeLink>(rt, OPENAI_PAYPAL_STATE_STRIPE_LINK);
    const { generator, cleanup } = newGenerator(rt);
    try {
      generator.pollCheckoutResult(stripeLink);
      const token = getPersonalAccessToken(rt);
      generator.verifyChatGPTSubscription(token);
      rt.appendLog('info', 'Stripe Checkout 与 ChatGPT 订阅状态均已确认。');
      return outcomeComplete();
    } finally {
      cleanup();
    }
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}
