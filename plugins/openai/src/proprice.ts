import { normalizeCountry } from './country_catalog.ts';
import type { OpenAIProtocolClient } from './protocol_client.ts';
import { addRationals, formatRationalDecimal, isZeroRational, parseRational, type BigRational } from './rational.ts';

export const PRO_PRICE_PLAN_NAME = 'chatgptprolite';
export const PRO_PRICE_STATUS_FREE = 'free';
export const PRO_PRICE_STATUS_PAID = 'paid';

const DEFAULT_CHATGPT_BASE_URL = 'https://chatgpt.com';

export interface ProPriceResult {
  status: string;
  planName: string;
  checkoutSessionId: string;
  processorEntity: string;
  country: string;
  currency: string;
  amount: string;
  amountSource: string;
}

interface RegionSpec {
  country: string;
  currency: string;
  browserLocale: string;
}

function asObj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractCheckoutID(payload: unknown): string {
  const obj = asObj(payload);
  if (obj) {
    for (const key of ['checkout_session_id', 'session_id', 'id']) {
      const candidate = String(obj[key] ?? '').trim();
      if (candidate.startsWith('oaics_') || candidate.startsWith('cs_')) {
        return candidate;
      }
    }
    for (const key of ['checkout_session', 'checkout', 'session', 'data', 'raw']) {
      const found = extractCheckoutID(obj[key]);
      if (found) return found;
    }
    return '';
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = extractCheckoutID(item);
      if (found) return found;
    }
  }
  return '';
}

export function extractProcessorEntity(payload: unknown, country: string): string {
  const obj = asObj(payload);
  if (obj) {
    for (const key of ['processor_entity', 'processorEntity']) {
      const val = obj[key];
      if (val !== null && val !== undefined) {
        const candidate = String(val).trim();
        if (candidate && candidate !== 'undefined') {
          return candidate;
        }
      }
    }
    for (const key of ['checkout_session', 'checkout', 'session', 'data', 'raw']) {
      const found = extractProcessorEntity(obj[key], '');
      if (found) return found;
    }
  }
  const c = country.trim().toUpperCase();
  if (!c) return '';
  if (c === 'US' || c === 'AU') return 'openai_llc';
  return 'openai_ie';
}

function ratFromAny(value: unknown): BigRational | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return parseRational(text);
}

function pathJoin(base: string, field: string): string {
  return base ? `${base}.${field}` : field;
}

export function extractCheckoutAmountState(payload: unknown): { amount: BigRational; source: string } {
  const candidates: Array<{ path: string; value: Record<string, unknown> }> = [];
  const queue: Array<{ path: string; value: unknown }> = [{ path: '', value: payload }];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (Array.isArray(item.value)) {
      item.value.forEach((nested, idx) => {
        if (nested && typeof nested === 'object') {
          queue.push({ path: `${item.path}[${idx}]`, value: nested });
        }
      });
    } else if (item.value && typeof item.value === 'object') {
      const obj = item.value as Record<string, unknown>;
      candidates.push({ path: item.path, value: obj });
      for (const [key, nested] of Object.entries(obj)) {
        if (nested && typeof nested === 'object') {
          queue.push({ path: pathJoin(item.path, key), value: nested });
        }
      }
    }
  }

  for (const item of candidates) {
    const total = asObj(item.value.total_summary);
    if (total) {
      const amount = ratFromAny(total.due);
      if (amount) return { amount, source: pathJoin(item.path, 'total_summary.due') };
    }
    const invoice = asObj(item.value.invoice);
    if (invoice) {
      const amount = ratFromAny(invoice.amount_due);
      if (amount) return { amount, source: pathJoin(item.path, 'invoice.amount_due') };
    }
  }
  for (const item of candidates) {
    for (const key of ['amount_due', 'amount_total', 'total']) {
      const amount = ratFromAny(item.value[key]);
      if (amount) return { amount, source: pathJoin(item.path, key) };
    }
  }
  for (const item of candidates) {
    const lineItems = item.value.line_items;
    if (!Array.isArray(lineItems)) continue;
    let sum: BigRational = { num: 0n, den: 1n };
    let found = false;
    for (const rawLine of lineItems) {
      const line = asObj(rawLine);
      if (!line) continue;
      const amount = ratFromAny(line.amount);
      if (!amount) continue;
      sum = addRationals(sum, amount);
      found = true;
    }
    if (found) {
      return { amount: sum, source: pathJoin(item.path, 'line_items.amount') };
    }
  }
  return { amount: { num: 0n, den: 1n }, source: '' };
}

export class ProPriceChecker {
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

  private setHeaders(
    headers: Record<string, string>,
    accessToken: string,
    region: RegionSpec,
    path: string,
    route: string,
  ): void {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
    headers.Origin = 'https://chatgpt.com';
    if (region.browserLocale) {
      headers['OAI-Language'] = region.browserLocale;
    }
    const deviceId = this.chatGPT.deviceId().trim();
    if (deviceId) {
      headers['OAI-Device-ID'] = deviceId;
    }
    headers['X-OpenAI-Target-Path'] = path;
    headers['X-OpenAI-Target-Route'] = route || path;
  }

