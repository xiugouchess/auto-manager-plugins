import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { WorkflowDefinition } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import mirasimPlugin from '../src/index.ts';
import {
  ACCOUNT_FIELD_ACCESS_TOKEN,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_DEVICE_PROFILE,
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REFRESH_TOKEN,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  HANDLER_COMPLETE,
  HANDLER_REGISTRATION_NEW_AUTHORIZE,
  HANDLER_REGISTRATION_NEW_COMPLETE,
  HANDLER_REGISTRATION_NEW_INITIALIZE,
  HANDLER_REGISTRATION_NEW_PERSIST,
  HANDLER_REGISTRATION_NEW_REWARD,
  HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE,
  HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
  MIRASIM_AUTHORIZATION_AUTHORIZED,
  MIRASIM_REGISTRATION_FAILED,
  MIRASIM_REGISTRATION_PENDING,
  MIRASIM_REGISTRATION_REGISTERED,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  NODE_REGISTRATION_NEW_AUTHORIZE,
  NODE_REGISTRATION_NEW_COMPLETE,
  NODE_REGISTRATION_NEW_INITIALIZE,
  NODE_REGISTRATION_NEW_PERSIST,
  NODE_REGISTRATION_NEW_REWARD,
  NODE_REGISTRATION_NEW_SEND_EMAIL_CODE,
  NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_REGISTRATION_AUTHORIZATION,
  RUNTIME_STATE_REGISTRATION_NEW,
  WORKFLOW_REGISTRATION_AUTHORIZATION,
  WORKFLOW_REGISTRATION_NEW,
} from '../src/contract.ts';
import { extractEmailCodeFromText, mailIsFresh, mirasimMailMatches, waitForEmailCode } from '../src/email.ts';
import {
  MIRASIM_DESKTOP_USER_AGENT,
  MIRASIM_SITE_BASE_URL,
  MirasimProtocolClient,
  assertMirasimMeMatches,
  mirasimAppSigninCallback,
  mirasimAppSigninParameters,
  mirasimBackfillInvite,
  mirasimDeviceHashFromId,
  mirasimExtractOwnInviteCode,
  mirasimGenerateDeviceProfile,
  mirasimHasInviter,
  mirasimInviteCode,
  mirasimParseDeviceProfile,
  mirasimReadCreditsActivity,
  mirasimRewardCredits,
  mirasimSendBYOSignals,
  mirasimSiteMe,
  mirasimSiteSessionCookies,
  mirasimVerifyEmailCode,
} from '../src/protocol_ops.ts';
import {
  mirasimCallbackURL,
  mirasimCodePageReady,
  mirasimInviteLinkedPageReady,
  mirasimInvitePageReady,
  mirasimSigninPageReady,
  mirasimSurveyPageReady,
  mirasimTokensFromSession,
} from '../src/nodes/browser_auth.ts';
import { buildRegistrationNewAccountPoolRequest } from '../src/nodes/protocol_auth.ts';
import { httpProxyArgFromBinding } from '../src/runtime.ts';

function jsonBase64(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function baseRuntimeHandlers(extra: MockHandlers = {}): MockHandlers {
  const stateMap = new Map<string, string>();
  return {
    'runtime.stateGet': (params) => {
      const key = String((params as { key?: string })?.key ?? '');
      return stateMap.has(key) ? { value: stateMap.get(key)!, exists: true } : { value: '', exists: false };
    },
    'runtime.stateSet': (params) => {
      const p = (params ?? {}) as { key?: string; value?: string };
      stateMap.set(String(p.key ?? ''), String(p.value ?? ''));
      return {};
    },
    'runtime.logEvent': () => ({}),
    'runtime.reportIssue': () => ({}),
    'runtime.setRunAccount': () => ({}),
    'runtime.setRunProxy': () => ({}),
    'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'crypto.randomBytes': (params) => {
      const p = (params ?? {}) as { size?: number; encoding?: 'hex' | 'base64' };
      const buf = crypto.randomBytes(p.size ?? 16);
      const encoding = p.encoding ?? 'hex';
      return { data: buf.toString(encoding), encoding, size: buf.length };
    },
    'crypto.hash': (params) => {
      const p = (params ?? {}) as {
        algorithm?: string;
        dataBase64?: string;
        data?: string;
        outputEncoding?: 'hex' | 'base64';
      };
      const input = p.dataBase64 ? Buffer.from(p.dataBase64, 'base64') : Buffer.from(p.data ?? '', 'utf8');
      const digest = crypto.createHash(p.algorithm ?? 'sha256').update(input).digest(p.outputEncoding ?? 'hex');
      return { algorithm: p.algorithm ?? 'sha256', digest, encoding: p.outputEncoding ?? 'hex' };
    },
    'crypto.generateKeyPair': (params) => {
      const p = (params ?? {}) as { algorithm?: string };
      assert.equal(p.algorithm, 'ed25519');
      const pair = crypto.generateKeyPairSync('ed25519');
      return {
        algorithm: 'ed25519',
        publicKeyPem: pair.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
        privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      };
    },
    ...extra,
  };
}

test('mirasim describe exposes both workflows, 14 nodes, 11 accountFields, and version 1.0.1', () => {
  const desc = mirasimPlugin.describe();
  assert.equal(desc.metadata?.version, '1.0.1');
  assert.equal(desc.taskTypes?.length, 1);
  assert.equal(desc.modules?.length, 1);
  assert.equal(desc.workflows?.length, 2);
  assert.equal(desc.nodes?.length, 14);
  assert.equal(desc.accountFields?.length, 11);
  assert.ok(desc.accountFields?.some((f) => f.key === ACCOUNT_FIELD_DEVICE_PROFILE && f.defaultVisible === false));

  const authWf = desc.workflows!.find((w) => w.id === WORKFLOW_REGISTRATION_AUTHORIZATION)!;
  const protoWf = desc.workflows!.find((w) => w.id === WORKFLOW_REGISTRATION_NEW)!;
  assert.equal(authWf.executionKind, 'browser');
  assert.equal((authWf.lifecycle as Record<string, unknown>).initializeNodeId, NODE_INITIALIZE);
  assert.equal((authWf.lifecycle as Record<string, unknown>).finalizeNodeId, NODE_COMPLETE);
  assert.equal(protoWf.executionKind, 'protocol');
  assert.equal((protoWf.lifecycle as Record<string, unknown>).initializeNodeId, NODE_REGISTRATION_NEW_INITIALIZE);
  assert.equal((protoWf.lifecycle as Record<string, unknown>).finalizeNodeId, NODE_REGISTRATION_NEW_COMPLETE);

  for (const modWf of desc.modules![0].workflows!) {
    assert.equal((modWf as WorkflowDefinition).runtimeRequirements?.webSession, undefined);
  }
});

