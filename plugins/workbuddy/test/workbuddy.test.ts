import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import {
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_AT,
  ACCOUNT_FIELD_REGION,
  ACCOUNT_FIELD_UID,
  ACCOUNT_PLUGIN_ID,
  AUTHORIZATION_STATUS_AUTHORIZED,
  AUTHORIZATION_STATUS_PENDING,
  DEFAULT_REGION,
  HANDLER_AUTHORIZE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  INTERNATIONAL_REGIONS,
  LOGIN_METHOD_GOOGLE,
  MODULE_SETTING_API_TOKEN,
  MODULE_SETTING_GATEWAY_URL,
  MODULE_SETTING_LOGIN_METHOD,
  MODULE_SETTING_REGION,
  MODULE_WORKBUDDY,
  NODE_AUTHORIZE_EXPORTED,
  NODE_AUTHORIZE_STEP,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  PUBLIC_NODE_AUTHORIZE,
  PageKind,
  SIGNAL_ALREADY_AUTHORIZED,
  SIGNAL_AUTHORIZED,
  SIGNAL_FAILED,
  SIGNAL_OK,
  SUPPORTED_ACCOUNT_POOLS,
  WORKFLOW_AUTHORIZE,
  buildAuthorizedAccountFields,
  buildFailedAccountFields,
  classifyPage,
  defaultConfig,
  gatewayConfigFromModuleConfig,
  isAccountAuthorized,
  isOAuthCallbackUrl,
  loginMethodFromModuleConfig,
  normalizeConfig,
  normalizeGatewayUrl,
  parseGatewayConfig,
  startAuth,
  validateConfig,
  waitForAuthCompletion,
  workbuddyPlugin,
} from '../src/index.ts';

test('describe exports workbuddy workflow, workbuddy:authorize node, and account fields', () => {
  const { plugin } = loadPluginForTest(workbuddyPlugin);
  const described = plugin.describe();

  assert.equal(described.modules?.length, 1);
  assert.equal(described.modules?.[0].id, MODULE_WORKBUDDY);
  assert.equal(described.workflows?.length, 1);

  const wf = described.workflows![0];
  assert.equal(wf.id, WORKFLOW_AUTHORIZE);
  assert.equal(wf.moduleId, MODULE_WORKBUDDY);
  assert.equal(wf.runtimeRequirements?.webSession, undefined);

  const authStep = wf.nodes?.find((n) => n.id === NODE_AUTHORIZE_STEP);
  assert.ok(authStep);
  assert.equal(authStep.nodeId, undefined);
  assert.equal(authStep.nodeRef, PUBLIC_NODE_AUTHORIZE);
  for (const key of ['gatewayUrl', 'apiToken', 'region', 'loginMethod', 'pool', 'accountId', 'email', 'pluginData']) {
    assert.ok(authStep.inputMapping?.[key]);
  }

  const exportedNode = described.nodes?.find((n) => n.id === NODE_AUTHORIZE_EXPORTED);
  assert.ok(exportedNode);
  assert.equal(exportedNode.exported, true);
  assert.equal(exportedNode.publicId, PUBLIC_NODE_AUTHORIZE);
  assert.equal(exportedNode.handler, HANDLER_AUTHORIZE);
  const outcomeSignals = new Set(exportedNode.outcomes?.map((o) => o.signal));
  assert.ok(outcomeSignals.has(SIGNAL_AUTHORIZED));
  assert.ok(outcomeSignals.has(SIGNAL_ALREADY_AUTHORIZED));
  assert.ok(outcomeSignals.has(SIGNAL_FAILED));

  assert.equal(described.accountFields?.length, 4);
  assert.equal(described.metadata?.exportedNode, PUBLIC_NODE_AUTHORIZE);
  assert.equal(JSON.stringify(described).includes('workbuddyauth'), false);
});

