import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import {
  OPENAI_AT_LINK_STATE_ATTEMPT,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL,
  OPENAI_PAYPAL_STATE_BOOTSTRAP,
  OPENAI_PAYPAL_STATE_PROFILE,
  OPENAI_SIGNAL_LINK_RETRY,
  OPENAI_SIGNAL_PAYPAL_RELOGIN,
  OPENAI_STATE_PERSONAL_ACCESS_TOKEN,
} from '../src/contract.ts';
import { isPayPalBAUrl } from '../src/paypal/bootstrap.ts';
import { PayPalChallengeError, payPalLooksLikeChallenge, solvePayPalChallenge } from '../src/paypal/challenge.ts';
import { splitPhoneNumber } from '../src/paypal/client.ts';
import {
  executePayPalGenerateStripeLink,
  executePayPalPhoneVerification,
} from '../src/paypal/nodes.ts';
import { lookupPayPalRegion } from '../src/paypal/regions.ts';
import { OpenAIProtocolClient, OpenAIProtocolResponse } from '../src/protocol_client.ts';
import { OpenAIRuntimeSession } from '../src/runtime.ts';
import {
  IntegrityStateManager,
  SENTINEL_INTEGRITY_COOKIE_NAME,
  SENTINEL_PROOF_PREFIX,
  SentinelState,
  formatJavaScriptDateString,
  generateProofToken,
  runSentinelSDKInSandbox,
  sentinelTimezoneContext,
} from '../src/sentinel.ts';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function protocolHandlers(extra: MockHandlers = {}): MockHandlers {
  const stateMap = new Map<string, string>();
  let snapshotCookies: Record<string, unknown> = {};
  return {
    'runtime.log': () => ({}),
    'runtime.logEvent': () => ({}),
    'runtime.setPhoneVerification': () => ({}),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'runtime.stateGet': (params) => {
      const key = String((params as { key?: string })?.key ?? '');
      return stateMap.has(key) ? { value: stateMap.get(key)!, exists: true } : { value: '', exists: false };
    },
    'runtime.stateSet': (params) => {
      const p = (params ?? {}) as { key?: string; value?: string };
      stateMap.set(String(p.key ?? ''), String(p.value ?? ''));
      return {};
    },
    'runtime.now': (params) => {
      const tz = String((params as { timezone?: string })?.timezone ?? '');
      if (tz === 'America/Los_Angeles') {
        return { unixMs: 1_720_000_000_000, timezone: tz, offsetMinutes: -420, zoneName: 'PDT' };
      }
      return { unixMs: 1_720_000_000_000, timezone: tz || 'UTC', offsetMinutes: 0, zoneName: 'UTC' };
    },
    'crypto.randomBytes': (params) => {
      const p = (params ?? {}) as { size?: number; encoding?: 'hex' | 'base64' };
      const buf = crypto.randomBytes(p.size ?? 16);
      const encoding = p.encoding ?? 'hex';
      return { data: buf.toString(encoding), encoding, size: buf.length };
    },
    'protocol.open': () => ({ handle: 'proto-1' }),
    'protocol.snapshot': () => ({ cookies: snapshotCookies }),
    'protocol.replaceWebSession': (params) => {
      const snap = (params as { snapshot?: { cookies?: Record<string, unknown> } })?.snapshot;
      if (snap?.cookies) snapshotCookies = snap.cookies;
      return {};
    },
    'protocol.close': () => ({}),
    ...extra,
  };
}