test('mirasim config normalization, validation, and dynamic runtimeRequirements', () => {
  const norm = mirasimPlugin.normalizeConfig!({
    module: 'mirasim',
    config: {
      runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_AUTHORIZATION },
      module: {
        authPlatformUrl: ' https://beta.example.com/ ',
        authPlatformAdminKey: ' sk_admin ',
        inviteEnabled: true,
        inviteLimit: 5,
        registrationStatusFilters: [' PENDING ', 'registered'],
        authorizationStatusFilters: ['UNAUTHORIZED'],
      },
      account: { source: 'outlook' },
    },
  }) as Record<string, unknown>;

  assert.equal((norm.module as Record<string, unknown>).authPlatformUrl, 'https://beta.example.com');
  assert.equal((norm.module as Record<string, unknown>).authPlatformAdminKey, 'sk_admin');
  assert.equal((norm.module as Record<string, unknown>).inviteEnabled, 'true');
  assert.equal((norm.module as Record<string, unknown>).inviteLimit, '5');
  assert.deepEqual((norm.module as Record<string, unknown>).registrationStatusFilters, [
    MIRASIM_REGISTRATION_PENDING,
    MIRASIM_REGISTRATION_REGISTERED,
  ]);
  mirasimPlugin.validateConfig!({ module: 'mirasim', config: norm });

  const rrFull = mirasimPlugin.runtimeRequirements!({
    module: 'mirasim',
    config: { runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_FULL } },
  }) as { handled: boolean; requirements: Record<string, unknown> };
  assert.equal(rrFull.handled, true);

  const rrAuth = mirasimPlugin.runtimeRequirements!({
    module: 'mirasim',
    config: { runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_AUTHORIZATION } },
  }) as { handled: boolean; requirements: Record<string, unknown> };
  assert.equal(rrAuth.handled, true);

  assert.throws(() =>
    mirasimPlugin.validateConfig!({
      module: 'mirasim',
      config: {
        runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_AUTHORIZATION },
        module: { authPlatformUrl: 'ftp://beta.example.com', authPlatformAdminKey: 'k' },
      },
    }),
  );
  assert.throws(() =>
    mirasimPlugin.validateConfig!({
      module: 'mirasim',
      config: {
        runtime: { workflow: WORKFLOW_REGISTRATION_AUTHORIZATION, executionRange: EXECUTION_RANGE_TOKEN },
        account: { accountSelectionMode: 'generate' },
        module: {},
      },
    }),
  );
});

