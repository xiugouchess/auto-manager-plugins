import { runtimeSleep } from '@am/compat';
import { randomHex, randomInt, randomUUID } from '../identity.ts';
import type { OpenAIProtocolClient } from '../protocol_client.ts';
import { isPayPalBAUrl, languageForLocale, type PayPalBootstrapResult } from './bootstrap.ts';
import { PAYPAL_ORIGIN, PayPalChallengeError, payPalLooksLikeChallenge } from './challenge.ts';
import { lookupPayPalRegion, type PayPalBillingAddress, type PayPalRegion } from './regions.ts';

const DEFAULT_CHATGPT_BASE_URL = 'https://chatgpt.com';
const DEFAULT_STRIPE_BASE_URL = 'https://api.stripe.com';
const DEFAULT_STRIPE_PUBLISHABLE_KEY =
  'pk_live_51HOrSwC6h1nxGoI3lTAgRjYVrz4dU3fVOabyCcKR3pbEJguCVAlqCxdxCUvoRh1XWwRacViovU3kLKvpkjh7IqkW00iXQsjo3n';
const STRIPE_VERSION = '2025-03-31.basil; checkout_server_update_beta=v1; checkout_manual_approval_preview=v1';
const STRIPE_RUNTIME_VERSION = '6f8494a281';
const STRIPE_KEY_PATTERN = /pk_live_[A-Za-z0-9]+/;
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/g;

export class PayPalLinkNotFoundError extends Error {
  constructor(message = '未提取到 PayPal 链接') {
    super(message);
    this.name = 'PayPalLinkNotFoundError';
  }
}

export class ChatGPTCheckoutUnauthorizedError extends Error {
  constructor(message = 'ChatGPT Checkout AT 已失效') {
    super(message);
    this.name = 'ChatGPTCheckoutUnauthorizedError';
  }
}

export interface StripeLink {
  url: string;
  checkoutSessionId: string;
  processorEntity: string;
  publishableKey: string;
  country: string;
  currency: string;
  initPayload: Record<string, unknown>;
}

export interface PayPalExtractResult {
  url: string;
  checkoutSessionId: string;
  paymentMethodId: string;
  stripeHostedUrl: string;
  stripeRedirectUrl: string;
  billingCountry: string;
  currency: string;
}

export interface PayPalOTPChallenge {
  authId: string;
  challengeId: string;
  state: string;
  phone: string;
}

export interface PayPalAuthorization {
  baToken: string;
  userId: string;
  returnUrl: string;
}

export interface PayPalCard {
  number: string;
  expirationDate: string;
  securityCode: string;
  type: string;
}

export interface PayPalSignupProfile {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phoneE164: string;
  address: PayPalBillingAddress;
  card?: PayPalCard | null;
}

export interface PayPalSignupResult {
  euat: string;
  userId: string;
}

interface CheckoutState {
  sessionId: string;
  processorEntity: string;
  publishableKey: string;
  country: string;
  currency: string;
  region: PayPalRegion;
}

interface StripeContext {
  guid: string;
  muid: string;
  sid: string;
  stripeJsId: string;
  elementsSessionId: string;
  elementsSessionConfigId: string;
  configId: string;
  initChecksum: string;
  expectedAmount: string;
  locale: string;
  currency: string;
  amount: string;
  paymentMethodTypes: string[];
}

const QUERY_INITIATE_OTP = `mutation InitiateRiskBasedTwoFactorPhoneConfirmationMutation($phoneNumber: String!, $locale: LocaleInput!, $phoneCountry: CountryCodes!, $token: String!) {
  initiateRiskBasedTwoFactorPhoneConfirmation(locale: $locale, phoneCountry: $phoneCountry, phoneNumber: $phoneNumber, token: $token) {
    authId challengeId state __typename
  }
}`;

const QUERY_DEFERRED = `query DeferredFeature($channel: String!, $countryCodeAsString: String!, $isBaslAsString: String!, $isForcedGuest: String!, $token: String!, $integrationType: String!) {
  otpLoginContext(token: $token, integrationType: $integrationType) { __typename context }
  elmoExperiment(app: "checkoutuinodeweb", filters: [{key: "Country", value: $countryCodeAsString}, {key: "Channel", value: $channel}, {key: "IsBasl", value: $isBaslAsString}, {key: "IsGuestOnly", value: $isForcedGuest}], res: "weasley:deferredFeature:memberAsDefault") {
    __typename treatments { __typename experimentId experimentName factors { __typename key value } treatmentId treatmentName }
  }
}`;

const QUERY_GRIFFIN_METADATA = `query GriffinMetadataQuery($countryCode: CountryCodes!, $languageCode: CheckoutContentLanguageCode!, $shippingCountryCode: CountryCodes!) {
  localeMetadata {
    address(countryCode: $countryCode, languageCode: $languageCode) { layout { maxLength minLength isRequired name regex __typename } __typename }
    shippingAddress: address(countryCode: $shippingCountryCode, languageCode: $languageCode) { layout { maxLength minLength isRequired name regex __typename } __typename }
    currencyCode(countryCode: $countryCode)
    phone(countryCode: $countryCode) { masks { mobile __typename } patterns { default __typename } __typename }
    __typename
  }
}`;

const QUERY_CHECKOUT_SESSION = `query CheckoutSessionDataQuery($token: String!) {
  checkoutSession(token: $token) {
    allowedCardIssuers cart { intent __typename } checkoutSessionType merchant { country merchantId name __typename } __typename
  }
}`;

const QUERY_CONFIRM_OTP = `mutation ConfirmRiskBasedTwoFactorPhoneConfirmationMutation($pin: String!, $authId: String!, $challengeId: String!, $token: String!) {
  confirmRiskBasedTwoFactorPhoneConfirmation(pin: $pin, authId: $authId, challengeId: $challengeId, token: $token) {
    authId challengeId state __typename
  }
}`;

const QUERY_SIGNUP = `mutation SignUpNewMemberMutation($billingAddress: AddressInput, $card: CardInput, $contentIdentifier: String, $country: CountryCodes, $email: String!, $firstName: String!, $lastName: String!, $marketingOptOut: Boolean, $password: String, $phone: PhoneInput!, $shippingAddress: AddressInput, $supportedThreeDsExperiences: [ThreeDSPaymentExperience], $token: String!, $legalAgreements: LegalAgreementsInput) {
  onboardAccount: signUpNewMember(
    billingAddress: $billingAddress
    card: $card
    contentIdentifier: $contentIdentifier
    country: $country
    email: $email
    firstName: $firstName
    lastName: $lastName
    marketingOptOut: $marketingOptOut
    password: $password
    phone: $phone
    shippingAddress: $shippingAddress
    supportedThreeDsExperiences: $supportedThreeDsExperiences
    token: $token
    legalAgreements: $legalAgreements
  ) {
    buyer { auth { accessToken __typename } userId __typename }
    __typename
  }
}`;

const QUERY_AUTHORIZE = `mutation authorize($billingAgreementId: String!, $addressId: String, $fundingPreference: billingFundingPreferenceInput, $legalAgreements: billingLegalAgreementsInput) {
  billing {
    authorize(billingAgreementId: $billingAgreementId, addressId: $addressId, fundingPreference: $fundingPreference, legalAgreements: $legalAgreements) {
      billingAgreementToken paymentAction returnURL { href __typename } buyer { userId __typename } __typename
    }
    __typename
  }
}`;

