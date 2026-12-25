import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { WorkflowDefinition } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import mirasimPlugin from '../src/index.ts';
import {
  ACCOUNT_FIELD_ACCESS_TOKEN,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REFRESH_TOKEN,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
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
  WORKFLOW_REGISTRATION_AUTHORIZATION,
  WORKFLOW_REGISTRATION_NEW,
} from '../src/contract.ts';
import { extractEmailCodeFromText, mailIsFresh, mirasimMailMatches, waitForEmailCode } from '../src/email.ts';
import {
  MirasimProtocolClient,
  assertMirasimMeMatches,
  mirasimAppSigninCallback,
  mirasimAppSigninParameters,
  mirasimInviteCode,
  mirasimRewardCredits,
  mirasimRewardDeviceHash,
  mirasimSendBYOSignals,
  mirasimSiteMe,
} from '../src/protocol_ops.ts';
import { mirasimCallbackURL, mirasimCodePageReady, mirasimSigninPageReady, mirasimTokensFromSession } from '../src/nodes/browser_auth.ts';
import { buildRegistrationNewAccountPoolRequest } from '../src/nodes/protocol_auth.ts';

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
    ...extra,
  };
}

test('mirasim describe exposes both workflows, 14 nodes, and 10 accountFields', () => {
  const desc = mirasimPlugin.describe();
  assert.equal(desc.taskTypes?.length, 1);
  assert.equal(desc.modules?.length, 1);
  assert.equal(desc.workflows?.length, 2);
  assert.equal(desc.nodes?.length, 14);
  assert.equal(desc.accountFields?.length, 10);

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

test('email extraction, browser classifiers, and protocol parsers work accurately', () => {
  assert.equal(
    extractEmailCodeFromText('<div>Your Verification Code is <strong>482910</strong></div>'),
    '482910',
  );
  assert.equal(extractEmailCodeFromText('Code YOUR 773219'), '773219');
  assert.equal(mailIsFresh({ timestamp: 1700000000000 }, 1700000020000), true);
  assert.equal(mailIsFresh({ timestamp: 1700000000000 }, 1700000050000), false);
  assert.equal(mailIsFresh({ timestamp: 0 }, 1700000050000), false);
  assert.equal(extractEmailCodeFromText('order id 12345', true), '');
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
      { accountId: 'acc_2', from: 'noreply@mirasim.ai', subject: 'Code', timestamp: 1700000020000 },
      'acc_1',
      1700000020000,
    ),
    false,
  );
  assert.equal(
    mirasimMailMatches(
      { accountId: 'acc_1', from: 'noreply@other.example', subject: 'Invoice 123456', timestamp: 1700000020000 },
      'acc_1',
      1700000020000,
    ),
    false,
  );

  assert.equal(
    mirasimSigninPageReady({ url: '', text: 'Sign in to Mirasim Send code', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimCodePageReady({ url: '', text: 'Verification code Resend', lastNavigationError: '', lastNavigationErrorUrl: '' }),
    true,
  );
  assert.equal(
    mirasimCallbackURL('http://127.0.0.1:4321/auth/callback/1?code=c1&state=s1'),
    'http://127.0.0.1:4321/auth/callback/1?code=c1&state=s1',
  );
  assert.equal(mirasimCallbackURL('https://evil.com/callback/1?code=c1'), '');

  assert.deepEqual(
    mirasimTokensFromSession({
      cookies: {
        'https://mirasim.ai': [
          { name: '__Host-msim_at', value: 'at_1', domain: 'mirasim.ai' },
          { name: '__Host-msim_rt', value: 'rt_1', domain: 'mirasim.ai' },
        ],
      },
    }),
    { accessToken: 'at_1', refreshToken: 'rt_1' },
  );

  assert.equal(mirasimInviteCode('https://mirasim.ai/r/a-INV12345'), 'INV12345');
  assert.equal(mirasimInviteCode('https://mirasim.ai/?ref=CODE99'), 'CODE99');
  assert.equal(mirasimInviteCode('ABCD1234'), 'ABCD1234');
  assert.throws(() => mirasimInviteCode('https://mirasim.ai/bad'));

  const params = mirasimAppSigninParameters(
    'https://mirasim.ai/app-signin?challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9999%2Fcallback%2F1',
  );
  assert.equal(params.challenge, 'ch1');
  assert.equal(
    mirasimAppSigninCallback(params.loopback, 'code_9', params.state),
    'http://127.0.0.1:9999/callback/1?code=code_9&state=st1',
  );

  assert.deepEqual(
    mirasimRewardCredits({
      rewards: [
        { kind: 'newcomer_onboard', state: 'issued', credits: 100 },
        { kind: 'newcomer_byo', state: 'frozen', credits: 250 },
        { kind: 'newcomer_byo', state: 'pending', credits: 999 },
      ],
    }),
    { onboard: 100, byo: 250 },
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

test('registration_new full authorization flow completes end-to-end with protocol and private HTTP client', async () => {
  const pluginWrites: Array<{ id: string; values: Record<string, string> }> = [];
  let savedSessionSnapshot: Record<string, unknown> | null = null;
  let finalizeCalled = false;
  let signalPayload: Record<string, unknown> | null = null;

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
        'https://mirasim.ai': [{ name: 'msim_at', value: 'at_final' }],
      },
    }),
    'protocol.close': () => ({ closed: true }),
    'mail.listMessages': () => [
      {
        id: 'mail_1',
        accountId: 'acc_1',
        mailbox: 'INBOX',
        from: 'noreply@mirasim.ai',
        subject: 'Your Verification Code',
        preview: 'Code: 654321',
        timestamp: 1_700_000_005_000,
      },
    ],
    'protocol.request': (params) => {
      const p = params as { url: string; body?: string };
      const textBody = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
      if (p.url.endsWith('/auth/code')) {
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ sent: true }) };
      }
      if (p.url.endsWith('/auth/verify')) {
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ refresh_token: 'rt_new' }) };
      }
      if (p.url.endsWith('/auth/refresh')) {
        return {
          status: 200,
          finalUrl: p.url,
          headers: {},
          bodyBase64: textBody({ access_token: 'at_new', refresh_token: 'rt_rotated' }),
        };
      }
      if (p.url.endsWith('/api/invite/backfill')) {
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ ok: true }) };
      }
      if (p.url.endsWith('/api/invite/signals')) {
        signalPayload = JSON.parse(p.body ?? '{}') as Record<string, unknown>;
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ accepted: 2, skipped: 0 }) };
      }
      if (p.url.endsWith('/api/publish/tokens')) {
        return { status: 201, finalUrl: p.url, headers: {}, bodyBase64: textBody({ token: 'perm_tok_1' }) };
      }
      if (p.url.endsWith('/api/invite/me')) {
        return {
          status: 200,
          finalUrl: p.url,
          headers: {},
          bodyBase64: textBody({
            code: 'OWN_CODE_7',
            friendsTotal: 0,
            rewards: [
              { kind: 'newcomer_onboard', state: 'issued', credits: 100 },
              { kind: 'newcomer_byo', state: 'issued', credits: 200 },
            ],
          }),
        };
      }
      if (p.url.endsWith('/api/auth/me')) {
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ email: 'u1@outlook.com' }) };
      }
      if (p.url.endsWith('/api/app-signin/code')) {
        return {
          status: 200,
          finalUrl: p.url,
          headers: {},
          bodyBase64: textBody({ code: 'app_code_1', request_id: 'req_1' }),
        };
      }
      if (p.url.includes('/app-signin')) {
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({}) };
      }
      throw new Error(`unexpected protocol request url: ${p.url}`);
    },
    'http.request': (params) => {
      const request = params as { url?: string; headers?: Record<string, string>; body?: string };
      assert.equal(request.headers?.['X-Api-Key'], 'admin_k');
      if (request.url?.endsWith('/api/login/start')) {
        const body = JSON.parse(request.body ?? '{}') as Record<string, unknown>;
        assert.equal(body.provider, 'mirasim');
        assert.equal(body.lang, 'zh');
        assert.equal(body.email, 'u1@outlook.com');
        return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: Buffer.from(JSON.stringify({ flow_id: 'flow_1', authorize_url: 'https://mirasim.ai/app-signin?challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9100%2Fcallback%2F1', expires_at: 123 })).toString('base64') };
      }
      assert.ok(request.url?.endsWith('/api/login/poll'));
      return { status: 200, headers: {}, finalUrl: request.url, bodyBase64: Buffer.from(JSON.stringify({ status: 'ready', account_id: 'gw_acc_1', email: ' u1@outlook.com ' })).toString('base64') };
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
    const hash = mirasimRewardDeviceHash();
    assert.equal(hash.length, 64);

    const mockClient = {
      api: (_m: string, _u: string, _h?: Record<string, string>, body?: string) => {
        signalPayload = JSON.parse(body ?? '{}') as Record<string, unknown>;
        return { url: '', statusCode: 200, headers: {}, body: '{"accepted":4}' };
      },
      xhrHeaders: () => ({}),
    } as unknown as MirasimProtocolClient;

    mirasimSendBYOSignals(mockClient, 'at', hash, { unixMs: 1_700_000_000_000, offsetMinutes: 480 }, 3);
    const byoEvents = (signalPayload?.events ?? []) as Array<Record<string, unknown>>;
    assert.equal(byoEvents[byoEvents.length - 1].kind, 'turns_day');
    assert.equal(byoEvents[byoEvents.length - 1].utcOffsetMin, 480);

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
    assert.equal(finalizeCalled, true);
    assert.ok(savedSessionSnapshot);

    const inviterWrite = pluginWrites.find((w) => w.id === 'inv_1');
    assert.equal(inviterWrite?.values[ACCOUNT_FIELD_INVITED_COUNT], '1');
    const authWrite = pluginWrites.find(
      (w) => w.id === 'acc_1' && w.values[ACCOUNT_FIELD_AUTHORIZATION_STATUS] === MIRASIM_AUTHORIZATION_AUTHORIZED,
    );
    assert.ok(authWrite);
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN] === 'perm_tok_1'));
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_REFRESH_TOKEN] === 'rt_rotated'));
    assert.ok(pluginWrites.some((w) => w.values[ACCOUNT_FIELD_ACCESS_TOKEN] === 'at_new'));
  });
  assert.equal(MIRASIM_REGISTRATION_FAILED, 'failed');
});