test('device profile generation and deviceHash match Mira v0.1.2 zmi/iQc/vut algorithm', async () => {
  const fixedPair = crypto.generateKeyPairSync('ed25519');
  const spkiDerBase64 = fixedPair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const spkiPem = fixedPair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const expectedDeviceId = crypto
    .createHash('sha256')
    .update(spkiDerBase64, 'utf8')
    .digest('base64url')
    .slice(0, 22);
  const expectedDeviceHash = crypto.createHash('sha256').update(expectedDeviceId, 'utf8').digest('hex');

  await withMockAm(
    baseRuntimeHandlers({
      'crypto.generateKeyPair': () => ({
        algorithm: 'ed25519',
        publicKeyPem: spkiPem,
        privateKeyPem: '',
      }),
    }),
    () => {
      const profile = mirasimGenerateDeviceProfile();
      assert.equal(profile.deviceId, expectedDeviceId);
      assert.equal(profile.deviceId.length, 22);
      assert.match(profile.deviceFp, /^[A-Za-z0-9_-]{43}$/);
      assert.match(profile.hw, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(mirasimDeviceHashFromId(profile.deviceId), expectedDeviceHash);
      assert.deepEqual(mirasimParseDeviceProfile(JSON.stringify(profile)), profile);
      assert.equal(mirasimParseDeviceProfile('not-json'), null);
      assert.equal(mirasimParseDeviceProfile(JSON.stringify({ deviceId: 'short', deviceFp: profile.deviceFp, hw: profile.hw })), null);
    },
  );
});

test('httpProxyArgFromBinding supports sealed am-proxy-ref, plaintext proxy, and disabled proxy', () => {
  assert.equal(httpProxyArgFromBinding(null), '');
  assert.equal(httpProxyArgFromBinding({ enabled: false, key: 'am-proxy-ref:abc' }), '');
  assert.equal(
    httpProxyArgFromBinding({ enabled: true, key: 'am-proxy-ref:sealed-token-1' }),
    'am-proxy-ref:sealed-token-1',
  );
  assert.equal(
    httpProxyArgFromBinding({
      enabled: true,
      scheme: 'http',
      host: '127.0.0.1',
      port: 8888,
      username: 'u',
      password: 'p',
    }),
    'http://u:p@127.0.0.1:8888',
  );
});

test('email extraction, mira.pro browser classifiers, and protocol parsers work accurately', () => {
  assert.equal(
    extractEmailCodeFromText('<div>Your Verification Code is <strong>482910</strong></div>'),
    '482910',
  );
  assert.equal(extractEmailCodeFromText('654321 is your Mira verification code'), '654321');
  assert.equal(extractEmailCodeFromText('889900 为您的 Mira 验证码'), '889900');
  assert.equal(extractEmailCodeFromText('Code YOUR 773219'), '773219');
  assert.equal(mailIsFresh({ timestamp: 1700000000000 }, 1700000020000), true);
  assert.equal(mailIsFresh({ timestamp: 1700000000000 }, 1700000050000), false);
  assert.equal(mailIsFresh({ timestamp: 0 }, 1700000050000), false);
  assert.equal(extractEmailCodeFromText('order id 12345', true), '');

  assert.equal(
    mirasimMailMatches(
      { accountId: 'acc_1', from: 'noreply@mira.pro', subject: 'Code', timestamp: 1700000020000 },
      'acc_1',
      1700000020000,
    ),
    true,
  );
  assert.equal(
    mirasimMailMatches(
      { accountId: 'acc_1', from: 'noreply@mirasim.ai', subject: 'Code', timestamp: 1700000020000 },
      'acc_1',
      1700000020000,
    ),
    true,
  );
  assert.equal(
    mirasimMailMatches(
      {
        accountId: 'acc_1',
        from: 'mail@relay.example',
        subject: 'Your Mira sign-in code',
        preview: '123456 is your one-time code',
        timestamp: 1700000020000,
      },
      'acc_1',
      1700000020000,
    ),
    true,
  );
  assert.equal(
    mirasimMailMatches(
      {
        accountId: 'acc_1',
        from: 'noreply@miracle.example',
        subject: 'Miracle verification code 123456',
        timestamp: 1700000020000,
      },
      'acc_1',
      1700000020000,
    ),
    false,
  );
  assert.equal(
    mirasimMailMatches(
      {
        accountId: 'acc_1',
        from: 'noreply@emirates.example',
        subject: 'Emirates login code 123456',
        timestamp: 1700000020000,
      },
      'acc_1',
      1700000020000,
    ),
    false,
  );
  assert.equal(
    mirasimMailMatches(
      { accountId: 'acc_2', from: 'noreply@mira.pro', subject: 'Code', timestamp: 1700000020000 },
      'acc_1',
      1700000020000,
    ),
    false,
  );

  // mira.pro browser classifiers
  assert.equal(
    mirasimSigninPageReady({ url: '', text: 'Sign in to Mira Send code', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSigninPageReady({ url: '', text: '登录 Mira 发送验证码', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSigninPageReady({ url: '', text: '创建 Mira 账号 发送验证码', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSigninPageReady({ url: '', text: 'Create your account Send code', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSigninPageReady({ url: '', text: 'Sign in to Mirasim Send code', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    false,
  );
  assert.equal(
    mirasimSigninPageReady({ url: '', text: '登录 Mirasim 发送验证码', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    false,
  );
  assert.equal(
    mirasimCodePageReady({ url: '', text: 'We sent a 6-digit code to user@example.com', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSurveyPageReady({ url: '', text: '你最早是在哪看到 Mira 的？', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSurveyPageReady({ url: '', text: 'Where did you first come across Mira?', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimSurveyPageReady({ url: '', text: '你最初是怎么知道 Mirasim 的', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    false,
  );
  assert.equal(
    mirasimInvitePageReady({ url: '', text: '朋友给你发过\u200b邀请链接或邀请码吗？', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimInvitePageReady({ url: '', text: '账号已经建好 有邀请码？ 继续', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimInviteLinkedPageReady({ url: '', text: '已绑定邀请人 稍后再说', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimInvitePageReady({ url: '', text: '已绑定邀请人 稍后再说', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    false,
  );

  assert.equal(
    mirasimCallbackURL('http://127.0.0.1:4321/auth/callback/1?code=c1&state=s1'),
    'http://127.0.0.1:4321/auth/callback/1?code=c1&state=s1',
  );
  assert.equal(mirasimCallbackURL('https://evil.com/callback/1?code=c1'), '');

  // mira.pro preferred over mirasim.ai
  assert.deepEqual(
    mirasimTokensFromSession({
      cookies: {
        'https://mirasim.ai': [
          { name: '__Host-msim_at', value: 'at_old', domain: 'mirasim.ai' },
          { name: '__Host-msim_rt', value: 'rt_old', domain: 'mirasim.ai' },
        ],
        'https://mira.pro': [
          { name: '__Host-msim_at', value: 'at_mira', domain: 'mira.pro' },
          { name: '__Host-msim_rt', value: 'rt_mira', domain: 'mira.pro' },
        ],
      },
    }),
    { accessToken: 'at_mira', refreshToken: 'rt_mira' },
  );

  assert.equal(mirasimInviteCode('https://mira.pro/r/a-INV12345'), 'INV12345');
  assert.equal(mirasimInviteCode('https://mira.pro/?ref=CODE99'), 'CODE99');
  assert.equal(mirasimInviteCode('ABCD1234'), 'ABCD1234');
  assert.throws(() => mirasimInviteCode('https://mira.pro/bad'));

  assert.equal(mirasimExtractOwnInviteCode({ link: 'https://mira.pro/r/a-LINKCODE9', code: 'FALLBACK' }), 'LINKCODE9');
  assert.equal(mirasimExtractOwnInviteCode({ link: null, code: 'FALLBACK' }), 'FALLBACK');
  assert.equal(mirasimHasInviter({ invitedBy: { alias: 'friend' } }), true);
  assert.equal(mirasimHasInviter({ invitedBy: { alias: null } }), true);
  assert.equal(mirasimHasInviter({ invitedBy: null }), false);
  assert.equal(mirasimHasInviter({}), false);

  const paramsDesktop = mirasimAppSigninParameters(
    'https://mira.pro/signin/app?client=desktop&challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9999%2Fcallback%2F1',
  );
  assert.equal(paramsDesktop.challenge, 'ch1');
  assert.equal(paramsDesktop.client, 'desktop');
  const paramsDefault = mirasimAppSigninParameters(
    'https://mira.pro/signin/app?challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9999%2Fcallback%2F1',
  );
  assert.equal(paramsDefault.client, 'cli');
  assert.equal(
    mirasimAppSigninCallback(paramsDesktop.loopback, 'code_9', paramsDesktop.state),
    'http://127.0.0.1:9999/callback/1?code=code_9&state=st1',
  );

  // newcomer.* + rewards[] merge
  assert.deepEqual(
    mirasimRewardCredits({
      rewards: [
        { kind: 'newcomer_onboard', state: 'issued', credits: 100 },
        { kind: 'newcomer_byo', state: 'pending', credits: 999 },
      ],
      newcomer: {
        onboard: { reward: { kind: 'newcomer_onboard', state: 'issued', credits: 300 } },
        byo: { reward: { kind: 'newcomer_byo', state: 'frozen', credits: 500 } },
      },
    }),
    { onboard: 300, byo: 500 },
  );

  // mirasimSiteSessionCookies omits msim_rt when refreshToken is empty
  const cookiesNoRt = mirasimSiteSessionCookies('at_only', '');
  assert.equal(cookiesNoRt.length, 1);
  assert.equal(cookiesNoRt[0].name, 'msim_at');
  assert.equal(cookiesNoRt[0].domain, 'mira.pro');
  const cookiesWithRt = mirasimSiteSessionCookies('at_1', 'rt_1');
  assert.equal(cookiesWithRt.length, 2);
});

test('mirasimVerifyEmailCode handles 200 direct AT/RT, optional empty RT, 409 device-confirm, 403 mfa_required, and device_account_limit', async () => {
  const profile = {
    deviceId: 'ABCDEFGHIJKLMNOPQRSTUV',
    deviceFp: 'a'.repeat(43),
    hw: 'b'.repeat(43),
  };

  // 1) 200 with optional empty refresh_token
  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => {
        const req = params as { url: string; headers?: Record<string, string>; body?: string };
        assert.equal(req.url, 'https://auth.mirasim.ai/auth/verify');
        assert.equal(req.headers?.['User-Agent'], MIRASIM_DESKTOP_USER_AGENT);
        assert.equal(req.headers?.Origin, undefined);
        assert.equal(req.headers?.Referer, undefined);
        const body = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        assert.equal(body.device_id, profile.deviceId);
        assert.equal(body.device_fp, profile.deviceFp);
        assert.equal(body.hw, profile.hw);
        assert.equal(body.client, 'desktop');
        assert.equal(body.device_confirm, true);
        return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ access_token: 'at_direct' }) };
      },
    }),
    () => {
      const res = mirasimVerifyEmailCode('u@example.com', '123456', profile);
      assert.deepEqual(res, { accessToken: 'at_direct', refreshToken: '' });
    },
  );

  // 2) 409 device_confirm_required -> /auth/device-confirm
  const calls: string[] = [];
  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => {
        const req = params as { url: string; body?: string };
        calls.push(req.url);
        if (req.url.endsWith('/auth/verify')) {
          return {
            status: 409,
            headers: {},
            finalUrl: req.url,
            bodyBase64: jsonBase64({
              code: 'device_confirm_required',
              confirm: { ticket: 'tkt_409', limit: 3, window_days: 30 },
            }),
          };
        }
        assert.equal(req.url, 'https://auth.mirasim.ai/auth/device-confirm');
        const body = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        assert.deepEqual(body, { ticket: 'tkt_409', accept: true });
        return {
          status: 200,
          headers: {},
          finalUrl: req.url,
          bodyBase64: jsonBase64({ access_token: 'at_confirmed', refresh_token: 'rt_confirmed' }),
        };
      },
    }),
    () => {
      const res = mirasimVerifyEmailCode('u@example.com', '123456', profile);
      assert.deepEqual(res, { accessToken: 'at_confirmed', refreshToken: 'rt_confirmed' });
      assert.deepEqual(calls, [
        'https://auth.mirasim.ai/auth/verify',
        'https://auth.mirasim.ai/auth/device-confirm',
      ]);
    },
  );

  // 3) 403 mfa_required
  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => ({
        status: 403,
        headers: {},
        finalUrl: (params as { url: string }).url,
        bodyBase64: jsonBase64({ detail: { code: 'mfa_required', message: 'mfa needed' } }),
      }),
    }),
    () => {
      assert.throws(() => mirasimVerifyEmailCode('u@example.com', '123456', profile), /mfa_required/);
    },
  );

  // 4) device_account_limit
  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => ({
        status: 403,
        headers: {},
        finalUrl: (params as { url: string }).url,
        bodyBase64: jsonBase64({ code: 'device_account_limit', limit: 3, window_days: 30 }),
      }),
    }),
    () => {
      assert.throws(
        () => mirasimVerifyEmailCode('u@example.com', '123456', profile),
        /device_account_limit.*limit=3.*window_days=30/,
      );
    },
  );
});

test('mirasimBackfillInvite handles ok and all 7 business error codes, and mirasimReadCreditsActivity parses balance & lots', async () => {
  const errorCases: Array<{
    payload: Record<string, unknown>;
    expected: Record<string, unknown>;
  }> = [
    {
      payload: { ok: false, error: 'already_bound', same: true, inviter: { alias: 'alice' } },
      expected: { ok: false, error: 'already_bound', same: true, inviterAlias: 'alice' },
    },
    {
      payload: { ok: false, error: 'already_bound', same: false, inviter: { alias: 'bob' } },
      expected: { ok: false, error: 'already_bound', same: false, inviterAlias: 'bob' },
    },
    { payload: { ok: false, error: 'too_late' }, expected: { ok: false, error: 'too_late' } },
    { payload: { ok: false, error: 'own_code' }, expected: { ok: false, error: 'own_code' } },
    { payload: { ok: false, error: 'same_device' }, expected: { ok: false, error: 'same_device' } },
    { payload: { ok: false, error: 'not_found' }, expected: { ok: false, error: 'not_found' } },
    { payload: { ok: false, error: 'before_launch' }, expected: { ok: false, error: 'before_launch' } },
    { payload: { ok: false, error: 'rate_limited' }, expected: { ok: false, error: 'rate_limited' } },
  ];

  for (const tc of errorCases) {
    await withMockAm(
      baseRuntimeHandlers({
        'http.request': (params) => ({
          status: 200,
          headers: {},
          finalUrl: (params as { url: string }).url,
          bodyBase64: jsonBase64(tc.payload),
        }),
      }),
      () => {
        assert.deepEqual(mirasimBackfillInvite('at_1', 'INV99'), tc.expected);
      },
    );
  }

  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => ({
        status: 200,
        headers: {},
        finalUrl: (params as { url: string }).url,
        bodyBase64: jsonBase64({
          items: [],
          balance: {
            remaining: 750,
            lots: [
              { id: 'l1', credits: 250, remaining: 250, grantedAt: 1, reward: { campaign: 'c1', kind: 'newcomer-onboard' } },
              { id: 'l2', credits: 500, remaining: 500, grantedAt: 2, reward: { campaign: 'c1', kind: 'newcomer-byo' } },
            ],
          },
        }),
      }),
    }),
    () => {
      assert.deepEqual(mirasimReadCreditsActivity('at_1'), {
        remaining: 750,
        onboardLotCredits: 250,
        byoLotCredits: 500,
      });
    },
  );

  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => ({
        status: 404,
        headers: {},
        finalUrl: (params as { url: string }).url,
        bodyBase64: '',
      }),
    }),
    () => {
      assert.equal(mirasimReadCreditsActivity('at_1'), null);
    },
  );
});

test('Gate 0 B-1 lifecycle: verify-email-code persists before client-signin, reward retries, optional empty RT works', async () => {
  const pluginWrites: Array<Record<string, string>> = [];
  let clientSigninCalls = 0;

  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.setPluginData': (params) => {
        pluginWrites.push((params as { values: Record<string, string> }).values);
        return {};
      },
      'mail.listMessages': () => [
        {
          id: 'm_b1',
          accountId: 'acc_b1',
          mailbox: 'INBOX',
          from: 'noreply@mira.pro',
          subject: 'Mira Verification Code',
          preview: '654321 is your Mira verification code',
          timestamp: 1_700_000_002_000,
        },
      ],
      'http.request': (params) => {
        const req = params as { url: string };
        if (req.url.endsWith('/auth/verify')) {
          // Verify returns AT with empty refresh_token
          return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ access_token: 'at_no_rt' }) };
        }
        if (req.url.endsWith('/auth/client-signin')) {
          clientSigninCalls++;
          if (clientSigninCalls === 1) {
            return { status: 500, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ error: 'transient signin error' }) };
          }
          return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ ok: true }) };
        }
        if (req.url.endsWith('/api/invite/config')) {
          return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ enabled: true, maxCredits: 1000 }) };
        }
        if (req.url.endsWith('/api/invite/me')) {
          return {
            status: 200,
            headers: {},
            finalUrl: req.url,
            bodyBase64: jsonBase64({
              enabled: true,
              eligible: true,
              friendsTotal: 0,
              newcomer: { onboard: { done: false, reward: { kind: 'newcomer_onboard', state: 'issued', credits: 200 } } },
            }),
          };
        }
        if (req.url.endsWith('/api/invite/signals')) {
          return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ accepted: 2 }) };
        }
        if (req.url.includes('/v1/credits/activity')) {
          return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ items: [], balance: { remaining: 200, lots: [] } }) };
        }
        throw new Error(`unexpected http url: ${req.url}`);
      },
    }),
    () => {
      const profile = mirasimGenerateDeviceProfile();
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({
          pool: 'outlook',
          account: { id: 'acc_b1', pool: 'outlook', email: 'b1@outlook.com' },
        }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION_NEW,
        value: JSON.stringify({
          executionRange: EXECUTION_RANGE_FULL,
          accountEmail: 'b1@outlook.com',
          emailCodeRequestedAtUnixMilli: 1_700_000_000_000,
          deviceProfile: profile,
        }),
      });
      const task = {
        id: 't_b1',
        executionId: 'e_b1',
        workerId: 'w_b1',
        parentTaskId: 't_b1',
        moduleId: 'mirasim',
        config: {
          runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_FULL },
          account: { source: 'outlook', emailCodeTimeoutSeconds: 10 },
          module: {},
        },
      };

      const verifyOut = mirasimPlugin.executeNode!({
        task,
        nodeId: NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
        handler: HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
      });
      assert.equal(verifyOut.status, 'complete');
      assert.equal(clientSigninCalls, 1);

      // Verify AT, deviceProfile, and registered status were ALREADY persisted even though first client-signin failed
      assert.ok(pluginWrites.some((w) => w[ACCOUNT_FIELD_ACCESS_TOKEN] === 'at_no_rt' && w[ACCOUNT_FIELD_DEVICE_PROFILE] === JSON.stringify(profile)));
      assert.ok(pluginWrites.some((w) => w[ACCOUNT_FIELD_REGISTRATION_STATUS] === MIRASIM_REGISTRATION_REGISTERED));
      assert.ok(!pluginWrites.some((w) => ACCOUNT_FIELD_REFRESH_TOKEN in w));

      const afterVerify = JSON.parse(am.runtime.stateGet({ key: RUNTIME_STATE_REGISTRATION_NEW }).value) as {
        loggedIn?: boolean;
        clientSignedIn?: boolean;
        warningSummary?: string;
      };
      assert.equal(afterVerify.loggedIn, true);
      assert.equal(afterVerify.clientSignedIn, false);
      assert.match(String(afterVerify.warningSummary ?? ''), /首次客户端登录上报失败/);

      // Reward retries client-signin once and succeeds
      const rewardOut = mirasimPlugin.executeNode!({
        task,
        nodeId: NODE_REGISTRATION_NEW_REWARD,
        handler: HANDLER_REGISTRATION_NEW_REWARD,
      });
      assert.equal(rewardOut.status, 'complete');
      assert.equal(clientSigninCalls, 2);
      const afterReward = JSON.parse(am.runtime.stateGet({ key: RUNTIME_STATE_REGISTRATION_NEW }).value) as {
        clientSignedIn?: boolean;
      };
      assert.equal(afterReward.clientSignedIn, true);

      // Persist completes cleanly even with empty refresh_token
      const persistOut = mirasimPlugin.executeNode!({
        task,
        nodeId: NODE_REGISTRATION_NEW_PERSIST,
        handler: HANDLER_REGISTRATION_NEW_PERSIST,
      });
      assert.equal(persistOut.status, 'complete');
      const afterPersist = JSON.parse(am.runtime.stateGet({ key: RUNTIME_STATE_REGISTRATION_NEW }).value) as {
        creditsSummary?: string;
      };
      assert.equal(afterPersist.creditsSummary, '新人礼额度：onboarding=200，BYO=0，可用余额=200');
    },
  );
});