function acceptLanguageHeader(locale: string): string {
  const clean = locale.trim() || 'en-US';
  const lang = clean.split('-', 1)[0] ?? '';
  if (lang.toLowerCase() === clean.toLowerCase()) return clean;
  return `${clean},${lang};q=0.9`;
}

function jsonHeaders(locale: string): Record<string, string> {
  return {
    Accept: '*/*',
    'Accept-Language': acceptLanguageHeader(locale),
    'Content-Type': 'application/json',
  };
}

function formHeaders(locale: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Accept-Language': acceptLanguageHeader(locale),
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: 'https://js.stripe.com',
    Referer: 'https://js.stripe.com/',
  };
}

function randomDigits(count: number): string {
  if (count <= 0) return '';
  const hex = randomHex(count);
  let out = '';
  for (let i = 0; i < hex.length && out.length < count; i += 1) {
    out += String(hex.charCodeAt(i) % 10);
  }
  return out;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function nestedMap(value: unknown, ...keys: string[]): Record<string, unknown> {
  let cur = asObj(value);
  for (const key of keys) {
    cur = asObj(cur[key]);
  }
  return cur;
}

function strVal(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function firstNonEmpty(...values: unknown[]): string {
  for (const v of values) {
    const s = strVal(v);
    if (s) return s;
  }
  return '';
}

function findStringRecursive(value: unknown, ...keys: string[]): string {
  for (const k of keys) {
    const found = findStringRecursiveKey(value, k);
    if (found) return found;
  }
  return '';
}

function findStringRecursiveKey(value: unknown, wanted: string): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const f = findStringRecursiveKey(item, wanted);
      if (f) return f;
    }
    return '';
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (wanted in obj) {
      const text = strVal(obj[wanted]);
      if (text) return text;
    }
    for (const nested of Object.values(obj)) {
      const f = findStringRecursiveKey(nested, wanted);
      if (f) return f;
    }
  }
  return '';
}

function collectUrls(value: unknown, result: string[] = []): string[] {
  if (typeof value === 'string') {
    URL_PATTERN.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = URL_PATTERN.exec(value)) !== null) {
      result.push(m[0].replace(/[),.;\]]+$/, ''));
    }
  } else if (Array.isArray(value)) {
    for (const nested of value) collectUrls(nested, result);
  } else if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) collectUrls(nested, result);
  }
  return result;
}

function isPayPalSuccessUrl(rawUrl: string): boolean {
  if (isPayPalBAUrl(rawUrl)) return true;
  try {
    const p = new URL(rawUrl.trim());
    return p.protocol === 'https:' && p.hostname.toLowerCase() === 'pm-redirects.stripe.com';
  } catch {
    return false;
  }
}

function extractRedirectUrl(payload: unknown): string {
  const token = findStringRecursive(
    payload,
    'ba_token',
    'baToken',
    'billing_agreement_token',
    'billingAgreementToken',
  );
  if (token.startsWith('BA-')) {
    return `https://www.paypal.com/agreements/approve?ba_token=${encodeURIComponent(token)}`;
  }
  const urls = collectUrls(payload);
  for (const candidate of urls) {
    if (isPayPalBAUrl(candidate)) return candidate;
  }
  for (const candidate of urls) {
    if (isPayPalSuccessUrl(candidate)) return candidate;
  }
  return '';
}

function submissionState(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const st = submissionState(item);
      if (st) return st;
    }
  } else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.submission_attempt && typeof obj.submission_attempt === 'object') {
      return strVal((obj.submission_attempt as Record<string, unknown>).state).toLowerCase();
    }
    for (const nested of Object.values(obj)) {
      const st = submissionState(nested);
      if (st) return st;
    }
  }
  return '';
}

function expectedAmount(payload: Record<string, unknown>): string {
  const summary = asObj(payload.total_summary);
  if (summary.due !== undefined && summary.due !== null) return strVal(summary.due);
  const invoice = asObj(payload.invoice);
  if (invoice.amount_due !== undefined && invoice.amount_due !== null) return strVal(invoice.amount_due);
  return '0';
}

function paymentMethodTypesFromPayload(payload: Record<string, unknown>): string[] {
  if (Array.isArray(payload.payment_method_types)) {
    const list = payload.payment_method_types.map((v) => strVal(v)).filter(Boolean);
    if (list.length > 0) return list;
  }
  if (Array.isArray(payload.payment_method_specs)) {
    const list = payload.payment_method_specs
      .map((s) => strVal(asObj(s).type))
      .filter(Boolean);
    if (list.length > 0) return list;
  }
  return [];
}

function confirmReturnUrl(checkout: CheckoutState, hostedUrl: string): string {
  const entity = checkout.processorEntity || (checkout.country === 'US' ? 'openai_llc' : 'openai_ie');
  const successUrl = `https://chatgpt.com/checkout/verify?stripe_session_id=${encodeURIComponent(checkout.sessionId)}&processor_entity=${encodeURIComponent(entity)}&plan_type=plus`;
  try {
    const parsed = new URL(hostedUrl.trim());
    if (parsed.hostname.toLowerCase() === 'checkout.stripe.com') {
      parsed.hostname = 'pay.openai.com';
    }
    if (!parsed.searchParams.get('success_return_url')) {
      parsed.searchParams.set('success_return_url', successUrl);
    }
    return parsed.toString();
  } catch {
    return hostedUrl;
  }
}

export function isChatGPTPaidPlan(plan: string): boolean {
  const norm = plan.trim().toLowerCase();
  return norm === 'plus' || norm === 'pro' || norm === 'team' || norm === 'business' || norm === 'enterprise';
}

export function chatGPTPaidPlan(payload: Record<string, unknown>): { plan: string; paid: boolean } {
  const accounts = asObj(payload.accounts);
  let observedPlan = '';
  for (const entry of Object.values(accounts)) {
    const entryObj = asObj(entry);
    const account = Object.keys(asObj(entryObj.account)).length > 0 ? asObj(entryObj.account) : entryObj;
    if (strVal(account.structure).toLowerCase() !== 'personal') continue;
    const plan = firstNonEmpty(account.plan_type, account.planType).toLowerCase();
    if (!observedPlan) observedPlan = plan;
    if (isChatGPTPaidPlan(plan)) return { plan, paid: true };
  }
  const topPlan =
    firstNonEmpty(
      payload.plan_type,
      payload.planType,
      payload.subscription_plan,
      payload.subscriptionPlan,
    ).toLowerCase() || observedPlan;
  return { plan: topPlan, paid: isChatGPTPaidPlan(topPlan) };
}

export class PayPalCheckoutGenerator {
  private readonly chatGPT: OpenAIProtocolClient;
  private readonly stripe: OpenAIProtocolClient;
  private readonly chatGPTBaseUrl: string;
  private readonly stripeBaseUrl: string;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;

  constructor(params: {
    chatGPT: OpenAIProtocolClient;
    stripe: OpenAIProtocolClient;
    chatGPTBaseUrl?: string;
    stripeBaseUrl?: string;
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
  }) {
    this.chatGPT = params.chatGPT;
    this.stripe = params.stripe;
    this.chatGPTBaseUrl = (params.chatGPTBaseUrl?.trim() || DEFAULT_CHATGPT_BASE_URL).replace(/\/+$/, '');
    this.stripeBaseUrl = (params.stripeBaseUrl?.trim() || DEFAULT_STRIPE_BASE_URL).replace(/\/+$/, '');
    this.pollIntervalMs = params.pollIntervalMs && params.pollIntervalMs > 0 ? params.pollIntervalMs : 1000;
    this.pollTimeoutMs = params.pollTimeoutMs && params.pollTimeoutMs > 0 ? params.pollTimeoutMs : 35000;
  }