test('sentinel uses am.runtime.now({ timezone }), computes proof tokens, tracks integrity, and runs sandbox eval', async () => {
  const sandboxCalls: unknown[] = [];
  await withMockAm(
    protocolHandlers({
      'sandbox.eval': (params) => {
        sandboxCalls.push(params);
        return { result: 'sandbox-sentinel-token-123' };
      },
    }),
    async () => {
      const tzCtx = sentinelTimezoneContext('America/Los_Angeles');
      assert.equal(tzCtx.offsetMinutes, -420);
      assert.equal(tzCtx.timezoneName, 'Pacific Daylight Time');

      const formatted = formatJavaScriptDateString('America/Los_Angeles', 1_720_000_000_000);
      assert.ok(formatted.includes('GMT-0700 (Pacific Daylight Time)'));

      const client = new OpenAIProtocolClient({ role: 'sentinel-test', persistToState: false });
      const sentinelState = new SentinelState();
      sentinelState.proofSid = 'sid-1';
      const proof = generateProofToken(client, sentinelState, 1_719_999_990_000, {
        ...sentinelState.requirements,
        proofOfWork: { required: true, seed: '0.123456', difficulty: '0' },
      });
      assert.ok(proof.startsWith(SENTINEL_PROOF_PREFIX));
      assert.ok(proof.endsWith('~S'));

      // Sandbox eval never uses plugin eval() and strictly calls host am.sandbox.eval
      const sdkToken = runSentinelSDKInSandbox({
        mode: 'proof',
        sdkSource: 'globalThis.SentinelSDK = { token: async () => "x" };',
        flow: 'chatgpt_web',
        client,
        pageUrl: 'https://chatgpt.com/',
        frameUrl: 'https://chatgpt.com/backend-api/sentinel/frame.html',
        documentCookie: 'oai-did=abc',
      });
      assert.equal(sdkToken, 'sandbox-sentinel-token-123');
      assert.equal(sandboxCalls.length, 1);

      // IntegrityStateManager applies X-OAI-IS-Update cookie when current state matches expected
      const ism = new IntegrityStateManager();
      const hdrs: Record<string, string> = {};
      const prepReq = ism.prepare(client, hdrs, 'https://chatgpt.com/backend-api/sentinel/req');
      assert.equal(hdrs['X-OAI-IS-Observation'], 'v1.r.m');
      const resp = new OpenAIProtocolResponse({
        status: 200,
        headers: {
          'X-OAI-IS-Update': ['v1.serverpayload.nonce123.sig'],
        },
        bodyBase64: '',
      });
      ism.complete(client, resp, prepReq);
      assert.equal(
        client.cookieValue('https://chatgpt.com/', SENTINEL_INTEGRITY_COOKIE_NAME),
        'v1.serverpayload.nonce123.sig',
      );
      client.syncAndClose();
    },
  );
});