test('defaultConfig, normalizeConfig, and validateConfig behave faithfully', () => {
  const cfg = defaultConfig();
  assert.equal((cfg.module as Record<string, unknown>)[MODULE_SETTING_REGION], DEFAULT_REGION);
  assert.equal((cfg.module as Record<string, unknown>)[MODULE_SETTING_LOGIN_METHOD], LOGIN_METHOD_GOOGLE);
  assert.equal(cfg.account?.source, 'google');

  const broken = defaultConfig();
  broken.module[MODULE_SETTING_GATEWAY_URL] = 'ftp://bad/';
  broken.module[MODULE_SETTING_REGION] = 'hk';
  const normalized = normalizeConfig(broken);
  assert.equal(normalized.account?.accountSelectionMode, 'auto');
  assert.equal(normalized.module[MODULE_SETTING_REGION], 'HK');
  assert.equal(normalized.module[MODULE_SETTING_GATEWAY_URL], 'ftp://bad');

  assert.doesNotThrow(() => validateConfig(defaultConfig()));

  const wrongPool = defaultConfig();
  wrongPool.account = { source: 'outlook' };
  assert.throws(() => validateConfig(wrongPool), /Google/);

  const wrongMethod = defaultConfig();
  wrongMethod.module[MODULE_SETTING_LOGIN_METHOD] = 'email';
  assert.throws(() => validateConfig(wrongMethod), /登录方式/);
});

test('normalizeGatewayUrl, parseGatewayConfig, and loginMethodFromModuleConfig', () => {
  assert.equal(normalizeGatewayUrl('https://wb.example.com/'), 'https://wb.example.com');
  assert.equal(normalizeGatewayUrl('http://127.0.0.1:7864/api/auth/start/'), 'http://127.0.0.1:7864');
  assert.equal(normalizeGatewayUrl('https://wb.example.com/sub/api/auth/poll'), 'https://wb.example.com/sub');
  assert.equal(normalizeGatewayUrl('https://wb.example.com/api'), 'https://wb.example.com');
  assert.throws(() => normalizeGatewayUrl('   '));
  assert.throws(() => normalizeGatewayUrl('ftp://wb.example.com'));
  assert.throws(() => normalizeGatewayUrl('https://wb.example.com?a=1'));

  const parsed = parseGatewayConfig('https://wb.example.com/', 'wbt_test_token', '');
  assert.equal(parsed.realm, 'global');
  assert.equal(parsed.region, DEFAULT_REGION);
  assert.throws(() => parseGatewayConfig('https://wb.example.com', '', 'SG'));
  assert.throws(() => parseGatewayConfig('https://wb.example.com', 'wbt_x', 'ZZ'));

  const gw = gatewayConfigFromModuleConfig({
    [MODULE_SETTING_GATEWAY_URL]: 'https://wb.example.com/api/auth/start/',
    [MODULE_SETTING_API_TOKEN]: 'wbt_secret',
    [MODULE_SETTING_REGION]: 'hk',
  });
  assert.equal(gw.gatewayUrl, 'https://wb.example.com');
  assert.equal(gw.region, 'HK');
  assert.equal(loginMethodFromModuleConfig({ [MODULE_SETTING_LOGIN_METHOD]: 'GOOGLE' }), LOGIN_METHOD_GOOGLE);
});