  private chatGPTUrl(path: string): string {
    return `${this.chatGPTBaseUrl}/${path.replace(/^\/+/, '')}`;
  }

  private stripeUrl(path: string): string {
    return `${this.stripeBaseUrl}/${path.replace(/^\/+/, '')}`;
  }

  createStripeLink(accessToken: string, country: string): StripeLink {
    const token = accessToken.trim();
    if (!token) throw new Error('Access Token 为空');
    const region = lookupPayPalRegion(country);
    const checkout = this.createCheckout(token, region);
    const initPayload = this.stripeInit(checkout);
    let hostedUrl = findStringRecursive(initPayload, 'stripe_hosted_url', 'stripeHostedUrl');
    if (!hostedUrl) {
      for (const candidate of collectUrls(initPayload)) {
        try {
          const p = new URL(candidate);
          const host = p.hostname.toLowerCase();
          if ((host === 'checkout.stripe.com' || host === 'pay.openai.com') && p.pathname.includes('/c/pay/')) {
            hostedUrl = candidate;
            break;
          }
        } catch {
          // ignore
        }
      }
    }
    if (!hostedUrl) {
      throw new Error('Stripe init 未返回 stripe_hosted_url');
    }
    return {
      url: hostedUrl,
      checkoutSessionId: checkout.sessionId,
      processorEntity: checkout.processorEntity,
      publishableKey: checkout.publishableKey,
      country: checkout.country,
      currency: checkout.currency,
      initPayload,
    };
  }

  extractPayPalLink(accessToken: string, stripeLink: StripeLink): PayPalExtractResult {
    const token = accessToken.trim();
    if (!token) throw new Error('Access Token 为空');
    const region = lookupPayPalRegion(stripeLink.country);
    const checkout: CheckoutState = {
      sessionId: stripeLink.checkoutSessionId.trim(),
      processorEntity: stripeLink.processorEntity.trim(),
      publishableKey: stripeLink.publishableKey.trim(),
      country: region.country,
      currency: region.currency,
      region,
    };
    if (
      !checkout.sessionId.startsWith('cs_') ||
      !checkout.publishableKey ||
      !stripeLink.url.trim() ||
      Object.keys(stripeLink.initPayload ?? {}).length === 0
    ) {
      throw new Error('Stripe 长链运行数据不完整');
    }
    const initPayload = stripeLink.initPayload;
    const stripeCtx: StripeContext = {
      guid: randomHex(16),
      muid: randomHex(16),
      sid: randomHex(16),
      stripeJsId: randomUUID(),
      elementsSessionId: `elements_session_${randomHex(6)}`,
      elementsSessionConfigId: firstNonEmpty(initPayload.config_id, randomUUID()),
      configId: strVal(initPayload.config_id),
      initChecksum: strVal(initPayload.init_checksum),
      expectedAmount: expectedAmount(initPayload),
      locale: region.elementsLocale,
      currency: firstNonEmpty(initPayload.currency, region.currency),
      amount: firstNonEmpty(expectedAmount(initPayload), '0'),
      paymentMethodTypes: paymentMethodTypesFromPayload(initPayload),
    };
    if (stripeCtx.paymentMethodTypes.length === 0) {
      stripeCtx.paymentMethodTypes = ['card'];
    }

    this.fetchElementsSession(checkout, stripeCtx);
    this.updateTaxRegion(checkout, stripeCtx);
    this.snapshotBilling(token, checkout);
    const pmId = this.createPayPalPaymentMethod(checkout, stripeCtx);
    const confirmPayload = this.confirmPayPal(checkout, stripeCtx, initPayload, stripeLink.url.trim(), pmId);
    const redirectUrl = this.redirectAfterConfirm(
      token,
      checkout,
      stripeCtx,
      confirmPayload,
      () => this.confirmPayPal(checkout, stripeCtx, initPayload, stripeLink.url.trim(), pmId),
    );
    let providerUrl = redirectUrl.trim();
    if (!isPayPalBAUrl(providerUrl)) {
      const resp = this.stripe.api('GET', providerUrl);
      providerUrl = resp.finalUrl || providerUrl;
    }
    if (!isPayPalSuccessUrl(providerUrl)) {
      throw new Error(`未提取到可用 PayPal 跳转链接: ${providerUrl}`);
    }
    return {
      url: providerUrl,
      checkoutSessionId: checkout.sessionId,
      paymentMethodId: pmId,
      stripeHostedUrl: stripeLink.url.trim(),
      stripeRedirectUrl: redirectUrl,
      billingCountry: checkout.country,
      currency: checkout.currency,
    };
  }

  pollCheckoutResult(stripeLink: StripeLink): void {
    const interval = this.pollIntervalMs > 0 ? this.pollIntervalMs : 2000;
    const timeout = this.pollTimeoutMs >= 30_000 ? this.pollTimeoutMs : 120_000;
    const deadlineMs = am.runtime.now().unixMs + timeout;
    let lastState = '';
    while (am.runtime.now().unixMs < deadlineMs) {
      const query = new URLSearchParams({
        key: stripeLink.publishableKey,
        _stripe_version: STRIPE_VERSION,
      });
      const resp = this.stripe.api(
        'GET',
        `${this.stripeUrl(`/v1/payment_pages/${encodeURIComponent(stripeLink.checkoutSessionId)}/poll`)}?${query.toString()}`,
        formHeaders(stripeLink.country),
      );
      if (resp.statusCode === 200) {
        try {
          const payload = resp.jsonObject();
          lastState = strVal(payload.state).toLowerCase();
          if (lastState === 'succeeded' || lastState === 'complete' || lastState === 'completed') {
            return;
          }
          if (
            lastState === 'failed' ||
            lastState === 'expired' ||
            lastState === 'canceled' ||
            lastState === 'cancelled'
          ) {
            throw new Error(`Stripe Checkout 失败: state=${lastState}`);
          }
        } catch (err) {
          if (err instanceof Error && err.message.startsWith('Stripe Checkout 失败:')) throw err;
        }
      }
      runtimeSleep(interval);
    }
    throw new Error(`Stripe Checkout 最终确认超时: state=${lastState}`);
  }

  verifyChatGPTSubscription(accessToken: string): void {
    const deadlineMs = am.runtime.now().unixMs + 90_000;
    let lastPlan = '';
    while (am.runtime.now().unixMs < deadlineMs) {
      const headers = jsonHeaders('en-US');
      delete headers['Content-Type'];
      headers.Authorization = `Bearer ${accessToken.trim()}`;
      headers.Origin = 'https://chatgpt.com';
      headers.Referer = 'https://chatgpt.com/';
      headers['OAI-Device-ID'] = this.chatGPT.deviceId();
      headers['X-OpenAI-Target-Path'] = '/backend-api/accounts/check/v4-2023-04-27';
      headers['X-OpenAI-Target-Route'] = '/backend-api/accounts/check/{version}';
      const resp = this.chatGPT.xhr(
        'GET',
        `${this.chatGPTUrl('/backend-api/accounts/check/v4-2023-04-27')}?timezone_offset_min=-480`,
        headers,
      );
      if (resp.statusCode === 200) {
        try {
          const { plan, paid } = chatGPTPaidPlan(resp.jsonObject());
          if (paid) return;
          if (plan) lastPlan = plan;
        } catch {
          // retry
        }
      }
      runtimeSleep(3000);
    }
    throw new Error(`ChatGPT 订阅状态未更新: plan=${lastPlan}`);
  }

