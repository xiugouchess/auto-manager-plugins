import type { CheckoutRegion } from './checkout.ts';
import type { OpenAIProtocolClient } from './protocol_client.ts';
import { extractCheckoutAmountState, extractProcessorEntity } from './proprice.ts';
import { formatRationalDecimal, isZeroRational } from './rational.ts';

const DEFAULT_CHATGPT_BASE_URL = 'https://chatgpt.com';
const CHECKOUT_ID_PATTERN = /(?:oaics_[A-Za-z0-9]+|cs_(?:live|test)_[A-Za-z0-9]+|cs_[A-Za-z0-9]+)/;

export interface ShortLinkResult {
  url: string;
  checkoutSessionId: string;
  processorEntity: string;
  country: string;
  currency: string;
  amount: string;
  amountSource: string;
}

function asObj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractShortLinkCheckoutID(payload: unknown): string {
  const obj = asObj(payload);
  if (obj) {
    for (const key of ['checkout_session_id', 'session_id', 'id']) {
      const candidate = String(obj[key] ?? '').trim();
      if (candidate.startsWith('oaics_') || candidate.startsWith('cs_')) {
        return candidate;
      }
    }
    for (const key of ['checkout_session', 'checkout', 'session', 'data', 'raw']) {
      const found = extractShortLinkCheckoutID(obj[key]);
      if (found) return found;
    }
    const raw = JSON.stringify(obj);
    const match = CHECKOUT_ID_PATTERN.exec(raw);
    if (match?.[0]) return match[0];
    return '';
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = extractShortLinkCheckoutID(item);
      if (found) return found;
    }
  }
  return '';
}

function compactID(value: string): string {
  const trimmed = value.trim();
  return trimmed.length <= 24 ? trimmed : `${trimmed.slice(0, 24)}...`;
}

export class ShortLinkExtractor {
  private readonly chatGPT: OpenAIProtocolClient;
  private readonly chatGPTBaseURL: string;

  constructor(chatGPT: OpenAIProtocolClient, chatGPTBaseURL = DEFAULT_CHATGPT_BASE_URL) {
    this.chatGPT = chatGPT;
    this.chatGPTBaseURL = (chatGPTBaseURL.trim() || DEFAULT_CHATGPT_BASE_URL).replace(/\/+$/, '');
  }

  private url(path: string): string {
    return `${this.chatGPTBaseURL}${path}`;
  }

  private checkoutReferer(processorEntity: string, checkoutID: string): string {
    return `https://chatgpt.com/checkout/${encodeURIComponent(processorEntity)}/${encodeURIComponent(checkoutID)}`;
  }

  private postJSON(
    accessToken: string,
    region: CheckoutRegion,
    path: string,
    referer: string,
    payload: Record<string, unknown>,
    operation: string,
  ): Record<string, unknown> {
    const headers = this.chatGPT.browserHeaders(referer, 'application/json', '*/*');
    headers.Authorization = `Bearer ${accessToken}`;
    headers.Origin = 'https://chatgpt.com';
    headers.Referer = referer;
    headers['oai-language'] = region.browserLocale;
    const deviceId = this.chatGPT.deviceId().trim();
    if (deviceId) {
      headers['oai-device-id'] = deviceId;
    }
    headers['x-openai-target-path'] = path;
    headers['x-openai-target-route'] = path;
    const resp = this.chatGPT.api('POST', this.url(path), headers, JSON.stringify(payload));
    resp.requireOk(operation);
    return resp.jsonObject();
  }

  extract(accessToken: string, region: CheckoutRegion): ShortLinkResult {
    const token = accessToken.trim();
    if (!token) {
      throw new Error('Access Token 为空');
    }
    if (!region.country || !region.currency) {
      throw new Error('Checkout 国家配置无效');
    }
    const createPayload = this.postJSON(
      token,
      region,
      '/backend-api/payments/checkout',
      'https://chatgpt.com/',
      {
        entry_point: 'all_plans_pricing_modal',
        plan_name: 'chatgptplusplan',
        billing_details: { country: region.country, currency: region.currency },
        checkout_ui_mode: 'custom',
        promo_campaign: {
          promo_campaign_id: 'plus-1-month-free',
          is_coupon_from_query_param: false,
        },
      },
      '阶段1 checkout create',
    );
    let checkoutID = extractShortLinkCheckoutID(createPayload);
    if (!checkoutID) {
      throw new Error('阶段1返回中没有 checkout_session_id');
    }
    let processorEntity = extractProcessorEntity(createPayload, region.country);
    if (!processorEntity) {
      throw new Error('Checkout 响应缺少 processor_entity');
    }

    const updatePayload = this.postJSON(
      token,
      region,
      '/backend-api/payments/checkout/update',
      this.checkoutReferer(processorEntity, checkoutID),
      {
        checkout_session_id: checkoutID,
        processor_entity: processorEntity,
        plan_name: 'chatgptplusplan',
        price_interval: 'month',
        seat_quantity: 1,
        billing_details: { country: region.country, currency: region.currency },
        promo_campaign: {
          promo_campaign_id: 'plus-1-month-free',
          is_coupon_from_query_param: false,
        },
        checkout_ui_mode: 'custom',
      },
      '阶段2 checkout update',
    );
    const updatedID = extractShortLinkCheckoutID(updatePayload);
    if (updatedID) checkoutID = updatedID;
    const updatedEntity = extractProcessorEntity(updatePayload, region.country);
    if (updatedEntity) processorEntity = updatedEntity;

    let amountState = extractCheckoutAmountState(updatePayload);
    if (!amountState.source) {
      const taxPayload = this.postJSON(
        token,
        region,
        '/backend-api/payments/checkout/taxes',
        this.checkoutReferer(processorEntity, checkoutID),
        {
          checkout_session_id: checkoutID,
          processor_entity: processorEntity,
          billing_country: region.country,
          billing_currency: region.currency,
          currency: region.currency,
        },
        'checkout taxes',
      );
      amountState = extractCheckoutAmountState(taxPayload);
    }
    if (!amountState.source) {
      throw new Error('金额校验失败：上游没有返回可验证的金额字段');
    }
    if (!isZeroRational(amountState.amount)) {
      throw new Error(
        `零元校验失败：amount=${formatRationalDecimal(amountState.amount)}, source=${amountState.source}`,
      );
    }
    if (!checkoutID.startsWith('oaics_')) {
      throw new Error(`短链类型校验失败：返回 ${compactID(checkoutID)}，期望 oaics_`);
    }
    return {
      url: `${this.chatGPTBaseURL}/checkout/${processorEntity}/${checkoutID}`,
      checkoutSessionId: checkoutID,
      processorEntity,
      country: region.country,
      currency: region.currency,
      amount: formatRationalDecimal(amountState.amount),
      amountSource: amountState.source,
    };
  }
}