test('classifyPage and isOAuthCallbackUrl classify WorkBuddy and Google URLs', () => {
  const cases: Array<{ url: string; text?: string; want: PageKind; callback: boolean }> = [
    { url: 'https://www.workbuddy.ai/login?platform=CLI&state=abc', want: PageKind.Login, callback: false },
    { url: 'https://www.workbuddy.ai/login/?platform=CLI&state=abc', want: PageKind.Login, callback: false },
    {
      url: 'https://www.workbuddy.ai/auth/realms/copilot/protocol/openid-connect/auth?client_id=console',
      want: PageKind.Login,
      callback: false,
    },
    {
      url: 'https://www.workbuddy.ai/auth/realms/copilot/broker/google/endpoint?code=123',
      want: PageKind.AuthTransition,
      callback: true,
    },
    {
      url: 'https://www.workbuddy.ai/auth/realms/copilot/login-actions/first-broker-login?client_id=console',
      text: 'Account Access Restricted Your account is temporarily unavailable due to security policy restrictions.',
      want: PageKind.AccessRestricted,
      callback: true,
    },
    { url: 'https://www.workbuddy.ai/login/select?platform=CLI&state=abc&code=xyz', want: PageKind.SelectAccount, callback: true },
    { url: 'https://www.workbuddy.ai/login/select-account?platform=CLI&state=abc', want: PageKind.SelectAccount, callback: true },
    { url: 'https://www.workbuddy.ai/login/register/user/complete?platform=CLI&state=abc', want: PageKind.RegisterRegion, callback: true },
    { url: 'https://www.workbuddy.ai/login/started?platform=CLI&state=abc', want: PageKind.LoginStarted, callback: true },
    { url: 'https://www.workbuddy.ai/no-permission?errCode=12154', want: PageKind.NoPermission, callback: false },
    { url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=123', want: PageKind.ProviderAuth, callback: false },
    { url: 'about:blank', want: PageKind.Unknown, callback: false },
  ];

  for (const tc of cases) {
    assert.equal(classifyPage(tc.url, tc.text ?? ''), tc.want, tc.url);
    assert.equal(isOAuthCallbackUrl(tc.url), tc.callback, tc.url);
  }
});

test('startAuth and waitForAuthCompletion communicate via host http.request', async () => {
  let pollCount = 0;
  let clock = 1_000_000;
  await withMockAm(
    {
      'http.request': (params) => {
        const req = params as { url: string; headers?: Record<string, string>; body?: string };
        assert.equal(req.headers?.Authorization, 'Bearer wbt_test_secret');
        if (req.url.endsWith('/api/auth/start')) {
          assert.ok(req.body?.includes('"realm":"global"'));
          assert.ok(req.body?.includes('"region":"SG"'));
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from(
              JSON.stringify({
                state: 'st-123',
                authUrl: 'https://www.workbuddy.ai/login?platform=CLI&state=st-123',
                realm: 'global',
              }),
            ).toString('base64'),
            finalUrl: req.url,
          };
        }
        if (req.url.includes('/api/auth/poll')) {
          assert.ok(req.url.includes('state=st-123'));
          pollCount++;
          const body =
            pollCount === 1
              ? { status: 'waiting' }
              : {
                  status: 'success',
                  uid: 'wb-uid-1',
                  nickname: 'tester',
                  realm: 'global',
                  region_note: '地区已提交（SG）；trial 已领取',
                };
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from(JSON.stringify(body)).toString('base64'),
            finalUrl: req.url,
          };
        }
        return { status: 404, headers: {}, bodyBase64: '', finalUrl: req.url };
      },
      'runtime.now': () => ({ unixMs: clock }),
      'runtime.sleep': (p) => {
        clock += (p as { ms: number }).ms;
        return { sleptMs: (p as { ms: number }).ms };
      },
    },
    (ctrl) => {
      const cfg = parseGatewayConfig('https://wb.example.com', 'wbt_test_secret', 'SG');
      const session = startAuth(cfg);
      assert.equal(session.state, 'st-123');
      const res = waitForAuthCompletion(cfg, session.state, 10, 2000);
      assert.equal(res.status, 'success');
      assert.equal(res.uid, 'wb-uid-1');
      assert.equal(res.region, 'SG');
      assert.ok(ctrl.calls.some((c) => c.cap === 'http.request'));
    },
  );
});