  private createCheckout(accessToken: string, region: PayPalRegion): CheckoutState {
    const checkout = this.createCheckoutAttempt(accessToken, region);
    try {
      this.updateCheckoutPromo(accessToken, checkout);
      return checkout;
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (
        msg.includes('promo') ||
        msg.includes('coupon') ||
        msg.includes('already paid') ||
        msg.includes('not_eligible') ||
        msg.includes('not eligible')
      ) {
        return checkout;
      }
      throw err;
    }
  }

  private createCheckoutAttempt(accessToken: string, region: PayPalRegion): CheckoutState {
    const deviceId = this.chatGPT.deviceId().trim();
    if (!deviceId) {
      throw new Error('OpenAI 协议客户端设备标识为空');
    }
    const headers = jsonHeaders(region.browserLocale);
    headers.Authorization = `Bearer ${accessToken}`;
    headers.Origin = 'https://chatgpt.com';
    headers.Referer = 'https://chatgpt.com/';
    headers['oai-device-id'] = deviceId;
    headers['oai-language'] = region.browserLocale;
    headers['x-openai-target-path'] = '/backend-api/payments/checkout';
    headers['x-openai-target-route'] = '/backend-api/payments/checkout';
    const resp = this.chatGPT.api(
      'POST',
      this.chatGPTUrl('/backend-api/payments/checkout'),
      headers,
      JSON.stringify({
        entry_point: 'all_plans_pricing_modal',
        plan_name: 'chatgptplusplan',
        billing_details: { country: region.country, currency: region.currency },
        checkout_ui_mode: 'custom',
        check_card_proxy: true,
      }),
    );
    if (resp.statusCode === 401) {
      throw new ChatGPTCheckoutUnauthorizedError();
    }
    resp.requireOk('创建 ChatGPT Checkout');
    const payload = resp.jsonObject();
    const sessionId = firstNonEmpty(payload.checkout_session_id, payload.session_id);
    if (!sessionId.startsWith('cs_')) {
      throw new Error('Checkout 响应缺少有效 cs_id');
    }
    const keyMatch = STRIPE_KEY_PATTERN.exec(JSON.stringify(payload));
    const publishableKey = keyMatch?.[0] || DEFAULT_STRIPE_PUBLISHABLE_KEY;
    return {
      sessionId,
      processorEntity: firstNonEmpty(payload.processor_entity, payload.processorEntity),
      publishableKey,
      country: region.country,
      currency: region.currency,
      region,
    };
  }

  private updateCheckoutPromo(accessToken: string, checkout: CheckoutState): void {
    const entity = checkout.processorEntity || (checkout.country === 'US' ? 'openai_llc' : 'openai_ie');
    const path = '/backend-api/payments/checkout/update';
    const headers = jsonHeaders(checkout.region.browserLocale);
    headers.Authorization = `Bearer ${accessToken}`;
    headers.Origin = 'https://chatgpt.com';
    headers.Referer = `https://chatgpt.com/checkout/${entity}/${checkout.sessionId}`;
    headers['oai-language'] = checkout.region.browserLocale;
    const deviceId = this.chatGPT.deviceId().trim();
    if (deviceId) headers['oai-device-id'] = deviceId;
    headers['x-openai-target-path'] = path;
    headers['x-openai-target-route'] = path;
    const resp = this.chatGPT.api(
      'POST',
      this.chatGPTUrl(path),
      headers,
      JSON.stringify({
        checkout_session_id: checkout.sessionId,
        processor_entity: entity,
        plan_name: 'chatgptplusplan',
        price_interval: 'month',
        seat_quantity: 1,
        billing_details: { country: checkout.country, currency: checkout.currency },
        promo_campaign: { promo_campaign_id: 'plus-1-month-free', is_coupon_from_query_param: false },
        checkout_ui_mode: 'custom',
      }),
    );
    if (resp.statusCode === 401) {
      throw new ChatGPTCheckoutUnauthorizedError();
    }
    resp.requireOk('更新 ChatGPT Checkout');
  }

  private stripeInit(checkout: CheckoutState): Record<string, unknown> {
    const values = new URLSearchParams({
      browser_locale: checkout.region.browserLocale,
      browser_timezone: checkout.region.timezone,
      'elements_session_client[client_betas][0]': 'custom_checkout_server_updates_1',
      'elements_session_client[client_betas][1]': 'custom_checkout_manual_approval_1',
      'elements_session_client[elements_init_source]': 'custom_checkout',
      'elements_session_client[referrer_host]': 'chatgpt.com',
      'elements_session_client[stripe_js_id]': randomUUID(),
      'elements_session_client[locale]': checkout.region.elementsLocale,
      'elements_session_client[is_aggregation_expected]': 'false',
      'elements_options_client[saved_payment_method][enable_save]': 'never',
      'elements_options_client[saved_payment_method][enable_redisplay]': 'never',
      key: checkout.publishableKey,
      _stripe_version: STRIPE_VERSION,
    });
    const resp = this.stripe.api(
      'POST',
      this.stripeUrl(`/v1/payment_pages/${encodeURIComponent(checkout.sessionId)}/init`),
      formHeaders(checkout.region.browserLocale),
      values.toString(),
    );
    resp.requireOk('初始化 Stripe Checkout');
    return resp.jsonObject();
  }

  private fetchElementsSession(checkout: CheckoutState, stripeCtx: StripeContext): void {
    const values = new URLSearchParams({
      'client_betas[0]': 'custom_checkout_server_updates_1',
      'client_betas[1]': 'custom_checkout_manual_approval_1',
      'deferred_intent[mode]': 'subscription',
      'deferred_intent[amount]': stripeCtx.amount,
      'deferred_intent[currency]': stripeCtx.currency.toLowerCase(),
      'deferred_intent[setup_future_usage]': 'off_session',
      currency: stripeCtx.currency.toLowerCase(),
      key: checkout.publishableKey,
      _stripe_version: STRIPE_VERSION,
      elements_init_source: 'custom_checkout',
      referrer_host: 'chatgpt.com',
      stripe_js_id: stripeCtx.stripeJsId,
      locale: stripeCtx.locale,
      type: 'deferred_intent',
      checkout_session_id: checkout.sessionId,
    });
    stripeCtx.paymentMethodTypes.forEach((pt, idx) => {
      values.set(`deferred_intent[payment_method_types][${idx}]`, pt);
    });
    const resp = this.stripe.api(
      'GET',
      `${this.stripeUrl('/v1/elements/sessions')}?${values.toString()}`,
      formHeaders(checkout.region.browserLocale),
    );
    if (resp.statusCode !== 200) return;
    try {
      const payload = resp.jsonObject();
      stripeCtx.elementsSessionId = firstNonEmpty(
        payload.session_id,
        payload.id,
        stripeCtx.elementsSessionId,
      );
      stripeCtx.elementsSessionConfigId = firstNonEmpty(
        payload.config_id,
        stripeCtx.elementsSessionConfigId,
      );
      const types = paymentMethodTypesFromPayload(payload);
      if (types.length > 0) stripeCtx.paymentMethodTypes = types;
    } catch {
      // ignore
    }
  }

