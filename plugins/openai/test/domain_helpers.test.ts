import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import type { TaskConfig } from '@am/compat';
import { lookupCheckoutRegion } from '../src/checkout.ts';
import {
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_RATE_LIMITED,
  OPENAI_AT_LINK_PROXY_SCOPE,
  OPENAI_AT_LINK_STATE_ACTIVE_PROXY,
  OPENAI_AT_LINK_STATE_PROXY_POOL,
} from '../src/contract.ts';
import { lookupCountryISO2 } from '../src/country_catalog.ts';
import {
  OPENAI_ERROR_CODE_ACCOUNT_BANNED,
  OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID,
  OPENAI_ERROR_CODE_PHONE_CODE_INVALID,
  OPENAI_ERROR_CODE_PHONE_MAX_USAGE,
  OpenAIPhoneReplacementRequiredError,
  openAIErrorCanReplacePhone,
  openAIErrorCanResendPhoneCode,
  openAIErrorCodeFromBoundaryText,
  openAIErrorFromExternalCode,
  openAIErrorNeedsOAuthRefresh,
  openAIPhoneErrorFromExternalCode,
  openAIRegistrationStatusFromError,
  registrationFailureMessage,
  registrationStatusLabel,
} from '../src/errors.ts';
import { prepareLinkProxy, type LinkProxyStateAccessor } from '../src/linkproxy.ts';
import {
  VerificationCodeTracker,
  selectFreshVerificationCode,
} from '../src/mailcode.ts';
import { OpenAIProtocolClient } from '../src/protocol_client.ts';
import { ProPriceChecker, PRO_PRICE_STATUS_FREE, PRO_PRICE_STATUS_PAID } from '../src/proprice.ts';
import { addRationals, formatRationalDecimal, isZeroRational, parseRational } from '../src/rational.ts';
import { ShortLinkExtractor, extractShortLinkCheckoutID } from '../src/shortlink.ts';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

test('rational exact arithmetic parses fractions/decimals/exponents and detects zero', () => {
  const zero = parseRational('0.000');
  assert.ok(zero && isZeroRational(zero));
  assert.equal(formatRationalDecimal(zero!), '0');

  const a = parseRational('1/3')!;
  const b = parseRational('2/3')!;
  const sum = addRationals(a, b);
  assert.equal(formatRationalDecimal(sum), '1');

  const sci = parseRational('1.25e-2')!;
  assert.equal(formatRationalDecimal(sci, 6), '0.0125');
});

test('country_catalog and checkout region lookup resolve ISO codes and currencies', () => {
  const ph = lookupCountryISO2('ph');
  assert.ok(ph);
  assert.equal(ph.iso2, 'PH');
  assert.equal(ph.callingCode, '63');

  const usRegion = lookupCheckoutRegion('us');
  assert.equal(usRegion.country, 'US');
  assert.equal(usRegion.currency, 'USD');

  const defaultRegion = lookupCheckoutRegion('');
  assert.equal(defaultRegion.country, 'PH');
  assert.equal(defaultRegion.currency, 'PHP');
});