test('initialize, authorize, and complete node handlers handle skip, protocol borrow, and cleanup', async () => {
  await withMockAm(
    {
      'runtime.stateSet': () => null,
      'accountPool.resolvePool': () => ({
        pool: 'google',
        account: {
          id: 'acc-1',
          pool: 'google',
          email: 'wb@example.invalid',
          pluginData: {
            [ACCOUNT_PLUGIN_ID]: {
              [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_AUTHORIZED,
              [ACCOUNT_FIELD_UID]: 'wb-uid-1',
              [ACCOUNT_FIELD_REGION]: 'SG',
            },
          },
        },
      }),
      'runtime.setRunAccount': () => null,
    },
    (ctrl) => {
      const initRes = workbuddyPlugin.executeNode!({
        handler: HANDLER_INITIALIZE,
        nodeId: NODE_INITIALIZE,
        task: {
          id: 'task-1',
          config: {
            module: {
              [MODULE_SETTING_GATEWAY_URL]: 'https://wb.example.com',
              [MODULE_SETTING_API_TOKEN]: 'wbt_secret',
              [MODULE_SETTING_REGION]: 'SG',
              [MODULE_SETTING_LOGIN_METHOD]: LOGIN_METHOD_GOOGLE,
            },
            account: { source: 'google' },
          },
        },
      });
      assert.equal(initRes.signal, SIGNAL_ALREADY_AUTHORIZED);
      assert.equal(ctrl.calls.some((c) => c.cap === 'proxy.resolveBrowser'), false);
      assert.equal(ctrl.calls.some((c) => c.cap === 'controlNodes.initBrowser'), false);

      const authRes = workbuddyPlugin.executeNode!({
        nodeId: NODE_AUTHORIZE_EXPORTED,
        handler: HANDLER_AUTHORIZE,
        input: {
          pool: 'google',
          accountId: 'acc-1',
          email: 'wb@example.invalid',
          pluginData: {
            [ACCOUNT_PLUGIN_ID]: {
              [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_AUTHORIZED,
              [ACCOUNT_FIELD_UID]: 'wb-uid-1',
              [ACCOUNT_FIELD_REGION]: 'SG',
            },
          },
        },
      });
      assert.equal(authRes.signal, SIGNAL_ALREADY_AUTHORIZED);
      assert.equal(authRes.data?.uid, 'wb-uid-1');
    },
  );

  // Protocol-mode temporary browser borrow when running inside a protocol workflow
  let savedPluginData: Record<string, unknown> | undefined;
  let borrowed = false;
  await withMockAm(
    {
      'controlNodes.borrowBrowserForProtocol': () => {
        borrowed = true;
        return { id: 'borrowed-node-1' };
      },
      'http.request': (params) => {
        const req = params as { url: string };
        const body = req.url.endsWith('/api/auth/start')
          ? { state: 'st-p', authUrl: 'https://www.workbuddy.ai/login/started?state=st-p', realm: 'global' }
          : { status: 'success', uid: 'wb-proto-1', region: 'SG', nickname: 'proto' };
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify(body)).toString('base64'),
          finalUrl: req.url,
        };
      },
      'browser.openURLNoWait': () => ({ ok: true }),
      'browser.getState': () => ({
        url: 'https://www.workbuddy.ai/login/started?state=st-p',
        readyState: 'complete',
        text: 'Welcome',
      }),
      'accountPool.setPluginData': (params) => {
        savedPluginData = params as Record<string, unknown>;
        return null;
      },
      'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
    },
    () => {
      const res = workbuddyPlugin.executeNode!({
        nodeId: 'wb_step',
        handler: HANDLER_AUTHORIZE,
        task: { config: { runtime: { workflow: 'protocol_login' } } },
        input: {
          gatewayUrl: 'https://wb.example.com',
          apiToken: 'wbt_proto',
          region: 'SG',
          loginMethod: 'google',
          pool: 'google',
          accountId: 'acc-2',
          accountEmail: 'proto@example.com',
          pluginData: {},
        },
      });
      assert.equal(borrowed, true);
      assert.equal(res.signal, SIGNAL_AUTHORIZED);
      assert.equal(res.data?.uid, 'wb-proto-1');
      assert.equal((savedPluginData?.account as { id: string }).id, 'acc-2');
    },
  );

  // Complete node cleanup (root task releases proxy task; child does not)
  await withMockAm(
    {
      'runtime.stateGet': () => ({
        exists: true,
        value: JSON.stringify({ enabled: true, scheme: 'http', host: '127.0.0.1', port: 8080 }),
      }),
      'runtime.stateSet': () => null,
      'runtime.setLastProxy': () => null,
      'controlNodes.releaseBrowser': () => ({ released: true }),
      'proxy.releaseLease': () => null,
      'proxy.releaseTask': () => null,
      'accountPool.releaseTaskAccounts': () => null,
    },
    (ctrl) => {
      const res = workbuddyPlugin.executeNode!({
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        executionId: 'task-99',
        parentTaskId: 'task-99',
        workerId: 'task-99',
        task: { id: 'task-99', nodes: [] },
        input: {},
      });
      assert.equal(res.status, 'complete');
      assert.equal(res.resultCode, 'success');
      assert.ok(ctrl.calls.some((c) => c.cap === 'runtime.setLastProxy'));
      assert.ok(ctrl.calls.some((c) => c.cap === 'proxy.releaseLease'));
      assert.ok(ctrl.calls.some((c) => c.cap === 'proxy.releaseTask'));
      assert.ok(ctrl.calls.some((c) => c.cap === 'controlNodes.releaseBrowser'));
      assert.ok(ctrl.calls.some((c) => c.cap === 'accountPool.releaseTaskAccounts'));
    },
  );
});