  private updateTaxRegion(checkout: CheckoutState, stripeCtx: StripeContext): void {
    const billing = checkout.region.billing[0];
    if (!billing) return;
    const values = new URLSearchParams({
      'elements_session_client[client_betas][0]': 'custom_checkout_server_updates_1',
      'elements_session_client[client_betas][1]': 'custom_checkout_manual_approval_1',
      'elements_session_client[elements_init_source]': 'custom_checkout',
      'elements_session_client[referrer_host]': 'chatgpt.com',
      'elements_session_client[stripe_js_id]': stripeCtx.stripeJsId,
      'elements_session_client[session_id]': stripeCtx.elementsSessionId,
      'elements_session_client[locale]': stripeCtx.locale,
      'elements_session_client[is_aggregation_expected]': 'false',
      key: checkout.publishableKey,
      _stripe_version: STRIPE_VERSION,
      'tax_region[country]': checkout.country,
      'tax_region[line1]': billing.line1,
      'tax_region[city]': billing.city,
      'tax_region[postal_code]': billing.postalCode,
    });
    if (billing.state) values.set('tax_region[state]', billing.state);
    const resp = this.stripe.api(
      'POST',
      this.stripeUrl(`/v1/payment_pages/${encodeURIComponent(checkout.sessionId)}`),
      formHeaders(checkout.region.browserLocale),
      values.toString(),
    );
    if (resp.statusCode !== 200) return;
    try {
      const amt = expectedAmount(resp.jsonObject());
      if (amt) {
        stripeCtx.expectedAmount = amt;
        stripeCtx.amount = amt;
      }
    } catch {
      // ignore
    }
  }

  private snapshotBilling(accessToken: string, checkout: CheckoutState): void {
    const billing = checkout.region.billing[0];
    const name = checkout.region.billingNames[0];
    if (!billing || !name) return;
    const headers = jsonHeaders(checkout.region.browserLocale);
    headers.Authorization = `Bearer ${accessToken}`;
    headers.Origin = 'https://chatgpt.com';
    headers.Referer = `https://chatgpt.com/checkout/${checkout.processorEntity}/${checkout.sessionId}`;
    this.chatGPT.api(
      'POST',
      this.chatGPTUrl('/backend-api/payments/checkout/snapshot'),
      headers,
      JSON.stringify({
        snapshot: {
          billing_address: {
            name,
            address: {
              line1: billing.line1,
              city: billing.city,
              country: checkout.country,
              postal_code: billing.postalCode,
              state: billing.state,
            },
          },
        },
      }),
    );
  }

  private createPayPalPaymentMethod(checkout: CheckoutState, stripeCtx: StripeContext): string {
    const billing = checkout.region.billing[randomInt(checkout.region.billing.length)]!;
    const name = checkout.region.billingNames[randomInt(checkout.region.billingNames.length)]!;
    const values = new URLSearchParams({
      'billing_details[name]': name,
      'billing_details[email]': `buyer.${randomHex(6)}@example.com`,
      'billing_details[phone]': checkout.region.phonePrefix + randomDigits(9),
      'billing_details[address][country]': checkout.region.country,
      'billing_details[address][line1]': billing.line1,
      'billing_details[address][city]': billing.city,
      'billing_details[address][postal_code]': billing.postalCode,
      'billing_details[address][state]': billing.state,
      type: 'paypal',
      guid: stripeCtx.guid,
      muid: stripeCtx.muid,
      sid: stripeCtx.sid,
      payment_user_agent: `stripe.js/${STRIPE_RUNTIME_VERSION}; stripe-js-v3/${STRIPE_RUNTIME_VERSION}; payment-element; deferred-intent`,
      referrer: 'https://chatgpt.com',
      time_on_page: '35000',
      'client_attribution_metadata[checkout_session_id]': checkout.sessionId,
      'client_attribution_metadata[client_session_id]': stripeCtx.stripeJsId,
      'client_attribution_metadata[checkout_config_id]': stripeCtx.configId,
      'client_attribution_metadata[elements_session_id]': stripeCtx.elementsSessionId,
      'client_attribution_metadata[elements_session_config_id]': stripeCtx.elementsSessionConfigId,
      'client_attribution_metadata[merchant_integration_source]': 'elements',
      'client_attribution_metadata[merchant_integration_subtype]': 'payment-element',
      'client_attribution_metadata[merchant_integration_version]': '2021',
      'client_attribution_metadata[payment_intent_creation_flow]': 'deferred',
      'client_attribution_metadata[payment_method_selection_flow]': 'automatic',
      'client_attribution_metadata[merchant_integration_additional_elements][0]': 'payment',
      'client_attribution_metadata[merchant_integration_additional_elements][1]': 'address',
      key: checkout.publishableKey,
      _stripe_version: STRIPE_VERSION,
    });
    const resp = this.stripe.api(
      'POST',
      this.stripeUrl('/v1/payment_methods'),
      formHeaders(checkout.region.browserLocale),
      values.toString(),
    );
    resp.requireOk('创建 PayPal PaymentMethod');
    const pmId = strVal(resp.jsonObject().id);
    if (!pmId.startsWith('pm_')) {
      throw new Error('Stripe 未返回有效 payment_method');
    }
    return pmId;
  }

  private confirmPayPal(
    checkout: CheckoutState,
    stripeCtx: StripeContext,
    initPayload: Record<string, unknown>,
    hostedUrl: string,
    pmId: string,
  ): Record<string, unknown> {
    const values = new URLSearchParams({
      guid: stripeCtx.guid,
      muid: stripeCtx.muid,
      sid: stripeCtx.sid,
      payment_method: pmId,
      init_checksum: firstNonEmpty(findStringRecursive(initPayload, 'init_checksum'), stripeCtx.initChecksum),
      version: STRIPE_RUNTIME_VERSION,
      expected_amount: stripeCtx.expectedAmount,
      expected_payment_method_type: 'paypal',
      return_url: confirmReturnUrl(checkout, hostedUrl),
      'elements_session_client[session_id]': stripeCtx.elementsSessionId,
      'elements_session_client[locale]': stripeCtx.locale,
      'elements_session_client[referrer_host]': 'chatgpt.com',
      'elements_session_client[is_aggregation_expected]': 'false',
      'elements_session_client[elements_init_source]': 'custom_checkout',
      'elements_session_client[stripe_js_id]': stripeCtx.stripeJsId,
      'elements_session_client[client_betas][0]': 'custom_checkout_server_updates_1',
      'elements_session_client[client_betas][1]': 'custom_checkout_manual_approval_1',
      'elements_options_client[saved_payment_method][enable_save]': 'never',
      'elements_options_client[saved_payment_method][enable_redisplay]': 'never',
      'client_attribution_metadata[client_session_id]': stripeCtx.stripeJsId,
      'client_attribution_metadata[checkout_session_id]': checkout.sessionId,
      'client_attribution_metadata[checkout_config_id]': stripeCtx.configId,
      'client_attribution_metadata[elements_session_id]': stripeCtx.elementsSessionId,
      'client_attribution_metadata[elements_session_config_id]': stripeCtx.elementsSessionConfigId,
      'client_attribution_metadata[merchant_integration_source]': 'checkout',
      'client_attribution_metadata[merchant_integration_subtype]': 'payment-element',
      'client_attribution_metadata[merchant_integration_version]': 'custom',
      'client_attribution_metadata[payment_intent_creation_flow]': 'deferred',
      'client_attribution_metadata[payment_method_selection_flow]': 'automatic',
      'client_attribution_metadata[merchant_integration_additional_elements][0]': 'payment',
      'client_attribution_metadata[merchant_integration_additional_elements][1]': 'address',
      'consent[terms_of_service]': 'accepted',
      key: checkout.publishableKey,
      _stripe_version: STRIPE_VERSION,
    });
    const resp = this.stripe.api(
      'POST',
      this.stripeUrl(`/v1/payment_pages/${encodeURIComponent(checkout.sessionId)}/confirm`),
      formHeaders(checkout.region.browserLocale),
      values.toString(),
    );
    try {
      resp.requireOk('确认 PayPal Checkout');
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (msg.includes('payment_method_types_mismatch')) {
        throw new PayPalLinkNotFoundError('未提取到 PayPal 链接: Stripe Checkout 未开放 PayPal 支付方式');
      }
      throw err;
    }
    return resp.jsonObject();
  }