test('errors module maps OpenAI boundary texts, external codes, and phone recovery flags', () => {
  const bannedErr = openAIErrorFromExternalCode('account_deactivated', 'banned');
  assert.ok(bannedErr);
  assert.equal(bannedErr.code, OPENAI_ERROR_CODE_ACCOUNT_BANNED);
  assert.equal(openAIRegistrationStatusFromError(bannedErr), ACCOUNT_REGISTRATION_BANNED);
  assert.equal(registrationStatusLabel(ACCOUNT_REGISTRATION_BANNED), '封禁');
  assert.equal(registrationFailureMessage(ACCOUNT_REGISTRATION_RATE_LIMITED, ''), 'OpenAI 请求已限流');
  assert.equal(registrationStatusLabel(ACCOUNT_REGISTRATION_NO_MAIL), '无法收件');

  const oauthCode = openAIErrorCodeFromBoundaryText('Your login session expired (invalid_state)');
  assert.equal(oauthCode, OPENAI_ERROR_CODE_OAUTH_SESSION_INVALID);
  assert.equal(openAIErrorNeedsOAuthRefresh(new Error('OpenAI OAuth session invalid')), true);

  const phoneInvalid = openAIPhoneErrorFromExternalCode('invalid_otp', 'invalid code');
  assert.ok(phoneInvalid);
  assert.equal(phoneInvalid.code, OPENAI_ERROR_CODE_PHONE_CODE_INVALID);
  assert.equal(openAIErrorCanResendPhoneCode(phoneInvalid), true);
  assert.equal(openAIErrorCanReplacePhone(phoneInvalid), true);

  const maxUsage = openAIPhoneErrorFromExternalCode('phone_max_usage_exceeded', 'too many accounts');
  assert.ok(maxUsage);
  assert.equal(maxUsage.code, OPENAI_ERROR_CODE_PHONE_MAX_USAGE);
  assert.equal(openAIErrorCanResendPhoneCode(maxUsage), false);
  assert.equal(openAIErrorCanReplacePhone(maxUsage), true);
  assert.equal(openAIErrorCanReplacePhone(new OpenAIPhoneReplacementRequiredError('replace')), true);
});

test('mailcode selects newest unused fresh 6-digit verification code and avoids stale/reused codes', () => {
  const tracker = new VerificationCodeTracker();
  const requestedAt = 1_700_000_100_000;
  const messages = [
    { id: 'old-1', subject: 'Your OpenAI code is 111111', date: 1_700_000_050 },
    { id: 'new-1', subject: 'Your OpenAI code is 654321', date: 1_700_000_105 },
    { id: 'new-2', subject: 'Your OpenAI code is 777888', date: 1_700_000_110 },
  ];

  const first = selectFreshVerificationCode({
    messages,
    requestedAtMillis: requestedAt,
    accountEmail: 'user@outlook.com',
    tracker,
  });
  assert.equal(first?.code, '777888');

  const second = selectFreshVerificationCode({
    messages,
    requestedAtMillis: requestedAt,
    accountEmail: 'user@outlook.com',
    tracker,
  });
  assert.equal(second?.code, '654321');

  const third = selectFreshVerificationCode({
    messages,
    requestedAtMillis: requestedAt,
    accountEmail: 'user@outlook.com',
    tracker,
  });
  assert.equal(third, null);
});