test('Gate 0 B-1: initialize persists newly generated deviceProfile when reusing valid AT on legacy account', async () => {
  const pluginWrites: Array<Record<string, string>> = [];
  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: {
          id: 'acc_legacy',
          pool: 'outlook',
          email: 'legacy@outlook.com',
          status: 'normal',
          pluginData: {
            mirasim: {
              [ACCOUNT_FIELD_ACCESS_TOKEN]: 'at_existing',
              [ACCOUNT_FIELD_REFRESH_TOKEN]: 'rt_existing',
            },
          },
        },
      }),
      'accountPool.setPluginData': (params) => {
        pluginWrites.push((params as { values: Record<string, string> }).values);
        return {};
      },
      'controlNodes.initProtocol': () => ({
        webSessionKey: 'account/outlook/acc_legacy/profile',
        persistenceMode: 'account',
        snapshot: { cookies: {} },
      }),
      'protocol.open': () => ({ handle: 'h_legacy' }),
      'protocol.replaceWebSession': () => ({}),
      'protocol.snapshot': () => ({ cookies: {} }),
      'protocol.close': () => ({ closed: true }),
      'protocol.request': (params) => {
        const p = params as { url: string; kind?: string };
        assert.equal(p.url, `${MIRASIM_SITE_BASE_URL}/api/auth/me`);
        assert.equal(p.kind, 'api');
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({ email: 'legacy@outlook.com' }) };
      },
    }),
    () => {
      const out = mirasimPlugin.executeNode!({
        task: {
          id: 't_legacy',
          executionId: 'e_legacy',
          workerId: 'w_legacy',
          parentTaskId: 't_legacy',
          moduleId: 'mirasim',
          config: {
            runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_FULL },
            account: { source: 'outlook' },
            proxy: { source: 'none' },
            module: {},
          },
        },
        nodeId: NODE_REGISTRATION_NEW_INITIALIZE,
        handler: HANDLER_REGISTRATION_NEW_INITIALIZE,
      });
      assert.equal(out.status, 'complete');
      const deviceWrite = pluginWrites.find((w) => ACCOUNT_FIELD_DEVICE_PROFILE in w);
      assert.ok(deviceWrite, 'expected newly generated mirasimDeviceProfile to be persisted immediately');
      assert.ok(mirasimParseDeviceProfile(deviceWrite[ACCOUNT_FIELD_DEVICE_PROFILE]));
    },
  );
});