  private redirectAfterConfirm(
    accessToken: string,
    checkout: CheckoutState,
    stripeCtx: StripeContext,
    payload: Record<string, unknown>,
    reconfirm: () => Record<string, unknown>,
  ): string {
    const direct = extractRedirectUrl(payload);
    if (direct) return direct;
    let approved = false;
    if (submissionState(payload) === 'requires_approval') {
      this.approveCheckout(accessToken, checkout);
      approved = true;
      const retried = this.retryConfirmRedirect(reconfirm, 5);
      if (retried) return retried;
    }
    const { redirectUrl, needsApproval, err } = this.pollRedirect(checkout, stripeCtx);
    if (!err && redirectUrl) return redirectUrl;
    if (needsApproval && !approved) {
      this.approveCheckout(accessToken, checkout);
      const retried = this.retryConfirmRedirect(reconfirm, 5);
      if (retried) return retried;
      const after = this.pollRedirect(checkout, stripeCtx, 45_000);
      if (after.err) throw after.err;
      if (after.redirectUrl) return after.redirectUrl;
    }
    if (err) throw err;
    throw new Error('Stripe 未返回 PayPal redirect URL');
  }

  private retryConfirmRedirect(reconfirm: () => Record<string, unknown>, attempts: number): string {
    for (let i = 0; i < attempts; i += 1) {
      try {
        const url = extractRedirectUrl(reconfirm());
        if (url) return url;
      } catch {
        // retry
      }
      if (i + 1 < attempts) runtimeSleep((i + 1) * 1000);
    }
    return '';
  }

  private approveCheckout(accessToken: string, checkout: CheckoutState): void {
    const headers = jsonHeaders(checkout.region.browserLocale);
    headers.Authorization = `Bearer ${accessToken}`;
    headers.Origin = 'https://chatgpt.com';
    headers.Referer = 'https://chatgpt.com/';
    this.chatGPT.api('POST', this.chatGPTUrl('/backend-api/sentinel/ping'), headers, '{}');
    const entity = checkout.processorEntity || (checkout.country === 'US' ? 'openai_llc' : 'openai_ie');
    headers.Referer = `https://chatgpt.com/checkout/${entity}/${checkout.sessionId}`;
    headers['x-openai-target-path'] = '/backend-api/payments/checkout/approve';
    headers['x-openai-target-route'] = '/backend-api/payments/checkout/approve';
    const resp = this.chatGPT.api(
      'POST',
      this.chatGPTUrl('/backend-api/payments/checkout/approve'),
      headers,
      JSON.stringify({ checkout_session_id: checkout.sessionId, processor_entity: entity }),
    );
    resp.requireOk('批准 ChatGPT Checkout');
    const payload = resp.jsonObject();
    if (strVal(payload.result).toLowerCase() !== 'approved') {
      throw new Error(`ChatGPT approve 返回异常: ${String(payload.result)}`);
    }
  }

  private pollRedirect(
    checkout: CheckoutState,
    stripeCtx: StripeContext,
    overrideTimeoutMs?: number,
  ): { redirectUrl: string; needsApproval: boolean; err?: Error } {
    const timeout = overrideTimeoutMs ?? this.pollTimeoutMs;
    const deadlineMs = am.runtime.now().unixMs + timeout;
    let lastState = '';
    while (am.runtime.now().unixMs < deadlineMs) {
      const values = new URLSearchParams({
        'elements_session_client[client_betas][0]': 'custom_checkout_server_updates_1',
        'elements_session_client[client_betas][1]': 'custom_checkout_manual_approval_1',
        'elements_session_client[elements_init_source]': 'custom_checkout',
        'elements_session_client[referrer_host]': 'chatgpt.com',
        'elements_session_client[session_id]': stripeCtx.elementsSessionId,
        'elements_session_client[stripe_js_id]': stripeCtx.stripeJsId,
        'elements_session_client[locale]': stripeCtx.locale,
        'elements_session_client[is_aggregation_expected]': 'false',
        'elements_options_client[saved_payment_method][enable_save]': 'never',
        'elements_options_client[saved_payment_method][enable_redisplay]': 'never',
        key: checkout.publishableKey,
        _stripe_version: STRIPE_VERSION,
      });
      const resp = this.stripe.api(
        'GET',
        `${this.stripeUrl(`/v1/payment_pages/${encodeURIComponent(checkout.sessionId)}`)}?${values.toString()}`,
        formHeaders(checkout.region.browserLocale),
      );
      resp.requireOk('轮询 Stripe Checkout');
      const payload = resp.jsonObject();
      const redirectUrl = extractRedirectUrl(payload);
      if (redirectUrl) return { redirectUrl, needsApproval: false };
      lastState = submissionState(payload);
      if (lastState === 'requires_approval') return { redirectUrl: '', needsApproval: true };
      if (lastState === 'failed') {
        return { redirectUrl: '', needsApproval: false, err: new Error('Stripe submission failed') };
      }
      runtimeSleep(this.pollIntervalMs);
    }
    return {
      redirectUrl: '',
      needsApproval: false,
      err: new Error(`Stripe redirect 轮询超时，state=${lastState}`),
    };
  }
}

export function splitPhoneNumber(
  phoneE164: string,
  defaultPrefix: string,
): { callingCode: string; number: string } {
  const phone = phoneE164
    .trim()
    .replace(/^\++/, '')
    .replace(/[\s\-()]/g, '');
  const prefix = defaultPrefix.trim().replace(/^\++/, '');
  if (!phone || !prefix || !phone.startsWith(prefix) || phone.length <= prefix.length) {
    throw new Error(`手机号与 PayPal 地区不匹配: ${phoneE164}`);
  }
  return { callingCode: prefix, number: phone.slice(prefix.length) };
}

function payPalGraphQL(
  client: OpenAIProtocolClient,
  referer: string,
  operation: string,
  variables: Record<string, unknown>,
  query: string,
  euat: string,
): Record<string, unknown> {
  const reqBody: Record<string, unknown> = { operationName: operation, variables, query };
  if (operation === 'SignUpNewMemberMutation') {
    reqBody.fn_sync_data = payPalFNSyncData(client, strVal(variables.token));
  }
  const token = firstNonEmpty(variables.token, variables.billingAgreementId);
  const country =
    firstNonEmpty(variables.country, nestedMap(variables, 'locale').country) || 'US';
  const targetUrl = `${PAYPAL_ORIGIN}/graphql?${operation}`;
  const headers = client.xhrHeaders(targetUrl, referer, 'application/json', '*/*');
  headers.Origin = PAYPAL_ORIGIN;
  headers['X-Requested-With'] = 'fetch';
  headers['X-App-Name'] = 'checkoutuinodeweb_weasley';
  headers['PayPal-Client-Context'] = token;
  headers['PayPal-Client-Metadata-Id'] = token;
  headers['X-Country'] = country;
  headers['X-Locale'] = `${languageForLocale(client.languageHeader())}_${country.toUpperCase()}`;
  if (euat) headers['X-PayPal-Internal-EUAT'] = euat;

  const resp = client.xhr('POST', targetUrl, headers, JSON.stringify(reqBody));
  const text = resp.text();
  if (resp.statusCode !== 200) {
    if (payPalLooksLikeChallenge(text)) {
      throw new PayPalChallengeError(operation, text);
    }
    throw new Error(`PayPal GraphQL ${operation}: HTTP ${resp.statusCode} ${resp.preview()}`);
  }
  try {
    return resp.jsonObject();
  } catch (err) {
    if (payPalLooksLikeChallenge(text)) {
      throw new PayPalChallengeError(operation, text);
    }
    throw new Error(`PayPal GraphQL ${operation} 响应无效: ${String(err)}`);
  }
}