test('PayPal bootstrap, regions, challenge solver, and phone verification/stripe link node contracts', async () => {
  assert.equal(isPayPalBAUrl('https://www.paypal.com/agreements/approve?ba_token=BA-12345'), true);
  assert.equal(isPayPalBAUrl('https://example.com/agreements/approve?ba_token=BA-12345'), false);

  const usRegion = lookupPayPalRegion('US');
  assert.equal(usRegion.country, 'US');
  assert.equal(usRegion.currency, 'USD');
  assert.equal(usRegion.billing[0].city, 'Los Angeles');
  assert.deepEqual(splitPhoneNumber('+1 415 555 0100', '1'), { callingCode: '1', number: '4155550100' });

  assert.equal(payPalLooksLikeChallenge('<div id="g-recaptcha" data-sitekey="k"></div>'), true);

  let pollCount = 0;
  const smsReports: unknown[] = [];
  await withMockAm(
    protocolHandlers({
      'sms.enabled': () => ({ enabled: true }),
      'sms.acquirePhone': () => ({ leaseId: 'sms-lease-1', phoneNumber: '+14155550199' }),
      'sms.waitCode': () => ({ code: '998877' }),
      'sms.reportUsage': (p) => {
        smsReports.push(p);
        return {};
      },
      'accountPool.setPluginData': () => ({}),
      'runtime.setRunProxy': () => ({}),
      'protocol.request': (params) => {
        const p = (params ?? {}) as { url?: string };
        const url = String(p.url ?? '');
        if (url === 'https://captcha.example/createTask') {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(JSON.stringify({ errorId: 0, taskId: 'task-cap-1' })),
          };
        }
        if (url === 'https://captcha.example/getTaskResult') {
          pollCount += 1;
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(
              pollCount === 1
                ? JSON.stringify({ status: 'processing' })
                : JSON.stringify({ status: 'ready', solution: { gRecaptchaResponse: 'solved-cap-tok' } }),
            ),
          };
        }
        if (url.includes('InitiateRiskBasedTwoFactorPhoneConfirmationMutation')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(
              JSON.stringify({
                data: {
                  initiateRiskBasedTwoFactorPhoneConfirmation: {
                    challengeId: 'chal-1',
                    authId: 'auth-1',
                    state: 'INITIATED',
                  },
                },
              }),
            ),
          };
        }
        if (url.includes('ConfirmRiskBasedTwoFactorPhoneConfirmationMutation')) {
          return {
            status: 200,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(
              JSON.stringify({
                data: {
                  confirmRiskBasedTwoFactorPhoneConfirmation: {
                    state: 'CONFIRMED',
                  },
                },
              }),
            ),
          };
        }
        if (url === 'https://chatgpt.com/backend-api/payments/checkout') {
          return {
            status: 401,
            headers: {},
            finalUrl: url,
            bodyBase64: toBase64(JSON.stringify({ detail: 'Unauthorized' })),
          };
        }
        return { status: 200, headers: {}, finalUrl: url, bodyBase64: toBase64('{}') };
      },
    }),
    async () => {
      const client = new OpenAIProtocolClient({ role: 'paypal-test', persistToState: false });
      const challengeErr = new PayPalChallengeError(
        'signup',
        '<form action="/auth/verify"><input type="hidden" name="_csrf" value="c1" /><input type="hidden" name="_requestId" value="r1" /><input type="hidden" name="_hash" value="h1" /><input type="hidden" name="_sessionID" value="s1" /><input type="hidden" name="jse" value="j1" /><div class="g-recaptcha" data-sitekey="6LddSiteKey0123456789abcdef"></div></form>',
      );
      solvePayPalChallenge(client, challengeErr, 'https://www.paypal.com/checkoutweb/signup', {
        apiUrl: 'https://captcha.example',
        apiKey: 'key-1',
      });
      assert.equal(pollCount, 2);

      const rt = new OpenAIRuntimeSession({
        task: {
          id: 'task-pp-1',
          module: { linkCountry: 'US' },
        },
        nodeId: 'paypal-phone-verification',
      });
      rt.setStateValue(
        OPENAI_PAYPAL_STATE_BOOTSTRAP,
        JSON.stringify({
          baToken: 'BA-1',
          ecToken: 'EC-1',
          signupUrl: 'https://www.paypal.com/checkoutweb/signup',
          contentIdentifier: 'US:en:signupTerms',
        }),
      );
      const otpOutcome = executePayPalPhoneVerification(rt);
      assert.equal(otpOutcome.status, 'complete');
      assert.equal(smsReports.length, 1);
      assert.deepEqual(smsReports[0], { leaseId: 'sms-lease-1', result: 'success' });
      const savedProfile = JSON.parse(rt.getStateValue(OPENAI_PAYPAL_STATE_PROFILE)) as { phoneE164: string };
      assert.ok(savedProfile.phoneE164.includes('4155550199'));

      // 401 on Stripe checkout link in paypal_full relogin flow triggers OPENAI_SIGNAL_PAYPAL_RELOGIN
      const rtRelogin = new OpenAIRuntimeSession({
        task: { id: 'task-pp-1', runtime: { executionRange: 'paypal_full' }, module: { linkCountry: 'US' } },
        nodeId: 'paypal-stripe-link',
      });
      rtRelogin.setAccountBinding({
        pool: 'outlook',
        total: 1,
        account: { id: 'acc-pp-1', pool: 'outlook', email: 'pp@outlook.com', status: 'normal', pluginData: {} },
      });
      rtRelogin.setProtocolClient(new OpenAIProtocolClient({ role: 'chatgpt', persistToState: false }), 'chatgpt');
      rtRelogin.setStateValue(OPENAI_STATE_PERSONAL_ACCESS_TOKEN, 'expired-at-1');
      rtRelogin.setStateValue(OPENAI_AT_LINK_STATE_ATTEMPT, '0');
      const reloginOutcome = executePayPalGenerateStripeLink(rtRelogin);
      assert.equal(reloginOutcome.status, 'complete');
      assert.equal(reloginOutcome.signal, OPENAI_SIGNAL_PAYPAL_RELOGIN);
      assert.equal(OPENAI_SIGNAL_LINK_RETRY, 'link_retry');
      assert.equal(OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY, 'captchaApiKey');
      assert.equal(OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL, 'captchaApiUrl');
      rtRelogin.close();
      rt.close();
      client.syncAndClose();
    },
  );
});