test('Gate 0 B-1: browser complete does not overwrite registered status to failed when state.loggedIn is true', async () => {
  const pluginWrites: Array<Record<string, string>> = [];
  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.setPluginData': (params) => {
        pluginWrites.push((params as { values: Record<string, string> }).values);
        return {};
      },
      'accountPool.releaseTaskAccounts': () => ({}),
    }),
    () => {
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({
          pool: 'outlook',
          account: { id: 'acc_br', pool: 'outlook', email: 'br@outlook.com' },
        }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION_AUTHORIZATION,
        value: JSON.stringify({
          loggedIn: true,
          failed: true,
          failureMessage: 'gateway auth timeout',
        }),
      });
      const out = mirasimPlugin.executeNode!({
        task: {
          id: 't_br',
          executionId: 'e_br',
          workerId: 'w_br',
          parentTaskId: 't_br',
          moduleId: 'mirasim',
          config: {
            runtime: { workflow: WORKFLOW_REGISTRATION_AUTHORIZATION, executionRange: EXECUTION_RANGE_AUTHORIZATION },
          },
        },
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
      });
      assert.equal(out.resultCode, 'failure');
      assert.equal(pluginWrites.length, 0);
    },
  );
});

test('registration_new accountPoolRequest applies status and executionRange filters', () => {
  const tokenReq = buildRegistrationNewAccountPoolRequest({
    id: 't1',
    executionId: 'e1',
    workerId: 'w1',
    parentTaskId: 't1',
    moduleId: 'mirasim',
    config: {
      runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_TOKEN },
      account: { source: 'outlook' },
      module: {},
    },
  });
  const tokenFilters = tokenReq.pluginDataFilters as Array<{ key: string; values: string[] }>;
  assert.deepEqual(tokenFilters.find((f) => f.key === ACCOUNT_FIELD_REGISTRATION_STATUS)?.values, [
    MIRASIM_REGISTRATION_REGISTERED,
  ]);
  assert.deepEqual(tokenFilters.find((f) => f.key === ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN)?.values, [
    '',
  ]);

  const ownReq = buildRegistrationNewAccountPoolRequest({
    id: 't2',
    executionId: 'e2',
    workerId: 'w2',
    parentTaskId: 't2',
    moduleId: 'mirasim',
    config: {
      runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_OWN_INVITE_CODE },
      account: { source: 'outlook' },
      module: {},
    },
  });
  const ownFilters = ownReq.pluginDataFilters as Array<{ key: string; values: string[] }>;
  assert.deepEqual(ownFilters.find((f) => f.key === ACCOUNT_FIELD_INVITE_CODE)?.values, ['']);
});