function payPalRiskNumber(min: number, span: number): number {
  if (span <= 0) return min;
  return min + randomInt(span);
}

function payPalFNSyncData(client: OpenAIProtocolClient, token: string): string {
  const ua = client.runtime().userAgent;
  const now = am.runtime.now().unixMs;
  const dc = JSON.stringify({
    screen: {
      colorDepth: 24,
      pixelDepth: 24,
      height: 900,
      width: 1440,
      availHeight: 820,
      availWidth: 1440,
    },
    ua,
  });
  const payload = {
    SC_VERSION: '2.0.4',
    syncStatus: 'data',
    f: token,
    s: 'IWC_LOGIN_APP',
    chk: {
      ts: now,
      eteid: [
        -payPalRiskNumber(1_000_000_000, 11_000_000_000),
        payPalRiskNumber(1_000_000_000, 8_000_000_000),
        payPalRiskNumber(1_000_000_000, 8_000_000_000),
        -payPalRiskNumber(1_000_000_000, 11_000_000_000),
        payPalRiskNumber(1_000_000_000, 8_000_000_000),
        payPalRiskNumber(1_000_000_000, 8_000_000_000),
        null,
        null,
      ],
      tts: payPalRiskNumber(20, 60),
    },
    dc,
    wv: false,
    web_integration_type: 'WEB_REDIRECT',
    cookie_enabled: true,
    d: {
      ts2: `Di0:${payPalRiskNumber(12000, 12000)}Di1:${payPalRiskNumber(5, 13)}Di2:${payPalRiskNumber(80, 100)}Ui0:24Ui1:${payPalRiskNumber(40, 40)}Ui2:${payPalRiskNumber(45, 50)}Di3:${payPalRiskNumber(2000, 3000)}Di4:24Di5:${payPalRiskNumber(60, 80)}Uh:${payPalRiskNumber(2500, 3000)}`,
      rDT: `${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(17000, 38000)}:${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(17000, 38000)}:${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(18000, 38000)},${payPalRiskNumber(17000, 38000)}:${payPalRiskNumber(8000, 20000)},${payPalRiskNumber(20, 60)}`,
    },
  };
  return encodeURIComponent(JSON.stringify(payload));
}

export function warmPayPalSignup(
  client: OpenAIProtocolClient,
  bootstrap: PayPalBootstrapResult,
  region: PayPalRegion,
): void {
  try {
    payPalGraphQL(
      client,
      bootstrap.signupUrl,
      'DeferredFeature',
      {
        channel: 'WEB',
        countryCodeAsString: region.country,
        integrationType: 'XoSignupAuth',
        isBaslAsString: 'false',
        isForcedGuest: 'false',
        token: bootstrap.ecToken,
      },
      QUERY_DEFERRED,
      '',
    );
  } catch {
    // non-fatal warm-up
  }
  try {
    payPalGraphQL(
      client,
      bootstrap.signupUrl,
      'GriffinMetadataQuery',
      {
        countryCode: region.country,
        languageCode: languageForLocale(region.browserLocale),
        shippingCountryCode: region.country,
      },
      QUERY_GRIFFIN_METADATA,
      '',
    );
  } catch {
    // non-fatal
  }
  try {
    payPalGraphQL(
      client,
      bootstrap.signupUrl,
      'CheckoutSessionDataQuery',
      { token: bootstrap.ecToken },
      QUERY_CHECKOUT_SESSION,
      '',
    );
  } catch {
    // non-fatal
  }
  if (bootstrap.ecToken) {
    const appId = 'CHECKOUTUINODEWEB_ONBOARDING_LITE';
    try {
      client.api(
        'GET',
        `https://c6.paypal.com/v1/r/d/b/p3?f=${encodeURIComponent(bootstrap.ecToken)}&s=${encodeURIComponent(appId)}`,
      );
      client.api(
        'POST',
        'https://c6.paypal.com/v1/r/d/b/p1',
        {
          Accept: '*/*',
          'Content-Type': 'application/json',
          Origin: PAYPAL_ORIGIN,
          Referer: bootstrap.signupUrl,
        },
        JSON.stringify({
          appId,
          correlationId: bootstrap.ecToken,
          payload: {
            f: bootstrap.ecToken,
            s: appId,
            url: bootstrap.signupUrl,
            rvr: client.runtime().userAgent,
            ts: am.runtime.now().unixMs,
            screen: { width: 1440, height: 900, colorDepth: 24 },
          },
        }),
      );
    } catch {
      // ignore fraudnet error
    }
  }
}

export function initiatePayPalOTP(
  client: OpenAIProtocolClient,
  bootstrap: PayPalBootstrapResult,
  region: PayPalRegion,
  phoneE164: string,
): PayPalOTPChallenge {
  const { callingCode, number } = splitPhoneNumber(phoneE164, region.phonePrefix);
  const payload = payPalGraphQL(
    client,
    bootstrap.signupUrl,
    'InitiateRiskBasedTwoFactorPhoneConfirmationMutation',
    {
      locale: { country: region.country, lang: languageForLocale(region.browserLocale) },
      phoneCountry: region.country,
      phoneNumber: number,
      token: bootstrap.ecToken,
    },
    QUERY_INITIATE_OTP,
    '',
  );
  const val = nestedMap(payload, 'data', 'initiateRiskBasedTwoFactorPhoneConfirmation');
  const challenge: PayPalOTPChallenge = {
    authId: strVal(val.authId),
    challengeId: strVal(val.challengeId),
    state: strVal(val.state).toUpperCase(),
    phone: `+${callingCode}${number}`,
  };
  if (!challenge.authId || !challenge.challengeId) {
    throw new Error(`PayPal OTP 初始化失败: state=${challenge.state}`);
  }
  if (challenge.state && challenge.state !== 'PENDING' && challenge.state !== 'INITIATED') {
    throw new Error(`PayPal OTP 初始化状态异常: ${challenge.state}`);
  }
  return challenge;
}

export function confirmPayPalOTP(
  client: OpenAIProtocolClient,
  bootstrap: PayPalBootstrapResult,
  challenge: PayPalOTPChallenge,
  pin: string,
): void {
  const payload = payPalGraphQL(
    client,
    bootstrap.signupUrl,
    'ConfirmRiskBasedTwoFactorPhoneConfirmationMutation',
    {
      authId: challenge.authId,
      challengeId: challenge.challengeId,
      pin: pin.trim(),
      token: bootstrap.ecToken,
    },
    QUERY_CONFIRM_OTP,
    '',
  );
  const val = nestedMap(payload, 'data', 'confirmRiskBasedTwoFactorPhoneConfirmation');
  const state = strVal(val.state).toUpperCase();
  if (state !== 'CONFIRMED') {
    throw new Error(`PayPal OTP 验证失败: state=${state}`);
  }
}