test('ProPriceChecker and ShortLinkExtractor use mock am.protocol cleanly', async () => {
  await withMockAm(
    {
      'runtime.stateGet': () => ({ value: '', exists: false }),
      'runtime.stateSet': () => ({}),
      'crypto.randomBytes': (params) => {
        const p = (params ?? {}) as { size?: number; encoding?: 'hex' | 'base64' };
        const buf = crypto.randomBytes(p.size ?? 16);
        const encoding = p.encoding ?? 'hex';
        return { data: buf.toString(encoding), encoding, size: buf.length };
      },
      'protocol.open': () => ({ handle: 'h-1' }),
      'protocol.snapshot': () => ({ cookies: {} }),
      'protocol.close': () => ({}),
      'protocol.request': (params) => {
        const p = (params ?? {}) as { url?: string; method?: string };
        const url = String(p.url ?? '');
        if (url.includes('/checkout_pricing_config/configs/')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(JSON.stringify({ currency_config: { symbol_code: 'USD' } })),
          };
        }
        if (url.endsWith('/backend-api/payments/checkout')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(
              JSON.stringify({ checkout_session_id: 'oaics_abc123', processor_entity: 'openai_llc' }),
            ),
          };
        }
        if (url.endsWith('/backend-api/payments/checkout/update')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(JSON.stringify({ checkout_session_id: 'oaics_abc123' })),
          };
        }
        if (url.endsWith('/backend-api/payments/checkout/taxes')) {
          const isFree = url.includes('chatgpt.com') && globalMode === 'free';
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(
              JSON.stringify({
                total_summary: { due: isFree ? '0.00' : '200.00' },
              }),
            ),
          };
        }
        if (url.endsWith('/backend-api/payments/checkout/confirm')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(JSON.stringify({ url: 'https://pay.openai.com/c/pay/short123' })),
          };
        }
        throw new Error(`unexpected URL: ${url}`);
      },
    } satisfies MockHandlers,
    async () => {
      const client = new OpenAIProtocolClient({ role: 'test', persistToState: false });
      const checker = new ProPriceChecker(client);

      globalMode = 'free';
      const freeRes = checker.check('jwt-token', 'US');
      assert.equal(freeRes.status, PRO_PRICE_STATUS_FREE);
      assert.equal(freeRes.amount, '0');
      assert.equal(freeRes.checkoutSessionId, 'oaics_abc123');

      globalMode = 'paid';
      const paidRes = checker.check('jwt-token', 'US');
      assert.equal(paidRes.status, PRO_PRICE_STATUS_PAID);
      assert.equal(paidRes.amount, '200');

      const shortId = extractShortLinkCheckoutID({ data: { session: { id: 'cs_live_xyz999' } } });
      assert.equal(shortId, 'cs_live_xyz999');

      globalMode = 'free';
      const extractor = new ShortLinkExtractor(client);
      const shortRes = extractor.extract('jwt-token', lookupCheckoutRegion('PH'));
      assert.ok(shortRes.url.startsWith('https://'));
      assert.equal(shortRes.checkoutSessionId, 'oaics_abc123');
      assert.equal(shortRes.country, 'PH');
      client.syncAndClose();
    },
  );
});

let globalMode: 'free' | 'paid' = 'free';

test('prepareLinkProxy rotates candidates from proxy pool state and switches worker proxy', async () => {
  const store = new Map<string, string>();
  let activeProxy: unknown;
  const switched: unknown[] = [];

  await withMockAm(
    {
      'runtime.log': () => ({}),
      'proxy.listCandidates': () => [
        { id: 'cand-1', host: '1.1.1.1', port: 8001, country: 'US' },
        { id: 'cand-2', host: '2.2.2.2', port: 8002, country: 'US' },
      ],
      'proxy.switchWorker': (params) => {
        const req = (params as { request?: { candidate?: { id?: string; host?: string; port?: number } } })
          ?.request;
        switched.push(req);
        return {
          proxy: {
            enabled: true,
            id: req?.candidate?.id,
            host: req?.candidate?.host,
            port: req?.candidate?.port,
          },
        };
      },
    },
    async () => {
      const accessor: LinkProxyStateAccessor = {
        getStateValue: (k) => store.get(k) ?? '',
        setStateValue: (k, v) => {
          store.set(k, v);
        },
        setProxy: (b) => {
          activeProxy = b;
        },
        getProtocolClient: () => undefined,
      };
      const task = {
        id: 'task-1',
        runtime: {},
        [OPENAI_AT_LINK_PROXY_SCOPE]: { enabled: true, source: 'resin' },
        module: { proxyMode: 'rotate' },
      } as unknown as TaskConfig;

      prepareLinkProxy(task, accessor, 0);
      assert.ok(store.get(OPENAI_AT_LINK_STATE_PROXY_POOL));
      assert.ok(String(store.get(OPENAI_AT_LINK_STATE_ACTIVE_PROXY)).startsWith('cand-1|'));
      assert.equal((activeProxy as { host?: string }).host, '1.1.1.1');

      prepareLinkProxy(task, accessor, 1);
      assert.ok(String(store.get(OPENAI_AT_LINK_STATE_ACTIVE_PROXY)).startsWith('cand-2|'));
      assert.equal((activeProxy as { host?: string }).host, '2.2.2.2');
      assert.equal(switched.length, 2);
    },
  );
});