test('account field helpers, settingOptions, and isAccountAuthorized', () => {
  const fields = buildAuthorizedAccountFields(
    { status: 'success', uid: 'wb-uid-9', region: 'hk', nickname: '', realm: 'global', regionNote: '' },
    1_700_000_000_000,
  );
  const wb = fields[ACCOUNT_PLUGIN_ID];
  assert.equal(wb[ACCOUNT_FIELD_AUTHORIZATION_STATUS], AUTHORIZATION_STATUS_AUTHORIZED);
  assert.equal(wb[ACCOUNT_FIELD_UID], 'wb-uid-9');
  assert.equal(wb[ACCOUNT_FIELD_REGION], 'HK');
  assert.ok(wb[ACCOUNT_FIELD_AUTHORIZED_AT]);

  assert.equal(
    isAccountAuthorized({ [ACCOUNT_PLUGIN_ID]: { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_AUTHORIZED } }),
    true,
  );
  assert.equal(
    isAccountAuthorized({ [ACCOUNT_PLUGIN_ID]: { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_PENDING } }),
    false,
  );

  const failGuard = buildFailedAccountFields({
    pool: 'google',
    accountId: 'acc-1',
    email: 'a@b.com',
    pluginData: { [ACCOUNT_PLUGIN_ID]: { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_AUTHORIZED } },
  });
  assert.equal(failGuard.shouldUpdate, false);

  const regOpts = workbuddyPlugin.settingOptions!({ item: { optionsSource: 'workbuddyRegions' } }) as {
    options: unknown[];
    handled: boolean;
  };
  assert.equal(regOpts.handled, true);
  assert.equal(regOpts.options.length, INTERNATIONAL_REGIONS.length);
});

test('workbuddy prefers req.workerId and deduplicates accountFields / uses nodeRef', async () => {
  const desc = workbuddyPlugin.describe();
  assert.equal(desc.accountFields?.length, 4);
  assert.equal((desc.taskTypes?.[0] as Record<string, unknown> | undefined)?.accountPluginFields, undefined);
  const wf = desc.workflows?.[0];
  assert.deepEqual(wf?.lifecycle, { initializeNodeId: NODE_INITIALIZE, finalizeNodeId: NODE_COMPLETE });
  const authStep = wf?.nodes?.find((n) => n.id === 'workbuddy-authorize');
  assert.equal(authStep?.nodeRef, 'workbuddy:authorize');
  assert.equal(authStep?.handler, undefined);

  const calls: Array<{ cap: string; params: Record<string, unknown> }> = [];
  await withMockAm(
    {
      'runtime.stateGet': () => ({ exists: false, value: '' }),
      'runtime.stateSet': () => null,
      'controlNodes.releaseBrowser': (p) => {
        calls.push({ cap: 'controlNodes.releaseBrowser', params: p as Record<string, unknown> });
        return { released: true };
      },
      'proxy.releaseLease': (p) => {
        calls.push({ cap: 'proxy.releaseLease', params: p as Record<string, unknown> });
        return null;
      },
      'proxy.releaseTask': (p) => {
        calls.push({ cap: 'proxy.releaseTask', params: p as Record<string, unknown> });
        return null;
      },
      'accountPool.releaseTaskAccounts': (p) => {
        calls.push({ cap: 'accountPool.releaseTaskAccounts', params: p as Record<string, unknown> });
        return null;
      },
    },
    () => {
      const res = workbuddyPlugin.executeNode!({
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        workerId: 'worker-wb-top',
        executionId: 'exec-wb-child',
        parentTaskId: 'task-wb-parent',
        task: { id: 'task-wb-parent', runWorkerId: 'stale-worker', nodes: [] },
        input: {},
      });
      assert.equal(res.status, 'complete');
    },
  );
  const releaseAcc = calls.find((c) => c.cap === 'accountPool.releaseTaskAccounts');
  assert.equal(releaseAcc?.params.taskId, 'worker-wb-top');
  assert.equal(calls.some((c) => c.cap === 'proxy.releaseTask'), false);
});