test('registration_new full authorization flow completes end-to-end with desktop HTTP, device hash alignment, and mira.pro site protocol', async () => {
  const pluginWrites: Array<{ id: string; values: Record<string, string> }> = [];
  let savedSessionSnapshot: Record<string, unknown> | null = null;
  let finalizeCalled = false;
  let verifyDeviceId = '';
  let clientSigninDeviceId = '';
  const signalPayloads: Array<Record<string, unknown>> = [];
  const protocolRequests: Array<{ url: string; kind?: string; body?: string }> = [];

  const handlers = baseRuntimeHandlers({
    'accountPool.resolvePool': () => ({
      pool: 'outlook',
      account: { id: 'acc_1', pool: 'outlook', email: 'u1@outlook.com', status: 'normal', pluginData: {} },
    }),
    'accountPool.listAccounts': () => [
      {
        id: 'inv_1',
        pool: 'outlook',
        email: 'inv@outlook.com',
        status: 'normal',
        pluginData: {
          mirasim: {
            [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_REGISTERED,
            [ACCOUNT_FIELD_INVITE_CODE]: 'INVITE99',
            [ACCOUNT_FIELD_INVITED_COUNT]: '0',
          },
        },
      },
    ],
    'accountPool.claimAccount': () => ({}),
    'accountPool.setPluginData': (params) => {
      const p = params as { account: { id: string }; values: Record<string, string> };
      pluginWrites.push({ id: p.account.id, values: p.values });
      return {};
    },
    'accountPool.releaseTaskAccounts': () => ({}),
    'controlNodes.initProtocol': () => ({
      webSessionKey: 'account/outlook/acc_1/profile',
      persistenceMode: 'account',
      hadSavedState: false,
      snapshot: { cookies: {} },
    }),
    'controlNodes.finalizeProtocol': () => {
      finalizeCalled = true;
      return {};
    },
    'webSession.saveWithRemovedSites': (params) => {
      savedSessionSnapshot = (params as { snapshot: Record<string, unknown> }).snapshot;
      return {};
    },
    'protocol.open': () => ({ handle: 'proto_h1' }),
    'protocol.replaceWebSession': () => ({}),
    'protocol.snapshot': () => ({
      cookies: {
        [MIRASIM_SITE_BASE_URL]: [{ name: 'msim_at', value: 'at_final' }],
      },
    }),
    'protocol.close': () => ({ closed: true }),
    'mail.listMessages': () => [
      {
        id: 'mail_1',
        accountId: 'acc_1',
        mailbox: 'INBOX',
        from: 'noreply@mira.pro',
        subject: 'Your Mira Verification Code',
        preview: '654321 is your Mira verification code',
        timestamp: 1_700_000_005_000,
      },
    ],
    'protocol.request': (params) => {
      const p = params as { url: string; kind?: string; body?: string };
      protocolRequests.push({ url: p.url, kind: p.kind, body: p.body });
      if (p.url === `${MIRASIM_SITE_BASE_URL}/api/publish/tokens`) {
        assert.equal(p.kind, 'api');
        return { status: 201, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({ token: 'perm_tok_1' }) };
      }
      if (p.url === `${MIRASIM_SITE_BASE_URL}/api/auth/me`) {
        assert.equal(p.kind, 'api');
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({ email: 'u1@outlook.com' }) };
      }
      if (p.url === `${MIRASIM_SITE_BASE_URL}/api/app-signin/code`) {
        assert.equal(p.kind, 'api');
        const body = JSON.parse(p.body ?? '{}') as { challenge?: string; client?: string };
        assert.equal(body.client, 'desktop');
        return {
          status: 200,
          finalUrl: p.url,
          headers: {},
          bodyBase64: jsonBase64({ code: 'app_code_1', request_id: 'req_1' }),
        };
      }
      if (p.url.startsWith(`${MIRASIM_SITE_BASE_URL}/signin/app`)) {
        assert.equal(p.kind, 'document');
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({}) };
      }
      throw new Error(`unexpected protocol request url: ${p.url}`);
    },
    'http.request': (params) => {
      const request = params as { url: string; headers?: Record<string, string>; body?: string };
      if (request.url.startsWith('https://beta.example.com')) {
        assert.equal(request.headers?.['X-Api-Key'], 'admin_k');
        if (request.url.endsWith('/api/login/start')) {
          const body = JSON.parse(request.body ?? '{}') as Record<string, unknown>;
          assert.equal(body.provider, 'mirasim');
          assert.equal(body.lang, 'zh');
          assert.equal(body.email, 'u1@outlook.com');
          return {
            status: 200,
            headers: {},
            finalUrl: request.url,
            bodyBase64: jsonBase64({
              flow_id: 'flow_1',
              authorize_url:
                'https://mira.pro/signin/app?client=desktop&challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9100%2Fcallback%2F1',
              expires_at: 123,
            }),
          };
        }
        assert.ok(request.url.endsWith('/api/login/poll'));
        return {
          status: 200,
          headers: {},
          finalUrl: request.url,
          bodyBase64: jsonBase64({ status: 'ready', account_id: 'gw_acc_1', email: ' u1@outlook.com ' }),
        };
      }

      // Desktop API requests to auth.mirasim.ai / relay.mirasim.ai
      assert.equal(request.headers?.['User-Agent'], MIRASIM_DESKTOP_USER_AGENT);
      assert.equal(request.headers?.Origin, undefined);
      assert.equal(request.headers?.Referer, undefined);
      assert.equal(request.headers?.Cookie, undefined);

      if (request.url === 'https://auth.mirasim.ai/auth/code') {
        assert.equal(request.headers?.['Accept-Language'], 'zh-CN');
        const body = JSON.parse(request.body ?? '{}') as Record<string, unknown>;
        assert.equal(body.email, 'u1@outlook.com');
        assert.equal(body.locale, 'zh-CN');
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: jsonBase64({ sent: true }) };
      }
      if (request.url === 'https://auth.mirasim.ai/auth/verify') {
        const body = JSON.parse(request.body ?? '{}') as Record<string, unknown>;
        verifyDeviceId = String(body.device_id ?? '');
        assert.equal(body.client, 'desktop');
        assert.equal(body.device_confirm, true);
        return {
          status: 200,
          headers: {},
          finalUrl: request.url,
          bodyBase64: jsonBase64({ access_token: 'at_new', refresh_token: 'rt_new' }),
        };
      }
      if (request.url === 'https://auth.mirasim.ai/auth/client-signin') {
        assert.equal(request.headers?.Authorization, 'Bearer at_new');
        const body = JSON.parse(request.body ?? '{}') as Record<string, unknown>;
        clientSigninDeviceId = String(body.device_id ?? '');
        assert.equal(body.client, 'desktop');
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: jsonBase64({ ok: true }) };
      }
      if (request.url === 'https://relay.mirasim.ai/api/invite/config') {
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: jsonBase64({ enabled: true, maxCredits: 1000 }) };
      }
      if (request.url === 'https://relay.mirasim.ai/api/invite/backfill') {
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: jsonBase64({ ok: true }) };
      }
      if (request.url === 'https://relay.mirasim.ai/api/invite/signals') {
        signalPayloads.push(JSON.parse(request.body ?? '{}') as Record<string, unknown>);
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: jsonBase64({ accepted: 2, skipped: 0 }) };
      }
      if (request.url === 'https://relay.mirasim.ai/api/invite/me') {
        return {
          status: 200,
          headers: {},
          finalUrl: request.url,
          bodyBase64: jsonBase64({
            enabled: true,
            eligible: true,
            link: 'https://mira.pro/r/a-OWNCODE7',
            friendsTotal: 0,
            newcomer: {
              onboard: { done: false, reward: { kind: 'newcomer_onboard', state: 'issued', credits: 100 } },
              byo: { done: false, needTurns: 6, reward: { kind: 'newcomer_byo', state: 'issued', credits: 200 } },
            },
          }),
        };
      }
      if (request.url === 'https://relay.mirasim.ai/v1/credits/activity?limit=50') {
        return {
          status: 200,
          headers: {},
          finalUrl: request.url,
          bodyBase64: jsonBase64({
            items: [],
            balance: {
              remaining: 300,
              lots: [
                { id: 'l1', credits: 100, remaining: 100, grantedAt: 1, reward: { campaign: 'c', kind: 'newcomer-onboard' } },
                { id: 'l2', credits: 200, remaining: 200, grantedAt: 2, reward: { campaign: 'c', kind: 'newcomer-byo' } },
              ],
            },
          }),
        };
      }
      throw new Error(`unexpected http request url: ${request.url}`);
    },
  });

  const task = {
    id: 'task_m1',
    executionId: 'exec_m1',
    workerId: 'worker_m1',
    parentTaskId: 'task_m1',
    runGeneration: 1,
    runIndex: 0,
    batchAccount: {},
    moduleId: 'mirasim',
    config: {
      runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_AUTHORIZATION },
      account: { source: 'outlook', emailCodeTimeoutSeconds: 30 },
      proxy: { source: 'none' },
      module: {
        authPlatformUrl: 'https://beta.example.com',
        authPlatformAdminKey: 'admin_k',
        inviteEnabled: 'true',
        inviteLimit: '3',
        inviteCodeFetchEnabled: 'true',
        permanentAccessTokenEnabled: 'true',
      },
    },
  };

  await withMockAm(handlers, () => {
    assert.equal(
      mirasimPlugin.executeNode!({ task, nodeId: NODE_REGISTRATION_NEW_INITIALIZE, handler: HANDLER_REGISTRATION_NEW_INITIALIZE }).status,
      'complete',
    );
    assert.equal(
      mirasimPlugin.executeNode!({ task, nodeId: NODE_REGISTRATION_NEW_SEND_EMAIL_CODE, handler: HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE }).status,
      'complete',
    );
    assert.equal(
      mirasimPlugin.executeNode!({ task, nodeId: NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE, handler: HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE }).status,
      'complete',
    );
    assert.equal(
      mirasimPlugin.executeNode!({ task, nodeId: NODE_REGISTRATION_NEW_REWARD, handler: HANDLER_REGISTRATION_NEW_REWARD }).status,
      'complete',
    );
    assert.equal(
      mirasimPlugin.executeNode!({ task, nodeId: NODE_REGISTRATION_NEW_PERSIST, handler: HANDLER_REGISTRATION_NEW_PERSIST }).status,
      'complete',
    );
    const authOut = mirasimPlugin.executeNode!({
      task,
      nodeId: NODE_REGISTRATION_NEW_AUTHORIZE,
      handler: HANDLER_REGISTRATION_NEW_AUTHORIZE,
    });
    assert.equal(authOut.status, 'complete', authOut.resultMessage);
    const finalOut = mirasimPlugin.executeNode!({
      task,
      nodeId: NODE_REGISTRATION_NEW_COMPLETE,
      handler: HANDLER_REGISTRATION_NEW_COMPLETE,
    });
    assert.equal(finalOut.resultCode, 'success');
    assert.ok(finalOut.resultMessage?.includes('onboarding=100'));
    assert.ok(finalOut.resultMessage?.includes('BYO=200'));
    assert.ok(finalOut.resultMessage?.includes('可用余额=300'));
    assert.equal(finalizeCalled, true);
    assert.ok(savedSessionSnapshot);

    // Same deviceId across verify, client-signin, and sha256(deviceId) in signals
    assert.ok(verifyDeviceId.length === 22);
    assert.equal(clientSigninDeviceId, verifyDeviceId);
    const expectedHash = crypto.createHash('sha256').update(verifyDeviceId, 'utf8').digest('hex');
    assert.equal(signalPayloads.length, 2);
    for (const sp of signalPayloads) {
      assert.equal(sp.device, expectedHash);
    }
    const onboardEvents = signalPayloads[0].events as Array<Record<string, unknown>>;
    assert.equal(onboardEvents[0].agent, 'claude');
    assert.equal(onboardEvents[1].agent, 'claude');
    const byoEvents = signalPayloads[1].events as Array<Record<string, unknown>>;
    // Dynamic needTurns=6 => 6 byo_turn + 1 turns_day = 7 events
    assert.equal(byoEvents.length, 7);
    assert.equal(byoEvents[0].agent, 'claude');
    assert.equal(byoEvents[6].kind, 'turns_day');
    assert.equal(byoEvents[6].turns, 6);
    assert.equal(byoEvents[6].utcOffsetMin, 480);

    // Site protocol only called mira.pro
    assert.ok(protocolRequests.every((r) => r.url.startsWith(MIRASIM_SITE_BASE_URL)));

    const inviterWrite = pluginWrites.find((w) => w.id === 'inv_1');
    assert.equal(inviterWrite?.values[ACCOUNT_FIELD_INVITED_COUNT], '1');
    const authWrite = pluginWrites.find(
      (w) => w.id === 'acc_1' && w.values[ACCOUNT_FIELD_AUTHORIZATION_STATUS] === MIRASIM_AUTHORIZATION_AUTHORIZED,
    );
    assert.ok(authWrite);
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN] === 'perm_tok_1'));
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_REFRESH_TOKEN] === 'rt_new'));
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_ACCESS_TOKEN] === 'at_new'));
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_INVITE_CODE] === 'OWNCODE7'));
    assert.ok(pluginWrites.some((w) => Boolean(mirasimParseDeviceProfile(w.values[ACCOUNT_FIELD_DEVICE_PROFILE]))));
  });
  assert.equal(MIRASIM_REGISTRATION_FAILED, 'failed');
});