test('cookieValue propagates snapshot errors and reads only lowercase cookie fields', () => {
  const client = new MirasimProtocolClient('protocol-test', {
    cookies: { 'https://mirasim.ai': [{ name: 'msim_at', value: 'cached' }] },
  });
  withMockAm({ 'protocol.snapshot': () => { throw new Error('snapshot failed'); } }, () => {
    assert.throws(() => client.cookieValue('https://mirasim.ai', 'msim_at'), /snapshot failed/);
  });
  withMockAm({
    'protocol.snapshot': () => ({ cookies: { 'https://mirasim.ai': [{ Name: 'msim_at', Value: 'legacy' }] } }),
  }, () => {
    assert.equal(client.cookieValue('https://mirasim.ai', 'msim_at'), '');
  });
});

test('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const task = { id: 'task' } as Parameters<typeof runtime.taskExecutionId>[0];
  assert.throws(() => runtime.taskExecutionId(task), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerId(task), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskId(task), /missing required task identity: parentTaskId/);
});

test('mirasimSiteMe parses email and assertMirasimMeMatches enforces exact account match', () => {
  const client = {
    api: () => ({
      url: 'https://mirasim.ai/api/auth/me',
      statusCode: 200,
      headers: {},
      body: JSON.stringify({ user: { email: 'Alice@Example.com' } }),
    }),
  } as unknown as MirasimProtocolClient;
  const me = mirasimSiteMe(client);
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
            from: 'noreply@mirasim.ai',
            subject: 'Mirasim verification code',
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
        const textBody = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
        if (p.url.endsWith('/api/auth/me')) {
          return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ email: 'auth@outlook.com' }) };
        }
        if (p.url.endsWith('/api/app-signin/code')) {
          return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({ code: 'c1', request_id: 'r1' }) };
        }
        return { status: 200, finalUrl: p.url, headers: {}, bodyBase64: textBody({}) };
      },
      'http.request': (params) => {
        const req = params as { url?: string };
        if (req.url?.endsWith('/api/login/start')) {
          return {
            status: 200,
            headers: {},
            finalUrl: req.url,
            bodyBase64: Buffer.from(JSON.stringify({
              flow_id: 'f1',
              authorize_url: 'https://mirasim.ai/app-signin?challenge=ch1&state=st1&loopback=http%3A%2F%2F127.0.0.1%3A9100%2Fcallback%2F1',
              expires_at: 123,
            })).toString('base64'),
          };
        }
        return {
          status: 200,
          headers: {},
          finalUrl: req.url,
          bodyBase64: Buffer.from(JSON.stringify({ status: 'ready', account_id: '', email: 'auth@outlook.com' })).toString('base64'),
        };
      },
    }),
    () => {
      am.runtime.stateSet({
        key: 'mirasim.runtime.account',
        value: JSON.stringify({
          pool: 'outlook',
          account: { id: 'acc_auth', pool: 'outlook', email: 'auth@outlook.com' },
        }),
      });
      am.runtime.stateSet({
        key: 'mirasim.registration_new.runtime',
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
      'protocol.open': () => ({ handle: 'ph_credits' }),
      'protocol.close': () => ({}),
      'protocol.request': () => ({
        url: 'https://mirasim.ai/api/invite/status',
        statusCode: 500,
        headers: {},
        body: JSON.stringify({ error: 'credits boom' }),
      }),
    }),
    () => {
      state.set(
        'mirasim.registration_new.runtime',
        JSON.stringify({
          accountEmail: 'c@outlook.com',
          accessToken: 'at_c',
          refreshToken: 'rt_c',
          loggedIn: true,
          executionRange: 'full',
          creditsSummary: 'stale',
          warnings: [],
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
      const saved = JSON.parse(state.get('mirasim.registration_new.runtime') ?? '{}') as {
        creditsSummary?: string;
        warningSummary?: string;
      };
      assert.equal(saved.creditsSummary, '');
      assert.equal((String(saved.warningSummary ?? '').match(/额度查询失败/g) ?? []).length, 1);
    },
  );
});