export function signupPayPal(
  client: OpenAIProtocolClient,
  bootstrap: PayPalBootstrapResult,
  region: PayPalRegion,
  profile: PayPalSignupProfile,
): PayPalSignupResult {
  const { callingCode, number } = splitPhoneNumber(profile.phoneE164, region.phonePrefix);
  const firstName = profile.firstName.trim();
  const lastName = profile.lastName.trim();
  if (!firstName || !lastName || !profile.email.trim() || !profile.password.trim()) {
    throw new Error('PayPal 开户资料不完整');
  }
  const address: Record<string, unknown> = {
    line1: profile.address.line1,
    city: profile.address.city,
    postalCode: profile.address.postalCode,
    country: region.country,
    familyName: lastName,
    givenName: firstName,
    accountQuality: { autoCompleteType: 'MANUAL', isUserModified: true },
  };
  if (profile.address.state.trim()) address.state = profile.address.state;
  const emptyShipping = {
    line1: '',
    city: '',
    state: '',
    postalCode: '',
    country: region.country,
    familyName: lastName,
    givenName: firstName,
    accountQuality: { autoCompleteType: 'MANUAL', isUserModified: false },
  };
  const variables: Record<string, unknown> = {
    billingAddress: address,
    contentIdentifier:
      bootstrap.contentIdentifier ||
      `${region.country}:${languageForLocale(region.browserLocale)}:compliance.signupTerms`,
    country: region.country,
    email: profile.email.trim(),
    firstName,
    lastName,
    marketingOptOut: false,
    password: profile.password,
    phone: { countryCode: callingCode, number, type: 'MOBILE' },
    shippingAddress: emptyShipping,
    supportedThreeDsExperiences: ['IFRAME'],
    token: bootstrap.ecToken,
    legalAgreements: {},
  };
  if (profile.card) {
    variables.card = {
      cardNumber: profile.card.number.replace(/\s+/g, ''),
      expirationDate: profile.card.expirationDate.trim(),
      securityCode: profile.card.securityCode.trim(),
      type: profile.card.type.trim().toUpperCase(),
    };
  }
  const payload = payPalGraphQL(
    client,
    bootstrap.signupUrl,
    'SignUpNewMemberMutation',
    variables,
    QUERY_SIGNUP,
    '',
  );
  const buyer = nestedMap(payload, 'data', 'onboardAccount', 'buyer');
  let euat = strVal(nestedMap(buyer, 'auth').accessToken);
  const userId = strVal(buyer.userId);
  const errorsArr = Array.isArray(payload.errors) ? payload.errors : [];
  if (!euat && errorsArr.length > 0) {
    euat = strVal(nestedMap(errorsArr[0], 'errorData').accessToken);
  }
  if (!euat) {
    const suffix = errorsArr.length > 0 ? `: ${JSON.stringify(errorsArr[0])}` : '';
    throw new Error(`PayPal 开户响应缺少 accessToken${suffix}`);
  }
  return { euat, userId };
}

function buildHermesUrl(bootstrap: PayPalBootstrapResult): string {
  const params = new URLSearchParams();
  try {
    const parsed = new URL(bootstrap.signupUrl);
    const ssrt = parsed.searchParams.get('ssrt');
    if (ssrt) params.set('ssrt', ssrt);
    for (const k of ['country.x', 'locale.x']) {
      const v = parsed.searchParams.get(k);
      if (v) params.set(k, v);
    }
  } catch {
    // ignore
  }
  params.set('ul', '1');
  params.set('modxo_redirect_reason', 'guest_user');
  params.set('ba_token', bootstrap.baToken);
  params.set('token', bootstrap.ecToken);
  params.set('rcache', '1');
  params.set('cookieBannerVariant', 'hidden');
  params.set('fromSignupLite', 'true');
  params.set('addFIContingency', 'noretry');
  params.set('redirectToHermes', 'true');
  return `${PAYPAL_ORIGIN}/webapps/hermes?${params.toString()}`;
}

export function authorizePayPal(
  client: OpenAIProtocolClient,
  bootstrap: PayPalBootstrapResult,
  euat: string,
  withCard: boolean,
): PayPalAuthorization {
  const preference = withCard ? 'OPT_IN' : 'OPT_OUT';
  const headers: Record<string, string> = {
    Accept: 'text/html,*/*;q=0.8',
    Referer: bootstrap.signupUrl,
  };
  if (euat) headers['X-PayPal-Internal-EUAT'] = euat;

  const dropResp = client.document(`${PAYPAL_ORIGIN}/checkoutweb/drop`, headers);
  if (payPalLooksLikeChallenge(dropResp.text())) {
    throw new PayPalChallengeError('review drop', dropResp.text());
  }
  if (dropResp.statusCode >= 400) {
    throw new Error(`打开 PayPal review 前置页失败: HTTP ${dropResp.statusCode}`);
  }

  const hermesUrl = buildHermesUrl(bootstrap);
  const hermesResp = client.document(hermesUrl, headers);
  if (payPalLooksLikeChallenge(hermesResp.text())) {
    throw new PayPalChallengeError('review', hermesResp.text());
  }
  if (hermesResp.statusCode >= 400) {
    throw new Error(`打开 PayPal review 页失败: HTTP ${hermesResp.statusCode}`);
  }

  const targetUrl = `${PAYPAL_ORIGIN}/graphql/`;
  const authHeaders = client.xhrHeaders(targetUrl, hermesUrl, 'application/json', '*/*');
  authHeaders.Origin = PAYPAL_ORIGIN;
  authHeaders['X-Requested-With'] = 'fetch';
  authHeaders['X-App-Name'] = 'checkoutuinodeweb';
  if (euat.trim()) authHeaders['X-PayPal-Internal-EUAT'] = euat.trim();

  const resp = client.xhr(
    'POST',
    targetUrl,
    authHeaders,
    JSON.stringify([
      {
        operationName: 'authorize',
        variables: {
          billingAgreementId: bootstrap.ecToken,
          fundingPreference: { balancePreference: preference },
          legalAgreements: {},
        },
        query: QUERY_AUTHORIZE,
      },
    ]),
  );
  const text = resp.text();
  if (resp.statusCode !== 200) {
    if (payPalLooksLikeChallenge(text)) {
      throw new PayPalChallengeError('authorize', text);
    }
    throw new Error(`PayPal GraphQL authorize: HTTP ${resp.statusCode} ${resp.preview()}`);
  }
  let batch: unknown;
  try {
    batch = JSON.parse(text);
  } catch {
    throw new Error('PayPal GraphQL authorize 响应无效');
  }
  if (!Array.isArray(batch) || batch.length === 0) {
    throw new Error('PayPal GraphQL authorize 响应无效');
  }
  const first = asObj(batch[0]);
  if (Array.isArray(first.errors) && first.errors.length > 0) {
    throw new Error(`PayPal GraphQL authorize: ${JSON.stringify(first.errors[0])}`);
  }
  const value = nestedMap(first, 'data', 'billing', 'authorize');
  const result: PayPalAuthorization = {
    baToken: strVal(value.billingAgreementToken),
    userId: strVal(nestedMap(value, 'buyer').userId),
    returnUrl: strVal(nestedMap(value, 'returnURL').href),
  };
  if (!result.returnUrl) {
    throw new Error('PayPal authorize 未返回 returnURL');
  }
  return result;
}

export function completePayPalReturn(client: OpenAIProtocolClient, returnUrl: string): void {
  if (!returnUrl.trim()) {
    throw new Error('PayPal returnURL 为空');
  }
  const resp = client.document(returnUrl.trim());
  if (resp.statusCode >= 400) {
    throw new Error(`PayPal 回跳失败: HTTP ${resp.statusCode}`);
  }
}