test('waitForAuthCompletion retries transient poll errors and surfaces lastErr on timeout', async () => {
  const { isRetryablePollError } = await import('../src/gateway.ts');
  const { AmError } = await import('@am/sdk');
  assert.equal(isRetryablePollError(new AmError('GATEWAY_POLL_FAILED', 'net')), true);
  assert.equal(isRetryablePollError(new AmError('GATEWAY_HTTP_RETRYABLE', '502')), true);
  assert.equal(isRetryablePollError(new AmError('GATEWAY_AUTH_FAILED', '401')), false);
  assert.equal(isRetryablePollError(new AmError('GATEWAY_HTTP_ERROR', '400')), false);

  let attempt = 0;
  let clock = 1_000_000;
  await withMockAm(
    {
      'http.request': (params) => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('temporary network reset');
        }
        if (attempt === 2) {
          return {
            status: 503,
            headers: {},
            bodyBase64: Buffer.from('{"detail":"busy"}').toString('base64'),
            finalUrl: (params as { url: string }).url,
          };
        }
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from(JSON.stringify({ status: 'success', uid: 'wb-retry-1', region: 'SG' })).toString('base64'),
          finalUrl: (params as { url: string }).url,
        };
      },
      'runtime.now': () => ({ unixMs: clock }),
      'runtime.sleep': (p) => {
        clock += (p as { ms: number }).ms;
        return { sleptMs: (p as { ms: number }).ms };
      },
    },
    () => {
      const cfg = parseGatewayConfig('https://wb.example.com', 'wbt_test_secret', 'SG');
      const res = waitForAuthCompletion(cfg, 'st-retry', 10, 5000);
      assert.equal(res.status, 'success');
      assert.equal(res.uid, 'wb-retry-1');
      assert.equal(attempt, 3);
    },
  );
});

test('complete treats failed upstream node with empty or non-string resultMessage as failure', async () => {
  for (const resultMessage of ['', '   ', 123]) {
    await withMockAm(
      {
        'controlNodes.releaseBrowser': () => ({}),
        'accountPool.releaseTaskAccounts': () => ({}),
        'runtime.stateGet': () => ({ exists: false, value: '' }),
        'runtime.stateSet': () => ({}),
      },
      () => {
        const res = workbuddyPlugin.executeNode!({
          nodeId: NODE_COMPLETE,
          handler: HANDLER_COMPLETE,
          workerId: 'w-wb-fail',
          executionId: 'e-wb-fail',
          parentTaskId: 'p-wb-fail',
          task: {
            id: 'p-wb-fail',
            nodes: [
              { id: 'workbuddy-authorize', order: 1, status: 'failed', resultCode: 'failure', resultMessage },
              { id: NODE_COMPLETE, order: 2, status: 'pending' },
            ],
          },
          input: {},
        });
        assert.equal(res.status, 'complete');
        assert.equal(res.signal, 'failed');
        assert.equal(res.resultCode, 'failure');
        assert.equal(res.resultMessage, 'WorkBuddy 授权失败');
      },
    );
  }
});