test('mirasimSendBYOSignals uses agent claude and supports dynamic turn counts', async () => {
  let capturedBody: Record<string, unknown> | null = null;
  await withMockAm(
    baseRuntimeHandlers({
      'http.request': (params) => {
        const req = params as { url: string; body?: string; headers?: Record<string, string> };
        assert.equal(req.headers?.['User-Agent'], MIRASIM_DESKTOP_USER_AGENT);
        capturedBody = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        return { status: 200, headers: {}, finalUrl: req.url, bodyBase64: jsonBase64({ accepted: 8 }) };
      },
    }),
    () => {
      const hash = mirasimDeviceHashFromId('ABCDEFGHIJKLMNOPQRSTUV');
      mirasimSendBYOSignals('at_1', hash, { unixMs: 1_700_000_000_000, offsetMinutes: 480 }, 7);
      const events = (capturedBody?.events ?? []) as Array<Record<string, unknown>>;
      assert.equal(events.length, 8);
      assert.equal(events[0].agent, 'claude');
      assert.equal(events[7].kind, 'turns_day');
      assert.equal(events[7].turns, 7);
      assert.throws(() => mirasimSendBYOSignals('at_1', hash, { unixMs: 1_700_000_000_000 }, 0));
      assert.throws(() => mirasimSendBYOSignals('at_1', hash, { unixMs: 1_700_000_000_000 }, 21));
    },
  );
});

test('cookieValue propagates snapshot errors and reads only lowercase cookie fields', () => {
  const client = new MirasimProtocolClient('protocol-test', {
    cookies: { [MIRASIM_SITE_BASE_URL]: [{ name: 'msim_at', value: 'cached' }] },
  });
  withMockAm({ 'protocol.snapshot': () => { throw new Error('snapshot failed'); } }, () => {
    assert.throws(() => client.cookieValue(MIRASIM_SITE_BASE_URL, 'msim_at'), /snapshot failed/);
  });
  withMockAm({
    'protocol.snapshot': () => ({ cookies: { [MIRASIM_SITE_BASE_URL]: [{ Name: 'msim_at', Value: 'legacy' }] } }),
  }, () => {
    assert.equal(client.cookieValue(MIRASIM_SITE_BASE_URL, 'msim_at'), '');
  });
});

test('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const task = { id: 'task' } as Parameters<typeof runtime.taskExecutionId>[0];
  assert.throws(() => runtime.taskExecutionId(task), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerId(task), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskId(task), /missing required task identity: parentTaskId/);
});