  private getJSON(
    accessToken: string,
    region: RegionSpec,
    path: string,
    route: string,
    operation: string,
  ): Record<string, unknown> {
    const targetURL = this.url(path);
    const headers = this.chatGPT.browserHeaders('https://chatgpt.com/', '', 'application/json, text/plain, */*');
    this.setHeaders(headers, accessToken, region, path, route);
    const resp = this.chatGPT.api('GET', targetURL, headers);
    resp.requireOk(operation);
    return resp.jsonObject();
  }

  private postJSON(
    accessToken: string,
    region: RegionSpec,
    path: string,
    route: string,
    referer: string,
    payload: Record<string, unknown>,
    operation: string,
  ): Record<string, unknown> {
    const targetURL = this.url(path);
    const headers = this.chatGPT.browserHeaders(referer, 'application/json', '*/*');
    this.setHeaders(headers, accessToken, region, path, route);
    const resp = this.chatGPT.api('POST', targetURL, headers, JSON.stringify(payload));
    resp.requireOk(operation);
    return resp.jsonObject();
  }

  check(accessToken: string, countryHint: string): ProPriceResult {
    const token = accessToken.trim();
    if (!token) {
      throw new Error('Access Token 为空');
    }
    const country = normalizeCountry(countryHint) || 'US';
    const browserLocale = 'en-US';
    const currencyCfgResp = this.getJSON(
      token,
      { country, currency: '', browserLocale },
      `/backend-api/checkout_pricing_config/configs/${encodeURIComponent(country)}`,
      '/backend-api/checkout_pricing_config/configs/{country_code}',
      '获取Pro价格币种配置',
    );
    const currencyConfig = asObj(currencyCfgResp.currency_config);
    const currency = String(currencyConfig?.symbol_code ?? '').trim().toUpperCase();
    if (!currency) {
      throw new Error('Pro价格币种配置缺少 symbol_code');
    }
    const region: RegionSpec = { country, currency, browserLocale };

    const createPayload = this.postJSON(
      token,
      region,
      '/backend-api/payments/checkout',
      '/backend-api/payments/checkout',
      'https://chatgpt.com/',
      {
        entry_point: 'all_plans_pricing_modal',
        plan_name: PRO_PRICE_PLAN_NAME,
        billing_details: { country: region.country, currency: region.currency },
        checkout_ui_mode: 'custom',
      },
      'Pro checkout create',
    );
    let checkoutID = extractCheckoutID(createPayload);
    if (!checkoutID) {
      throw new Error('Pro checkout create 响应缺少 checkout_session_id');
    }
    let processorEntity = extractProcessorEntity(createPayload, region.country);
    if (!processorEntity) {
      throw new Error('Pro checkout create 响应缺少 processor_entity');
    }

    const updatePayload = this.postJSON(
      token,
      region,
      '/backend-api/payments/checkout/update',
      '/backend-api/payments/checkout/update',
      this.checkoutReferer(processorEntity, checkoutID),
      {
        checkout_session_id: checkoutID,
        processor_entity: processorEntity,
        plan_name: PRO_PRICE_PLAN_NAME,
        price_interval: 'month',
        seat_quantity: 1,
        billing_details: { country: region.country, currency: region.currency },
        checkout_ui_mode: 'custom',
      },
      'Pro checkout update',
    );
    const updatedID = extractCheckoutID(updatePayload);
    if (updatedID) checkoutID = updatedID;
    const updatedEntity = extractProcessorEntity(updatePayload, region.country);
    if (updatedEntity) processorEntity = updatedEntity;

    let amountState = extractCheckoutAmountState(updatePayload);
    if (!amountState.source) {
      const taxPayload = this.postJSON(
        token,
        region,
        '/backend-api/payments/checkout/taxes',
        '/backend-api/payments/checkout/taxes',
        this.checkoutReferer(processorEntity, checkoutID),
        {
          checkout_session_id: checkoutID,
          processor_entity: processorEntity,
          billing_country: region.country,
          billing_currency: region.currency,
          currency: region.currency,
        },
        'Pro checkout taxes',
      );
      amountState = extractCheckoutAmountState(taxPayload);
    }
    if (!amountState.source) {
      throw new Error('Pro价格校验失败：上游没有返回可验证的金额字段');
    }
    const status = isZeroRational(amountState.amount) ? PRO_PRICE_STATUS_FREE : PRO_PRICE_STATUS_PAID;
    return {
      status,
      planName: PRO_PRICE_PLAN_NAME,
      checkoutSessionId: checkoutID,
      processorEntity,
      country: region.country,
      currency: region.currency,
      amount: formatRationalDecimal(amountState.amount),
      amountSource: amountState.source,
    };
  }
}