test('initialize forwards declared validationTargets for default and explicit proxy modes', async () => {
  const expectedTargets = [
    'https://accounts.google.com/generate_204',
    'https://www.workbuddy.ai/login',
  ];

  const cases: Array<{
    name: string;
    proxyConfig: Record<string, unknown> | undefined;
    resolveImpl: () => Record<string, unknown>;
    wantSignal: string;
    wantError?: string;
    wantEnabledProxy: boolean;
    wantReportIssue?: boolean;
  }> = [
    {
      name: 'source=none direct response succeeds without saving binding',
      proxyConfig: { source: 'none' },
      resolveImpl: () => ({ enabled: false, source: 'none' }),
      wantSignal: SIGNAL_OK,
      wantEnabledProxy: false,
    },
    {
      name: 'omitted proxy with host default binding sets run proxy and saves binding',
      proxyConfig: undefined,
      resolveImpl: () => ({
        enabled: true,
        source: 'resin',
        key: 'am-proxy-ref:wb-default-1',
        ipAddress: '203.0.113.10',
      }),
      wantSignal: SIGNAL_OK,
      wantEnabledProxy: true,
    },
    {
      name: 'explicit proxy returning disabled binding fails',
      proxyConfig: { source: 'resin' },
      resolveImpl: () => ({ enabled: false, source: 'none' }),
      wantSignal: 'failed',
      wantError: 'WorkBuddy 未获取到配置的代理',
      wantEnabledProxy: false,
    },
    {
      name: 'proxy resolve error reports issue and fails',
      proxyConfig: { source: 'none' },
      resolveImpl: () => {
        throw new Error('upstream proxy unavailable');
      },
      wantSignal: 'failed',
      wantError: 'upstream proxy unavailable',
      wantEnabledProxy: false,
      wantReportIssue: true,
    },
  ];

  for (const tc of cases) {
    let savedProxyBinding = false;
    let initBrowserRequest: Record<string, unknown> | undefined;
    let resolveRequest: Record<string, unknown> | undefined;
    let returnedBinding: Record<string, unknown> | undefined;
    let reportedIssue: Record<string, unknown> | undefined;

    await withMockAm(
      {
        'runtime.stateSet': (params) => {
          const p = params as { key?: string; value?: string };
          if (p.key && p.key.includes('proxy') && p.value && p.value !== '') {
            savedProxyBinding = true;
          }
          return null;
        },
        'accountPool.resolvePool': () => ({
          pool: 'google',
          account: {
            id: 'acc-wb-proxy',
            pool: 'google',
            email: 'wb-proxy@example.invalid',
            pluginData: {},
          },
        }),
        'runtime.setRunAccount': () => null,
        'runtime.setRunProxy': () => null,
        'runtime.reportIssue': (params) => {
          reportedIssue = params as Record<string, unknown>;
          return null;
        },
        'proxy.resolveBrowser': (params) => {
          resolveRequest = (params as { request: Record<string, unknown> }).request;
          returnedBinding = tc.resolveImpl();
          return returnedBinding;
        },
        'controlNodes.initBrowser': (params) => {
          initBrowserRequest = (params as { request: Record<string, unknown> }).request;
          return { node: { id: 'node-wb-1' } };
        },
      },
      (ctrl) => {
        const res = workbuddyPlugin.executeNode!({
          handler: HANDLER_INITIALIZE,
          nodeId: NODE_INITIALIZE,
          workerId: 'task-wb/worker/1',
          executionId: 'task-wb/run/1',
          parentTaskId: 'task-wb',
          task: {
            id: 'task-wb',
            config: {
              module: {
                [MODULE_SETTING_GATEWAY_URL]: 'https://wb.example.com',
                [MODULE_SETTING_API_TOKEN]: 'wbt_secret',
                [MODULE_SETTING_REGION]: 'SG',
                [MODULE_SETTING_LOGIN_METHOD]: LOGIN_METHOD_GOOGLE,
              },
              account: { source: 'google' },
              ...(tc.proxyConfig ? { proxy: tc.proxyConfig } : {}),
            },
          },
        });

        assert.equal(res.signal, tc.wantSignal, tc.name);
        if (tc.wantError) {
          assert.ok(String(res.resultMessage ?? '').includes(tc.wantError), `${tc.name}: ${res.resultMessage}`);
        }
        assert.equal(
          ctrl.calls.filter((c) => c.cap === 'proxy.resolveBrowser').length,
          1,
          `${tc.name}: resolveBrowser call count`,
        );
        assert.deepEqual(resolveRequest?.validationTargets, expectedTargets, `${tc.name}: validationTargets`);
        assert.equal(resolveRequest?.workerId, 'task-wb/worker/1', `${tc.name}: workerId`);
        assert.equal(resolveRequest?.parentTaskId, 'task-wb', `${tc.name}: parentTaskId`);
        assert.equal(resolveRequest?.taskId, 'task-wb/worker/1', `${tc.name}: taskId`);
        assert.equal(resolveRequest?.allocationScope, 'task-wb', `${tc.name}: allocationScope`);

        const setRunProxyCalls = ctrl.calls.filter((c) => c.cap === 'runtime.setRunProxy').length;
        const initBrowserCalls = ctrl.calls.filter((c) => c.cap === 'controlNodes.initBrowser').length;
        if (tc.wantEnabledProxy) {
          assert.equal(setRunProxyCalls, 1, `${tc.name}: setRunProxy`);
          assert.equal(savedProxyBinding, true, `${tc.name}: saved proxy binding`);
          assert.equal(initBrowserCalls, 1, `${tc.name}: initBrowser call count`);
          assert.deepEqual(initBrowserRequest?.proxy, returnedBinding, `${tc.name}: initBrowser proxy`);
        } else {
          assert.equal(setRunProxyCalls, 0, `${tc.name}: no setRunProxy`);
          assert.equal(savedProxyBinding, false, `${tc.name}: no saved proxy binding`);
          if (tc.wantSignal === SIGNAL_OK) {
            assert.equal(initBrowserCalls, 1, `${tc.name}: direct initBrowser call count`);
            assert.equal('proxy' in (initBrowserRequest ?? {}), false, `${tc.name}: direct initBrowser without proxy`);
          } else {
            assert.equal(initBrowserCalls, 0, `${tc.name}: initBrowser not called on failure`);
            assert.equal(initBrowserRequest, undefined, `${tc.name}: initBrowser request unset on failure`);
          }
        }
        if (tc.wantReportIssue) {
          assert.equal(reportedIssue?.code, 'proxy_resolve_failed', `${tc.name}: issue code`);
        }
      },
    );
  }
});