test('mirasimSiteMe parses email with explicit kind api and assertMirasimMeMatches enforces exact account match', () => {
  let capturedKind = '';
  const client = {
    api: (_m: string, url: string, _h?: Record<string, string>, _b?: string, kind?: string) => {
      capturedKind = kind ?? 'api';
      return {
        url,
        statusCode: 200,
        headers: {},
        body: JSON.stringify({ user: { email: 'Alice@Example.com' } }),
      };
    },
  } as unknown as MirasimProtocolClient;
  const me = mirasimSiteMe(client);
  assert.equal(capturedKind, 'api');
  assert.deepEqual(me, { status: 200, email: 'Alice@Example.com' });
  assertMirasimMeMatches(me, 'alice@example.com');
  assert.throws(() => assertMirasimMeMatches(me, 'bob@example.com'), /不一致/);
  assert.throws(() => assertMirasimMeMatches({ status: 401, email: 'alice@example.com' }, 'alice@example.com'), /HTTP 401/);
  assert.throws(() => assertMirasimMeMatches({ status: 200, email: '' }, 'alice@example.com'), /不一致/);
});

test('waitForEmailCode retries transient errors and fails fast on permanent errors', async () => {
  let calls = 0;
  let nowMs = 1_700_000_000_000;
  await withMockAm(
    baseRuntimeHandlers({
      'runtime.now': () => ({ unixMs: nowMs, offsetMinutes: 480 }),
      'runtime.sleep': () => {
        nowMs += 1000;
        return { sleptMs: 1000 };
      },
      'mail.listMessages': () => {
        calls++;
        if (calls === 1) throw new Error('transient imap reset');
        return [
          {
            id: 'm1',
            accountId: 'acc_e',
            mailbox: 'INBOX',
            from: 'noreply@mira.pro',
            subject: 'Mira verification code',
            preview: 'Your verification code is 112233',
            timestamp: 1_700_000_001_000,
          },
        ];
      },
    }),
    () => {
      const code = waitForEmailCode({ pool: 'outlook', id: 'acc_e' }, 1_700_000_000_000, 10);
      assert.equal(code, '112233');
      assert.equal(calls, 2);
    },
  );

  let permCalls = 0;
  await withMockAm(
    baseRuntimeHandlers({
      'mail.listMessages': () => {
        permCalls++;
        throw new Error('CAPABILITY_DENIED: no mail');
      },
    }),
    () => {
      assert.throws(() => waitForEmailCode({ pool: 'outlook', id: 'acc_e' }, 1_700_000_000_000, 10), /CAPABILITY_DENIED/);
      assert.equal(permCalls, 1);
    },
  );
});

test('registration_new authorize rejects empty accountId from platform', async () => {
  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: { id: 'acc_auth', pool: 'outlook', email: 'auth@outlook.com', status: 'normal', pluginData: {} },
      }),
      'controlNodes.initProtocol': () => ({
        webSessionKey: 'account/outlook/acc_auth/profile',
        persistenceMode: 'account',
        snapshot: { cookies: {} },
      }),
      'protocol.open': () => ({ handle: 'h_auth' }),
      'protocol.replaceWebSession': () => ({}),
      'protocol.snapshot': () => ({ cookies: {} }),
      'protocol.close': () => ({ closed: true }),
      'protocol.request': (params) => {
        const p = params as { url: string };
        if (p.url.endsWith('/api/auth/me')) {
          return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({ email: 'auth@outlook.com' }) };
        }
        if (p.url.endsWith('/api/app-signin/code')) {
          return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({ code: 'c1', request_id: 'r1' }) };
        }
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: jsonBase64({}) };
      },
      'http.request': (params) => {
        const req = params as { url?: string };
        if (req.url?.endsWith('/api/login/start')) {
          return {
            status: 200,
            headers: {},
            finalUrl: req.url,
            bodyBase64: jsonBase64({
              flow_id: 'f1',
              authorize_url: 'https://mira.pro/signin/app?challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9100%2Fcallback%2F1',
              expires_at: 123,
            }),
          };
        }
        return {
          status: 200,
          headers: {},
          finalUrl: req.url,
          bodyBase64: jsonBase64({ status: 'ready', account_id: '', email: 'auth@outlook.com' }),
        };
      },
    }),
    () => {
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({
          pool: 'outlook',
          account: { id: 'acc_auth', pool: 'outlook', email: 'auth@outlook.com' },
        }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION_NEW,
        value: JSON.stringify({
          executionRange: EXECUTION_RANGE_AUTHORIZATION,
          accountEmail: 'auth@outlook.com',
          accessToken: 'at_1',
          refreshToken: 'rt_1',
          loggedIn: true,
        }),
      });
      const out = mirasimPlugin.executeNode!({
        task: {
          id: 't_auth',
          executionId: 'e_auth',
          workerId: 'w_auth',
          parentTaskId: 't_auth',
          moduleId: 'mirasim',
          config: {
            runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: EXECUTION_RANGE_AUTHORIZATION },
            module: { authPlatformUrl: 'https://beta.example.com', authPlatformAdminKey: 'admin_k' },
          },
        },
        nodeId: NODE_REGISTRATION_NEW_AUTHORIZE,
        handler: HANDLER_REGISTRATION_NEW_AUTHORIZE,
      });
      assert.equal(out.status, 'failed');
      assert.match(String(out.resultMessage ?? ''), /账号ID|account ID/i);
    },
  );
});

test('registration_new persist clears creditsSummary and records warning once on credits query failure', async () => {
  const state = new Map<string, string>();
  await withMockAm(
    baseRuntimeHandlers({
      'runtime.stateGet': (p) => {
        const key = String((p as { key?: string }).key ?? '');
        return state.has(key) ? { exists: true, value: state.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (p) => {
        const { key, value } = p as { key: string; value: string };
        state.set(key, value);
        return {};
      },
      'runtime.sleep': () => ({ sleptMs: 0 }),
      'http.request': (p) => ({
        status: 500,
        headers: {},
        finalUrl: (p as { url: string }).url,
        bodyBase64: jsonBase64({ error: 'credits boom' }),
      }),
    }),
    () => {
      state.set(
        RUNTIME_STATE_REGISTRATION_NEW,
        JSON.stringify({
          accountEmail: 'c@outlook.com',
          accessToken: 'at_c',
          refreshToken: 'rt_c',
          loggedIn: true,
          executionRange: 'full',
          creditsSummary: 'stale',
        }),
      );
      const out = mirasimPlugin.executeNode!({
        task: {
          id: 't_credits',
          executionId: 'e_credits',
          workerId: 'w_credits',
          parentTaskId: 't_credits',
          moduleId: 'mirasim',
          config: { runtime: { workflow: WORKFLOW_REGISTRATION_NEW, executionRange: 'full' } },
        },
        nodeId: NODE_REGISTRATION_NEW_PERSIST,
        handler: HANDLER_REGISTRATION_NEW_PERSIST,
      });
      assert.equal(out.status, 'complete');
      const saved = JSON.parse(state.get(RUNTIME_STATE_REGISTRATION_NEW) ?? '{}') as {
        creditsSummary?: string;
        warningSummary?: string;
      };
      assert.equal(saved.creditsSummary, '');
      assert.equal((String(saved.warningSummary ?? '').match(/额度查询失败/g) ?? []).length, 1);
    },
  );
});
